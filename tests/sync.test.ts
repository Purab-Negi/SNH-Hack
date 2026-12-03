import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { merge3, type ClientOp, type Conflict } from '../shared/protocol.ts';
import { Clock, hlcMillis, packHlc } from '../shared/hlc.ts';
import { Workspace } from '../server/sync.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'continuum-'));

function device(name: string, user = 'ava') {
  const clock = new Clock(name);
  return (p: string, value: unknown, seenSeq: number): ClientOp => {
    const hlc = clock.now();
    return { id: hlc, device: name, user, hlc, path: p, value, seenSeq };
  };
}

test('merge3 keeps non-overlapping edits from both sides', () => {
  assert.equal(merge3('Revenue', 'Net revenue', 'Revenue (USD)'), 'Net revenue (USD)');
  assert.equal(merge3('abc', 'abc', 'abX'), 'abX');
  assert.equal(merge3('Revenue', 'Income', 'Sales'), null);
});

test('HLC strings sort in causal order', () => {
  const a = new Clock('a');
  const b = new Clock('b');
  const h1 = a.now();
  b.recv(h1);
  const h2 = b.now();
  assert.ok(h2 > h1);
});

test('sequential edits from two devices never conflict', () => {
  const w = new Workspace('t1', tmp(), 'sample');
  const A = device('laptop');
  const B = device('tablet');
  w.submit(A('w/rev/title', 'Gross revenue', w.seq));
  const r = w.submit(B('w/rev/title', 'Net revenue', w.seq)); // B saw A's edit
  assert.equal(r.out.length, 1);
  assert.equal(w.state.get('w/rev/title')?.value, 'Net revenue');
});

test('concurrent edits to different parts of a string are auto-merged', () => {
  const w = new Workspace('t2', tmp(), 'sample');
  const A = device('laptop');
  const B = device('tablet');
  const seen = w.seq;
  w.submit(A('w/rev/title', 'Net Revenue', seen));
  const r = w.submit(B('w/rev/title', 'Revenue (USD)', seen)); // B was offline
  assert.equal(w.state.get('w/rev/title')?.value, 'Net Revenue (USD)');
  const c = r.out.find((o) => o.path.startsWith('conf/'))?.value as Conflict;
  assert.equal(c.kind, 'merged');
  assert.equal(c.status, 'auto');
});

test('overlapping concurrent edits: deterministic winner, loser preserved', () => {
  const w = new Workspace('t3', tmp(), 'sample');
  const A = device('laptop');
  const B = device('tablet');
  const seen = w.seq;
  const opB = B('w/rev/span', 4, seen);
  opB.hlc = opB.id = packHlc(Date.now() - 60_000, 0, 'tablet'); // made offline a minute earlier
  const opA = A('w/rev/span', 2, seen);
  w.submit(opA);
  const r = w.submit(opB);
  assert.equal(w.state.get('w/rev/span')?.value, 2, 'later HLC wins');
  const c = r.out.find((o) => o.path.startsWith('conf/'))?.value as Conflict;
  assert.equal(c.kind, 'value');
  assert.equal(c.winner.value, 2);
  assert.equal(c.loser.value, 4);
  assert.equal(r.out[0].applied, false);
});

test('editing a widget another device deleted raises a structural conflict', () => {
  const w = new Workspace('t4', tmp(), 'sample');
  const A = device('laptop');
  const B = device('tablet');
  const seen = w.seq;
  w.submit(A('w/fail/exists', false, seen));
  const r = w.submit(B('w/fail/title', 'Failed payments (EU)', seen));
  const c = r.out.find((o) => o.path.startsWith('conf/'))?.value as Conflict;
  assert.equal(c.kind, 'edit-deleted');
  assert.equal(c.widget, 'fail');
});

