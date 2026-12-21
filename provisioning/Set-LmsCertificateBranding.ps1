#Requires -Version 7
#Requires -Modules PnP.PowerShell
<#
.SYNOPSIS
    Gestaltet das Lernwerk-Zertifikat: Firmenlogo, Hintergrund, Farben und Aussteller.

.DESCRIPTION
    Logo und Hintergrund werden in die Bibliothek «Lernmedien» (Ordner «Zertifikat») hochgeladen.
    Die Function App liest sie von dort; nach spätestens 10 Minuten bzw. sofort über
    «Verwaltung › Zertifikat gestalten › Vorschau öffnen» erscheinen sie im Zertifikat.

    Farben, Aussteller und Rahmen sind App Settings der Function App. Sie werden nur gesetzt,
    wenn -FunctionAppName und -ResourceGroupName angegeben sind (benötigt die Azure CLI).

    Formate: PNG oder JPG. Logo am besten mit transparentem Hintergrund, etwa 600 × 200 px.
    Hintergrund im Format A4 quer, z. B. 3508 × 2480 px; den unteren Rand ruhig halten,
    dort stehen Prüfnummer und Aussteller.

.EXAMPLE
    ./Set-LmsCertificateBranding.ps1 -SiteUrl https://contoso.sharepoint.com/sites/app-lms -ClientId <id> -Tenant contoso.onmicrosoft.com `
        -LogoPath ./logo.png -BackgroundPath ./hintergrund.jpg -WhatIf

