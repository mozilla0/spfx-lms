# Lernportal – SPFx-Lösung

SPFx 1.24.2 (Heft), React 18, Fluent UI 8. Ein Webpart «Lernportal» mit den Ansichten Start,
Kurskatalog, Kursübersicht, Kursplayer, Zertifikate und Verwaltung (SCORM-Import).

```bash
npm ci
npm start                # lokale Entwicklung (Workbench)
npm run build            # Produktionsbuild → sharepoint/solution/spfx-lms.sppkg
```

Node: >= 22.14 < 23, 24.x oder 26.x (siehe `engines` in package.json).

Vor jedem Paket die Version in `config/package-solution.json` erhöhen.
Einrichtung und Konfiguration: [../docs/einrichtung.md](../docs/einrichtung.md).
