import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { WebSocket } from 'ws';
import { AuthStore, parseCookies } from '../server/auth.ts';
import { Clock } from '../shared/hlc.ts';

process.env.CONTINUUM_NO_FETCH = '1';
const { attachSync, getWorkspace, handleApi } = await import('../server/sync.ts');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'continuum-auth-'));
const PW = 'correct horse battery';

test('accounts: username rules, unique names, hashed passwords', async () => {
  const dir = tmp();
  const a = new AuthStore(dir);
  assert.equal((await a.signup('A', 'x', PW)).ok, false, 'uppercase is normalised, but "a" is too short');
  assert.equal((await a.signup('_link', 'x', PW)).ok, false, 'cannot start with _ (reserved)');
  assert.equal((await a.signup('ava', 'Ava', 'short')).ok, false, 'weak password');
  const r = await a.signup('Ava', 'Ava Rao', PW);
  assert.ok(r.ok && r.account.id === 'ava');
  const dup = await a.signup('ava', 'Other', PW);
  assert.ok(!dup.ok && dup.status === 409);
  const files = fs.readFileSync(path.join(dir, 'users.json'), 'utf8') + fs.readFileSync(path.join(dir, 'sessions.json'), 'utf8');
  assert.ok(!files.includes(PW), 'password is never stored');
  assert.ok(r.ok && !files.includes(r.sid), 'session tokens are stored only as hashes');
});

test('sign-in, sessions survive a restart, sign-out revokes', async () => {
  const dir = tmp();
  const a = new AuthStore(dir);
  await a.signup('ava', 'Ava', PW);
  const bad = await a.login('ava', 'wrong password');
  assert.ok(!bad.ok && bad.status === 401);
  const unknown = await a.login('nobody', PW);
  assert.ok(!unknown.ok && unknown.error === (bad.ok ? '' : bad.error), 'same message for unknown users');
  const ok = await a.login('AVA', PW);
  assert.ok(ok.ok);
  const again = new AuthStore(dir); // server restart
  assert.equal(again.session(ok.sid)?.user, 'ava');
  again.logout(ok.sid);
  assert.equal(again.session(ok.sid), null);
});

test('repeated wrong passwords are throttled', async () => {
  const a = new AuthStore(tmp());
  await a.signup('ava', 'Ava', PW);
  const codes: number[] = [];
  for (let i = 0; i < 11; i++) {
    const r = await a.login('ava', 'nope nope nope', '1.2.3.4');
    codes.push(r.ok ? 200 : r.status);
  }
  assert.equal(codes.at(-1), 429);
  const r = await a.login('ava', PW, '1.2.3.4');
  assert.ok(!r.ok && r.status === 429, 'even the right password waits out the lockout');
});

test('remote sign-out ends the sign-in that device was using', async () => {
  const a = new AuthStore(tmp());
  const s = await a.signup('ava', 'Ava', PW);
  assert.ok(s.ok);
  a.bindDevice(s.sid, 'ava-phone');
  a.bindDevice(s.sid, 'ava-tablet'); // a second window of the same browser keeps the first binding
  assert.equal(a.revokeDevice('ava-tablet'), 0);
  assert.equal(a.revokeDevice('ava-phone'), 1);
  assert.equal(a.session(s.sid), null);
});

// ---------------------------------------------------------------- over HTTP + WebSocket

async function startServer() {
  const auth = new AuthStore(tmp());
  const server = http.createServer((req, res) => {
    if (!handleApi(req, res, auth)) res.writeHead(404).end();
  });
  attachSync(server, { auth });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { auth, server, base };
}

