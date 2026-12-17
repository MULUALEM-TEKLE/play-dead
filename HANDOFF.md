# Handoff

Updated 17 Dec 2026. The full brown bear round is the default on `MULUALEM-TEKLE/pd-bear-close` when the local model is present.

## Goal
Play Dead: a game you win by doing nothing. The camera reads breath, pulse, and face through the Presage SmartSpectra Node.js SDK (`@smartspectra/node-sdk` 3.5.0). Entry for the DEV Presage challenge, due 28 Dec 10:59 EAT. Design: `/Users/xar/.orca/bots/coinop/memory/brief-play-dead.md`.

## Bear round on pd-bear-close, 17 Dec

- `pnpm start` uses the repaired local `assets/own/bear.glb`. A clean checkout uses the felt bear and shows a notice. The close-up viewer still uses `pnpm run start:bear-close`.
- The player lies in the snow. The bear walks at 0.66 m/s, looks, leans over, sniffs, puts its ear on the collar and tries a second sniff. It leaves on a win or sits and huffs on a loss. Press R to retry immediately.
- `src/scene/bear-pose.mjs` writes all bones each frame. It blends from a snapshot taken before live layers. A held end stays in place across phase changes. Rising from a low pose takes 0.9 s. The last stride lands before the look. The sun shadow follows the bear. Swap the clearing through `src/scene/place.mjs`.
- The game uses the same pulse readiness for judging, sound and the HUD. Missing readings show “No pulse reading” and give no heartbeat or pulse judgement. The sniff warning asks you to prepare. The actual holds remain 5.5 and 7 s. No changes to `src/signal`, consent, thresholds or tune steps.
- The sound engine makes all sounds in code. See `ASSETS.md`. The capture uses the same sounds in an offline context while the window stays muted. No speaker or live camera test.
- Evidence in `_/shots/20261217-023917-bear-round/` includes `won.mp4`, `lost.mp4`, both 12-frame sheets, timings, cue logs and `report.md`. Both visible 1920×1080 runs averaged **116.9 fps** before capture. The 99th percentile was 16.7 ms in each. The longest frames were 32 ms and 25 ms. No frame took over 33 ms. The head had 213,936 hairs and the body had 100,455.
- To repeat the two timing runs and both captures, run `PLAY_DEAD_NO_KEYCHAIN=1 PLAY_DEAD_ROUND_CAPTURE=1 pnpm run start:muted --force-simulated --width 1920 --height 1080 --force-device-scale-factor=1`. It needs ffmpeg. Normal builds omit the round capture driver.
- All 30 tests passed. Muted simulated checks covered a weak-signal pause, retry, breath failure, a 70 s tune warm-up, practice keys and a smile failure. The final pose check found under 0.11 mm of planted-paw movement per frame on the walk at 60 Hz. The seated front paws still hang stiffly. The old clearing has a flat snow surface and a painted treeline.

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
- **Brown bear close-up, earlier measurements from 16 Dec**
  - The revised model lives at `assets/own/bear.glb`, copied from `../pd-bear/_/art/bear/game/bear.glb`. It stays out of git. With the model missing, the felt bear and a one-line notice still work.
  - `bear-close-scene.mjs` holds the last lean pose, raises the head and layers the sniff clip over it. The jaw stays closed. The clip blinks once. The eyes reflect the snowy clearing.
  - `bear-skin.mjs` shades the lids, lips and nose. `shell-fur.mjs` grows 227,224 tapered hairs from the coat mask in two draws. `bear-close-env.mjs` draws the sun, trees and soft snow. Breath leaves the nostril joints after each sniff pair.
  - I reproduced 39.1 fps with the old shaders. Disabling just the procedural nose bumps gave 94.3 fps. The square marks stayed with the normal map removed. They disappeared with the bumps off. The nose now samples a volume built at load time. Overlapping breath particles share one noise texture.
  - The visible 1920×1080 Electron window averaged **120 fps** over 985 frames after warm-up. The 99th percentile was 10.3 ms. The longest frame took 10.8 ms. No frame exceeded 33 ms. This measures requestAnimationFrame before capture.
  - `_/shots/20261216-234854-bear-close-2/` has the three stills, the front comparison, an eight-second silent MP4, `metrics.json` and `report.md`. I checked all four images at full size. The nostril rims still show some straight edges at 15 cm. The ear bases look stiff and the distant trees have little parallax.
  - To repeat the capture, run `PLAY_DEAD_NO_KEYCHAIN=1 PLAY_DEAD_BEAR_CAPTURE=1 pnpm run start:bear-close --force-simulated --width 1920 --height 1080`. The script includes `--mute-audio`. Add `PLAY_DEAD_PROFILE=1` to compare the window with and without fur. All 27 tests passed with `pnpm test`.
- **Snowy river valley, second pass (17 Dec 2026, `--scene valley`, branch `MULUALEM-TEKLE/pd-valley`)**
  - `src/scene/valley*.mjs` exposes `load`, `update`, `setView` and `dispose`. Views are `wide`, `down`, `lying` and the eight-second `fly`. The Sierra Water channel keeps its layout and glints. The light uses the bear close-up's sun direction and one AgX curve at exposure 1.20.
  - TreeGen Studio supplies the trunks, branch attachments and needle textures. New boughs bend under separate snow pads. There are 14 detailed spruces, 93 smaller trees and saplings, and 320 distant silhouettes. Granite has overhanging snow. The banks have tree wells, animal tracks, drifts and fractured ice. The peak has gullies and blue haze. The low sun lights mist through the canopy. From the hollow, spruce tips frame the sky with no rock in view.
  - `_/shots/20261217-063443-valley-2/` holds the three full-size stills, `04-wide-before-after.png` (old above new), a silent eight-second MP4, `metrics.json` and `report.md`. The first pass is in `_/shots/20261217-001944-valley/`. At full size, some branch pads have angular tips, a few ice pieces have straight edges and the distant trees share a similar blur.
  - The visible 1920×1080 Electron window averaged **119.4 fps** over 777 frames during the glide. Mean frame time was 8.38 ms, p99 was 10.4 ms and the longest was 17.9 ms. This leaves about 8.29 ms on average at 60 fps. The camera and bear were off. Sun shadows on the ground are baked at load. Moving characters will need separate contact shadows. Owner review is pending.
  - The project still uses Three.js 0.175.0 for both Sierra Water and TreeGen Studio. Credits and licenses are in `README.md`, `ASSETS.md` and `licenses/`. Rebuild the ignored `assets/own/valley-spruce-*.glb` files with `pnpm run build:valley-trees -- --treegen-dir <ProcThreeTree>`.
  - Repeat with `PLAY_DEAD_NO_KEYCHAIN=1 PLAY_DEAD_VALLEY_CAPTURE=1 pnpm run start:valley -- --force-simulated --width 1920 --height 1080`. The script includes `--mute-audio`. All 30 tests passed with `pnpm test`.

## What is not tested
- **Next live camera test with a real person:** Agent never opens the camera. Ready for the owner's second camera test this evening with `pnpm run tune`.
- **Speaker audio mix:** All Electron verification ran muted (`--mute-audio`).

## Do not touch
- Never print, log, store, commit, or pass `presage-api-key` to the renderer.
- Keep `enableTelemetry: false`, camera off by default, normal `pnpm start` writing nothing to disk, and `_/tune/` out of git.
