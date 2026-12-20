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
                                                    │     User.Read.All → direkt Unterstellte (Mein Team)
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
| `quizSessions` | oid | lessonId | Für den laufenden Versuch gezogene Fragen und Antwort-Reihenfolge |
| `auditLog` | Monat `YYYY-MM` | `Zeitstempel_Zufall` | Nachweise, nur Einfügen (siehe unten) |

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
| GET | `team/overview` | Pflichtschulungen der direkt Unterstellten |
| GET | `reports/completions[?format=csv]` | Auswertung (Admin) |
| GET | `reports/audit?from=…&to=…[&userId][&courseId][&format=csv]` | Audit-Log (Admin) |
| GET | `reports/audit/verify?from=YYYY-MM-DD&to=YYYY-MM-DD` | Archiv prüfen: Hash-Kette, Vollständigkeit (Admin) |
| Timer | täglich 02:30 | Audit-Log des Vortags ins WORM-Archiv |
| Timer | täglich 05:15 | Zuweisungen, Rezertifizierung, Erinnerungen |

## Nachweise und Kursversionen

- Beim Abschluss eines Kurses wird `LmsVersion` als `courseVersion` gespeichert; das Zertifikat nennt sie.
- Ist im Kurs «Neue Version neu absolvieren» gesetzt, setzt der Timer abgeschlossene Pflichtkurse mit
  älterer Version zurück und weist sie mit neuer Frist neu zu.
- Das Audit-Log protokolliert: `lesson_started`, `lp_step_done`, `lesson_completed`, `quiz_submitted`
  (Prozent, bestanden, Versuch, gezogene Fragen), `course_completed`, `course_reset` (Grund, alte Version),
  `certificate_issued` (Prüfnummer), `assignment_created`, `scorm_imported`.
- Beim Zurücksetzen gehen Fortschritt und Quiz-Versuche der alten Runde verloren, das Audit-Log bleibt.

## Audit-Archiv (WORM)

```
Table Storage auditLog ──(täglich 02:30)──► Blob-Container «audit-archive»
                                            Aufbewahrungsrichtlinie (zeitbasiert, gesperrt)
                                            2027/01/2027-01-05.jsonl
                                            2027/01/2027-01-06.jsonl  …
```

- Pro UTC-Tag eine JSON-Lines-Datei. Zeile 0 ist eine Kopfzeile (Tag, Anzahl Einträge, Exportzeit),
  danach die Audit-Einträge in zeitlicher Reihenfolge.
- **Hash-Kette:** Jede Zeile enthält `prevHash` und `hash = SHA-256(prevHash | Nummer | Inhalt)`.
  Die erste Zeile eines Tages verweist auf den letzten Hash des Vortags, die allererste auf `000…0`.
  Fehlende Tage, entfernte oder veränderte Zeilen fallen bei der Prüfung auf.
- Tage ohne Einträge erzeugen trotzdem eine Datei, damit die Kette lückenlos bleibt.
- Dateien werden nur geschrieben, wenn sie noch nicht existieren (`If-None-Match: *`). Fällt ein Lauf aus,
  holt der nächste die fehlenden Tage nach (max. 31 pro Lauf).
- Der Container hat eine zeitbasierte Aufbewahrungsrichtlinie: Dateien sind während der Frist weder
  änderbar noch löschbar, auch nicht für Administratoren. Zugriff nur über Entra ID (kein Kontoschlüssel).
- `reports/audit/verify` prüft einen Zeitraum und meldet pro Tag Fehler.

## Fragepools

- Quizfragen können einem Pool (Thema) zugeordnet werden. Pro Versuch werden `LmsAnzahlFragen` gezogen,
  reihum aus den Pools, damit jedes Thema vorkommt; 0 = alle Fragen.
- Die gezogenen Fragen und die Antwort-Reihenfolge stehen in `quizSessions`. Neu laden zieht keine neuen
  Fragen; erst nach der Abgabe wird für den nächsten Versuch neu gezogen.
- Die Bewertung führt die angezeigten Antwortnummern über die gespeicherte Reihenfolge auf die Originale zurück.

## Mein Team

- Grundlage ist das Entra-Attribut «Manager» (`directReports`), nur direkt Unterstellte.
- Sichtbar sind nur zugewiesene Pflichtschulungen mit Status, Frist, Abschlussdatum und Version –
  keine Punkte, Versuche oder Lernzeiten.
- Der Reiter erscheint nur, wenn jemand direkt Unterstellte hat.

## Sicherheit

- Token-Prüfung mit `jose` gegen die JWKS des Tenants (v1- und v2-Tokens), Audience aus `LMS_API_AUDIENCE`.
- Admin-Funktionen nur mit App-Rolle `LMS.Admin`.
- Freischaltregel (Module der Reihe nach) wird in der API erneut geprüft.
- SCORM-Inhalte laufen auf der Domain des Dienstes im iframe; Webhooks werden nur als Auslöser genutzt,
  das Ergebnis holt die API selbst beim Dienst.
- Rich Text aus Listen wird im Client zusätzlich von Skripten und Event-Attributen bereinigt.
- Nur `https`-Adressen werden eingebettet.
