# Entscheidungen

## 1. Speicherung bei mehreren offenen Tabs

Stand: 3. Dezember 2026. Status: entschieden.

### Ausgangslage

PetriLab speichert alle Netze automatisch im localStorage des Browsers, als ein gemeinsamer Datensatz unter dem
Schlüssel `petrilab:v1`. Die App wird als einzelne HTML-Datei per Doppelklick geöffnet (`file://`), ohne Server.

Beobachteter Fehler: Bei zwei offenen Tabs überschreibt ein Tab mit veraltetem Stand die Netze, die im anderen Tab
angelegt wurden. Der zuletzt speichernde Tab gewinnt.

### Anforderungen

| Anforderung | Priorität | Nach Neubewertung (siehe Entscheidung) |
|---|---|---|
| Kein Verlust unbeteiligter Netze | sehr hoch | sehr hoch, abgesichert durch den JSON-Export. In der Browserspeicherung verringert, nicht ausgeschlossen |
| Sichtbare Meldung bei Speicherfehlern | sehr hoch | unverändert |
| Unabhängige Bearbeitung verschiedener Netze in mehreren Tabs | hoch | niedrig, PetriLab ist für einen Tab ausgelegt |
| Erkennung konkurrierender Änderungen am selben Netz | hoch | zurückgestellt |
| Funktioniert weiterhin als einzelne, offline nutzbare HTML-Datei | Bedingung | unverändert |
| Vollständige kollaborative Bearbeitung | nicht erforderlich | unverändert |
| Automatisches Zusammenführen einzelner Stellen und Transitionen | nicht erforderlich | unverändert |

### Untersuchte Varianten

1. Netzweise Persistenz statt Überschreiben des gesamten Bibliothekszustands.
2. Revisionsbasierte Konflikterkennung statt ausschließlicher Verwendung von `updatedAt`.
3. Erhaltung beider Fassungen bei Konflikten durch eine Konfliktkopie.
4. Löschvermerke, damit gelöschte Netze nicht unbeabsichtigt wiederhergestellt werden.
5. Trennung von Fachdaten, globalen Einstellungen und tab-spezifischem Zustand.
6. Web Locks oder IndexedDB als Grundlage, sofern sie unter `file://` zuverlässig funktionieren.

In der Prüfung des ersten Entwurfs fielen zwei Schwachstellen auf:

- Ein gemeinsamer Index aller Netze wäre selbst wieder eine geteilte Datenstruktur und anfällig für verlorene
  Aktualisierungen (Lost Update). Die Bibliothek sollte sich deshalb aus den einzelnen Netzdatensätzen ergeben, und
  Löschvermerke gehören in den Datensatz des jeweiligen Netzes.
- Revisionen allein beseitigen nicht die Lücke zwischen Lesen, Prüfen und Schreiben (Time-of-check to time-of-use).
  Fortlaufende Revisionsnummern können bei konkurrierenden Schreibzugriffen sogar identisch sein. Eindeutige
  Revisions-IDs machen Konflikte erkennbar, verhindern sie aber nicht.

Die Annahme des ersten Entwurfs, die Lücke sei nur ein "winziges Restfenster" von Millisekunden, wurde deshalb
nicht übernommen, sondern im Browser gemessen.

### Browsertest

Eine eigenständige Prüfdatei (`speichertest.html`, nicht Teil des Repositorys) wurde per Doppelklick in mehreren
Tabs geöffnet, zusätzlich unter anderem Dateinamen und in einem anderen Ordner. Sie prüft gemeinsamen Speicher,
storage-Ereignis, BroadcastChannel, Isolation von sessionStorage, die tatsächliche Sperrwirkung von Web Locks
zwischen Tabs und IndexedDB.

Im Wettlauf erhöhen alle Tabs gleichzeitig einen gemeinsamen Zähler: je Tab 3.000-mal über localStorage ohne
Sperre, 600-mal über localStorage mit Web Lock und 300-mal über eine IndexedDB-Transaktion. Jede fehlende Erhöhung
ist eine überschriebene Änderung.

| Prüfung | Brave (Chromium 158) | Edge 158 | Firefox 161 |
|---|---|---|---|
| Getestete Tabs im Wettlauf | 2 | 3 | 2 |
| Gemeinsamer Speicher der untersuchten Dateien | alle drei Dateien | alle drei Dateien | nur dieselbe Datei am selben Ort |
| sessionStorage je Tab getrennt | ja | ja | ja |
| storage-Ereignis, BroadcastChannel | ja | ja | ja |
| Web Lock wirkt tabübergreifend | ja | ja | ja |
| IndexedDB unter `file://` | ja | ja | ja |
| localStorage ohne Sperre (verloren) | 2.999 von 6.000 | 3.000 von 9.000 | 0 von 6.000 |
| localStorage mit Web Lock (verloren) | 23 von 1.200 | 16 von 1.800 | 0 von 1.200 |
| IndexedDB-Transaktion (verloren) | 0 von 600 | 0 von 900 | 0 von 600 |

Chrome wurde nicht eigens geprüft, Safari gar nicht.

Beobachtungen:

