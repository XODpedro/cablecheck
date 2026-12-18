'use strict';
// Turns what each system reports about its battery into one plain shape:
//
// {
//   source:     'windows' | 'mac' | 'linux' | 'fake'
//   hasBattery: false on a desktop PC
//   plugged:    true / false / null (unknown)
//   charging:   the battery is filling up right now
//   full:       the system says the battery is full
//   percent:    0-100
//   batteryW:   power going INTO the battery in watts (negative while it drains), null if unknown
//   inputW:     power coming in from the charger, when the system measures it (some Macs), else null
//   adapter:    { watts, volts, amps, name, wireless } when the system knows the charger (Mac, some Linux), else null
//   nowWh, fullWh, designWh: stored energy now, at full charge, and when new
//   cycles:     charge cycles, null if unknown
// }

const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const round = (v, d = 2) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

/** PowerShell 5.1 sometimes writes arrays as { value: [...], Count: n }; a single object may come without an array. */
function list(v) {
  if (v == null) return [];
  if (Array.isArray(v)) return v;
  if (typeof v === 'object' && Array.isArray(v.value) && 'Count' in v) return v.value;
  return [v];
}

const empty = (source) => ({
  source, hasBattery: false, plugged: null, charging: false, full: false, percent: null,
  batteryW: null, inputW: null, adapter: null, nowWh: null, fullWh: null, designWh: null, cycles: null,
});

/* ---------------- Windows ---------------- */
// Input: the JSON our PowerShell loop prints, { status: [...BatteryStatus], full: [...], static: [...], cycles: [...], battery: [...Win32_Battery] }.
// BatteryStatus: ChargeRate / DischargeRate in mW, Voltage in mV, RemainingCapacity in mWh.
function parseWindows(input) {
  const j = typeof input === 'string' ? JSON.parse(input) : input;
  const out = empty('windows');
  const status = list(j && j.status).filter((s) => s && (s.Active !== false));
  const w32 = list(j && j.battery);
  if (!status.length && !w32.length) return out;
  out.hasBattery = true;

  // Some laptops have two batteries: add them up.
  let charge = 0, discharge = 0, rateKnown = false, now = 0, nowKnown = false, plugged = null, charging = false, discharging = false;
  for (const s of status) {
    if (num(s.ChargeRate) != null) { charge += Math.abs(num(s.ChargeRate)); rateKnown = true; }
    if (num(s.DischargeRate) != null) { discharge += Math.abs(num(s.DischargeRate)); rateKnown = true; }
    if (num(s.RemainingCapacity) != null) { now += num(s.RemainingCapacity); nowKnown = true; }
    if (s.PowerOnline != null) plugged = (plugged || false) || !!s.PowerOnline;
    if (s.Charging) charging = true;
    if (s.Discharging) discharging = true;
  }
  const fullC = list(j.full).reduce((a, f) => a + (num(f && f.FullChargedCapacity) || 0), 0);
  const design = list(j.static).reduce((a, f) => a + (num(f && f.DesignedCapacity) || 0), 0);
  const cycles = list(j.cycles).concat(list(j.static)).map((f) => num(f && f.CycleCount)).find((c) => c != null && c > 0);

  // Win32_Battery: BatteryStatus 1 = discharging, 2 = on AC, 3 = fully charged, 6-9 = charging.
  const wb = w32[0] || {};
  const wStatus = num(wb.BatteryStatus);
  if (plugged == null && wStatus != null) plugged = wStatus !== 1 && wStatus !== 4 && wStatus !== 5;
  if (!status.length && wStatus != null) charging = wStatus >= 6 && wStatus <= 9;

  out.plugged = plugged;
  out.charging = charging;
  out.nowWh = nowKnown ? now / 1000 : null;
  out.fullWh = fullC > 0 ? fullC / 1000 : null;
  out.designWh = design > 0 ? design / 1000 : null;
  out.cycles = cycles ?? null;
  out.percent = num(wb.EstimatedChargeRemaining) ?? (out.nowWh != null && out.fullWh ? Math.min(100, Math.round((out.nowWh / out.fullWh) * 100)) : null);
  out.full = wStatus === 3 || (!!plugged && !charging && out.percent != null && out.percent >= 99);
  if (rateKnown) {
    // Discharging wins when both are set: the battery is losing power even though a charger is plugged in.
    if (discharge > 0 && (discharging || !charging)) out.batteryW = -discharge / 1000;
    else out.batteryW = charge / 1000;
  }
  out.batteryW = round(out.batteryW);
  return out;
}

