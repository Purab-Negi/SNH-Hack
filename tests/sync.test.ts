import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { merge3, type ClientOp, type Conflict } from '../shared/protocol.ts';
import { Clock, packHlc } from '../shared/hlc.ts';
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
  const replayed = new Workspace('t7', dir, 'sample');
  assert.deepEqual([...replayed.state], [...w.state]);
});

test('remote sign-out: only the owner or the device’s own user may revoke, and queued ops are refused', () => {
  const w = new Workspace('t8', tmp(), 'sample');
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
  const server = http.createServer();
  attachSync(server);
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as { port: number }).port;
  const ws = getWorkspace('snaptest');
  ws.reset();
  const A = device('seed-dev');
  for (let i = 0; i < 50; i++) ws.submit(A('doc/title', `v${i}`, ws.seq));

  const sock = new WebSocket(`ws://127.0.0.1:${port}/sync`);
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
