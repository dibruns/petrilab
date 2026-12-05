# PetriLab

PetriLab ist eine Web-App zum Zeichnen, Simulieren und Analysieren von Petrinetzen. Sie ist gedacht für Studierende, die
Petrinetze lernen und Aufgaben dazu üben wollen. Die App läuft vollständig im Browser, ohne Installation und ohne Server.

![PetriLab mit einem Beispielnetz und der Analyse](docs/screenshot.png)

## Nutzen

1. Die neueste [`petrilab.html`](https://github.com/dibruns/petrilab/releases/latest/download/petrilab.html)
   herunterladen (alle Versionen unter [Releases](https://github.com/dibruns/petrilab/releases)).
2. Per Doppelklick im Browser öffnen, am besten in Chrome, Edge, Brave oder einem anderen Chromium-basierten Browser.
   Firefox funktioniert ebenfalls. Eine Internetverbindung ist nicht nötig.

### Speichern

Netze werden automatisch im Browser gespeichert. Das ist bequem, aber keine sichere Ablage: Beim Löschen der
Website-Daten oder beim Beenden einer privaten Browsersitzung können die gespeicherten Netze verloren gehen. Auch das
Verschieben oder Umbenennen der HTML-Datei kann je nach Browser dazu führen, dass die bisherigen Netze nicht mehr
verfügbar sind. In Firefox erscheint danach eine leere Bibliothek. Die alten Netze sind nicht gelöscht, aber nur unter
dem alten Dateipfad erreichbar.

Sichere wichtige Netze deshalb regelmäßig per JSON-Export ("Alle exportieren" oder einzeln je Netz) und lade sie bei
Bedarf über "Importieren" wieder.

Die gleichzeitige Bearbeitung in mehreren Tabs wird nicht zuverlässig unterstützt. Dabei können Änderungen verloren
gehen. Verwende zum Bearbeiten möglichst nur einen Tab.

## Was PetriLab kann

- **Zeichnen oder eingeben:** Netze per Maus zeichnen oder in Tupel-Notation eingeben. Text und Graph bleiben synchron.
- **Simulieren:** Aktivierte Transitionen schalten per Klick. Der Inspektor erklärt, warum eine Transition *nicht*
  aktiviert ist.
- **Analysieren:** zusammenhängend, stark zusammenhängend, free-choice, beschränkt, terminiert, verklemmungsfrei,
  lebendig. Jede Aussage kommt mit einer Begründung. Gegenbeispiele lassen sich im Simulator nachspielen.
- **Workflownetze:** Erkennung mit Begründung und Prüfung auf Soundness auf zwei Wegen.
- **Rechnen üben:** Schaltfolgen, Schritte und Schrittfolgen prüfen, kleinste aktivierende Markierung bestimmen. Erst
  die eigene Antwort eingeben, dann prüfen lassen. Der Rechenweg erscheint auf Knopfdruck.
- **Zustandsgraphen:** Erreichbarkeits- bzw. Überdeckungsgraph selbst aufbauen, jeder Schritt wird geprüft, oder die Lösung
  ansehen. In der Lösung springt ein Klick auf einen Zustand in den Simulator.
- **Stelleninvarianten:** Inzidenzmatrix (Zeilen wahlweise Stellen oder Transitionen), eigene Kandidaten prüfen (Rechnung je Transition), minimale Stelleninvarianten,
  Überdeckung aller Stellen und Gewichte 0/1. Auch hier gilt: erst selbst antworten, dann prüfen.
- **Bibliothek und Export:** mehrere Netze, Beispielnetze, Import und Export als JSON, SVG, PNG und Notation.

## Geplant

- **Prozessnetze:** beim Simulieren mitwachsen lassen, alle passenden Prozessnetze auflisten und ihre Anzahl bestimmen.

## Notation

```
(P, T, W)   (P, T, W, m0)   (P, T, W, i, o)   (P, T, W, i, o, Σ, λ)

({p1, p2, p3}, {A, B},
 (p1, A) + 2·(A, p2) + (p2, B) + (B, p1),
 p1 + 2·p3)
```

- Mengen in `{…}`, leer als `{}` oder `∅`.
- Kanten als Summe `(x, y)`, Gewichte mit `2·`, `2*` oder `2 ⋅`.
- Anfangsmarkierung als Multimenge `p1 + 2·p3` oder als Vektor `(1, 0, 2)`.
- Workflownetze mit Anfangsstelle `i` und Endstelle `o`, optional mit Aktivitäten `Σ` und Beschriftung
  `λ = {t1 → zahlen, t2 → τ}`.
- Mathematische Unicode-Zeichen wie `𝑝1` oder `⋅` werden automatisch erkannt.

## Wie PetriLab entstanden ist

PetriLab habe ich mit Claude Code entwickelt, einem KI-Agenten für Softwareentwicklung. Ich habe festgelegt, was die
App können muss, welche Fachbegriffe gelten und wie Ergebnisse dargestellt werden. Den Code hat der Agent geschrieben.
Damit die Ergebnisse verlässlich sind, ist die Fachlogik von der Oberfläche getrennt und durch automatisierte Tests
abgesichert. Analyseergebnisse werden mit einem nachprüfbaren Beleg angezeigt, und was PetriLab nicht entscheiden kann,
meldet es als "unbekannt", statt zu raten.

## Selbst bauen

Voraussetzung: Node.js ab Version 22.12.

```
npm install
npm run dev            # Entwicklungsserver auf http://localhost:5173
npm test               # automatisierte Tests
npm run build:single   # Einzeldatei nach dist-single/petrilab.html
```

Aufbau des Codes und Entwicklungsablauf: [docs/ARCHITEKTUR.md](docs/ARCHITEKTUR.md)

Architekturentscheidung zur Speicherung bei mehreren Tabs: [docs/ENTSCHEIDUNGEN.md](docs/ENTSCHEIDUNGEN.md)

## Grenzen

- Die Analyse bricht nach 5.000 Markierungen ab und weist darauf hin.
- Bei unbeschränkten Netzen arbeitet PetriLab mit dem Überdeckungsgraphen. An ihm lassen sich Lebendigkeit,
  Reversibilität und Verklemmungsfreiheit nicht ablesen, weil ω viele verschiedene Markierungen zusammenfasst.
  Grundsätzlich sind diese Eigenschaften zwar entscheidbar, die Verfahren dafür sind aber sehr aufwendig und in
  PetriLab nicht umgesetzt. Stattdessen nutzt PetriLab zwei Wege, die in vielen Fällen trotzdem eine Antwort liefern:
  - Gegenbeispiele: Für erreichbare Markierungen baut es einen Überdeckungsgraphen ab dort auf und prüft, ob eine
    Transition nie wieder schalten kann oder m₀ nicht mehr erreichbar ist.
  - Siphons und Traps: Enthält jeder Siphon eine in m₀ markierte Trap, ist das Netz verklemmungsfrei. Bei
    free-choice-Netzen ist das nach dem Satz von Commoner sogar gleichbedeutend mit Lebendigkeit. Beides gilt für
    Netze mit Kantengewichten 1 und bis zu 20 Stellen.

  Liefert keiner der beiden Wege ein Ergebnis, meldet PetriLab "unbekannt".
