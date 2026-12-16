'use strict';

/**
 * Dry-run check of the macOS Keychain lookup and @smartspectra/node-sdk binding.
 * - Reads `presage-api-key` from Keychain only as a boolean presence check.
 * - Never prints or stores the key.
 * - Constructs a stopped SmartSpectraSDK with enableTelemetry: false.
 * - Never opens the camera and never calls start().
 */

const { readPresageApiKeyFromKeychain } = require('../src/main/keychain.cjs');
const { MainSdkBridge } = require('../src/main/sdk-bridge.cjs');

async function main() {
  const key = readPresageApiKeyFromKeychain();
  const bridge = new MainSdkBridge(key);
  const result = await bridge.verifySdkBindingWithoutCamera();
  await bridge.shutdown();

  console.log(JSON.stringify(result, null, 2));
  if (!result.sdkLoaded || result.telemetryEnabled !== false || result.cameraOpened !== false) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('SDK smoke check failed:', err?.message || err);
  process.exit(1);
});
