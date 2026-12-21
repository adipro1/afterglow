# AFTERGLOW — working notes for Claude

Premium real-time lyric visualiser for Windows (Electron + React + TypeScript). The owner has
limited programming experience: explain decisions plainly, and wait for approval before moving
to the next phase (see `docs/roadmap.md` for the updated plan, `docs/phase-0-plan.md` for the research).

## Commands

- `npm run dev` — run the app with hot reload (development build: React debug mode, noticeably slower — never judge smoothness here)
- `npm start` — build and run the optimised production app (use this to judge smoothness)
- `npm run check` — public-safety scan + typecheck + lint + format check + unit tests (run before every commit)
- `npm run test:e2e` — build, launch the real Electron app with Playwright, save screenshots to `test-results/screens/` (app launched with `AFTERGLOW_TEST=1` exposes `window.__afterglowTest` for exact-time freezes)
- E2E spec files are independent (each launches its own app with throwaway data): run up to 3 side by side with `npx playwright test <name> --output <own folder>` after one build. Run `perf.spec.ts` alone, on mains power, or its numbers mean nothing.
- Electron binary downloads lazily: if missing, `node node_modules/electron/install.js`

## Architecture rules

- `src/main` (Node) · `src/preload` (sandboxed bridge) · `src/renderer` (UI) · `src/shared` (types + zod schemas used by all).
- Renderer has no Node access. Everything crossing IPC is declared in `src/shared/ipc.ts` and validated with zod.
- The built page is served from `app://afterglow/` (`src/main/app-protocol.ts`), never `file://`; only files inside `out/renderer` exist there. `file://` has no extra rights in the packaged app.
- The preload is sandboxed: it may only `require('electron')`. Any npm dep it uses must be bundled (see `electron.vite.config.ts`).
- Per-frame work goes through the single `ticker` (`src/renderer/src/engine/ticker.ts`) and mutates DOM/refs directly. Never put song position in React state.
- Song time comes only from `runtime.clock` (`PlaybackClock`): smooth, monotonic while playing, snaps on real seeks. It averages out report jitter and bends time by at most ~6 %; never make it chase individual reports.
- Sample time once per frame: `runtime.position()` / `ambient.now()` default to `ticker.now()` (the frame timestamp). Never use `performance.now()` for animation.
- Visual state must be a pure function of (lyrics, time, variation, seed) so seeking, paused frames and screenshot tests work.

## Visualisation plugins

- Each lives in `src/renderer/src/visualizations/<id>/` with `meta.ts` (registered in `registry.ts`) and a lazily-imported `index.tsx` default-exporting `{ meta, Scene }`.
- Scenes get `SceneProps`; read time with `getTime()` inside `useTicker`. Import everything from the motion engine `@/engine` (`src/renderer/src/engine/`, overview in its `index.ts` and `docs/phase-3-engine.md`) — never stateful per-frame tweens, never raw `el.style` writes.
- Engine building blocks: `enter`/`presence`/`ramp`/`flash`/`pulse`/`wave` (timeline), `flowStack` (items making room for each other), `useMeasure` (sizes without reflow), `Words`/`applyWordStates`/`applyTyping` (text), `Rig`/`breathe`/`shake`/`nudge`/`move` (camera), `revealClip` + `sceneTransitions` (transitions), `makeField`/`motePose` (particles), and the cached writers `setTransform`/`setOpacity`/`setStyle`/`setData`/`setText` + `transform()`.
- New reusable motion goes into the engine (with a unit test in `tests/unit/engine.test.ts`), not into a scene.
- Ambient (non-musical) motion uses `ambient.now()` so tests can freeze it.
- `SceneProps.interpretation` gives sections/energy/focus words; use `sectionLift(plan, t)` for slow camera moves with the song's shape.
- React state that follows time (counts, ids) is one frame behind when the lyrics change: always bound-check it against the new plan (`useConversation`).
- Reduced motion is decided in `engine/reduced.ts`; `enter`/`presence`/camera/ambient already obey it. Don't bypass them.
- Size compositions with container units (`cqw`/`cqh`) — the scene layer is a size container.
- Add screenshot moments to `tests/e2e/<id>.spec.ts` and run `tests/e2e/perf.spec.ts` (must hold ~60 fps on the Iris Xe, on battery). Review motion with frame bursts (`tests/e2e/motion.spec.ts`). Frozen screenshots are pixel-exact between runs (looping CSS animations are held, the test window always fits the screen), so a refactor can be proven regression-free by diffing screenshots before/after.
- GPU budget: animate only `transform` and `opacity` on elements with `will-change`. No per-frame changes to `filter`, `backdrop-filter`, `mask`, `clip-path` on large elements, CSS variables inherited by big subtrees, or `mix-blend-mode`. Static effects are fine; animated ones need a compositor-only equivalent (cross-fade pre-drawn layers, overlays).
- Springs: use `springs.*` / `appleSpring(response, dampingFraction)`; in CSS use `--ease-spring` / `--ease-spring-soft`.

