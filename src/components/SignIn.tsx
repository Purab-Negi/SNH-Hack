import { useId, useState, type FormEvent } from 'react';
import { LogIn, UserPlus } from 'lucide-react';
import { signIn, signUp, type Account } from '../sync/account.ts';

/**
 * Sign in or create an account. Used on first visit, and as an overlay when a session expires
 * mid-work (local changes stay queued on the device while you sign back in).
 */
export function SignIn({
  onDone,
  notice,
  overlay = false,
}: {
  onDone: (a: Account) => void;
  notice?: string;
  overlay?: boolean;
}) {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(mode === 'in' ? await signIn(username, password) : await signUp(username, name, password));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className={`signin ${overlay ? 'overlay' : ''}`} role={overlay ? 'dialog' : undefined} aria-modal={overlay || undefined}>
      <form className="signin-card" onSubmit={submit} aria-labelledby={`${id}-title`}>
        <div className="signin-brand">
          <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden className="brand-mark">
            <rect width="32" height="32" rx="9" fill="#c8f169" />
            <path d="M9 16a7 7 0 1 1 7 7" stroke="#0f1206" strokeWidth="3" fill="none" strokeLinecap="round" />
            <circle cx="16" cy="23" r="2.5" fill="#0f1206" />
          </svg>
          Continuum
        </div>
        <h1 id={`${id}-title`}>{mode === 'in' ? 'Sign in' : 'Create your account'}</h1>
        <p className="muted small">
          {notice ?? 'Your work follows you to every device you sign in on — and keeps working offline.'}
        </p>

        <div className="seg" role="tablist" aria-label="Sign in or create an account">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'in'}
            className={mode === 'in' ? 'on' : ''}
            onClick={() => setMode('in')}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'up'}
            className={mode === 'up' ? 'on' : ''}
            onClick={() => setMode('up')}
          >
            Create account
          </button>
        </div>

        <label className="field">
          <span>Username</span>
          <input
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            minLength={2}
            maxLength={32}
            pattern="[A-Za-z0-9][A-Za-z0-9_\-]{1,31}"
            title="2–32 characters: letters, numbers, - or _"
            value={username}
            onChange={(ev) => setUsername(ev.target.value)}
            autoFocus
          />
        </label>
        {mode === 'up' && (
          <label className="field">
            <span>Display name</span>
            <input name="name" autoComplete="name" maxLength={60} value={name} onChange={(ev) => setName(ev.target.value)} />
          </label>
        )}
        <label className="field">
          <span>Password{mode === 'up' ? ' (at least 8 characters)' : ''}</span>
          <input
            name="password"
            type="password"
            autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
            required
            minLength={mode === 'up' ? 8 : 1}
            maxLength={200}
            value={password}
            onChange={(ev) => setPassword(ev.target.value)}
          />
        </label>

        <div className="signin-error" role="alert" aria-live="assertive">
          {error}
        </div>
        <button className="btn primary" type="submit" disabled={busy}>
          {mode === 'in' ? <LogIn size={15} /> : <UserPlus size={15} />}
          {busy ? 'Please wait…' : mode === 'in' ? 'Sign in' : 'Create account'}
        </button>
      </form>
    </div>
  );
}
