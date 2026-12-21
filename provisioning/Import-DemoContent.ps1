#Requires -Version 7
#Requires -Modules PnP.PowerShell
<#
.SYNOPSIS
    Importiert die Demo-Kurse ins Lernportal – oder entfernt sie wieder.

.DESCRIPTION
    Liest alle Kursdateien (*.json) neben dem Script bzw. im Repo unter demo/ und legt je Kurs
    Module, Lektionen und Quizfragen an. Enthalten sind «Security Awareness für Microsoft 365»,
    «So nutzt du Lernwerk» und «So nutzt du Wissenswerk». Mit -ContentPath lassen sich einzelne
    Dateien wählen. Kursbilder und Videos landen in der Bibliothek «Lernmedien».

    Ein Kurs wird am Titel erkannt. Existiert er schon, bricht das Script ab; mit -Replace wird
    er zuerst entfernt und neu angelegt, mit -Remove nur entfernt. Fortschritt und Audit-Log
    in der LMS-API bleiben davon unberührt.

    Voraussetzung: Die Listen sind mit New-LmsLists.ps1 angelegt.

.PARAMETER GroupIds
    Optional: Objekt-IDs von Entra-Gruppen, denen der Kurs als Pflichtschulung zugewiesen wird
    (z. B. eine Testgruppe). Ohne Angabe ist der Kurs im Katalog sichtbar, aber niemandem zugewiesen.

.PARAMETER VideoUrl
    Optional: eigene Einbettungs-URL für das Video (z. B. aus Stream «Teilen › Einbetten»).
    Ohne Angabe wird das mitgelieferte Video hochgeladen.

.EXAMPLE
    ./Import-DemoContent.ps1 -SiteUrl https://contoso.sharepoint.com/sites/lernportal -ClientId <id> -Tenant contoso.onmicrosoft.com -WhatIf

.EXAMPLE
    ./Import-DemoContent.ps1 -SiteUrl https://contoso.sharepoint.com/sites/lernportal -ClientId <id> -Tenant contoso.onmicrosoft.com `
        -GroupIds 11111111-2222-3333-4444-555555555555 -Replace

.EXAMPLE
    ./Import-DemoContent.ps1 -SiteUrl https://contoso.sharepoint.com/sites/lernportal -ClientId <id> -Tenant contoso.onmicrosoft.com -Remove

.EXAMPLE
    # Nur das Kursbild hochladen und beim bestehenden Kurs setzen (Fortschritt bleibt erhalten)
    ./Import-DemoContent.ps1 -SiteUrl https://contoso.sharepoint.com/sites/lernportal -ClientId <id> -Tenant contoso.onmicrosoft.com -UpdateImage
#>
[CmdletBinding(SupportsShouldProcess, DefaultParameterSetName = 'Import')]
param(
    [Parameter(Mandatory)] [string] $SiteUrl,
    [Parameter(Mandatory)] [string] $ClientId,
    [Parameter(Mandatory)] [string] $Tenant,
    [string] $CertificatePath,
    [string[]] $ContentPath = $(
        # Neben dem Script (entpacktes Demo-Paket) oder im Repo unter demo/
        $dir = if (Get-ChildItem -Path $PSScriptRoot -Filter '*.json' -File -ErrorAction SilentlyContinue) { $PSScriptRoot } else { Join-Path $PSScriptRoot '..' 'demo' }
        @(Get-ChildItem -Path $dir -Filter '*.json' -File -ErrorAction SilentlyContinue | Sort-Object Name | ForEach-Object FullName)
    ),
    [Parameter(ParameterSetName = 'Import')] [string[]] $GroupIds = @(),
    [Parameter(ParameterSetName = 'Import')] [string] $VideoUrl,
    [Parameter(ParameterSetName = 'Import')] [switch] $Replace,
    [Parameter(ParameterSetName = 'Image', Mandatory)] [switch] $UpdateImage,
    [Parameter(ParameterSetName = 'Remove', Mandatory)] [switch] $Remove,
    [string] $MediaLibrary = 'Lernmedien',
    [string] $LogPath = (Join-Path ([System.IO.Path]::GetTempPath()) "lms-demo-$(Get-Date -Format yyyyMMdd-HHmmss).log")
)

