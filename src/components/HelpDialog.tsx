import notices from '../../THIRD_PARTY_NOTICES.md?raw';
import { parseNotices } from '../lib/notices';
import { Modal } from './Modal';

const PACKAGES = parseNotices(notices);

const SHORTCUTS: [string, string][] = [
  ['V', 'Auswählen & Verschieben'],
  ['P / T / A', 'Stelle / Transition / Kante zeichnen'],
  ['Umschalt + Ziehen', 'Kante zeichnen, ohne das Werkzeug zu wechseln'],
  ['Doppelklick', 'Knoten umbenennen bzw. Kantengewicht ändern'],
  ['+ / −', 'Marken (Stelle) oder Gewicht (Kante) ändern'],
  ['Entf', 'Auswahl löschen'],
  ['F', 'Position des Knotens fixieren / lösen'],
  ['L', 'Feder-Layout an / aus'],
  ['0', 'Netz einpassen'],
  ['Mausrad / Ziehen', 'Zoomen / Fläche verschieben'],
  ['Strg+Z / Strg+Y', 'Rückgängig / Wiederholen (im Simulator: Schritt zurück)'],
  ['E / S', 'Bearbeiten / Simulieren'],
  ['N / Leertaste / R', 'Simulator: zufälliger Schritt / Autoplay / zurück zu m₀'],
  ['Esc', 'Auswahl aufheben, zurück zum Auswahlwerkzeug'],
];

const isLocalFile = typeof location !== 'undefined' && location.protocol === 'file:';

export function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Hilfe" onClose={onClose} wide>
      <div className="help-grid">
        <section>
          <h3>Notation</h3>
          <p>
            Ein markiertes Petrinetz ist ein Tupel <span className="math">N = (P, T, W, m₀)</span>. Gib es im Textfeld rechts ein – der Graph
            folgt automatisch, und Änderungen am Graphen erscheinen wieder im Text.
          </p>
          <pre className="code">
            {`({p1, p2, p3}, {A, B},
 (p1, A) + 2·(A, p2) + (p2, B) + (B, p1),
 p1 + 2·p3)`}
          </pre>
          <ul>
            <li>
              <strong>P, T</strong>: Mengen in geschweiften Klammern, leer als <code>{'{}'}</code> oder <code>∅</code>.
            </li>
            <li>
              <strong>W</strong>: Multimenge von Kanten <code>(x, y)</code>, verbunden mit <code>+</code>. Vielfachheit davor:{' '}
              <code>2·(p3, C)</code>, <code>2*(p3, C)</code> oder <code>2 (p3, C)</code>. Doppelte Kanten werden addiert.
            </li>
            <li>
              <strong>m₀</strong> (optional): Multimenge von Stellen wie <code>p1 + 2·p3</code>, ein Vektor <code>(1, 0, 2)</code> in der
              Reihenfolge von P oder <code>0</code>. Fehlt m₀, sind alle Stellen leer.
            </li>
            <li>
              <strong>Workflownetz</strong>: <code>(P, T, W, i, o)</code> mit Anfangsstelle i und Endstelle o, z. B.{' '}
              <code>({'{'}i, c, o{'}'}, {'{'}a, b{'}'}, (i, a) + (a, c) + (c, b) + (b, o), i, o)</code>. Die Anfangsmarkierung ist dann i.
            </li>
            <li>
              <strong>Beschriftetes Workflownetz</strong>: <code>(P, T, W, i, o, Σ, λ)</code> mit Aktivitäten Σ und λ als Zuordnung, z. B.{' '}
              <code>{'{'}zahlen, packen{'}'}, {'{'}t1 → zahlen, t2 → packen, t3 → τ{'}'}</code>. Statt → geht auch <code>-&gt;</code>, statt τ auch{' '}
              <code>tau</code>.
            </li>
            <li>
              Mathematische Unicode-Zeichen (<code>𝑝1</code>, <code>𝐴</code>, <code>⋅</code>, <code>p₁</code>) wird automatisch erkannt.
            </li>
          </ul>
        </section>
        <section>
          <h3>Tastenkürzel</h3>
          <table className="shortcuts">
            <tbody>
              {SHORTCUTS.map(([k, v]) => (
                <tr key={k}>
                  <td>
                    <kbd>{k}</kbd>
                  </td>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>Analyse</h3>
          <p>
            Für beschränkte Netze wird der vollständige Erreichbarkeitsgraph aufgebaut, für unbeschränkte der Überdeckungsgraph nach
            Karp–Miller (mit ω). Jede Aussage kommt mit einem Zeugen, den du im Simulator abspielen kannst. Was sich nicht beweisen lässt,
            wird als „unbekannt“ angezeigt.
          </p>
          <h3>Speicherung</h3>
          <p>
            Alle Netze werden automatisch in diesem Browser gespeichert. Das ist bequem, aber keine sichere Ablage: Beim Löschen der
            Website-Daten oder in einem privaten Fenster können sie verloren gehen. Sichere wichtige Netze regelmäßig mit „Alle
            exportieren“. Bearbeite möglichst nur in einem Tab, sonst können Änderungen verloren gehen.
          </p>
          {isLocalFile && (
            <p className="banner banner-warn">
              Du nutzt PetriLab als lokale Datei. In Firefox hängen die gespeicherten Netze am Dateipfad: Nach dem Umbenennen oder
              Verschieben der Datei ist die Bibliothek leer, die Netze sind unter dem alten Pfad aber noch da. Exportiere deshalb vorher
              mit „Alle exportieren“ und importiere danach. Ersetzt du die Datei am selben Ort durch eine neue Version, bleiben die Netze
              erhalten.
            </p>
          )}
          <h3>Lizenzen</h3>
          <details className="licenses">
            <summary>Verwendete Software und Schriften</summary>
            <p className="licenses-intro">PetriLab enthält Software und Schriften Dritter. Die Lizenztexte stehen unverändert bei den Paketen.</p>
            <div className="licenses-list">
              {PACKAGES.map((p) => (
                <details key={p.name} className="license-item">
                  <summary>
                    <span className="license-name">{p.name}</span> {p.version} · {p.license}
                  </summary>
                  <pre className="licenses-text">{p.text}</pre>
                </details>
              ))}
            </div>
          </details>
          <p className="muted small">
            PetriLab {__APP_VERSION__} · Build {__BUILD_DATE__}
            {isLocalFile ? ' · lokale Datei' : ''}
          </p>
        </section>
      </div>
    </Modal>
  );
}
