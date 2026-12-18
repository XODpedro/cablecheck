'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (ch) => (cb) => { const f = (_e, d) => cb(d); ipcRenderer.on(ch, f); return () => ipcRenderer.removeListener(ch, f); };

contextBridge.exposeInMainWorld('cc', {
  meta: () => ipcRenderer.invoke('app:meta'),
  start: (ratedW) => ipcRenderer.invoke('test:start', ratedW),
  cancel: () => ipcRenderer.invoke('test:cancel'),
  copy: (text) => ipcRenderer.invoke('clip:write', text),
  openUrl: (u) => ipcRenderer.invoke('open:url', u),
  onStatus: on('status'),
  onTick: on('test:tick'),
});
