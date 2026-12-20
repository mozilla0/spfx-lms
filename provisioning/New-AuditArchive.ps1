#Requires -Version 7
#Requires -Modules Az.Accounts, Az.Storage, Az.Resources
<#
.SYNOPSIS
    Richtet das unveränderliche Archiv (WORM) für das Audit-Log des Lernportals ein.

.DESCRIPTION
    - Storage Account (falls nicht vorhanden): StorageV2, TLS 1.2, kein öffentlicher Zugriff,
      kein Zugriff per Kontoschlüssel (nur Entra ID / Managed Identity)
    - Container «audit-archive» mit zeitbasierter Aufbewahrungsrichtlinie: Dateien können
      während der Aufbewahrungsdauer weder geändert noch gelöscht werden
    - Rolle «Storage Blob Data Contributor» auf dem Container für die Managed Identity der LMS-API
    - Löschsperre (CanNotDelete) auf dem Storage Account

    Die Richtlinie wird zunächst NICHT gesperrt. Solange sie ungesperrt ist, kann sie noch
    geändert oder entfernt werden – gut zum Testen. Erst mit -Lock wird sie gesperrt; danach
    lässt sich die Aufbewahrungsdauer nur noch verlängern, nie verkürzen oder entfernen, und
    der Storage Account kann erst gelöscht werden, wenn alle Dateien abgelaufen sind.
    Das Sperren ist NICHT rückgängig zu machen.

.PARAMETER RetentionDays
    Aufbewahrungsdauer in Tagen (1–146000). Bitte mit Archiv- bzw. Datenschutzvorgaben abstimmen.

.PARAMETER FunctionPrincipalId
    Objekt-ID (Principal ID) der systemzugewiesenen Managed Identity der Function App.

.PARAMETER Lock
    Richtlinie sperren (unwiderruflich). Fragt zusätzlich nach Bestätigung.

.EXAMPLE
    ./New-AuditArchive.ps1 -SubscriptionId <id> -ResourceGroupName rg-lms -StorageAccountName stlmsaudit01 `
        -RetentionDays 3650 -FunctionPrincipalId <principal-id> -WhatIf

.EXAMPLE
    # Nach erfolgreichem Test: Richtlinie sperren
    ./New-AuditArchive.ps1 -SubscriptionId <id> -ResourceGroupName rg-lms -StorageAccountName stlmsaudit01 `
        -RetentionDays 3650 -FunctionPrincipalId <principal-id> -Lock
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)] [string] $SubscriptionId,
    [Parameter(Mandatory)] [string] $ResourceGroupName,
    [Parameter(Mandatory)] [ValidatePattern('^[a-z0-9]{3,24}$')] [string] $StorageAccountName,
    [string] $Location = 'switzerlandnorth',
    [ValidateSet('Standard_LRS', 'Standard_ZRS', 'Standard_GRS')] [string] $SkuName = 'Standard_ZRS',
    [string] $ContainerName = 'audit-archive',
    [Parameter(Mandatory)] [ValidateRange(1, 146000)] [int] $RetentionDays,
    [Parameter(Mandatory)] [string] $FunctionPrincipalId,
    [switch] $Lock,
    [string] $LogPath = (Join-Path ([System.IO.Path]::GetTempPath()) "lms-audit-archive-$(Get-Date -Format yyyyMMdd-HHmmss).log")
)

$ErrorActionPreference = 'Stop'
$summary = [ordered]@{ Erstellt = @(); Unveraendert = @(); Fehler = 0 }

function Write-Log([string] $Message, [string] $Level = 'INFO') {
    $line = "{0} [{1}] {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
    Write-Host $line
    Add-Content -Path $LogPath -Value $line
}

