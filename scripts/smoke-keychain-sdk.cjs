'use strict';

/**
 * Dry-run check of the app's key lookup and @smartspectra/node-sdk binding.
 * - Reports only whether the lookup found a key.
 * - Never prints or stores the key.
 * - Constructs a stopped SmartSpectraSDK with enableTelemetry: false.
 * - Never opens the camera and never calls start().
 */

const { loadPresageKey } = require('../src/main/presage-key.cjs');
const { MainSdkBridge } = require('../src/main/sdk-bridge.cjs');

async function main() {
  const { key } = loadPresageKey({ forceSimulated: process.env.PLAY_DEAD_NO_KEYCHAIN === '1' });
  const bridge = new MainSdkBridge(key);
  const result = await bridge.verifySdkBindingWithoutCamera();
  await bridge.shutdown();

  console.log(JSON.stringify(result, null, 2));
  if (!result.sdkLoaded || result.telemetryEnabled !== false || result.cameraOpened !== false) {
    process.exit(1);
  }
}

main().catch(() => {
  console.error('SDK smoke check failed.');
  process.exit(1);
});
