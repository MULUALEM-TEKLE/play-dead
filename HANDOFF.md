# Play Dead

Updated 17 Dec 2026 on `MULUALEM-TEKLE/pd-game`. This joins the vulture, valley and bear rig branches. The main branch is unchanged.

## In flight

- `MULUALEM-TEKLE/pd-game` (task_1f082aa5825d, item 656): fair verdicts from camera test 3, caught attack, Start Check mirror, eagle naming, bear walk-off. Started 17 Dec 14:00. Next: engine fixes for talk, breath margin and listen cap.

## Play

Run `pnpm install --frozen-lockfile`, then `pnpm start`. The camera stays off until you choose it. For a quiet keyboard game, run this.

```sh
PLAY_DEAD_NO_KEYCHAIN=1 pnpm run start:muted --force-simulated
```

Choose Play Simulated and press Enter when ready. Hold Space only during each sniff. Release to breathe. B simulates a blink. R retries from the bear. Esc ends the session. The practice keys are 1 for the first sniff, 2 for the heartbeat check and 3 for the last sniff.

The full route takes about two minutes after the start check. The camera glides over the river for nine seconds. The bear approaches, sniffs, listens to the chest and sniffs again. The player rests. The vulture lands, turns one eye on the player twice and leaves. The result card counts surviving holds and stares.

## Local files

- The repaired bear lives at `assets/own/bear.glb`. The local spruce models live beside it. See README for the tree generator. A clean checkout without the bear uses the felt fallback.
- The private development build reads `assets/licensed/buzzard-stylized.glb` through one local request. Without that file the game ends after the bear. Keep the model and textures there and all renders in `_/`. Keep both folders and all models out of git and off outside services. Do not distribute the bird.
- Keep the Presage key in Keychain and telemetry off. Normal play records no camera frames or signal logs. Tune mode saves numbers on this Mac in `_/tune/`. Keep personal data out of git.

## Rules and replay

- Each hold allows 0.6 seconds for the player to respond and 1.6 for old movement to clear. The holds still last 5.5 and 7 seconds. A sustained smile or speech can still give you away.
- Only a stable pulse with confidence at least 60 counts. Count each good calm packet once in the median. A stale or bad reading stops the heartbeat and the interest meter. Keep the last good value marked “reading”. After five seconds without a good value the bear pauses the check. It waits for a new one. With no baseline after 45 seconds the player may choose to skip pulse judging.
- The stares last 4 and 6 seconds. Blink freely before, between and after them. Only a fresh, stable blink with good tracking counts. The first blink in each stare earns the third eyelid joke. The second brings the blush and puffed ruff.
- `node scripts/replay-round.mjs <path-to-local-log>` compares recorded decisions with the new rules. The read-only replay changed **3 of 4** decisions. Both early sniff failures and the chest pass became waits. The clean first sniff retry stayed a pass. The pulse gate accepted 4 of 11 packets during listening, down from 7.
- During the last sniff the signal started quiet and then rose past the threshold after the old activity window had elapsed. That suggests new movement. No exhale was detected. The log cannot separate an inhale from a posture change. The replay stops at each old verdict. It cannot say whether the player would have won.

## Scene

`river-place.mjs` draws a live valley for the glide. At the fixed eye point it reuses a view of the same valley, including the river, for the background and eye reflections. Nearby snow still uses the original ground triangles. Feet sample those triangles. Each landing adds a depression and a raised rim. Snowflakes, steam, shadows and the actors stay live. The water in the distant view is still after the glide.

`bear-round-scene.mjs` uses the full coat close up and fewer strands at a distance. The knitted jumper and jacket live in `winter-coat.mjs`. `vulture-visit.mjs` drives the visit from the same clock as the instructions. Both actors and shader sets load before the start check.

## Verification

Run `PLAY_DEAD_NO_KEYCHAIN=1 pnpm test`, `pnpm run check:assets` and `pnpm run build`. The tests use invented signals. All live window checks used keyboard simulation, muted output and no Keychain. Both the full game and the bear-only ending were checked.

To repeat the capture, use the local models above and have ffmpeg on PATH. This opens a visible 1920×1080 window. It times all three routes before it records the films. Each film uses a 60 Hz simulation, 30 fps pictures and the game sounds rendered offline. The script writes to a new ignored folder in `_/shots/`.

```sh
PLAY_DEAD_NO_KEYCHAIN=1 PLAY_DEAD_ROUND_CAPTURE=1 \
  pnpm run start:muted --force-simulated --width 1920 --height 1080 --force-device-scale-factor=1
```

Set `PLAY_DEAD_BENCH_ONLY=1` for timing alone or `PLAY_DEAD_VIDEO_ONLY=1` for recording alone. Allow about ten minutes for both. The normal build leaves out the capture controls.

The private report, film, two loss clips, six pictures, sheet and per-part timings are in `_/shots/20261217-110233-game/` on this Mac.

All 48 tests passed. In one batch of three complete visible runs, every part averaged at least 112.8 fps. Whole-run p99 was 9.4 to 10.3 ms. No frame took more than 19.2 ms. The start check, glide and one last sniff reached 16.7 to 17.0 ms at p99 when measured separately. See the report for the full table and earlier stalls.

## What still looks false

The bright ripples show stripes. The rocks have similar snow caps. The jacket lining is smooth. The lower neck is still darker and straighter than the cheeks. The bird’s chest looks mirrored and some feathers have sharp edges. See the private report for notes on all six pictures.
