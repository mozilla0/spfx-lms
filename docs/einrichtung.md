# Einrichtung

> **Fertige Pakete:** Unter *Releases* auf GitHub liegen `lernwerk.sppkg` und `lernwerk-api.zip` zum Herunterladen – sie werden beim Veröffentlichen eines Releases automatisch gebaut.

## 1. App-Registrierung für die API

**Per Script (empfohlen):** legt alles unten Beschriebene an, inklusive Logo, und kann der Managed
Identity gleich die Graph-Berechtigungen geben.

```powershell
./provisioning/New-LmsApiApp.ps1 -TenantId contoso.onmicrosoft.com -WhatIf
./provisioning/New-LmsApiApp.ps1 -TenantId contoso.onmicrosoft.com `
    -AdminMembers 'anna@contoso.ch' -FunctionPrincipalId <Principal-ID der Function App>
```

Das Script legt dabei die Sicherheitsgruppe **SG-LMS-Admins** an (du wirst Besitzer) und weist ihr die
Rolle `LMS.Admin` zu. Admins verwaltest du danach nur noch über die Mitglieder dieser Gruppe.
Eine bestehende Gruppe verwendest du mit `-AdminGroupId`, ganz ohne Gruppe mit `-SkipAdminGroup`.

Benötigt die Module `Microsoft.Graph.Authentication`, `Microsoft.Graph.Applications` und
`Microsoft.Graph.Groups` sowie Rollen wie «Anwendungsadministrator» und «Gruppenadministrator»
(für `-FunctionPrincipalId` «Administrator für privilegierte Rollen»).

**Von Hand:**


1. Entra ID › App-Registrierungen › Neu: Anzeigename genau **lms-api** (einzelner Tenant). Das Webpart fordert die Berechtigung über diesen Namen an (`webApiPermissionRequests` in `spfx/config/package-solution.json`); stimmt er nicht, meldet das Admin Center «Die angeforderte Berechtigung ist ungültig».
2. «Eine API verfügbar machen»: App-ID-URI `api://lms-api` setzen, Scope `user_impersonation` anlegen
   (Admins und Benutzer dürfen zustimmen).
3. App-Rolle `LMS.Admin` anlegen (zulässige Mitgliedstypen: Benutzer/Gruppen) und unter
   Unternehmensanwendungen den Admins zuweisen.
4. Im Manifest `requestedAccessTokenVersion` auf `2` setzen (empfohlen; v1 wird ebenfalls akzeptiert).

## 2. Function App

**Per Script (empfohlen),** aus dem geklonten Repo:

```powershell
./provisioning/New-LmsFunctionApp.ps1 -SubscriptionId <id> `
    -TenantId <tenant-id> -ApiAudience 'api://lms-api,<app-id>' `
    -SharePointHost contoso.sharepoint.com -SitePath /sites/app-lms -WhatIf
```

Die Namen folgen der Azure-Konvention `<typ>-<workload>-<umgebung>-<region>-<instanz>`:
`rg-lernwerk-prod-chno-001`, `func-lernwerk-prod-chno-001`, `asp-lernwerk-prod-chno-001` und
`stlernwerkprodchno001`. Anpassen mit `-Environment`, `-RegionCode` und `-Instance`, einzeln
überschreiben mit `-ResourceGroupName`, `-Name`, `-PlanName` und `-StorageAccountName`.

Standard ist **Flex Consumption auf Linux, ohne «Always Ready»**: Ohne Aufrufe entstehen keine Kosten
für die Rechenzeit, abgerechnet wird nur die tatsächliche Laufzeit. Nach längerem Leerlauf dauert der
erste Aufruf etwas länger (Kaltstart). Timer laufen auf Flex in UTC. Das Script prüft, ob Flex in der
gewählten Region verfügbar ist (`-Location`, Standard `switzerlandnorth`).
Alternativen: `-Plan WindowsConsumption` (ebenfalls ohne Grundkosten) oder `-Plan Dedicated`
(App Service B1 mit «Always On», kein Kaltstart, fixe Monatskosten).
Node 24, weil Microsoft den Support für Node 22 am 30. April 2027 beendet. Das Script legt Storage,
Function App, Managed Identity, App Settings (inkl. erzeugter Secrets) und CORS an, baut die API und
deployt sie. Am Schluss gibt es die API-Adresse für das Webpart und die nächsten Befehle aus.

