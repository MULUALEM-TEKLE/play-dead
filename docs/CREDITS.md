# Play Dead credits

Mulualem Tekle made Play Dead. The [MIT licence](../LICENSE) covers original code, including the procedural generators. Media has separate terms below. The finished animals, game sounds and screenshots are supplied for playing and reviewing this game. The code licence grants no separate asset-pack rights.

## Animals, stage and textures

| Asset | Source and changes | Licence |
| --- | --- | --- |
| [Bear](../assets/own/bear.glb), nine clips, embedded Body, BodyNormal, Head, HeadNormal, Lids and LidsNormal | Meshy Pro. Brown concept `01a27f54-7aed-77ba-bf5a-014fffc69f6a`, model `01a27f55-fc62-7660-a122-3b7cdcce1594`, initial rig `01a27f85-eb9d-7004-843b-f0effd8e671b`. [Blender work](../scripts/bear/README.md) includes retopology, texture baking, facial rig, paws and hand-keyed motion. [Stride references](../scripts/bear/bear.md#checks) informed timing only. | Creator-owned under [Meshy paid-plan terms](https://help.meshy.ai/en/articles/16102098-can-i-use-meshy-assets-commercially). Rights reserved. |
| [Bald eagle](../assets/own/eagle.glb), 16 clips, embedded Mantle, MantleNormal, Iris, Vane and Coverts | Meshy Pro image `01a283bc-cfe2-7433-9885-d7ba953aa827` and model `01a283be-7607-7712-acd4-267b284b02a8`. Original Blender skeleton, feather work, eyelids, eyes, talons, procedural maps and animation. [Build and reference notes](../assets/own/EAGLE-SOURCES.md). | Same Meshy paid-plan terms. Rights reserved. Mesh2Motion rig and motion reference under [CC0](https://github.com/Mesh2Motion/mesh2motion-assets/blob/5f5b23426cca0de00093cd6ac81797cf95644278/LICENSE). |
| Fur, feather fringe, eyes, player coat and first-person effects | Original skinned strands, material shaders and procedural geometry in [scene code](../src/scene/). Includes visor cracks and pulse overlay in [attack overlay](../src/renderer/attack-overlay.mjs). | MIT code |
| Felt bear, paper forest and theatre fallback | Original [puppet](../src/scene/bear-puppet.mjs), [stage](../src/scene/theatre-stage.mjs) and [canvas textures](../src/scene/textures.mjs) for wool, seams, scarf, paper, wood, eyes, snow, flakes and steam. | MIT code |
| Snow drifts, tracks, mountains, ice, boulders, breath, mist and flakes | Original procedural geometry, particles, noise and generated maps in `src/scene/valley-*.mjs`, `river-place.mjs` and `bear-close-env.mjs`. Terrain and track baking adapt the creator’s earlier Top Heavy technique. | MIT code |
| [firs.webp](../assets/valley/firs.webp), all spruces | Eight firs cut out of [Stierberg Sunrise](https://polyhaven.com/a/stierberg_sunrise), Grzegorz Wronkowski, with [firs.py](../scripts/realism/firs.py) | Poly Haven CC0 |
| [sky.webp](../assets/valley/sky.webp) | [Kloofendal 38d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_38d_partly_cloudy_puresky), Greg Zaal with sky edits by Jarod Guest, fitted to the game's sun with [sky.py](../scripts/realism/sky.py) | Poly Haven CC0 |
| [snow_relief.webp](../assets/valley/snow_relief.webp) | Normal and height of [Snow 02](https://polyhaven.com/a/snow_02), Rob Tuytel, packed in one map | Poly Haven CC0 |
| [River](../src/scene/valley-water.mjs), procedural surface and wake textures, [froth.webp](../assets/valley/froth.webp) | [Sierra Water by Rehan](https://patch.gg/rehan/sierra-water). Adapted wave atlas, wake field, reflection, refraction, lighting and foam to a winter channel in Three.js r175. Froth used on the current. | [MIT code](../licenses/sierra-water-MIT.txt), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) art and procedural data textures. [Licence text](../licenses/sierra-water-CC-BY-4.0.txt). |
| `dry_river_pebbles_diff.webp` and `dry_river_pebbles_nor_gl.webp` | [Dry River Pebbles](https://polyhaven.com/a/dry_river_pebbles), Amal Kumar | [Poly Haven CC0](https://polyhaven.com/license) |
| `gravelly_sand_diff.webp` | [Gravelly Sand](https://polyhaven.com/a/gravelly_sand), Dario Barresi | Poly Haven CC0 |
| `marble_cliff_05_diff.webp` and `marble_cliff_05_nor_gl.webp` | [Marble Cliff 05](https://polyhaven.com/a/marble_cliff_05), Amal Kumar | Poly Haven CC0 |
| `rock_boulder_dry_diff.webp` and `rock_boulder_dry_nor_gl.webp` | [Rock Boulder Dry](https://polyhaven.com/a/rock_boulder_dry), Dimitrios Savva and Rico Cilliers | Poly Haven CC0 |
| Interface, icons, framing guide, simulated silhouette and fonts | Original CSS, inline SVG and Canvas. System stacks use Apple system UI, BlinkMacSystemFont, SF Pro Text, Helvetica Neue, Georgia, Iowan Old Style, Palatino Linotype, SFMono-Regular, Menlo and generic serif, sans-serif, ui-monospace or monospace fallbacks. | MIT code. Fonts are supplied and licensed by the user’s system. The optional contact sheets use macOS Helvetica Neue and Arial Bold. No font files are bundled. |
| [Three gameplay stills](stills/) | Original simulated captures of the bear sniff, touchdown and eagle inspection. No camera images. | Rights reserved subject to the artwork credits above, including Sierra Water by Rehan, CC BY 4.0. |

The seven Poly Haven maps in [the valley folder](../assets/valley/) came through [Sierra Water’s asset credits](../licenses/sierra-water-CREDITS.md), transcoded to WebP. Its other demo content is not bundled.

## Sound

All 67 Ogg files are game effects generated from text via [fal and ElevenLabs](https://fal.ai/elevenlabs), then selected, trimmed and mastered for this game. The recorded endpoint is `fal-ai/elevenlabs/sound-effects/v3`. Commercial project use is permitted. No standalone sound pack or separate licence for extracting and redistributing clips is offered.

The [source ledger](../assets/sound/SOURCES.md) gives the prompt and three request IDs for each row. [sounds.json](../assets/sound/sounds.json) maps the files to each source. When a take was cut into several hits, they share a prompt. The ledger retains the candidate requests for the group without assigning an unverified request ID to each slice.

| Files in `assets/sound/` | Source ledger row | Licence |
| --- | --- | --- |
| `bear-growl-low.ogg` | `bear-growl-low` | fal commercial game use |
| `bear-growl-throat.ogg` | `bear-growl-throat` | fal commercial game use |
| `bear-growl-snarl.ogg` | `bear-growl-snarl` | fal commercial game use |
| `bear-huff.ogg`, `bear-huff-2.ogg`, `bear-huff-3.ogg` | `bear-huff` | fal commercial game use |
| `bear-snort.ogg`, `bear-snort-2.ogg`, `bear-snort-3.ogg` | `bear-snort` | fal commercial game use |
| `bear-sniff-1.ogg`, `bear-sniff-2.ogg`, `bear-sniff-3.ogg`, `bear-sniff-4.ogg`, `bear-sniff-5.ogg`, `bear-sniff-6.ogg`, `bear-sniff-7.ogg`, `bear-sniff-8.ogg` | `bear-sniff-close` | fal commercial game use |
| `bear-chest-rumble.ogg`, `bear-chest-rumble-2.ogg`, `bear-chest-rumble-3.ogg` | `bear-chest-rumble` | fal commercial game use |
| `bear-roar.ogg` | `bear-roar` | fal commercial game use |
| `bear-grunt-bored.ogg` | `bear-grunt-bored` | fal commercial game use |
| `bear-breath.ogg`, `bear-breath-2.ogg`, `bear-breath-3.ogg` | `bear-breath` | fal commercial game use |
| `bear-step-1.ogg`, `bear-step-2.ogg`, `bear-step-3.ogg`, `bear-step-4.ogg`, `bear-step-5.ogg`, `bear-step-6.ogg`, `bear-step-7.ogg`, `bear-step-8.ogg`, `bear-step-9.ogg`, `bear-step-10.ogg`, `bear-step-11.ogg`, `bear-step-12.ogg` | `bear-steps-powder` | fal commercial game use |
| `bear-snow-weight.ogg` | `bear-snow-weight` | fal commercial game use |
| `bear-claw-swipe.ogg` | `bear-claw-swipe` | fal commercial game use |
| `eagle-wing-1.ogg`, `eagle-wing-2.ogg`, `eagle-wing-3.ogg`, `eagle-wing-4.ogg`, `eagle-wing-5.ogg`, `eagle-wing-6.ogg` | `eagle-wings-approach` | fal commercial game use |
| `eagle-glide.ogg` | `eagle-glide` | fal commercial game use |
| `eagle-land-snow.ogg` | `eagle-land-snow` | fal commercial game use |
| `eagle-step-1.ogg`, `eagle-step-2.ogg`, `eagle-step-3.ogg`, `eagle-step-4.ogg`, `eagle-step-5.ogg`, `eagle-step-6.ogg`, `eagle-step-7.ogg`, `eagle-step-8.ogg` | `eagle-talon-steps` | fal commercial game use |
| `eagle-ruffle.ogg` | `eagle-ruffle` | fal commercial game use |
| `eagle-scream.ogg` | `eagle-scream` | fal commercial game use |
| `eagle-peck.ogg` | `eagle-peck` | fal commercial game use |
| `eagle-takeoff.ogg` | `eagle-takeoff` | fal commercial game use |
| `world-wind-pines.ogg` | `world-wind-pines` | fal commercial game use |
| `world-river.ogg` | `world-river` | fal commercial game use |
| `world-snow-branch.ogg` | `world-snow-branch` | fal commercial game use |
| `world-raven.ogg` | `world-raven` | fal commercial game use |
| `world-heartbeat.ogg`, `world-heartbeat-2.ogg`, `world-heartbeat-3.ogg` | `world-heartbeat` | fal commercial game use |
| `world-jacket-rustle.ogg` | `world-jacket-rustle` | fal commercial game use |

## Software

[Three.js](https://github.com/mrdoob/three.js/blob/r175/LICENSE), [Electron](https://github.com/electron/electron/blob/main/LICENSE) and [esbuild](https://github.com/evanw/esbuild/blob/main/LICENSE.md) use MIT licences.

[@smartspectra/node-sdk 3.5.0](https://www.npmjs.com/package/@smartspectra/node-sdk/v/3.5.0) is proprietary to Presage Security, Inc. Its npm licence field points to the package’s LICENSE and [Presage terms, Part D](https://presagetech.com/legal/terms-of-service). Section 29 permits integrating the SDK and distributing it as part of an app subject to those terms. This repository declares a dependency. Each install fetches the package from npm. No SDK binaries, model cache, credentials, trademark rights or standalone SDK redistribution rights are included. See the [live play terms and privacy notice](../README.md#privacy-and-consent).
