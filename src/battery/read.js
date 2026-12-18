'use strict';
// Reads the battery on each system. No admin rights needed anywhere.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { parseWindows, parseMac, parseLinux, empty } = require('./parse');
const { parsePlist } = require('./plist');

/* ---------------- Windows: one PowerShell that keeps printing a line every 1.5 s ---------------- */
// Starting PowerShell every two seconds would itself use power and processor time, so it runs once.
const PS_LOOP = (parentPid) => `
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$i = 0
while ($true) {
  if (-not (Get-Process -Id ${parentPid} -ErrorAction SilentlyContinue)) { exit }
  if ($i % 20 -eq 0) {
    $full = @(Get-CimInstance -Namespace root\\wmi -ClassName BatteryFullChargedCapacity | Select-Object InstanceName, FullChargedCapacity)
    $static = @(Get-CimInstance -Namespace root\\wmi -ClassName BatteryStaticData | Select-Object InstanceName, DesignedCapacity)
    $cyc = @(Get-CimInstance -Namespace root\\wmi -ClassName BatteryCycleCount | Select-Object InstanceName, CycleCount)
  }
  $status = @(Get-CimInstance -Namespace root\\wmi -ClassName BatteryStatus | Select-Object InstanceName, Active, ChargeRate, DischargeRate, Voltage, PowerOnline, Charging, Discharging, RemainingCapacity)
  $bat = @(Get-CimInstance -ClassName Win32_Battery | Select-Object EstimatedChargeRemaining, BatteryStatus)
  $o = [ordered]@{ status = $status; full = $full; static = $static; cycles = $cyc; battery = $bat }
  [Console]::Out.WriteLine('@@' + (ConvertTo-Json -InputObject $o -Compress -Depth 4))
  [Console]::Out.Flush()
  $i++
  Start-Sleep -Milliseconds 1500
}
`;

function windowsReader(log = () => {}) {
  let child = null, buf = '', latest = null, restarts = 0, stopped = false;
  const encoded = (s) => Buffer.from(s, 'utf16le').toString('base64');
  function start() {
    if (stopped) return;
    child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded(PS_LOOP(process.pid))], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let n;
      while ((n = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, n).trim(); buf = buf.slice(n + 1);
        if (!line.startsWith('@@')) continue;
        try { latest = parseWindows(line.slice(2)); latest._t = Date.now(); restarts = 0; } catch (e) { log('ps parse', e.message, line.slice(0, 300)); }
      }
      if (buf.length > 1e6) buf = '';
    });
    child.stderr.on('data', (d) => log('ps stderr', String(d).slice(0, 300)));
    child.on('error', (e) => log('ps error', e.message));
    child.on('exit', (code) => {
      log('ps exit', code); child = null;
      if (!stopped && restarts++ < 5) setTimeout(start, 1000 * restarts);
    });
  }
  start();
  return {
    read: async () => (latest && Date.now() - latest._t < 15000 ? latest : null),
    stop: () => { stopped = true; if (child) try { child.kill(); } catch {} },
  };
}

/* ---------------- macOS ---------------- */
function macReader(log = () => {}) {
  return {
    read: () => new Promise((resolve) => {
      execFile('/usr/sbin/ioreg', ['-rn', 'AppleSmartBattery', '-a'], { timeout: 5000, maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
        if (err) { log('ioreg', err.message); return resolve(null); }
        if (!String(out).trim()) return resolve(empty('mac')); // Mac without a battery
        try { resolve(parseMac(parsePlist(out))); } catch (e) { log('ioreg parse', e.message); resolve(null); }
      });
    }),
    stop: () => {},
  };
}

/* ---------------- Linux ---------------- */
const SYS = '/sys/class/power_supply';
const FILES = ['type', 'scope', 'online', 'status', 'power_now', 'current_now', 'voltage_now', 'voltage_min_design', 'voltage_max', 'current_max', 'energy_now', 'energy_full', 'energy_full_design', 'charge_now', 'charge_full', 'charge_full_design', 'capacity', 'cycle_count', 'usb_type'];
function readSupplies(root = SYS) {
  const out = {};
  let names = [];
  try { names = fs.readdirSync(root); } catch { return out; }
  for (const n of names) {
    const o = {};
    for (const f of FILES) { try { o[f] = fs.readFileSync(path.join(root, n, f), 'utf8').trim(); } catch {} }
    out[n] = o;
  }
  return out;
}
function linuxReader() {
  return { read: async () => parseLinux(readSupplies()), stop: () => {} };
}

function makeReader(log) {
  if (process.env.CABLECHECK_FAKE) { const f = require('./fake').makeFake(); return { read: async () => f(), stop: () => {} }; }
  if (process.platform === 'win32') return windowsReader(log);
  if (process.platform === 'darwin') return macReader(log);
  return linuxReader();
}

module.exports = { makeReader, readSupplies, PS_LOOP };
