// Available only in a forced-simulated, muted, non-tune QA window.
import { SoundEngine } from '../src/audio/sound-engine.mjs';
import { ROUND_PHASES as P } from '../src/game/bear-round.mjs';

export function installRoundCapture({ advance, engine, simSource, stage, startSimulated, stopCameraAndReturnToConsent, stepMode }) {
  let frame, lose, events, phases, previous, finished;
  const fps = 30;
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
    simSource.setKeyState('Space', engine.isHoldPhase() && !(lose === 'bear' && engine.phase === P.SNIFF_2 && t > 4.65));
    const blink = (engine.phase === P.STARE_1 || engine.phase === P.STARE_2) &&
      ((t > 1.65 && t < 1.75) || (lose === 'bird' && engine.phase === P.STARE_2 && t > 3 && t < 3.10));
    simSource.setKeyState('KeyB', blink);
  }
  window.roundQA = {
    hasVulture: Boolean(stage.visit),
    returnToConsent: stopCameraAndReturnToConsent,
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
    async prepare(fail) {
      stepMode(true);
      await startSimulated();
      if (engine.phase !== P.START_CHECK) throw new Error('Expected fresh start check');
      lose = fail;
      frame = 0;
      finished = 0;
      events = [];
      phases = [];
      previous = null;
    },
    async take(count = 1) {
      for (let i = 0; i < count * 2; i++) {
        if (!frame && !i && engine.phase !== P.START_CHECK) throw new Error('Start interrupted by '+engine.phase);
        if (engine.phase === P.START_CHECK && engine.baseline.totalCheckSec >= 3.5) {
          if (!engine.baseline.ready) throw new Error('No simulated baseline');
          engine.startRound();
        }
        keys();
        const cues = advance(1 / 60, i === count * 2 - 1);
        const at = (frame + i / 2) / fps;
        for (const cue of cues) events.push({ at, cue });
        if (previous !== engine.phase) {
          previous = engine.phase;
          phases.push({ at, phase: previous });
        }
        if (engine.phase === P.RESULT) finished++;
        if (engine.phase === P.CHEST_LISTEN && engine.phaseElapsed > 14)
          throw new Error('Unexpected simulated pulse wait '+JSON.stringify({ phases,
            ready:engine.baseline.ready, calibrated:engine.baseline.pulseBpm!=null, reading:engine.reading }));
      }
      frame += count;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return { frame, done: finished >= 150, phase: engine.phase, metrics: stage.lastMetrics,
        elapsed:engine.phaseElapsed, outcome:engine.outcome, cause:engine.causeOfLife, holds:engine.holdsSurvived, stares:engine.staresSurvived,
        swipeHit:Boolean(stage.attackSwipe?.hit) };
    },
    async finish(exportPcm = true) {
      const audio = await SoundEngine.renderOffline(events, frame / fps);
      // The bear's steps alone through the same chain, to time each against its contact frame.
      const steps = events.filter(e => e.cue.type === 'step' && e.cue.who !== 'eagle');
      const stem = exportPcm ? await SoundEngine.renderOffline(steps, frame / fps, 48000, { world: false }) : null;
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
      const stemBytes = new Uint8Array(Float32Array.from(stem.getChannelData(0)).buffer);
      let stepsPcm = '';
      for (let i = 0; i < stemBytes.length; i += 24576) {
        stepsPcm += btoa(String.fromCharCode(...stemBytes.subarray(i, i + 24576)));
      }
      return { fps, frame, phases, events, peak, pcm, stepsPcm, outcome: engine.outcome, cause: engine.causeOfLife };
    },
  };
}
