#Requires -Version 7
<#
.SYNOPSIS
    Legt die Function App für die Lernwerk-API an und deployt die API (Azure CLI).

.DESCRIPTION
    Idempotent. Legt an bzw. aktualisiert:
    - Ressourcengruppe und Storage Account (Functions-Laufzeit und Tabellen des LMS)
    - Hosting-Plan:
        Flex (Standard):     Flex Consumption auf Linux, ohne «Always Ready» – ohne Aufrufe keine Kosten
                             für Rechenzeit; nach Leerlauf dauert der erste Aufruf etwas länger
        WindowsConsumption:  Verbrauchsplan auf Windows – ebenfalls ohne Grundkosten, längerer Kaltstart
                             (mit Run-from-Package)
        Dedicated:           App Service Plan Linux mit «Always On» – kein Kaltstart, fixe Monatskosten
    Hinweis Flex: Timer laufen in UTC (Zuweisungen 05:15 UTC, Audit-Export 02:30 UTC).
    - Function App (Node 24, Functions v4) mit systemzugewiesener Managed Identity
    - App Settings inkl. erzeugter Secrets (werden nie überschrieben, wenn sie schon existieren)
    - CORS für SharePoint
    - Deployment der API: fertiges Paket lernwerk-api.zip neben dem Script
      oder Build aus dem Ordner api/ in einem temporären Ordner

    Am Schluss gibt das Script die API-Adresse für das Webpart und die nächsten Befehle aus.

    Benötigt: Azure CLI (az); Node.js 22+ und npm nur für den Build aus api/. Rechte: Mitwirkender auf Abonnement oder Ressourcengruppe.

.PARAMETER Workload
    Namen nach Azure-Konvention (Cloud Adoption Framework): <typ>-<workload>-<umgebung>-<region>-<instanz>.
    Standard ergibt rg-lernwerk-prod-chno-001, func-lernwerk-prod-chno-001, asp-lernwerk-prod-chno-001
    und stlernwerkprodchno001. Mit -Environment, -RegionCode und -Instance anpassen oder mit
    -ResourceGroupName, -Name, -PlanName und -StorageAccountName einzeln überschreiben.

.PARAMETER Name
    Name der Function App, weltweit eindeutig. Standard: func-<workload>-<umgebung>-<region>-<instanz>.

.PARAMETER SharePointHost
    z. B. contoso.sharepoint.com – für CORS und die Site-ID.

.PARAMETER SitePath
    Pfad der Lernportal-Website, z. B. /sites/app-lms.

.PARAMETER ApiAudience
    Wert aus New-LmsApiApp.ps1 (LMS_API_AUDIENCE), z. B. api://lms-api,<App-ID>.

.EXAMPLE
    ./New-LmsFunctionApp.ps1 -SubscriptionId <id> `
        -TenantId <tenant-id> -ApiAudience 'api://lms-api,<app-id>' `
        -SharePointHost contoso.sharepoint.com -SitePath /sites/app-lms -WhatIf
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)] [string] $SubscriptionId,
    [ValidatePattern('^[a-z0-9]{2,12}$')] [string] $Workload = 'lernwerk',
    [ValidateSet('prod', 'test', 'dev')] [string] $Environment = 'prod',
    [ValidatePattern('^[a-z]{2,6}$')] [string] $RegionCode = 'chno',
    [ValidatePattern('^\d{3}$')] [string] $Instance = '001',
    [string] $ResourceGroupName,
    [ValidatePattern('^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$')] [string] $Name,
    [string] $PlanName,
    [Parameter(Mandatory)] [string] $TenantId,
    [Parameter(Mandatory)] [string] $ApiAudience,
    [Parameter(Mandatory)] [string] $SharePointHost,
    [Parameter(Mandatory)] [string] $SitePath,
    [string] $Location = 'switzerlandnorth',
    [ValidateSet('Flex', 'WindowsConsumption', 'Dedicated')] [string] $Plan = 'Flex',
    [ValidateSet(512, 2048, 4096)] [int] $InstanceMemoryMB = 2048,
    [string] $PlanSku = 'B1',
    [string] $StorageAccountName,
    [string] $SiteId,
    [string] $AdminRole = 'LMS.Admin',
    [string] $AuditArchiveUrl,
    [string] $PackagePath = (Join-Path $PSScriptRoot 'lernwerk-api.zip'),
    [string] $ApiPath = (Join-Path $PSScriptRoot '..' 'api'),
    [switch] $SkipDeploy,
    [string] $LogPath = (Join-Path ([System.IO.Path]::GetTempPath()) "lms-functionapp-$(Get-Date -Format yyyyMMdd-HHmmss).log")
)