## Lyrics, analysis and the director (Phase 4, `docs/phase-4-lyrics-director.md`)

- Lyric files: `lyrics/formats.ts` (LRC incl. enhanced word tags, SRT/VTT, plain text, `toLrc`). Pure, never throw — problems become `warnings`. Tests in `tests/unit/lyrics-formats.test.ts`.
- Words: `lyrics/words.ts` (`segment`/`tokenize`/`joinWords`/`distributeWords`) handles scripts without spaces; never `split(' ')`. Words may be `joined` to the previous one.
- `lyrics/recovery.ts` + `editor-store.ts` keep unsaved timing safe; `importer.ts` decides which song a file belongs to and never guesses.
- Lyrics providers (priority): timing-editor draft → user library (`lyrics/library.ts`, mirrored in memory, persisted by `src/main/lyrics-library.ts` under app-data, file names = hash of track key) → demo. Lookups are synchronous so a song and its lyrics change together.
- Own audio: `playback/local-file-source.ts` plays blob URLs of files the user picked/dropped (no disk paths reach the renderer).
- Timing editor: pure model in `lyrics/timing.ts` (every edit returns a new draft → undo), store in `lyrics/editor-store.ts`, UI `app/TimingEditor.tsx`. Taps use the key event's `timeStamp`.
- Interpretation: `interpret/structure.ts` (sections from gaps + repetition), `interpret/lexicon.ts` (curated themes, phrase rules, negation), `interpret/interpreter.ts` (`Interpreter` interface, deterministic `localInterpreter`). Types in `src/shared/interpretation.ts`. Any future model pass is opt-in, shows what is sent, and only refines.
- Director: `director/director.ts` is pure (`directSong`); `director/runtime.ts` follows playback outside React; `director/store.ts` holds mode/overrides. Scenes declare `themes`, `energy`, `moods`, `escalation`, `baseline` in `meta.ts` — that's all the director needs to use a new visualisation.
- Tests that pick a scene (`selectScene`) put the director in manual mode, like the user pressing S/V.
- A song's key is `sound:<hash>` of samples across its audio data (`playback/audio-file.ts`), without tags, so renaming or re-tagging keeps its lyrics.
- Never commit user lyrics or audio. Test fixtures are original text and generated tones.

## Design rules

- Each scene layer gets its own song's `--tint-*` from `Stage.tsx`; the `:root` tints are for the panels only.
- Tokens in `src/renderer/src/styles/tokens.css`. Darkness is the material; the only chrome accent is the magenta→violet edge light (`EdgePanel`).
- Content colour comes from artwork (`--tint-*`, `design/palette.ts`, fixed lightness so text stays readable; `generatedPalette` for songs without a cover). Never modify, crop or filter album art itself.
- Fonts: OFL-licensed only (Inter, Barlow Condensed, JetBrains Mono so far). No SF Pro.
- Review every visual change with a real screenshot, not just code.

## Public-safe at all times

The repo must always be safe to make public — treat every commit as if it were published.

- Never commit: secrets/tokens/keys (Spotify client secret, refresh/access tokens, signing certificates), `.env` files, personal details (real name, personal email, `C:\Users\<name>` paths), `refrences/` (third-party clips), user lyrics/audio, copyrighted lyrics, art or fonts we have no licence for. Demo songs in `src/renderer/src/demo/` are original.
- Secrets live only on the user's machine (OS credential store via Electron `safeStorage`, or a git-ignored `.env`); ship a `.env.example` with empty values. Spotify uses PKCE, so there is no client secret at all.
- Logs, error messages, test output, screenshots and CI artifacts must never contain tokens or personal data (they can become public too). E2E tests use demo songs only.
- Guard: `scripts/public-safety.mjs` runs in `npm run check`, in the pre-commit hook (`.githooks/`, installed by `npm install`) and over the whole history in CI. Never bypass it (`--no-verify`); fix the cause. Personal words to block live in git-ignored `.public-safety.local`.
- Commits use the GitHub noreply address (`git config user.email`), never a personal email.
