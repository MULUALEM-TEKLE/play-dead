# Play Dead

You’re lying in the snow. A bear sniffs your face, listens for a heartbeat and finally walks away. Then a bald eagle lands for a second opinion. Play Dead is a short first-person game for desktop. Presage SmartSpectra turns your camera into the controller, or you can play the whole round with the keyboard.

![The bear leans down for a sniff in simulated mode](docs/stills/01-bear-sniff.png)

## Run it

Use an Apple silicon Mac, Git, Node.js 22 and pnpm 11. The repository includes both animals and the sound effects. You need internet access to install packages and for live play. Use the HTTPS clone URL of this repository in place of `<repo-url>`.

```sh
git clone <repo-url> play-dead
cd play-dead
pnpm install
pnpm start
```

Choose **Play Simulated (No Camera)**. You can play without an account, key or camera. If there’s no key, the camera button stays disabled. To skip even the Keychain lookup and mute the game, run `PLAY_DEAD_NO_KEYCHAIN=1 pnpm start --mute-audio`. Run `pnpm test` for the automated checks.

## Play a round

1. Wait for **Start Check**. In live mode, sit in even front light with your face and upper chest inside the outline. Breathe normally and keep still. Press **Enter** when the check is ready.
2. Wait for **Hold breath**. The first sniff lasts 5.5 seconds and the second lasts 7. Breathe normally between them. Sustained chest movement after the initial grace period can give you away. In simulation, hold **Space** instead and release it on **Breathe now**.
3. Between sniffs, the bear puts its ear to your chest. A calm pulse drains its interest faster. A rise of at least 15 bpm above your own baseline builds toward a loss over three seconds. The reading averages 12 seconds, so it lags. A sustained smile during inspection can also give you away. Talking triggers a warning. It can cost the round on a repeat only if calibration established reliable talk detection.
4. Keep breathing while the eagle looks at you. One blink is forgiven **per stare**. A second in the same stare gets you caught. The two stares last four and six seconds, with a blink break between them.

A weak face signal pauses judging. If only your chest drops out of frame, breath judging pauses during a sniff, but a clear face can still give you away. Breathe freely during a pause. Missing or stale pulse readings never count against you. After 45 seconds without a baseline you can choose **Play with Breath Only**. If the pulse disappears during the heartbeat check, the bear waits and can finish without it. The eagle still needs a reliable blink signal.

**Use simulated mode if breath holds might be unsafe or uncomfortable.** Stop whenever you need to. This is a game for entertainment only.

| Control | Action |
| --- | --- |
| Enter / R | Start when ready / retry with the same baseline |
| 1 / 2 / 3 | Practise first sniff / heartbeat check / second sniff once ready |
| V | Toggle the corner mirror in play |
| Esc | Stop the session and return to the choice screen |
| Space / B / S / T | Simulate a breath hold / blink / smile / talking |
| ↑ / ↓ | Raise or lower the simulated pulse target |
| Q / C / M | Toggle simulated weak signal / missing chest / motion |

The **SIMULATED** badge and drawn silhouette identify keyboard play. For a quick test, press **1** when ready and leave Space up to get caught, then try again with Space held through the cue.

## Live play on macOS (18+)

1. Get your own API key and check your credits in the [Presage developer portal](https://physiology.presagetech.com/). Each player uses their own account. There’s no game login.
2. In **Keychain Access**, select the login keychain and create a new password item. Set **Keychain Item Name** to `presage-api-key`, use your local username for **Account Name** and enter the key as the password. Keep it out of source files, commands and screenshots.
3. Restart with `pnpm start`. The game reads the item once in Electron’s main process. macOS may ask for permission to read it. The game never asks you to paste a key into a game window. To remove it, quit and delete the item in Keychain Access. Revoke it in the portal if needed.
4. Read the notice, confirm you’re 18+ and consent to the data processing, then choose **Consent & Start with Camera**. Allow camera access in macOS if prompted. Only play with yourself in frame. **LIVE CAMERA • ON** marks a live session. The camera stays active across results and retries until you choose **Stop Camera**, press **Esc** or quit.

## Privacy and consent

**Camera off at launch.** Keyboard play starts no live SDK session and spends no credits. Live play uses facial movement, chest motion and pulse. The local mirror appears during setup, on request with **Show me**, and for framing help. Video, images and face points stay on the device. Talking is inferred from the face without a microphone.

**What leaves the Mac.** Each live start uses account credits. SmartSpectra authenticates with Presage, checks access and fetches model metadata including `phasic-bp-inference` and `expressions-inference`. Requests include app credentials, device authentication, hashed device identifiers, SDK version and IP address. Usage records include session identifiers, timing and measurement counts. The SDK may cache models locally.

**Technical telemetry is off. AI Insights remain on.** The [SDK privacy policy, sections 3–11](https://presagetech.com/legal/privacy-policy) says the SDK automatically sends derived measurements such as pulse, breathing rate and heart rate variability, with session and request metadata, to Presage in the US. Presage sends measurements to Anthropic for Insights. Play Dead supplies no prompts, ignores the analysis and uses no other AI service during play. Choose simulation to avoid this processing.

**Storage and deletion.** Normal play holds readings in memory and saves no session recordings or signal history. Quit to clear session memory. Volume is saved locally. Optional `pnpm run tune` writes timestamps, signal samples, diagnostic fields and decisions under `_/tune/` until you delete those files. It excludes pictures, face coordinates and keys. Treat these files as private.

For an optional [4K replay](docs/VIDEO.md), `pnpm run record:session` saves live game readings, signal quality and timing under `_/private/` after a completed round. It saves no images or microphone audio. The replay movie under `_/shots/` displays readings. Keep both folders private and delete the files when finished.

Presage keeps Insights requests and responses while your account is active and deletes them within 60 days of account closure. Usage records and logs may last 365 days, security and audit archives seven years, and backups 90 days. De-identified or aggregated data may be kept indefinitely. Legal exceptions apply. Email [Presage support](mailto:support@presagetech.com) for access or deletion. Removing a Keychain item does not delete server records.

## Code and terms

[SDK bridge](src/main/sdk-bridge.cjs) → [signal checks](src/signal/sdk-mapper.mjs) → [round rules](src/game/bear-round.mjs). See [credits and asset licences](docs/CREDITS.md) for the models, sound, scenery and fonts.

The original game code is [MIT licensed](LICENSE). Media and dependencies have separate terms. Play Dead’s terms govern the game. The proprietary SDK is subject to [Presage’s terms](https://presagetech.com/legal/terms-of-service). To the extent permitted by law, Presage disclaims all warranties and liability for its technology. Do not reverse engineer Presage technology or use it for diagnosis or treatment. Direct game questions and requests to the repository maintainer. Keep personal data out of public issues.
