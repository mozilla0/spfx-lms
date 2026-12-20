#Requires -Version 7
#Requires -Modules PnP.PowerShell
<#
.SYNOPSIS
    Importiert Playlists aus Microsoft 365 Learning Pathways als Lektionen vom Typ «LP-Playlist».

.DESCRIPTION
    Liest playlists.json und assets.json aus dem Learning-Pathways-Manifest und legt pro Playlist
    eine Lektion in der Liste «Lektionen» an bzw. aktualisiert sie. Die Zuordnung läuft über
    die Playlist-ID im Feld LmsExterneId, darum kann das Script regelmässig laufen
    (z. B. monatlich), um Änderungen am Microsoft-Katalog zu übernehmen.

    Der Fortschritt bleibt im LMS; Learning Pathways selbst wird im Betrieb nicht gebraucht.

.PARAMETER ManifestBaseUrl
    Basis-URL des Learning-Pathways-Manifests inkl. Sprache, also der Ordner, in dem
    playlists.json und assets.json liegen. Den Wert findest du in der Liste «CustomConfig»
    einer bestehenden Learning-Pathways-Website oder im GitHub-Repo pnp/custom-learning-office-365.

.PARAMETER PlaylistIds
    IDs der Playlists, die importiert werden sollen.

.PARAMETER CourseId
    ID des Kurses (Liste «Kurse»).

.PARAMETER ModuleId
    ID des Moduls (Liste «Module»), in das die Lektionen kommen.

.EXAMPLE
    ./Import-LearningPathways.ps1 -SiteUrl https://contoso.sharepoint.com/sites/lernportal -ClientId <id> -Tenant contoso.onmicrosoft.com `
        -ManifestBaseUrl <Manifest-URL>/de-de -PlaylistIds 'abc-123','def-456' -CourseId 3 -ModuleId 7 -WhatIf
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)] [string] $SiteUrl,
    [Parameter(Mandatory)] [string] $ClientId,
    [Parameter(Mandatory)] [string] $Tenant,
    [string] $CertificatePath,
    [Parameter(Mandatory)] [string] $ManifestBaseUrl,
    [Parameter(Mandatory)] [string[]] $PlaylistIds,
    [Parameter(Mandatory)] [int] $CourseId,
    [Parameter(Mandatory)] [int] $ModuleId,
    [string] $LogPath = (Join-Path ([System.IO.Path]::GetTempPath()) "lms-lp-import-$(Get-Date -Format yyyyMMdd-HHmmss).log")
)

$ErrorActionPreference = 'Stop'
$summary = [ordered]@{ Neu = 0; Aktualisiert = 0; Unveraendert = 0; Fehler = 0 }

function Write-Log([string] $Message, [string] $Level = 'INFO') {
    $line = "{0} [{1}] {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
    Write-Host $line
    Add-Content -Path $LogPath -Value $line
}

function Get-Json([string] $Url) {
    for ($i = 0; $i -lt 5; $i++) {
        try {
            return Invoke-RestMethod -Uri $Url -Method Get
        }
        catch {
            $status = $_.Exception.Response.StatusCode.value__
            if ($status -in 429, 503 -and $i -lt 4) { Start-Sleep -Seconds ([math]::Pow(2, $i + 1)); continue }
            throw
        }
    }
}

# Titel können je nach Manifest-Version ein String oder ein Objekt pro Sprache sein
function Get-Text($Value) {
    if ($null -eq $Value) { return '' }
    if ($Value -is [string]) { return $Value }
    $first = $Value.PSObject.Properties | Select-Object -First 1
    return [string]$first.Value
}

try {
    $base = $ManifestBaseUrl.TrimEnd('/')
    Write-Log "Lese Manifest von $base …"
    $playlists = Get-Json "$base/playlists.json"
    $assets = Get-Json "$base/assets.json"
    $assetById = @{}
    foreach ($a in $assets) { $assetById[[string]$a.Id] = $a }

    $params = @{ Url = $SiteUrl; ClientId = $ClientId; Tenant = $Tenant }
    if ($CertificatePath) { $params.CertificatePath = $CertificatePath } else { $params.Interactive = $true }
    Connect-PnPOnline @params

    $existing = Get-PnPListItem -List 'Lektionen' -PageSize 500 -Fields 'Title', 'LmsExterneId', 'LmsTyp', 'LmsLpAssets', 'LmsReihenfolge', 'LmsModul'
    $order = ($existing | Where-Object { $_['LmsModul'].LookupId -eq $ModuleId } | ForEach-Object { [int]$_['LmsReihenfolge'] } | Measure-Object -Maximum).Maximum
    if (-not $order) { $order = 0 }

    foreach ($id in $PlaylistIds) {
        try {
            $pl = $playlists | Where-Object { [string]$_.Id -eq $id } | Select-Object -First 1
            if (-not $pl) { throw "Playlist $id nicht im Manifest gefunden." }

            $steps = @(foreach ($assetId in $pl.Assets) {
                $a = $assetById[[string]$assetId]
                if ($a) { [ordered]@{ id = [string]$a.Id; title = (Get-Text $a.Title); url = [string]$a.Url } }
            })
            $json = ConvertTo-Json -InputObject $steps -Compress -Depth 3
            $title = Get-Text $pl.Title

            $item = $existing | Where-Object { $_['LmsExterneId'] -eq $id -and $_['LmsTyp'] -eq 'LP-Playlist' } | Select-Object -First 1
            if ($item) {
                if ($item['LmsLpAssets'] -eq $json -and $item['Title'] -eq $title) {
                    $summary.Unveraendert++
                    continue
                }
                if ($PSCmdlet.ShouldProcess($title, 'Lektion aktualisieren')) {
                    Set-PnPListItem -List 'Lektionen' -Identity $item.Id -Values @{ Title = $title; LmsLpAssets = $json } | Out-Null
                    $summary.Aktualisiert++
                    Write-Log "Aktualisiert: $title ($($steps.Count) Schritte)"
                }
            }
            else {
                $order++
                if ($PSCmdlet.ShouldProcess($title, 'Lektion anlegen')) {
                    Add-PnPListItem -List 'Lektionen' -Values @{
                        Title          = $title
                        LmsKurs        = $CourseId
                        LmsModul       = $ModuleId
                        LmsReihenfolge = $order
                        LmsTyp         = 'LP-Playlist'
                        LmsExterneId   = $id
                        LmsLpAssets    = $json
                    } | Out-Null
                    $summary.Neu++
                    Write-Log "Neu: $title ($($steps.Count) Schritte)"
                }
            }
        }
        catch {
            $summary.Fehler++
            Write-Log "Playlist ${id}: $($_.Exception.Message)" 'ERROR'
        }
    }
}
finally {
    Write-Log ("Zusammenfassung: {0} neu, {1} aktualisiert, {2} unverändert, {3} Fehler. Log: {4}" -f $summary.Neu, $summary.Aktualisiert, $summary.Unveraendert, $summary.Fehler, $LogPath)
}
