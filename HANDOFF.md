# Handoff

Updated: 17 Dec 2026 17:05, after the eagle r2 merge (7765ada), worker task_00180a25e34e.

## Goal

Play Dead: lie still in the snow while a brown bear and then a bald eagle inspect you; the camera reads your pulse, breath, blinks and talk. Verdicts must be fair, a caught player gets a short attack, and the Start Check must explain itself.

## In flight

- None. Eagle r2 (layered wing feathers) merged; evidence in `_/shots/2026-12-17-1654-eagle-r2-merge/`.

## Blocked / waiting

- The bear and spruce models remain local under the asset guard. Leave the licensed development bird out of any distribution.

## Bald eagle (merged from `pd-eagle` 2a8806d, r2 7765ada)

Merged into `pd-game` on 17 Dec. The host now loads `assets/own/eagle.glb` by the fixed id in `scripts/eagle/profile.cjs`. The visit still owns the two stares, blink allowance, text, snow contact and camera. Its crack cue uses `peckTime` from the attack, frame 18 at 60 Hz. The game branch supplies the overlay in `b5dbd41`.

- `assets/own/eagle.glb` and `assets/own/EAGLE-SOURCES.md` are in git (our own Meshy model); the guard allows only `assets/own/eagle*.glb`. Eagle sounds use `src/scene/eagle-sound-contacts.json` (`node scripts/eagle/sound-contacts.mjs` after a rebuild).
- [Build and review instructions](scripts/eagle/README.md) cover the offline Blender pipeline, the editable scene in `_/eagle/editable.zip`, the 16 actions and the muted simulation. [Source record](scripts/eagle/EAGLE-SOURCES.md) lists the two Meshy tasks, 49 credits, and the CC0 motion study. Keep the approved source and reference in `_/eagle/`.
- Local evidence and measurements are in `_/shots/2026-12-17-1452-eagle/report.md`. The 40,903-triangle export and live visit pass the 10 mm motion test at 48 and 60 Hz. The standalone shadowed actor ran under 3 ms per frame in warmed 1080p batches on this Mac.

## Decisions (last 2 weeks)

- 17 Dec: our own bald eagle (`assets/own/eagle.glb`, Meshy) is in git; the guard allows only `assets/own/eagle*.glb`. The bear and the WildMesh bird stay out.
- 17 Dec: eagle sounds fire when the visit clip clock crosses the contacts in `src/scene/eagle-sound-contacts.json`; check with `node scripts/eagle/check-cues.mjs <run.json>`.
- 17 Dec: sound = ElevenLabs takes through fal only (v3, about $0.64), mastered by `node scripts/sound/master.mjs` from `_/sound-takes/` into `assets/sound/` (+ `SOURCES.md`). HRTF sources from each cue's dist and pan, bags with no repeats, ambience duck under close bear sounds, chain clip at −1 dBFS. Nobody has listened yet.
- 17 Dec: paw steps keep the contact-frame trigger; the step cue now carries `paw` and `speed`. Check sync with `node scripts/sound/check-run.mjs <dir> won` after a capture (it reads `won-steps.wav`).
- 17 Dec: claw marks are four curved tears on the paw's arc (drawn live for 0.15 s, then cached). Paw skin snow shows only in the walk-off (`uSnowSkin`).
- 17 Dec: breath fails only at 1.1 × threshold for 0.5 s; it resets below the threshold. The exhale flag alone never fails.
- 17 Dec: talk is calibrated per player in the warm-up (talk hits ≥ 50 % and calm hits ≤ 10 %). Unreliable: talk only shows "Shh!". Reliable: 0.8 s of talk; the first one per round is a warning.
- 17 Dec: chest listen waits at most 20 s for a pulse, then judges by breath only.
- 17 Dec: the bear has its own `attack` clip (scripts/bear/motion.py, 2.0 s, slowed 1.3×; jump limit 10 mm for attack, 5 mm for the other clips). The claw marks open on the frame the 3D paw crosses the middle of the picture. The overlay never draws an animal.
- 17 Dec: after `leave`, the walk loop carries the bear toward the trees through the rest phase; prints, puffs and steps use the contact frames in `src/scene/bear-walk-contacts.json` (made by `node scripts/bear/walk-contacts.mjs`).
- 17 Dec: the camera picture is only drawn on screen (Start Check mirror and the "Show me" corner); never saved, sent or logged.
- 17 Dec: the bird is a bald eagle in all player text. Code file names stay `vulture-*`.

## Next

- Owner listens to `_/shots/2026-12-17-1527-sound/01-won-with-sound-720p.mp4` with headphones; tune levels in `CUES`.
- Bench again with playtest-swarm stopped (it ran during all of r1–r3; r3 attack worst 10.3 ms at load 26).
- Optional bear clips: a step back and a grumpy turn before the walk-off.
- Camera test 4: replay the new logs with `node scripts/replay-round.mjs <log>` and check the talk calibration on more players.

## Do not touch

- `assets/own/` (except the eagle) and `assets/licensed/` stay out of git. Rebuild the bear with `scripts/bear/build.sh <source glb> assets/own` (Blender 5.2). Never use a WildMesh bear.
- `_/tune/` logs are the owner's private data: only on this Mac, never in git or commits.

## Play and checks

- Quiet keyboard game: `PLAY_DEAD_NO_KEYCHAIN=1 pnpm run start:muted --force-simulated`. Space holds breath, B blinks, T talks, R retries, V shows the corner mirror.
- Checks: `PLAY_DEAD_NO_KEYCHAIN=1 pnpm test`, `pnpm run check:assets`, `pnpm run build`.
- Films and timing: `PLAY_DEAD_NO_KEYCHAIN=1 PLAY_DEAD_ROUND_CAPTURE=1 PLAY_DEAD_SHOT_DIR=<dir> PLAY_DEAD_ROUTES=won,bear,bird pnpm run start:muted --force-simulated --width 1920 --height 1080 --force-device-scale-factor=1`. Add `PLAY_DEAD_BENCH_ONLY=1` or `PLAY_DEAD_CLIPS_ONLY=1`.
- Start Check picture: `scripts/capture-start-check.cjs` (simulated input, drawn placeholder; it never opens the camera).
