# Architektur

```
SharePoint-Seite
└── SPFx-Webpart «Lernportal» (eine App mit Ansichten, Routing über #lms/…)
     ├── liest Kurse, Module, Lektionen ──────────► SharePoint-Listen (REST, Rechte des Benutzers)
     └── AadHttpClient (Token für api://lms-api) ─► Azure Functions «LMS-API»
                                                    ├── Table Storage: Fortschritt, Versuche, Zuweisungen
                                                    ├── Graph (Managed Identity):
                                                    │     Sites.Selected → Listen inkl. Quizfragen
                                                    │     GroupMember.Read.All → Pflichtgruppen
                                                    │     Mail.Send (optional) → Erinnerungen
                                                    └── SCORM-Dienst (Adapter): SCORM Cloud / OpenSCORM
```

## Warum diese Aufteilung

- **Lesen aus SharePoint im Client:** Kursinhalte sind nicht geheim, Redaktion arbeitet in vertrauten Listen.
- **Schreiben nur über die API:** Lernende brauchen keine Schreibrechte auf Listen. Fortschritt,
  Quiz-Ergebnisse und Zertifikate lassen sich nicht im Browser manipulieren.
- **Quizfragen** liegen in einer Liste mit aufgehobener Vererbung (nur Besitzer). Die API liest sie
  mit Sites.Selected und gibt Fragen ohne Lösungen aus.
- **Table Storage** statt SQL: günstig, wartungsarm, Partition pro Person. Für Power BI gibt es die
  Reporting-Route; bei grossem Umfang kann man auf Azure SQL wechseln, ohne den Client anzupassen.

## Tabellen

| Tabelle | PartitionKey | RowKey | Inhalt |
|---|---|---|---|
| `progress` | oid | lessonId | Status, Punkte, Lernzeit, erledigte LP-Schritte |
| `courseStatus` | oid | courseId | Prozent, Abschluss, Gültigkeit, zuletzt geöffnete Lektion |
| `assignments` | oid | courseId | Zuweisung, Frist, Quelle (Gruppe), letzte Erinnerung |
| `quizAttempts` | oid | `lessonId_ts` | Prozent, bestanden |
| `scormRegistrations` | registrationId | `r` | Zuordnung Registrierung → Person, Kurs, Lektion |

## API

Alle Routen unter `/api`, Authentifizierung mit Entra-Token (Scope `user_impersonation`).

| Methode | Route | Zweck |
|---|---|---|
| GET | `me/dashboard` | Zuweisungen, Kursstatus, Admin-Flag |
| GET | `me/courses/{courseId}/progress` | Fortschritt pro Lektion |
| POST | `lessons/{lessonId}/start` | Lektion geöffnet |
| POST | `lessons/{lessonId}/complete` | Lektion abschliessen bzw. LP-Schritt bestätigen |
| GET | `quiz/{lessonId}` | Fragen ohne Lösungen |
| POST | `quiz/{lessonId}/submit` | Bewertung, Versuche zählen |
| GET | `certificates/{courseId}/pdf` | Zertifikat |
| POST | `scorm/inspect` | Paket prüfen (Admin) |
| POST | `scorm/import` | Paket importieren und Lektion anlegen (Admin) |
| POST | `scorm/{lessonId}/launch` | Launch-Link |
| POST | `scorm/{lessonId}/refresh` | Ergebnis beim Dienst abfragen |
| POST | `scorm/webhook/{provider}?secret=…` | Auslöser vom SCORM-Dienst |
| GET | `reports/completions[?format=csv]` | Auswertung (Admin) |
| Timer | täglich 05:15 | Zuweisungen, Rezertifizierung, Erinnerungen |

## Sicherheit

- Token-Prüfung mit `jose` gegen die JWKS des Tenants (v1- und v2-Tokens), Audience aus `LMS_API_AUDIENCE`.
- Admin-Funktionen nur mit App-Rolle `LMS.Admin`.
- Freischaltregel (Module der Reihe nach) wird in der API erneut geprüft.
- SCORM-Inhalte laufen auf der Domain des Dienstes im iframe; Webhooks werden nur als Auslöser genutzt,
  das Ergebnis holt die API selbst beim Dienst.
- Rich Text aus Listen wird im Client zusätzlich von Skripten und Event-Attributen bereinigt.
- Nur `https`-Adressen werden eingebettet.
