# Demo-Inhalte

| Datei | Kurs | Kategorie | Umfang |
|---|---|---|---|
| `security-awareness-m365.json` | Security Awareness für Microsoft 365 | Sicherheit | Pflicht, 4 Module, 9 Lektionen, Video, 2 Quiz |
| `lernwerk-bedienen.json` | So nutzt du Lernwerk | Anleitungen | freiwillig, 4 Module, 9 Lektionen, Quiz 5 aus 8 |
| `wissenswerk-bedienen.json` | So nutzt du Wissenswerk | Anleitungen | freiwillig, 4 Module, 9 Lektionen, Quiz 5 aus 8 |

`Import-DemoContent.ps1` importiert alle Kursdateien in diesem Ordner; mit `-ContentPath` einzelne.
Bestehende Kurse werden übersprungen (`-Replace` legt sie neu an). Kursbilder liegen unter `images/`.

## Security Awareness für Microsoft 365

Ein vollständiger Beispielkurs zum Testen des Lernportals. Er nutzt alle wichtigen Funktionen:
Text-Lektionen, ein Video, ein Modul-Quiz, eine Abschlussprüfung mit Fragepools, Freischaltung nach
Modulen, Pflichtzuweisung, Zertifikat und Audit-Log.

| Modul | Lektion | Typ | Hinweise |
|---|---|---|---|
| 1 · Grundlagen | Warum Security Awareness? | Text | |
| | Video: Phishing in 90 Sekunden | Video | 84 s, ohne Ton, wird hochgeladen |
| 2 · Phishing in Outlook und Teams | Phishing in Outlook erkennen | Text | Warnsignale, «Phishing melden» |
| | Sicher in Teams chatten | Text | Externe Kontakte, QR-Codes |
| | Kontrollfragen Phishing | Quiz | 4 aus 6 Fragen, 5 Versuche |
| 3 · Konto und Daten schützen | MFA und der Microsoft Authenticator | Text | Zahlenabgleich, MFA-Bombing |
| | Dateien richtig teilen in OneDrive und SharePoint | Text | Freigabe-Optionen, Bezeichnungen |
| | KI-Assistenten sicher nutzen | Text | |
| 4 · Abschlussprüfung | Abschlussprüfung | Quiz | 10 aus 20 Fragen, 5 Pools, 3 Versuche, bestanden ab 80 % |

Kurs: Pflichtschulung, Frist 30 Tage, Zertifikat 12 Monate gültig, Version 2027.1.

Die Texte sind allgemein gehalten. Vor einem echten Einsatz an die eigene Organisation anpassen,
z. B. Servicedesk-Kontakt, erlaubte Freigabe-Optionen und freigegebene KI-Werkzeuge.

## Import

```powershell
# Vorschau
./provisioning/Import-DemoContent.ps1 -SiteUrl https://contoso.sharepoint.com/sites/lernportal `
    -ClientId <PnP-App-ID> -Tenant contoso.onmicrosoft.com -WhatIf

# Import, als Pflicht für eine Testgruppe
./provisioning/Import-DemoContent.ps1 -SiteUrl … -ClientId … -Tenant … -GroupIds <Objekt-ID der Testgruppe>

# Neu anlegen bzw. entfernen
./provisioning/Import-DemoContent.ps1 … -Replace
./provisioning/Import-DemoContent.ps1 … -Remove
```

Das Video wird in die Bibliothek «Lernmedien» hochgeladen und über den Player von SharePoint
(`/_layouts/15/embed.aspx?UniqueId=…`) eingebettet. Wird es im Lernportal nicht angezeigt, in
SharePoint beim Video «Teilen › Einbetten» wählen und die URL aus dem `src` mit `-VideoUrl` übergeben.

## Testablauf

1. Import mit einer Testgruppe, in der du Mitglied bist.
2. In der Function App den Timer `assignmentSync` manuell starten → der Kurs erscheint auf der Startseite
   unter «Pflichtschulungen» mit Frist.
3. Modul 1 durcharbeiten: Modul 2 ist erst danach freigeschaltet.
4. Kontrollfragen absichtlich falsch beantworten → «Neuer Versuch mit neuen Fragen» zieht andere Fragen.
5. Abschlussprüfung bestehen → Kurs abgeschlossen, Zertifikat unter «Zertifikate» mit Version 2027.1.
6. Als Vorgesetzte(r) einer Testperson: Reiter «Mein Team» prüfen.
7. Als LMS-Admin: `GET /api/reports/audit?from=<heute>` zeigt alle Schritte; nach dem nächtlichen
   Export `GET /api/reports/audit/verify` aufrufen.
8. Kursversion auf 2027.2 setzen und «Neue Version neu absolvieren» aktivieren → nach dem nächsten
   Lauf von `assignmentSync` ist der Kurs wieder offen.

## Video neu erzeugen

```bash
python3 demo/tools/make_phishing_video.py      # braucht Pillow und ffmpeg
```

Die Szenen stehen als Funktionen im Script; Texte dort anpassen und neu rendern.
