# Continuum: walkthrough video creative brief

## 1. The story hidden in the codebase

**What it is.** A dashboard builder whose real product is _continuity_. Close the laptop and open the phone: you're on the same step, the same widget is selected, your unsaved text is there, and the caret sits on the same character. That holds even if the laptop lost its connection first.

**The insight the code is built on.** "State" isn't one thing. The engine splits it into four layers with different owners, and that split is what makes resuming possible:

| Layer        | Path                     | Follows            | Example                               |
| ------------ | ------------------------ | ------------------ | ------------------------------------- |
| Document     | `doc/…`, `w/…`           | everyone           | a widget's title                      |
| Unsaved work | `user/<you>/…`           | you, on any device | a draft, a half-filled wizard         |
| Session      | `sess/<device>/…`        | this device        | step, selection, caret, scroll anchor |
| System       | `acl/`, `conf/`, `data/` | the server         | roles, conflicts, live data           |

**Hidden complexity worth showing**

- **Sequencing and clocks.** Every keystroke is an operation stamped with a hybrid logical clock (`shared/hlc.ts`). One server sequencer orders them all (`server/sync.ts` `apply()`).
- **Offline queue.** Offline changes wait in an IndexedDB outbox, compact, and replay exactly once when the device reconnects.
- **Three-tier conflicts.** Different parts of a text are merged automatically. Real clashes go to the newest edit, with the loser kept for review. Edit-vs-delete conflicts are detected too.
- **Unsaved drafts edited on two devices** are resolved by newest edit, not arrival order. The older draft is kept as "rescued" rather than dropped.
- **Restoring by meaning, not pixels.** The scroll anchor and caret are re-applied to a completely different layout (laptop → tablet bottom sheet).
- **Security as state.**
  - Roles are re-checked when offline changes replay, and refused edits are rescued into drafts.
  - Real accounts use scrypt-hashed passwords and HttpOnly sessions.
  - Remote sign-out cancels a lost device's login.
- **Performance:**
  - Changes are written to disk in one batch per event-loop turn.
  - Broadcasts are coalesced into one message per batch.
  - Log compaction keeps full document history.
  - Measured result: **38 ms p95 with 200 devices**.

**Things we can show visually (the "wow" inventory)**

1. The caret moving to another device. The most human moment in the product.
2. The UI exploding into its four state layers.
3. One operation travelling through the pipeline: outbox → WebSocket → sequencer `#seq` → log → every device.
4. Two offline edits merging word by word, live.
5. The real 3D sync map, where every comet is a real operation.
6. Measured numbers as kinetic typography.

## 2. Tools considered, and what was chosen

| Tool                                      | What it does                                    | Fit for this repo                                                                             | Cost                                   | Verdict                                    |
| ----------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------ |
| **Remotion 4**                            | React components rendered frame by frame to MP4 | Same stack as the app (React + TS); deterministic; renders in CI; code-driven motion graphics | Free for individuals / ≤3-person teams | **Primary engine**                         |
| **Puppeteer + real app**                  | Scripted capture of the real UI at 2–3× DPR     | Real states: offline pill, resume toast, conflicts, sync map. No mockups                      | Free                                   | **Footage source** (`scripts/capture.mjs`) |
| Real WebSocket clients                    | Drive "other devices" through the real protocol | Real conflicts and comets without extra browsers                                              | Free                                   | Used inside capture                        |
| CSS 3D transforms                         | Perspective, parallax, exploded layers          | Deterministic, fast, crisp at 1080p                                                           | Free                                   | **3D language**                            |
| SVG + `feTurbulence`                      | Film grain, glow, line drawing                  | Premium texture with no assets                                                                | Free                                   | Used                                       |
| numpy synthesis                           | Procedural score: pad, pulses, risers, ticks    | No licensing risk; synced to cuts by frame                                                    | Free                                   | **Soundtrack**                             |
| Google Fonts via `@remotion/google-fonts` | Space Grotesk, Inter, JetBrains Mono            | The app's own typography                                                                      | Free                                   | Used                                       |
| Screen Studio / CleanShot                 | Auto-zoom screen recordings                     | Great for real-time capture, but not scriptable or deterministic                              | Paid                                   | Optional, for a voice-over cut             |
| After Effects                             | Hand-keyed motion                               | Highest ceiling, but manual and not reproducible                                              | Paid                                   | Not needed                                 |
| Blender / Spline                          | 3D scenes                                       | Overkill: the app already has its own 3D language (the sync map)                              | Free / freemium                        | Skipped                                    |
| Three.js inside Remotion                  | WebGL per frame                                 | Possible (`@remotion/three`), but slow on a software renderer                                 | Free                                   | Real sync-map footage instead              |
| Rive / Lottie                             | Vector animations                               | No existing assets; Remotion covers it                                                        | Free                                   | Skipped                                    |

