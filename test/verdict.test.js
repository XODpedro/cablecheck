'use strict';
const assert = require('assert');
const { analyze, precheck, report, health } = require('../src/battery/verdict');
const { empty } = require('../src/battery/parse');

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok -', name); };

/** 23 readings, 2 s apart, like a 45 second test. */
function run(over = {}, { count = 23, cpu = 0.06, each } = {}) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const s = Object.assign(empty(over.source || 'windows'), {
      hasBattery: true, plugged: true, charging: true, percent: 46, batteryW: 18.5, nowWh: 24 + i * 0.01, fullWh: 52, designWh: 57, cycles: 212,
    }, over);
    if (each) each(s, i);
    out.push({ t: i * 2000, s, cpu });
  }
  return out;
}

test('the example: 65 W charger, about 27 W getting through', () => {
  const r = analyze({ samples: run(), ratedW: 65 });
  assert.strictEqual(r.code, 'bottleneck');
  assert.strictEqual(r.kind, 'bad');
  // 18.5 W into the battery + 7 + 0.06 × 35 = 9.1 W for the laptop itself
  assert.strictEqual(r.metrics.totalW, 27.6);
  assert.strictEqual(r.metrics.totalHow, 'estimate');
  assert.strictEqual(r.metrics.systemHow, 'estimate');
  assert.strictEqual(r.title, 'Your charger says 65 W, but only about 28 W is getting through.');
  assert.strictEqual(r.text, 'The cable or the port is probably the bottleneck.');
  assert.strictEqual(r.metrics.pctOfRated, 42);
  assert.ok(r.tips.length >= 4);
  assert.ok(r.tips.some((t) => /another cable/i.test(t.title)));
  assert.ok(r.notes.some((t) => /Windows only reports/.test(t.title)));
});

test('system use measured on battery before plugging in is used', () => {
  const r = analyze({ samples: run(), ratedW: 65, baseline: { w: 8.4, cpu: 0.06 } });
  assert.strictEqual(r.metrics.systemHow, 'battery');
  assert.strictEqual(r.metrics.systemW, 8.4);
  assert.strictEqual(r.metrics.totalW, 26.9);
});

test('a good charger', () => {
  const r = analyze({ samples: run({ batteryW: 42 }), ratedW: 65 });
  assert.strictEqual(r.kind, 'good');
  assert.strictEqual(r.code, 'ok');
  assert.strictEqual(r.tips.length, 0);
  assert.ok(r.metrics.pctOfRated >= 65);
});

test('somewhat low gives a warning, not a failure', () => {
  const r = analyze({ samples: run({ batteryW: 26 }), ratedW: 65 });
  assert.strictEqual(r.code, 'slow');
  assert.strictEqual(r.kind, 'warn');
});

test('no rating: watts only, and a nudge to pick one', () => {
  const r = analyze({ samples: run({ batteryW: 30 }) });
  assert.strictEqual(r.code, 'unknown');
  assert.strictEqual(r.metrics.ratedW, null);
  assert.ok(/Pick the number/.test(r.text));
  const slow = analyze({ samples: run({ batteryW: 2 }) });
  assert.strictEqual(slow.code, 'slow-unknown');
});

test('about 15 W from a big charger looks like plain 5 V USB', () => {
  const r = analyze({ samples: run({ batteryW: 5 }), ratedW: 65 });
  assert.ok(r.notes.some((x) => /plain USB power/.test(x.title)));
});

test('Mac: measured input, and a charger negotiated down by a 3 A cable', () => {
  const adapter = { watts: 60, volts: 20, amps: 3, name: 'USB-C Power Adapter', wireless: false };
  const r = analyze({ samples: run({ source: 'mac', batteryW: 44, inputW: 56, adapter }), ratedW: 96 });
  assert.strictEqual(r.code, 'negotiated');
  assert.strictEqual(r.kind, 'bad');
  assert.ok(/agreed on 60 W/.test(r.title));
  assert.ok(/5 A/.test(r.text));
  assert.strictEqual(r.metrics.totalHow, 'measured');
  assert.strictEqual(r.metrics.totalW, 56);
  assert.strictEqual(r.metrics.systemW, 12);
  assert.strictEqual(r.tips[0].title, 'Try another cable');
  // Without a rating the Mac's own number is used.
  const r2 = analyze({ samples: run({ source: 'mac', batteryW: 44, inputW: 56, adapter }) });
  assert.strictEqual(r2.metrics.ratedW, 60);
  assert.strictEqual(r2.metrics.ratedFrom, 'charger');
  assert.strictEqual(r2.code, 'ok');
});

