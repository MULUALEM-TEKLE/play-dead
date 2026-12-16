# Build the Play Dead bear

Use Blender 5.2 for macOS and the existing ImageMagick command. The geometry, pose checks and texture bake run with Blender's bundled Python and NumPy. No package changes are needed.

From the repo root, run

```sh
scripts/bear/build.sh \
  ../pd-bear/_/art/bear/rig-rigged_character_glb_url.glb \
  _/game \
  "_/shots/$(date +%Y%m%d-%H%M)-bear-rig"
```

Omit the third argument to skip the contact sheets. The second argument is a directory. The script replaces `bear.md` and `bear.glb` there after verification. It removes its working files on exit. Use the owned **rigged** Meshy model. The joint numbers, socket positions and seam are specific to that bind.

1. `prepare.py` aligns the bear, welds the split UV seams and protects the dense head during edge collapse.
2. `bake.py` keeps native texels on the face. It packs the head islands, softens the elbow stripe and bakes the dense body's normal differences into the reduced mesh's tangent space. `raster.py` samples matching UVs.
3. `bear.py` and `face.py` add the jaw seam, mouth, eyes, lids, controls and fur mask. Most weights come from the source. The skull and contact patches have local corrections.
4. `motion.py` samples poses and solves the legs at 30 Hz. `glb.py` writes a single embedded glTF file with named bones and local animation channels.
5. `verify.py` opens the export in a fresh Blender process. It checks all eight actions, the lean to listen transition, loop seams, nose position and skinned paw contact. It measures planted paws at keys and midpoints, including forward travel in the walk. It also checks that the second difference of each joint position stays below 5 mm at 48 samples per second, including across each loop. `render.py` and `sheets.py` produce the review pictures.

See [bear.md](bear.md) for the game controls, timings and review notes.
