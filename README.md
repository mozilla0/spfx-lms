# spfx-lms – Lernportal für SharePoint Online

Ein schlankes LMS auf Basis von SharePoint Online: Kurse, Pflichtschulungen mit Fristen, Quiz mit
serverseitiger Bewertung, Zertifikate als PDF, Inhalte aus Microsoft 365 Learning Pathways und
SCORM-Pakete über einen externen SCORM-Dienst.

| Teil | Ordner | Technik |
|---|---|---|
| Oberfläche | [`spfx/`](spfx/) | SPFx 1.24.2, React 18, Fluent UI 8, Heft |
| Backend | [`api/`](api/) | Azure Functions v4, Node 22, TypeScript, Table Storage |
| Einrichtung | [`provisioning/`](provisioning/) | PowerShell 7, PnP.PowerShell |
| Doku | [`docs/`](docs/) | Architektur und Einrichtung |

## Was es kann

- **Startseite:** Begrüssung, offene Pflichtschulungen mit Frist, Kennzahlen, «Weiterlernen», Kursvorschläge
- **Kurskatalog** mit Kategorien und Suche
- **Kursübersicht:** Lernziele, Module und Lektionen mit Status und Freischaltung nach Reihenfolge
- **Kursplayer** mit den Lektionstypen Text, Video (z. B. Stream), SharePoint-Seite, Datei,
  Microsoft-Playlist (Learning Pathways), SCORM und Quiz
- **Pflichtschulungen:** Zuweisung über Entra-Gruppen, Frist pro Kurs, Rezertifizierung nach Ablauf,
  optionale Erinnerungsmails
- **Quiz:** Fragen in einer gesperrten SharePoint-Liste, Bewertung nur in der API, begrenzte Versuche
- **Zertifikate** als PDF mit Gültigkeit und Prüfnummer
- **SCORM-Import** für Admins: Paket prüfen (`imsmanifest.xml`), Dienst wählen, als Lektion anlegen
- **Auswertung** `GET /api/reports/completions` (JSON oder CSV) für Admins und Power BI

## Datenhaltung

- **Kursstruktur** (Kurse, Module, Lektionen, Quizfragen) in SharePoint-Listen, gepflegt von der Redaktion
- **Fortschritt, Versuche, Zuweisungen** in Azure Table Storage, geschrieben nur durch die API
- **SCORM-Dienste** erhalten nur Pseudonyme (HMAC der Entra-Objekt-ID), keine Namen oder E-Mail-Adressen

## SCORM-Dienste

| Dienst | Stand |
|---|---|
| SCORM Cloud (Rustici) | Angebunden über REST API v2 (Import, Registrierung, Launch-Link, Ergebnis, Webhook) |
| OpenSCORM | **Noch nicht angebunden.** Adapter mit klarer Fehlermeldung in [`api/src/scorm/openScorm.ts`](api/src/scorm/openScorm.ts). Es war keine dokumentierte API auffindbar; die drei Methoden werden ergänzt, sobald sie geklärt ist. |

## Schnellstart

Die vollständige Anleitung steht in [`docs/einrichtung.md`](docs/einrichtung.md). Kurz:

```bash
# Oberfläche
cd spfx && npm ci && npm run build      # → spfx/sharepoint/solution/spfx-lms.sppkg

# Backend
cd api && npm ci && npm test            # Build + Tests
cp local.settings.sample.json local.settings.json && npm start
```

```powershell
# Listen anlegen (zuerst mit -WhatIf)
./provisioning/New-LmsLists.ps1 -SiteUrl https://contoso.sharepoint.com/sites/lernportal `
    -ClientId <PnP-App-ID> -Tenant contoso.onmicrosoft.com -WhatIf
```

## Bekannte Grenzen

- OpenSCORM ist noch nicht angebunden (siehe oben).
- SCORM 2004 mit Sequencing und cmi5 nur über SCORM Cloud.
- Video-Fortschritt wird nicht automatisch gemessen; die Lektion schliesst man mit «Lektion abschliessen».
- Team-Auswertungen für Vorgesetzte laufen über die Reporting-API bzw. Power BI, nicht im Webpart.
- Mehrsprachigkeit: Texte liegen in `spfx/src/webparts/lernportal/loc/` (Deutsch CH als Standard).
