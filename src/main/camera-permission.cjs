'use strict';

async function requestCameraPermission(preferences, platform = process.platform) {
  // Linux permissions are enforced by the native camera backend.
  if (platform !== 'darwin' && platform !== 'win32') return true;
  const status = preferences.getMediaAccessStatus('camera');
  if (status === 'denied' || status === 'restricted') return false;
  // Windows has a system-wide desktop app setting and no Electron prompt.
  if (platform === 'win32' || status === 'granted') return true;
  return preferences.askForMediaAccess('camera');
}

module.exports = { requestCameraPermission };
