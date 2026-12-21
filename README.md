# Lernwerk – Lernportal für SharePoint Online (spfx-lms)

[![Lizenz: MIT](https://img.shields.io/badge/Lizenz-MIT-blue.svg)](LICENSE)

Ein schlankes LMS auf Basis von SharePoint Online: Kurse, Pflichtschulungen mit Fristen, Quiz mit
serverseitiger Bewertung, Zertifikate als PDF, Inhalte aus Microsoft 365 Learning Pathways und
SCORM-Pakete über einen externen SCORM-Dienst.

| Teil | Ordner | Technik |
|---|---|---|
| Oberfläche | [`spfx/`](spfx/) | SPFx 1.24.2, React 18, Fluent UI 8, Heft |
| Backend | [`api/`](api/) | Azure Functions v4, Node 24, TypeScript, Table Storage |
| Einrichtung | [`provisioning/`](provisioning/) | PowerShell 7, PnP.PowerShell |
| Doku | [`docs/`](docs/) | Architektur und Einrichtung |
| Demo-Inhalt | [`demo/`](demo/) | Kurs «Security Awareness für Microsoft 365» mit Video, Quiz und Prüfung |

## Überblick

```mermaid
flowchart LR
    U(["Mitarbeitende"]) --> WP

    subgraph SP["SharePoint Online"]
        WP["SPFx-Webpart<br/>Lernportal"]
        L[("Listen<br/>Kurse · Module · Lektionen")]
        Q[("Quizfragen<br/>nur Besitzer")]
    end

    subgraph AZ["Azure"]
        API["Azure Functions<br/>LMS-API"]
        T[("Table Storage<br/>Fortschritt · Zuweisungen · Audit")]
        WORM[("Blob-Archiv (WORM)<br/>Audit-Log mit Hash-Kette")]
    end

    WP -- "lesen (Rechte des Benutzers)" --> L
    WP -- "Entra-Token" --> API
    API --> T
    API -- "nächtlich" --> WORM
    API -- "Graph · Sites.Selected" --> L
    API -- "Graph · Sites.Selected" --> Q
    API -- "Graph" --> G["Entra-Gruppen<br/>Pflichtschulungen"]
    API -- "nur Pseudonyme" --> S["SCORM-Dienst<br/>SCORM Cloud · OpenSCORM"]
    LP["Microsoft 365<br/>Learning Pathways"] -. "Import-Script" .-> L
```

## Was es kann

- **Startseite:** Begrüssung, offene Pflichtschulungen mit Frist, Kennzahlen, «Weiterlernen», Kursvorschläge
- **Kurskatalog** mit Kategorien und Suche
- **Kursübersicht:** Lernziele, Module und Lektionen mit Status und Freischaltung nach Reihenfolge
- **Kursplayer** mit den Lektionstypen Text, Video (z. B. Stream), SharePoint-Seite, Datei,
  Microsoft-Playlist (Learning Pathways), SCORM und Quiz
- **Pflichtschulungen:** Zuweisung über Entra-Gruppen, Frist pro Kurs, Rezertifizierung nach Ablauf,
  optionale Erinnerungsmails
- **Quiz:** Fragen in einer gesperrten SharePoint-Liste, Bewertung nur in der API, begrenzte Versuche,
  Fragepools mit Zufallsauswahl pro Versuch, gemischte Fragen und Antworten
- **Zertifikate** als PDF mit Kursversion, Gültigkeit und Prüfnummer
- **Nachweise:** Kursversion wird beim Abschluss gespeichert, Audit-Log aller relevanten Ereignisse,
  auf Wunsch Neuabsolvierung bei neuer Kursversion; nächtlicher Export in ein unveränderliches
  Blob-Archiv mit Hash-Kette und Prüf-Endpoint
- **Mein Team:** Vorgesetzte sehen den Stand der Pflichtschulungen ihrer direkt Unterstellten (ohne Punkte), CSV-Export
- **SCORM-Import** für Admins: Paket prüfen (`imsmanifest.xml`), Dienst wählen, als Lektion anlegen
- **Auswertung** `GET /api/reports/completions` und `GET /api/reports/audit` (JSON oder CSV) für Admins und Power BI

## Mockup

Entwurf der Oberfläche im SharePoint-Look mit Beispieldaten. Die gelben Labels zeigen, welches
Webpart bzw. welche Datenquelle hinter einem Bereich steht; im echten Webpart gibt es sie nicht.

<table>
  <tr>
    <td width="50%"><img src="docs/images/startseite.png" alt="Startseite mit offenen Pflichtschulungen, Weiterlernen und Kurskatalog"><br><b>Startseite</b> – Pflichtschulungen, Weiterlernen, Katalog</td>
    <td width="50%"><img src="docs/images/kursuebersicht.png" alt="Kursübersicht mit Lernzielen, Modulen und Fortschritt"><br><b>Kursübersicht</b> – Lernziele, Module, Fortschritt</td>
  </tr>
  <tr>
    <td><img src="docs/images/kursplayer.png" alt="Kursplayer mit Video-Lektion und Kontrollfrage"><br><b>Kursplayer</b> – Video-Lektion mit Kontrollfrage</td>
    <td><img src="docs/images/kursplayer-microsoft.png" alt="Kursplayer mit einer Lektion aus Microsoft 365 Learning Pathways"><br><b>Microsoft-Lektion</b> – Playlist aus Learning Pathways</td>
  </tr>
  <tr>
    <td><img src="docs/images/kursplayer-scorm.png" alt="Kursplayer mit eingebettetem SCORM-Training"><br><b>SCORM-Lektion</b> – Training im iframe des Dienstes</td>
    <td><img src="docs/images/scorm-import.png" alt="Verwaltungsansicht für den Import eines SCORM-Pakets"><br><b>SCORM-Import</b> – Dienst wählen, Paket prüfen, als Lektion anlegen</td>
  </tr>
</table>

> Die umgesetzte Version weicht im Detail ab: Navigation und Kopfbereich liefert SharePoint selbst,
> das Webpart zeigt Start, Kurskatalog, Zertifikate und Verwaltung als eigene Reiter.

### Ansichten im Webpart

```mermaid
flowchart LR
    Start["Start<br/>Pflicht · Weiterlernen"] --> Katalog["Kurskatalog"]
    Start --> Kurs
    Katalog --> Kurs["Kursübersicht<br/>Lernziele · Module"]
    Kurs --> Player["Kursplayer"]
    Player --> Typen{"Lektionstyp"}
    Typen --> T1["Text · Video<br/>Seite · Datei"]
    Typen --> T2["Microsoft-Playlist<br/>Schritt für Schritt"]
    Typen --> T3["SCORM<br/>im iframe des Dienstes"]
    Typen --> T4["Quiz<br/>Bewertung in der API"]
    Player -- "alle Lektionen erledigt" --> Zert["Zertifikat als PDF"]
    Start --> Zert
    Team["Mein Team<br/>nur Vorgesetzte"] --> TeamCsv["CSV-Export"]
    Admin["Verwaltung<br/>nur LMS.Admin"] --> Import["SCORM-Import"]
```

Deep Links funktionieren über den URL-Hash, z. B. `#lms/kurs/12/lektion/34`.

### Freischaltung im Kurs

Module werden der Reihe nach freigeschaltet. Die API prüft die Regel bei jedem Abschluss erneut.

```mermaid
flowchart LR
    M1["Modul 1"] -- "alle Lektionen erledigt" --> M2["Modul 2"]
    M2 -- "alle Lektionen erledigt" --> M3["Modul 3"]
    M3 -- "Abschlusstest bestanden" --> Done(["Kurs abgeschlossen<br/>Zertifikat"])
```

### Lebenszyklus einer Pflichtschulung

```mermaid
stateDiagram-v2
    [*] --> Zugewiesen: Timer liest Entra-Gruppe
    Zugewiesen --> InBearbeitung: erste Lektion geöffnet
    InBearbeitung --> Abgeschlossen: alle Lektionen erledigt
    Zugewiesen --> Ueberfaellig: Frist abgelaufen
    InBearbeitung --> Ueberfaellig: Frist abgelaufen
    Ueberfaellig --> Abgeschlossen: nachgeholt
    Abgeschlossen --> Zugewiesen: Zertifikat abgelaufen (Rezertifizierung)
    Abgeschlossen --> Zugewiesen: neue Kursversion (falls verlangt)
    Ueberfaellig: Überfällig, Erinnerung wöchentlich
    InBearbeitung: In Bearbeitung, Erinnerung ab 7 Tage vor Frist
```

## Datenhaltung

- **Kursstruktur** (Kurse, Module, Lektionen, Quizfragen) in SharePoint-Listen, gepflegt von der Redaktion
- **Fortschritt, Versuche, Zuweisungen** in Azure Table Storage, geschrieben nur durch die API
- **SCORM-Dienste** erhalten nur Pseudonyme (HMAC der Entra-Objekt-ID), keine Namen oder E-Mail-Adressen

```mermaid
erDiagram
    KURSE ||--o{ MODULE : enthaelt
    KURSE ||--o{ LEKTIONEN : enthaelt
    MODULE ||--o{ LEKTIONEN : gliedert
    LEKTIONEN ||--o{ QUIZFRAGEN : "hat (Typ Quiz)"
    KURSE ||--o{ assignments : "Pflicht für Gruppen"
    KURSE ||--o{ courseStatus : "Stand pro Person"
    LEKTIONEN ||--o{ progress : "Stand pro Person"
    LEKTIONEN ||--o{ quizAttempts : Versuche
    LEKTIONEN ||--o{ scormRegistrations : "SCORM"
    LEKTIONEN ||--o| quizSessions : "gezogene Fragen"
    KURSE ||--o{ auditLog : Nachweise

    KURSE {
        text Title
        bool LmsPflicht
        text LmsPflichtGruppen
        number LmsFristTage
        number LmsGueltigMonate
        number LmsBestehenProzent
        text LmsVersion
        bool LmsVersionErzwingen
    }
    LEKTIONEN {
        choice LmsTyp
        number LmsReihenfolge
        text LmsExterneId
        choice LmsScormAnbieter
        number LmsAnzahlFragen
        bool LmsMischen
        bool LmsTeilpunkte
    }
    QUIZFRAGEN {
        text Title
        note LmsAntworten
        text LmsKorrekt
        text LmsPool
        bool LmsMehrfach
    }
    progress {
        string PartitionKey "oid"
        string RowKey "lessonId"
        string status
        number score
    }
    courseStatus {
        string PartitionKey "oid"
        string RowKey "courseId"
        number percent
        datetime validUntil
        string courseVersion
    }
    auditLog {
        string PartitionKey "YYYY-MM"
        string RowKey "Zeitstempel"
        string action
        string oid
        string courseVersion
    }
    assignments {
        string PartitionKey "oid"
        string RowKey "courseId"
        datetime dueDate
    }
```

Grossgeschrieben sind SharePoint-Listen, kleingeschrieben Tabellen in Azure Table Storage.

## SCORM-Dienste

| Dienst | Stand |
|---|---|
| SCORM Cloud (Rustici) | Angebunden über REST API v2 (Import, Registrierung, Launch-Link, Ergebnis, Webhook) |
| OpenSCORM | **Noch nicht angebunden.** Adapter mit klarer Fehlermeldung in [`api/src/scorm/openScorm.ts`](api/src/scorm/openScorm.ts). Es war keine dokumentierte API auffindbar; die drei Methoden werden ergänzt, sobald sie geklärt ist. |

### Ablauf einer SCORM-Lektion

```mermaid
sequenceDiagram
    actor L as Lernende
    participant W as SPFx-Webpart
    participant A as LMS-API
    participant S as SCORM-Dienst
    participant T as Table Storage

    L->>W: «Training starten»
    W->>A: POST scorm/{lessonId}/launch (Entra-Token)
    A->>A: Freischaltung prüfen, Pseudonym bilden
    A->>T: Registrierung → Person speichern
    A->>S: Registrierung anlegen, Launch-Link holen
    S-->>A: Launch-Link (kurzlebig)
    A-->>W: launchUrl
    W->>S: Inhalt im iframe laden
    L->>S: Training bearbeiten
    S->>A: Webhook (nur Auslöser)
    A->>S: Ergebnis abfragen
    S-->>A: abgeschlossen, bestanden, Punkte
    A->>T: Fortschritt und Kursstatus speichern
    W->>A: «Stand aktualisieren» bzw. Fokus zurück
    A-->>W: Lektion abgeschlossen
```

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

## Demo-Kurs zum Testen

[`demo/`](demo/) enthält einen vollständigen Kurs «Security Awareness für Microsoft 365»: vier Module,
sechs Text-Lektionen, ein Video (84 s), Kontrollfragen und eine Abschlussprüfung mit 20 Fragen in
fünf Pools. Import und Testablauf: [`demo/README.md`](demo/README.md).

```powershell
./provisioning/Import-DemoContent.ps1 -SiteUrl <url> -ClientId <id> -Tenant <tenant> -GroupIds <Testgruppe> -WhatIf
```

## Bekannte Grenzen

- OpenSCORM ist noch nicht angebunden (siehe oben).
- SCORM 2004 mit Sequencing und cmi5 nur über SCORM Cloud.
- Video-Fortschritt wird nicht automatisch gemessen; die Lektion schliesst man mit «Lektion abschliessen».
- «Mein Team» zeigt nur direkt Unterstellte (Entra-Attribut «Manager»), keine ganzen Hierarchien.
- Das Audit-Log wird erst in der Nacht ins unveränderliche Archiv exportiert; Einträge des laufenden
  Tages liegen bis dahin nur in Table Storage.
- Mehrsprachigkeit: Texte liegen in `spfx/src/webparts/lernportal/loc/` (Deutsch CH als Standard).

## Lizenz

[MIT](LICENSE) – frei nutzbar, auch kommerziell, mit Hinweis auf das Copyright.
Der Demo-Inhalt in [`demo/`](demo/) fällt ebenfalls unter diese Lizenz und darf angepasst werden.
