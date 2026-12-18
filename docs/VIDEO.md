# Play Dead · camera shoot and edit

## Record a private round and render it at 4K60

Run these from the project root on the capture Mac with pnpm, FFmpeg, the owned bear and eagle, and the owner's existing Keychain setup.

```sh
pnpm run record:session
pnpm run render:session
```

1. Run the first command for live play. Leave simulated-only environment overrides unset. Read the recording notice and the live privacy terms. Live play uses credits and Presage's automatic AI Insights processing. The camera stays off until you consent. Check for **RECORDING SIGNALS**, finish Start Check, press Enter and play through the result. Wait for **Private signals saved** before quitting. Esc stops the camera. Recheck starts another take. Practice, retry, a camera error or Esc discards an unfinished take. The limit is 9 minutes 50 seconds from Start Check.
2. Run the second command after the game closes. It replays the newest completed take without the camera or Keychain. To choose an older take, append just its `round-….json` filename. The command waits for the one-minute load to drop below 12. It writes `session-4k.mp4` and `session-720p.mp4` under a new `_/shots/<timestamp>-session/` directory. Both commands mute the speakers. The renderer mixes the game's own stereo audio offline.

The opt-in recording contains game readings, signal quality, pulse packet and blink counters, and relative timing in 60 Hz ticks. It stores no images, face points, microphone sound, SDK messages or keys. Keep `_/private/` local and delete recordings when done. Both that directory and `_/shots/` are ignored by Git. The movie shows the recorded readings. Review before sharing, and label it as an offline replay of a real session. It starts at Start Check, carries the recorded waits and pauses through the verdict and shows **RECORDED SIGNALS • CAMERA OFF**. It cannot show the live mirror.

## Continuous simulated backups

Run `PLAY_DEAD_NO_KEYCHAIN=1 node scripts/render-film.mjs _/shots/my-takes` to record all six takes in a fresh directory, or append one or more routes (`won`, `breath`, `pulse`, `smile`, `weak`, `blink`). Each starts at consent, with **SIMULATED** throughout. Win and blink include the whole valley flight. The shorter takes use the game's built-in practice starts. Weak signal pauses judging and then recovers.

Run `node scripts/check-film.mjs _/shots/my-takes/sim-won` for each filename prefix to check both sizes. It verifies decoded frame hashes and presentation times, audio peak and duration, native dimensions and rate, and compares the badge area against the first frame. The capture also rejects stale frames and clock jumps as it runs.

## Optional live screen recording

