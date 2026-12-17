# Play Dead

**A bear thinks you are dead. Keep it that way. You win by doing nothing.**

Play Dead is a macOS game built with Electron, Three.js and the Presage SmartSpectra SDK. In the full game, you look down a snowy river valley, then lie still as a bear and a vulture inspect you. A win takes about two minutes after the start check.

## How to play

- Choose the keyboard simulator or opt into the camera. The camera starts off. Press Esc to stop and return to the first screen. The start check shows an outline and simple instructions. No camera image appears.
- Stay still and breathe normally. If the camera finds no calm pulse after 45 seconds, you can start without the pulse test.
- Wait for **Hold breath** at each sniff. The holds last 5.5 and 7 seconds, with a breathing break between them. The game ignores the first 2.2 seconds of breath activity in each hold so old movement can clear. A smile or a word can still give you away.
- Breathe freely and keep your head still while the bear listens. Your calm baseline is the median of stable readings with at least 60% confidence. “Reading” marks the last good value. The bear waits for a new one. After five seconds without a good reading the pulse check pauses.
- **Blink now** means you can relax. When the bird turns one eye on you, keep breathing and try not to blink for 4 seconds, then 6 seconds after a break. One blink per stare is forgiven. A second one makes the bird blush.
- Press R to retry with the same baseline. Keys 1, 2 and 3 jump to the first sniff, the heartbeat check and the last sniff.
- In the keyboard simulator, hold Space during each sniff and release it when prompted to breathe. Tap B to try a blink. The simulator always shows a yellow badge.

## Requirements

- macOS on Apple Silicon (`arm64`)
- Node.js 20 or newer (tested with Node.js 22)
- `pnpm` (do not use `npm`)
- Optional for Live Camera mode: a Presage SmartSpectra API key stored in the macOS Keychain as `presage-api-key`

Without the Keychain key, the app starts in Simulated mode.

The brown bear rig lives in `assets/own/bear.glb` on the development Mac. It stays out of git. `pnpm start` uses it automatically. A clean checkout shows a notice and plays with the procedural felt bear.

The local development build looks for the optional bird in `assets/licensed/buzzard-stylized.glb`. Without it the game ends after the bear. Keep the model and textures in that ignored directory and every render under `_/`. Keep them off external services. The spruce files also stay in `assets/own/`. See the valley preview below to generate them.

## Install and start

Run these commands from a fresh clone:

```sh
pnpm install
pnpm start
```

To start the app muted (no speaker output):

```sh
pnpm run start:muted
```

To run the unit tests for the round logic, signal layer, and tune tools:

```sh
pnpm test
```

## Tune mode (optional calibration run)

Use tune mode to check how well breath holds separate from normal breathing on your camera and to inspect each judgement:

```sh
pnpm run tune
```

1. Read the tune notice on the consent screen. Tune mode saves numbers and stream diagnostics only on this Mac in `_/tune/tune-<timestamp>-<source>.jsonl` (outside git). It never saves pictures, video frames, face points, or your API key. Normal `pnpm start` writes nothing.
2. Complete the truthful Start Check (sit so head and upper chest fit the drawn outline; wait for a live pulse number, or use the 45-second breath-only option if no pulse arrives).
3. Follow the 70-second tune sequence: 40 s breath/hold/smile/talk calibration (`breathe 10 s`, `hold 5 s`, `breathe 10 s`, `hold 5 s`, `smile 5 s`, `talk 5 s`) followed by the **30 s pulse still check** with a countdown.
4. Play the game, and use `1` (first sniff), `2` (heartbeat check), or `3` (second sniff) at any time after calibration to practise individual parts in the same tune run.
5. Summarize the run file (add `--replay` to compare before/after breath gating on recorded data):

```sh
node scripts/read-tune.mjs _/tune/<file>.jsonl
```

If no pulse arrived during the run, the very first line of the summary prints a missing-pulse warning. The summary also reports metric group arrival rates, raw pulse confidence/stability, FPS, frame size, validation status timeline, SDK errors, breathe-vs-hold separation, reading delay, breath & face weak-signal time, and flagged judgements.

## Set up the Presage API key for Live Camera mode

The app reads the API key only once at start in the Electron main process. It never prints the key, writes it to a file, commits it, or sends it to the window.

1. Get your API key from the Presage Developer Portal (`https://physiology.presagetech.com/`).
2. Store the key in your macOS Keychain under the name `presage-api-key`. Run this command and paste your key at the hidden prompt:

```sh
security add-generic-password -U -a "$USER" -s "presage-api-key" -w
```

3. Start Play Dead:

```sh
pnpm start
```

