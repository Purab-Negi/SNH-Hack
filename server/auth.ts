/**
 * Accounts and sessions.
 *
 * - Passwords are hashed with scrypt and a per-account random salt; only the hash is stored.
 * - A session is a random 256-bit token kept in an HttpOnly, SameSite=Lax cookie. The server
 *   stores only a SHA-256 of it, so a leaked sessions file does not leak usable tokens.
 * - Sessions are server-side, so signing out (or remotely signing out a device) revokes them at once.
 * - Sign-in attempts are throttled per address and per username.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { IncomingMessage, ServerResponse } from 'node:http';

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export const USERNAME_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/;
export const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200;
const KEY_LEN = 64;
export const SESSION_COOKIE = 'continuum_sid';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface Account {
  id: string;
  name: string;
  salt: string;
  hash: string;
  createdAt: number;
}

interface Session {
  user: string;
  /** The device this browser signed in as, bound on its first sync connection. */
  device?: string;
  createdAt: number;
  exp: number;
}

export interface SignedIn {
  user: string;
  name: string;
  sid: string;
}

type Result = { ok: true; sid: string; account: Account } | { ok: false; status: number; error: string };

/** Fixed-window limiter keyed by an arbitrary string (address, username). */
function keyedLimiter(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; start: number }>();
  return {
    hit(key: string): boolean {
      const now = Date.now();
      const h = hits.get(key);
      if (!h || now - h.start > windowMs) {
        hits.set(key, { n: 1, start: now });
        return true;
      }
      return ++h.n <= max;
    },
    clear(key: string): void {
      hits.delete(key);
    },
  };
}

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export class AuthStore {
  private users = new Map<string, Account>();
  private sessions = new Map<string, Session>();
  private readonly usersFile: string;
  private readonly sessionsFile: string;
  // Per-address limits are generous: a whole venue (judges, a classroom) can share one address.
  private readonly attemptsByIp = keyedLimiter(100, 15 * 60_000);
  private readonly attemptsByUser = keyedLimiter(10, 15 * 60_000);
  private readonly signupsByIp = keyedLimiter(100, 60 * 60_000);
  /** Used to spend the same time on unknown usernames, so timing doesn't reveal which exist. */
  private readonly dummySalt = crypto.randomBytes(16);

  constructor(dir: string) {
    fs.mkdirSync(dir, { recursive: true });
    this.usersFile = path.join(dir, 'users.json');
    this.sessionsFile = path.join(dir, 'sessions.json');
    for (const a of readJson<Account[]>(this.usersFile, [])) this.users.set(a.id, a);
    for (const [k, s] of readJson<[string, Session][]>(this.sessionsFile, [])) if (s.exp > Date.now()) this.sessions.set(k, s);
  }

  exists(user: string): boolean {
    return this.users.has(user);
  }

  displayName(user: string): string | undefined {
    return this.users.get(user)?.name;
  }

  async signup(usernameRaw: unknown, nameRaw: unknown, password: unknown, ip = ''): Promise<Result> {
    if (!this.signupsByIp.hit(ip)) return { ok: false, status: 429, error: 'Too many new accounts from here. Try again later.' };
    const username = typeof usernameRaw === 'string' ? usernameRaw.trim().toLowerCase() : '';
    if (!USERNAME_RE.test(username))
      return { ok: false, status: 400, error: 'Username: 2–32 characters, lowercase letters, numbers, - or _' };
    if (typeof password !== 'string' || password.length < PASSWORD_MIN || password.length > PASSWORD_MAX)
      return { ok: false, status: 400, error: `Password: at least ${PASSWORD_MIN} characters` };
    if (this.users.has(username)) return { ok: false, status: 409, error: 'That username is taken' };
    const name = (typeof nameRaw === 'string' ? nameRaw.trim() : '').slice(0, 60) || username;
    const salt = crypto.randomBytes(16);
    const hash = await scrypt(password, salt, KEY_LEN);
    // Re-check after the await: two sign-ups for the same name may race.
    if (this.users.has(username)) return { ok: false, status: 409, error: 'That username is taken' };
    const account: Account = {
      id: username,
      name,
      salt: salt.toString('hex'),
      hash: hash.toString('hex'),
      createdAt: Date.now(),
    };
    this.users.set(username, account);
    this.saveUsers();
    return { ok: true, sid: this.newSession(username), account };
  }

  async login(usernameRaw: unknown, password: unknown, ip = ''): Promise<Result> {
    const username = typeof usernameRaw === 'string' ? usernameRaw.trim().toLowerCase() : '';
    if (!this.attemptsByIp.hit(ip) || !this.attemptsByUser.hit(username))
      return { ok: false, status: 429, error: 'Too many attempts. Wait a few minutes and try again.' };
    const account = this.users.get(username);
    const pw = typeof password === 'string' ? password.slice(0, PASSWORD_MAX) : '';
    const salt = account ? Buffer.from(account.salt, 'hex') : this.dummySalt;
    const hash = await scrypt(pw, salt, KEY_LEN);
    const ok = !!account && crypto.timingSafeEqual(hash, Buffer.from(account.hash, 'hex'));
    if (!ok || !account) return { ok: false, status: 401, error: 'Wrong username or password' };
    this.attemptsByUser.clear(username);
    return { ok: true, sid: this.newSession(username), account };
  }

  /** The signed-in user for a session token, or null if it is unknown or expired. */
  session(sid: string | undefined): SignedIn | null {
    if (!sid || sid.length > 100) return null;
    const s = this.sessions.get(sha256(sid));
    if (!s) return null;
    if (s.exp <= Date.now() || !this.users.has(s.user)) {
      this.sessions.delete(sha256(sid));
      this.saveSessions();
      return null;
    }
    return { user: s.user, name: this.users.get(s.user)!.name, sid };
  }

  logout(sid: string | undefined): void {
    if (sid && this.sessions.delete(sha256(sid))) this.saveSessions();
  }

  /**
   * Remember which device a sign-in belongs to: the first device that syncs with it. (Extra
   * windows of the same browser share the cookie and may sync as other demo devices.)
   */
  bindDevice(sid: string, device: string): void {
    const s = this.sessions.get(sha256(sid));
    if (s && !s.device) {
      s.device = device;
      this.saveSessions();
    }
  }

  /** Remote sign-out: the sign-in that device was using stops working immediately. */
  revokeDevice(device: string): number {
    let n = 0;
    for (const [k, s] of this.sessions)
      if (s.device === device) {
        this.sessions.delete(k);
        n++;
      }
    if (n) this.saveSessions();
    return n;
  }

  private newSession(user: string): string {
    const sid = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    this.sessions.set(sha256(sid), { user, createdAt: now, exp: now + SESSION_TTL_MS });
    this.saveSessions();
    return sid;
  }

  private saveUsers(): void {
    writeJsonAtomic(this.usersFile, [...this.users.values()]);
  }

  private saveSessions(): void {
    writeJsonAtomic(this.sessionsFile, [...this.sessions]);
  }
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

/** Write to a temp file and rename, so a crash mid-write never leaves a corrupt file. Owner-only permissions. */
function writeJsonAtomic(file: string, data: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// ---------------------------------------------------------------- HTTP helpers

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // ignore malformed cookie values
    }
  }
  return out;
}

