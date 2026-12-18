'use strict';
(() => {
  const $ = (s) => document.querySelector(s);
  const api = window.cc;
  const view = $('#app');
  let status = null, rated = null, ratedTouched = false, result = null, seconds = 45, live = [];

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fw = (v) => (v == null ? '—' : v >= 10 ? String(Math.round(v)) : (Math.round(v * 10) / 10).toString());
  function fmtMin(min) {
    if (min == null) return '—';
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60), m = Math.round((min % 60) / 5) * 5;
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('on');
    clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 1800);
  }

  /* ---------- the charger's rating ---------- */
  function setRated(w, fromUser = true) {
    rated = w;
    if (fromUser) ratedTouched = true;
    document.querySelectorAll('#chips button').forEach((b) => b.classList.toggle('on', w != null && Number(b.dataset.w) === w && (w !== 0 || fromUser)));
    const preset = [...document.querySelectorAll('#chips button')].some((b) => Number(b.dataset.w) === w);
    $('#chips .custom').classList.toggle('on', w > 0 && !preset);
    if (preset || !w) $('#customW').value = '';
    else if (Number($('#customW').value) !== w) $('#customW').value = w;
    if (fromUser) $('#prefill').hidden = true;
  }
  $('#chips').addEventListener('click', (e) => { const b = e.target.closest('button[data-w]'); if (b) setRated(Number(b.dataset.w)); });
  $('#customW').addEventListener('input', (e) => { const v = Number(e.target.value); setRated(v > 0 && v <= 500 ? v : null); });

  /* ---------- start screen ---------- */
  const SCREEN = {
    nodata: { plug: 'wait', title: 'Reading the battery…', sub: 'This takes a second or two.', go: false },
    nobattery: { plug: 'bad', title: 'No battery found', sub: 'This looks like a desktop computer. Cable Check measures the power going into a laptop battery, so it needs a laptop.', go: false },
    unplugged: { plug: 'wait', title: 'Plug in your charger', sub: 'Cable Check measures how much power really gets into your laptop, and tells you if the charger or cable is holding it back.', go: false, hint: 'Waiting for the charger…' },
    ready: { plug: 'on', title: 'Charger connected', sub: 'Pick what your charger says, then start the test. It takes 45 seconds.', go: true },
    high: { plug: 'warn', title: 'Charger connected', sub: 'You can test now, but the result will be less exact (see below).', go: true },
    full: { plug: 'warn', title: 'Your battery is full', sub: 'A full battery takes almost no power, so there is nothing to measure right now.', go: false, hint: 'Test when the battery is below 80%' },
    held: { plug: 'warn', title: 'Plugged in, but not charging', sub: 'The laptop is holding the battery where it is, so there is nothing to measure.', go: false, hint: 'Waiting for charging to start…' },
    draining: { plug: 'bad', title: 'Plugged in, but the battery is going down', sub: 'The charger is not keeping up. Run the test to see by how much.', go: true },
  };
  const NOTICE = {
    high: (s) => ['warn', `Your battery is at ${s.percent}%`, 'Laptops slow down charging on purpose above about 80% to protect the battery, so the test will show less than your charger can do. For a fair test, use the laptop on battery until it is between 20% and 80%.'],
    full: () => ['warn', 'Use the laptop on battery for a while', 'Unplug the charger until the battery is between 20% and 80%, then plug it back in and test.'],
    held: (s) => ['warn', `The battery is staying at ${s.percent ?? '?'}%`, 'Many laptops stop charging early on purpose (a "charge limit" or "battery care" setting, or Optimized Charging on a Mac). Turn it off for a moment, or test when the battery is lower.'],
    draining: (s) => ['bad', 'The battery is losing power', `About ${fw(-s.batteryW)} W is coming out of the battery even though the charger is plugged in.`],
  };

  function renderStart() {
    const st = status || {};
    const s = st.reading;
    const code = (st.check && st.check.code) || 'nodata';
    const sc = SCREEN[code] || SCREEN.nodata;
    $('#plug').className = 'plug ' + sc.plug;
    $('#plugTitle').textContent = sc.title;
    $('#plugSub').textContent = sc.sub;

    let mini = '';
    if (s && s.hasBattery) {
      const parts = [`Battery <b>${s.percent ?? '?'}%</b>`];
      if (s.plugged === false && s.batteryW != null && s.batteryW < 0) parts.push(`using <b>${fw(-s.batteryW)} W</b> on battery`);
      if (s.plugged && st.liveW != null && s.batteryW > 0.3) parts.push(`about <b>${fw(st.liveW)} W</b> coming in`);
      mini = parts.join(' · ');
    }
    $('#liveMini').innerHTML = mini;

    const n = NOTICE[code] && s ? NOTICE[code](s) : null;
    $('#notice').hidden = !n;
    if (n) { $('#notice').className = 'notice ' + n[0]; $('#notice').innerHTML = `<b>${esc(n[1])}</b><span>${esc(n[2])}</span>`; }

    $('#go').disabled = !sc.go;
    $('#goHint').textContent = sc.go ? (rated ? `${rated} W charger` : 'No rating picked: you\'ll get the watts, but no verdict on the charger') : (sc.hint || '');

    // A Mac knows what the charger and cable agreed on: start from that.
    const ad = s && s.adapter;
    if (ad && ad.watts && !ratedTouched) {
      setRated(Math.round(ad.watts), false);
      $('#prefill').hidden = false;
      $('#prefill').textContent = `Your laptop says this charger and cable agreed on ${fw(ad.watts)} W. If the charger's label says more, pick that number instead: it shows whether the cable is holding it back.`;
      $('#goHint').textContent = `${rated} W charger`;
    }

    let tip;
    if (s && s.inputW != null) tip = '<b>Measured directly.</b> This laptop reports the power coming in from the charger, so no guessing is needed.';
    else if (st.baseline) tip = `<b>Measured on battery:</b> your laptop uses about ${fw(st.baseline.w)} W on its own. Cable Check adds this on top of the charging power, for a closer result.`;
    else if (s && s.hasBattery) tip = '<b>Tip:</b> for a closer result, start with the charger unplugged for 20 seconds, then plug it in. Cable Check uses that to measure what your laptop uses on its own.';
    $('#tip').innerHTML = tip || '';
    $('#tip').hidden = !tip || code === 'full' || code === 'held';
    $('#setup').hidden = code === 'nobattery';
    renderHealth($('#health1'), healthOf(s));
  }

  function renderPill() {
    const s = status && status.reading;
    let cls = '', txt = 'Reading the battery…';
    if (s && !s.hasBattery) { cls = 'bad'; txt = 'No battery'; }
    else if (s) {
      const p = s.percent != null ? ` · ${s.percent}%` : '';
      if (s.plugged === false) { cls = 'warn'; txt = 'On battery' + p; }
      else if (s.charging) { cls = 'ok'; txt = 'Charging' + p; }
      else if (s.full) { cls = 'ok'; txt = 'Full' + p; }
      else { cls = 'warn'; txt = 'Plugged in, not charging' + p; }
    }
    $('#pill').className = 'pill ' + cls;
    $('#pillText').textContent = txt;
  }

  /* ---------- battery health ---------- */
  function healthOf(s) {
    if (!s || !s.hasBattery) return null;
    if (!s.fullWh || !s.designWh) return s.cycles ? { cycles: s.cycles } : null;
    const pct = Math.round((s.fullWh / s.designWh) * 100);
    return { pct: Math.min(100, pct), fullWh: s.fullWh, designWh: s.designWh, cycles: s.cycles, kind: pct >= 80 ? 'good' : pct >= 60 ? 'warn' : 'bad',
      text: pct >= 80 ? 'Your battery still holds most of what it did when new.' : pct >= 60 ? 'Your battery has worn down. It still works, but it runs out sooner than when it was new.' : 'Your battery has worn down a lot. A replacement would give you much more time on battery.' };
  }
  function renderHealth(el, h) {
    if (!h) { el.innerHTML = ''; return; }
    const cyc = h.cycles ? ` ${h.cycles} charge cycles so far.` : '';
    if (h.pct == null) { el.innerHTML = `<div class="hcard"><div class="t">Battery health</div><div class="d">${esc(`This battery has been through ${h.cycles} charge cycles. The system does not say how much it can still hold.`)}</div></div>`; return; }
    el.innerHTML = `<div class="hcard ${h.kind}">
      <div class="t">Holds ${h.pct}% of what it did when new</div>
      <div class="n">${fw(h.fullWh)} Wh<small>of ${fw(h.designWh)} Wh new</small></div>
      <div class="tr"><i style="width:${h.pct}%"></i></div>
      <div class="d">${esc(h.text + cyc)}</div></div>`;
  }

  /* ---------- measuring ---------- */
  function spark() {
    const pts = live.filter((p) => p.w != null);
    const path = $('#spark .line'), area = $('#spark .area');
    if (pts.length < 2) { path.setAttribute('d', ''); area.setAttribute('d', ''); return; }
    const max = Math.max(10, ...pts.map((p) => p.w)) * 1.2;
    const X = (t) => (t / seconds) * 600, Y = (w) => 116 - (w / max) * 108;
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.w).toFixed(1)}`).join(' ');
    path.setAttribute('d', d);
    area.setAttribute('d', `${d} L${X(pts[pts.length - 1].t).toFixed(1)},120 L${X(pts[0].t).toFixed(1)},120 Z`);
  }

  api.onTick((p) => {
    if (view.dataset.state !== 'running') return;
    live.push({ t: Math.min(p.elapsed, seconds), w: p.liveW });
    $('#bigW').textContent = p.liveW == null ? '—' : fw(p.liveW);
    const r = p.reading || {};
    $('#bigSub').textContent = r.inputW != null ? 'from the charger, measured by your laptop' : 'from the charger, live estimate';
    $('#progInfo').textContent = [r.percent != null && `Battery ${r.percent}%`, r.batteryW != null && `${fw(r.batteryW)} W into the battery`].filter(Boolean).join(' · ');
    const unplugged = r.plugged === false;
    $('#runWarn').hidden = !unplugged;
    if (unplugged) $('#runWarn').innerHTML = '<b>The charger is unplugged</b><span>Plug it back in to keep measuring.</span>';
    spark();
  });

  let clock = null, t0 = 0;
  async function start() {
    live = []; result = null;
    view.dataset.state = 'running';
    $('#bigW').textContent = '—'; $('#progInfo').textContent = ''; $('#runWarn').hidden = true; spark();
    t0 = Date.now();
    const tickClock = () => {
      const el = Math.min(seconds, (Date.now() - t0) / 1000);
      $('#progBar').style.width = `${(el / seconds) * 100}%`;
      $('#progLeft').textContent = `${Math.max(0, Math.ceil(seconds - el))} s left`;
    };
    tickClock(); clock = setInterval(tickClock, 250);
    const res = await api.start(rated || null);
    clearInterval(clock);
    if (!res || res.cancelled || res.error) { view.dataset.state = 'idle'; renderStart(); if (res && res.error) toast('A test is already running'); return; }
    result = res;
    renderResult(res);
    view.dataset.state = 'result';
    document.querySelector('main').scrollTop = 0;
  }
  $('#go').addEventListener('click', start);
  $('#cancel').addEventListener('click', () => api.cancel());

  /* ---------- result ---------- */
  const LBL = { good: 'Looks good', warn: 'Worth a look', bad: 'Problem found', info: 'Result' };
  function renderResult(res) {
    const m = res.metrics || {};
    $('#verdict').className = 'verdict ' + res.kind;
    $('#verdict').innerHTML = `<div class="lbl">${LBL[res.kind] || 'Result'}</div><div class="h">${esc(res.title)}</div><p>${esc(res.text)}</p>`;

    const est = m.totalHow === 'estimate';
    const pctCls = m.pctOfRated == null ? '' : m.pctOfRated >= 65 ? 'good' : m.pctOfRated >= 45 ? 'warn' : 'bad';
    const items = [
      m.totalW != null && ['Total from the charger', (est ? '~' : '') + fw(m.totalW), 'W', est ? 'estimated' : 'measured', 'hl'],
      (m.totalW != null || m.ratedW) && ['Charger rating', m.ratedW ? fw(m.ratedW) : '—', m.ratedW ? 'W' : '', m.ratedFrom === 'user' ? 'what you picked' : m.ratedFrom === 'charger' ? 'reported by the laptop' : 'not given'],
      m.totalW != null && ['Share of rating', m.pctOfRated != null ? String(m.pctOfRated) : '—', m.pctOfRated != null ? '%' : '', m.pctOfRated != null ? 'of what the charger says' : 'pick a rating to see this', pctCls],
      m.batteryW != null && (m.batteryW < 0 ? ['Out of the battery', fw(-m.batteryW), 'W', 'even while plugged in', 'bad'] : ['Into the battery', fw(m.batteryW), 'W', 'measured']),
      m.systemW != null && ['Laptop\'s own use', (m.systemHow === 'measured' ? '' : '~') + fw(m.systemW), 'W', m.systemHow === 'measured' ? 'measured' : m.systemHow === 'battery' ? 'measured on battery' : 'estimated'],
      m.ratePerHour != null && ['Charging speed', String(m.ratePerHour), '% / hour', 'at this rate'],
      m.minutesToFull != null && ['Time to full', fmtMin(m.minutesToFull), '', 'about, slower near 100%'],
      m.percentEnd != null && ['Battery level', `${m.percentEnd}`, '%', m.percentStart != null && m.percentStart !== m.percentEnd ? `was ${m.percentStart}% at the start` : 'during the test'],
    ].filter(Boolean);
    const el = $('#metrics');
    el.style.gridTemplateColumns = items.length && items.length < 4 ? `repeat(${items.length}, minmax(0, 1fr))` : '';
    el.innerHTML = items.map(([k, v, u, sub, cls]) => `<div class="${cls || ''}"><div class="k">${esc(k)}</div><div class="val">${esc(v)}${u ? `<small>${esc(u)}</small>` : ''}</div><div class="sub">${esc(sub || '')}</div></div>`).join('');

    $('#notesWrap').hidden = !res.notes.length;
    $('#notes').innerHTML = res.notes.map((n) => `<li class="${n.kind}"><span class="dot"></span><span class="t">${esc(n.title)}</span><span class="d">${esc(n.text)}</span></li>`).join('');
    $('#tipsWrap').hidden = !res.tips.length;
    $('#tips').innerHTML = res.tips.map((t, i) => `<li><span class="dot"></span><span class="t"><span class="n">${i + 1}</span>${esc(t.title)}</span><span class="d">${esc(t.text)}</span></li>`).join('');
    const h = res.health && (res.health.pct != null || res.health.cycles) ? res.health : null;
    $('#healthWrap').hidden = !h;
    renderHealth($('#health2'), h);
  }
  $('#again').addEventListener('click', () => { view.dataset.state = 'idle'; renderStart(); });
  $('#copy').addEventListener('click', async () => { if (result && result.report) { await api.copy(result.report); toast('Report copied'); } });

  /* ---------- start-up ---------- */
  api.onStatus((st) => { status = st; renderPill(); if (view.dataset.state === 'idle') renderStart(); });
  api.meta().then((m) => {
    document.body.classList.add(m.platform === 'darwin' ? 'mac' : m.platform === 'win32' ? 'win' : 'linux');
    $('#ver').textContent = 'v' + m.version + (m.fake ? ' · sample data' : '');
    seconds = m.seconds || 45;
    $('#go').textContent = `Start the ${seconds}-second test`;
    SCREEN.ready.sub = `Pick what your charger says, then start the test. It takes ${seconds} seconds.`;
    if (m.status) { status = m.status; renderPill(); }
    renderStart();
  });
})();