.EXAMPLE
    ./Set-LmsCertificateBranding.ps1 -SiteUrl https://contoso.sharepoint.com/sites/app-lms -ClientId <id> -Tenant contoso.onmicrosoft.com `
        -FunctionAppName func-lernwerk-prod-chno-001 -ResourceGroupName rg-lernwerk-prod-chno-001 `
        -Accent '#3D5F82' -TextColor '#14181D' -Issuer 'Contoso AG'

.EXAMPLE
    # Hintergrund wieder entfernen
    ./Set-LmsCertificateBranding.ps1 -SiteUrl https://contoso.sharepoint.com/sites/app-lms -ClientId <id> -Tenant contoso.onmicrosoft.com -RemoveBackground
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)] [string] $SiteUrl,
    [Parameter(Mandatory)] [string] $ClientId,
    [Parameter(Mandatory)] [string] $Tenant,
    [string] $CertificatePath,
    [string] $LogoPath,
    [string] $BackgroundPath,
    [switch] $RemoveLogo,
    [switch] $RemoveBackground,
    [string] $Library = 'Lernmedien',
    [string] $Folder = 'Zertifikat',
    [string] $FunctionAppName,
    [string] $ResourceGroupName,
    [ValidatePattern('^#?[0-9a-fA-F]{6}$')] [string] $Accent,
    [ValidatePattern('^#?[0-9a-fA-F]{6}$')] [string] $TextColor,
    [string] $Issuer,
    [ValidateSet('auto', 'true', 'false')] [string] $Border,
    [string] $LogPath = (Join-Path ([System.IO.Path]::GetTempPath()) "lms-cert-branding-$(Get-Date -Format yyyyMMdd-HHmmss).log")
)

$ErrorActionPreference = 'Stop'
$summary = [System.Collections.Generic.List[string]]::new()

function Write-Log([string] $Message, [string] $Level = 'INFO') {
    $line = "{0} [{1}] {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
    Write-Host $line
    Add-Content -Path $LogPath -Value $line -WhatIf:$false
}

function Test-Image([string] $Path) {
    if (-not (Test-Path $Path -PathType Leaf)) { throw "Datei nicht gefunden: $Path" }
    $bytes = [System.IO.File]::ReadAllBytes((Resolve-Path $Path).Path) | Select-Object -First 4
    $isPng = $bytes[0] -eq 0x89 -and $bytes[1] -eq 0x50 -and $bytes[2] -eq 0x4E -and $bytes[3] -eq 0x47
    $isJpg = $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xD8 -and $bytes[2] -eq 0xFF
    if ($isPng) { return '.png' }
    if ($isJpg) { return '.jpg' }
    throw "$Path ist weder PNG noch JPG (SVG wird nicht unterstützt)."
}

function Remove-Existing([string] $BaseName) {
    $items = Get-PnPFolderItem -FolderSiteRelativeUrl "$Library/$Folder" -ItemType File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match "^$BaseName\.(png|jpe?g)$" }
    foreach ($i in $items) {
        if ($PSCmdlet.ShouldProcess($i.ServerRelativeUrl, 'Datei in den Papierkorb verschieben')) {
            Remove-PnPFile -ServerRelativeUrl $i.ServerRelativeUrl -Recycle -Force
            Write-Log "Entfernt (Papierkorb): $($i.Name)"
        }
    }
}

function Set-Image([string] $Path, [string] $BaseName) {
    $ext = Test-Image $Path
    Remove-Existing $BaseName
    if ($PSCmdlet.ShouldProcess("$Library/$Folder/$BaseName$ext", "Hochladen aus $Path")) {
        Add-PnPFile -Path $Path -Folder "$Library/$Folder" -NewFileName "$BaseName$ext" | Out-Null
        Write-Log "Hochgeladen: $Library/$Folder/$BaseName$ext"
        $summary.Add("$BaseName$ext")
    }
}

try {
    $params = @{ Url = $SiteUrl; ClientId = $ClientId; Tenant = $Tenant }
    if ($CertificatePath) { $params.CertificatePath = $CertificatePath } else { $params.Interactive = $true }
    Connect-PnPOnline @params

    if ($LogoPath -or $BackgroundPath -or $RemoveLogo -or $RemoveBackground) {
        if (-not (Get-PnPList -Identity $Library -ErrorAction SilentlyContinue)) {
            if ($PSCmdlet.ShouldProcess($Library, 'Dokumentbibliothek anlegen')) {
                New-PnPList -Title $Library -Template DocumentLibrary -OnQuickLaunch:$false | Out-Null
                Write-Log "Bibliothek «$Library» angelegt."
            }
        }
        if (-not (Get-PnPFolder -Url "$Library/$Folder" -ErrorAction SilentlyContinue)) {
            if ($PSCmdlet.ShouldProcess("$Library/$Folder", 'Ordner anlegen')) {
                Add-PnPFolder -Name $Folder -Folder $Library | Out-Null
                Write-Log "Ordner «$Library/$Folder» angelegt."
            }
        }
        if ($LogoPath) { Set-Image $LogoPath 'logo' } elseif ($RemoveLogo) { Remove-Existing 'logo'; $summary.Add('Logo entfernt') }
        if ($BackgroundPath) { Set-Image $BackgroundPath 'hintergrund' } elseif ($RemoveBackground) { Remove-Existing 'hintergrund'; $summary.Add('Hintergrund entfernt') }
    }

    # --- App Settings der Function App -------------------------------------
    $settings = [ordered]@{}
    if ($Accent) { $settings['LMS_CERT_ACCENT'] = '#' + $Accent.TrimStart('#') }
    if ($TextColor) { $settings['LMS_CERT_TEXT'] = '#' + $TextColor.TrimStart('#') }
    if ($PSBoundParameters.ContainsKey('Issuer')) { $settings['LMS_CERT_ISSUER'] = $Issuer }
    if ($Border -and $Border -ne 'auto') { $settings['LMS_CERT_BORDER'] = $Border }
    if ($Library -ne 'Lernmedien' -or $Folder -ne 'Zertifikat') { $settings['LMS_CERT_FOLDER'] = "$Library/$Folder" }

    if ($settings.Count -gt 0 -or $Border -eq 'auto') {
        if (-not $FunctionAppName -or -not $ResourceGroupName) {
            Write-Log 'Farben/Aussteller/Rahmen sind App Settings – dafür -FunctionAppName und -ResourceGroupName angeben.' 'WARN'
        }
        elseif (-not (Get-Command az -ErrorAction SilentlyContinue)) {
            Write-Log 'Azure CLI (az) fehlt – App Settings nicht gesetzt.' 'WARN'
        }
        else {
            if ($settings.Count -gt 0 -and $PSCmdlet.ShouldProcess($FunctionAppName, "App Settings setzen: $($settings.Keys -join ', ')")) {
                $pairs = @($settings.Keys | ForEach-Object { "$_=$($settings[$_])" })
                & az functionapp config appsettings set -g $ResourceGroupName -n $FunctionAppName --settings @pairs --only-show-errors -o none
                if ($LASTEXITCODE) { throw 'App Settings konnten nicht gesetzt werden.' }
                Write-Log "App Settings gesetzt: $($settings.Keys -join ', ')"
                $summary.Add("App Settings: $($settings.Keys -join ', ')")
            }
            if ($Border -eq 'auto' -and $PSCmdlet.ShouldProcess($FunctionAppName, 'LMS_CERT_BORDER entfernen (automatisch)')) {
                & az functionapp config appsettings delete -g $ResourceGroupName -n $FunctionAppName --setting-names LMS_CERT_BORDER --only-show-errors -o none
                $summary.Add('Rahmen automatisch')
            }
        }
    }

    Write-Log 'Kontrolle: Lernportal › Verwaltung › Zertifikat gestalten › Vorschau öffnen.'
}
catch {
    Write-Log $_.Exception.Message 'ERROR'
    throw
}
finally {
    $text = if ($summary.Count) { $summary -join '; ' } else { 'keine Änderungen' }
    Write-Log "Zusammenfassung: $text. Log: $LogPath"
}
