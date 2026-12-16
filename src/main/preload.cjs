'use strict';

/**
 * Context-isolated Electron preload bridge for Play Dead.
 * Exposes ONLY sanitized signal events and camera start/stop controls.
 * Never exposes the Presage API key or raw camera video frames.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('playDeadApi', Object.freeze({
  getBootConfig: () => ipcRenderer.invoke('playdead:getBootConfig'),
  startLiveCamera: () => ipcRenderer.invoke('playdead:startLiveCamera'),
  stopLiveCamera: () => ipcRenderer.invoke('playdead:stopLiveCamera'),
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
