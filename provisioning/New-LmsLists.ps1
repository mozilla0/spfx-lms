#Requires -Version 7
#Requires -Modules PnP.PowerShell
<#
.SYNOPSIS
    Legt die SharePoint-Listen des Lernportals an: Kurse, Module, Lektionen, Quizfragen.

.DESCRIPTION
    Idempotent: Bestehende Listen und Felder werden nicht verändert, nur fehlende ergänzt.
    Die Liste «Quizfragen» erhält eigene Berechtigungen (nur Besitzer), damit Lernende die
    Lösungen nicht lesen können. Optional erhält die Managed Identity / App der LMS-API
    Schreibrechte auf die Website (Sites.Selected).

.PARAMETER SiteUrl
    URL der Lernportal-Website.

.PARAMETER ClientId
    Client-ID der App-Registrierung für PnP.PowerShell.

.PARAMETER Tenant
    Tenant, z. B. contoso.onmicrosoft.com.

.PARAMETER CertificatePath
    Pfad zum PFX-Zertifikat der App-Registrierung. Ohne Angabe: interaktive Anmeldung.

.PARAMETER ApiAppId
    Optional: App-ID (Client-ID) der Managed Identity der LMS-API, die Sites.Selected «write» erhalten soll.

.EXAMPLE
    ./New-LmsLists.ps1 -SiteUrl https://contoso.sharepoint.com/sites/lernportal -ClientId <id> -Tenant contoso.onmicrosoft.com -WhatIf

.EXAMPLE
    ./New-LmsLists.ps1 -SiteUrl https://contoso.sharepoint.com/sites/lernportal -ClientId <id> -Tenant contoso.onmicrosoft.com `
        -CertificatePath ./pnp.pfx -ApiAppId 11111111-2222-3333-4444-555555555555
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)] [string] $SiteUrl,
    [Parameter(Mandatory)] [string] $ClientId,
    [Parameter(Mandatory)] [string] $Tenant,
    [string] $CertificatePath,
    [string] $ApiAppId,
    [string] $LogPath = (Join-Path ([System.IO.Path]::GetTempPath()) "lms-lists-$(Get-Date -Format yyyyMMdd-HHmmss).log")
)

$ErrorActionPreference = 'Stop'
$summary = [ordered]@{ ListenNeu = 0; FelderNeu = 0; Fehler = 0 }

function Write-Log([string] $Message, [string] $Level = 'INFO') {
    $line = "{0} [{1}] {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
    Write-Host $line
    Add-Content -Path $LogPath -Value $line
}

function Connect-Site {
    $params = @{ Url = $SiteUrl; ClientId = $ClientId; Tenant = $Tenant }
    if ($CertificatePath) { $params.CertificatePath = $CertificatePath } else { $params.Interactive = $true }
    Connect-PnPOnline @params
}

function Ensure-List([string] $Title, [string] $Url) {
    $list = Get-PnPList -Identity $Title -ErrorAction SilentlyContinue
    if ($list) { return $list }
    if ($PSCmdlet.ShouldProcess($Title, 'Liste anlegen')) {
        $list = New-PnPList -Title $Title -Url "Lists/$Url" -Template GenericList -OnQuickLaunch:$false
        Set-PnPList -Identity $Title -EnableVersioning $true -MajorVersions 50 | Out-Null
        $summary.ListenNeu++
        Write-Log "Liste «$Title» angelegt."
    }
    return $list
}

function Ensure-Field([string] $List, [string] $InternalName, [string] $Xml) {
    $existing = Get-PnPField -List $List -Identity $InternalName -ErrorAction SilentlyContinue
    if ($existing) { return }
    if ($PSCmdlet.ShouldProcess("$List/$InternalName", 'Feld anlegen')) {
        try {
            Add-PnPFieldFromXml -List $List -FieldXml $Xml | Out-Null
            $summary.FelderNeu++
            Write-Log "Feld $InternalName in «$List» angelegt."
        }
        catch {
            $summary.Fehler++
            Write-Log "Feld $InternalName in «$List»: $($_.Exception.Message)" 'ERROR'
        }
    }
}

