'use strict';

/**
 * Reads the Presage SmartSpectra API key from the macOS Keychain at startup.
 *
 * Security rules:
 * - Only called in the Electron main process at startup.
 * - Never prints, logs, writes to disk, or passes the key to the renderer.
 * - Returns null cleanly when missing or on non-macOS systems.
 */

const { execFileSync } = require('child_process');

const KEYCHAIN_ITEM_NAME = 'presage-api-key';

function tryLookup(args) {
  try {
    const out = execFileSync('/usr/bin/security', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    });
    const trimmed = typeof out === 'string' ? out.trim() : '';
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

function readPresageApiKeyFromKeychain() {
  if (process.platform !== 'darwin') return null;

  // Support standard service (-s), label (-l), or account (-a) lookup.
  const lookups = [
    ['find-generic-password', '-s', KEYCHAIN_ITEM_NAME, '-w'],
    ['find-generic-password', '-l', KEYCHAIN_ITEM_NAME, '-w'],
    ['find-generic-password', '-a', KEYCHAIN_ITEM_NAME, '-w'],
  ];

  for (const args of lookups) {
    const value = tryLookup(args);
    if (value) return value;
  }
  return null;
}

module.exports = {
  KEYCHAIN_ITEM_NAME,
  readPresageApiKeyFromKeychain,
};
