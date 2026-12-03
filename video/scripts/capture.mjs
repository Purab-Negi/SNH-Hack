/**
 * Captures real, high-resolution footage of Continuum for the walkthrough video.
 * Needs the dev server running (`npm run dev` in the repo root) so live data and the
 * debugging handle (window.continuum) are available.
 *
 *   node scripts/capture.mjs [baseUrl]
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { Clock } from '../../shared/hlc.ts';

const BASE = process.argv[2] ?? 'http://localhost:5173';
const OUT = path.resolve('public/shots');
fs.mkdirSync(OUT, { recursive: true });
const WS = 'showcase' + Date.now().toString(36).slice(-4);
const USER = 'ava' + Date.now().toString(36).slice(-3);
const PW = 'correct horse battery';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  protocolTimeout: 240000,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-first-run', '--hide-scrollbars'],
});
const ctx = await browser.createBrowserContext();

async function open(query, w, h, scale = 2) {
  const p = await ctx.newPage();
  await p.setViewport({ width: w, height: h, deviceScaleFactor: scale });
  await p.goto(`${BASE}/?${query}`, { waitUntil: 'domcontentloaded' });
  return p;
}
const shot = async (p, name, clip) => {
  await p.evaluate(() => document.querySelectorAll('.toasts [aria-label="Dismiss"]').forEach((b) => b.dataset.keep || 0));
  await p.screenshot({ path: path.join(OUT, `${name}.png`), ...(clip ? { clip } : {}) });
  log('saved', name);
};
const clearToasts = (p) =>
  p.evaluate(() => document.querySelectorAll('.toasts [aria-label="Dismiss"]').forEach((b) => b.click()));
const run = (p, fn, ...a) => p.evaluate(fn, ...a);
const click = (p, sel, re) =>
  p.evaluate(
    (sel, re) => [...document.querySelectorAll(sel)].find((b) => new RegExp(re, 'i').test(b.textContent))?.click(),
    sel,
    re,
  );
const synced = (p) =>
  p.waitForFunction(() => document.querySelector('.status')?.textContent?.includes('synced'), { timeout: 120000 });

// ---- sign in screen, then create the account
const laptop = await open(`ws=${WS}`, 1600, 1000);
await laptop.waitForSelector('.signin-card', { timeout: 60000 });
await sleep(800);
await shot(laptop, 'signin');
await click(laptop, '.seg button', 'create');
await laptop.type('input[name=username]', USER);
await laptop.type('input[name=name]', 'Ava');
await laptop.type('input[name=password]', PW);
await Promise.all([
  laptop.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 120000 }),
  laptop.click('button[type=submit]'),
]);
await synced(laptop);
await laptop.waitForSelector('.tour', { timeout: 30000 });
await sleep(9000); // real data arrives from the pollers
await shot(laptop, 'tour');
await click(laptop, '.tour button', 'start');
await sleep(600);
await laptop.click('.tour [aria-label="Close the tour"]');
await clearToasts(laptop);

// ---- connect wizard with a live preview
await run(laptop, () => {
  const e = window.continuum;
  e.setSess('stage', 'connect');
  e.set(e.up('wizard/kind'), 'weather');
  e.set(e.up('wizard/params'), { city: 'Delhi', days: '30' });
  e.set(e.up('wizard/step'), 1);
});
await sleep(9000);
await run(laptop, () => window.scrollTo(0, 0));
await shot(laptop, 'connect');
await run(laptop, () => {
  const e = window.continuum;
  for (const k of ['step', 'kind', 'params', 'csv', 'label', 'interval', 'addWidget', 'widgetKind'])
    e.set(e.up('wizard/' + k), null);
});

// ---- the dashboard
await run(laptop, () => {
  const e = window.continuum;
  e.setSess('stage', 'build');
  e.setSess('panel', null);
  e.setSess('selected', null);
});
await sleep(6000);
await run(laptop, () => window.scrollTo(0, 0));
await clearToasts(laptop);
await shot(laptop, 'dashboard');

// ---- mid-edit: an unsaved title with the caret inside it
await run(laptop, () => window.continuum.setSess('selected', 'btc'));
await sleep(3000);
const titleInput = '.editor input[data-sync$="/title"], .editor input';
await laptop.click(titleInput, { clickCount: 3 });
await laptop.type(titleInput, 'Bitcoin · 90-day trend for Q4', { delay: 25 });
for (let i = 0; i < 6; i++) await laptop.keyboard.press('ArrowLeft');
await sleep(2500);
await clearToasts(laptop);
await shot(laptop, 'editor');

// ---- lose the network (through the real Demo menu)
await laptop.click('.menu:not(.narrow-only) > .btn');
await sleep(500);
await click(laptop, '.menu-pop [role=menuitem]', 'go offline');
await sleep(800);
await run(laptop, () => {
  const e = window.continuum;
  e.set('doc/title', 'Market & Product Pulse — India');
  e.set('w/eth/span', 2);
  e.set('w/wiki/exists', false);
});
await sleep(2500);
await clearToasts(laptop);
await shot(laptop, 'offline');

// ---- the tablet picks up exactly there
const tablet = await open(`ws=${WS}&device=tablet-1&name=Tablet&kind=tablet`, 900, 1150);
await synced(tablet);
await tablet.waitForFunction(() => document.querySelectorAll('.toast').length >= 2, { timeout: 60000 }).catch(() => {});
await sleep(4000);
await shot(tablet, 'tablet');

// ---- the phone
await tablet.close(); // headless Chrome struggles with several live 3D scenes at once
const phone = await open(`ws=${WS}&device=phone-1&name=Phone&kind=phone`, 390, 844, 3);
await synced(phone);
await sleep(6000);
await clearToasts(phone);
await run(phone, () => {
  window.continuum.setSess('stage', 'build');
  window.continuum.setSess('selected', null);
});
await sleep(1500);
await shot(phone, 'phone');

// ---- concurrent edits while the laptop is offline, then reconnect
await phone.close();

/**
 * Another signed-in device, as a plain WebSocket client speaking the real sync protocol with
 * the same session cookie (headless Chrome can't keep two software-rendered 3D pages alive).
 */