**Von Hand:**


1. Function App anlegen: Flex Consumption (Linux), Node 24, ohne «Always Ready», Region Schweiz Nord.
2. Systemzugewiesene Managed Identity aktivieren.
3. App Settings gemäss [`api/local.settings.sample.json`](../api/local.settings.sample.json) setzen.
   Secrets (`LMS_PSEUDONYM_SECRET`, `SCORMCLOUD_SECRET_KEY`, `SCORM_WEBHOOK_SECRET`) als Key-Vault-Referenzen.
   Der Timer läuft um 05:15 in der Zeitzone der Function App. Wo der Plan `WEBSITE_TIME_ZONE` unterstützt,
   `Europe/Zurich` (Linux) bzw. `W. Europe Standard Time` (Windows) setzen; sonst gilt UTC.
4. CORS: nur `https://<tenant>.sharepoint.com`.
5. Deployment: `cd api && npm ci && npm run build && func azure functionapp publish <name>`.

### Graph-Berechtigungen der Managed Identity

Managed Identities bekommen Application-Berechtigungen per PowerShell/Graph (nicht im Portal):

| Berechtigung | Wofür |
|---|---|
| `Sites.Selected` | Listen lesen, SCORM-Lektionen anlegen (Recht pro Website, siehe Schritt 3) |
| `GroupMember.Read.All` | Mitglieder der Pflichtgruppen |
| `User.Read.All` | Direkt Unterstellte für «Mein Team» |
| `Mail.Send` (optional) | Erinnerungen; mit einer RBAC-for-Applications-Bereichsgrenze auf das Absenderpostfach beschränken |

## 3. SharePoint-Listen

```powershell
./provisioning/New-LmsLists.ps1 -SiteUrl https://contoso.sharepoint.com/sites/lernportal `
    -ClientId <PnP-App-ID> -Tenant contoso.onmicrosoft.com -CertificatePath ./pnp.pfx `
    -ApiAppId <App-ID der Managed Identity> -WhatIf
```

Ohne `-WhatIf` ausführen, wenn die Vorschau stimmt. Das Script legt Kurse, Module, Lektionen und
Quizfragen an, sperrt die Quizfragen für Lernende und erteilt der API `Sites.Selected` (write).

Die Graph-Site-ID für `LMS_SITE_ID` erhältst du mit
`GET https://graph.microsoft.com/v1.0/sites/contoso.sharepoint.com:/sites/lernportal?$select=id`.

## 4. Webpart

```bash
cd spfx && npm ci && npm run build
```

1. `spfx/sharepoint/solution/spfx-lms.sppkg` in den App-Katalog laden
   (`Add-PnPApp -Path ./spfx-lms.sppkg -Scope Tenant -Publish -Overwrite`).
2. API-Zugriff genehmigen: SharePoint Admin Center › Erweitert › API-Zugriff › «lms-api / user_impersonation»
   (oder `Approve-PnPTenantServicePrincipalPermissionRequest`).
3. Webpart «Lernwerk» auf einer Seite einfügen (am besten eine Seite mit Layout «Ganze Seite»)
   und im Eigenschaftenbereich eintragen:
   - API-Adresse: `https://<function-app>.azurewebsites.net/api`
   - App-ID-URI: `api://lms-api`
   - Website mit den Kurslisten: leer lassen, wenn die Listen auf derselben Website liegen

## 5. Inhalte erfassen

1. **Kurse:** Titel, Beschreibung, Lernziele (eins pro Zeile), Kategorie, Pflicht, Pflichtgruppen
   (Objekt-IDs der Entra-Gruppen), Frist, Gültigkeit, Bestehensgrenze, Aktiv.
2. **Module:** Kurs und Reihenfolge.
3. **Lektionen:** Kurs, Modul, Reihenfolge, Typ und je nach Typ:
   - Text: Inhalt
   - Video: Einbettungs-URL (z. B. aus Stream «Teilen › Einbetten»)
   - Seite / Datei: URL
   - Quiz: Fragen in der Liste «Quizfragen», max. Versuche, Fragen pro Versuch, Mischen ja/nein,
     Teilpunkte bei Mehrfachauswahl ja/nein
   - LP-Playlist: per `Import-LearningPathways.ps1`
   - SCORM: per Import-Ansicht im Webpart (Rolle LMS-Admin)
