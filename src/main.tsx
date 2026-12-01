import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { engine } from './sync/instance.ts';
import './styles.css';

// Exposed in development for debugging and scripted demos.
if (import.meta.env.DEV) (window as unknown as { continuum: typeof engine }).continuum = engine;

// Local state loads from IndexedDB first, so the UI renders instantly even with no network.
void engine.init().then(() => {
  createRoot(document.getElementById('root')!).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>,
  );
});