async function device(id, name, kind) {
  const cookie = (await laptop.cookies(BASE)).map((c) => `${c.name}=${c.value}`).join('; ');
  const sock = new WebSocket(BASE.replace('http', 'ws') + '/sync', { headers: { cookie, origin: BASE } });
  const clock = new Clock(id);
  let seq = 0;
  await new Promise((resolve, reject) => {
    sock.on('open', () => sock.send(JSON.stringify({ t: 'hello', ws: WS, device: id, user: USER, name, kind, lastSeq: 0 })));
    sock.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (m.t === 'snapshot' || m.t === 'caughtUp') seq = Math.max(seq, m.seq);
      for (const o of m.ops ?? []) seq = Math.max(seq, o.seq);
      if (m.t === 'caughtUp') resolve();
      if (m.t === 'denied') reject(new Error(m.message));
    });
    sock.on('error', reject);
  });
  return {
    set(p, value) {
      const hlc = clock.now();
      sock.send(JSON.stringify({ t: 'ops', ops: [{ id: hlc, hlc, device: id, user: USER, path: p, value, seenSeq: seq }] }));
    },
    close: () => sock.close(),
  };
}
const tab = await device('tablet-1', 'Tablet', 'tablet');
tab.set('doc/title', 'Weekly Market & Product Pulse');
tab.set('w/eth/span', 4);
tab.set('w/wiki/title', 'Wikipedia: AI attention');
log('tablet edits sent');
await sleep(2000);
await laptop.click('.menu:not(.narrow-only) > .btn');
await sleep(400);
log('laptop going online');
await click(laptop, '.menu-pop [role=menuitem]', 'go online');
await synced(laptop);
await sleep(3500);
await shot(laptop, 'reconnect');
await clearToasts(laptop);
await run(laptop, () => {
  window.continuum.setSess('selected', null);
  window.continuum.setSess('panel', 'conflicts');
});
await sleep(7000);
await clearToasts(laptop);
await sleep(800);
await shot(laptop, 'conflicts');

// ---- inspector: op log and time travel
await run(laptop, () => {
  const e = window.continuum;
  e.setSess('inspTab', 'ops', { activity: false });
  e.setSess('panel', 'inspector');
});
await sleep(6000);
await shot(laptop, 'oplog');
await run(laptop, () => window.continuum.setSess('inspTab', 'history', { activity: false }));
await sleep(7000);
await shot(laptop, 'timetravel');
await run(laptop, () => window.continuum.setSess('panel', 'access'));
await sleep(5000);
await shot(laptop, 'access');
await run(laptop, () => window.continuum.setSess('panel', null));
await sleep(1500);

// ---- the live sync map, with real ops flying between devices
await laptop.click('[aria-label="Sync map"]');
await sleep(9000);
const ph = await device('phone-1', 'Phone', 'phone');
for (let i = 0; i < 12; i++) {
  (i % 2 ? ph : tab).set('w/btc/title', 'Bitcoin' + ' ·'.repeat(i % 3));
  await sleep(200);
}
await sleep(500);
await shot(laptop, 'syncmap');

tab.close();
ph.close();
fs.writeFileSync(path.join(OUT, 'capture.json'), JSON.stringify({ at: new Date().toISOString(), ws: WS, user: USER }, null, 2));
await browser.close();
log('done');
