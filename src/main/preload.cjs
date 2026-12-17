'use strict';

/**
 * Context-isolated Electron preload bridge for Play Dead.
 * Exposes ONLY sanitized signal events, camera start/stop controls, and
 * tune-mode numeric logging (active only when started with --tune).
 * Never exposes the Presage API key or raw camera video frames.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('playDeadApi', Object.freeze({
  visit: () => ipcRenderer.invoke('playdead:visit'),
  getBootConfig: () => ipcRenderer.invoke('playdead:getBootConfig'),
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
  onCameraState: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('playdead:cameraState', handler);
    return () => ipcRenderer.removeListener('playdead:cameraState', handler);
  },
}));
