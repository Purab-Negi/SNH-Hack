/**
 * The signed-in account on this browser.
 *
 * The server's session cookie is HttpOnly, so page scripts can't read it. We ask the server who
 * we are, and cache the answer so the app still boots offline: a device that has signed in
 * before keeps working (and queueing changes) with no network, and syncs once it reconnects.
 */
export interface Account {
  user: string;
  name: string;
}

const CACHE = 'continuum.account';

let current: Account | null = null;

export function account(): Account {
  if (!current) throw new Error('No signed-in account yet');
  return current;
}

/** Each account gets its own device id on a shared browser, so devices never change hands. */
export const deviceKey = (user: string) => `continuum.device.${user}`;

function cached(): Account | null {
  try {
    const a = JSON.parse(localStorage.getItem(CACHE) ?? 'null') as Account | null;
    return a && typeof a.user === 'string' && typeof a.name === 'string' ? a : null;
  } catch {
    return null;
  }
}

function remember(a: Account | null): void {
  current = a;
  try {
    if (a) localStorage.setItem(CACHE, JSON.stringify(a));
    else localStorage.removeItem(CACHE);
  } catch {
    /* storage unavailable: fine, we just won't boot offline */
  }
}

/**
 * Who is signed in. `null` means "show the sign-in screen". With no network we trust the cached
 * account; the sync server checks the real session as soon as the device reconnects.
 */
export async function loadAccount(): Promise<Account | null> {
  try {
    const r = await fetch('/api/auth/me', { credentials: 'same-origin' });
    if (r.status === 401) {
      remember(null);
      return null;
    }
    if (!r.ok) throw new Error(String(r.status));
    const a = (await r.json()) as Account;
    remember(a);
    return a;
  } catch {
    current = cached(); // offline (or the server is down): keep working locally
    return current;
  }
}

async function post(path: string, body?: unknown): Promise<Account> {
  const r = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => {
    throw new Error('Can’t reach the server. Check your connection and try again.');
  });
  const data = (await r.json().catch(() => ({}))) as Partial<Account> & { error?: string };
  if (!r.ok) throw new Error(data.error ?? `Something went wrong (${r.status})`);
  return data as Account;
}

export async function signIn(username: string, password: string): Promise<Account> {
  const a = await post('/api/auth/login', { username, password });
  remember(a);
  return a;
}

export async function signUp(username: string, name: string, password: string): Promise<Account> {
  const a = await post('/api/auth/signup', { username, name, password });
  remember(a);
  return a;
}

export async function signOut(): Promise<void> {
  await post('/api/auth/logout').catch(() => undefined); // signing out locally still works offline
  remember(null);
}