test('above 80%: result is flagged as not accurate', () => {
  const r = analyze({ samples: run({ percent: 88, batteryW: 6 }), ratedW: 65 });
  assert.strictEqual(r.kind, 'warn');
  assert.ok(/not accurate/.test(r.notes[0].title));
  assert.strictEqual(precheck(run({ percent: 88 })[0].s).code, 'high');
});

test('full battery', () => {
  const r = analyze({ samples: run({ percent: 100, full: true, charging: false, batteryW: 0 }), ratedW: 65 });
  assert.strictEqual(r.code, 'full');
  assert.strictEqual(precheck(run({ percent: 100, full: true, charging: false, batteryW: 0 })[0].s).code, 'full');
});

test('charge limit holding the battery at 80%', () => {
  const r = analyze({ samples: run({ percent: 80, charging: false, batteryW: 0 }), ratedW: 65 });
  assert.strictEqual(r.code, 'held');
  assert.ok(/80%/.test(r.text));
});

test('no battery and not plugged in', () => {
  assert.strictEqual(analyze({ samples: run({ hasBattery: false }) }).code, 'nobattery');
  assert.strictEqual(precheck(Object.assign(empty('windows'), { plugged: true })).code, 'nobattery');
  assert.strictEqual(analyze({ samples: run({ plugged: false, charging: false, batteryW: -9 }) }).code, 'unplugged');
  assert.strictEqual(analyze({ samples: [] }).code, 'nodata');
});

test('plugged in but draining', () => {
  const r = analyze({ samples: run({ charging: false, batteryW: -6 }), ratedW: 30 });
  assert.strictEqual(r.code, 'draining');
  assert.strictEqual(r.kind, 'bad');
  assert.ok(r.tips.some((t) => /stronger charger/.test(t.title)));
});

test('heavy load is pointed out', () => {
  const r = analyze({ samples: run({ batteryW: 20 }, { cpu: 0.8 }), ratedW: 65 });
  assert.ok(r.notes.some((x) => /busy/.test(x.title)));
  assert.strictEqual(r.metrics.cpu, 80);
});

test('laptop that reports 0 W while charging: worked out from the battery level', () => {
  // 0.0103 Wh more every 2 s is about 18.5 W.
  const r = analyze({ samples: run({ batteryW: 0 }, { each: (s, i) => { s.nowWh = 24 + i * 0.0103; } }), ratedW: 65 });
  assert.ok(r.notes.some((x) => /battery level/.test(x.title)));
  assert.ok(Math.abs(r.metrics.batteryW - 18.5) < 0.5, r.metrics.batteryW);
});

test('charger came loose for part of the test', () => {
  const r = analyze({ samples: run({}, { each: (s, i) => { if (i === 5 || i === 6) { s.plugged = false; s.charging = false; s.batteryW = -9; } } }), ratedW: 65 });
  assert.ok(r.notes.some((x) => /came loose/.test(x.title)));
  assert.strictEqual(r.metrics.batteryW, 18.5);
});

test('time to full and charge speed', () => {
  const r = analyze({ samples: run({ batteryW: 26, fullWh: 52, percent: 40 }), ratedW: 65 });
  assert.strictEqual(r.metrics.ratePerHour, 50); // 26 / 52
  assert.strictEqual(r.metrics.minutesToFull, 96); // 40 → 80 at 50%/h = 48 min, 80 → 100 at 25%/h = 48 min
});

test('battery health', () => {
  const h = health(Object.assign(empty('windows'), { hasBattery: true, fullWh: 45.6, designWh: 57, cycles: 300 }));
  assert.strictEqual(h.pct, 80);
  assert.strictEqual(h.kind, 'good');
  assert.strictEqual(health(Object.assign(empty('windows'), { hasBattery: true, fullWh: 30, designWh: 57 })).kind, 'bad');
  assert.deepStrictEqual(health(Object.assign(empty('windows'), { hasBattery: true, cycles: 12 })), { cycles: 12 });
});

test('report text', () => {
  const r = analyze({ samples: run(), ratedW: 65 });
  const t = report(r, { version: '0.1.0', system: 'Windows 10.0.22631' });
  assert.ok(t.startsWith('Cable Check 0.1.0'));
  assert.ok(t.includes('Total from the charger     ~28 W'));
  assert.ok(t.includes('Charger rating             65 W'));
  assert.ok(t.includes('Battery health             91% of new'));
  assert.ok(t.includes('Things to try:'));
});

console.log(`\n${n} verdict tests passed`);
