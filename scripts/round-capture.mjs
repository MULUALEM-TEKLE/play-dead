// Available only in a forced-simulated, muted, non-tune QA window.
import { SoundEngine } from '../src/audio/sound-engine.mjs';
import { ROUND_PHASES as P } from '../src/game/bear-round.mjs';

export function installRoundCapture({ advance, engine, simSource, stage, startSimulated, stepMode }) {
  let frame, lose, events, phases, previous, finished;
  const fps = 30;
  function keys() {
    simSource.setKeyState('Space', engine.isHoldPhase());
    simSource.setKeyState('KeyS', lose && engine.phase === P.SNIFF_2 && engine.phaseElapsed >= 5.84);
  }
  window.roundQA = {
    async measure(fail) {
      lose = fail;
      stepMode(false);
      await startSimulated();
      const frames = [], changes = [], visibility = new Set();
      let prev, phase;
      const next = () => new Promise(resolve => requestAnimationFrame(resolve));
      while (!engine.baseline.ready) await next();
      prev = await next();
      engine.startRound();
      while (engine.phase !== P.RESULT) {
        keys();
        const now = await next();
        visibility.add(document.visibilityState);
        frames.push(now - prev);
        prev = now;
        if (phase !== engine.phase) {
          phase = engine.phase;
          changes.push({ phase, frame: frames.length });
        }
      }
      const sorted = [...frames].sort((a, b) => a - b);
      const ms = frames.reduce((a,b) => a + b, 0);
      return {
        outcome: engine.outcome, visibility: [...visibility],
        window: [innerWidth, innerHeight], drawingBuffer: [stage.canvas.width, stage.canvas.height],
        fur: stage.getDebugInfo().furStats.coats.map(c => [c.coatName, c.strands]),
        count: frames.length, seconds: ms / 1000, fps: frames.length * 1000 / ms,
        p99: sorted[Math.floor(sorted.length * 0.99)], worst: sorted.at(-1),
        over33: frames.filter(t => t > 33).length, changes,
        framesMs: frames.map(ms => +ms.toFixed(2)),
      };
    },
    async prepare(fail) {
      stepMode(true);
      await startSimulated();
      for (let n = 0; n < 210; n++) advance(1 / 60, false);
      if (!engine.baseline.ready) throw new Error('No simulated baseline');
      engine.startRound();
      lose = fail;
      frame = 0;
      finished = 0;
      events = [];
      phases = [];
      previous = null;
    },
    async take(count = 1) {
      for (let i = 0; i < count * 2; i++) {
        keys();
        const cues = advance(1 / 60, i === count * 2 - 1);
        const at = (frame + i / 2) / fps;
        for (const cue of cues) events.push({ at, cue });
        if (previous !== engine.phase) {
          previous = engine.phase;
          phases.push({ at, phase: previous });
        }
        if (engine.phase === P.RESULT) finished++;
      }
      frame += count;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return { frame, done: finished >= 120, phase: engine.phase, metrics: stage.lastMetrics };
    },
    async finish() {
      const audio = await SoundEngine.renderOffline(events, frame / fps);
      const samples = new Int16Array(audio.length * 2);
      let peak = 0;
      for (let c = 0; c < 2; c++) {
        const values = audio.getChannelData(c);
        for (let i = 0; i < values.length; i++) {
          peak = Math.max(peak, Math.abs(values[i]));
          samples[i * 2 + c] = Math.round(32767 * Math.max(-1, Math.min(1, values[i])));
        }
      }
      const bytes = new Uint8Array(samples.buffer);
      let pcm = '';
      for (let i = 0; i < bytes.length; i += 24576) {
        pcm += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)));
      }
      return { fps, frame, phases, events, peak, pcm, outcome: engine.outcome, cause: engine.causeOfLife };
    },
  };
}