test('offline edits are re-checked against current permissions', () => {
  const w = new Workspace('t5', tmp(), 'sample');
  w.admit('ava', () => true); // ava signs in first and owns it
  const owner = device('laptop', 'ava');
  const sam = device('sam-laptop', 'sam');
  const seen = w.seq;
  w.submit(owner('acl/sam', 'viewer', seen));
  const r = w.submit(sam('w/rev/title', 'hacked', seen));
  assert.match(r.reject ?? '', /view-only/);
  assert.equal(w.state.get('w/rev/title')?.value, 'Revenue');
  // Sam can't touch someone else's drafts or sessions either.
  assert.ok(w.submit(sam('user/ava/draft/rev/title', 'x', w.seq)).reject);
  assert.ok(w.submit(sam('sess/laptop/stage', 'build', w.seq)).reject);
});

test('resending an outbox is idempotent', () => {
  const w = new Workspace('t6', tmp(), 'sample');
  const A = device('laptop');
  const op = A('doc/title', 'Q1 plan', w.seq);
  w.submit(op);
  const before = w.seq;
  assert.deepEqual(w.submit(op).out, []);
  assert.equal(w.seq, before);
});

test('state is rebuilt identically from the on-disk event log', () => {
  const dir = tmp();
  const w = new Workspace('t7', dir, 'sample');
  const A = device('laptop');
  const B = device('tablet');
  const seen = w.seq;
  w.submit(A('w/rev/title', 'Net Revenue', seen));
  w.submit(B('w/rev/title', 'Revenue (USD)', seen));
  w.submit(A('user/ava/draft/ord/title', 'Orders (draft)', w.seq));
  w.flushSync(); // log lines are group-committed once per event-loop turn
  const replayed = new Workspace('t7', dir, 'sample');
  assert.deepEqual([...replayed.state], [...w.state]);
});

test('remote sign-out: only the owner or the device’s own user may revoke, and queued ops are refused', () => {
  const w = new Workspace('t8', tmp(), 'sample');
  w.admit('ava', () => true); // ava signs in first and owns it
  const ava = device('ava-laptop', 'ava');
  const avaPhone = device('ava-phone', 'ava');
  const sam = device('sam-laptop', 'sam');
  // devices announce who they belong to via their session layer
  w.submit(ava('sess/ava-laptop/user', 'ava', w.seq));
  w.submit(avaPhone('sess/ava-phone/user', 'ava', w.seq));
  w.submit(sam('sess/sam-laptop/user', 'sam', w.seq));

  assert.match(w.submit(sam('revoked/ava-phone', { by: 'Sam' }, w.seq)).reject ?? '', /own devices/);
  assert.equal(w.submit(ava('revoked/ava-phone', { by: 'Laptop' }, w.seq)).reject, undefined);
  assert.ok(w.isRevoked('ava-phone'));
  // the lost phone reconnects and replays its outbox: nothing gets in
  assert.match(w.submit(avaPhone('w/rev/title', 'from the lost phone', w.seq)).reject ?? '', /signed out/);
  assert.equal(w.state.get('w/rev/title')?.value, 'Revenue');
});

test('a fresh device boots from one snapshot instead of the whole log', async () => {
  process.env.CONTINUUM_NO_FETCH = '1';
  const http = await import('node:http');
  const { WebSocket } = await import('ws');
  const { attachSync, getWorkspace } = await import('../server/sync.ts');
  const { AuthStore } = await import('../server/auth.ts');
  const auth = new AuthStore(tmp());
  const signup = await auth.signup('ava', 'Ava', 'correct horse battery');
  assert.ok(signup.ok);
  const server = http.createServer();
  attachSync(server, { auth });
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as { port: number }).port;
  const ws = getWorkspace('snaptest');
  ws.reset();
  const A = device('seed-dev');
  for (let i = 0; i < 50; i++) ws.submit(A('doc/title', `v${i}`, ws.seq));

  const sock = new WebSocket(`ws://127.0.0.1:${port}/sync`, {
    headers: { cookie: `continuum_sid=${signup.ok ? signup.sid : ''}` },
  });
  const msgs: { t: string; entries?: unknown[]; ops?: unknown[]; logOps?: number }[] = [];
  await new Promise<void>((resolve) => {
    sock.on('open', () =>
      sock.send(
        JSON.stringify({ t: 'hello', ws: 'snaptest', device: 'fresh', user: 'ava', name: 'Fresh', kind: 'phone', lastSeq: 0 }),
      ),
    );
    sock.on('message', (d) => {
      const m = JSON.parse(String(d));
      msgs.push(m);
      if (m.t === 'caughtUp') resolve();
    });
  });
  sock.close();
  server.close();
  fs.rmSync(ws.file, { force: true });
  const snap = msgs.find((m) => m.t === 'snapshot');
  assert.ok(snap, 'snapshot sent');
  assert.equal(msgs.filter((m) => m.t === 'ops').length, 0, 'no op replay');
  assert.ok((snap!.entries?.length ?? 0) < (snap!.logOps ?? 0), 'snapshot is smaller than the log it replaces');
});

