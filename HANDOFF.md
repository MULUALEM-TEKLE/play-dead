# Handoff

Updated: 2026-12-16, pre-camera tuning & polish round complete, pd-bear worker

## Goal
Play Dead: a game you win by doing nothing. The camera reads breath, pulse, and face through the Presage SmartSpectra Node.js SDK (`@smartspectra/node-sdk` 3.5.0). Entry for the DEV Presage challenge, due 28 Dec 10:59 EAT. Design: `/Users/xar/.orca/bots/coinop/memory/brief-play-dead.md`.

## What works
- **Signal layer (`src/signal/`, `src/main/sdk-bridge.cjs`):** One `SignalFrame` interface with two sources: real `@smartspectra/node-sdk` (pinned `3.5.0`, main process only) and keyboard simulated mode. Game logic never branches on source. Screen always shows `SIMULATED` in simulated mode. Every metric carries quality; weak readings pause judging.
- **Plain-English camera/SDK errors (`src/main/sdk-bridge.cjs`, `src/renderer/`):** Translates camera permission denied, camera unavailable, no internet, key refused, and quota exhausted into plain instructions on screen, with a one-click **Switch to Simulated Mode** button.
- **Keychain & privacy (`src/main/keychain.cjs`, `src/main/main.cjs`):** Reads `presage-api-key` once at startup in the Electron main process (`hasApiKey: true`, `telemetryEnabled: false`, camera off by default). Never prints, stores, commits, or passes the key to the renderer.
- **Tune mode & calibration (`pnpm run tune`, `src/main/tune-logger.cjs`, `scripts/read-tune.mjs`):**
  - `pnpm run tune` shows a clear consent notice and writes numbers only to one JSON Lines file per run in `_/tune/` (outside git). Never saves pictures, video frames, face points, or the API key. Normal `pnpm start` writes nothing.
  - Guided 40-second warm-up before the bear (`breathe 10 s`, `hold 5 s`, `breathe 10 s`, `hold 5 s`, `smile 5 s`, `talk 5 s`) calibrates the breath threshold from the player's own breathing and holds.
  - Normal Start Check also sets the breath threshold from the player's own calm breathing rather than a fixed number.
  - `node scripts/read-tune.mjs <file>` prints breathe-vs-hold separation, reading delay, weak-signal time, warm-up face checks, every judgement, and flagged wrong judgements.
- **The Bear round & puppet visuals (`src/game/bear-round.mjs`, `src/scene/`):**
  - Duration wording uses seconds under 60 s (`Dead for 39 seconds.`) and minutes only from 60 s (`1 min 42 s`).
  - Fixed all three visual faults from review: removed pale eye socket pieces poking above eyelids in close-up, kept cold-air breath cloud low in front of the player so it never covers the bear's face, and shaped curved scarf tails draped cleanly outside the chest and belly.
  - Runs at 120 fps on this Mac (p99 frame time 9.3 ms).
- **Automated checks:** `pnpm test` passes all 16 unit tests. Muted live Electron runs verified normal mode (writes nothing to `_/tune/`), full simulated bear round, full tune-mode 40 s warm-up + bear round JSONL log, and `node scripts/read-tune.mjs` output.

## What is not tested
- **Live camera end-to-end with a real person:** Not tested by agent (camera never opened, per project rules). Ready for the owner's first camera test with `pnpm run tune` (or `pnpm start`).
- **Speaker audio mix:** Procedural Web Audio ran muted (`--mute-audio`) during all automated checks.

## In flight
- `main`: ready for the owner's first camera tune run (`pnpm run tune`) and playtest.

## Blocked / waiting
- Owner live camera test and tune log review (`node scripts/read-tune.mjs _/tune/<file>.jsonl`).

## Decisions (last 2 weeks)
- 16 Dec: Electron and Three.js on macOS. Private repository until the owner says yes to public.
- 16 Dec: Run `@smartspectra/node-sdk` (pinned `3.5.0`) in the Electron main process so `presage-api-key` never enters the renderer and raw video never crosses IPC.
- 16 Dec: Breath threshold adapts to the player's own calm breath in Start Check, and further refines from calm + hold samples in `pnpm run tune`.

## Next
- Owner runs `pnpm run tune` with the camera and checks `node scripts/read-tune.mjs _/tune/<file>.jsonl`.
- Adjust breath/pulse judging thresholds if the live tune log reveals separation lag or false judgements.
- Build visitors 2 to 6 and 2-player pass-the-laptop mode.

## Do not touch
- Never print, log, store, commit, or pass `presage-api-key` to the renderer.
- Keep `enableTelemetry: false`, camera off by default, and normal `pnpm start` writing nothing to disk.
