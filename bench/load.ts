/**
 * Load test: many signed-in devices editing one workspace at once.
 *
 *   npm run bench                       # 100 devices, 4 changes/s each, 15 s
 *   npm run bench -- 200 4 20           # devices, changes per second per device, seconds
 *
 * Measures what a person feels (time from sending a change until the server has sequenced it and
 * echoed it back) and what the server pays (throughput, fan-out, memory, log size before and
 * after compaction). Server and every client run in this one Node process, so the numbers are a
 * conservative floor for the server alone.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { WebSocket } from 'ws';

const [DEVICES = 100, RATE = 4, SECONDS = 15] = process.argv.slice(2).map(Number);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'continuum-bench-'));
process.env.CONTINUUM_DATA = dir;
process.env.CONTINUUM_NO_FETCH = '1';

const { attachSync, getWorkspace } = await import('../server/sync.ts');
const { AuthStore } = await import('../server/auth.ts');
const { Clock } = await import('../shared/hlc.ts');

const auth = new AuthStore(path.join(dir, 'accounts'));
const server = http.createServer();
attachSync(server, { auth });
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const url = `ws://127.0.0.1:${(server.address() as { port: number }).port}/sync`;
const WS = 'bench';

// One account per 5 devices: a team where everyone has a laptop, phone, tablet...
const sessions: { user: string; sid: string }[] = [];
for (let i = 0; i < Math.ceil(DEVICES / 5); i++) {
  const r = await auth.signup(`user${i}`, `User ${i}`, 'correct horse battery', `10.0.${i >> 8}.${i & 255}`);
  if (!r.ok) throw new Error(r.error);
  sessions.push({ user: r.account.id, sid: r.sid });
}

const latencies: number[] = [];
let received = 0;
let sent = 0;

async function device(n: number): Promise<{ stop: () => void }> {
  const { user, sid } = sessions[Math.floor(n / 5)];
  const name = `dev${n}`;
  const clock = new Clock(name);
  const inFlight = new Map<string, number>();
  let lastSeq = 0;
  const sock = new WebSocket(url, { headers: { cookie: `continuum_sid=${sid}` } });
  await new Promise<void>((resolve, reject) => {
    sock.on('open', () =>
      sock.send(JSON.stringify({ t: 'hello', ws: WS, device: name, user, name, kind: 'laptop', lastSeq: 0 })),
    );
    sock.on('message', (d) => {
      const m = JSON.parse(String(d)) as { t: string; seq?: number; ops?: { id: string; seq: number }[] };
      if (m.t === 'caughtUp') resolve();
      if (m.t === 'denied') reject(new Error(String(d)));
      if (m.t === 'snapshot' || m.t === 'caughtUp') lastSeq = Math.max(lastSeq, m.seq ?? 0);
      for (const o of m.ops ?? []) {
        received++;
        lastSeq = Math.max(lastSeq, o.seq);
        const t0 = inFlight.get(o.id);
        if (t0 !== undefined) {
          latencies.push(performance.now() - t0);
          inFlight.delete(o.id);
        }
      }
    });
    sock.on('error', reject);
  });
  // A realistic mix: caret moves, unsaved-draft typing, and real document edits.
  let i = 0;
  const timer = setInterval(
    () => {
      const kind = i++ % 4;
      const p = kind < 2 ? `sess/${name}/focus` : kind === 2 ? `user/${user}/draft/w${n % 8}/title` : `w/w${n % 8}/title`;
      const hlc = clock.now();
      const value = kind < 2 ? { field: 'title', start: i % 30, end: i % 30 } : `Title ${n}.${i}`;
      inFlight.set(hlc, performance.now());
      sent++;
      sock.send(JSON.stringify({ t: 'ops', ops: [{ id: hlc, hlc, device: name, user, path: p, value, seenSeq: lastSeq }] }));
    },
    1000 / RATE + (n % 7), // de-synchronised so devices don't all fire on the same tick
  );
  return { stop: () => (clearInterval(timer), sock.close()) };
}

console.info(`Connecting ${DEVICES} devices (${sessions.length} accounts)…`);
const t0 = performance.now();
const devices = [];
for (let n = 0; n < DEVICES; n++) devices.push(await device(n));
const connectMs = performance.now() - t0;
const heapBefore = process.memoryUsage().heapUsed;

const start = performance.now();
await new Promise((r) => setTimeout(r, SECONDS * 1000));
for (const d of devices) d.stop();
await new Promise((r) => setTimeout(r, 500));
const elapsed = (performance.now() - start) / 1000;

const w = getWorkspace(WS);
w.flushSync();
const logBytes = fs.statSync(w.file).size;
const opsInLog = w.ops.length;
const compacted = w.compact();
const logAfter = fs.statSync(w.file).size;

latencies.sort((a, b) => a - b);
const pct = (q: number) => latencies[Math.min(latencies.length - 1, Math.floor(q * latencies.length))]?.toFixed(1);
const result = {
  devices: DEVICES,
  accounts: sessions.length,
  seconds: Number(elapsed.toFixed(1)),
  changesSent: sent,
  changesPerSecond: Math.round(sent / elapsed),
  messagesDeliveredPerSecond: Math.round(received / elapsed),
  echoLatencyMs: { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) },
  connectAllMs: Math.round(connectMs),
  heapMB: Math.round(process.memoryUsage().heapUsed / 1e6),
  heapGrowthMB: Math.round((process.memoryUsage().heapUsed - heapBefore) / 1e6),
  log: {
    opsSequenced: w.seq,
    opsBeforeFinalCompaction: opsInLog,
    opsAfterCompaction: compacted.after,
    kbBefore: Math.round(logBytes / 1024),
    kbAfter: Math.round(logAfter / 1024),
  },
  machine: `${os.cpus()[0]?.model ?? 'cpu'} · ${os.cpus().length} cores · Node ${process.version}`,
};
console.info(JSON.stringify(result, null, 2));
server.close();
fs.rmSync(dir, { recursive: true, force: true });
process.exit(0);
