'use strict';
// Made-up battery readings for trying the app on a computer without a battery: CABLECHECK_FAKE=1
// Other values pick a different story: good, mac, mac-cable, high, full, held, drain, unplugged, nobattery.
// CABLECHECK_FAKE_PLUG sets after how many seconds the fake charger gets plugged in (default 6).

const { empty } = require('./parse');

function scenario(name) {
  const base = { source: 'windows', plugAfter: Number(process.env.CABLECHECK_FAKE_PLUG ?? 6), percent: 46, fullWh: 52.3, designWh: 57, cycles: 212, drainW: 9, chargeW: 17.8, inputW: null, adapter: null, cpu: 0.07 };
  switch (name) {
    case 'good': return Object.assign(base, { chargeW: 41, cpu: 0.05 });
    case 'mac': return Object.assign(base, { source: 'mac', chargeW: 47, inputW: 58, fullWh: 63.5, designWh: 69.6, cycles: 87, adapter: { watts: 70, volts: 20, amps: 3.5, name: '70W USB-C Power Adapter', wireless: false } });
    case 'mac-cable': return Object.assign(base, { source: 'mac', chargeW: 44, inputW: 56, fullWh: 88, designWh: 99.6, cycles: 143, adapter: { watts: 60, volts: 20, amps: 3, name: 'USB-C Power Adapter', wireless: false } });
    case 'high': return Object.assign(base, { percent: 88, chargeW: 9 });
    case 'full': return Object.assign(base, { percent: 100, full: true, chargeW: 0 });
    case 'held': return Object.assign(base, { percent: 80, held: true, chargeW: 0 });
    case 'drain': return Object.assign(base, { chargeW: -6, cpu: 0.72, fullWh: 38, designWh: 56 });
    case 'unplugged': return Object.assign(base, { plugAfter: Infinity });
    case 'nobattery': return Object.assign(base, { noBattery: true });
    default: return base;
  }
}

function makeFake(name = process.env.CABLECHECK_FAKE) {
  const sc = scenario(String(name || '1'));
  const t0 = Date.now();
  let nowWh = (sc.percent / 100) * sc.fullWh, last = t0;
  const noise = (a) => (Math.random() - 0.5) * 2 * a;
  return function read() {
    const t = Date.now(), dt = (t - last) / 3.6e6; last = t;
    const r = empty(sc.source === 'mac' ? 'mac' : 'windows');
    if (sc.noBattery) { r.plugged = true; return r; }
    const plugged = (t - t0) / 1000 >= sc.plugAfter;
    const since = plugged ? (t - t0) / 1000 - sc.plugAfter : 0;
    let w;
    if (!plugged) w = -sc.drainW + noise(0.4);
    else if (sc.full || sc.held) w = noise(0.05);
    else w = sc.chargeW * Math.min(1, 0.35 + since / 6) + noise(sc.chargeW > 0 ? 0.6 : 0.3); // ramps up after plugging in
    nowWh = Math.min(sc.fullWh, Math.max(0, nowWh + w * dt));
    Object.assign(r, {
      hasBattery: true, plugged, charging: plugged && w > 0.3, full: !!(plugged && sc.full),
      percent: sc.full ? 100 : Math.round((nowWh / sc.fullWh) * 100),
      batteryW: Math.round(w * 100) / 100, nowWh: Math.round(nowWh * 100) / 100,
      fullWh: sc.fullWh, designWh: sc.designWh, cycles: sc.cycles,
      inputW: plugged && sc.inputW ? Math.round((sc.inputW + noise(0.8)) * 10) / 10 : null,
      adapter: plugged ? sc.adapter : null,
    });
    r._cpu = Math.max(0, sc.cpu + noise(0.03));
    return r;
  };
}

module.exports = { makeFake, scenario };
