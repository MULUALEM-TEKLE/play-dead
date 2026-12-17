# Bald eagle

Run these commands from the repository root. The game reads the finished `assets/own/eagle.glb` directly. No Blender, Meshy account or network is needed for play. For a checkout missing this file, extract the supplied `eagle-runtime.zip` at the root. It contains only the finished model and its source note.

## Rebuild

The two approved inputs and their hashes are listed in [EAGLE-SOURCES.md](./EAGLE-SOURCES.md). Keep a copy of `_/eagle/source.mesh` and `_/eagle/ref-a.png` on the art machine. The optional recovery script only reads existing tasks while the provider retains them. It checks hashes and never submits a generation.

```sh
python3 -B scripts/eagle/meshy.py
scripts/eagle/build.sh
```

The build itself is offline. It uses Blender 5.2 with bundled NumPy, ImageMagick 7, zip, Node and the installed project dependencies. Override `BLENDER` and `BLENDER_PYTHON` for other installations. An optional first argument to the build selects a local copy of the same approved source. The build reopens the export, checks it, saves an editable Blender scene in `_/eagle/editable.zip`, installs the game model, packs `_/eagle/eagle-runtime.zip` and runs the director check.

- `prepare.py` straightens the bind pose and reduces the mesh while preserving the original face and UV boundaries. `maps.py` and `coverts.py` create the supporting textures. `detail.py` bakes directional throat relief and horn colour into the owned UV islands, then refines the facial mesh along the cutting edge and naris.
- `anatomy.py` defines the skeleton in metres, with Y up and Z forward. `eagle.py`, `geometry.py`, `face.py` and `plumes.py` build and bind it. Each wing has one continuous leading edge. The quills pivot in parallel planes so the feathers keep their stacking order while the fan closes. The short fringe follows the weighted mantle. The larger throat vanes use the neck and radial hackle controls.
- `actions.py` solves character-space landmarks and bakes parent-local tracks at 60 Hz. Adjust `stroke` for the common beat, `wing_pose` for left and right timing and balance, and `feather_sweep` for trailing-edge delay. Keep the average wrist peaks on the sound cues.
- `profile.cjs` holds the host-selected asset, clip and joint names and the hit time. `actor.mjs` drives the existing visit, including the eye reflection, cheek colour and six-joint compensation for breathing.
- `verify.py` checks skin weights, loops and the largest second difference of joint positions at 48 and 60 Hz. The build uses `--wings` to test deformed wing triangles against each other, the body and other vanes at both rates. It also checks the leading edge for self-intersections. The feather roots sit inside that sleeve by design.
- `node scripts/eagle/contact.mjs` repeats the motion test with the live director on a level snow patch. It checks the skinned scutes and talons after landing and the hop, the real-time bow blink and planted feet, changes in wrist height and registration at both crack cues. `node scripts/eagle/sound-contacts.mjs` regenerates the contact table from the exported clips. Compare the result to the checked-in table whenever a key changes.

## Muted review

The review requires local game assets, ffmpeg and the project dependencies. The sheet renderer opens only local content. The round driver uses simulated input, mutes the window and writes silent films. Keep the benchmarks separate from capture and other heavy work.

```sh
export EAGLE_SHOTS=_/eagle/review
export PLAY_DEAD_NO_KEYCHAIN=1
pnpm exec electron scripts/eagle/sheet.cjs --mute-audio
python3 -B scripts/eagle/sheets.py "$EAGLE_SHOTS"
pnpm exec electron scripts/eagle/sheet.cjs --mute-audio --bench
PLAY_DEAD_ROUND_CAPTURE=1 pnpm run build
pnpm exec electron scripts/eagle/film.cjs --force-simulated --mute-audio --bench
pnpm exec electron scripts/eagle/film.cjs --force-simulated --mute-audio --bench --caught
pnpm exec electron scripts/eagle/film.cjs --force-simulated --mute-audio --film
pnpm run build
```

For matched stills, run the sheet renderer again with `ONLY='^wing-'`, `EAGLE_ASSET` set to the previous export and a separate `EAGLE_SHOTS` directory. The wing views use the same clock, framing and lighting for each model.

`isolated.json` measures warmed batches of draws at 1920 × 1080 with a GPU fence at each boundary. It includes the actor update, visit controller, fringe and shadow pass. `performance.json` records visible animation frame intervals for the complete successful game. `performance-caught.json` measures the failed second stare and dive. `frames.json` maps each frame of the short cut to the original 60 Hz simulation. Quiet stretches run faster so both the departure and the caught ending fit in one review film.
