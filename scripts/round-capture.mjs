// Available only in a forced-simulated, muted, non-tune QA window.
import { SoundEngine, loadSoundBank } from '../src/audio/sound-engine.mjs';
import { ROUND_PHASES as P } from '../src/game/bear-round.mjs';

export function installRoundCapture({ advance, engine, simSource, stage, startSimulated, startReplay, stopCameraAndReturnToConsent, stepMode }) {
  let frame, lose, events, phases, previous, finished, startTime;
  let fps = 30, consentFrames = 0;
  let weakTicks = 0;
  const practice = { breath: 3, pulse: 2, smile: 1, weak: 1 };
  // Freeze before the first RAF. A slow host must not add idle time to a take.
  stepMode(true);
  // A visible QA window may receive focus during its long recording.
  // Only the driver should press game keys. Keep system shortcuts available.
  for (const type of ['keydown', 'keyup', 'click']) {
    window.addEventListener(type, event => {
      if (!event.metaKey) event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }
  function keys() {
    const t = engine.phaseElapsed;
    const release = (lose === 'bear' || lose === 'breath') && engine.phase === P.SNIFF_2 && t > 4.65;
    simSource.setKeyState('Space', engine.isHoldPhase() && !release);
    simSource.setKeyState('KeyS', lose === 'smile' && engine.phase === P.SNIFF_1 && t >= 2.1);
    if (lose === 'pulse' && engine.phase === P.CHEST_LISTEN_WARN) simSource.setTargetPulse(104);
    if (lose === 'weak') {
      const pause = engine.phase === P.SNIFF_1_WARN && t >= 0.95 && weakTicks < 180;
      if (pause) weakTicks++;
      simSource.setChestMissing(pause);
    }
    const blink = (engine.phase === P.STARE_1 || engine.phase === P.STARE_2) &&
      ((t > 1.65 && t < 1.75) || (lose === 'bird' && engine.phase === P.STARE_2 && t > 3 && t < 3.10) ||
        (lose === 'blink' && engine.phase === P.STARE_1 && t > 3 && t < 3.10));
    simSource.setKeyState('KeyB', blink);
  }
  window.roundQA = {
    hasVulture: Boolean(stage.visit),
    returnToConsent: stopCameraAndReturnToConsent,
    async comparePaws() {
      // Keep the same lens and player eye at both marks. Look just above
      // the trail and clear the jacket so the feet stay in frame.
      stage.camera.position.set(-0.135, 0.223, 1.206);
      stage.camera.lookAt(0, 0.40, -0.5);
      stage.jacket.visible = false;
      stage.env.draw(stage.time, null, false);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return stage.sharedUniforms.uSnowSkin.value.toArray();
    },
    async measure(fail) {
      lose = fail;
      stepMode(false);
      await startSimulated();
      const frames = [], changes = [], visibility = new Set();
      let prev, phase;
      const next = () => new Promise(resolve => requestAnimationFrame(resolve));
      const programs = stage.renderer.info.programs.length;
      prev = await next();
      while (engine.phase !== P.RESULT || changes.at(-1)?.phase !== P.RESULT ||
          frames.length - changes.at(-1).frame < 180) {
        if (engine.phase === P.START_CHECK && engine.baseline.ready && engine.baseline.totalCheckSec >= 3.5)
          engine.startRound();
        keys();
        const now = await next();
        if (engine.pausedWeakSignal || engine.phase === P.CONSENT || now - prev > 5000 ||
            frames.length > 180 * 240) throw new Error('Interrupted QA run in '+engine.phase);
        visibility.add(document.visibilityState);
        frames.push(now - prev);
        prev = now;
        if (phase !== engine.phase) {
          phase = engine.phase;
          const {calls,triangles} = stage.renderer.info.render;
          changes.push({ phase, frame: frames.length, calls, triangles, programs:stage.renderer.info.programs.length });
        }
      }
      const sorted = [...frames].sort((a, b) => a - b);
      const ms = frames.reduce((a,b) => a + b, 0);
      return {
        outcome: engine.outcome, visibility: [...visibility],
        window: [innerWidth, innerHeight], drawingBuffer: [stage.canvas.width, stage.canvas.height],
        fur: stage.getDebugInfo().furStats.coats.map(c => [c.coatName, c.strands]),
        programs, count: frames.length, seconds: ms / 1000, fps: frames.length * 1000 / ms,
        p99: sorted[Math.floor(sorted.length * 0.99)], worst: sorted.at(-1),
        over33: frames.filter(t => t > 33).length, changes,
        framesMs: frames.map(ms => +ms.toFixed(2)),
      };
    },
    async prepare(fail, demo = false) {
      stepMode(true);
      await loadSoundBank();
      fps = demo ? 60 : 30;
      consentFrames = demo ? 4 * fps : 0;
      if (demo) {
        if (engine.phase !== P.CONSENT) throw new Error('Demo must start at consent');
        // Keep the game's actual badge above every card, including consent.
        document.body.append(document.getElementById('mode-badge'));
        if (fail === 'replay') await startReplay();
      } else {
        await startSimulated();
      }
      lose = fail;
      frame = 0;
      startTime = stage.time;
      weakTicks = 0;
      finished = 0;
      events = [];
      phases = [];
      previous = null;
    },
    async take(count = 1) {
      const ticks = 60 / fps;
      for (let i = 0; i < count * ticks; i++) {
        const index = frame + i / ticks;
        if (lose !== 'replay' && index === consentFrames) {
          if (consentFrames) await startSimulated();
          if (engine.phase !== P.START_CHECK) throw new Error('Start interrupted by '+engine.phase);
        }
        if (lose !== 'replay' && engine.phase === P.START_CHECK && engine.baseline.totalCheckSec >= (consentFrames ? 4 : 3.5)) {
          if (!engine.baseline.ready) throw new Error('No simulated baseline');
          if (practice[lose]) engine.jumpToPracticePart(practice[lose]);
          else engine.startRound();
        }
        if (lose !== 'replay') keys();
        const cues = advance(1 / 60, i === count * ticks - 1);
        const at = index / fps;
        for (const cue of cues) events.push({ at, cue });
        if (previous !== engine.phase) {
          previous = engine.phase;
          phases.push({ at, phase: previous });
        }
        if (engine.phase === P.RESULT) finished++;
        if (lose !== 'replay' && engine.phase === P.CHEST_LISTEN && engine.phaseElapsed > 14)
          throw new Error('Unexpected simulated pulse wait '+JSON.stringify({ phases,
            ready:engine.baseline.ready, calibrated:engine.baseline.pulseBpm!=null, reading:engine.reading }));
      }
      frame += count;
      if (consentFrames) {
        // The caught card and red overlay fade on the frame clock too.
        for (const animation of document.getAnimations()) {
          if (animation.playState !== 'paused') {
            animation.pause();
            animation.currentTime = 0;
          } else animation.currentTime += 1000 / fps;
        }
      }
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const recovered = lose === 'weak' && engine.phase === P.BREATHE_PAUSE_1 && engine.phaseElapsed >= 2.5;
      return { frame, done: finished >= 150 || recovered, phase: engine.phase, metrics: stage.lastMetrics,
        clock: stage.time - startTime, roundElapsed: engine.roundElapsed, paused: engine.pausedWeakSignal,
        elapsed:engine.phaseElapsed, outcome:engine.outcome, cause:engine.causeOfLife, holds:engine.holdsSurvived, stares:engine.staresSurvived,
        swipeHit:Boolean(stage.attackSwipe?.hit) };
    },
    async finish(exportPcm = true) {
      const seed = 656;
      let s = seed;
      const rand = () => (s = s * 16807 % 2147483647) / 2147483647;
      const audio = await SoundEngine.renderOffline(events, frame / fps, 48000, { rand });
      // The bear's steps alone through the same chain, to time each against its contact frame.
      const steps = events.filter(e => e.cue.type === 'step' && e.cue.who !== 'eagle');
      const stem = exportPcm && !consentFrames ? await SoundEngine.renderOffline(steps, frame / fps, 48000, { world: false }) : null;
      const samples = new Int16Array(audio.length * 2);
      let peak = 0;
      for (let c = 0; c < 2; c++) {
        const values = audio.getChannelData(c);
        for (let i = 0; i < values.length; i++) {
          peak = Math.max(peak, Math.abs(values[i]));
          samples[i * 2 + c] = Math.round(32767 * Math.max(-1, Math.min(1, values[i])));
        }
      }
      if (!exportPcm) return { peak };
      const bytes = new Uint8Array(samples.buffer);
      let pcm = '';
      for (let i = 0; i < bytes.length; i += 24576) {
        pcm += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)));
      }
      const stemBytes = stem ? new Uint8Array(Float32Array.from(stem.getChannelData(0)).buffer) : [];
      let stepsPcm = '';
      for (let i = 0; i < stemBytes.length; i += 24576) {
        stepsPcm += btoa(String.fromCharCode(...stemBytes.subarray(i, i + 24576)));
      }
      return { fps, frame, seed, phases, events, peak, pcm, stepsPcm, outcome: engine.outcome, cause: engine.causeOfLife };
    },
  };
}
