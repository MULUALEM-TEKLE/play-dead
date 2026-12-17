# The vulture

Run `pnpm run start:vulture` to loop the 12-second visit in the bear’s winter clearing.
Press **Space** during the inspection (3 to 8.2 s) to simulate the first blink. Press **R** to replay.
The viewer starts muted and blocks network requests and all permission requests. It skips the game, SDK and camera.

The viewer reads the licensed buzzard directly from the owner's local animal library. Set
`VULTURE_PATH` to the absolute path of your licensed source if it is elsewhere. Keep that file
outside the worktree. The asset guard rejects raw models, even in ignored folders.
The viewer is for development only. Never ship its local loader, the plain model or its texture.

## Actor

Use `createVulture(arrayBuffer, sharedUniforms)` from `src/scene/vulture-scene.mjs`.
Supply the bear's strand lighting uniforms and a `uWinter` cube texture uniform for the corneas.
Attach `actor.root` directly to an untransformed scene with the snow at y = 0.
Call `actor.set(seconds, blinkAt)` each frame, from 0 to 12 seconds. Pass the first blink's
time in that same interval, or omit it if the player stays still. Use `actor.dispose()` when done.
A future game host must supply the licensed bytes in memory through its protected loader.

- The pose driver resamples the two flight tracks and writes every joint on every seek.
  Ground movement uses a three-joint leg solve, fixed toe targets and layered neck, jaw and eye poses.
- The shoulder rotation drives a relative morph that gathers the flight feathers over the flanks.
  Head detail and feather cards are generated at load time. The ruff uses the bear's strand builder.
- The full visit is staged for the viewer. It does not change the default bear round or judge live input.

## Reproduce the checks

Run `pnpm test` for the model-free tests. With ffmpeg available, run `pnpm run capture:vulture`
for the visible window timing, joint checks, stills, silent film and two sheets in
`_/shots/<date-time>-vulture/`. Leave the window visible for the timing run.

At 120 Hz, `travelMm` is the distance between adjacent samples. `jumpMm` measures the change
in the displacement vector between consecutive steps, with head joints reported separately.
The capture also checks planted foot drift, exact pose replay, crown height, triangle count,
wing and tail height, and outward rays from the free wing vertices against the torso and thighs.
The rays sample the fold at 30 Hz and exclude the shared shoulder seam.