4. **Quizfragen:** Frage, Lektion, Antworten (eine pro Zeile), korrekte Nummern (z. B. `2` oder `1,3`),
   optional ein Fragepool (Thema). Faustregel: mindestens doppelt so viele Fragen erfassen, wie pro Versuch gezogen werden.
   - **Einfachauswahl** (Optionsfelder): genau eine korrekte Nummer.
   - **Mehrfachauswahl** (Kästchen): automatisch bei mehreren korrekten Nummern, oder mit «Mehrfachauswahl»
     auch bei nur einer – dann verraten die Kästchen nicht, wie viele Antworten stimmen. Mit `0` ist keine
     Antwort richtig; dann ist die Frage nur gelöst, wenn nichts angekreuzt wird.
   - **Teilpunkte** (pro Quiz-Lektion): Mehrfachauswahl zählt (richtig angekreuzt − falsch angekreuzt) ÷ Anzahl
     richtiger Antworten, nie unter 0. Ohne Teilpunkte gilt «alles oder nichts». Einfachauswahl ist immer 0 oder 1.
5. **Kursversion:** Bei inhaltlichen Änderungen `Version` erhöhen. Muss die neue Version von allen neu
   absolviert werden, «Neue Version neu absolvieren» setzen; der Timer weist den Kurs in der nächsten Nacht neu zu.

Bestehende Websites: `New-LmsLists.ps1` erneut ausführen, es ergänzt nur die neuen Felder.

Zum Ausprobieren gibt es einen fertigen Demo-Kurs: siehe [`demo/README.md`](../demo/README.md).

## Lernende verwalten

Im Lernportal unter **Verwaltung › Lernende** (Rolle LMS.Admin) eine Person über die Personenauswahl (Name oder
E-Mail-Adresse) wählen. Pro Kurs gibt es drei Aktionen, jede mit Pflicht-Begründung fürs Audit-Log:

| Aktion | Wirkung | Audit-Log |
|---|---|---|
| Kurs zurücksetzen | Fortschritt, Quiz-Versuche und Zertifikat werden gelöscht; eine Pflichtschulung ist wieder offen | `course_reset` (Grund `admin_reset`, wer, Begründung) |
| Zertifikat widerrufen | wie Zurücksetzen; bereits geladene PDFs bleiben im Umlauf | `certificate_revoked` mit Prüfnummer, dann `course_reset` (Grund `revoked`) |
| Versuche freigeben | löscht die Versuche eines nicht bestandenen Quiz; übriger Fortschritt bleibt | `quiz_attempts_reset` |

Die Funktion braucht die Graph-Berechtigung `User.Read.All` der Managed Identity (wird mit
`New-LmsApiApp.ps1 -FunctionPrincipalId …` vergeben).

## Zertifikat gestalten

Am einfachsten direkt im Lernportal unter **Verwaltung › Zertifikat**: Logo, Eckbild (z. B. Bergsilhouette)
und Hintergrund hochladen, Logo links/Mitte/rechts und Eckbild in eine Ecke setzen (Breite 10–60 %),
Akzent- und Textfarbe, Aussteller und Rahmen einstellen, speichern und die Vorschau öffnen. Das Webpart
schreibt die Bilder und eine `einstellungen.json` in «Lernmedien/Zertifikat» (mit den Rechten der
angemeldeten Person, also Bearbeitungsrechte nötig). Die Einstellungen dort haben Vorrang vor den App
Settings unten.

Alternativ per Datei bzw. Script:

Das Zertifikat (PDF, A4 quer) kann ein Firmenlogo und einen Hintergrund enthalten. Beides liegt als
Datei in der Bibliothek **Lernmedien** im Ordner **Zertifikat** und lässt sich ohne Deployment austauschen:

| Datei | Wirkung |
|---|---|
| `logo.png` oder `logo.jpg` | Logo oben in der Mitte, max. 200 × 64 pt (z. B. 600 × 200 px, transparent) |
| `hintergrund.png` oder `hintergrund.jpg` | seitenfüllender Hintergrund, z. B. 3508 × 2480 px; den unteren Rand ruhig halten |
| `dekor.png` oder `dekor.jpg` | Eckbild, z. B. Bergsilhouette; Ecke und Breite in `einstellungen.json` bzw. im Webpart |