async function signUp(base: string, username: string) {
  const r = await fetch(`${base}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, name: username.toUpperCase(), password: PW }),
  });
  const setCookie = r.headers.get('set-cookie') ?? '';
  return { status: r.status, setCookie, cookie: setCookie.split(';')[0] };
}

type Msg = { t: string; reason?: string; ops?: { path: string }[]; entries?: [string, unknown][] };

/** Connect, say hello, and collect messages until caught up or refused. */
function connect(base: string, cookie: string | null, hello: Record<string, unknown>) {
  const sock = new WebSocket(base.replace('http', 'ws') + '/sync', { headers: cookie ? { cookie } : {} });
  const msgs: Msg[] = [];
  const done = new Promise<Msg[]>((resolve) => {
    const t = setTimeout(() => resolve(msgs), 3000);
    sock.on('open', () => sock.send(JSON.stringify({ t: 'hello', name: 'Dev', kind: 'laptop', lastSeq: 0, ...hello })));
    sock.on('message', (d) => {
      const m = JSON.parse(String(d)) as Msg;
      msgs.push(m);
      if (m.t === 'caughtUp' || m.t === 'denied') {
        clearTimeout(t);
        resolve(msgs);
      }
    });
    sock.on('close', () => resolve(msgs));
  });
  return { sock, msgs, done };
}

const sendOp = (sock: WebSocket, device: string, user: string, p: string, value: unknown) => {
  const hlc = new Clock(device).now();
  sock.send(JSON.stringify({ t: 'ops', ops: [{ id: hlc, hlc, device, user, path: p, value, seenSeq: 0 }] }));
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('HTTP: the session cookie is HttpOnly + SameSite, and cross-site posts are refused', async () => {
  const { server, base } = await startServer();
  try {
    const s = await signUp(base, 'ava');
    assert.equal(s.status, 201);
    assert.match(s.setCookie, /HttpOnly/);
    assert.match(s.setCookie, /SameSite=Lax/);
    assert.ok(parseCookies(s.cookie).continuum_sid);
    assert.equal((await fetch(`${base}/api/auth/me`, { headers: { cookie: s.cookie } })).status, 200);
    assert.equal((await fetch(`${base}/api/auth/me`)).status, 401);
    assert.equal((await fetch(`${base}/api/log?ws=demo`)).status, 401, 'the log needs a sign-in');
    const csrf = await fetch(`${base}/api/auth/logout`, {
      method: 'POST',
      headers: { cookie: s.cookie, origin: 'https://evil.example.net' },
    });
    assert.equal(csrf.status, 403);
    const out = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { cookie: s.cookie } });
    assert.match(out.headers.get('set-cookie') ?? '', /Max-Age=0/);
    assert.equal((await fetch(`${base}/api/auth/me`, { headers: { cookie: s.cookie } })).status, 401);
  } finally {
    server.close();
  }
});

test('sync: identity comes from the session, not from what the client claims', async () => {
  const { server, base } = await startServer();
  const ws = `authtest${Date.now()}`;
  try {
    const anon = await connect(base, null, { ws, device: 'x1', user: 'ava' }).done;
    assert.equal(anon.at(-1)?.t, 'denied');
    assert.equal(anon.at(-1)?.reason, 'signed-out');
    const sam = await signUp(base, 'sam');
    const spoof = await connect(base, sam.cookie, { ws, device: 'x2', user: 'ava' }).done;
    assert.equal(spoof.at(-1)?.reason, 'account-changed', "sam can't sync as ava");
  } finally {
    server.close();
    fs.rmSync(getWorkspace(ws).file, { force: true });
  }
});

test('sync: first person in owns the workspace; drafts stay private; the owner controls access', async () => {
  const { server, base, auth } = await startServer();
  const ws = `authtest${Date.now()}b`;
  try {
    const ava = await signUp(base, 'ava');
    const sam = await signUp(base, 'sam');
    const avaConn = connect(base, ava.cookie, { ws, device: 'ava-laptop', user: 'ava' });
    await avaConn.done;
    const w = getWorkspace(ws);
    assert.equal(w.role('ava'), 'owner', 'first signed-in person claims it');
    sendOp(avaConn.sock, 'ava-laptop', 'ava', 'user/ava/draft/btc/title', 'secret draft');
    await wait(150);

    const samConn = connect(base, sam.cookie, { ws, device: 'sam-laptop', user: 'sam' });
    const samBoot = await samConn.done;
    assert.equal(w.role('sam'), 'editor', 'anyone with the link can edit by default');
    const seen = samBoot.flatMap((m) => [...(m.entries?.map(([p]) => p) ?? []), ...(m.ops?.map((o) => o.path) ?? [])]);
    assert.ok(
      seen.some((p) => p.startsWith('w/')),
      'sam gets the document',
    );
    assert.ok(!seen.some((p) => p.startsWith('user/ava/')), "sam never receives ava's drafts");

    // ...nor live ones
    const before = samConn.msgs.length;
    sendOp(avaConn.sock, 'ava-laptop', 'ava', 'user/ava/draft/btc/title', 'another secret');
    await wait(150);
    assert.ok(!samConn.msgs.slice(before).some((m) => m.ops?.some((o) => o.path.startsWith('user/ava/'))));

    // sam can't change access; ava can close the link
    sendOp(samConn.sock, 'sam-laptop', 'sam', 'acl/_link', 'none');
    await wait(100);
    assert.notEqual(w.state.get('acl/_link')?.value, 'none');
    sendOp(avaConn.sock, 'ava-laptop', 'ava', 'acl/_link', 'none');
    await wait(100);
    const eve = await signUp(base, 'eve');
    const eveBoot = await connect(base, eve.cookie, { ws, device: 'eve-laptop', user: 'eve' }).done;
    assert.equal(eveBoot.at(-1)?.reason, 'no-access');
    assert.equal(w.role('sam'), 'none', 'sam had no explicit role, so the closed link applies');

    // remote sign-out: ava signs out sam's laptop, and sam's sign-in stops working
    sendOp(avaConn.sock, 'ava-laptop', 'ava', 'acl/sam', 'editor');
    await wait(100);
    const sam2 = connect(base, sam.cookie, { ws, device: 'sam-laptop', user: 'sam' });
    await sam2.done;
    sendOp(avaConn.sock, 'ava-laptop', 'ava', 'revoked/sam-laptop', { by: 'Ava' });
    await wait(200);
    assert.equal(auth.session(parseCookies(sam.cookie).continuum_sid), null);
    for (const c of [avaConn, samConn, sam2]) c.sock.close();
  } finally {
    server.close();
    fs.rmSync(getWorkspace(ws).file, { force: true });
  }
});

test('a workspace created before accounts is claimed by the first real account', () => {
  const dir = tmp();
  const w = getWorkspace(`legacy${Date.now()}`);
  try {
    // the old demo seed: owners who are not real accounts
    (w as unknown as { sys(p: string, v: unknown): void }).sys('acl/ava', 'owner');
    (w as unknown as { sys(p: string, v: unknown): void }).sys('acl/sam', 'editor');
    const isAccount = (u: string) => u === 'priya';
    const { access } = w.admit('priya', isAccount);
    assert.equal(access, 'owner');
    assert.equal(w.state.get('acl/ava')?.value, null, 'the leftover demo owner is removed');
    assert.equal(w.admit('priya', isAccount).out.length, 0, 'claiming happens once');
  } finally {
    fs.rmSync(w.file, { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
