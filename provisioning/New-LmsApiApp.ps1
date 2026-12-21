#Requires -Version 7
#Requires -Modules Microsoft.Graph.Authentication, Microsoft.Graph.Applications, Microsoft.Graph.Groups
<#
.SYNOPSIS
    Richtet die App-Registrierung «lms-api» für die Lernwerk-API in Entra ID ein – inkl. Logo.

.DESCRIPTION
    Idempotent. Legt an bzw. aktualisiert:
    - App-Registrierung mit Anzeigename «lms-api» (einzelner Tenant), Logo, Beschreibung
    - App-ID-URI (Standard api://lms-api; falls der Tenant das nicht erlaubt: api://<App-ID>)
    - Scope «user_impersonation» (vom SPFx-Webpart angefordert)
    - App-Rolle «LMS.Admin» für die Verwaltung im Lernportal
    - v2-Zugriffstokens, Unternehmensanwendung (Service Principal)
    - Sicherheitsgruppe «SG-LMS-Admins» (falls nicht vorhanden), mit der angemeldeten Person als
      Besitzerin, plus Zuweisung der Rolle LMS.Admin an diese Gruppe
    Optional:
    - Weitere Admins direkt in die Gruppe aufnehmen (-AdminMembers)
    - Statt der neuen Gruppe eine bestehende verwenden (-AdminGroupId) oder ganz weglassen (-SkipAdminGroup)
    - Graph-Berechtigungen für die Managed Identity der Function App (-FunctionPrincipalId):
      Sites.Selected, GroupMember.Read.All, User.Read.All und mit -EnableReminders Mail.Send

    Am Schluss gibt das Script die Werte für den Eigenschaftenbereich des Webparts und die
    App Settings der Function App aus.

.PARAMETER AdminGroupName
    Name der Sicherheitsgruppe für LMS-Admins. Standard: SG-LMS-Admins.

.PARAMETER AdminMembers
    UPNs, die in die Admin-Gruppe aufgenommen werden, z. B. 'anna@contoso.ch','ben@contoso.ch'.

.PARAMETER LogoPath
    PNG, max. 100 KB; empfohlen 240×240. Standard: assets/lernwerk-logo.png neben dem Script.

.EXAMPLE
    ./New-LmsApiApp.ps1 -TenantId contoso.onmicrosoft.com -WhatIf

.EXAMPLE
    ./New-LmsApiApp.ps1 -TenantId contoso.onmicrosoft.com -AdminMembers 'anna@contoso.ch' -FunctionPrincipalId <Principal-ID>

.EXAMPLE
    # Bestehende Gruppe verwenden
    ./New-LmsApiApp.ps1 -TenantId contoso.onmicrosoft.com -AdminGroupId <Gruppen-ID>
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)] [string] $TenantId,
    [string] $DisplayName = 'lms-api',
    [string] $IdentifierUri = 'api://lms-api',
    [string] $LogoPath = (Join-Path $PSScriptRoot 'assets' 'lernwerk-logo.png'),
    [string] $AdminGroupName = 'SG-LMS-Admins',
    [string] $AdminGroupId,
    [string[]] $AdminMembers = @(),
    [switch] $SkipAdminGroup,
    [string] $FunctionPrincipalId,
    [switch] $EnableReminders,
    [string] $LogPath = (Join-Path ([System.IO.Path]::GetTempPath()) "lms-api-app-$(Get-Date -Format yyyyMMdd-HHmmss).log")
)

$ErrorActionPreference = 'Stop'
$summary = [System.Collections.Generic.List[string]]::new()

function Write-Log([string] $Message, [string] $Level = 'INFO') {
    $line = "{0} [{1}] {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
    Write-Host $line
    Add-Content -Path $LogPath -Value $line -WhatIf:$false
}

function Invoke-WithRetry([scriptblock] $Action) {
    for ($i = 0; ; $i++) {
        try { return & $Action }
        catch {
            $msg = $_.Exception.Message
            # Neu angelegte Objekte sind in Entra ID oft erst nach einigen Sekunden überall sichtbar
            if ($i -lt 5 -and ($msg -match '429|503|throttl|does not exist|not found|NotFound')) { Start-Sleep -Seconds (3 * ($i + 1)); continue }
            throw
        }
    }
}

