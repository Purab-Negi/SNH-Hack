# Continuum: websites that resume themselves

**Live demo:** https://continuum-ew2n.onrender.com — create an account to try it (free hosting: the first visit after a quiet spell takes about a minute to wake up, and accounts reset when it does).

**SNH'26 · Web Development track · Problem SNH-WD-01 (StateSync Web)**

Most apps "save data". Continuum reconstructs the whole **operational state** of a person's work: the document, the unsaved edits, the half-finished wizard, the open dialog, the selected widget, the stage of the workflow, even the caret position inside a text field. It brings all of that back on any device, after a crash, a lost connection or a gap of several days.

The demo app is a dashboard builder (connect data → build → publish). The sync engine underneath is generic.

---

## What makes it different

| Typical "state sync"                       | Continuum                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Saves the document on a timer or on "Save" | Every keystroke is an **operation** in an append-only event log. There is no save button to forget.                                                                                                                                                                                                                                                                                                                                                             |
| Restores data                              | Restores **work in progress**: unsaved drafts, half-filled forms, wizard step, open modal, selection, scroll anchor, caret.                                                                                                                                                                                                                                                                                                                                     |
| Pixel scroll restoration                   | **Semantic restoration**: "widget X was at the top, caret at char 19 of the title". This rebuilds correctly on a phone, tablet or laptop with different layouts.                                                                                                                                                                                                                                                                                                |
| Last write silently wins                   | **Three-tier conflict handling**: (1) different parts of the same text are merged automatically, (2) true clashes are resolved deterministically by hybrid logical clock, and the losing value is kept for review, (3) edit-vs-delete is detected and offered as "restore with edits". Your own unsaved drafts edited on two devices resolve by HLC too, so a stale offline device can't overwrite newer work; the older draft is kept under _Rescued changes_. |
| Offline = read-only                        | Offline-first: an IndexedDB outbox, compaction while offline, idempotent replay on reconnect.                                                                                                                                                                                                                                                                                                                                                                   |
| Permissions checked when you click         | Permissions are **part of the state**. Offline edits are re-checked when they arrive. Refused edits are **rescued into your drafts**, not lost.                                                                                                                                                                                                                                                                                                                 |
| History = backups                          | **Time travel**: scrub through every change ever made and restore any version (as new changes, so it's non-destructive).                                                                                                                                                                                                                                                                                                                                        |

---

## Real data

The default dashboard (**Market & Product Pulse**) runs on live public data and needs no API keys:

| Source           | Provider                                 | Example                                                                  |
| ---------------- | ---------------------------------------- | ------------------------------------------------------------------------ |
| Crypto price     | CoinGecko                                | Bitcoin, Ethereum (USD, daily)                                           |
| Exchange rate    | Frankfurter · ECB reference rates        | USD → INR                                                                |
| npm downloads    | npm registry                             | `react` downloads per day                                                |
| Weather          | Open-Meteo (geocoded from any city name) | Mumbai daily max temperature                                             |
| Wikipedia views  | Wikimedia REST API                       | "Artificial intelligence" page views                                     |
| **Any JSON API** | your endpoint                            | path to the list + date/value fields                                     |
| **CSV file**     | your own data                            | parsed in the browser; date + value column; sum / average / last per day |

How it fits the StateSync design:

- **The server owns freshness.** It polls each source on its interval (15m / 1h / 6h / 1d) and writes the normalised series into the event log as a system op (`data/<id>`). It only writes when the numbers actually changed, so the log doesn't bloat.
- **Every device sees identical numbers**, and an **offline device keeps showing the last data it synced**. A failed refresh keeps the previous points and marks the card "refresh failed, showing last data".
- **Time travel replays the data too**, so a past version of the dashboard shows the numbers it showed then.
- **The connect wizard is resumable like everything else.** Even an uploaded CSV lives in your synced drafts, so you can upload on the laptop and finish mapping columns on the tablet.
- **Every card shows where its numbers come from and how fresh they are.** Sample data is always labelled "Sample data".
- **Security:** clients can't forge `data/*` (only the server writes it). "Any JSON API" is fetched server-side behind an SSRF guard: public http(s) hosts only, private/loopback/link-local/metadata IPs blocked, no redirects, 2 MB and 10 s limits.

---

## Beyond the brief

Features the problem statement doesn't list, but that a real "resume anywhere" product needs:

| Feature                              | Why it matters for StateSync                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **While you were away** digest       | The brief mentions returning _after several days_. Restoring your state isn't enough; you also need to know what others changed meanwhile. On reconnect, Continuum summarises every change made by other devices since this one last synced (who, what, which fields), with "Show" jump links and a shortcut to any conflicts waiting on you.       |
| **Live presence & soft locks**       | Prevents conflicts instead of just resolving them. Cards show who has a widget open, and fields show "Sam is typing here (Laptop)", driven by the synced UI-session layer.                                                                                                                                                                          |
| **Cross-device undo / redo**         | The undo stack is operational state too. It lives in your synced USER layer: undo on the tablet what you did on the laptop, or after a crash. Typing collapses into one step, and multi-field actions (Apply, Add widget, Restore version) are a single step. Undo detects drift and asks before overwriting someone else's newer change. ⌘Z / ⇧⌘Z. |
| **Multi-tab sync**                   | The brief mentions switching tabs. Tabs of one device share edits instantly over `BroadcastChannel`, even with no network. An offline tab's edits escape through a sibling tab that is online, and the server dedupes them. Each tab also gets its own clock id, so two tabs can never mint the same op id.                                         |
| **Remote sign-out of a lost device** | Permissions plus cross-device. Sign a device out from any other device: its sign-in is revoked, it is refused by the server, its queued ops are discarded, and on its next connection it erases everything it stored for the workspace.                                                                                                             |
| **Snapshot boot**                    | Scalability. A brand-new device receives one compact snapshot of current state instead of replaying the entire log (e.g. 105 registers instead of 282 ops). Devices that were here before still replay only what they missed, which is what powers the digest.                                                                                      |
| **Shareable view links**             | Navigation state as a URL. _Share view_ copies a link that opens anyone in the workspace on the same stage, widget and scroll position.                                                                                                                                                                                                             |

---

## The interface

- **Live 3D Sync Constellation (Three.js).** A glowing core (the event log) with every device orbiting it: lime for this device, warm white for other online devices, ember for offline ones. Every **real** operation flies as a comet: device → core → the other devices. Merges send a green shockwave, conflicts an amber one. It sits in the background of the app. Press **Sync map** to bring it centre stage with live device labels and stats.
- **Handoff "teleport" (GSAP).** When a device picks up where another left off, a light beam sweeps the screen, the "Resumed from …" headline assembles letter by letter, comets stream between the two devices in 3D, and the restored field glows.
- **Motion everywhere it means something (GSAP + Flip).** Widgets glide to their new positions when anyone adds, deletes, resizes or reorders them, including changes made on another device. Numbers roll to their values, line charts draw themselves, bars grow, cards tilt in 3D with a cursor spotlight, a gradient pill slides between workflow steps, and drawers, modals and toasts have physical entrances and exits. Publishing fires a burst of particles.
- **Graphite + Signal Lime design.** Warm graphite base, off-white text (close to Pantone 2026 "Cloud Dancer"), one solid lime accent with ember, mint and coral as supporting colours. It is the neutral-plus-one-bold-accent look used by Wise, Robinhood, Vercel and Linear. Frosted panels, dot-grid texture, Space Grotesk display type. Palette lives in CSS tokens at the top of `src/styles.css`. Honours `prefers-reduced-motion`.

---

## Architecture

```
 ┌──────────── Device (browser) ─────────────┐          ┌──────── Server (Node) ────────┐
 │ React UI = pure function of synced state  │          │  Sequencer                    │
 │        ▲                    │ set(path,v) │  ops     │   • ACL check                 │
 │        │                    ▼             │ ───────▶ │   • concurrency detection     │
 │  view = confirmed ⊕ outbox (optimistic)   │  (WS)    │     (seenSeq vs register seq) │
 │        ▲                    │             │          │   • 3-way merge / HLC LWW     │
 │  confirmed ◀── replay ── server ops       │ ◀─────── │   • conflict records          │
 │                             │             │ broadcast│  Append-only JSONL event log  │
 │  IndexedDB: snapshot + outbox + HLC       │          │  (state = replay of the log)  │
 └───────────────────────────────────────────┘          └───────────────────────────────┘
```

### One state map, four layers

Everything lives in one flat map of `path → register`. Each register stores a value, a hybrid logical clock (HLC) timestamp, the device that wrote it, and its sequence number.

| Layer            | Paths               | Scope                               | Example                                                                                  |
| ---------------- | ------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------- |
| **Document**     | `doc/…`, `w/<id>/…` | Shared, conflict-checked            | widget title, data source                                                                |
| **Unsaved work** | `user/<u>/…`        | Follows the _person_ across devices | widget drafts, wizard answers, add-widget form, what-if calculator inputs, rescued edits |
| **UI session**   | `sess/<device>/…`   | One device; adopted on handoff      | stage, selected widget, open modal/panel, caret, scroll anchor, last-active time         |
| **System**       | `acl/…`, `conf/…`   | Permissions and conflict records    | `acl/sam = viewer`                                                                       |

Temporary calculations (the what-if projection) are **not stored**. Only their inputs are synced, and the result is recomputed, so it can never go stale.

### How a change flows

1. `engine.set(path, value)` creates an op `{id, hlc, path, value, seenSeq}`. `seenSeq` is the last server sequence this device had seen: its causal horizon.
2. The op is added to the outbox in **IndexedDB** before anything else, then applied optimistically to the view.
3. When online, the outbox is sent over WebSocket. While offline it **compacts**: only the latest value per path is kept.
4. The server checks permissions, then tests for concurrency. An op is concurrent if the current register was written by another device **after** the author's `seenSeq`.
   - not concurrent → applied
   - concurrent text with non-overlapping edits → **3-way merge** against the value the author started from
   - otherwise → the **higher HLC wins**, and a conflict record keeps both values
   - writes to a widget someone else deleted (and vice versa) → structural conflict
5. The server appends the op to the JSONL log and broadcasts it. Every device replays the same ordered log, so all replicas **converge**.
6. On reconnect a device sends `lastSeq`, receives what it missed, and resends its outbox. The server dedupes by op id, so a retry can't apply a change twice.

### Cross-device handoff

Each device bumps `sess/<device>/at` on real activity (scroll and caret capture don't count). When a device opens, or regains focus, it looks for a more recent session belonging to the same person:

- **Fresh open** → it adopts that session automatically (stage, selection, open dialog, caret, scroll anchor) and shows a toast with **"Stay here instead"** (one-click undo).
- **Already open** → it shows a banner: _"Continue from Laptop A? Build dashboard · editing 'Revenue' · 2m ago · that device is offline now"_.

---

## Run it

Requires Node ≥ 22.18 (runs TypeScript natively; developed on Node 26).

```bash
npm install
```

```bash
npm run dev          # app + sync server on http://localhost:5173
```

```bash
npm run build && npm start   # production on http://localhost:8787
```

The first screen asks you to **create an account** (username + password). The first person to open a workspace owns it; anyone else signed in with the link can edit by default, and the owner can change that under **Access & devices**.

Any URL takes `?ws=&device=&name=&kind=laptop|tablet|phone`, so one machine can act as several devices of the signed-in person. Each one gets its own isolated IndexedDB. The **Demo** menu in the top bar has one-click "Open as tablet / phone", plus Go offline and Crash this tab. First-time visitors get a 60-second guided tour of the brief's own scenario (also under **Demo**). To act as a second person, use a private window (or another browser) and create a second account.

### Deploy

The repo includes a `Dockerfile` and a Render Blueprint (`render.yaml`): one container serves the app, the sync WebSocket and the API. Accounts and workspace logs live in `/data`, so mount a persistent disk or volume there.

```bash
docker build -t continuum . && docker run -p 8787:8787 -v continuum-data:/data -e CONTINUUM_TRUST_PROXY=1 continuum
```

This is how the [live demo](https://continuum-ew2n.onrender.com) runs. On Render: **New → Blueprint**, pick this repository, apply. It creates a free web service with a health check on `/api/health`. The free plan has no persistent disk and sleeps after 15 idle minutes, so accounts and workspaces start fresh after a restart or wake-up; `render.yaml` shows the two lines to add for a paid plan with a disk at `/data`.

### Scripts

| Script                            | What it does                                                                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                     | Vite dev server with the sync server attached (one process)                                                                                                                     |
| `npm test`                        | 43 tests: accounts and sessions, log compaction, merge, conflicts, permissions, private drafts, replay, snapshot, SSRF, input validation, clock safety, CSV parsing, formatting |
| `npm run typecheck`               | `tsc` in strict mode                                                                                                                                                            |
| `npm run lint`                    | ESLint (TypeScript, React hooks, Fast Refresh rules)                                                                                                                            |
| `npm run format` / `format:check` | Prettier                                                                                                                                                                        |
| `npm run bench`                   | load test: N signed-in devices editing one workspace (see [Performance](#performance))                                                                                          |
| `npm run check`                   | typecheck + lint + test, the same gate CI runs on every push                                                                                                                    |
| `npm run build` / `npm start`     | Production build, then the production server                                                                                                                                    |

### Configuration (production server)

| Variable                    | Default   | Purpose                                                                                                          |
| --------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------- |
| `PORT`                      | `8787`    | Port to listen on                                                                                                |
| `CONTINUUM_DATA`            | `./data`  | Where workspace event logs are stored                                                                            |
| `CONTINUUM_ALLOW_RESET`     | off       | Set to `1` to enable `POST /api/reset`                                                                           |
| `CONTINUUM_ALLOWED_ORIGINS` | same host | Extra origins allowed to open the sync WebSocket                                                                 |
| `CONTINUUM_NO_FETCH`        | off       | Set to `1` to stop polling real data sources                                                                     |
| `CONTINUUM_SECURE_COOKIES`  | auto      | Set to `1` to always mark the session cookie `Secure` (it already is behind HTTPS or `X-Forwarded-Proto: https`) |
| `CONTINUUM_TRUST_PROXY`     | off       | Set to `1` behind a hosting proxy so rate limits see each visitor's address (`X-Forwarded-For`)                  |

### Project structure

```
shared/      protocol types, hybrid logical clock, 3-way merge (used by client and server)
server/      sync sequencer + event log (sync.ts), accounts + sessions (auth.ts),
             data connectors (sources.ts), input validation (validate.ts), production server (main.ts)
src/sync/    client engine: optimistic view, IndexedDB outbox, multi-tab, undo history, signed-in account
src/model/   pure domain logic: widgets, series, formatting, CSV import
src/features/ presence and shareable view links
src/components/ React UI (components only)
src/three/   Three.js sync constellation
tests/       node:test suites
```

### Performance

`npm run bench -- <devices> <changes per second each> <seconds>` connects signed-in devices to one workspace and measures the time from sending a change until it comes back sequenced, plus throughput and memory. Server and every client run in one Node process on a 2017 laptop (i7-7820HQ), so these are a floor for the server alone:

| Devices in one workspace | Changes/s | Deliveries/s | Echo latency p50 / p95 / p99 | Heap  |
| ------------------------ | --------- | ------------ | ---------------------------- | ----- |
| 100                      | 386       | 30k          | 3.5 / 27 / 108 ms            | 23 MB |
| 200                      | 929       | 146k         | 10 / 38 / 98 ms              | 35 MB |

What makes that possible:

- **Group commit:** every op sequenced in one turn of the event loop is written to disk in one write.
- **Coalesced broadcasts:** one frame per client per turn, serialised once per audience (once for everyone, or once per person when private drafts are involved).
- **Log compaction:** document history (`doc/`, `w/`) is kept in full for time travel and merges; everything else (UI sessions, drafts, data refreshes, conflict records) keeps only its latest value. In the 200-device run, 15.4k sequenced ops compacted to 4.1k. A device that missed compacted ops still converges (tested).
- **Idle unloading:** a workspace nobody has used for 10 minutes is flushed and dropped from memory, and its pollers stop.
- **Shared upstream fetches:** every workspace polling the same data source shares one request.
- **Snapshot boot:** a new device downloads current state, not history.

Scaling past one process: partition workspaces across processes (each workspace's sequencer is independent) and move the JSONL log to Postgres or Redis Streams.

### Security

- **Input validation:** every WebSocket frame is parsed and validated at runtime (shape, id formats, path namespace, size). Malformed frames are dropped, and a handler error can't crash the server.
- **Limits:** 2 MB frames, 1 MB per change, 500 changes per message, and a per-connection rate limit.
- **Cross-site WebSocket hijacking:** browser connections are only accepted from the same host (or `CONTINUUM_ALLOWED_ORIGINS`).
- **Authentication:** username + password accounts. Passwords are hashed with scrypt and a per-account salt. Sessions are random 256-bit tokens in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` over HTTPS); the server stores only their SHA-256, so a leaked sessions file contains no usable tokens. Sign-in is throttled per username and per address, and unknown usernames take as long as wrong passwords. Sessions last 30 days and are revoked server-side on sign-out.
- **Identity comes from the session**, never from the client: the sync socket refuses to open without a valid session, and a device can't claim to be another account. A device id, once used by one account, can't be taken over by another.
- **Authorization:** role checks (owner, editor, viewer) on every op, including replayed offline queues. Owners set what "anyone signed in with the link" gets (edit, view, or no access) and per-person roles; devices can only write their own session, and people only their own drafts.
- **Private drafts:** a person's unsaved work (`user/<name>/…`) is only ever sent to that person, in snapshots, catch-up and live updates.
- **Remote sign-out** ends the sign-in that device was using, not just its access to one workspace.
- **CSRF:** besides `SameSite=Lax`, every state-changing API request must come from the app's own origin.
- **SSRF:** "Any JSON API" blocks private, loopback, link-local and metadata addresses and refuses redirects.
- **HTTP headers:** Content-Security-Policy, `nosniff`, Referrer-Policy, Permissions-Policy and COOP on the production server.
- **Clock safety:** a timestamp more than 2 minutes in the future is re-stamped with server time, so a broken or malicious clock can't win every conflict or drag other devices' clocks forward.
- **Conflict records are server-owned:** clients can only mark an existing conflict resolved; its contents always come from the server's copy.
- **Destructive endpoint:** `/api/reset` is disabled in production unless explicitly enabled.
- **Offline sign-in:** a device that has signed in before boots offline from its cached account and keeps queueing changes; the server checks the real session the moment it reconnects. If the session has ended, the app asks you to sign in again and then syncs what was queued.
- **Not done yet:** email verification, password reset and OAuth sign-in (e.g. Google/GitHub). Accounts live in a JSON file, fine for one server; a database would replace it at scale.

---

## 3-minute demo script

1. **Open** `http://localhost:5173/?device=laptop-a&name=Laptop%20A` and create an account. Go to _Build dashboard_, click **Revenue**, and change the title in the editor. Don't apply. Leave the caret mid-word.
2. **Lose the network**: **Demo → Go offline** (or **Crash this tab**).
3. **Open Tablet B** (**Demo → Open as tablet**). It opens on the same stage, with the same widget selected, the same unsaved draft, and the caret flashing at the same character. The layout is different (bottom-sheet editor) because restoration is semantic.
4. **Concurrent edits**: on the tablet, change the dashboard title by adding a word at the _start_ and set _Orders_ width to 2/4. On the offline laptop, add a word at the _end_ of the title, set _Orders_ to Full, and delete _Failed payments_. Then edit _Failed payments_ on the tablet.
5. **Go online** on the laptop. You'll see:
   - the title is **auto-merged** (both words kept),
   - an _Orders width_ conflict: the later edit is in effect, the other is kept with "Use Laptop A's",
   - **edit vs delete** on _Failed payments_, with "Restore with edits".
6. **Permissions**: in a private window, create a second account (say _sam_) and open the same workspace. Take Sam offline and edit something. In your own window, set Sam to _Viewer_ under **Access & devices**. Bring Sam online: the edit is refused and **rescued** into Sam's drafts.
7. **Crash**: start the _Add widget_ dialog, type half a title, and hit **Demo → Crash this tab**. The dialog comes back with the text and caret.
8. **Time travel**: Inspector → _Time travel_. Scrub through every change and restore any version.
9. **Sync map**: click _Sync map_, then type on the tablet. Watch each edit fly from the tablet through the core to the laptop.
10. **Away digest**: close the laptop tab, make a few edits on the tablet, and reopen the laptop. _While you were away_ lists them.
11. **Undo across devices**: change something on the laptop, then press Undo on the tablet.
12. **Lost device**: Inspector → Devices → _Sign out_ on the phone. The phone's screen locks and its local data is wiped.

---

## Mapping to the brief

| Required                            | Where                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------ |
| State capture                       | `src/sync/engine.ts` (op-per-change), `src/handoff.ts` (focus, caret, scroll anchor)             |
| State synchronization               | WebSocket + server sequencer: `server/sync.ts`                                                   |
| Conflict resolution                 | `Workspace.submit()` in `server/sync.ts`, `merge3()` in `shared/protocol.ts`, Conflict Center UI |
| Cross-device recovery               | `handoffCandidate()` / `adopt()` / `restoreView()` in `src/handoff.ts`                           |
| Offline/online transition           | IndexedDB outbox, compaction, idempotent replay, `lastSeq` catch-up                              |
| Restoration of unfinished workflows | `user/<u>/wizard`, `addw`, `draft`, `calc`; session `stage`, `modal`, `selected`                 |
| Permissions                         | `acl/*` in state, enforced on replay; rescued drafts                                             |

## Tech stack

React 19, TypeScript, Vite 7, **Three.js** (custom GLSL shaders for the core and particle fields), **GSAP 3** (+ Flip plugin), Node `http` + `ws`, IndexedDB, lucide-react icons. No database is required: the event log is plain JSONL with compaction, so it's easy to swap for Postgres or Redis Streams to scale horizontally (partition by workspace).

AI-assisted development disclosure: built with the help of Claude (Anthropic).