Farben und Aussteller sind App Settings der Function App:

| App Setting | Beispiel | Wirkung |
|---|---|---|
| `LMS_CERT_ACCENT` | `#3D5F82` | Farbe von Titel und Rahmen |
| `LMS_CERT_TEXT` | `#14181D` | Textfarbe (bei dunklem Hintergrund hell wählen) |
| `LMS_CERT_ISSUER` | `Contoso AG` | Aussteller unten rechts |
| `LMS_CERT_BORDER` | `false` | Rahmen aus; ohne Angabe nur ohne Hintergrund |
| `LMS_CERT_FOLDER` | `Lernmedien/Zertifikat` | anderer Ablageort |

Am einfachsten mit dem Script:

```powershell
./provisioning/Set-LmsCertificateBranding.ps1 -SiteUrl https://contoso.sharepoint.com/sites/app-lms `
    -ClientId <pnp-app-id> -Tenant contoso.onmicrosoft.com `
    -LogoPath ./logo.png -BackgroundPath ./hintergrund.jpg `
    -FunctionAppName func-lernwerk-prod-chno-001 -ResourceGroupName rg-lernwerk-prod-chno-001 `
    -Accent '#3D5F82' -Issuer 'Contoso AG' -WhatIf
```

Kontrolle im Lernportal unter **Verwaltung › Zertifikat › Vorschau öffnen** (nur mit Rolle
LMS.Admin). Die Vorschau lädt Logo und Hintergrund neu; ausgestellte Zertifikate übernehmen Änderungen
nach spätestens 10 Minuten.

## 6. Learning Pathways

```powershell
./provisioning/Import-LearningPathways.ps1 -SiteUrl <url> -ClientId <id> -Tenant <tenant> `
    -ManifestBaseUrl <Ordner mit playlists.json und assets.json> `
    -PlaylistIds 'id1','id2' -CourseId 3 -ModuleId 7 -WhatIf
```

Das Script ist idempotent und kann regelmässig laufen. Viele Microsoft-Seiten lassen sich nicht
einbetten; der Player bietet darum immer «In neuem Tab öffnen».

## 7. Audit-Archiv (WORM)

```powershell
# 1. Einrichten und testen – Richtlinie bleibt ungesperrt
./provisioning/New-AuditArchive.ps1 -SubscriptionId <id> -ResourceGroupName rg-lms `
    -StorageAccountName stlmsaudit01 -RetentionDays <Tage> -FunctionPrincipalId <Principal-ID der Function App> -WhatIf
```

Danach ohne `-WhatIf` ausführen und die ausgegebenen App Settings in der Function App setzen
(`LMS_AUDIT_ARCHIVE_URL`, `LMS_AUDIT_ARCHIVE_CONTAINER`, `LMS_AUDIT_ARCHIVE_START`).

Test: Timer `auditExport` im Portal manuell ausführen («Test/Run»), dann
`GET /api/reports/audit/verify?from=<Starttag>&to=<gestern>` aufrufen – Ergebnis muss `"ok": true` sein.

```powershell
# 2. Wenn alles stimmt: Richtlinie sperren (UNWIDERRUFLICH)
./provisioning/New-AuditArchive.ps1 … -Lock
```

Die Aufbewahrungsdauer (`-RetentionDays`) ist eine fachliche Vorgabe: mit Archivierung und Datenschutz
klären, bevor gesperrt wird. Eine gesperrte Frist lässt sich nur verlängern, nie verkürzen.
Auskunfts- und Löschbegehren betreffen dann nur Table Storage; die Archivdateien bleiben bis zum Fristende.

## 8. SCORM Cloud

1. App-ID und Secret Key in der SCORM-Cloud-Konsole erstellen und als App Settings hinterlegen.
2. Webhook (Registration Postback) auf
   `https://<function-app>.azurewebsites.net/api/scorm/webhook/scormcloud?secret=<SCORM_WEBHOOK_SECRET>` setzen.
3. Datenschutz: SCORM Cloud läuft ausserhalb der Schweiz. Übermittelt werden nur Pseudonyme;
   die Nutzung vorab mit Datenschutz und Informationssicherheit klären.
