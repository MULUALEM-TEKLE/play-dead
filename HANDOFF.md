# Handoff

Updated: 2026-12-22 23:15, branch `play-dead-realism`, task_1270a70c3190 (done)

## Goal
Play Dead looks real: bear, eagle, water, trees, snow, sky, light, ground contact and camera optics. The game stays playable at 60 fps, 1080p. This branch is separate: `main` stays as it is (571f6b0, the Presage submission).

## In flight
- Nothing.

## Blocked / waiting
- Owner: decide if this branch goes to `main` after the challenge.

## Decisions (last 2 weeks)
- 22 Dec: the owner wants the realism work on its own branch. No merge to `main`.
- 22 Dec: new assets are CC0 (Poly Haven) or made in this repo. See `docs/CREDITS.md`.
- 22 Dec: the player's eye is fixed after the valley flight, so photographic firs and sky are correct there. `scripts/realism/firs.py` and `sky.py` make them.
- 22 Dec: one camera for all views, `src/scene/camera-film.mjs`: HDR, contact shade, aperture, bloom, AgX. Only `develop()` tone maps.
- 22 Dec: `buildPacer` lowers the eye resolution (floor 62 %) and the hair count when live frames miss 60 fps. Captures always use full size.
- 22 Dec: fixed hair data is baked in `hang()` in `shell-fur.mjs`. The eagle patches the strand shader by text: keep `mix(0.10,1.14,pow(t,0.8))` there.

## Next
- Weak points, worst first: bear ear seam, eagle collar feathers and crown outline, bear lips, coarse shoulder hair in the swipe, river edge and brown reflection, soft edges on the nearest firs.
- Frame time, full round at 1080p with about 80 % of the GPU used by another app: before 111 fps (p50 8.3, p99 17.4 ms), after 80 fps (p50 9.6, p99 26.0 ms). Bear close-ups go down to 55-62 fps. Measure again with a free GPU: before was 119 fps, p99 10.4 ms.
- Quick look: `PLAY_DEAD_STILLS=600,1500` with `PLAY_DEAD_DEMO=won PLAY_DEAD_CLEAN=1` saves single film frames. `PLAY_DEAD_CLEAN=1` alone records the film without the HUD.
- Films, still pair and frame data: `_/shots/2026-12-22-2132-realism/` in this worktree (not in git).

## Do not touch
- `main`, the submission and the deployed build.
