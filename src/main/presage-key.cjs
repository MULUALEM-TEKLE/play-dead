'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const { readPresageApiKeyFromKeychain } = require('./keychain.cjs');

// Main process only. Parse the file locally so secrets and unrelated settings
// never become environment variables inherited by child processes.
function loadPresageKey({
  forceSimulated = false,
  root = path.resolve(__dirname, '..', '..'),
  platform = process.platform,
  readKeychain = readPresageApiKeyFromKeychain,
} = {}) {
  if (!forceSimulated) {
    if (platform === 'darwin') {
      const key = readKeychain()?.trim();
      if (key) return { key, source: 'keychain' };
    }
    try {
      const file = fs.readFileSync(path.join(root, '.env'), 'utf8');
      const key = parseEnv(file.replace(/^\uFEFF/, '')).PRESAGE_API_KEY?.trim();
      if (key) return { key, source: 'file' };
    } catch {
      // Missing or unreadable file. Parser errors may contain private text.
    }
  }
  return { key: null, source: null };
}

module.exports = { loadPresageKey };