test('source data is written only by the server; clients cannot forge it', () => {
  const w = new Workspace('t9', tmp(), 'sample');
  const A = device('laptop');
  assert.match(w.submit(A('data/btc', { points: [{ t: '2026-01-01', v: 1 }] }, w.seq)).reject ?? '', /written by the server/);
  // but anyone with edit rights can connect a source (its config is document state)
  assert.equal(
    w.submit(A('doc/sources/x', { id: 'x', kind: 'csv', label: 'X', params: {}, interval: '1d', at: 1 }, w.seq)).reject,
    undefined,
  );
});

test('“Any JSON API” refuses private and local addresses (SSRF guard)', async () => {
  const { fetchSource } = await import('../server/sources.ts');
  for (const url of [
    'http://localhost:5173/api/log',
    'http://127.0.0.1/',
    'http://169.254.169.254/latest/meta-data',
    'http://10.0.0.5/x',
    'file:///etc/passwd',
  ]) {
    await assert.rejects(fetchSource({ kind: 'rest', params: { url } }), /blocked|Only http|resolve/, url);
  }
});

test('a stale offline draft cannot overwrite a newer draft from another device', () => {
  const w = new Workspace('t-draft', tmp(), 'sample');
  const seen = w.seq;
  const path = 'user/ava/draft/rev/title';
  // The laptop typed this 10 minutes ago, then went offline.
  const old = packHlc(Date.now() - 600_000, 0, 'laptop');
  const laptopOp: ClientOp = {
    id: old,
    hlc: old,
    device: 'laptop',
    user: 'ava',
    path,
    value: 'Revenue (laptop, older)',
    seenSeq: seen,
  };
  // Meanwhile the tablet made a newer edit, which reached the server first.
  w.submit(device('tablet')(path, 'Revenue (tablet, newer)', seen));
  const r = w.submit(laptopOp); // the laptop comes back online and replays its outbox
  assert.equal(w.state.get(path)?.value, 'Revenue (tablet, newer)', 'newest edit wins, not the last to arrive');
  const rescued = r.out.find((o) => o.path.startsWith('user/ava/rescued/'));
  assert.ok(rescued, 'the older draft is kept, not dropped');
  assert.equal((rescued.value as { value: unknown }).value, 'Revenue (laptop, older)');
});

test('a timestamp from the far future is re-stamped and cannot poison the clock', () => {
  const w = new Workspace('t-future', tmp(), 'sample');
  const evil = 'zzzzzzzzz.zzzzz.mallory';
  w.submit({ id: 'evil1', hlc: evil, device: 'mallory', user: 'mallory', path: 'doc/title', value: 'pwned', seenSeq: w.seq });
  const stored = w.ops.at(-1)!;
  assert.notEqual(stored.hlc, evil);
  assert.ok(hlcMillis(stored.hlc) <= Date.now(), 'stamped with server time');
  // An honest, later edit still goes through and wins.
  w.submit(device('laptop')('doc/title', 'Q4 dashboard', w.seq));
  assert.equal(w.state.get('doc/title')?.value, 'Q4 dashboard');
});

test('clocks ignore far-future timestamps and never overflow their counter width', () => {
  const c = new Clock('a');
  c.recv('zzzzzzzzz.zzzzz.evil');
  assert.ok(hlcMillis(c.now()) <= Date.now(), 'clock was not dragged into the future');
  const d = new Clock('b');
  d.recv(packHlc(Date.now() + 1000, 36 ** 5 - 1, 'x'));
  assert.match(d.now(), /^[0-9a-z]{9}\.[0-9a-z]{5}\.b$/);
});