export const sessionId = (req: IncomingMessage) => parseCookies(req.headers.cookie)[SESSION_COOKIE];

function isHttps(req: IncomingMessage): boolean {
  return (
    process.env.CONTINUUM_SECURE_COOKIES === '1' ||
    req.headers['x-forwarded-proto'] === 'https' ||
    !!(req.socket as { encrypted?: boolean }).encrypted
  );
}

export function sessionCookie(req: IncomingMessage, sid: string | null): string {
  const attrs = ['Path=/', 'HttpOnly', 'SameSite=Lax', sid ? `Max-Age=${SESSION_TTL_MS / 1000}` : 'Max-Age=0'];
  if (isHttps(req)) attrs.push('Secure');
  return `${SESSION_COOKIE}=${sid ?? ''}; ${attrs.join('; ')}`;
}

/**
 * The visitor's address, for rate limits. Behind a hosting proxy (Render, Fly, a load balancer)
 * every request comes from the proxy, so with CONTINUUM_TRUST_PROXY=1 we use the address the proxy
 * reports. Only enable it behind a proxy you control, since the header is otherwise client-supplied.
 */
export function clientIp(req: IncomingMessage): string {
  if (process.env.CONTINUUM_TRUST_PROXY === '1') {
    const fwd = req.headers['x-forwarded-for'];
    const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.socket.remoteAddress ?? '';
}

/** Read a small JSON request body (rejects anything over `max` bytes). */
export function readJsonBody(req: IncomingMessage, max = 4096): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    let body = '';
    let tooBig = false;
    req.on('data', (c: Buffer) => {
      body += c;
      if (body.length > max) {
        tooBig = true;
        req.destroy();
      }
    });
    req.on('end', () => {
      if (tooBig) return resolve(null);
      try {
        const v = JSON.parse(body) as unknown;
        resolve(v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

export function sendJson(res: ServerResponse, code: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(code, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(JSON.stringify(body));
}