- In Brave und Edge gingen über localStorage Aktualisierungen verloren, auch unter einer Web-Lock-Sperre. Die genaue
  Ursache wurde nicht abschließend untersucht. Eine mögliche, nicht geprüfte Erklärung: Chromium hält localStorage je
  Prozess zwischengespeichert und gleicht Änderungen zwischen Tabs verzögert ab. Die Sperre ordnet dann zwar die
  Abläufe, garantiert aber nicht, dass ein Tab den aktuellen Wert liest. Revisionen in localStorage wären damit auch
  mit Sperre nicht verlässlich.
- Firefox verlor im Test nichts. Das beweist keine Sicherheit. Eine mögliche Erklärung ist, dass Tabs derselben
  lokalen Datei dort nacheinander ausgeführt werden und sich die Schleifen deshalb nicht überschneiden konnten.
- Nur IndexedDB-Transaktionen waren in allen drei Browsern verlustfrei.
- In den getesteten Versionen von Brave und Edge teilten sich die untersuchten lokalen HTML-Dateien einen
  Speicherbereich. In Firefox hing er an Name und Ort der Datei.

### Ausgearbeitete Alternative

Aus den Ergebnissen entstand eine vollständige Architektur:

- IndexedDB als einzige maßgebliche Datenquelle, ein Datensatz je Netz.
- Eindeutige Revisions-ID und Vorgänger-ID, geprüft und geschrieben in einer einzigen Transaktion.
- Konfliktkopie statt stillem Überschreiben, Löschvermerk im Datensatz.
- BroadcastChannel nur als Benachrichtigung, zusätzlich Abgleich beim erneuten Aktivieren eines Tabs.
- Kein stiller Rückfall auf localStorage, sondern definierte Zustände: Normalbetrieb, Speichern läuft, Speichern
  fehlgeschlagen, IndexedDB nicht verfügbar.
- Ein Wiederherstellungs-Journal gegen Abstürze, mit Tab-ID je Seitenaufruf, Web-Lock-Sperre je Tab und
  Änderungszählern je Tab für idempotente Wiederherstellung.

### Entscheidung

Die Architektur wird nicht umgesetzt. PetriLab behält localStorage und erhält eine schlanke Absicherung:

- Jeder Tab übernimmt über das storage-Ereignis den Stand, den ein anderer Tab gespeichert hat. Das verringert das
  Risiko deutlich, dass ein veralteter Tab die Netze eines anderen überschreibt, beseitigt es aber nicht vollständig.
- Die Übernahme selbst löst kein erneutes Speichern aus, es entsteht keine Ping-Pong-Schleife zwischen Tabs.
- README und Hilfe-Dialog beschreiben offen, was die Speicherung leistet und was nicht.

Im Verlauf der Untersuchung wurden die Anforderungen an die parallele Bearbeitung neu bewertet. PetriLab ist primär
für die Bearbeitung in einem einzelnen Tab ausgelegt. Die automatische Browserspeicherung dient dem Nutzungskomfort.
Die dauerhafte Datensicherung erfolgt durch den JSON-Export.

Begründung:

- Für die dauerhafte Datensicherung steht mit dem JSON-Export bereits ein browserunabhängiger Mechanismus zur
  Verfügung. Eine aufwendigere Absicherung der Browserspeicherung würde diese Aufgabe nicht übernehmen.
- Nach meiner Einschätzung liegt das größere Datenrisiko einer lokalen Lern-App nicht bei mehreren Tabs, sondern beim
  Browser selbst: gelöschte Website-Daten, beendete private Sitzungen, in Firefox ein umbenannter oder verschobener
  Dateipfad. Dagegen hilft nur der Export.
- Ein erheblicher Teil der zusätzlichen Komplexität der Alternative wäre auf die Absicherung seltener Fehlerfälle
  entfallen. Das Ziel ist eine robuste und wartbare Lernsoftware, kein eigenes Datenbanksystem.

### Bekannte Grenzen

- Bei nahezu gleichzeitigen Änderungen in mehreren Tabs können Änderungen verloren gehen, auch wenn unterschiedliche
  Netze bearbeitet werden.
- Eine noch nicht gespeicherte Änderung im empfangenden Tab wird bei einer Übernahme verworfen.
- Gespeicherte Netze gehen verloren, wenn der Browser seine Website-Daten löscht.
- Das Verhalten in Safari ist ungeprüft.

### Wann die Entscheidung neu zu prüfen ist

- Wenn Nutzer tatsächlich regelmäßig in mehreren Tabs arbeiten und dabei Änderungen verlieren.
- Wenn PetriLab einen Server oder eine Synchronisation zwischen Geräten bekommt.

In beiden Fällen liegt die Alternative mit IndexedDB ausgearbeitet und durch Messungen begründet vor.

### Vorgehen

Die Architekturvarianten habe ich im Austausch mit KI-Assistenten entwickelt und kritisch geprüft. Die Prüfdatei
und die Implementierung entstanden mit Claude Code.

Die Definition und Priorisierung der Anforderungen, die Durchführung der Browsertests, die Bewertung der Ergebnisse
und die abschließende Architekturentscheidung lagen bei mir.
