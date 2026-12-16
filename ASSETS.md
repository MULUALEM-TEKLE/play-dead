# Assets

Play Dead combines our own procedural assets with MIT, CC BY 4.0, and CC0 third-party material documented below and in `licenses/`. Licensed animal models stay out of git and are blocked by `scripts/check-licensed-assets.mjs`.

| Asset | Source | License | Where it lives |
| --- | --- | --- | --- |
| Bear puppet geometry and animation rig | Own work (procedural Three.js) | Own work | `src/scene/bear-puppet.mjs` |
| Wool felt, stitched belly, tartan scarf, paper cardstock, woodgrain, snow, steam, snowflake, and button-eye textures | Own work (procedural HTML Canvas) | Own work | `src/scene/textures.mjs` |
| Snowy clearing, cut-paper pines, hanging paper moon and stars, velvet theatre wings, snowflakes, and cold-air steam | Own work (procedural Three.js) | Own work | `src/scene/theatre-stage.mjs` |
| Snowy valley terrain, drifts, shore ice, animal tracks, snow-capped boulders, mountains, mist, and snow | Own work (procedural Three.js; snow/track method adapted from our Top Heavy) | Own work | `src/scene/valley-*.mjs` |
| Mountain river water optics and `froth.webp` | Adapted from Sierra Water by Rehan (`patch.gg/rehan/sierra-water`) for Three.js `0.175.0` winter valley | Code: MIT (`licenses/sierra-water-MIT.txt`); Art: CC BY 4.0 (`licenses/sierra-water-CC-BY-4.0.txt`) | `src/scene/valley-water.mjs`, `assets/valley/froth.webp` |
| Natural spruce trees (`valley-spruce-*.glb`, generated locally out of git) | Generated via TreeGen Studio (`github.com/SamG-Coder/ProcThreeTree`) + own branch-top snow shader | MIT (`licenses/treegen-studio-MIT.txt`) | `scripts/build-valley-trees.mjs`, `assets/own/` (gitignored), `src/scene/valley-trees.mjs` |
| Riverbed pebble, gravel, granite boulder, and cliff diffuse/normal WebP maps | Poly Haven (via Sierra Water: Amal Kumar, Dimitrios Savva & Rico Cilliers, Dario Barresi) | CC0 (`licenses/sierra-water-CREDITS.md`) | `assets/valley/*.webp` |
| Winter wind, bear sniffs, heartbeat thump, and offended huff audio | Own work (procedural Web Audio API) | Own work | `src/audio/sound-engine.mjs` |
| UI layout and storybook paper-card styles | Own work (system fonts and CSS) | Own work | `src/renderer/index.html`, `src/renderer/styles.css` |

## Runtime software dependencies

| Package | Role | Source |
| --- | --- | --- |
| `@smartspectra/node-sdk` | Contactless pulse, breath, and face sensing (telemetry disabled) | Presage Technologies (npm) |
| `three` | 3D puppet theatre rendering | Three.js (MIT, npm) |
| `electron` | macOS desktop application shell | Electron (MIT, npm) |
| `esbuild` | Renderer JavaScript bundler | esbuild (MIT, npm) |