test('clients can resolve conflicts but not forge or corrupt them', () => {
  const w = new Workspace('t-conf', tmp(), 'sample');
  w.admit('ava', () => true); // ava signs in first and owns it
  const A = device('laptop');
  const B = device('tablet');
  const seen = w.seq;
  w.submit(A('w/rev/span', 6, seen));
  const r = w.submit(B('w/rev/span', 3, seen));
  const conf = r.out.find((o) => o.path.startsWith('conf/'))!;
  assert.ok(w.submit(A('conf/zz', null, w.seq)).reject, 'cannot create a conflict record');
  assert.ok(w.submit(A(conf.path, null, w.seq)).reject, 'cannot null out a conflict record');
  const ok = w.submit(A(conf.path, { status: 'resolved', resolution: 'Kept 6', winner: 'forged' }, w.seq));
  assert.equal(ok.reject, undefined);
  const v = w.state.get(conf.path)?.value as Conflict;
  assert.equal(v.status, 'resolved');
  assert.equal(v.resolution, 'Kept 6');
  assert.notEqual(v.winner as unknown, 'forged', 'contents come from the server copy');
  // Conflict handling keeps working afterwards.
  const seen2 = w.seq;
  w.submit(A('w/rev/span', 9, seen2));
  assert.ok(w.submit(B('w/rev/span', 2, seen2)).out.some((o) => o.path.startsWith('conf/')));
});

test('log compaction: same state, full document history, and stale replicas still converge', () => {
  const dir = tmp();
  const w = new Workspace('t-compact', dir, 'sample');
  const A = device('laptop');
  for (let i = 0; i < 3000; i++) {
    w.submit(A('sess/laptop/focus', { field: 'title', start: i % 40, end: i % 40 }, w.seq));
    if (i % 100 === 0) w.submit(A('w/rev/title', `Revenue v${i}`, w.seq));
    if (i % 250 === 0) w.submit(A('user/ava/draft/ord/title', `draft ${i}`, w.seq));
  }
  w.submit(A('user/ava/draft/ord/title', null, w.seq)); // a cleared draft must stay cleared
  const allOps = [...w.ops];
  const docOps = allOps.filter((o) => o.path.startsWith('w/') || o.path.startsWith('doc/')).length;
  const state = JSON.stringify([...w.state].sort());

  const { before, after } = w.compact();
  assert.ok(after < before / 3, `log shrank: ${before} → ${after} ops`);

  const reloaded = new Workspace('t-compact', dir, 'sample');
  assert.equal(JSON.stringify([...reloaded.state].sort()), state, 'reload gives the identical state');
  assert.equal(reloaded.seq, w.seq, 'sequence numbers survive (gaps are fine)');
  assert.equal(
    reloaded.ops.filter((o) => o.path.startsWith('w/') || o.path.startsWith('doc/')).length,
    docOps,
    'document history is kept in full for time travel',
  );

  // A device that last synced at seq 120 catches up from the compacted log.
  const replica = new Map<string, unknown>();
  for (const o of allOps) if (o.seq <= 120 && o.applied) replica.set(o.path, o.value);
  for (const o of reloaded.opsAfter(120)) if (o.applied) replica.set(o.path, o.value);
  for (const [p, r] of reloaded.state) assert.deepEqual(replica.get(p), r.value, p);
});

test('idle workspaces are unloaded and their log is flushed first', async () => {
  const { getWorkspace, unloadIdle } = await import('../server/sync.ts');
  const id = `idle${Date.now()}`;
  const w = getWorkspace(id);
  w.submit(device('laptop')('doc/title', 'still here', w.seq));
  assert.ok(unloadIdle(Date.now() + 60 * 60_000).includes(id));
  assert.match(fs.readFileSync(w.file, 'utf8'), /still here/, 'buffered ops were written before unloading');
  assert.equal(getWorkspace(id).state.get('doc/title')?.value, 'still here', 'it reloads from disk on next use');
  fs.rmSync(w.file, { force: true });
});
