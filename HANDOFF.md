# Handoff

Updated: 2026-12-16, post-first-camera-test pulse investigation, diagnostics, truthful start check, false-pause fixes, and single-sitting tune workflow complete.

## Goal
Play Dead: a game you win by doing nothing. The camera reads breath, pulse, and face through the Presage SmartSpectra Node.js SDK (`@smartspectra/node-sdk` 3.5.0). Entry for the DEV Presage challenge, due 28 Dec 10:59 EAT. Design: `/Users/xar/.orca/bots/coinop/memory/brief-play-dead.md`.

## First camera test findings (pulse investigation)
Analyzed `_/tune/tune-20261216-122538-camera.jsonl` (1234 samples over 123.5 s, outside git), re-read SmartSpectra v3.5.0 docs/types/model cards, and ran camera-free `useCustomInput()` probes in Node and Electron with the Keychain key:

- **Proven by code, docs, and camera-free probes:**
  - All 10 requested metrics (`breathingMetrics`, `cardioMetrics`, `faceMetrics`) are authorized for this API key and SDK 3.5.0 (`MetricGatingCalculator: 10 metrics enabled out of 10 requested`, `BREATHING:1 FACE:1 CARDIO:1`), with zero auth/config/metric-not-authorized errors.
  - Protobuf field names in `src/signal/sdk-mapper.mjs` (`metrics.cardio.pulseRate`, `metrics.cardio.arterialPressureTrace`, `metrics.cardio.hrv`, `value`, `confidence`, `stable`) match `generated.d.ts` and round-trip decode cleanly.
  - `phasic-bp-inference` (the arterial pressure / pulse model) is NOT bundled locally in `node-sdk-darwin-arm64/graph/models/`; `physiology_inference_calculator.cc` fetches it remotely on `start()` (still in-flight at 3.9 s, finished without error by 10–12 s in both Node and Electron probes).
  - In the owner's 123.5 s run, `pulse.traceValue` (`arterialPressureTrace`, which had no confidence filter in `HEAD`) was `null` and `pulse.quality` was `0` on all 1234 samples, so no finite arterial pressure trace or non-zero-confidence pulse arrived.
  - In the owner's run, the **only** uninterrupted `OK` stretch >= 12 s was 6.8–20.3 s (13.5 s, overlapping initial remote model download); every later `OK` stretch was 1.8–11.99 s due to 10 `CHEST_NOT_VISIBLE` bursts and 2 `EXCESSIVE_MOTION` bursts. Meanwhile `faceOk` (`OK` or `CHEST_NOT_VISIBLE`) had 65.7 s and 37.0 s stretches, and `breathing.rate` did arrive at 40.1 s.
  - The old logger/bridge did not subscribe to `frameSentThrough` or `videoOutput` dimensions, did not log `processingStatus`/`validationStatus` transitions/`sdk.on('error')`, and did not log metric group arrival counts or raw `pulseRate` `value`/`confidence`/`stable`.
- **Hypotheses (not yet proven — next camera test will prove or rule out):**
  - Whether `CHEST_NOT_VISIBLE` itself resets/gates the internal cardio/pulse window (keeping pulse from completing a 12 s window after model download because no later `OK` stretch reached 12 s).
  - Whether actual camera FPS dropped below ~25 fps, or exposure/lighting/auto-exposure on native `useCamera()` (the pulse model card marks AE/AWB/gain lock as essential) degraded rPPG extraction, or remote model fetch stalled during that session.

## What works now
- **Full tune diagnostics (`src/main/sdk-bridge.cjs`, `src/main/tune-logger.cjs`, `src/signal/sdk-mapper.mjs`, `src/renderer/app.mjs`, `scripts/read-tune.mjs`):**
  - Logs metric group arrival counts and Hz (`breathingRate`, `breathingUpperTrace`, `breathingLowerTrace`, `cardioPulseRate`, `cardioPulseRateNonZeroConf`, `cardioApTrace`, `cardioApTraceNonZeroConf`, `cardioHrv`, `faceLandmarks`, `faceBlink`, `faceTalk`, `faceExpression`), raw pulse `rawValue`/`rawConfidence`/`rawStable`, `sdk_session_start`, `sdk_status`, `sdk_validation` transitions with timestamps, `sdk_error`, measured FPS, frame width/height (integers only, never pixel buffers), and frames sent/dropped. Still zero pictures, face points, or API key.
  - `scripts/read-tune.mjs` prints a first-line `WARNING: NO PULSE READING...` whenever pulse is missing, flags it in Section 7 (never hides it behind "None detected"), and supports `--replay` for before/after comparison.
- **Truthful Start Check (`src/game/bear-round.mjs`, `src/renderer/`):**
  - Waits for a real live pulse number before enabling start; never invents a pulse.
  - Drawn head-and-chest SVG sitting guide (no camera video) + one plain guidance line at a time (`"Move back a little: I must see your chest."`).
  - After 45 s without a pulse, says so and offers explicit **Play with Breath Only**.
- **Fewer false pauses & replay-proven breath gate (`src/signal/signal-types.mjs`, `src/signal/sdk-mapper.mjs`, `src/game/bear-round.mjs`):**
  - Short faults (< 1 s; < 0.6 s for `NO_FACE_FOUND`) do not pause judging.
  - Chest-only loss (`CHEST_NOT_VISIBLE`) keeps face and pulse judging active (smile/talk still judge; approach and heartbeat check do not pause).
  - Decoupled live chest-trace quality from 30 s periodic `breathing.rate` confidence (`upperTrace` has no confidence of its own per SDK `generated.d.ts`) and switched breath activity to 180 ms-lag RMS chest velocity over 1.6 s.
  - **Replay numbers on `_/tune/tune-20261216-122538-camera.jsonl`:**
    - Breath weak time: **60.2 s (48.7%) -> 18.8 s (15.2%)**
    - Face weak time: **37.1 s (30.0%) -> 1.7 s (1.3%)**
    - `OK` false pauses: **334 -> 20** (only opening 1.8 s before first trace sample)
    - Breath vs hold overlap: **25.6% (`POOR`) -> 12.3% (`MODERATE`)** (breathe median 0.751 -> 0.784, hold median 0.177 -> 0.126)
- **Single-sitting tune workflow (`src/game/bear-round.mjs`, `src/renderer/`):**
  - Guided tune warm-up now runs 40 s breath/hold/smile/talk calibration followed by a **30 s pulse still check** (`pulse_still`) with a countdown (70 s total).
  - Keyboard practice shortcuts `1` (first sniff), `2` (heartbeat check), `3` (second sniff) work from warm-up done, during play, and on the Result card without ending the tune file.
- **Scene isolation:** Zero changes to `src/scene/`; round logic (`src/game/`) and signal code (`src/signal/`) remain free of scene/DOM dependencies.

## What is not tested
- **Next live camera test with a real person:** Agent never opens the camera. Ready for the owner's second camera test this evening with `pnpm run tune`.
- **Speaker audio mix:** All Electron verification ran muted (`--mute-audio`).

## Do not touch
- Never print, log, store, commit, or pass `presage-api-key` to the renderer.
- Keep `enableTelemetry: false`, camera off by default, normal `pnpm start` writing nothing to disk, and `_/tune/` out of git.
