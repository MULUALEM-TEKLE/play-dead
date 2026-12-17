# Play Dead bald eagle

## Generated source

On 17 December 2026 the project's Meshy Pro account generated an original reference and a standing bald eagle. The only image input to reconstruction was the output of the first task.

| Task | Model and settings | ID | Credits |
| --- | --- | --- | ---: |
| Text to image | nano-banana-pro, square 1024 px | `01a283bc-cfe2-7433-9885-d7ba953aa827` | 9 |
| Image to 3D | Meshy 7.5, 2K geometry, 8K texture, PBR, triangular remesh | `01a283be-7607-7712-acd4-267b284b02a8` | 40 |

The reference depicts an alert, adult North American bald eagle on level snow, photographed from a side three-quarter angle against a plain grey background. Its wings are folded. The hook, pale eyes, white head and tail, brown mantle, yellow feet and dark claws are visible. The reference and original geometry remain local. The project owner controls the generated outputs under the account's paid-plan terms.

| Local file | SHA-256 |
| --- | --- |
| `_/eagle/ref-a.png` | `045c70f0416e40fcb762de8c661ba1f15d2b6bd04c233277bcfe217bbfa8ce8f` |
| `_/eagle/source.mesh` | `c97dbd40fd364d21f57684e116c08bdd78382bb13ceac9bbcc6733076b0d1cdf` |

## Rig and motion reference

[Mesh2Motion assets](https://github.com/Mesh2Motion/mesh2motion-assets/tree/5f5b23426cca0de00093cd6ac81797cf95644278) is dedicated under [CC0 1.0 Universal](https://github.com/Mesh2Motion/mesh2motion-assets/blob/5f5b23426cca0de00093cd6ac81797cf95644278/LICENSE). The local reference checkout is ignored. The files inspected in Blender were `rig-variations/bird-eagle.blend`, `rigs/rig-bird.blend` and the bird land, take-off, hop, idle, walk, glide and flap actions in `rigs/bird/`. The hierarchy and joint paths informed the new rig and timings. In particular, the landing sequence extends the feet before contact, compresses at the hocks and brings the hand in last. The eagle uses its own sampled local transforms throughout.

## Project work

The Blender pipeline straightens the original pose, protects the face on reduction, splits the jaw, builds new articulated feet, eyes and eyelids, and adds grouped flight feathers, white tail feathers and hackles. The leading edge uses colour reprojected from this eagle's own shoulder. The iris and vane textures are procedural. The shared writer and rasterizer come from the Play Dead bear pipeline. The in-game fringe uses the project's skinned strand renderer.

No WildMesh geometry, images, textures or clips went into this asset. No AnimaJS code or models were used. The runtime entry is `assets/own/eagle.glb`. Keep the old private development bird out of any distribution.
