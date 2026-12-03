# PetriLab: Architektur

Kurzer Überblick über Code-Struktur und Entwicklungsablauf.

## Technik

- Vite, React, TypeScript, zustand (State-Management), d3-force (Feder-Layout), Vitest (Tests).
- Keine weiteren Laufzeit-Abhängigkeiten, kein Backend. Daten liegen im localStorage des Browsers.
- Zwei Build-Ziele: `dist/` (statische Seite) und `dist-single/petrilab.html` (eine einzige HTML-Datei,
  über `vite-plugin-singlefile`, Modus `single` in `vite.config.ts`).

## Verzeichnisse

```
src/model/        Fachlogik ohne UI: reine Funktionen, unveränderliche Datenstrukturen, mit Tests
  types.ts          Datentypen: PetriNet, Place, Transition, Arc, Workflow-Rollen, Aktivitäten
  parser.ts         Tupel-Notation → ParsedNet, Fehler mit Position (Zeile/Spalte)
  serialize.ts      Netz → Notation (plain / Unicode / ASCII)
  netOps.ts         Editieroperationen (Knoten, Kanten, Umbenennen, applyParsed …)
  semantics.ts      Schaltregel, Vor-/Nachbereich, Multimengen-Formatierung
  analysis.ts       Erreichbarkeits-/Überdeckungsgraph, Verhaltenseigenschaften, Workflownetze
  structure.ts      Strukturelle Eigenschaften (Zusammenhang, free-choice)
  calculator.ts     Schritte/Schrittfolgen parsen und auswerten, kleinste Markierungen
  invariants.ts     Inzidenzmatrix, Stelleninvarianten (Farkas-Algorithmus), Überdeckung, 0/1-Suche
  siphons.ts        Siphons und Traps: Verklemmungsfreiheit, Lebendigkeit free-choice (Satz von Commoner)
  graphBuilder.ts   Erreichbarkeits-/Überdeckungsgraph selbst aufbauen: Schrittprüfung, ω-Regel
  examples.ts       Beispielnetze für die Bibliothek
src/canvas/       Zeichenfläche (SVG), Feder-Layout, Geometrie, Beschriftung, Layout für Zustandsgraphen
src/components/   React-Komponenten: Header, Bibliothek, Werkbank-Ansichten, Inspektor, Dialoge
src/store/        store.ts (zustand: Netze, Undo/Redo, Modus, Simulation, Routing), persistence.ts,
                  Abgleich zwischen Tabs über das storage-Ereignis (siehe ENTSCHEIDUNGEN.md)
src/lib/          Download, Zwischenablage, SVG/PNG-Export, notices.ts (zerlegt THIRD_PARTY_NOTICES.md
                  für den Hilfe-Dialog)
src/styles/       globale Styles und Schriften
```

Abhängigkeiten zeigen nur nach unten: `components` → `store` → `model`. `model/` importiert nichts aus UI oder Store
und lässt sich deshalb isoliert testen.

## Werkbank-Ansichten

Die rechte Spalte (`SideBar.tsx`) zeigt mehrere Ansichten als Reiter. Eine neue Ansicht anlegen:

1. In `store.ts` den Typ `SideView` und die Liste `SIDE_VIEWS` erweitern.
2. In `SideBar.tsx` in `VIEWS` eintragen und als `<div className="view-pane" hidden={…}>` rendern.

Ansichten bleiben gemountet, damit Eingaben beim Reiterwechsel erhalten bleiben. Teure Berechnungen nur ausführen,
wenn die Ansicht aktiv ist (siehe `StateGraphPanel.tsx`).

## Entwicklungsablauf

```
npm install
npm run dev          # Entwicklungsserver auf Port 5173
npm test             # Unit-Tests (Vitest)
npm run typecheck    # TypeScript-Prüfung
npm run build        # Typprüfung + Build nach dist/
npm run build:single # Typprüfung + Einzeldatei nach dist-single/
```

- Neue Fachlogik gehört nach `src/model/` und bekommt Tests in einer `*.test.ts` daneben.
- Vor einem Commit: `npm test` und `npm run build` müssen fehlerfrei durchlaufen.
- Gespeicherte Netze liegen im Browser unter dem localStorage-Schlüssel `petrilab:v1`.
- Bei neuen oder aktualisierten Laufzeit-Abhängigkeiten `THIRD_PARTY_NOTICES.md` aktualisieren: Paket, Version,
  Lizenz und unveränderter Lizenztext je Abhängigkeit, die in der gebauten App landet.