$ErrorActionPreference = 'Stop'
$summary = [ordered]@{ Kurs = 0; Module = 0; Lektionen = 0; Fragen = 0; Entfernt = 0; Fehler = 0 }

function Write-Log([string] $Message, [string] $Level = 'INFO') {
    $line = "{0} [{1}] {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
    Write-Host $line
    Add-Content -Path $LogPath -Value $line
}

function Invoke-WithRetry([scriptblock] $Action) {
    for ($i = 0; ; $i++) {
        try { return & $Action }
        catch {
            $msg = $_.Exception.Message
            if ($i -lt 4 -and ($msg -match '429|503|throttl')) { Start-Sleep -Seconds ([math]::Pow(2, $i + 1)); continue }
            throw
        }
    }
}

function Remove-DemoCourse([string] $Title) {
    $course = Get-PnPListItem -List 'Kurse' -PageSize 500 | Where-Object { $_['Title'] -eq $Title } | Select-Object -First 1
    if (-not $course) { Write-Log "Kein Kurs «$Title» vorhanden."; return }
    $cid = $course.Id
    $lessons = Get-PnPListItem -List 'Lektionen' -PageSize 500 | Where-Object { $_['LmsKurs'].LookupId -eq $cid }
    $lessonIds = @($lessons | ForEach-Object { $_.Id })
    $questions = Get-PnPListItem -List 'Quizfragen' -PageSize 500 | Where-Object { $lessonIds -contains $_['LmsLektion'].LookupId }
    $modules = Get-PnPListItem -List 'Module' -PageSize 500 | Where-Object { $_['LmsKurs'].LookupId -eq $cid }

    if (-not $PSCmdlet.ShouldProcess("Kurs «$Title» (ID $cid)", "Entfernen inkl. $(@($modules).Count) Module, $($lessonIds.Count) Lektionen, $(@($questions).Count) Fragen")) { return }
    foreach ($q in $questions) { Invoke-WithRetry { Remove-PnPListItem -List 'Quizfragen' -Identity $q.Id -Force -Recycle | Out-Null }; $summary.Entfernt++ }
    foreach ($l in $lessons) { Invoke-WithRetry { Remove-PnPListItem -List 'Lektionen' -Identity $l.Id -Force -Recycle | Out-Null }; $summary.Entfernt++ }
    foreach ($m in $modules) { Invoke-WithRetry { Remove-PnPListItem -List 'Module' -Identity $m.Id -Force -Recycle | Out-Null }; $summary.Entfernt++ }
    Invoke-WithRetry { Remove-PnPListItem -List 'Kurse' -Identity $cid -Force -Recycle | Out-Null }
    $summary.Entfernt++
    Write-Log "Kurs «$Title» entfernt (im Papierkorb wiederherstellbar)."
}

function Get-MediaLibrary {
    $lib = Get-PnPList -Identity $MediaLibrary -ErrorAction SilentlyContinue
    if (-not $lib -and $PSCmdlet.ShouldProcess($MediaLibrary, 'Dokumentbibliothek anlegen')) {
        $lib = New-PnPList -Title $MediaLibrary -Template DocumentLibrary -OnQuickLaunch:$false
        Write-Log "Bibliothek «$MediaLibrary» angelegt."
    }
    return $lib
}

function Get-ImageUrl([string] $LocalPath) {
    if (-not (Test-Path $LocalPath)) { Write-Log "Kursbild nicht gefunden: $LocalPath" 'WARN'; return '' }
    if (-not (Get-MediaLibrary)) { return '' }
    if (-not $PSCmdlet.ShouldProcess((Split-Path $LocalPath -Leaf), "Kursbild nach «$MediaLibrary» hochladen")) { return '' }
    $file = Invoke-WithRetry { Add-PnPFile -Path $LocalPath -Folder $MediaLibrary }
    Write-Log "Kursbild hochgeladen: $($file.ServerRelativeUrl)"
    $uri = [Uri]$SiteUrl
    return "$($uri.Scheme)://$($uri.Host)$($file.ServerRelativeUrl)"
}