/* ---------------- macOS ---------------- */
// Input: the object from `ioreg -rn AppleSmartBattery -a` (an array with one dictionary), already parsed from plist.
function parseMac(input) {
  const out = empty('mac');
  const b = Array.isArray(input) ? input[0] : input;
  if (!b || typeof b !== 'object') return out;
  out.hasBattery = b.BatteryInstalled !== false;
  out.plugged = b.ExternalConnected != null ? !!b.ExternalConnected : null;
  out.charging = !!b.IsCharging;
  out.full = !!b.FullyCharged;

  const volts = num(b.AppleRawBatteryVoltage) ?? num(b.Voltage); // mV
  const amps = num(b.InstantAmperage) ?? num(b.Amperage); // mA, negative while draining
  if (volts != null && amps != null) out.batteryW = round((volts / 1000) * (amps / 1000));

  // Apple silicon: CurrentCapacity / MaxCapacity are percent, the mAh values are in AppleRaw*.
  const pctMode = num(b.MaxCapacity) === 100 && num(b.AppleRawMaxCapacity) != null;
  const vNom = (num(b.NominalVoltage) ?? volts ?? 11400) / 1000;
  const rawNow = pctMode ? num(b.AppleRawCurrentCapacity) : num(b.CurrentCapacity);
  const rawMax = pctMode ? num(b.AppleRawMaxCapacity) : (num(b.AppleRawMaxCapacity) ?? num(b.MaxCapacity));
  const design = num(b.DesignCapacity);
  out.percent = pctMode ? num(b.CurrentCapacity) : (rawNow != null && rawMax ? Math.round((rawNow / rawMax) * 100) : null);
  if (rawNow != null) out.nowWh = round((rawNow / 1000) * vNom);
  if (rawMax) out.fullWh = round((rawMax / 1000) * vNom);
  if (design) out.designWh = round((design / 1000) * vNom);
  out.cycles = num(b.CycleCount);

  const ad = b.AdapterDetails || (Array.isArray(b.AppleRawAdapterDetails) ? b.AppleRawAdapterDetails[0] : null);
  if (ad && out.plugged !== false && (num(ad.Watts) || ad.Description)) {
    out.adapter = {
      watts: num(ad.Watts),
      volts: num(ad.AdapterVoltage) != null ? num(ad.AdapterVoltage) / 1000 : num(ad.Voltage) != null ? num(ad.Voltage) / 1000 : null,
      amps: num(ad.Current) != null ? num(ad.Current) / 1000 : null,
      name: ad.Name || ad.Description || null,
      wireless: !!ad.IsWireless,
    };
  }
  // Apple silicon also measures what comes in from the charger (mW).
  const pt = b.PowerTelemetryData;
  if (pt && num(pt.SystemPowerIn) != null && out.plugged) out.inputW = round(num(pt.SystemPowerIn) / 1000);
  return out;
}

/* ---------------- Linux ---------------- */
// Input: { name: { file: 'text', ... } } for each folder in /sys/class/power_supply.
// Units there: µW, µA, µV, µWh, µAh.
function parseLinux(supplies) {
  const out = empty('linux');
  const names = Object.keys(supplies || {});
  const bats = names.filter((n) => (supplies[n].type || '').trim() === 'Battery' && (supplies[n].scope || '').trim() !== 'Device');
  const mains = names.filter((n) => ['Mains', 'USB', 'USB_C', 'USB_PD'].includes((supplies[n].type || '').trim()));
  const val = (o, k) => num(o[k] != null ? String(o[k]).trim() : null);

  let plugged = null;
  for (const n of mains) { const on = val(supplies[n], 'online'); if (on != null) plugged = (plugged || false) || on > 0; }

  // USB-C Power Delivery source: what the charger offers (voltage_max × current_max).
  const pd = mains.map((n) => supplies[n]).filter((s) => val(s, 'online') > 0 && val(s, 'voltage_max') && val(s, 'current_max'));
  if (pd.length) {
    const best = pd.map((s) => ({ v: val(s, 'voltage_max') / 1e6, a: val(s, 'current_max') / 1e6 })).sort((x, y) => y.v * y.a - x.v * x.a)[0];
    out.adapter = { watts: round(best.v * best.a, 1), volts: round(best.v), amps: round(best.a), name: 'USB-C', wireless: false };
  }

  if (!bats.length) { out.plugged = plugged; return out; }
  out.hasBattery = true;
  let w = 0, wKnown = false, now = 0, full = 0, design = 0, pctSum = 0, pctN = 0, charging = false, isFull = false, draining = false, cycles = null;
  for (const n of bats) {
    const s = supplies[n];
    const status = (s.status || '').trim();
    const v = val(s, 'voltage_now');
    let p = val(s, 'power_now');
    if (p == null && val(s, 'current_now') != null && v != null) p = (val(s, 'current_now') * v) / 1e6; // µA × µV / 1e6 = µW
    if (p != null) {
      p = Math.abs(p) / 1e6;
      w += status === 'Discharging' ? -p : status === 'Charging' ? p : 0;
      wKnown = true;
    }
    const vNom = (val(s, 'voltage_min_design') ?? v ?? 11.4e6) / 1e6;
    const e = (k) => val(s, 'energy_' + k) ?? (val(s, 'charge_' + k) != null ? val(s, 'charge_' + k) * vNom : null);
    now += e('now') || 0; full += e('full') || 0; design += e('full_design') || 0;
    if (val(s, 'capacity') != null) { pctSum += val(s, 'capacity'); pctN++; }
    if (status === 'Charging') charging = true;
    if (status === 'Full') isFull = true;
    if (status === 'Discharging') draining = true;
    if (val(s, 'cycle_count') > 0) cycles = val(s, 'cycle_count');
  }
  out.plugged = plugged ?? (charging || isFull ? true : draining ? false : null);
  out.charging = charging;
  out.full = isFull && !charging;
  out.batteryW = wKnown ? round(w) : null;
  out.nowWh = now ? round(now / 1e6) : null;
  out.fullWh = full ? round(full / 1e6) : null;
  out.designWh = design ? round(design / 1e6) : null;
  out.percent = pctN ? Math.round(pctSum / pctN) : out.nowWh && out.fullWh ? Math.round((out.nowWh / out.fullWh) * 100) : null;
  out.cycles = cycles;
  return out;
}

module.exports = { parseWindows, parseMac, parseLinux, list, empty };
