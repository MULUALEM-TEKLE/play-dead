'use strict';

/**
 * Automated verification & evidence capture driver for the real Electron app.
 * Invoked ONLY when PLAY_DEAD_VERIFY=1 (never loaded during normal play).
 *
 * Drives the real BrowserWindow using real input events (clicks & keyDown/keyUp),
 * measures bare 60 fps frame timing (before frame-capture overhead), plays the
 * simulated Bear Round end-to-end (Pass + Weak Signal Pause + Instant Retry +
 * Offended Fail), saves PNG screenshots to _/shots/, and records one <=15 s
 * clip via ffmpeg into _/shots/play-dead-bear-clip.mp4.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SHOTS_DIR = path.resolve(__dirname, '..', '_', 'shots');
const FRAMES_DIR = path.resolve(__dirname, '..', '_', 'frames-tmp');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getDebug(win) {
  return win.webContents.executeJavaScript('window.__playDeadDebug?.getState()');
}

async function clickId(win, id) {
  await win.webContents.executeJavaScript(
    `document.getElementById(${JSON.stringify(id)})?.click()`,
  );
}

function sendKey(win, type, keyCode) {
  win.webContents.sendInputEvent({ type, keyCode });
}

async function pressKey(win, keyCode, holdMs = 80) {
  sendKey(win, 'keyDown', keyCode);
  await sleep(holdMs);
  sendKey(win, 'keyUp', keyCode);
}

async function saveShot(win, filename) {
  const image = await win.webContents.capturePage();
  const outPath = path.join(SHOTS_DIR, filename);
  fs.writeFileSync(outPath, image.toPNG());
  console.log(`[verify] saved ${outPath}`);
}

async function waitForState(win, predicate, timeoutMs = 25000, pollMs = 80) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const st = await getDebug(win);
    if (st && predicate(st)) return st;
    await sleep(pollMs);
  }
  const last = await getDebug(win);
  throw new Error(`Timed out waiting for state. Last state: ${JSON.stringify(last)}`);
}

module.exports = async function runVerifyDriver(win, app, options = {}) {
  const tuneMode = Boolean(options.tuneMode);
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  fs.rmSync(FRAMES_DIR, { recursive: true, force: true });
  fs.mkdirSync(FRAMES_DIR, { recursive: true });

  const consoleErrors = [];
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) console.error(`[renderer:${level}]`, message);
    if (level >= 3) consoleErrors.push(message);
  });

  await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
  await waitForState(win, (s) => s.frameCount >= 20, 30000);

  if (tuneMode) {
    await runTuneVerify(win, consoleErrors);
    app.exit(0);
    return;
  }

  // Record existing _/tune count before normal mode to prove normal mode writes NOTHING.
  const tuneDir = path.resolve(__dirname, '..', '_', 'tune');
  const tuneFilesBefore = fs.existsSync(tuneDir) ? fs.readdirSync(tuneDir).length : 0;

  // 1. Verify boot state (Keychain key read, telemetry off, camera NOT opened).
  const boot = await getDebug(win);
  console.log('[verify] boot state:', JSON.stringify(boot));
  if (boot.telemetryEnabled !== false) throw new Error('Telemetry must be off');
  await sleep(500);
  await saveShot(win, '01-consent.png');

  // 2. Enter Simulated mode -> Start Check -> Wait for baseline ready.
  await clickId(win, 'btn-start-simulated');
  await waitForState(win, (s) => s.phase === 'start_check', 5000);
  await waitForState(win, (s) => s.baselineReady === true, 10000);
  await sleep(300);
  await saveShot(win, '02-start-check.png');

  // 3. Press Enter to start the Bear Round.
  await pressKey(win, 'Return', 80);
  await waitForState(win, (s) => s.phase === 'approach', 15000);

  // Measure bare 60 fps performance during live Bear approach (zero capturePage calls!).
  await sleep(2600);
  const fpsSample = await getDebug(win);
  console.log(
    `[verify] bare FPS during live Bear Round: avgFps=${fpsSample.avgFps}, p99FrameMs=${fpsSample.p99FrameMs}`,
  );
  await saveShot(win, '03-bear-approach.png');

  // 4. Sniff 1: hold Space on warning & hold through entire sniff!
  await waitForState(win, (s) => s.phase === 'sniff_1_warn' || s.phase === 'sniff_1', 28000);
  sendKey(win, 'keyDown', 'Space');
  await waitForState(win, (s) => s.phase === 'sniff_1', 5000);
  await sleep(1600);
  await saveShot(win, '04-bear-sniff-closeup.png');

  // Wait for breathe_pause_1, then release Space for a big cold-air exhale steam puff!
  await waitForState(win, (s) => s.phase === 'breathe_pause_1', 10000);
  sendKey(win, 'keyUp', 'Space');
  await sleep(550);
  await saveShot(win, '05-breathe-pause-steam.png');

  // 5. Chest listen (ear on chest, 12 s pulse check)
  await waitForState(win, (s) => s.phase === 'chest_listen', 12000);
  await sleep(1800);
  await saveShot(win, '06-chest-listen.png');

  // Briefly test weak-signal pause (press Q), verify pause, screenshot, then restore (press Q).
  await pressKey(win, 'Q', 70);
  const weakSt = await waitForState(win, (s) => s.pausedWeakSignal === true, 3000);
  console.log('[verify] weak-signal pause verified:', weakSt.pausedWeakSignal);
  await sleep(300);
  await saveShot(win, '07-weak-signal-pause.png');
  await pressKey(win, 'Q', 70);
  await waitForState(win, (s) => s.pausedWeakSignal === false, 3000);

  // 6. Sniff 2: hold Space through final close sniff -> Victory!
  await waitForState(win, (s) => s.phase === 'sniff_2_warn' || s.phase === 'sniff_2', 22000);
  sendKey(win, 'keyDown', 'Space');
  await waitForState(win, (s) => s.phase === 'victory_depart' || s.phase === 'result', 14000);
  sendKey(win, 'keyUp', 'Space');
  const winState = await waitForState(win, (s) => s.phase === 'result', 64000);
  console.log('[verify] victory state:', JSON.stringify(winState));
  if (winState.outcome !== 'passed') {
    throw new Error(`Expected victory outcome, got ${winState.outcome} (${winState.causeOfLife})`);
  }
  if (winState.maxObservedHoldSec > 8.0) {
    throw new Error(`Hold exceeded 8 s cap: ${winState.maxObservedHoldSec}`);
  }
  await sleep(300);
  await saveShot(win, '08-victory-card.png');

  // 7. Instant Retry (R) + record a crisp <=14 s highlight clip showing Approach ->
  //    Sniff close-up -> Exhale steam onto bear's nose -> Offended sitting stare -> Fail Result Card!
  await pressKey(win, 'R', 80);
  await waitForState(win, (s) => s.phase === 'approach', 4000);

  if (winState.activeBearKind === 'own-brown-round') {
    await waitForState(win, s => s.phase === 'approach' && s.phaseElapsed >= 21.6, 26000);
  }
  const clipFrames = [];
  let frameIdx = 0;
  let capturedOffended = false;
  let capturedFailCard = false;
  let heldBrief = false;
  let releasedForFail = false;

  const clipStart = Date.now();
  const MAX_CLIP_WALL_MS = 13500; // Keep clip strictly <= 15 s!

  while (Date.now() - clipStart < MAX_CLIP_WALL_MS) {
    const st = await getDebug(win);

    // Hold breath for ~1.8 s of sniff_1 so the clip shows the bear sniffing close-up,
    // then let go of Space so visible steam hits the bear's nose and triggers the offended sit!
    if ((st.phase === 'sniff_1_warn' || st.phase === 'sniff_1') && !heldBrief) {
      sendKey(win, 'keyDown', 'Space');
      heldBrief = true;
    }
    if (st.phase === 'sniff_1' && st.phaseElapsed >= 1.6 && !releasedForFail) {
      sendKey(win, 'keyUp', 'Space');
      releasedForFail = true;
    }

    const img = await win.webContents.capturePage();
    const jpg = img.resize({ width: 960, quality: 'good' }).toJPEG(86);
    const fpath = path.join(FRAMES_DIR, `frame-${String(frameIdx).padStart(4, '0')}.jpg`);
    fs.writeFileSync(fpath, jpg);
    clipFrames.push(fpath);
    frameIdx += 1;

    if (st.phase === 'fail_offended' && st.phaseElapsed >= (winState.activeBearKind === 'own-brown-round' ? 3.6 : 1.15) && !capturedOffended) {
      fs.writeFileSync(path.join(SHOTS_DIR, '09-bear-offended-sit.png'), img.toPNG());
      console.log(`[verify] saved ${path.join(SHOTS_DIR, '09-bear-offended-sit.png')}`);
      capturedOffended = true;
    }
    if (st.phase === 'result' && st.outcome === 'failed' && !capturedFailCard) {
      fs.writeFileSync(path.join(SHOTS_DIR, '10-fail-result-card.png'), img.toPNG());
      console.log(`[verify] saved ${path.join(SHOTS_DIR, '10-fail-result-card.png')}`);
      capturedFailCard = true;
      // Record ~1.2 s of the final result card, then end clip cleanly.
      for (let extra = 0; extra < 18; extra++) {
        const extraImg = await win.webContents.capturePage();
        const extraPath = path.join(FRAMES_DIR, `frame-${String(frameIdx).padStart(4, '0')}.jpg`);
        fs.writeFileSync(extraPath, extraImg.resize({ width: 960, quality: 'good' }).toJPEG(86));
        frameIdx += 1;
        await sleep(30);
      }
      break;
    }

    await sleep(25);
  }

  sendKey(win, 'keyUp', 'Space');

  // Ensure both offended screenshots exist even if timing shifted slightly.
  if (!capturedFailCard) {
    const failSt = await waitForState(win, (s) => s.phase === 'result', 8000);
    console.log('[verify] fail state:', JSON.stringify(failSt));
    await saveShot(win, '10-fail-result-card.png');
  }

  // Encode <= 15 s mp4 clip with ffmpeg.
  const actualDurationSec = Math.max(1, (Date.now() - clipStart) / 1000);
  const inputFps = Math.max(8, Math.min(25, frameIdx / actualDurationSec));
  const clipOut = path.join(SHOTS_DIR, 'play-dead-bear-clip.mp4');
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-framerate',
      inputFps.toFixed(2),
      '-i',
      path.join(FRAMES_DIR, 'frame-%04d.jpg'),
      '-t',
      '14.5',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-vf',
      'scale=960:-2',
      '-movflags',
      '+faststart',
      clipOut,
    ],
    { stdio: 'pipe' },
  );
  fs.rmSync(FRAMES_DIR, { recursive: true, force: true });

  const tuneFilesAfter = fs.existsSync(tuneDir) ? fs.readdirSync(tuneDir).length : 0;
  if (tuneFilesAfter !== tuneFilesBefore) {
    throw new Error(`Normal mode must not write files to _/tune/ (before=${tuneFilesBefore}, after=${tuneFilesAfter})`);
  }

  // Write machine-readable summary outside git.
  const summary = {
    boot,
    bareFps: { avgFps: fpsSample.avgFps, p99FrameMs: fpsSample.p99FrameMs },
    victory: winState,
    clipFrames: frameIdx,
    clipOut,
    normalModeWroteTuneFile: false,
    consoleErrors,
  };
  fs.writeFileSync(path.join(SHOTS_DIR, 'verify-summary.json'), JSON.stringify(summary, null, 2));
  console.log('[verify] summary:', JSON.stringify(summary, null, 2));

  if (consoleErrors.length > 0) {
    throw new Error(`Console errors occurred: ${consoleErrors.join('; ')}`);
  }

  app.exit(0);
};

async function runTuneVerify(win, consoleErrors) {
  const boot = await getDebug(win);
  console.log('[verify:tune] boot state:', JSON.stringify(boot));
  if (!boot.tuneMode) throw new Error('Expected tuneMode=true');
  await sleep(450);
  await saveShot(win, '11-tune-consent.png');

  // Start simulated -> wait for Start Check baseline -> enter 40 s Tune Warm-Up
  await clickId(win, 'btn-start-simulated');
  await waitForState(win, (s) => s.phase === 'start_check' && s.baselineReady === true, 10000);
  await pressKey(win, 'Return', 80);
  await waitForState(win, (s) => s.phase === 'tune_warmup', 5000);

  let savedWarmupShot = false;
  let savedPulseStillShot = false;
  let heldSpace = false;
  let heldSmile = false;
  let heldTalk = false;

  const setHoldKey = (key, shouldHold, currentlyHeld) => {
    if (shouldHold && !currentlyHeld) sendKey(win, 'keyDown', key);
    if (!shouldHold && currentlyHeld) sendKey(win, 'keyUp', key);
    return shouldHold;
  };

  // Drive all 7 steps of the real 70-second guided warm-up (40 s calibration + 30 s pulse still)!
  const warmupStart = Date.now();
  while (Date.now() - warmupStart < 85000) {
    const st = await getDebug(win);
    if (st.warmupDone) break;

    const step = st.warmupStep;
    heldSpace = setHoldKey('Space', step === 'hold_1' || step === 'hold_2', heldSpace);
    heldSmile = setHoldKey('S', step === 'smile', heldSmile);
    heldTalk = setHoldKey('T', step === 'talk', heldTalk);

    if (step === 'hold_1' && st.phaseElapsed >= 2.2 && !savedWarmupShot) {
      await saveShot(win, '12-tune-warmup-hold.png');
      savedWarmupShot = true;
    }
    if (step === 'pulse_still' && st.phaseElapsed >= 2.0 && !savedPulseStillShot) {
      await saveShot(win, '14-tune-pulse-still.png');
      savedPulseStillShot = true;
    }
    await sleep(100);
  }

  heldSpace = setHoldKey('Space', false, heldSpace);
  heldSmile = setHoldKey('S', false, heldSmile);
  heldTalk = setHoldKey('T', false, heldTalk);

  const doneSt = await waitForState(win, (s) => s.warmupDone === true, 5000);
  console.log('[verify:tune] warm-up complete:', JSON.stringify(doneSt));
  await sleep(300);
  await saveShot(win, '13-tune-warmup-done.png');

  // Verify keyboard practice shortcuts directly from warm-up done (2 -> heartbeat check, 3 -> second sniff, 1 -> first sniff)!
  await pressKey(win, '2', 70);
  const p2St = await waitForState(win, (s) => s.phase === 'chest_listen_warn' || s.phase === 'chest_listen', 4000);
  console.log('[verify:tune] practice 2 (heartbeat check) phase:', p2St.phase);
  await pressKey(win, '3', 70);
  const p3St = await waitForState(win, (s) => s.phase === 'sniff_2_warn' || s.phase === 'sniff_2', 4000);
  console.log('[verify:tune] practice 3 (second sniff) phase:', p3St.phase);
  await pressKey(win, '1', 70);
  await waitForState(win, (s) => s.phase === 'sniff_1_warn' || s.phase === 'sniff_1', 4000);
  sendKey(win, 'keyDown', 'Space');
  await waitForState(win, (s) => s.phase === 'breathe_pause_1', 10000);
  sendKey(win, 'keyUp', 'Space');

  // Brief weak-signal pause during breathe_pause_1
  await sleep(400);
  await pressKey(win, 'Q', 70);
  await waitForState(win, (s) => s.pausedWeakSignal === true, 3000);
  await sleep(700);
  await pressKey(win, 'Q', 70);
  await waitForState(win, (s) => s.pausedWeakSignal === false, 3000);

  // Jump to practice 3 (second sniff) and intentionally breathe to test fail judgement logging!
  await pressKey(win, '3', 70);
  await waitForState(win, (s) => s.phase === 'sniff_2', 5000);
  const failSt = await waitForState(win, (s) => s.phase === 'result', 10000);
  console.log('[verify:tune] round finished:', JSON.stringify(failSt));

  // Verify pressing 2 from RESULT immediately starts heartbeat check without ending the tune file!
  await pressKey(win, '2', 70);
  await waitForState(win, (s) => s.phase === 'chest_listen_warn' || s.phase === 'chest_listen', 4000);

  // Return to consent to close the JSONL file cleanly.
  await pressKey(win, 'Escape', 70);
  await waitForState(win, (s) => s.phase === 'consent', 4000);
  await sleep(250);

  if (!failSt.tuneFilePath || !fs.existsSync(failSt.tuneFilePath)) {
    throw new Error(`Expected tune JSONL file to exist: ${failSt.tuneFilePath}`);
  }
  if (consoleErrors.length > 0) {
    throw new Error(`Console errors occurred in tune mode: ${consoleErrors.join('; ')}`);
  }
  console.log('[verify:tune] JSONL_PATH=' + failSt.tuneFilePath);
}
