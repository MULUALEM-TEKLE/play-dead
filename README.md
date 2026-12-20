# Play Dead

You’re lying in the snow. A bear sniffs your face, listens for a heartbeat and finally walks away. Then a bald eagle lands for a second opinion. Play Dead is a short first-person game for desktop. Presage SmartSpectra turns your camera into the controller, or you can play the whole round with the keyboard.

![The bear leans down for a sniff in simulated mode](docs/stills/01-bear-sniff.png)

## Run it

Install Git, Node.js 22 or 24 and pnpm 11. Use the native Node.js build for your computer. SmartSpectra 3.5.0 ships for **Apple silicon Macs**, **Windows x64** and **Linux x64 or ARM64** with glibc 2.35 or newer. Windows and Linux have not been tested on hardware for this release.

Open PowerShell on Windows or a terminal on macOS or Linux. The repository includes both animals and the sound effects. You need internet access to install packages and for live play.

```sh
git clone https://github.com/MULUALEM-TEKLE/play-dead.git
cd play-dead
pnpm install
pnpm start
```

Choose **Play Simulated (No Camera)**. You can play without an account, key or camera. The camera button stays disabled until the game finds a key and you consent. To skip all key lookups and mute the game on any platform, run `pnpm run start:muted --force-simulated`. Run `pnpm test` for the automated checks.

[How it works / set your key][howto]

[howto]: https://github.com/MULUALEM-TEKLE/play-dead#set-your-key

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

## Set your key

Live play is for adults (18+) with a camera. Get your own API key and check your credits in the [Presage developer portal](https://physiology.presagetech.com/). Each player uses their own account. There’s no game login.

**Windows and Linux** use a local `.env` file. This also works on macOS when Keychain has no key.

1. Quit the game. From the folder containing `package.json`, make a copy of `.env.example` named `.env`. If you already have a `.env`, edit that file directly.
   - In Windows PowerShell, run `Copy-Item .env.example .env` and then `notepad .env`. Keep the filename exactly `.env`, without a `.txt` extension.
   - On macOS or Linux, run `cp .env.example .env` and `chmod 600 .env`, then open `.env` in a text editor.
2. Paste your key after the equals sign in `PRESAGE_API_KEY=` and save. The file is plain text and Git ignores it. Keep the example empty. Never share the file or put your key in a command, screenshot or issue.
3. Restart with `pnpm start`. The game reads the key once in Electron’s main process and shows its location on the consent screen. Removing the file or the line removes this local copy. Revoke the key in the portal if needed.

**macOS Keychain takes priority.** If you already use Keychain, no changes are needed. To set it up, open **Keychain Access**, select the login keychain and create a new password item. Use `presage-api-key` for **Keychain Item Name**, your local username for **Account Name** and your key for the password. Restart and allow access if prompted. To switch to `.env`, remove this item and restart.

## Start the camera

Read the notice, confirm you’re 18+ and consent to the data processing, then choose **Consent & Start with Camera**. Allow camera access if prompted. If access is blocked, search Windows Settings for **Camera privacy settings** and allow desktop apps, enable Electron in **System Settings → Privacy & Security → Camera** on macOS, or check device permissions on Linux.

Only play with yourself in frame. **LIVE CAMERA • ON** marks a live session. The camera stays active across results and retries until you choose **Stop Camera**, press **Esc** or quit. Opening the setup guide launches your browser without starting the camera or spending Presage credits.

## Privacy and consent

**Camera off at launch.** Keyboard play starts no live SDK session and spends no credits. Live play uses facial movement, chest motion and pulse. The local mirror appears during setup, on request with **Show me**, and for framing help. Video, images and face points stay on the device. Talking is inferred from the face without a microphone.

**What leaves your device.** Each live start uses account credits. SmartSpectra authenticates with Presage, checks access and fetches model metadata including `phasic-bp-inference` and `expressions-inference`. Requests include app credentials, device authentication, hashed device identifiers, SDK version and IP address. Usage records include session identifiers, timing and measurement counts. The SDK may cache models locally.

**Technical telemetry is off. AI Insights remain on.** The [SDK privacy policy, sections 3–11](https://presagetech.com/legal/privacy-policy) says the SDK automatically sends derived measurements such as pulse, breathing rate and heart rate variability, with session and request metadata, to Presage in the US. Presage sends measurements to Anthropic for Insights. Play Dead supplies no prompts, ignores the analysis and uses no other AI service during play. Choose simulation to avoid this processing.

**Storage and deletion.** Normal play holds readings in memory and saves no session recordings or signal history. Quit to clear session memory. Volume is saved locally. Optional `pnpm run tune` writes timestamps, signal samples, diagnostic fields and decisions under `_/tune/` until you delete those files. It excludes pictures, face coordinates and keys. Treat these files as private.

For an optional [4K replay on macOS](docs/VIDEO.md), `pnpm run record:session` saves live game readings, signal quality and timing under `_/private/` after a completed round. It saves no images or microphone audio. The replay movie under `_/shots/` displays readings. Keep both folders private and delete the files when finished.

Presage keeps Insights requests and responses while your account is active and deletes them within 60 days of account closure. Usage records and logs may last 365 days, security and audit archives seven years, and backups 90 days. De-identified or aggregated data may be kept indefinitely. Legal exceptions apply. Email [Presage support](mailto:support@presagetech.com) for access or deletion. Removing a local key does not delete server records.

## Code and terms

[SDK bridge](src/main/sdk-bridge.cjs) → [signal checks](src/signal/sdk-mapper.mjs) → [round rules](src/game/bear-round.mjs). See [credits and asset licences](docs/CREDITS.md) for the models, sound, scenery and fonts.

The original game code is [MIT licensed](LICENSE). Media and dependencies have separate terms. Play Dead’s terms govern the game. The proprietary SDK is subject to [Presage’s terms](https://presagetech.com/legal/terms-of-service). To the extent permitted by law, Presage disclaims all warranties and liability for its technology. Do not reverse engineer Presage technology or use it for diagnosis or treatment. Direct game questions and requests to the repository maintainer. Keep personal data out of public issues.
