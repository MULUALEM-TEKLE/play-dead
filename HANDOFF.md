# Handoff

Updated: 2026-12-22 21:45, from 571f6b0, task_1270a70c3190

## Goal
Play Dead looks real: bear, eagle, water, trees, snow, sky, light, ground contact and camera optics. The game stays playable at 60 fps, 1080p. The branch is not for main and not for the Presage submission.

## In flight
- `play-dead-realism` (Opus worker): realism pass. State: before film and before frame times recorded. Next: photo sky and trees, camera optics, bear, eagle, snow, then two critic rounds.

## Blocked / waiting
- Nothing.

## Decisions (last 2 weeks)
- 22 Dec: new assets are CC0 (Poly Haven) or made in this repo. No WildMesh, Meshy or fal.
- 22 Dec: the player's eye is fixed after the valley flight, so photographic trees and sky are correct there.

## Next
- Critic round, after film, before/after video, frame times.

## Do not touch
- `main`, the submission and the deployed build.
- `src/scene/`, `scripts/realism/` while the lane above is open.
