# Bald eagle

Run these commands from the repository root. The game reads the finished `assets/own/eagle.glb` directly. No Blender, Meshy account or network is needed for play. The repository guard keeps all raw models local, including the owned bear and eagle. Extract the supplied `eagle-runtime.zip` at the root before playing a checkout. It contains only the finished model and its source note.

## Rebuild

The two approved inputs and their hashes are listed in [EAGLE-SOURCES.md](./EAGLE-SOURCES.md). Keep a copy of `_/eagle/source.mesh` and `_/eagle/ref-a.png` on the art machine. The optional recovery script only reads existing tasks while the provider retains them. It checks hashes and never submits a generation.

```sh
python3 -B scripts/eagle/meshy.py
scripts/eagle/build.sh
```

The build itself is offline. It uses Blender 5.2 with bundled NumPy, ImageMagick 7, zip, Node and the installed project dependencies. Override `BLENDER` and `BLENDER_PYTHON` for other installations. An optional first argument to the build selects a local copy of the same approved source. The build reopens the export, checks it, saves an editable Blender scene in `_/eagle/editable.zip`, installs the game model, packs `_/eagle/eagle-runtime.zip` and runs the director check.

- `prepare.py` straightens the bind pose and reduces the mesh while preserving the original face and UV boundaries. `maps.py` and `coverts.py` create the supporting textures.
- `anatomy.py` defines the skeleton in metres, with Y up and Z forward. `eagle.py`, `geometry.py`, `face.py` and `plumes.py` build and bind it. Grouped vanes use one rigid influence each.
- `actions.py` solves character-space landmarks and bakes parent-local tracks at 60 Hz. The Blender file contains baked actions. Adjust the generator for changes to flight spread and timing.
- `profile.cjs` holds the host-selected asset, clip and joint names and the hit time. `actor.mjs` drives the existing visit, including the eye reflection, cheek colour and six-joint compensation for breathing.
- `verify.py` checks skin weights, loops and the largest second difference of joint positions at 48 and 60 Hz. `node scripts/eagle/contact.mjs` repeats the motion test with the live director on a level snow patch and checks the hook against both crack cues.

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

`isolated.json` measures warmed batches of draws at 1920 × 1080 with a GPU fence at each boundary. It includes the actor update, visit controller, fringe and shadow pass. `performance.json` records visible animation frame intervals for the complete successful game. `performance-caught.json` measures the failed second stare and dive. `frames.json` maps each frame of the short cut to the original 60 Hz simulation. Quiet stretches run faster so both the departure and the caught ending fit in one review film.
