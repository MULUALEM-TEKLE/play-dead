/**
 * One small interface for the place around the player.
 *
 * A place builder takes (scene, renderer, sharedUniforms) and returns:
 *   - envGroup                        the root group of the place
 *   - reflection                      cube texture for eyes and wet surfaces
 *   - emitNostrilPuff(origin, dir, k) one cold breath puff (bear or player)
 *   - pawContacts (optional)          four world positions for snow contact shadows
 *   - resetSteam()                    clear all breath puffs
 *   - update(dt, t, camera, focusDist, pixelHeight)
 *   - dispose()
 *
 * The winter clearing of bear-close-env.mjs is the only place today. The
 * river and forest valley can register here later without touching the bear.
 */

import { buildWinterForestEnvironment } from './bear-close-env.mjs';

const PLACES = new Map([
  ['winter-clearing', buildWinterForestEnvironment],
]);

export const DEFAULT_PLACE = 'winter-clearing';

export function registerPlace(name, builder) {
  PLACES.set(name, builder);
}

export function createPlace(name, scene, renderer, sharedUniforms) {
  const builder = PLACES.get(name) || PLACES.get(DEFAULT_PLACE);
  const place = builder(scene, renderer, sharedUniforms);
  for (const key of ['reflection', 'emitNostrilPuff', 'resetSteam', 'update', 'dispose']) {
    if (!place[key]) throw new Error(`Place "${name}" lacks ${key}.`);
  }
  return place;
}