4. On the consent screen, confirm that the status line says the key was found in macOS Keychain.
5. Sit in even front light so your face and upper chest are visible to the camera.
6. Click **Consent & Start with Camera**. Allow macOS camera permission if prompted.
7. Wait for Light, Distance, Stillness and Your Calm Baseline to turn green. The first stable pulse can take several seconds.
8. Press `Enter` or click **Lie Down in the Snow**.
9. Press `Esc` or click **Stop Camera** at any time to stop the camera immediately.

## Play in Simulated mode (no camera)

Click **Play Simulated (No Camera)** on the consent screen. The screen always shows a yellow `SIMULATED` badge.

| Key | Action |
| --- | --- |
| Hold `Space` or `H` | Hold breath (release to exhale steam) |
| `B` | Blink |
| `S` | Smile |
| `T` | Talk |
| `ArrowUp` / `ArrowDown` | Raise or lower target pulse |
| `C` | Toggle chest-not-visible (tests face-only judging while chest is lost) |
| `Q` | Toggle weak signal (pauses judging) |
| `M` | Toggle motion warning during start check |
| `1` / `2` / `3` | Practise first sniff / heartbeat check / second sniff (keeps baseline & tune log) |
| `R` | Instant retry |
| `Esc` | Stop session and return to consent screen |

## Privacy, consent, and data handling

- **Camera off by default:** The camera never opens at app start. The camera indicator light turns on only after you click **Consent & Start with Camera**.
- **One press to stop:** Press `Esc`, click **Stop Camera**, or close the window to stop and release the camera at once.
- **No camera image on screen:** The game shows the valley and the animals. It never saves camera pictures.
- **SDK telemetry is off:** Play Dead passes `enableTelemetry: false` to `@smartspectra/node-sdk`. The SDK starts no telemetry session and sends no diagnostic or readiness reports.
- **What the SDK still sends:** When a live camera session starts, SmartSpectra contacts Presage servers over TLS to validate the API key and subscription. All vital-sign computation runs on your Mac. No raw video and no measured vitals leave your Mac.
- **Not a medical device:** Play Dead is for entertainment and general wellness only. It makes no medical claims. Do not play if holding your breath is not safe for you. Stop whenever you want.

## Repository layout

- `src/signal/` — Unified `SignalFrame` contract, SmartSpectra protobuf mapper, and keyboard simulated source
- `src/game/` — Start check, bear and vulture rules
- `src/main/` — Electron main process, macOS Keychain reader, SmartSpectra SDK bridge, and preload bridge
- `src/scene/` — River valley, bear and bird rigs, footprints, winter clothes and felt fallback
- `src/audio/` — Procedural Web Audio sound engine (can be muted)
- `src/renderer/` — Electron window HTML, CSS, and main loop
- `licenses/` — Third-party license texts and attribution notices
- `test/` — Automated unit tests (`node:test`)
- `ASSETS.md` — Full list of own procedural assets, third-party textures, and dependencies
- `HANDOFF.md` — Current project state

## Snowy valley preview (`--scene valley`)

Generate the local spruce GLBs (kept out of git under `assets/own/`) and run muted:

```sh
pnpm run build:valley-trees -- --treegen-dir /path/to/ProcThreeTree
pnpm run start:valley
```

Keys in `--scene valley`: `1` wide river view, `2` 3 m down over the snow clearing, `3` lying on back looking up, `4` 8-second sweep from `wide` to `down`.

## Credits and third-party notices

- **Sierra Water by Rehan** ([patch.gg/rehan/sierra-water](https://patch.gg/rehan/sierra-water)): river surface atlas, boulder wake map, oblique planar reflection, depth refraction, Fresnel, and optical scatter adapted to Three.js `0.175.0` and a winter valley in `src/scene/valley-water.mjs`, plus `assets/valley/froth.webp`. Code under MIT (`licenses/sierra-water-MIT.txt`); original art/textures under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (`licenses/sierra-water-CC-BY-4.0.txt`, `licenses/sierra-water-CREDITS.md`).
- **TreeGen Studio (`SamG-Coder/ProcThreeTree`)** ([github.com/SamG-Coder/ProcThreeTree](https://github.com/SamG-Coder/ProcThreeTree)): MIT (`licenses/treegen-studio-MIT.txt`). Used via `scripts/build-valley-trees.mjs` on Three.js `0.175.0` to export natural Blue Spruce, Norway Spruce, and White Spruce GLBs; branch-top snow is shaded in `src/scene/valley-trees.mjs`.
- **Poly Haven** ([polyhaven.com/license](https://polyhaven.com/license)): CC0 terrain textures (`dry_river_pebbles`, `rock_boulder_dry`, `marble_cliff_05`, `gravelly_sand`) bundled in `assets/valley/`.
