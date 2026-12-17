import { measureActor } from './measure.mjs';
import { createVultureScene } from '../../src/scene/vulture-scene.mjs';

const canvas = document.querySelector('canvas');
let scene;
window.init = async data => {
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  scene = await createVultureScene(canvas, bytes.buffer);
  scene.draw(0);
  return scene.actor.stats;
};
window.still = (view,t,blinkAt) => {
  const info = scene.draw(t,view,blinkAt);
  return { png:canvas.toDataURL(), info };
};
window.frame = (t,blinkAt) => {
  scene.draw(t,'clip',blinkAt);
  return canvas.toDataURL('image/jpeg',0.96);
};
window.play = () => {
  let start = performance.now(), blinkAt = Infinity;
  window.addEventListener('keydown', event => {
    if (event.repeat) return;
    const t = ((performance.now()-start)/1000)%12;
    if (event.key === ' ' && t >= 3 && t <= 8.2 && blinkAt === Infinity) blinkAt = t;
    if (event.key === 'r') { start = performance.now(); blinkAt = Infinity; }
  });
  function next(now) {
    if (now-start >= 12000) {
      start += 12000 * Math.floor((now-start)/12000);
      blinkAt = Infinity;
    }
    const t = Math.max(0,(now-start)/1000);
    scene.draw(t,'clip',blinkAt);
    requestAnimationFrame(next);
  }
  requestAnimationFrame(next);
};
window.benchmark = async () => {
  const raf = () => new Promise(resolve => requestAnimationFrame(resolve));
  let now = await raf(), start = now, visible = true;
  while (now-start < 1500) {
    scene.draw((now-start)/1000);
    now = await raf();
  }
  start = now;
  const timings = [];
  while (now-start < 12000) {
    visible &&= document.visibilityState === 'visible';
    scene.draw((now-start)/1000);
    const after = await raf();
    timings.push(after-now);
    now = after;
  }
  timings.sort((a,b)=>a-b);
  return { visible, size:canvas.width+'x'+canvas.height, frames:timings.length,
    fps:1000*timings.length/(now-start), p99:timings[Math.floor(timings.length*0.99)],
    longest:timings.at(-1), over33:timings.filter(t=>t>33).length };
};
window.measure = () => measureActor(scene.actor);
window.dispose = () => scene.dispose();