$ErrorActionPreference = 'Stop'
$summary = [System.Collections.Generic.List[string]]::new()

function Write-Log([string] $Message, [string] $Level = 'INFO') {
    $line = "{0} [{1}] {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
    Write-Host $line
    Add-Content -Path $LogPath -Value $line -WhatIf:$false
}

# Azure CLI aufrufen; JSON-Ausgabe als Objekt. -AllowFail liefert $null statt Abbruch.
function Invoke-Az([string[]] $Arguments, [switch] $AllowFail) {
    $out = & az @Arguments --only-show-errors -o json 2>&1
    if ($LASTEXITCODE -ne 0) {
        if ($AllowFail) { return $null }
        throw "az $($Arguments[0..2] -join ' ') …: $($out | Out-String)"
    }
    $text = ($out | Out-String).Trim()
    if ($text) { return $text | ConvertFrom-Json } else { return $null }
}

function New-Secret { [Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(48)) }

try {
    if (-not (Get-Command az -ErrorAction SilentlyContinue)) { throw 'Azure CLI (az) fehlt: https://aka.ms/azcli' }
    # Namen nach Cloud Adoption Framework: <typ>-<workload>-<umgebung>-<region>-<instanz>
    $suffix = "$Workload-$Environment-$RegionCode-$Instance"
    if (-not $ResourceGroupName) { $ResourceGroupName = "rg-$suffix" }
    if (-not $Name) { $Name = "func-$suffix" }
    if (-not $PlanName) { $PlanName = "asp-$suffix" }
    if (-not $StorageAccountName) {
        $StorageAccountName = 'st' + ($suffix -replace '[^a-z0-9]', '')
        if ($StorageAccountName.Length -gt 24) { $StorageAccountName = $StorageAccountName.Substring(0, 24) }
    }
    Write-Log "Namen: $ResourceGroupName, $Name, $PlanName, $StorageAccountName."
    $usePackage = Test-Path $PackagePath -PathType Leaf
    if (-not $SkipDeploy -and -not $usePackage -and -not (Test-Path (Join-Path $ApiPath 'package.json'))) {
        throw "Weder API-Paket ($PackagePath) noch API-Ordner ($ApiPath) gefunden. lernwerk-api.zip neben das Script legen, -PackagePath oder -ApiPath angeben oder -SkipDeploy verwenden."
    }

    if (-not (Invoke-Az @('account', 'show') -AllowFail)) { & az login --tenant $TenantId | Out-Null }
    Invoke-Az @('account', 'set', '--subscription', $SubscriptionId) | Out-Null
    Write-Log "Abonnement $SubscriptionId, Ressourcengruppe $ResourceGroupName, Region $Location, Plan $Plan."

    if ($Plan -eq 'Flex') {
        $flexRegions = Invoke-Az @('functionapp', 'list-flexconsumption-locations') -AllowFail
        if ($flexRegions -and -not ($flexRegions.name -contains $Location)) {
            throw "Flex Consumption ist in $Location nicht verfügbar. Verfügbar u. a.: $((($flexRegions.name | Where-Object { $_ -match 'europe|switzerland|germany|france' }) -join ', ')). Mit -Location wählen."
        }
    }

    # --- Ressourcengruppe und Storage -----------------------------------------
    if (-not (Invoke-Az @('group', 'show', '-n', $ResourceGroupName) -AllowFail)) {
        if ($PSCmdlet.ShouldProcess($ResourceGroupName, 'Ressourcengruppe anlegen')) {
            Invoke-Az @('group', 'create', '-n', $ResourceGroupName, '-l', $Location) | Out-Null
            $summary.Add("Ressourcengruppe $ResourceGroupName")
        }
    }
    if (-not (Invoke-Az @('storage', 'account', 'show', '-g', $ResourceGroupName, '-n', $StorageAccountName) -AllowFail)) {
        if ($PSCmdlet.ShouldProcess($StorageAccountName, 'Storage Account anlegen')) {
            Invoke-Az @('storage', 'account', 'create', '-g', $ResourceGroupName, '-n', $StorageAccountName, '-l', $Location,
                '--sku', 'Standard_LRS', '--kind', 'StorageV2', '--min-tls-version', 'TLS1_2',
                '--allow-blob-public-access', 'false', '--https-only', 'true') | Out-Null
            $summary.Add("Storage Account $StorageAccountName")
            Write-Log "Storage Account $StorageAccountName angelegt."
        }
    }

    # --- Plan und Function App ------------------------------------------------
    $app = Invoke-Az @('functionapp', 'show', '-g', $ResourceGroupName, '-n', $Name) -AllowFail
    if (-not $app) {
        if ($PSCmdlet.ShouldProcess($Name, "Function App ($Plan, Node 24) anlegen")) {
            if ($Plan -eq 'Flex') {
                # Plan und App per ARM-Vorlage, damit auch der Plan einen Namen nach Konvention bekommt.
                # Ohne Always Ready: skaliert auf null, keine Grundkosten.
                $conn0 = (Invoke-Az @('storage', 'account', 'show-connection-string', '-g', $ResourceGroupName, '-n', $StorageAccountName)).connectionString
                $blobEndpoint = (Invoke-Az @('storage', 'account', 'show', '-g', $ResourceGroupName, '-n', $StorageAccountName)).primaryEndpoints.blob
                $container = 'app-package-' + ($Name -replace '[^a-z0-9-]', '')
                if ($container.Length -gt 63) { $container = $container.Substring(0, 63).TrimEnd('-') }
                Invoke-Az @('storage', 'container', 'create', '--name', $container, '--connection-string', $conn0) | Out-Null
                $planRef = "[resourceId('Microsoft.Web/serverfarms', '$PlanName')]"
                $template = [ordered]@{
                    '$schema'      = 'https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#'
                    contentVersion = '1.0.0.0'
                    parameters     = @{ storageConnection = @{ type = 'securestring' } }
                    resources      = @(
                        [ordered]@{
                            type = 'Microsoft.Web/serverfarms'; apiVersion = '2024-04-01'; name = $PlanName; location = $Location
                            kind = 'functionapp'; sku = @{ tier = 'FlexConsumption'; name = 'FC1' }; properties = @{ reserved = $true }
                        },
                        [ordered]@{
                            type = 'Microsoft.Web/sites'; apiVersion = '2024-04-01'; name = $Name; location = $Location
                            kind = 'functionapp,linux'; identity = @{ type = 'SystemAssigned' }
                            dependsOn = @($planRef)
                            properties = [ordered]@{
                                serverFarmId = $planRef
                                httpsOnly    = $true
                                siteConfig   = @{
                                    minTlsVersion = '1.2'
                                    appSettings   = @(
                                        @{ name = 'AzureWebJobsStorage'; value = "[parameters('storageConnection')]" },
                                        @{ name = 'DEPLOYMENT_STORAGE_CONNECTION_STRING'; value = "[parameters('storageConnection')]" }
                                    )
                                }
                                functionAppConfig = @{
                                    deployment          = @{ storage = @{
                                            type           = 'blobContainer'
                                            value          = "$blobEndpoint$container"
                                            authentication = @{ type = 'StorageAccountConnectionString'; storageAccountConnectionStringName = 'DEPLOYMENT_STORAGE_CONNECTION_STRING' }
                                        } }
                                    scaleAndConcurrency = @{ maximumInstanceCount = 40; instanceMemoryMB = $InstanceMemoryMB }
                                    runtime             = @{ name = 'node'; version = '24' }
                                }
                            }
                        }
                    )
                }
                $tmp = Join-Path ([System.IO.Path]::GetTempPath()) "lernwerk-arm-$(Get-Random)"
                New-Item -ItemType Directory -Path $tmp -WhatIf:$false | Out-Null
                try {
                    $templateFile = Join-Path $tmp 'template.json'
                    $paramsFile = Join-Path $tmp 'params.json'
                    $template | ConvertTo-Json -Depth 20 | Set-Content -Path $templateFile -WhatIf:$false
                    [ordered]@{
                        '$schema'      = 'https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#'
                        contentVersion = '1.0.0.0'
                        parameters     = @{ storageConnection = @{ value = $conn0 } }
                    } | ConvertTo-Json -Depth 5 | Set-Content -Path $paramsFile -WhatIf:$false
                    Invoke-Az @('deployment', 'group', 'create', '-g', $ResourceGroupName, '-n', "lernwerk-$(Get-Date -Format yyyyMMddHHmmss)",
                        '--template-file', $templateFile, '--parameters', "@$paramsFile") | Out-Null
                }
                finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue -WhatIf:$false }
                $summary.Add("Flex-Plan $PlanName")
                $app = Invoke-Az @('functionapp', 'show', '-g', $ResourceGroupName, '-n', $Name)
            }
            else {
                $create = @('functionapp', 'create', '-g', $ResourceGroupName, '-n', $Name, '--storage-account', $StorageAccountName,
                    '--runtime', 'node', '--runtime-version', '24', '--functions-version', '4')
                if ($Plan -eq 'Dedicated') {
                    if (-not (Invoke-Az @('appservice', 'plan', 'show', '-g', $ResourceGroupName, '-n', $PlanName) -AllowFail)) {
                        Invoke-Az @('appservice', 'plan', 'create', '-g', $ResourceGroupName, '-n', $PlanName, '-l', $Location, '--is-linux', '--sku', $PlanSku) | Out-Null
                        $summary.Add("App Service Plan $PlanName ($PlanSku)")
                    }
                    $create += @('--plan', $PlanName, '--os-type', 'Linux')
                }
                else {
                    $create += @('--consumption-plan-location', $Location, '--os-type', 'Windows')
                }
                $app = Invoke-Az $create
            }
            $summary.Add("Function App $Name")
            Write-Log "Function App $Name angelegt."
        }
    }
    else {
        Write-Log "Function App $Name existiert bereits."
    }

    if (-not $app) { Write-Log 'Vorschau beendet (Function App existiert noch nicht).'; return }

    if ($PSCmdlet.ShouldProcess($Name, 'Nur HTTPS zulassen')) {
        Invoke-Az @('functionapp', 'update', '-g', $ResourceGroupName, '-n', $Name, '--set', 'httpsOnly=true') | Out-Null
    }
    if ($Plan -eq 'Dedicated' -and $PSCmdlet.ShouldProcess($Name, 'Always On aktivieren, FTP aus')) {
        Invoke-Az @('functionapp', 'config', 'set', '-g', $ResourceGroupName, '-n', $Name, '--always-on', 'true', '--ftps-state', 'Disabled', '--min-tls-version', '1.2') | Out-Null
    }

    # --- Managed Identity ------------------------------------------------------
    $identity = Invoke-Az @('functionapp', 'identity', 'show', '-g', $ResourceGroupName, '-n', $Name) -AllowFail
    if (-not $identity -or -not $identity.principalId) {
        if ($PSCmdlet.ShouldProcess($Name, 'Managed Identity aktivieren')) {
            $identity = Invoke-Az @('functionapp', 'identity', 'assign', '-g', $ResourceGroupName, '-n', $Name)
            $summary.Add('Managed Identity')
        }
    }
    $principalId = $identity.principalId
    $miAppId = (Invoke-Az @('ad', 'sp', 'show', '--id', $principalId) -AllowFail).appId

    # --- App Settings ----------------------------------------------------------
    $existing = @{}
    foreach ($s in (Invoke-Az @('functionapp', 'config', 'appsettings', 'list', '-g', $ResourceGroupName, '-n', $Name))) { $existing[$s.name] = $s.value }

    if (-not $SiteId) {
        $site = Invoke-Az @('rest', '--method', 'get', '--url', "https://graph.microsoft.com/v1.0/sites/${SharePointHost}:$($SitePath)?`$select=id") -AllowFail
        if ($site) { $SiteId = $site.id } elseif ($existing['LMS_SITE_ID']) { $SiteId = $existing['LMS_SITE_ID'] }
        else { Write-Log 'Site-ID konnte nicht ermittelt werden. Mit -SiteId angeben (siehe docs/einrichtung.md).' 'WARN' }
    }

    $conn = (Invoke-Az @('storage', 'account', 'show-connection-string', '-g', $ResourceGroupName, '-n', $StorageAccountName)).connectionString
    $portal = "https://$SharePointHost$SitePath"
    $settings = [ordered]@{
        LMS_TENANT_ID         = $TenantId
        LMS_API_AUDIENCE      = $ApiAudience
        LMS_ADMIN_ROLE        = $AdminRole
        LMS_TABLES_CONNECTION = $conn
        LMS_PORTAL_URL        = $portal
    }
    # Flex Consumption unterstützt WEBSITE_TIME_ZONE nicht – Timer laufen dort in UTC
    if ($Plan -eq 'Dedicated') { $settings['WEBSITE_TIME_ZONE'] = 'Europe/Zurich' }
    elseif ($Plan -eq 'WindowsConsumption') { $settings['WEBSITE_TIME_ZONE'] = 'W. Europe Standard Time' }
    if ($Plan -eq 'WindowsConsumption') {
        # Paket direkt aus dem Zip ausführen statt entpacken: schnellerer Kaltstart
        $settings['WEBSITE_RUN_FROM_PACKAGE'] = '1'
        $settings['WEBSITE_NODE_DEFAULT_VERSION'] = '~24'
    }
    if ($SiteId) { $settings['LMS_SITE_ID'] = $SiteId }
    if ($AuditArchiveUrl) { $settings['LMS_AUDIT_ARCHIVE_URL'] = $AuditArchiveUrl }
    # Secrets nur beim ersten Mal erzeugen: ein neues Pseudonym-Secret würde bestehende SCORM-Registrierungen entwerten
    foreach ($secretName in 'LMS_PSEUDONYM_SECRET', 'SCORM_WEBHOOK_SECRET') {
        if (-not $existing[$secretName]) { $settings[$secretName] = New-Secret }
    }
    $changed = @($settings.Keys | Where-Object { $existing[$_] -ne $settings[$_] })
    if ($changed.Count -gt 0 -and $PSCmdlet.ShouldProcess($Name, "App Settings setzen: $($changed -join ', ')")) {
        $pairs = @($changed | ForEach-Object { "$_=$($settings[$_])" })
        Invoke-Az (@('functionapp', 'config', 'appsettings', 'set', '-g', $ResourceGroupName, '-n', $Name, '--settings') + $pairs) | Out-Null
        $summary.Add("App Settings: $($changed -join ', ')")
        Write-Log "App Settings gesetzt: $($changed -join ', ')."
    }

    # --- CORS ------------------------------------------------------------------
    $origin = "https://$SharePointHost"
    $cors = Invoke-Az @('functionapp', 'cors', 'show', '-g', $ResourceGroupName, '-n', $Name) -AllowFail
    if (-not ($cors.allowedOrigins -contains $origin) -and $PSCmdlet.ShouldProcess($Name, "CORS für $origin")) {
        Invoke-Az @('functionapp', 'cors', 'add', '-g', $ResourceGroupName, '-n', $Name, '--allowed-origins', $origin) | Out-Null
        $summary.Add("CORS $origin")
    }

    # --- Deployment ------------------------------------------------------------
    if (-not $SkipDeploy -and $usePackage -and $PSCmdlet.ShouldProcess($Name, "API-Paket $PackagePath deployen")) {
        Write-Log "Deploy $PackagePath …"
        Invoke-Az @('functionapp', 'deployment', 'source', 'config-zip', '-g', $ResourceGroupName, '-n', $Name, '--src', (Resolve-Path $PackagePath).Path, '--build-remote', 'false') | Out-Null
        $summary.Add('API deployt (Paket)')
        Write-Log 'API deployt.'
    }
    elseif (-not $SkipDeploy -and -not $usePackage -and $PSCmdlet.ShouldProcess($Name, "API aus $ApiPath bauen und deployen")) {
        $apiFull = (Resolve-Path $ApiPath).Path
        $work = Join-Path ([System.IO.Path]::GetTempPath()) "lernwerk-api-$(Get-Random)"
        New-Item -ItemType Directory -Path $work | Out-Null
        try {
            Get-ChildItem $apiFull -Force | Where-Object { $_.Name -notin 'node_modules', 'dist', 'local.settings.json' } |
                Copy-Item -Destination $work -Recurse
            Push-Location $work
            & npm ci --no-audit --no-fund | Out-Null; if ($LASTEXITCODE) { throw 'npm ci fehlgeschlagen' }
            & npm run build | Out-Null; if ($LASTEXITCODE) { throw 'Build fehlgeschlagen' }
            & npm prune --omit=dev | Out-Null
            $zip = Join-Path ([System.IO.Path]::GetTempPath()) "lernwerk-api-$(Get-Date -Format yyyyMMddHHmmss).zip"
            Compress-Archive -Path (Join-Path $work 'dist'), (Join-Path $work 'node_modules'), (Join-Path $work 'host.json'), (Join-Path $work 'package.json') -DestinationPath $zip
            Pop-Location
            Write-Log "Paket gebaut: $zip ($([math]::Round((Get-Item $zip).Length / 1MB, 1)) MB). Deploy …"
            Invoke-Az @('functionapp', 'deployment', 'source', 'config-zip', '-g', $ResourceGroupName, '-n', $Name, '--src', $zip, '--build-remote', 'false') | Out-Null
            $summary.Add('API deployt')
            Write-Log 'API deployt.'
        }
        finally {
            if ((Get-Location).Path -eq $work) { Pop-Location }
            Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    # --- Kontrolle und Ausgabe --------------------------------------------------
    # Flex-Apps haben teils einen eindeutigen Hostnamen mit Hash; defaultHostName ist dann je nach CLI-Version leer
    $shown = Invoke-Az @('functionapp', 'show', '-g', $ResourceGroupName, '-n', $Name)
    $hostName = @($shown.defaultHostName, $shown.properties.defaultHostName, @($shown.hostNames)[0], @($shown.enabledHostNames | Where-Object { $_ -notmatch '\.scm\.' })[0]) |
        Where-Object { $_ } | Select-Object -First 1
    if (-not $hostName) {
        $arm = Invoke-Az @('rest', '--method', 'get', '--url', "https://management.azure.com/subscriptions/$SubscriptionId/resourceGroups/$ResourceGroupName/providers/Microsoft.Web/sites/$($Name)?api-version=2024-04-01") -AllowFail
        $hostName = @($arm.properties.defaultHostName, @($arm.properties.hostNames)[0]) | Where-Object { $_ } | Select-Object -First 1
    }
    if (-not $hostName) { Write-Log 'Hostname der Function App nicht ermittelbar – im Portal unter «Übersicht › Standarddomäne» nachsehen.' 'WARN'; $hostName = '<standarddomäne>' }
    $apiUrl = "https://$hostName/api"
    if (-not $SkipDeploy -and -not $WhatIfPreference) {
        Start-Sleep -Seconds 20
        try {
            Invoke-WebRequest -Uri "$apiUrl/me/dashboard" -Method Get -SkipHttpErrorCheck -TimeoutSec 60 | ForEach-Object {
                if ($_.StatusCode -eq 401) { Write-Log 'Kontrolle: API antwortet (401 ohne Token, wie erwartet).' }
                else { Write-Log "Kontrolle: API antwortet mit HTTP $($_.StatusCode). Logs im Portal prüfen." 'WARN' }
            }
        }
        catch { Write-Log "Kontrolle: API noch nicht erreichbar ($($_.Exception.Message)). In ein paar Minuten erneut versuchen." 'WARN' }
    }

    Write-Log ''
    Write-Log 'Webpart (Eigenschaftenbereich):'
    Write-Log "  API-Adresse             = $apiUrl"
    Write-Log 'Nächste Schritte:'
    Write-Log "  1. ./New-LmsApiApp.ps1 -TenantId $TenantId -FunctionPrincipalId $principalId"
    Write-Log "  2. ./New-LmsLists.ps1 -SiteUrl $portal -ClientId <PnP-App-ID> -Tenant <tenant> -ApiAppId $miAppId"
}
catch {
    Write-Log $_.Exception.Message 'ERROR'
    throw
}
finally {
    $done = if ($summary.Count) { $summary -join '; ' } else { 'keine Änderungen' }
    Write-Log "Zusammenfassung: $done. Log: $LogPath"
}