**Lead with a live take by the owner alone.** The [official rules](https://dev.to/page/presage-2026-12-09-contest-rules) require the integration and a live Presage signal visibly affecting play. Embed or link the video in the DEV post. Hosting the game is optional. The timing below is an editing target.

## One 15-minute session

Record just the game window at 1080p if possible. Close notifications. Get the key into Keychain before recording and keep account screens, permissions and private files out of the edit. Use normal play, with no tune logs. Leave the microphone off. Check the new consent text and data handling first. Live sessions use credits and share measurements for AI Insights. Only include the mirror and readings you’re comfortable publishing. Keep everyone else out of frame.

Keep **LIVE CAMERA • ON**, the cue and the lower readouts in frame. Press **V** for the small mirror to connect each action to its result. Try to get the cue, action and verdict in one unbroken shot. Only hold your breath if comfortable. Always breathe during a pause. Stop with **Esc** at any time.

| Session clock | Take and trigger | Expected screen | Keep |
| --- | --- | --- | --- |
| 0:00–1:30 | **Start Check.** Show the key-found status without the key, confirm 18+ and consent, then start. Move into the outline, sit still in even light and breathe normally. Expand details. | Camera starts only after consent. Framing checks turn green. Keep the initial waiting state and first real calm pulse. If there’s no pulse after 45 s, show the breath-only offer. Wait for a valid reading before filming the heartbeat test. | 10–14 s |
| 1:30–4:30 | **Win.** Press Enter. Follow both sniff bars (5.5 s and 7 s), breathe normally during the listen and between cues. Blink during the break between the eagle’s 4 s and 6 s stares. | Breath readout changes, bear interest drains, the bear leaves, the eagle lands and flies off. Hold on **Fooled them both**, 2/2 holds and 2/2 stares. Record the whole round, trim travel in the edit. | 25–35 s |
| 4:30–5:30 | **Lose the signal, then recover.** Press **1**. During Get Ready, move close enough to crop your chest for a couple of seconds, keep your face still, then move back. If needed, move out of frame briefly. | **Signal weak — paused**, framing hint and a fresh cue when tracking returns. Chest loss pauses breath judging at a sniff. A clear face can still count. Losing the face pauses the round. This is no loss. | 6–8 s |
| 5:30–6:30 | **Breathe.** Press **1**. Keep breathing normally through Hold Breath, well past the first 2.2 s. Leave your face neutral. | Sustained motion trips the sniff. Keep the bear’s lunge, paw swipe, torn screen and red heartbeat, no gore. **Caught alive** gives the cause “breathed on the bear.” | 7–10 s |
| 6:30–7:30 | **Talk, then smile.** Press **2**. Once the bear listens, say a few words for a second. Let the warning clear, then smile broadly for about a second. Repeat **2** for a clean smile take if needed. | **Shh!** for sustained mouth movement, then “smiled at the bear.” A smile can lose after 0.45 s. In normal play talking alone only warns. | 7–10 s |
| 7:30–9:00 | **High pulse.** Watch for a naturally higher reading after a surprise. Press **2** while it’s elevated, sit still and breathe normally. Keep the baseline and current value legible. Never force a rise. | The 12 s average lags. At least 15 bpm over baseline builds toward a loss over 3 s. Keep a continuous valid reading, slow interest drain and “heart gave you away.” A missing reading or short spike is not a loss. | 8–12 s |
| 9:00–11:00 | **Blink twice.** Press **3**, pass the second sniff and wait for the eagle. During one stare, blink, reopen both eyes, then blink again before that stare ends. | “One blink forgiven” after the first. The second in that same stare triggers a peck, cracked lens and “blinked twice at the eagle.” Keep the mirror visible. | 8–10 s |
| 11:00–14:30 | **Pickups.** Repeat the win with **R** or a missing short take with **1**, **2** or **3**. If showing the separate calibrated talk loss, use the procedure below instead. | Retries and practice keep your baseline. Keep the actual result card from each attempt. | 0–6 s |
| 14:30–15:00 | **Stop.** Press Esc and end the recording. | The game returns to consent with the camera off. | 2–3 s |

**Optional calibrated talk loss.** This is a separate live start. Only if you want to create a private diagnostic log, quit, run `pnpm run tune:muted` and consent again. Allow time for Start Check and the 70 s guided warm-up. Stay quiet for calm steps and talk during the talk step. Once ready, press **2**. Speak for a second, pause, then repeat in the same round. If calibration was reliable, the first detection warns and the second can show “talked to the bear.” Keep 6–8 s. If it only warns, use the smile take. Keep paths and logs off screen, then delete the private files under `_/tune/`. Never publish them.

## Edit and backup

Open on the bear almost touching the lens, cut to consent and the live baseline, then alternate the losses with the matching successful cues. End with the eagle flying off and the stop action. A short caption can identify **SmartSpectra → chest motion → bear**, then **blink count → eagle**. Leave real signal delays intact. Keep the live badge visible at every cut. Credit [Sierra Water by Rehan](https://patch.gg/rehan/sierra-water), adapted to a snowy river, [CC BY 4.0 art](https://creativecommons.org/licenses/by/4.0/), in the description.

The backup is `pd-demo-sim/_/shots/2026-12-18-1253-demo-sim/demo-sim.mp4`, a 91.38 s simulated win at 1920 × 1080, 60 fps, with stereo audio. The adjacent `demo-sim-fail.mp4` shows the simulated breath loss in 8.2 s. These are local review files. Keep **SIMULATED** visible. The old opening predates the privacy correction, so skip it and use the new consent screen. The win has the first hold at 0:21, listen at 0:30, landing at 1:04, first stare at 1:10 and victory at 1:29.

If a live loss doesn’t happen, leave it out or add a distinctly labelled **SIMULATED** cutaway. For the high-pulse example in keyboard mode, press **1** when ready, tap ↑ five times, wait about 2.5 seconds and press **2**. Let the display catch up while the bear listens. Never substitute a keyboard result for a live one. A purely simulated cut cannot meet the video requirement.
