# Handoff

Updated: 17 Dec 2026 15:20, after 010fcfa, worker task_1f082aa5825d (item 656, done).

## Goal

Play Dead: lie still in the snow while a brown bear and then a bald eagle inspect you; the camera reads your pulse, breath, blinks and talk. Verdicts must be fair, a caught player gets a short attack, and the Start Check must explain itself.

## In flight

- `MULUALEM-TEKLE/pd-game`, worker task_6445f23442b2 (item 656 sound + attack polish): fal takes mastered into `assets/sound/`, engine rewritten, claw marks and paw snow changed; next: capture the won and bear films with sound and measure sync and loudness.

## Blocked / waiting

- The eagle worker (branch `pd-eagle`) sets `peckTime` in `src/game/vulture-round.mjs` from its 3D dive clip. Until then the crack starts at 0.30 s.

## Decisions (last 2 weeks)

- 17 Dec: breath fails only at 1.1 × threshold for 0.5 s; it resets below the threshold. The exhale flag alone never fails.
- 17 Dec: talk is calibrated per player in the warm-up (talk hits ≥ 50 % and calm hits ≤ 10 %). Unreliable: talk only shows "Shh!". Reliable: 0.8 s of talk; the first one per round is a warning.
- 17 Dec: chest listen waits at most 20 s for a pulse, then judges by breath only.
- 17 Dec: the bear has its own `attack` clip (scripts/bear/motion.py, 2.0 s, slowed 1.3×; jump limit 10 mm for attack, 5 mm for the other clips). The claw marks open on the frame the 3D paw crosses the middle of the picture. The overlay never draws an animal.
- 17 Dec: after `leave`, the walk loop carries the bear toward the trees through the rest phase; prints, puffs and steps use the contact frames in `src/scene/bear-walk-contacts.json` (made by `node scripts/bear/walk-contacts.mjs`).
- 17 Dec: the camera picture is only drawn on screen (Start Check mirror and the "Show me" corner); never saved, sent or logged.
- 17 Dec: the bird is a bald eagle in all player text. Code file names stay `vulture-*`.

## Next

- Merge the eagle worker's clip and set `peckTime`.
- Re-run the attack bench on a quiet machine: other work loaded the GPU during every run (worst attack frame 24.5 ms at load 47, 85 ms at load 137).
- Optional bear clips: a step back and a grumpy turn before the walk-off.
- Camera test 4: replay the new logs with `node scripts/replay-round.mjs <log>` and check the talk calibration on more players.

## Do not touch

- `assets/own/` and `assets/licensed/` stay out of git. Rebuild the bear with `scripts/bear/build.sh <source glb> assets/own` (Blender 5.2). Never use a WildMesh bear.
- `_/tune/` logs are the owner's private data: only on this Mac, never in git or commits.

## Play and checks

- Quiet keyboard game: `PLAY_DEAD_NO_KEYCHAIN=1 pnpm run start:muted --force-simulated`. Space holds breath, B blinks, T talks, R retries, V shows the corner mirror.
- Checks: `PLAY_DEAD_NO_KEYCHAIN=1 pnpm test`, `pnpm run check:assets`, `pnpm run build`.
- Films and timing: `PLAY_DEAD_NO_KEYCHAIN=1 PLAY_DEAD_ROUND_CAPTURE=1 PLAY_DEAD_SHOT_DIR=<dir> PLAY_DEAD_ROUTES=won,bear,bird pnpm run start:muted --force-simulated --width 1920 --height 1080 --force-device-scale-factor=1`. Add `PLAY_DEAD_BENCH_ONLY=1` or `PLAY_DEAD_CLIPS_ONLY=1`.
- Start Check picture: `scripts/capture-start-check.cjs` (simulated input, drawn placeholder; it never opens the camera).
