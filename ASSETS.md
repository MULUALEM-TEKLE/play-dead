# Assets

The game uses our local bear when available. The model stays outside git. The repository includes a procedural felt fallback and uses only system fonts and original synthesized sound.

| Asset | Source | License | Where it lives |
| --- | --- | --- | --- |
| Brown bear | Our Meshy bear, reduced, rigged and animated for Play Dead | Local only | `assets/own/bear.glb`, ignored by git |
| Bear coat, eyes, whiskers and skin | Own work (Three.js, shaders and skinned guard hairs) | Own work | `src/scene/bear-close-scene.mjs`, `bear-skin.mjs`, `shell-fur.mjs` |
| Winter clearing, snow, breath, jacket and knitted collar | Own work (procedural Three.js, shaders and canvas) | Own work | `src/scene/bear-close-env.mjs`, `bear-round-scene.mjs` |
| Bear puppet geometry and animation rig | Own work (procedural Three.js) | Own work | `src/scene/bear-puppet.mjs` |
| Wool felt, stitched belly, tartan scarf, paper cardstock, woodgrain, snow, steam, snowflake, and button-eye textures | Own work (procedural HTML Canvas) | Own work | `src/scene/textures.mjs` |
| Snowy clearing, cut-paper pines, hanging paper moon and stars, velvet theatre wings, snowflakes, and cold-air steam | Own work (procedural Three.js) | Own work | `src/scene/theatre-stage.mjs` |
| Wind | Filtered noise loop with a slow gust oscillator | Own work | `src/audio/sound-engine.mjs` |
| Snow steps | Three filtered noise bursts per landing for weight, crunch and settling snow | Own work | `src/audio/sound-engine.mjs` |
| Sniffs, breath and fur | Swept noise bands from the same synthesized buffer | Own work | `src/audio/sound-engine.mjs` |
| Offended huff | Descending triangle wave and filtered air | Own work | `src/audio/sound-engine.mjs` |
| Muffled heartbeat | Two low, falling sine tones paced by the current valid pulse | Own work | `src/audio/sound-engine.mjs` |
| UI layout and storybook paper-card styles | Own work (system fonts and CSS) | Own work | `src/renderer/index.html`, `src/renderer/styles.css` |

## Runtime software dependencies

| Package | Role | Source |
| --- | --- | --- |
| `@smartspectra/node-sdk` | Contactless pulse, breath, and face sensing (telemetry disabled) | Presage Technologies (npm) |
| `three` | 3D puppet theatre rendering | Three.js (MIT, npm) |
| `electron` | macOS desktop application shell | Electron (MIT, npm) |
| `esbuild` | Renderer JavaScript bundler | esbuild (MIT, npm) |
