import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { SignIn } from './components/SignIn.tsx';
import { loadAccount } from './sync/account.ts';
import './styles.css';

const root = createRoot(document.getElementById('root')!);

// Who is signed in decides which user the sync engine is created for, so the app (and the engine
// singleton it imports) is only loaded once that's known.
void loadAccount().then(async (account) => {
  if (!account) {
    root.render(<SignIn onDone={() => location.reload()} />);
    return;
  }
  const [{ App }, { engine }] = await Promise.all([import('./App.tsx'), import('./sync/instance.ts')]);
  // Exposed in development for debugging and scripted demos.
  if (import.meta.env.DEV) (window as unknown as { continuum: typeof engine }).continuum = engine;
  // Local state loads from IndexedDB first, so the UI renders instantly even with no network.
  await engine.init();
  root.render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>,
  );
});
