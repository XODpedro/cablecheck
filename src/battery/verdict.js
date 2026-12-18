'use strict';
// Turns ~45 seconds of battery readings into a plain-English answer.

const median = (a) => { const s = a.filter((x) => x != null && Number.isFinite(x)).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const avg = (a) => { const s = a.filter((x) => x != null && Number.isFinite(x)); return s.length ? s.reduce((x, y) => x + y, 0) / s.length : null; };
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const w = (v) => (v == null ? '?' : v >= 10 ? String(Math.round(v)) : String(r1(v)));

const OS_NAME = { windows: 'Windows', linux: 'Linux', mac: 'macOS', fake: 'Windows' };
const HIGH = 80, BUSY = 0.5;

/** What the start screen should say about the current reading. */
function precheck(s) {
  if (!s) return { code: 'nodata' };
  if (!s.hasBattery) return { code: 'nobattery' };
  if (s.plugged === false) return { code: 'unplugged' };
  if (s.full || (s.percent != null && s.percent >= 99 && !s.charging)) return { code: 'full' };
  if (s.plugged && !s.charging && s.batteryW != null && s.batteryW < -0.5) return { code: 'draining' };
  if (s.plugged && !s.charging && s.percent != null && s.percent < 97) return { code: 'held' };
  if (s.percent != null && s.percent > HIGH) return { code: 'high' };
  return { code: 'ready' };
}

/** Typical power a laptop uses for itself, from how busy the processor is (0-1). Rough on purpose. */
const estimateSystemW = (cpu) => 7 + (cpu || 0) * 35;

/**
 * samples:   [{ t: ms, s: reading (see parse.js), cpu: 0-1 }]
 * ratedW:    the watts printed on the charger (from the user), or null
 * baseline:  { w: watts the laptop used on battery just before, cpu } or null
 */
function analyze({ samples, ratedW = null, baseline = null }) {
  const all = (samples || []).filter((x) => x && x.s);
  const last = all.length ? all[all.length - 1].s : null;
  const source = last ? last.source : 'windows';
  const osName = OS_NAME[source] || 'Your system';
  const res = { kind: 'info', code: 'nodata', title: '', text: '', metrics: {}, notes: [], tips: [], health: health(last), source };

  if (!all.length) return Object.assign(res, { title: 'No battery readings', text: 'Cable Check could not read the battery. Try again in a moment.' });
  if (!last.hasBattery) return Object.assign(res, { code: 'nobattery', title: 'No battery found', text: 'This looks like a desktop computer. Cable Check measures the power going into a laptop battery, so it needs a laptop.' });

  const pluggedN = all.filter((x) => x.s.plugged).length;
  if (pluggedN < all.length / 2) return Object.assign(res, { code: 'unplugged', title: 'The charger was not plugged in', text: 'Cable Check needs the charger plugged in for the whole test. Plug it in and try again.' });
  const plugged = all.filter((x) => x.s.plugged);
  if (pluggedN < all.length) res.notes.push({ kind: 'warn', title: 'The charger came loose during the test', text: 'Only the time it was plugged in was counted. A loose plug or a worn cable can do this.' });

  // Skip the first part while charging settles.
  const steady = plugged.length > 6 ? plugged.slice(Math.floor(plugged.length * 0.2)) : plugged;
  const first = plugged[0].s, end = plugged[plugged.length - 1].s;
  const cpu = avg(steady.map((x) => x.cpu));
  let batteryW = median(steady.map((x) => x.s.batteryW));
  const inputW = median(steady.map((x) => x.s.inputW));
  const adapter = end.adapter || first.adapter || null;
  const fullWh = end.fullWh;

  // Some laptops say "charging" but report 0 W: work it out from how fast the battery fills.
  let fromSlope = false;
  const spanH = (plugged[plugged.length - 1].t - plugged[0].t) / 3.6e6;
  if ((batteryW == null || Math.abs(batteryW) < 0.3) && end.charging && spanH > 0) {
    let dWh = null;
    if (first.nowWh != null && end.nowWh != null && end.nowWh !== first.nowWh) dWh = end.nowWh - first.nowWh;
    else if (first.percent != null && end.percent != null && fullWh && end.percent !== first.percent) dWh = ((end.percent - first.percent) / 100) * fullWh;
    if (dWh != null && dWh > 0) { batteryW = dWh / spanH; fromSlope = true; }
  }

  const percent = end.percent;
  const pre = precheck(Object.assign({}, end, { batteryW }));
  res.metrics = { batteryW: r1(batteryW), percentStart: first.percent, percentEnd: percent, cpu: cpu == null ? null : Math.round(cpu * 100) };

  if (pre.code === 'full') {
    return Object.assign(res, { code: 'full', title: 'Your battery is full', text: 'A full battery takes almost no power, so there is nothing to measure. Use the laptop on battery until it is between 20% and 80%, then run the test again.' });
  }
  if (batteryW != null && batteryW < -0.5) {
    Object.assign(res, {
      kind: 'bad', code: 'draining', title: 'Plugged in, but the battery is still going down',
      text: `About ${w(-batteryW)} W is coming out of the battery even though the charger is plugged in. The charger, the cable or the port can't keep up with what this laptop needs.`,
    });
    res.metrics.ratedW = ratedW || null;
    res.metrics.ratedFrom = ratedW ? 'user' : null;
    if (cpu != null && cpu > BUSY) res.notes.push({ kind: 'warn', title: `Your computer was busy during the test (processor at ${Math.round(cpu * 100)}%)`, text: 'Heavy work uses a lot of power. Close heavy apps, games or downloads and test again to see whether the charger keeps up when the laptop is calmer.' });
    res.tips = tipsFor('draining', { ratedW, adapter });
    addAdapterNote(res, adapter);
    return res;
  }
  if (pre.code === 'held' || (!end.charging && (batteryW == null || batteryW < 0.3))) {
    return Object.assign(res, {
      code: 'held', title: `Plugged in, but the battery is not charging`,
      text: `The laptop is holding the battery at ${percent ?? '?'}%. Many laptops do this on purpose to protect the battery (a "charge limit" or "battery care" setting). While it does, Cable Check can't measure the charger. Turn the limit off for a moment, or test when the battery is lower.`,
    });
  }
  if (batteryW == null) {
    return Object.assign(res, { code: 'nodata', title: 'The battery did not report its charging power', text: `${osName} said the laptop is charging, but not how fast, and the battery level did not move during the test. Try a longer test with the battery between 20% and 80%.` });
  }

  // How much the laptop uses for itself while charging.
  let systemW, systemHow, totalW, totalHow;
  if (inputW != null && inputW > 0) {
    totalW = inputW; totalHow = 'measured';
    systemW = Math.max(0, inputW - batteryW); systemHow = 'measured';
  } else {
    if (baseline && baseline.w > 0) {
      systemW = baseline.w + Math.max(0, (cpu || 0) - (baseline.cpu || 0)) * 35; systemHow = 'battery';
    } else { systemW = estimateSystemW(cpu); systemHow = 'estimate'; }
    totalW = batteryW + systemW; totalHow = 'estimate';
  }

  let ratedFrom = ratedW ? 'user' : null;
  let rated = ratedW || null;
  if (!rated && adapter && adapter.watts) { rated = adapter.watts; ratedFrom = 'charger'; }
  const pct = rated ? totalW / rated : null;
  const ratePerH = fullWh ? (batteryW / fullWh) * 100 : null;
  Object.assign(res.metrics, {
    batteryW: r1(batteryW), systemW: r1(systemW), systemHow, totalW: r1(totalW), totalHow,
    ratedW: rated, ratedFrom, pctOfRated: pct == null ? null : Math.round(pct * 100),
    ratePerHour: ratePerH == null ? null : Math.round(ratePerH), minutesToFull: minutesToFull(percent, ratePerH),
    adapter,
  });

  const high = percent != null && percent > HIGH;
  const approx = totalHow === 'estimate' ? 'about ' : '';
  const tw = w(totalW);

  // The verdict.
  const negotiatedLess = adapter && adapter.watts && ratedW && adapter.watts < ratedW * 0.87;
  if (negotiatedLess) {
    const cable3A = adapter.amps != null && adapter.amps <= 3.05 && ratedW > 60;
    Object.assign(res, {
      kind: 'bad', code: 'negotiated',
      title: `Your charger says ${w(ratedW)} W, but it and the cable only agreed on ${w(adapter.watts)} W.`,
      text: cable3A
        ? `The connection is limited to ${r1(adapter.amps)} A. That is the limit of most ordinary USB-C cables, so the cable is probably the bottleneck. A cable rated 100 W or 240 W (5 A) should fix it.`
        : 'The cable, the port or the charger itself is holding the power back. Try another cable first, then another port.',
    });
  } else if (pct == null) {
    const slow = totalW < 15;
    Object.assign(res, {
      kind: slow ? 'warn' : 'info', code: slow ? 'slow-unknown' : 'unknown',
      title: slow ? `Only ${approx}${tw} W is getting in` : `${approx[0] ? 'About' : ''} ${tw} W is getting in`.trim(),
      text: (slow ? 'That is slow for a laptop: most need 30 W or more to charge at a normal speed. ' : '') + 'Pick the number printed on your charger (for example "65 W") to see whether it is giving what it should.',
    });
  } else if (pct >= 0.65) {
    Object.assign(res, {
      kind: 'good', code: 'ok', title: 'Your charger and cable are doing their job',
      text: `${cap(approx)}${tw} W is getting through from a ${w(rated)} W charger (${Math.round(pct * 100)}%). Laptops rarely use every watt a charger offers, so this is normal.`,
    });
  } else if (pct >= 0.45) {
    Object.assign(res, {
      kind: 'warn', code: 'slow', title: `Your charger says ${w(rated)} W, and ${approx}${tw} W is getting through`,
      text: 'That is a bit low. Your laptop may simply not want more right now, or the cable or port is holding it back. Try the tips below to see if it goes up.',
    });
  } else {
    Object.assign(res, {
      kind: 'bad', code: 'bottleneck', title: `Your charger says ${w(rated)} W, but only ${approx}${tw} W is getting through.`,
      text: 'The cable or the port is probably the bottleneck.',
    });
  }
  // Recognisable limits.
  if (!negotiatedLess && rated && rated >= 30 && totalW >= 9 && totalW <= 16.5) {
    res.notes.push({ kind: 'warn', title: 'That looks like plain USB power', text: 'About 15 W is what USB-C gives at 5 V, before fast charging (USB-C Power Delivery) starts. The charger and laptop may not have agreed on fast charging: this often happens with USB-A cables or adapters, or a port without Power Delivery.' });
  } else if (!negotiatedLess && rated && rated >= 90 && totalW >= 50 && totalW <= 63 && res.code !== 'ok') {
    res.notes.push({ kind: 'warn', title: 'That looks like a 60 W cable', text: 'Most USB-C cables carry at most 3 A, which is 60 W at 20 V. Chargers above 60 W need a cable rated for 100 W or 240 W (5 A).' });
  }

  if (high) {
    if (res.kind === 'bad' || res.kind === 'warn') { res.kind = 'warn'; res.text += ' But the battery is above 80%, so this result is not reliable (see below).'; }
    res.notes.unshift({ kind: 'warn', title: `Your battery is at ${percent}%, so the test is not accurate`, text: 'Laptops slow down charging on purpose above about 80% to protect the battery. The result shows less than your charger can do. For a fair test, run it with the battery between 20% and 80%.' });
  }
  if (cpu != null && cpu > BUSY) {
    res.notes.push({ kind: 'warn', title: `Your computer was busy during the test (processor at ${Math.round(cpu * 100)}%)`, text: totalHow === 'estimate' ? 'Its own power use is harder to guess while busy, so the total is less exact. Close heavy apps, games or downloads and try again.' : 'Heavy work takes power away from charging. Close heavy apps and try again for the cleanest result.' });
  }
  if (totalHow === 'estimate') {
    res.notes.push({
      kind: 'info', title: `${osName} only reports the power going into the battery`,
      text: systemHow === 'battery'
        ? `What the laptop uses for itself (${w(systemW)} W) was measured on battery just before you plugged in, and added on top. The total is close, give or take about 3 W.`
        : `What the laptop uses for itself is estimated at ${w(systemW)} W from how busy it is, and added on top. The total is a good guess, give or take about 5 W. For a closer number, start Cable Check with the charger unplugged for 20 seconds, then plug it in.`,
    });
  } else {
    res.notes.push({ kind: 'info', title: 'Measured by your Mac', text: 'Your Mac measures the power coming in from the charger itself, so this total is exact, not a guess.' });
  }
  if (fromSlope) res.notes.push({ kind: 'info', title: 'Worked out from the battery level', text: 'This laptop does not report its charging power, so Cable Check worked it out from how fast the battery filled up. Over a short test this is less exact.' });
  addAdapterNote(res, adapter);
  res.notes.push({ kind: 'info', title: 'A little more comes from the wall', text: 'Some power turns into heat inside the laptop on the way to the battery, so the charger really gives a few watts more than shown.' });

  res.tips = res.kind === 'good' ? [] : tipsFor(res.code, { ratedW: rated, adapter });
  return res;
}

function addAdapterNote(res, a) {
  if (!a || !a.watts) return;
  const parts = [a.volts && `${r1(a.volts)} V`, a.amps && `${r1(a.amps)} A`].filter(Boolean).join(', ');
  res.notes.push({ kind: 'info', title: `Your charger and cable agreed on ${w(a.watts)} W${parts ? ` (${parts})` : ''}`, text: `This is the most the laptop may take through this charger and cable${a.name ? ` (reported as "${a.name}")` : ''}.${a.wireless ? ' It is a wireless or MagSafe-style connection.' : ''}` });
}

function minutesToFull(percent, ratePerH) {
  if (percent == null || !ratePerH || ratePerH <= 0 || percent >= 100) return null;
  // Charging slows down above about 80%: count the last part at half speed.
  const fast = Math.max(0, HIGH - percent) / ratePerH;
  const slow = (100 - Math.max(percent, HIGH)) / (ratePerH / 2);
  return Math.round((fast + slow) * 60);
}

const TIPS = {
  cable: { title: 'Try another cable', text: 'Many USB-C cables carry at most 3 A, which caps them at 60 W (20 V × 3 A). Chargers above 60 W need a cable rated 100 W or 240 W (5 A). Phone cables and very long or cheap cables can be much slower. Swapping the cable is the quickest test.' },
  port: { title: 'Try another port on the laptop', text: 'Many laptops only charge at full speed on one of their USB-C ports. Look for a small plug or lightning symbol next to it, or check the laptop\'s manual.' },
  pd: { title: 'Use a port that supports charging (Power Delivery)', text: 'A USB-C port without Power Delivery can only take slow 5 V charging, or none at all. The same goes for docks and hubs in between: plug the charger straight into the laptop to test.' },
  usba: { title: 'USB-C to USB-C, not USB-A', text: 'A rectangular USB-A socket can\'t do laptop fast charging. Use the charger\'s USB-C socket with a USB-C to USB-C cable.' },
  shared: { title: 'Unplug other devices from the charger', text: 'If the charger has more than one socket, it shares its power between them. A phone on the second socket can take power away from the laptop.' },
  stronger: { title: 'Use a stronger charger', text: 'If nothing above helps, the charger is too weak for this laptop while it works. Use one with at least the watts of the charger that came with the laptop.' },
};
function tipsFor(code, { ratedW, adapter }) {
  const t = [TIPS.cable, TIPS.port, TIPS.pd, TIPS.usba, TIPS.shared];
  if (code === 'draining' || (ratedW && ratedW < 45)) t.push(TIPS.stronger);
  if (adapter && adapter.amps != null && adapter.amps <= 3.05 && ratedW > 60) return [TIPS.cable, ...t.slice(1)];
  return t;
}

function health(s) {
  if (!s || !s.hasBattery || !s.fullWh || !s.designWh) return s && s.hasBattery ? { cycles: s.cycles ?? null } : null;
  const pct = Math.round((s.fullWh / s.designWh) * 100);
  const kind = pct >= 80 ? 'good' : pct >= 60 ? 'warn' : 'bad';
  const text = pct >= 80 ? 'Your battery still holds most of what it did when new.'
    : pct >= 60 ? 'Your battery has worn down. It still works, but it runs out sooner than when it was new.'
      : 'Your battery has worn down a lot. A replacement would give you much more time on battery.';
  return { fullWh: r1(s.fullWh), designWh: r1(s.designWh), pct: Math.min(pct, 100), rawPct: pct, cycles: s.cycles ?? null, kind, text };
}

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** The plain-text report for the "Copy report" button. */
function report(res, meta = {}) {
  const m = res.metrics || {};
  const L = [];
  L.push(`Cable Check ${meta.version || ''}`.trim() + (meta.when ? ` · ${meta.when}` : ''));
  if (meta.system) L.push(meta.system);
  L.push('');
  L.push(res.title);
  if (res.text) L.push(res.text);
  L.push('');
  const row = (k, v) => { if (v != null && v !== '') L.push(`${k.padEnd(26)} ${v}`); };
  row('Into the battery', m.batteryW != null ? `${w(m.batteryW)} W` : null);
  row('Laptop\'s own use', m.systemW != null ? `${w(m.systemW)} W (${m.systemHow === 'measured' ? 'measured' : m.systemHow === 'battery' ? 'measured on battery' : 'estimated'})` : null);
  row('Total from the charger', m.totalW != null ? `${m.totalHow === 'estimate' ? '~' : ''}${w(m.totalW)} W` : null);
  row('Charger rating', m.ratedW ? `${w(m.ratedW)} W${m.ratedFrom === 'charger' ? ' (reported by the laptop)' : ''}` : 'not given');
  row('Share of rating', m.pctOfRated != null ? `${m.pctOfRated}%` : null);
  row('Charging speed', m.ratePerHour != null ? `${m.ratePerHour}% per hour` : null);
  row('Time to full', m.minutesToFull != null ? fmtMinutes(m.minutesToFull) : null);
  row('Battery level', m.percentStart != null ? `${m.percentStart}% → ${m.percentEnd}%` : null);
  row('Processor busy', m.cpu != null ? `${m.cpu}%` : null);
  if (m.adapter && m.adapter.watts) row('Agreed with charger', `${w(m.adapter.watts)} W${m.adapter.volts ? `, ${r1(m.adapter.volts)} V` : ''}${m.adapter.amps ? `, ${r1(m.adapter.amps)} A` : ''}`);
  const h = res.health;
  if (h && h.pct != null) row('Battery health', `${h.pct}% of new (${h.fullWh} of ${h.designWh} Wh)${h.cycles ? `, ${h.cycles} cycles` : ''}`);
  else if (h && h.cycles) row('Charge cycles', String(h.cycles));
  if (res.notes.length) { L.push(''); res.notes.forEach((n) => L.push(`- ${n.title}`)); }
  if (res.tips.length) { L.push(''); L.push('Things to try:'); res.tips.forEach((t) => L.push(`- ${t.title}`)); }
  L.push('');
  L.push('https://github.com/XODpedro/cablecheck');
  return L.join('\n');
}
function fmtMinutes(min) {
  if (min == null) return '';
  if (min < 60) return `about ${min} min`;
  const h = Math.floor(min / 60), mm = Math.round((min % 60) / 5) * 5;
  return `about ${h} h${mm ? ` ${mm} min` : ''}`;
}

module.exports = { analyze, precheck, health, report, fmtMinutes, estimateSystemW, median, tipsFor, TIPS };
