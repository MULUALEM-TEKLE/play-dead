'use strict';

/**
 * Context-isolated Electron preload bridge for Play Dead.
 * Exposes ONLY sanitized signal events, camera start/stop controls, and
 * tune-mode numeric logging (active only when started with --tune).
 * Never exposes the Presage API key. Camera pictures reach the page only as
 * small mirror frames for setup, framing help or "Show me"; they are drawn, never stored.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('playDeadApi', Object.freeze({
  visit: () => ipcRenderer.invoke('playdead:visit'),
  getBootConfig: () => ipcRenderer.invoke('playdead:getBootConfig'),
  saveSession: data => ipcRenderer.invoke('playdead:saveSession', data),
  loadSession: () => ipcRenderer.invoke('playdead:loadSession'),
  startLiveCamera: () => ipcRenderer.invoke('playdead:startLiveCamera'),
  stopLiveCamera: () => ipcRenderer.invoke('playdead:stopLiveCamera'),
  startTuneRun: (source) => ipcRenderer.invoke('playdead:startTuneRun', source),
  writeTuneRecord: (record) => ipcRenderer.send('playdead:writeTuneRecord', record),
  endTuneRun: () => ipcRenderer.invoke('playdead:endTuneRun'),
  onSignalFrame: (callback) => {
    const handler = (_event, frame) => callback(frame);
    ipcRenderer.on('playdead:signalFrame', handler);
    return () => ipcRenderer.removeListener('playdead:signalFrame', handler);
  },
  onSdkError: (callback) => {
    const handler = (_event, err) => callback(err);
    ipcRenderer.on('playdead:sdkError', handler);
    return () => ipcRenderer.removeListener('playdead:sdkError', handler);
  },
  setMirror: (on) => ipcRenderer.send('playdead:setMirror', Boolean(on)),
  onMirrorFrame: (callback) => {
    const handler = (_event, frame) => callback(frame);
    ipcRenderer.on('playdead:mirrorFrame', handler);
    return () => ipcRenderer.removeListener('playdead:mirrorFrame', handler);
  },
  onCameraState: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('playdead:cameraState', handler);
    return () => ipcRenderer.removeListener('playdead:cameraState', handler);
  },
}));
