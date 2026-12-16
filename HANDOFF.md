# Handoff

Updated: 2026-12-16, first playable complete, pd-bear worker

## Goal
Play Dead: a game you win by doing nothing. The camera reads breath, pulse, and face through the Presage SmartSpectra Node.js SDK (`@smartspectra/node-sdk`). Entry for the DEV Presage challenge, due 28 Dec 10:59 EAT. Design: `/Users/xar/.orca/bots/coinop/memory/brief-play-dead.md`.

## What works
- **Signal layer (`src/signal/`, `src/main/sdk-bridge.cjs`):** One `SignalFrame` interface with two sources: real `@smartspectra/node-sdk` (v3.5.0, main process only) and keyboard simulated mode. Game logic never branches on source. Screen always shows a `SIMULATED` badge in simulated mode. Every metric carries quality; weak readings pause judging.
- **Keychain & privacy (`src/main/keychain.cjs`, `src/main/main.cjs`):** Reads `presage-api-key` once at startup in the Electron main process. Verified `hasApiKey: true` with the key currently in Keychain without printing, storing, or passing it to the window. SDK telemetry is disabled (`enableTelemetry: false`). Without the key, the app starts in Simulated mode.
- **Consent screen & start check (`src/renderer/`):** Camera is off by default with one-press stop (`Esc` or Stop Camera). Start check validates light, distance, stillness, and captures the player's own calm pulse and breath baseline with open explanation of the 12-second pulse window.
- **The Bear round (`src/game/bear-round.mjs`, `src/scene/`):** Full playable round from approach to result card with instant retry (`R` or `Enter`). Breath holds are capped at 8 seconds (5.5 s and 7.0 s) with clear pauses to breathe. Chest listen compares pulse only to the player's own calm baseline and handles the 12-second pulse delay openly. Articulated wool-felt and paper-theatre bear puppet runs at 120 fps on this Mac (p99 frame time 9.3 ms). Fail shows the offended bear sitting with crossed arms and a raised eyebrow.
- **Automated checks:** `pnpm test` passes all 11 unit tests (breath fail, calm pass, weak signal pause, <=8 s hold cap, pulse baseline/delay, face cues, SDK mapper, telemetry off, secret redaction). Live muted Electron run played the simulated round end-to-end with zero console errors. Fresh clone installed and booted cleanly with `README.md` steps.

## What is not tested
- **Live camera end-to-end with a real person:** Not tested by agent (camera never opened, per project rules; SmartSpectra repo ships no sample video file for headless `useFile()`). The owner must do the first live camera test and tune live breath-trace thresholds (`breathActivityThreshold` in `src/game/bear-round.mjs` and `SmartSpectraSignalMapper._computeFastBreathState()` in `src/signal/sdk-mapper.mjs`) against real SmartSpectra `upperTrace` variance if needed.
- **Speaker audio:** Verified code paths and mute behavior with Electron muted (`--mute-audio`); audible speaker mix is unreviewed until the owner plays with sound on.

## In flight
- `main`: first playable with the bear pushed and ready for the owner's first camera try.

## Blocked / waiting
- Owner live camera playtest and calibration check.

## Decisions (last 2 weeks)
- 16 Dec: Electron and Three.js on macOS. Private repository until the owner says yes to public.
- 16 Dec: Run `@smartspectra/node-sdk` in the Electron main process (using `useCamera(CameraSelection.default)`) instead of `@smartspectra/node-sdk/renderer` so `presage-api-key` never enters the renderer window and raw video never crosses IPC.
- 16 Dec: All visual and audio assets are procedural own work (`ASSETS.md`).

## Next
- Owner runs the first live camera test (see `README.md`).
- Tune live breath-trace sensitivity on real SmartSpectra chest trace if needed.
- Build visitors 2 to 6 (vulture, undertaker, museum guard, aunt, final) and 2-player pass-the-laptop mode.

## Do not touch
- Never print, log, store, commit, or pass `presage-api-key` to the renderer.
- Keep `enableTelemetry: false` and camera off by default.