try {
    $scopes = @('Application.ReadWrite.All')
    if (-not $SkipAdminGroup -or $FunctionPrincipalId) { $scopes += 'AppRoleAssignment.ReadWrite.All' }
    if (-not $SkipAdminGroup -and -not $AdminGroupId) { $scopes += 'Group.ReadWrite.All', 'User.Read.All' }
    Connect-MgGraph -TenantId $TenantId -Scopes $scopes -NoWelcome
    Write-Log "Angemeldet bei $TenantId."

    # --- App-Registrierung ---------------------------------------------------
    $app = Get-MgApplication -Filter "displayName eq '$DisplayName'" -All | Select-Object -First 1
    if (-not $app) {
        if (-not $PSCmdlet.ShouldProcess($DisplayName, 'App-Registrierung anlegen')) {
            # Vorschau: Ohne App können die weiteren Schritte nicht geprüft werden, darum hier alle auflisten
            $null = $PSCmdlet.ShouldProcess($DisplayName, "App-ID-URI $IdentifierUri setzen (Fallback api://<App-ID>)")
            $null = $PSCmdlet.ShouldProcess($DisplayName, 'Scope user_impersonation, Rolle LMS.Admin und v2-Tokens setzen')
            if (Test-Path $LogoPath) { $null = $PSCmdlet.ShouldProcess($DisplayName, "Logo $(Split-Path $LogoPath -Leaf) hochladen") }
            $null = $PSCmdlet.ShouldProcess($DisplayName, 'Unternehmensanwendung anlegen')
            if (-not $SkipAdminGroup) {
                $target = if ($AdminGroupId) { $AdminGroupId } else { $AdminGroupName }
                if (-not $AdminGroupId -and -not (Get-MgGroup -Filter "displayName eq '$AdminGroupName'" -All | Select-Object -First 1)) {
                    $null = $PSCmdlet.ShouldProcess($AdminGroupName, 'Sicherheitsgruppe anlegen')
                }
                foreach ($upn in $AdminMembers) { $null = $PSCmdlet.ShouldProcess($target, "$upn aufnehmen") }
                $null = $PSCmdlet.ShouldProcess($target, 'Rolle LMS.Admin zuweisen')
            }
            if ($FunctionPrincipalId) {
                $perms = @('Sites.Selected', 'GroupMember.Read.All', 'User.Read.All') + @(if ($EnableReminders) { 'Mail.Send' })
                foreach ($perm in $perms) { $null = $PSCmdlet.ShouldProcess($FunctionPrincipalId, "Graph-Berechtigung $perm erteilen") }
            }
            return
        }
        $app = New-MgApplication -DisplayName $DisplayName -SignInAudience AzureADMyOrg `
            -Description 'API des Lernportals Lernwerk (SharePoint): Fortschritt, Quiz, Zertifikate, Zuweisungen.' `
            -Notes 'Angelegt mit provisioning/New-LmsApiApp.ps1 (github.com/mozilla0/spfx-lms)'
        $summary.Add("App-Registrierung $DisplayName angelegt")
        Write-Log "App-Registrierung angelegt: App-ID $($app.AppId)."
    }
    else {
        Write-Log "App-Registrierung existiert bereits: App-ID $($app.AppId)."
    }

    # Bestehende IDs beibehalten, damit erteilte Zustimmungen gültig bleiben
    $scope = $app.Api.Oauth2PermissionScopes | Where-Object { $_.Value -eq 'user_impersonation' } | Select-Object -First 1
    $scopeId = if ($scope) { $scope.Id } else { [guid]::NewGuid().ToString() }
    $role = $app.AppRoles | Where-Object { $_.Value -eq 'LMS.Admin' } | Select-Object -First 1
    $roleId = if ($role) { $role.Id } else { [guid]::NewGuid().ToString() }

    $otherScopes = @($app.Api.Oauth2PermissionScopes | Where-Object { $_.Value -ne 'user_impersonation' })
    $otherRoles = @($app.AppRoles | Where-Object { $_.Value -ne 'LMS.Admin' })

    $api = @{
        RequestedAccessTokenVersion = 2
        Oauth2PermissionScopes      = @($otherScopes) + @(@{
                Id                      = $scopeId
                Value                   = 'user_impersonation'
                Type                    = 'User'
                IsEnabled               = $true
                AdminConsentDisplayName = 'Lernwerk im Namen des Benutzers verwenden'
                AdminConsentDescription = 'Erlaubt dem Lernportal Lernwerk, im Namen der angemeldeten Person auf die LMS-API zuzugreifen.'
                UserConsentDisplayName  = 'Lernwerk verwenden'
                UserConsentDescription  = 'Erlaubt dem Lernportal, deinen Lernfortschritt zu lesen und zu speichern.'
            })
    }
    $appRoles = @($otherRoles) + @(@{
            Id                 = $roleId
            Value              = 'LMS.Admin'
            DisplayName        = 'Lernwerk-Administration'
            Description        = 'Darf SCORM-Pakete importieren und Auswertungen sowie das Audit-Log abrufen.'
            AllowedMemberTypes = @('User')
            IsEnabled          = $true
        })

    if ($PSCmdlet.ShouldProcess($DisplayName, 'Scope user_impersonation, Rolle LMS.Admin und v2-Tokens setzen')) {
        Invoke-WithRetry { Update-MgApplication -ApplicationId $app.Id -Api $api -AppRoles $appRoles }
        $summary.Add('Scope user_impersonation und Rolle LMS.Admin gesetzt')
    }

    # --- App-ID-URI ----------------------------------------------------------
    $uri = $app.IdentifierUris | Select-Object -First 1
    if (-not $uri -and $PSCmdlet.ShouldProcess($DisplayName, "App-ID-URI $IdentifierUri setzen")) {
        try {
            Invoke-WithRetry { Update-MgApplication -ApplicationId $app.Id -IdentifierUris @($IdentifierUri) }
            $uri = $IdentifierUri
        }
        catch {
            # Manche Tenants erlauben nur api://<App-ID> oder eine verifizierte Domain
            $uri = "api://$($app.AppId)"
            Write-Log "$IdentifierUri wurde abgelehnt ($($_.Exception.Message)). Verwende $uri." 'WARN'
            Invoke-WithRetry { Update-MgApplication -ApplicationId $app.Id -IdentifierUris @($uri) }
        }
        $summary.Add("App-ID-URI $uri")
    }

    # --- Logo ----------------------------------------------------------------
    if (Test-Path $LogoPath) {
        if ((Get-Item $LogoPath).Length -gt 100KB) { throw "Logo ist grösser als 100 KB: $LogoPath" }
        if ($PSCmdlet.ShouldProcess($DisplayName, "Logo $(Split-Path $LogoPath -Leaf) hochladen")) {
            Invoke-WithRetry { Set-MgApplicationLogo -ApplicationId $app.Id -InFile $LogoPath -ContentType 'image/png' }
            $summary.Add('Logo hochgeladen')
            Write-Log 'Logo hochgeladen.'
        }
    }
    else {
        Write-Log "Logo nicht gefunden: $LogoPath – übersprungen." 'WARN'
    }

    # --- Unternehmensanwendung -----------------------------------------------
    $sp = Get-MgServicePrincipal -Filter "appId eq '$($app.AppId)'" | Select-Object -First 1
    if (-not $sp -and $PSCmdlet.ShouldProcess($DisplayName, 'Unternehmensanwendung anlegen')) {
        $sp = Invoke-WithRetry { New-MgServicePrincipal -AppId $app.AppId -Tags @('WindowsAzureActiveDirectoryIntegratedApp') }
        $summary.Add('Unternehmensanwendung angelegt')
        Write-Log 'Unternehmensanwendung angelegt.'
    }

    # --- Admin-Gruppe ----------------------------------------------------------
    if (-not $SkipAdminGroup -and -not $AdminGroupId) {
        $group = Get-MgGroup -Filter "displayName eq '$AdminGroupName'" -All | Select-Object -First 1
        if (-not $group -and $PSCmdlet.ShouldProcess($AdminGroupName, 'Sicherheitsgruppe anlegen')) {
            $me = Get-MgUser -UserId (Get-MgContext).Account -Property Id
            $nick = ($AdminGroupName -replace '[^A-Za-z0-9\-_.]', '')
            $group = Invoke-WithRetry {
                New-MgGroup -DisplayName $AdminGroupName -MailEnabled:$false -MailNickname $nick -SecurityEnabled `
                    -Description 'Administration des Lernportals Lernwerk (Rolle LMS.Admin der App lms-api)' `
                    -AdditionalProperties @{ 'owners@odata.bind' = @("https://graph.microsoft.com/v1.0/users/$($me.Id)") }
            }
            $summary.Add("Gruppe $AdminGroupName angelegt")
            Write-Log "Sicherheitsgruppe $AdminGroupName angelegt (ID $($group.Id)), Besitzer: $((Get-MgContext).Account)."
        }
        elseif ($group) {
            Write-Log "Gruppe $AdminGroupName existiert bereits (ID $($group.Id))."
        }
        if ($group) {
            $AdminGroupId = $group.Id
            $members = @(Get-MgGroupMember -GroupId $group.Id -All | ForEach-Object { $_.Id })
            foreach ($upn in $AdminMembers) {
                $user = Get-MgUser -UserId $upn -Property Id -ErrorAction SilentlyContinue
                if (-not $user) { Write-Log "Benutzer $upn nicht gefunden." 'WARN'; continue }
                if ($members -contains $user.Id) { continue }
                if ($PSCmdlet.ShouldProcess($AdminGroupName, "$upn aufnehmen")) {
                    Invoke-WithRetry { New-MgGroupMember -GroupId $group.Id -DirectoryObjectId $user.Id }
                    $summary.Add("$upn in $AdminGroupName")
                    Write-Log "$upn in $AdminGroupName aufgenommen."
                }
            }
        }
    }

    # --- LMS.Admin an Gruppe -------------------------------------------------
    if (-not $SkipAdminGroup -and $AdminGroupId -and $sp) {
        $existing = Get-MgGroupAppRoleAssignment -GroupId $AdminGroupId -All | Where-Object { $_.ResourceId -eq $sp.Id -and $_.AppRoleId -eq $roleId }
        if (-not $existing -and $PSCmdlet.ShouldProcess($AdminGroupId, 'Rolle LMS.Admin zuweisen')) {
            Invoke-WithRetry { New-MgGroupAppRoleAssignment -GroupId $AdminGroupId -PrincipalId $AdminGroupId -ResourceId $sp.Id -AppRoleId $roleId } | Out-Null
            $summary.Add("LMS.Admin an Gruppe $AdminGroupId")
            Write-Log 'Rolle LMS.Admin der Gruppe zugewiesen.'
        }
    }

    # --- Graph-Berechtigungen der Managed Identity ---------------------------
    if ($FunctionPrincipalId) {
        $graphSp = Get-MgServicePrincipal -Filter "appId eq '00000003-0000-0000-c000-000000000000'"
        $wanted = @('Sites.Selected', 'GroupMember.Read.All', 'User.Read.All')
        if ($EnableReminders) { $wanted += 'Mail.Send' }
        $assigned = Get-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $FunctionPrincipalId -All
        foreach ($perm in $wanted) {
            $graphRole = $graphSp.AppRoles | Where-Object { $_.Value -eq $perm -and $_.AllowedMemberTypes -contains 'Application' }
            if (-not $graphRole) { Write-Log "Graph-Rolle $perm nicht gefunden." 'WARN'; continue }
            if ($assigned | Where-Object { $_.AppRoleId -eq $graphRole.Id -and $_.ResourceId -eq $graphSp.Id }) { continue }
            if ($PSCmdlet.ShouldProcess($FunctionPrincipalId, "Graph-Berechtigung $perm erteilen")) {
                Invoke-WithRetry { New-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $FunctionPrincipalId -PrincipalId $FunctionPrincipalId -ResourceId $graphSp.Id -AppRoleId $graphRole.Id } | Out-Null
                $summary.Add("Managed Identity: $perm")
                Write-Log "Graph-Berechtigung $perm für die Managed Identity erteilt."
            }
        }
        if ($EnableReminders) {
            Write-Log 'Mail.Send gilt für alle Postfächer. Bitte mit RBAC for Applications auf das Absenderpostfach beschränken.' 'WARN'
        }
    }

    # --- Ergebnis --------------------------------------------------------------
    if (-not $uri) { $uri = (Get-MgApplication -ApplicationId $app.Id).IdentifierUris | Select-Object -First 1 }
    Write-Log ''
    Write-Log 'Werte für das Webpart (Eigenschaftenbereich):'
    Write-Log "  App-ID-URI der API      = $uri"
    Write-Log 'App Settings der Function App:'
    Write-Log "  LMS_TENANT_ID           = $((Get-MgContext).TenantId)"
    Write-Log "  LMS_API_AUDIENCE        = $uri,$($app.AppId)"
    Write-Log "  LMS_ADMIN_ROLE          = LMS.Admin"
    if ($AdminGroupId -and -not $SkipAdminGroup) { Write-Log "Admins verwalten: Mitglieder der Gruppe $AdminGroupName ($AdminGroupId). Die Rolle wirkt nach der nächsten Anmeldung." }
    Write-Log ''
    Write-Log "Danach im SharePoint Admin Center › Erweitert › API-Zugriff die Anforderung «$DisplayName / user_impersonation» genehmigen."
}
catch {
    Write-Log $_.Exception.Message 'ERROR'
    throw
}
finally {
    $done = if ($summary.Count) { $summary -join '; ' } else { 'keine Änderungen' }
    Write-Log "Zusammenfassung: $done. Log: $LogPath"
}