try {
    if (-not (Get-AzContext) -or (Get-AzContext).Subscription.Id -ne $SubscriptionId) {
        Connect-AzAccount -Subscription $SubscriptionId | Out-Null
    }
    Set-AzContext -Subscription $SubscriptionId | Out-Null
    Write-Log "Abonnement $SubscriptionId, Ressourcengruppe $ResourceGroupName"

    # --- Ressourcengruppe ----------------------------------------------------
    if (-not (Get-AzResourceGroup -Name $ResourceGroupName -ErrorAction SilentlyContinue)) {
        if ($PSCmdlet.ShouldProcess($ResourceGroupName, "Ressourcengruppe in $Location anlegen")) {
            New-AzResourceGroup -Name $ResourceGroupName -Location $Location | Out-Null
            $summary.Erstellt += "Ressourcengruppe $ResourceGroupName"
        }
    }

    # --- Storage Account -----------------------------------------------------
    $account = Get-AzStorageAccount -ResourceGroupName $ResourceGroupName -Name $StorageAccountName -ErrorAction SilentlyContinue
    if (-not $account) {
        if ($PSCmdlet.ShouldProcess($StorageAccountName, "Storage Account ($SkuName, $Location) anlegen")) {
            $account = New-AzStorageAccount -ResourceGroupName $ResourceGroupName -Name $StorageAccountName `
                -Location $Location -SkuName $SkuName -Kind StorageV2 -AccessTier Cool `
                -MinimumTlsVersion TLS1_2 -AllowBlobPublicAccess $false -AllowSharedKeyAccess $false `
                -EnableHttpsTrafficOnly $true
            $summary.Erstellt += "Storage Account $StorageAccountName"
            Write-Log "Storage Account $StorageAccountName angelegt."
        }
    }
    else {
        $summary.Unveraendert += "Storage Account $StorageAccountName"
        if ($account.AllowSharedKeyAccess -ne $false) {
            Write-Log "Hinweis: Auf $StorageAccountName ist der Zugriff per Kontoschlüssel erlaubt. Für das Archiv empfohlen: nur Entra ID." 'WARN'
        }
    }

    # --- Container -----------------------------------------------------------
    $container = Get-AzRmStorageContainer -ResourceGroupName $ResourceGroupName -StorageAccountName $StorageAccountName -Name $ContainerName -ErrorAction SilentlyContinue
    if (-not $container) {
        if ($PSCmdlet.ShouldProcess($ContainerName, 'Container anlegen')) {
            $container = New-AzRmStorageContainer -ResourceGroupName $ResourceGroupName -StorageAccountName $StorageAccountName -Name $ContainerName -PublicAccess None
            $summary.Erstellt += "Container $ContainerName"
            Write-Log "Container $ContainerName angelegt."
        }
    }
    else {
        $summary.Unveraendert += "Container $ContainerName"
    }

    # --- Aufbewahrungsrichtlinie --------------------------------------------
    $policy = Get-AzRmStorageContainerImmutabilityPolicy -ResourceGroupName $ResourceGroupName -StorageAccountName $StorageAccountName -ContainerName $ContainerName -ErrorAction SilentlyContinue
    if ($policy -and $policy.State -eq 'Locked') {
        Write-Log "Richtlinie ist bereits gesperrt ($($policy.ImmutabilityPeriodSinceCreationInDays) Tage). Keine Änderung."
        $summary.Unveraendert += 'Aufbewahrungsrichtlinie (gesperrt)'
        if ($RetentionDays -ne $policy.ImmutabilityPeriodSinceCreationInDays) {
            Write-Log "Eine gesperrte Richtlinie kann nur verlängert werden; das Script ändert sie nicht. Bei Bedarf im Portal verlängern." 'WARN'
        }
    }
    elseif ($PSCmdlet.ShouldProcess($ContainerName, "Aufbewahrung $RetentionDays Tage setzen (ungesperrt)")) {
        $params = @{
            ResourceGroupName         = $ResourceGroupName
            StorageAccountName        = $StorageAccountName
            ContainerName             = $ContainerName
            ImmutabilityPeriod        = $RetentionDays
            AllowProtectedAppendWrite = $false
        }
        if ($policy) { $params.Etag = $policy.Etag }
        $policy = Set-AzRmStorageContainerImmutabilityPolicy @params
        $summary.Erstellt += "Aufbewahrung $RetentionDays Tage (ungesperrt)"
        Write-Log "Aufbewahrungsrichtlinie gesetzt: $RetentionDays Tage, Zustand $($policy.State)."
    }

    # --- Berechtigung für die LMS-API -----------------------------------------
    if ($container) {
        $scope = "$($account.Id)/blobServices/default/containers/$ContainerName"
        $existing = Get-AzRoleAssignment -ObjectId $FunctionPrincipalId -Scope $scope -RoleDefinitionName 'Storage Blob Data Contributor' -ErrorAction SilentlyContinue
        if (-not $existing) {
            if ($PSCmdlet.ShouldProcess($scope, "Storage Blob Data Contributor für $FunctionPrincipalId")) {
                New-AzRoleAssignment -ObjectId $FunctionPrincipalId -Scope $scope -RoleDefinitionName 'Storage Blob Data Contributor' | Out-Null
                $summary.Erstellt += 'Rollenzuweisung für die LMS-API'
                Write-Log 'Rolle Storage Blob Data Contributor auf dem Container zugewiesen.'
            }
        }
        else {
            $summary.Unveraendert += 'Rollenzuweisung'
        }
    }

    # --- Löschsperre auf dem Storage Account ---------------------------------
    if ($account) {
        $lockName = 'lms-audit-archive-nicht-loeschen'
        $resLock = Get-AzResourceLock -ResourceGroupName $ResourceGroupName -ResourceName $StorageAccountName -ResourceType 'Microsoft.Storage/storageAccounts' -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -eq $lockName }
        if (-not $resLock -and $PSCmdlet.ShouldProcess($StorageAccountName, 'Löschsperre (CanNotDelete) setzen')) {
            New-AzResourceLock -LockName $lockName -LockLevel CanNotDelete -LockNotes 'Audit-Archiv des Lernportals' `
                -ResourceGroupName $ResourceGroupName -ResourceName $StorageAccountName -ResourceType 'Microsoft.Storage/storageAccounts' -Force | Out-Null
            $summary.Erstellt += 'Löschsperre'
            Write-Log 'Löschsperre gesetzt.'
        }
    }

    # --- Sperren (unwiderruflich) ---------------------------------------------
    if ($Lock -and $policy -and $policy.State -ne 'Locked') {
        $question = "Die Aufbewahrungsrichtlinie ($RetentionDays Tage) auf '$ContainerName' wird GESPERRT. " +
            'Danach kann sie nicht mehr verkürzt oder entfernt werden, und der Storage Account lässt sich erst löschen, wenn alle Dateien abgelaufen sind. Fortfahren?'
        if ($PSCmdlet.ShouldProcess($ContainerName, 'Aufbewahrungsrichtlinie unwiderruflich sperren') -and
            $PSCmdlet.ShouldContinue($question, 'Unwiderrufliche Sperre')) {
            $policy = Lock-AzRmStorageContainerImmutabilityPolicy -ResourceGroupName $ResourceGroupName -StorageAccountName $StorageAccountName `
                -ContainerName $ContainerName -Etag $policy.Etag -Force
            $summary.Erstellt += 'Sperre der Aufbewahrungsrichtlinie'
            Write-Log "Richtlinie gesperrt (Zustand $($policy.State))." 'WARN'
        }
        else {
            Write-Log 'Sperren abgebrochen.'
        }
    }

    if ($account) {
        Write-Log ''
        Write-Log 'App Settings für die Function App:'
        Write-Log "  LMS_AUDIT_ARCHIVE_URL       = $($account.PrimaryEndpoints.Blob.TrimEnd('/'))"
        Write-Log "  LMS_AUDIT_ARCHIVE_CONTAINER = $ContainerName"
        Write-Log "  LMS_AUDIT_ARCHIVE_START     = <erster zu archivierender Tag, YYYY-MM-DD>"
    }
}
catch {
    $summary.Fehler++
    Write-Log $_.Exception.Message 'ERROR'
    throw
}
finally {
    $created = if ($summary.Erstellt.Count) { $summary.Erstellt -join ', ' } else { '–' }
    $unchanged = if ($summary.Unveraendert.Count) { $summary.Unveraendert -join ', ' } else { '–' }
    Write-Log ("Zusammenfassung – erstellt: {0}; unverändert: {1}; Fehler: {2}. Log: {3}" -f $created, $unchanged, $summary.Fehler, $LogPath)
}
