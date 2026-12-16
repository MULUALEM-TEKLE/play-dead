# Assets

Every asset in Play Dead is our own work, generated in code at run time. This repository uses zero third-party images, models, textures, fonts, or sound files.

| Asset | Source | License | Where it lives |
| --- | --- | --- | --- |
| Bear puppet geometry and animation rig | Own work (procedural Three.js) | Own work | `src/scene/bear-puppet.mjs` |
| Wool felt, stitched belly, tartan scarf, paper cardstock, woodgrain, snow, steam, snowflake, and button-eye textures | Own work (procedural HTML Canvas) | Own work | `src/scene/textures.mjs` |
| Snowy clearing, cut-paper pines, hanging paper moon and stars, velvet theatre wings, snowflakes, and cold-air steam | Own work (procedural Three.js) | Own work | `src/scene/theatre-stage.mjs` |
| Winter wind, bear sniffs, heartbeat thump, and offended huff audio | Own work (procedural Web Audio API) | Own work | `src/audio/sound-engine.mjs` |
| UI layout and storybook paper-card styles | Own work (system fonts and CSS) | Own work | `src/renderer/index.html`, `src/renderer/styles.css` |

## Runtime software dependencies

| Package | Role | Source |
| --- | --- | --- |
| `@smartspectra/node-sdk` | Contactless pulse, breath, and face sensing (telemetry disabled) | Presage Technologies (npm) |
| `three` | 3D puppet theatre rendering | Three.js (MIT, npm) |
| `electron` | macOS desktop application shell | Electron (MIT, npm) |
| `esbuild` | Renderer JavaScript bundler | esbuild (MIT, npm) |