Why premium launch videos feel premium (Apple, Linear, Vercel, Stripe, Raycast):

- **One idea per shot.** Each shot makes one point.
- **Typography carries meaning.** Words land on the beat.
- **Real product pixels.** Shown huge and close, never a fake mockup.
- **Restrained colour.** One accent colour.
- **Camera motion that is always eased.** Nothing lurches.
- **A recurring visual motif.**
- **Silence and space used as punctuation.**

## 3. Three concepts

**A. "The Thread"** (chosen)

- A single lime thread, the path of one operation, runs through the whole film.
- It starts at a blinking caret, survives the network dropping, crosses to a tablet, and dives into the architecture. Then it splits into a merge and ends on a phone.
- It's the product's own metaphor: one continuous line of work.

**B. "Black box flight recorder"**

- Told as an incident replay: "14:02:11 — Wi-Fi lost."
- Timestamped log lines drive every cut, using the real op log, and the screen reconstructs the scene from them.
- Technical and gripping, but colder.

**C. "Four layers"**

- A slow orbit around an exploded 3D stack of the UI.
- Each layer peels away to show what it stores, then everything collapses back into the running product.
- Elegant, but it shows less of the real app.

## 4. Shot list for concept A (about 115 s, 1920×1080 at 30 fps)

| #   | Time      | Shot                                                                                                                                        | Source                                  |
| --- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| 1   | 0–7 s     | Macro close-up of a title field mid-edit; the caret blinks; "Connection lost" glitches in                                                   | Rebuilt in React with the app's styling |
| 2   | 7–12 s    | Logo draws itself; "Websites that resume themselves"                                                                                        | Motion graphics                         |
| 3   | 12–30 s   | Laptop (offline) and tablet float in 3D. State packets (step, selection, draft, caret) fly across, and the tablet lights up already resumed | `offline.png`, `tablet.png`             |
| 4   | 30–45 s   | The dashboard explodes into four state layers with real paths                                                                               | `dashboard.png`                         |
| 5   | 45–62 s   | One op travels the pipeline. Offline, the outbox fills; online, it replays. Code close-up of `apply()`                                      | Motion graphics + real code             |
| 6   | 62–78 s   | Two offline edits merge word by word; the conflict centre glides in                                                                         | Motion graphics + `conflicts.png`       |
| 7   | 78–92 s   | Real everything: live data, sync map, time travel, access                                                                                   | Real screenshots with parallax          |
| 8   | 92–104 s  | Numbers: 200 devices, 38 ms p95, 146k msgs/s, 43 tests                                                                                      | Kinetic type                            |
| 9   | 104–115 s | The phone; "Close the laptop. Open the phone. Keep going." URL and repo                                                                     | `phone.png`                             |

## Reproduce

```bash
npm run dev                      # in the repo root (live data on)
cd video && npm install
npm run capture                  # real footage → public/shots
npm run score                    # soundtrack → public/score.wav
npm run tts:setup                # once: Kokoro TTS (open-weight, ~340 MB, runs locally)
npm run voice                    # narration (voice af_heart) → public/voice.wav, each line on its cue
npm run mix                      # voice over score, music ducks under speech, -16 LUFS → public/mix.wav
npm run render                   # frames → out/frames, then ffmpeg → out/continuum-walkthrough.mp4
# (on macOS 15+ you can use `npm run render:remotion` to encode inside Remotion)
```
