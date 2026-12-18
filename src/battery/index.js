'use strict';
// Keeps reading the battery every 2 seconds while the app is open, and runs the 45 second test.
const os = require('os');
const { EventEmitter } = require('events');
const { makeReader } = require('./read');
const { analyze, precheck, estimateSystemW, median } = require('./verdict');

/** How busy the processor is (0-1), from the time all cores spent idle since the last call. */
function cpuMeter() {
  let prev = null;
  const snap = () => os.cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.total += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, total: 0 });
  return () => {
    const now = snap();
    const r = prev && now.total > prev.total ? 1 - (now.idle - prev.idle) / (now.total - prev.total) : null;
    prev = now;
    return r == null ? null : Math.max(0, Math.min(1, r));
  };
}

class Monitor extends EventEmitter {
  constructor(log = () => {}) {
    super();
    this.log = log;
    this.history = []; // last 5 minutes: { t, s, cpu }
    this.latest = null;
    this.timer = null;
    this.job = null;
  }

  start(every = 2000) {
    this.reader = makeReader(this.log);
    const cpu = cpuMeter();
    cpu();
    const tick = async () => {
      let s = null;
      try { s = await this.reader.read(); } catch (e) { this.log('read', e); }
      const c = s && s._cpu != null ? s._cpu : cpu();
      if (s) {
        const item = { t: Date.now(), s, cpu: c };
        this.latest = item;
        this.history.push(item);
        const cut = Date.now() - 5 * 60_000;
        while (this.history.length && this.history[0].t < cut) this.history.shift();
        if (this.job) this.job.add(item);
      }
      this.emit('reading', this.status());
    };
    tick();
    this.timer = setInterval(tick, every);
  }

  stop() { clearInterval(this.timer); if (this.reader) this.reader.stop(); }

  /** What the laptop used on battery shortly before it was plugged in, if we saw it. */
  baseline() {
    const h = this.history;
    let end = h.length - 1;
    while (end >= 0 && h[end].s.plugged !== false) end--;
    if (end < 0 || Date.now() - h[end].t > 3 * 60_000) return null;
    let start = end;
    while (start > 0 && h[start - 1].s.plugged === false) start--;
    const run = h.slice(start, end + 1).filter((x) => x.s.batteryW != null && x.s.batteryW < 0);
    if (run.length < 5 || run[run.length - 1].t - run[0].t < 8000) return null;
    const recent = run.slice(-20);
    return { w: Math.round(-median(recent.map((x) => x.s.batteryW)) * 10) / 10, cpu: median(recent.map((x) => x.cpu)) || 0 };
  }

  status() {
    const l = this.latest;
    const s = l ? l.s : null;
    return { reading: s, cpu: l ? l.cpu : null, check: precheck(s), liveW: l ? this.liveTotal(l) : null, baseline: this.baseline(), measuring: !!this.job };
  }

  /** A quick estimate of what the charger gives right now, for the big live number. */
  liveTotal(item) {
    const s = item.s;
    if (!s || !s.plugged) return null;
    if (s.inputW != null) return s.inputW;
    if (s.batteryW == null) return null;
    const b = this.baseline();
    return Math.max(0, s.batteryW + (b ? b.w : estimateSystemW(item.cpu)));
  }

  /** The test: collect readings for `seconds`, report each one, then give the verdict. */
  measure({ ratedW, seconds = 45 }, onTick) {
    if (this.job) return Promise.resolve({ error: 'busy' });
    const baseline = this.baseline();
    const t0 = Date.now(), samples = [];
    return new Promise((resolve) => {
      const done = (cancelled) => {
        clearInterval(clock);
        this.job = null;
        if (cancelled) return resolve({ cancelled: true });
        const res = analyze({ samples, ratedW, baseline });
        res.samples = samples.map((x) => ({ t: x.t - t0, w: this.liveTotal(x) }));
        res.seconds = seconds;
        resolve(res);
      };
      this.job = {
        add: (item) => {
          samples.push(item);
          onTick({ elapsed: (Date.now() - t0) / 1000, total: seconds, liveW: this.liveTotal(item), reading: item.s, check: precheck(item.s) });
        },
        cancel: () => done(true),
      };
      const clock = setInterval(() => { if ((Date.now() - t0) / 1000 >= seconds) done(false); }, 250);
    });
  }

  cancel() { if (this.job) this.job.cancel(); }
}

module.exports = { Monitor, cpuMeter };
