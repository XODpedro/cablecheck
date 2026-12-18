'use strict';
const { app, BrowserWindow, ipcMain, clipboard, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Monitor } = require('./battery');
const { report } = require('./battery/verdict');

const BG = '#0d0e0e';
const SECONDS = Number(process.env.CABLECHECK_SECONDS) || 45;
let win = null, monitor = null;

// A short log in the settings folder, to see what happened if the window never shows.
let logFile = null;
function log(...a) {
  try {
    if (!logFile) { logFile = path.join(app.getPath('userData'), 'log.txt'); if (fs.existsSync(logFile) && fs.statSync(logFile).size > 200_000) fs.rmSync(logFile); }
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.appendFileSync(logFile, `${new Date().toISOString()} [${process.pid}] ${a.map((x) => (x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`);
  } catch {}
}
process.on('uncaughtException', (e) => log('uncaught', e));
process.on('unhandledRejection', (e) => log('unhandled', e));

// One copy at a time: opening Cable Check again brings the open window back.
const firstCopy = app.requestSingleInstanceLock();
log('start', { version: app.getVersion(), firstCopy, platform: process.platform, fake: process.env.CABLECHECK_FAKE || null });
if (!firstCopy) app.quit();
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) { createWindow(); return; }
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
});

function createWindow() {
  const mac = process.platform === 'darwin';
  win = new BrowserWindow({
    width: 960, height: 760, minWidth: 720, minHeight: 580,
    title: 'Cable Check', backgroundColor: BG, show: false,
    titleBarStyle: mac ? 'hiddenInset' : 'hidden',
    titleBarOverlay: mac ? false : { color: BG, symbolColor: '#8a918f', height: 44 },
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.once('ready-to-show', () => { win.show(); log('window shown'); });
  // On some Windows setups ready-to-show never fires; never leave an invisible window running.
  setTimeout(() => { if (win && !win.isDestroyed() && !win.isVisible()) { log('show fallback'); win.show(); } }, 3000);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => { win = null; });
}
const push = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };

function systemLine() {
  const kind = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[process.platform] || process.platform;
  return `${kind} ${os.release()} · ${os.cpus()[0] ? os.cpus()[0].model.trim() : ''}`.trim();
}

ipcMain.handle('app:meta', () => ({ platform: process.platform, version: app.getVersion(), seconds: SECONDS, fake: !!process.env.CABLECHECK_FAKE, status: monitor ? monitor.status() : null }));
ipcMain.handle('test:start', async (_e, ratedW) => {
  const r = Number(ratedW);
  const res = await monitor.measure({ ratedW: r > 0 && r <= 500 ? r : null, seconds: SECONDS }, (p) => push('test:tick', p));
  if (res && !res.cancelled && !res.error) {
    log('result', { code: res.code, kind: res.kind, metrics: res.metrics });
    res.report = report(res, { version: app.getVersion(), when: new Date().toLocaleString('en-GB'), system: systemLine() });
  }
  return res;
});
ipcMain.handle('test:cancel', () => { monitor.cancel(); return true; });
ipcMain.handle('clip:write', (_e, text) => { clipboard.writeText(String(text).slice(0, 20000)); return true; });
ipcMain.handle('open:url', (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });

// Cable Check never needs the network: switch off Chromium's background downloads too.
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-background-networking');

app.whenReady().then(() => {
  if (!firstCopy) return;
  session.defaultSession.setSpellCheckerEnabled(false);
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  monitor = new Monitor(log);
  monitor.on('reading', (st) => push('status', st));
  monitor.start();
  createWindow();
});
// Closing the window ends Cable Check completely, including the battery reader.
app.on('window-all-closed', () => {
  if (monitor) { try { monitor.stop(); } catch {} }
  app.quit();
  setTimeout(() => app.exit(0), 1500).unref();
});
app.on('before-quit', () => { if (monitor) try { monitor.stop(); } catch {} });
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