function Field([string] $Name, [string] $Display, [string] $Type, [string] $Extra = '', [string] $Inner = '') {
    $id = [guid]::NewGuid()
    return "<Field ID='{$id}' Name='$Name' StaticName='$Name' DisplayName='$Display' Type='$Type' $Extra>$Inner</Field>"
}

function Choices([string[]] $Values, [string] $Default) {
    $c = ($Values | ForEach-Object { "<CHOICE>$_</CHOICE>" }) -join ''
    return "<Default>$Default</Default><CHOICES>$c</CHOICES>"
}

try {
    Write-Log "Verbinde mit $SiteUrl …"
    Connect-Site

    # --- Kurse -------------------------------------------------------------
    $null = Ensure-List 'Kurse' 'Kurse'
    Ensure-Field 'Kurse' 'LmsBeschreibung'    (Field 'LmsBeschreibung' 'Beschreibung' 'Note' "NumLines='4' RichText='FALSE'")
    Ensure-Field 'Kurse' 'LmsLernziele'       (Field 'LmsLernziele' 'Lernziele (eins pro Zeile)' 'Note' "NumLines='6' RichText='FALSE'")
    Ensure-Field 'Kurse' 'LmsKategorie'       (Field 'LmsKategorie' 'Kategorie' 'Choice' "FillInChoice='TRUE'" (Choices @('M365', 'Sicherheit', 'Onboarding', 'Fachlich') 'M365'))
    Ensure-Field 'Kurse' 'LmsDauerMin'        (Field 'LmsDauerMin' 'Dauer (Min.)' 'Number' "Min='0' Decimals='0'")
    Ensure-Field 'Kurse' 'LmsPflicht'         (Field 'LmsPflicht' 'Pflichtschulung' 'Boolean' '' '<Default>0</Default>')
    Ensure-Field 'Kurse' 'LmsPflichtGruppen'  (Field 'LmsPflichtGruppen' 'Pflicht für Entra-Gruppen (IDs, kommagetrennt)' 'Note' "NumLines='2' RichText='FALSE'")
    Ensure-Field 'Kurse' 'LmsFristTage'       (Field 'LmsFristTage' 'Frist ab Zuweisung (Tage)' 'Number' "Min='1' Decimals='0'" '<Default>30</Default>')
    Ensure-Field 'Kurse' 'LmsGueltigMonate'   (Field 'LmsGueltigMonate' 'Gültigkeit Zertifikat (Monate, 0 = unbegrenzt)' 'Number' "Min='0' Decimals='0'" '<Default>12</Default>')
    Ensure-Field 'Kurse' 'LmsBestehenProzent' (Field 'LmsBestehenProzent' 'Bestanden ab (%)' 'Number' "Min='0' Max='100' Decimals='0'" '<Default>80</Default>')
    Ensure-Field 'Kurse' 'LmsVerantwortlich'  (Field 'LmsVerantwortlich' 'Verantwortliche Stelle' 'Text' "MaxLength='255'")
    Ensure-Field 'Kurse' 'LmsVersion'         (Field 'LmsVersion' 'Version' 'Text' "MaxLength='50'")
    Ensure-Field 'Kurse' 'LmsVersionErzwingen' (Field 'LmsVersionErzwingen' 'Neue Version neu absolvieren' 'Boolean' '' '<Default>0</Default>')
    Ensure-Field 'Kurse' 'LmsBildUrl'         (Field 'LmsBildUrl' 'Bild-URL' 'Text' "MaxLength='255'")
    Ensure-Field 'Kurse' 'LmsAktiv'           (Field 'LmsAktiv' 'Aktiv' 'Boolean' '' '<Default>1</Default>')

    $coursesList = Get-PnPList -Identity 'Kurse' -ErrorAction SilentlyContinue

    # --- Module ------------------------------------------------------------
    $null = Ensure-List 'Module' 'Module'
    if ($coursesList) {
        Ensure-Field 'Module' 'LmsKurs' (Field 'LmsKurs' 'Kurs' 'Lookup' "List='{$($coursesList.Id)}' ShowField='Title' Required='TRUE' Indexed='TRUE'")
    }
    Ensure-Field 'Module' 'LmsReihenfolge' (Field 'LmsReihenfolge' 'Reihenfolge' 'Number' "Decimals='0'" '<Default>1</Default>')
    $modulesList = Get-PnPList -Identity 'Module' -ErrorAction SilentlyContinue

    # --- Lektionen ---------------------------------------------------------
    $null = Ensure-List 'Lektionen' 'Lektionen'
    if ($coursesList) {
        Ensure-Field 'Lektionen' 'LmsKurs' (Field 'LmsKurs' 'Kurs' 'Lookup' "List='{$($coursesList.Id)}' ShowField='Title' Required='TRUE' Indexed='TRUE'")
    }
    if ($modulesList) {
        Ensure-Field 'Lektionen' 'LmsModul' (Field 'LmsModul' 'Modul' 'Lookup' "List='{$($modulesList.Id)}' ShowField='Title' Required='TRUE' Indexed='TRUE'")
    }
    Ensure-Field 'Lektionen' 'LmsReihenfolge'   (Field 'LmsReihenfolge' 'Reihenfolge' 'Number' "Decimals='0'" '<Default>1</Default>')
    Ensure-Field 'Lektionen' 'LmsTyp'           (Field 'LmsTyp' 'Typ' 'Choice' "Required='TRUE'" (Choices @('Text', 'Video', 'Seite', 'Datei', 'LP-Playlist', 'SCORM', 'Quiz') 'Text'))
    Ensure-Field 'Lektionen' 'LmsInhalt'        (Field 'LmsInhalt' 'Inhalt' 'Note' "NumLines='12' RichText='TRUE' RichTextMode='FullHtml'")
    Ensure-Field 'Lektionen' 'LmsUrl'           (Field 'LmsUrl' 'URL (Video-Einbettung, Seite, Datei)' 'Note' "NumLines='2' RichText='FALSE'")
    Ensure-Field 'Lektionen' 'LmsDauerMin'      (Field 'LmsDauerMin' 'Dauer (Min.)' 'Number' "Min='0' Decimals='0'")
    Ensure-Field 'Lektionen' 'LmsExterneId'     (Field 'LmsExterneId' 'Externe ID (LP-Playlist / SCORM-Kurs)' 'Text' "MaxLength='255' Indexed='TRUE'")
    Ensure-Field 'Lektionen' 'LmsScormAnbieter' (Field 'LmsScormAnbieter' 'SCORM-Dienst' 'Choice' '' (Choices @('openscorm', 'scormcloud') 'openscorm'))
    Ensure-Field 'Lektionen' 'LmsLpAssets'      (Field 'LmsLpAssets' 'LP-Schritte (JSON, wird importiert)' 'Note' "NumLines='4' RichText='FALSE'")
    Ensure-Field 'Lektionen' 'LmsMaxVersuche'   (Field 'LmsMaxVersuche' 'Max. Quiz-Versuche' 'Number' "Min='1' Decimals='0'" '<Default>3</Default>')
    Ensure-Field 'Lektionen' 'LmsAnzahlFragen'  (Field 'LmsAnzahlFragen' 'Fragen pro Versuch (0 = alle)' 'Number' "Min='0' Decimals='0'" '<Default>0</Default>')
    Ensure-Field 'Lektionen' 'LmsMischen'       (Field 'LmsMischen' 'Fragen und Antworten mischen' 'Boolean' '' '<Default>1</Default>')
    Ensure-Field 'Lektionen' 'LmsTeilpunkte'    (Field 'LmsTeilpunkte' 'Teilpunkte bei Mehrfachauswahl' 'Boolean' '' '<Default>0</Default>')
    $lessonsList = Get-PnPList -Identity 'Lektionen' -ErrorAction SilentlyContinue

    # --- Quizfragen (gesperrt) ---------------------------------------------
    $null = Ensure-List 'Quizfragen' 'Quizfragen'
    if ($lessonsList) {
        Ensure-Field 'Quizfragen' 'LmsLektion' (Field 'LmsLektion' 'Lektion (Typ Quiz)' 'Lookup' "List='{$($lessonsList.Id)}' ShowField='Title' Required='TRUE' Indexed='TRUE'")
    }
    Ensure-Field 'Quizfragen' 'LmsAntworten'   (Field 'LmsAntworten' 'Antworten (eine pro Zeile)' 'Note' "NumLines='6' RichText='FALSE' Required='TRUE'")
    Ensure-Field 'Quizfragen' 'LmsKorrekt'     (Field 'LmsKorrekt' 'Korrekte Antworten (Nummern, z. B. 2 oder 1,3; 0 = keine)' 'Text' "MaxLength='50' Required='TRUE'")
    Ensure-Field 'Quizfragen' 'LmsReihenfolge' (Field 'LmsReihenfolge' 'Reihenfolge' 'Number' "Decimals='0'" '<Default>1</Default>')
    Ensure-Field 'Quizfragen' 'LmsPool'        (Field 'LmsPool' 'Fragepool (Thema)' 'Text' "MaxLength='100'")
    Ensure-Field 'Quizfragen' 'LmsMehrfach'    (Field 'LmsMehrfach' 'Mehrfachauswahl (Kästchen)' 'Boolean' '' '<Default>0</Default>')

    if ($PSCmdlet.ShouldProcess('Quizfragen', 'Berechtigungen auf Besitzer beschränken')) {
        $quiz = Get-PnPList -Identity 'Quizfragen' -Includes HasUniqueRoleAssignments
        if (-not $quiz.HasUniqueRoleAssignments) {
            Set-PnPList -Identity 'Quizfragen' -BreakRoleInheritance -CopyRoleAssignments:$false -ClearSubscopes | Out-Null
            Write-Log 'Quizfragen: Vererbung aufgehoben.'
        }
        # Rollenname ist sprachabhängig («Vollzugriff», «Full Control» …) – darum über den Rollentyp suchen.
        # Wird bei jedem Lauf geprüft, damit ein abgebrochener Lauf die Liste nicht ohne Besitzer zurücklässt.
        $fullControl = (Get-PnPRoleDefinition | Where-Object { $_.RoleTypeKind -eq 'Administrator' } | Select-Object -First 1).Name
        $owners = Get-PnPGroup -AssociatedOwnerGroup
        $ra = Get-PnPProperty -ClientObject (Get-PnPList -Identity 'Quizfragen') -Property RoleAssignments
        $hasOwners = $false
        foreach ($r in $ra) {
            Get-PnPProperty -ClientObject $r -Property Member | Out-Null
            if ($r.Member.Id -eq $owners.Id) { $hasOwners = $true }
        }
        if (-not $hasOwners) {
            Set-PnPListPermission -Identity 'Quizfragen' -Group $owners -AddRole $fullControl | Out-Null
            Write-Log "Quizfragen: nur Besitzer berechtigt ($fullControl)."
        }
    }

    # --- Sites.Selected für die LMS-API --------------------------------------
    if ($ApiAppId -and $PSCmdlet.ShouldProcess($SiteUrl, "Sites.Selected write für $ApiAppId")) {
        Grant-PnPAzureADAppSitePermission -AppId $ApiAppId -DisplayName 'LMS-API' -Permissions Write -Site $SiteUrl | Out-Null
        Write-Log "Sites.Selected (write) für App $ApiAppId erteilt."
    }
}
catch {
    $summary.Fehler++
    Write-Log $_.Exception.Message 'ERROR'
    throw
}
finally {
    Write-Log ("Zusammenfassung: {0} Listen neu, {1} Felder neu, {2} Fehler. Log: {3}" -f $summary.ListenNeu, $summary.FelderNeu, $summary.Fehler, $LogPath)
}