function Get-VideoEmbedUrl([string] $LocalPath) {
    $lib = Get-MediaLibrary
    if (-not $lib) { return '' }
    if (-not $PSCmdlet.ShouldProcess((Split-Path $LocalPath -Leaf), "Video nach «$MediaLibrary» hochladen")) { return '' }
    $file = Invoke-WithRetry { Add-PnPFile -Path $LocalPath -Folder $MediaLibrary }
    $item = Get-PnPFile -Url $file.ServerRelativeUrl -AsListItem
    $uniqueId = $item['UniqueId']
    Write-Log "Video hochgeladen: $($file.ServerRelativeUrl)"
    # Einbettung über den Stream-Player von SharePoint
    return "$($SiteUrl.TrimEnd('/'))/_layouts/15/embed.aspx?UniqueId=$uniqueId"
}

try {
    if (-not $ContentPath -or $ContentPath.Count -eq 0) { throw 'Keine Kursdateien (*.json) gefunden. Mit -ContentPath angeben.' }

    $params = @{ Url = $SiteUrl; ClientId = $ClientId; Tenant = $Tenant }
    if ($CertificatePath) { $params.CertificatePath = $CertificatePath } else { $params.Interactive = $true }
    Connect-PnPOnline @params
    foreach ($list in 'Kurse', 'Module', 'Lektionen', 'Quizfragen') {
        if (-not (Get-PnPList -Identity $list -ErrorAction SilentlyContinue)) {
            throw "Liste «$list» fehlt. Bitte zuerst New-LmsLists.ps1 ausführen."
        }
    }

    foreach ($file in $ContentPath) {
    $content = Get-Content -Path $file -Raw -Encoding utf8 | ConvertFrom-Json -Depth 20
    $title = $content.course.Title
    Write-Log "--- $title ($(Split-Path $file -Leaf))"

    if ($Remove) {
        Remove-DemoCourse $title
        continue
    }

    $imageUrl = ''
    if ($content.image) { $imageUrl = Get-ImageUrl (Join-Path (Split-Path $file -Parent) $content.image) }

    if ($UpdateImage) {
        $course = Get-PnPListItem -List 'Kurse' -PageSize 500 | Where-Object { $_['Title'] -eq $title } | Select-Object -First 1
        if (-not $course) { Write-Log "Kurs «$title» nicht gefunden – übersprungen. Zuerst ohne -UpdateImage importieren." 'WARN'; continue }
        if ($imageUrl -and $PSCmdlet.ShouldProcess($title, 'Kursbild setzen')) {
            Invoke-WithRetry { Set-PnPListItem -List 'Kurse' -Identity $course.Id -Values @{ LmsBildUrl = $imageUrl } | Out-Null }
            Write-Log "Kursbild bei «$title» gesetzt."
        }
        continue
    }

    $existing = Get-PnPListItem -List 'Kurse' -PageSize 500 | Where-Object { $_['Title'] -eq $title } | Select-Object -First 1
    if ($existing) {
        if (-not $Replace) { Write-Log "Kurs «$title» existiert bereits (ID $($existing.Id)) – übersprungen. Mit -Replace neu anlegen." 'WARN'; continue }
        Remove-DemoCourse $title
    }

    # --- Kurs ----------------------------------------------------------------
    $courseValues = @{}
    foreach ($p in $content.course.PSObject.Properties) { $courseValues[$p.Name] = $p.Value }
    if ($imageUrl) { $courseValues['LmsBildUrl'] = $imageUrl }
    # Gruppen nur bei Pflichtschulungen eintragen
    if ($GroupIds.Count -gt 0 -and $content.course.LmsPflicht) { $courseValues['LmsPflichtGruppen'] = ($GroupIds -join ',') }
    $courseId = 0
    if ($PSCmdlet.ShouldProcess($title, 'Kurs anlegen')) {
        $course = Invoke-WithRetry { Add-PnPListItem -List 'Kurse' -Values $courseValues }
        $courseId = $course.Id
        $summary.Kurs++
        Write-Log "Kurs «$title» angelegt (ID $courseId)."
    }

    # --- Module, Lektionen, Fragen, Video -----------------------------------
    $videoEmbed = if ($content.modules.lessons | Where-Object { $_.video }) { $VideoUrl } else { '' }
    $order = 0
    foreach ($m in $content.modules) {
        $order++
        $moduleId = 0
        if ($PSCmdlet.ShouldProcess($m.Title, 'Modul anlegen')) {
            $module = Invoke-WithRetry { Add-PnPListItem -List 'Module' -Values @{ Title = $m.Title; LmsKurs = $courseId; LmsReihenfolge = $order } }
            $moduleId = $module.Id
            $summary.Module++
        }

        $lessonOrder = 0
        foreach ($l in $m.lessons) {
            $lessonOrder++
            $values = @{
                Title          = $l.Title
                LmsKurs        = $courseId
                LmsModul       = $moduleId
                LmsReihenfolge = $lessonOrder
                LmsTyp         = $l.LmsTyp
                LmsExterneId   = $l.key
            }
            foreach ($f in 'LmsInhalt', 'LmsDauerMin', 'LmsAnzahlFragen', 'LmsMaxVersuche', 'LmsMischen', 'LmsTeilpunkte') {
                if ($null -ne $l.$f) { $values[$f] = $l.$f }
            }
            if ($l.video) {
                if (-not $videoEmbed) {
                    $videoEmbed = Get-VideoEmbedUrl (Join-Path (Split-Path $file -Parent) $l.video)
                }
                $values['LmsUrl'] = $videoEmbed
            }

            $lessonId = 0
            if ($PSCmdlet.ShouldProcess($l.Title, "Lektion ($($l.LmsTyp)) anlegen")) {
                $lesson = Invoke-WithRetry { Add-PnPListItem -List 'Lektionen' -Values $values }
                $lessonId = $lesson.Id
                $summary.Lektionen++
            }

            $qOrder = 0
            foreach ($q in $l.questions) {
                $qOrder++
                if ($PSCmdlet.ShouldProcess($q.Title, 'Quizfrage anlegen')) {
                    Invoke-WithRetry {
                        Add-PnPListItem -List 'Quizfragen' -Values @{
                            Title          = $q.Title
                            LmsLektion     = $lessonId
                            LmsAntworten   = ($q.answers -join "`n")
                            LmsKorrekt     = $q.correct
                            LmsReihenfolge = $qOrder
                            LmsPool        = $q.pool
                            LmsMehrfach    = [bool]$q.multiple
                        }
                    } | Out-Null
                    $summary.Fragen++
                }
            }
        }
    }
    Write-Log "Kurs «$title» importiert. Im Kurskatalog sichtbar (Cache der API: bis 5 Minuten)."
    if ($GroupIds.Count -gt 0) { Write-Log 'Die Zuweisung an die Gruppen erfolgt beim nächsten Lauf des Timers (täglich 05:15 UTC) oder per manuellem Start von «assignmentSync».' }
    }
}
catch {
    $summary.Fehler++
    Write-Log $_.Exception.Message 'ERROR'
    throw
}
finally {
    Write-Log ("Zusammenfassung: Kurs {0}, Module {1}, Lektionen {2}, Fragen {3}, entfernt {4}, Fehler {5}. Log: {6}" -f `
        $summary.Kurs, $summary.Module, $summary.Lektionen, $summary.Fragen, $summary.Entfernt, $summary.Fehler, $LogPath)
}
