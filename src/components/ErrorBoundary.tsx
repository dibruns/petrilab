import { Component, type ErrorInfo, type ReactNode } from 'react';
import { STORAGE_KEY } from '../store/persistence';

interface State {
  error: Error | null;
}

/**
 * Fängt unerwartete Renderfehler ab, damit Studierende ihre Netze trotzdem
 * sichern können, statt vor einer leeren Seite zu stehen.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('PetriLab ist auf einen Fehler gestoßen:', error, info.componentStack);
  }

  private downloadBackup = () => {
    let data = '';
    try {
      data = localStorage.getItem(STORAGE_KEY) ?? '';
    } catch {
      /* ignorieren */
    }
    const url = URL.createObjectURL(new Blob([data || '{}'], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'petrilab-sicherung.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <h1 className="pixel-heading">Da ist etwas schiefgelaufen</h1>
        <p>PetriLab hat einen unerwarteten Fehler festgestellt. Deine Netze liegen weiterhin im Browser-Speicher.</p>
        <pre className="code">{this.state.error.message}</pre>
        <div className="crash-actions">
          <button className="btn" onClick={this.downloadBackup}>
            Sicherung herunterladen
          </button>
          <button className="btn btn-primary" onClick={() => location.reload()}>
            Neu laden
          </button>
        </div>
      </div>
    );
  }
}
