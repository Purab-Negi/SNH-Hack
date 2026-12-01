import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

/**
 * Last line of defence for render errors. Because every change is already in IndexedDB
 * and on the server, a reload loses nothing — so the fallback says exactly that.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ui] render error:', error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="revoked" role="alert">
        <div className="revoked-card">
          <h2>Something went wrong</h2>
          <p className="muted">
            Your work is safe: every change is saved on this device and synced to the server. Reload to pick up exactly where you
            left off.
          </p>
          <code className="small muted">{this.state.error.message}</code>
          <button className="btn primary" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}
