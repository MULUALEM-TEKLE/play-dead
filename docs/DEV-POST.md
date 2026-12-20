---
title: "Play Dead, a bear is listening to your heartbeat"
published: false
tags: devchallenge, presagechallenge
---

*This is a submission for the [Presage SmartSpectra SDK Challenge: Round Two](https://dev.to/challenges/presage-2026-12-09)*

## What I Built

you’re lying in the snow, a bear walks up to you and puts its nose right in your face

all you gotta do is convince it you’re dead

I made a game you can lose by smiling at a bear

![The first sniff, with the hold timer and SIMULATED badge visible](stills/01-bear-sniff.png)

## Demo

<!-- Replace with the live camera demo before publishing. Upload the three local PNGs to DEV and replace their paths. -->
{% youtube REPLACE_WITH_LIVE_VIDEO_ID %}

the 3 screenshots here are from a keyboard run, you’ll see SIMULATED in the corner, the person in the setup screen is a drawing in that mode

![The bald eagle coming in to land after the bear leaves, simulated round](stills/02-touchdown.png)

## Code

[Play Dead on GitHub](REPLACE_WITH_PUBLIC_REPO_URL)

clone the repo, run `pnpm install` then `pnpm start`. I’ve played on an Apple silicon Mac. The SDK also ships for Windows x64 and Linux x64 or ARM64

for live play, copy `.env.example` to `.env` next to `package.json`, add your own [Presage key](https://physiology.presagetech.com/) after `PRESAGE_API_KEY=` and restart. On macOS the game checks Keychain for `presage-api-key` first

[How it works / set your key][howto]

[howto]: https://github.com/MULUALEM-TEKLE/play-dead#set-your-key

or pick Play Simulated, hold Space when the bear sniffs and tap B twice when the eagle looks at you if you wanna see what happens

## How It Responds to Human Signals

I’m using the SmartSpectra Node SDK in Electron, I get the breathing, cardio and face readings in the main process and pass the game the bits it needs

the first thing I had to figure out was what to do with a heartbeat that’s already a bit late

the pulse you see is a 12 second average, so by the time you see it go up the thing that scared you might be long gone

so I gave the bear time to listen

it puts its ear on your chest, if you’re around your calm reading it loses interest faster, stay 15 bpm or more above it for 3 seconds and it catches you

for the sniffs I use how much your chest is moving, I give you a little time for the last breath to clear before I start counting

and if you talk you’ll get a shh, that’s mouth movement from the camera, I don’t use the mic

a smile can give you away too, talking can only cost you the round after a warning if the extra calibration could tell talking from sitting quietly

I check the signal for each part separately, if I can see your face but not your chest I can still catch a smile, I can’t judge the breath hold

and if I don’t get a steady pulse I don’t fill in a number, after 45 seconds you can choose to play without the heartbeat check counting against you

![One blink forgiven during the first eagle inspection, simulated round](stills/03-inspection.png)

## Prize Categories

Best Game or Interactive Experience

my favorite part is when you finally get the bear to leave and the eagle lands

you get one blink for free, blink again during the same stare and it pecks the screen

and if you get away with it, it turns around to check with the other eye

I built the animals from Meshy Pro models, rigged and animated them in Blender and put the whole thing together in Three.js

the river is adapted from [Sierra Water by Rehan](https://patch.gg/rehan/sierra-water), I changed it for the snowy valley, [CC BY 4.0 artwork](https://creativecommons.org/licenses/by/4.0/)

also used [TreeGen Studio](https://github.com/SamG-Coder/ProcThreeTree), [Poly Haven](https://polyhaven.com/) textures and ElevenLabs sound effects through fal, the full credits are in the repo

## Consent and Data Handling

the camera starts off, live play is 18+ and you have to confirm you’re okay with the camera and measurement sharing before you start

play alone in frame, if holding your breath is uncomfortable use Space in simulated mode and breathe normally

you can see yourself while lining up, when you turn on Show me or when the game helps you get back in frame, Esc stops the camera even on the results screen

the pictures and face points stay on your device, normal play keeps readings in memory until you quit, the game remembers your volume

your local key stays in `.env` or Keychain until you remove it, each live start uses credits and the SDK contacts Presage with your key and device info to check access and get model metadata

I turned off SDK telemetry, Presage still gets usage records and derived measurements like pulse and breathing rate

their [SDK privacy policy](https://presagetech.com/legal/privacy-policy) says they send measurements to Anthropic for automatic AI Insights, you can’t turn that off in live mode, I don’t send prompts or use the analysis in the game

Presage processes that data in the US, they keep the requests and results while your account is active and delete them within 60 days of closing it, usage logs can last a year

the README covers longer security retention and exceptions, you can ask [Presage](mailto:support@presagetech.com) to delete your data

there’s also a separate tune mode for testing, it saves readings and diagnostics locally in `_/tune/` until you delete the files, no pictures or keys

if you just wanna try it without sharing measurements, simulated mode skips the camera and the live SDK session altogether
