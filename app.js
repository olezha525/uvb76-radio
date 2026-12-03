/* ══════════════════════════════════════════════════════════════
   УВБ-76 · приёмник 4625 кГц
   Синтез жужжания на Web Audio, шкала, панорама, журнал.
   ══════════════════════════════════════════════════════════════ */

(() => {
  'use strict';

  const STATION = 4625;          // кГц
  const DIAL_MIN = 4600;
  const DIAL_MAX = 4650;
  const STORE_KEY = 'uvb76.journal.v1';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const state = {
    freq: STATION,
    fine: 0,
    vol: 62,
    mode: 'usb',
    power: false,
    locked: false,
    signal: 0,
    event: null,
  };

  /* ───────────── часы ───────────── */

  const clockEl = $('#clock');
  const mskTime = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit',
    second: '2-digit', hour12: false,
  });

  function tickClock() {
    const now = new Date();
    clockEl.textContent = mskTime.format(now);
    clockEl.setAttribute('datetime', now.toISOString());
  }
  tickClock();
  setInterval(tickClock, 1000);

  /* ───────────── шкала ───────────── */

  const dialScale = $('#dialScale');
  const dialCursor = $('#dialCursor');

  (function buildDial() {
    const frag = document.createDocumentFragment();
    for (let f = DIAL_MIN; f <= DIAL_MAX; f++) {
      const p = (f - DIAL_MIN) / (DIAL_MAX - DIAL_MIN);
      const major = f % 5 === 0;
      const t = document.createElement('span');
      t.className = 'tick' + (major ? ' tick--major' : '');
      t.style.left = (p * 100) + '%';
      t.style.height = major ? '13px' : '7px';
      frag.appendChild(t);

      if (major && f !== STATION) {
        const l = document.createElement('span');
        l.className = 'tick-label'
          + (f === DIAL_MIN ? ' tick-label--first' : '')
          + (f === DIAL_MAX ? ' tick-label--last' : '')
          + (f % 10 === 0 ? '' : ' tick-label--alt');
        l.style.left = (p * 100) + '%';
        l.textContent = String(f);
        frag.appendChild(l);
      }
    }
    const centerLabel = document.createElement('span');
    centerLabel.className = 'tick-label tick-label--station';
    centerLabel.style.left = '50%';
    centerLabel.textContent = '4625';
    frag.appendChild(centerLabel);
    dialScale.appendChild(frag);
  })();

  function tunedFreq() { return state.freq + state.fine / 1000; }

  function paintDial() {
    const p = clamp((tunedFreq() - DIAL_MIN) / (DIAL_MAX - DIAL_MIN), 0, 1);
    dialCursor.style.left = (p * 100) + '%';
  }

  /* ───────────── ручки ───────────── */

  function makeKnob(el, opts) {
    let dragging = false;
    let startY = 0, startX = 0, startVal = 0;

    function paint() {
      const n = clamp((opts.get() - opts.min) / (opts.max - opts.min), 0, 1);
      el.style.setProperty('--a', (-140 + n * 280).toFixed(2) + 'deg');
      el.setAttribute('aria-valuenow', String(Math.round(opts.ariaNow ? opts.ariaNow() : opts.get())));
      if (opts.ariaText) el.setAttribute('aria-valuetext', opts.ariaText());
    }

    function apply(v) {
      const next = clamp(Math.round(v / opts.step) * opts.step, opts.min, opts.max);
      if (Math.abs(next - opts.get()) < 1e-9) return;
      opts.set(next);
      paint();
      opts.onChange && opts.onChange();
    }

    el.addEventListener('pointerdown', (e) => {
      dragging = true;
      startY = e.clientY; startX = e.clientX; startVal = opts.get();
      el.classList.add('is-drag');
      el.setPointerCapture(e.pointerId);
      e.preventDefault();
    });

    el.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dy = startY - e.clientY;
      const dx = e.clientX - startX;
      apply(startVal + (dy + dx * 0.6) * ((opts.max - opts.min) / 220));
    });

    const end = (e) => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove('is-drag');
      try { el.releasePointerCapture(e.pointerId); } catch (_) { /* уже отпущено */ }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);

    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      apply(opts.get() + Math.sign(e.deltaY) * -1 * opts.step * (e.shiftKey ? 10 : 1));
    }, { passive: false });

    el.addEventListener('keydown', (e) => {
      const big = (opts.max - opts.min) / 10;
      let v = opts.get();
      switch (e.key) {
        case 'ArrowUp': case 'ArrowRight': v += opts.step; break;
        case 'ArrowDown': case 'ArrowLeft': v -= opts.step; break;
        case 'PageUp': v += big; break;
        case 'PageDown': v -= big; break;
        case 'Home': v = opts.min; break;
        case 'End': v = opts.max; break;
        default: return;
      }
      e.preventDefault();
      apply(v);
    });

    paint();
    return { paint };
  }

  const freqValue = $('#freqValue');
  const fineLabel = $('#fineLabel');
  const offText = $('#offText');

  const tuneKnob = makeKnob($('#tuneKnob'), {
    min: DIAL_MIN, max: DIAL_MAX, step: 0.05,
    get: () => state.freq,
    set: (v) => { state.freq = v; },
    onChange: () => { paintDial(); paintReadout(); syncSignal(); },
    ariaText: () => tunedFreq().toFixed(2) + ' килогерц',
  });

  makeKnob($('#volKnob'), {
    min: 0, max: 100, step: 1,
    get: () => state.vol,
    set: (v) => { state.vol = v; },
    onChange: () => applyVolume(),
    ariaText: () => state.vol + ' процента',
  });

  function paintReadout() {
    freqValue.textContent = tunedFreq().toFixed(2);
    const off = Math.round((tunedFreq() - STATION) * 1000);
    fineLabel.textContent = 'подстройка ' + (state.fine > 0 ? '+' : '') + state.fine + ' Гц';
    offText.textContent = off === 0
      ? 'точно по станции'
      : (off > 0 ? '+' : '') + off + ' Гц';
  }

  const fineInput = $('#fineTune');
  fineInput.addEventListener('input', () => {
    state.fine = Number(fineInput.value);
    paintDial(); paintReadout(); syncSignal();
  });

  /* ───────────── режим ───────────── */

  const modeSwitch = $('#modeSwitch');
  const modeLabel = $('#modeLabel');
  const MODES = ['usb', 'am', 'lsb'];

  function setMode(mode, fromUser) {
    state.mode = mode;
    document.body.dataset.mode = mode;
    modeLabel.textContent = mode.toUpperCase();
    const buttons = $$('button', modeSwitch);
    buttons.forEach((b) => {
      const on = b.dataset.mode === mode;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    modeSwitch.style.setProperty('--i', MODES.indexOf(mode));
    if (fromUser) syncSignal();
  }

  modeSwitch.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mode]');
    if (b) setMode(b.dataset.mode, true);
  });

  modeSwitch.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const i = MODES.indexOf(state.mode);
    const n = (i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) + MODES.length) % MODES.length;
    setMode(MODES[n], true);
    $$('button', modeSwitch)[n].focus();
  });

  setMode('usb', false);

  /* ───────────── захват несущей ───────────── */

  const lockBtn = $('#lockBtn');
  lockBtn.addEventListener('click', () => {
    const locked = lockBtn.dataset.locked !== 'true';
    lockBtn.dataset.locked = String(locked);
    state.locked = locked;
    lockBtn.querySelector('.lock__txt').textContent = locked ? 'несущая захвачена' : 'захватить несущую';
    if (locked) {
      state.freq = STATION;
      state.fine = 0;
      fineInput.value = 0;
      tuneKnob.paint();
      paintDial(); paintReadout(); syncSignal();
    }
  });

  /* ═══════════════════════════════════════════════════════════
     АУДИО
     ═══════════════════════════════════════════════════════════ */

  const audio = {
    ctx: null,
    master: null,
    buzz: null,
    buzzGain: null,
    buzzFilter: null,
    noise: null,
    noiseGain: null,
    noiseFilter: null,
    started: false,
  };

  /* 25-герцовое жужжание: сумма гармоник с металлическим призвуком */
  function buildBuzzBuffer(ctx) {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const f0 = 25;
    const cutoff = 5200;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let v = 0;
      for (let h = 1; h <= 90; h++) {
        const f = f0 * h;
        if (f > cutoff) break;
        v += Math.sin(2 * Math.PI * f * t + h * 0.11) / Math.pow(h, 1.18);
      }
      d[i] = Math.tanh(v * 2.4) * 0.55;
    }

    let peak = 0;
    for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i]));
    if (peak > 0) for (let i = 0; i < len; i++) d[i] *= 0.82 / peak;
    return buf;
  }

  /* коричневатый шум эфира */
  function buildNoiseBuffer(ctx) {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 2);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = last * 0.86 + (Math.random() * 2 - 1) * 0.14;
      d[i] = last * 2.4;
    }
    return buf;
  }

  function initAudio() {
    if (audio.ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;

    const ctx = new Ctx();

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    const buzzFilter = ctx.createBiquadFilter();
    buzzFilter.type = 'lowpass';
    buzzFilter.frequency.value = 3200;
    buzzFilter.Q.value = 0.6;

    const buzzGain = ctx.createGain();
    buzzGain.gain.value = 0.9;

    const buzz = ctx.createBufferSource();
    buzz.buffer = buildBuzzBuffer(ctx);
    buzz.loop = true;
    buzz.connect(buzzFilter);
    buzzFilter.connect(buzzGain);
    buzzGain.connect(master);

    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.value = 1400;
    noiseFilter.Q.value = 0.55;

    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0;

    const noise = ctx.createBufferSource();
    noise.buffer = buildNoiseBuffer(ctx);
    noise.loop = true;
    noise.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(master);

    /* медленное замирание — «дыхание» ионосферы */
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.07;
    lfo.connect(lfoGain);
    lfoGain.connect(buzzGain.gain);
    lfo.start();

    buzz.start();
    noise.start();

    Object.assign(audio, { ctx, master, buzz, buzzGain, buzzFilter, noise, noiseGain, noiseFilter, started: true });
    applyVolume();
    syncSignal();
  }

  function applyVolume() {
    if (!audio.ctx) return;
    const target = state.power ? Math.pow(state.vol / 100, 1.6) * 0.55 : 0;
    audio.master.gain.setTargetAtTime(target, audio.ctx.currentTime, 0.12);
  }

  /* ───────────── сигнал ───────────── */

  const sValue = $('#sValue');
  const dbmValue = $('#dbmValue');
  const stateText = $('#stateText');
  const wfState = $('#wfState');

  function detuneHz() { return Math.abs((tunedFreq() - STATION) * 1000); }

  function nearness() {
    const bw = state.mode === 'am' ? 6000 : 2700;
    return clamp(1 - Math.pow(detuneHz() / (bw / 2), 1.4), 0, 1);
  }

  function syncSignal() {
    const near = state.power ? nearness() : 0;

    if (audio.ctx && audio.started) {
      const t = audio.ctx.currentTime;
      audio.buzzFilter.frequency.setTargetAtTime(320 + near * 3100, t, 0.18);
      audio.buzzGain.gain.setTargetAtTime(0.25 + near * 0.75, t, 0.18);
      audio.noiseGain.gain.setTargetAtTime((1 - near) * 0.5 + (near > 0.55 ? 0.02 : 0.06), t, 0.22);
      audio.noiseFilter.frequency.setTargetAtTime(900 + (1 - near) * 2200, t, 0.2);
    }

    const s = near * (state.event === 'voice' ? 0.98 : state.event === 'data' ? 0.92 : 0.88);
    state.signal = s;

    if (s <= 0.02) {
      sValue.textContent = '—';
      dbmValue.textContent = '—';
    } else {
      const units = Math.round(s * 9.6);
      sValue.textContent = units >= 9
        ? 'S9+' + Math.min(60, Math.round((s - 0.94) * 300))
        : 'S' + Math.max(1, units);
      dbmValue.textContent = Math.round(-121 + s * 62) + ' дБм';
    }

    let text;
    if (!state.power) text = 'приёмник выключен';
    else if (state.event === 'voice') text = 'голосовая передача';
    else if (state.event === 'data') text = 'цифровой пакет';
    else if (near < 0.28) text = 'не настроен · шум';
    else if (near < 0.62) text = 'жужжание, с помехами';
    else text = 'жужжание · несущая 25 Гц';
    stateText.textContent = text;

    wfState.textContent = state.power ? (near < 0.3 ? 'шум' : 'приём') : 'ожидание';
    wfState.dataset.live = String(state.power);
  }

  /* ═══════════════════════════════════════════════════════════
     ПАНОРАМА
     ═══════════════════════════════════════════════════════════ */

  const wfCanvas = $('#waterfall');
  const spCanvas = $('#spectrum');
  const wfCtx = wfCanvas.getContext('2d');
  const spCtx = spCanvas.getContext('2d');

  const SPAN = 4800;           // Гц на всю ширину панорамы
  const SPEC_H = 64;

  let wfW = 360, wfH = 200;
  let peakHz = 26;
  let hist = document.createElement('canvas');
  let histCtx = hist.getContext('2d');
  let histRow = null;
  let spectrum = new Float32Array(360);
  let lastFrame = 0;
  let needleShown = 0;

  const smeterNeedle = $('#smeterNeedle');

  function sizeCanvas(canvas, ctx, w, h) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function fitCanvases() {
    const rw = wfCanvas.clientWidth || 360;
    const rh = wfCanvas.clientHeight || 200;
    wfW = Math.max(160, Math.round(rw));
    wfH = Math.max(80, Math.round(rh));

    sizeCanvas(wfCanvas, wfCtx, wfW, wfH);
    sizeCanvas(spCanvas, spCtx, spCanvas.clientWidth || 360, SPEC_H);

    hist.width = wfW;
    hist.height = wfH;
    histCtx = hist.getContext('2d');
    histCtx.fillStyle = '#080a07';
    histCtx.fillRect(0, 0, wfW, wfH);
    histRow = histCtx.createImageData(wfW, 1);
    spectrum = new Float32Array(wfW);

    // на широком экране панорама растянута — пик кажется уже
    peakHz = clamp(wfW / 240, 18, 42);
  }

  const axis = $('#wfAxis');
  (function buildAxis() {
    const half = SPAN / 2000;
    [STATION - half, STATION - 1, STATION, STATION + 1, STATION + half].forEach((f) => {
      const s = document.createElement('span');
      s.textContent = f.toFixed(1);
      axis.appendChild(s);
    });
  })();

  const PALETTE = [
    [0.00, 7, 9, 6],
    [0.28, 33, 45, 29],
    [0.50, 94, 95, 53],
    [0.68, 195, 131, 43],
    [0.85, 233, 164, 65],
    [1.00, 255, 233, 188],
  ];

  function wfColor(v) {
    v = clamp(v, 0, 1);
    for (let i = 1; i < PALETTE.length; i++) {
      if (v <= PALETTE[i][0]) {
        const a = PALETTE[i - 1], b = PALETTE[i];
        const t = (v - a[0]) / (b[0] - a[0]);
        return [lerp(a[1], b[1], t) | 0, lerp(a[2], b[2], t) | 0, lerp(a[3], b[3], t) | 0];
      }
    }
    return [255, 233, 188];
  }

  function drawFrame(now) {
    requestAnimationFrame(drawFrame);
    if (now - lastFrame < 33) return;      // ~30 кадров в секунду
    lastFrame = now;

    const near = state.power ? nearness() : 0;
    const offsetHz = (tunedFreq() - STATION) * 1000;
    const noiseFloor = state.power ? 0.10 + (1 - near) * 0.24 : 0.035;

    /* ── спектр ── */
    for (let x = 0; x < wfW; x++) {
      const f = (x - wfW / 2) / wfW * SPAN;
      const dist = Math.abs(f - offsetHz);
      let v = noiseFloor + Math.random() * 0.07;
      v += Math.exp(-Math.pow(dist / peakHz, 2)) * (state.power ? 0.92 * near : 0);
      if (state.power && near > 0.35) {
        v += Math.exp(-Math.pow((dist - 25) / 9, 2)) * 0.18 * near;
        v += Math.exp(-Math.pow((dist - 50) / 9, 2)) * 0.12 * near;
      }
      v += Math.random() * 0.05 * (1 - near);
      spectrum[x] = Math.max(v, spectrum[x] * 0.86);
    }

    const sw = spCanvas.clientWidth || 360;
    spCtx.clearRect(0, 0, sw, SPEC_H);
    const grad = spCtx.createLinearGradient(0, SPEC_H, 0, 0);
    grad.addColorStop(0, 'rgba(233,164,65,.05)');
    grad.addColorStop(1, 'rgba(233,164,65,.5)');
    spCtx.beginPath();
    spCtx.moveTo(0, SPEC_H);
    for (let x = 0; x < sw; x++) {
      const idx = Math.min(wfW - 1, Math.floor(x / sw * wfW));
      spCtx.lineTo(x, SPEC_H - clamp(spectrum[idx], 0, 1) * (SPEC_H - 6));
    }
    spCtx.lineTo(sw, SPEC_H);
    spCtx.closePath();
    spCtx.fillStyle = grad;
    spCtx.fill();
    spCtx.strokeStyle = 'rgba(255,207,138,.8)';
    spCtx.lineWidth = 1;
    spCtx.beginPath();
    for (let x = 0; x < sw; x++) {
      const idx = Math.min(wfW - 1, Math.floor(x / sw * wfW));
      const y = SPEC_H - clamp(spectrum[idx], 0, 1) * (SPEC_H - 6);
      x === 0 ? spCtx.moveTo(x, y) : spCtx.lineTo(x, y);
    }
    spCtx.stroke();

    /* ── водопад: сдвиг истории на строку вниз ── */
    histCtx.globalCompositeOperation = 'copy';
    histCtx.drawImage(hist, 0, 0, wfW, wfH, 0, 1, wfW, wfH);
    histCtx.globalCompositeOperation = 'source-over';

    const row = histRow.data;
    for (let x = 0; x < wfW; x++) {
      const f = (x - wfW / 2) / wfW * SPAN;
      const dist = Math.abs(f - offsetHz);
      let v = noiseFloor * 0.55 + Math.random() * 0.09;
      v += Math.exp(-Math.pow(dist / (peakHz * 0.92), 2)) * near * 1.05;
      if (state.power && near > 0.4) {
        v += Math.exp(-Math.pow((dist - 25) / 7, 2)) * 0.16 * near;
      }
      const [r, g, b] = wfColor(v);
      const i = x * 4;
      row[i] = r; row[i + 1] = g; row[i + 2] = b; row[i + 3] = 255;
    }
    histCtx.putImageData(histRow, 0, 0);

    wfCtx.clearRect(0, 0, wfW, wfH);
    wfCtx.drawImage(hist, 0, 0, wfW, wfH, 0, 0, wfW, wfH);

    /* маркер настройки */
    const cx = wfW / 2 + offsetHz / SPAN * wfW;
    wfCtx.fillStyle = 'rgba(255,207,138,.5)';
    wfCtx.fillRect(cx - 0.5, 0, 1, wfH);

    /* ── S-метр ── */
    const target = state.power ? near * (state.event === 'voice' ? 0.98 : 0.88) : 0;
    needleShown = lerp(needleShown, target, 0.14);
    smeterNeedle.style.transform = 'rotate(' + (-152 + clamp(needleShown, 0, 1) * 124 + 90).toFixed(1) + 'deg)';
  }

  /* тики S-метра */
  (function buildSmeter() {
    const g = $('#smeterTicks');
    const cx = 110, cy = 108, R = 84;
    const n = 13;
    for (let i = 0; i < n; i++) {
      const a = (-152 + (124 / (n - 1)) * i) * Math.PI / 180;
      const major = i % 3 === 0 || i === n - 1;
      const r1 = major ? R - 12 : R - 7;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', (cx + Math.cos(a) * R).toFixed(2));
      line.setAttribute('y1', (cy + Math.sin(a) * R).toFixed(2));
      line.setAttribute('x2', (cx + Math.cos(a) * r1).toFixed(2));
      line.setAttribute('y2', (cy + Math.sin(a) * r1).toFixed(2));
      if (major) line.setAttribute('class', 'is-major');
      g.appendChild(line);
    }
  })();

  /* ═══════════════════════════════════════════════════════════
     ЭФИР: события станции
     ═══════════════════════════════════════════════════════════ */

  const CALLSIGNS = ['НЖТИ', 'МОЛНИОРОСА', 'АКУШЕРКА', 'ПЕРЕМИРИЧОК', 'УЛВН', 'НАСТРОЙКА', 'КОЛБАСА'];
  let eventTimer = null;

  function scheduleEvent() {
    clearTimeout(eventTimer);
    eventTimer = setTimeout(runEvent, 26000 + Math.random() * 34000);
  }

  function runEvent() {
    if (!state.power) { scheduleEvent(); return; }
    const roll = Math.random();
    if (roll < 0.55) { scheduleEvent(); return; }   // обычное жужжание
    if (roll < 0.84) fireData(); else fireVoice();
    scheduleEvent();
  }

  function randomMessage() {
    const a = CALLSIGNS[Math.floor(Math.random() * CALLSIGNS.length)];
    const n1 = String(1000 + Math.floor(Math.random() * 8999));
    const n2 = String(1000 + Math.floor(Math.random() * 8999));
    return a + ' ' + n1 + ' ' + n2;
  }

  function fireData() {
    state.event = 'data';
    syncSignal();
    playBurst();
    const msg = randomMessage();
    showToast('Цифровой пакет в эфире', {
      detail: msg,
      action: { label: 'в карточку', run: () => prefillForm('data', msg) },
      ttl: 9000,
    });
    setTimeout(() => { state.event = null; syncSignal(); }, 6000);
  }

  function fireVoice() {
    state.event = 'voice';
    syncSignal();
    const msg = randomMessage();
    speak(msg);
    showToast('Голосовая передача', {
      detail: msg,
      action: { label: 'в карточку', run: () => prefillForm('voice', msg) },
      ttl: 12000,
    });
    setTimeout(() => { state.event = null; syncSignal(); }, 9000);
  }

  function playBurst() {
    if (!audio.ctx || !state.power) return;
    const ctx = audio.ctx;
    const t0 = ctx.currentTime;
    const g = ctx.createGain();
    g.gain.value = 0;
    g.connect(audio.master);
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = 900;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = 1100;
    filt.Q.value = 1.2;
    osc.connect(filt);
    filt.connect(g);

    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.16, t0 + 0.05);
    for (let i = 0; i < 26; i++) {
      osc.frequency.setValueAtTime(Math.random() < 0.5 ? 700 : 1250, t0 + 0.08 + i * 0.075);
    }
    g.gain.setValueAtTime(0.16, t0 + 1.9);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.3);
    osc.start(t0);
    osc.stop(t0 + 2.4);
  }

  function speak(text) {
    if (!('speechSynthesis' in window)) { playBurst(); return; }
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ru-RU';
      u.rate = 0.82;
      u.pitch = 0.55;
      u.volume = 0.9;
      const ru = speechSynthesis.getVoices().find((v) => /^ru/i.test(v.lang));
      if (ru) u.voice = ru;
      speechSynthesis.speak(u);
    } catch (_) { playBurst(); }
  }

  /* ═══════════════════════════════════════════════════════════
     ПИТАНИЕ
     ═══════════════════════════════════════════════════════════ */

  const powerBtn = $('#powerBtn');
  const airLamp = $('#airLamp');

  function setPower(on) {
    state.power = on;
    document.body.dataset.power = on ? 'on' : 'off';
    powerBtn.setAttribute('aria-pressed', String(on));
    airLamp.dataset.live = String(on);

    if (on) {
      initAudio();
      if (audio.ctx && audio.ctx.state === 'suspended') audio.ctx.resume();
      applyVolume();
      syncSignal();
      scheduleEvent();
      showToast('Приёмник включён', { detail: '4625 кГц · USB · идёт поиск несущей' });
    } else {
      applyVolume();
      clearTimeout(eventTimer);
      state.event = null;
      if ('speechSynthesis' in window) speechSynthesis.cancel();
      syncSignal();
    }
  }

  powerBtn.addEventListener('click', () => setPower(!state.power));

  /* ═══════════════════════════════════════════════════════════
     ТОСТЫ
     ═══════════════════════════════════════════════════════════ */

  const toastsEl = $('#toasts');

  function showToast(title, opts = {}) {
    const el = document.createElement('div');
    el.className = 'toast';

    const text = document.createElement('div');
    text.className = 'toast__text';
    const h = document.createElement('p');
    h.className = 'toast__title';
    h.textContent = title;
    text.appendChild(h);
    if (opts.detail) {
      const d = document.createElement('p');
      d.className = 'toast__detail';
      d.textContent = opts.detail;
      text.appendChild(d);
    }
    el.appendChild(text);

    let timer;
    function dismiss() {
      clearTimeout(timer);
      el.classList.add('is-out');
      setTimeout(() => el.remove(), 300);
    }

    if (opts.action) {
      const b = document.createElement('button');
      b.className = 'toast__btn';
      b.type = 'button';
      b.textContent = opts.action.label;
      b.addEventListener('click', () => { opts.action.run(); dismiss(); });
      el.appendChild(b);
    }

    toastsEl.appendChild(el);
    while (toastsEl.children.length > 3) toastsEl.firstElementChild.remove();
    timer = setTimeout(dismiss, opts.ttl || 4200);
    return dismiss;
  }

  /* ═══════════════════════════════════════════════════════════
     ЖУРНАЛ
     ═══════════════════════════════════════════════════════════ */

  const TYPE_META = {
    buzz:    { label: 'жужжание', color: '#a87c1e' },
    voice:   { label: 'голос',    color: '#b8452f' },
    data:    { label: 'цифра',    color: '#4c6b3c' },
    noise:   { label: 'помеха',   color: '#6f6754' },
    silence: { label: 'тишина',   color: '#8a8578' },
  };

  const logList = $('#logList');
  const logEmpty = $('#logEmpty');
  const logFoot = $('#logFoot');
  const logTotal = $('#logTotal');

  let entries = loadEntries();
  let filter = 'all';

  function loadEntries() {
    try {
      const arr = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (_) { return []; }
  }

  function saveEntries() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(entries.slice(0, 200))); } catch (_) { /* приватный режим */ }
  }

  const fmtTime = (ts) => new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit',
    second: '2-digit', hour12: false,
  }).format(new Date(ts));

  const fmtDate = (ts) => new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit',
  }).format(new Date(ts));

  function renderLog(highlightId) {
    const visible = entries.filter((e) => filter === 'all' || e.type === filter);
    logList.innerHTML = '';
    const frag = document.createDocumentFragment();

    visible.forEach((e) => {
      const meta = TYPE_META[e.type] || TYPE_META.buzz;
      const li = document.createElement('li');
      li.className = 'entry' + (e.id === highlightId ? ' is-new' : '');
      li.style.setProperty('--tag', meta.color);
      li.dataset.id = e.id;

      const head = document.createElement('div');
      head.className = 'entry__head';
      const time = document.createElement('span');
      time.className = 'entry__time';
      time.textContent = fmtTime(e.ts);
      const date = document.createElement('span');
      date.className = 'entry__date';
      date.textContent = fmtDate(e.ts);
      const tag = document.createElement('span');
      tag.className = 'entry__tag';
      tag.textContent = meta.label;
      head.append(time, date, tag);

      const body = document.createElement('p');
      body.className = 'entry__body' + (e.text ? '' : ' entry__body--muted');
      body.textContent = e.text || 'без описания';

      const m = document.createElement('div');
      m.className = 'entry__meta';
      const parts = [
        ['частота', e.freq.toFixed(2) + ' кГц'],
        ['режим', e.mode],
        ['сигнал', 'S' + e.signal],
        ['оператор', e.operator],
      ];
      parts.forEach(([k, v], i) => {
        if (i) {
          const sep = document.createElement('span');
          sep.className = 'sep';
          m.appendChild(sep);
        }
        const s = document.createElement('span');
        const kk = document.createElement('span');
        kk.className = 'entry__k';
        kk.textContent = k;
        s.append(kk, document.createTextNode(v));
        m.appendChild(s);
      });
      if (e.auto) {
        const b = document.createElement('span');
        b.className = 'entry__auto';
        b.textContent = 'авто';
        m.appendChild(b);
      }

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'entry__del';
      del.setAttribute('aria-label', 'Удалить запись ' + fmtTime(e.ts));
      del.textContent = '×';
      del.addEventListener('click', () => removeEntry(e.id));
      m.appendChild(del);

      li.append(head, body, m);
      frag.appendChild(li);
    });

    logList.appendChild(frag);
    logEmpty.hidden = visible.length > 0;
    logFoot.hidden = entries.length === 0;
    logTotal.textContent = declOfNum(entries.length, ['запись', 'записи', 'записей']);
    updateCounts();
  }

  function updateCounts() {
    const counts = { all: entries.length, voice: 0, buzz: 0, data: 0 };
    entries.forEach((e) => { if (counts[e.type] !== undefined) counts[e.type]++; });
    $$('[data-count]').forEach((el) => {
      el.textContent = String(counts[el.dataset.count] ?? 0);
    });
  }

  function declOfNum(n, forms) {
    const a = Math.abs(n) % 100;
    const b = a % 10;
    if (a > 10 && a < 20) return n + ' ' + forms[2];
    if (b > 1 && b < 5) return n + ' ' + forms[1];
    if (b === 1) return n + ' ' + forms[0];
    return n + ' ' + forms[2];
  }

  function removeEntry(id) {
    const idx = entries.findIndex((e) => e.id === id);
    if (idx < 0) return;
    const [removed] = entries.splice(idx, 1);
    saveEntries();
    renderLog();
    showToast('Запись удалена', {
      detail: fmtTime(removed.ts) + ' · ' + (TYPE_META[removed.type] || TYPE_META.buzz).label,
      action: {
        label: 'вернуть',
        run: () => {
          entries.splice(idx, 0, removed);
          saveEntries();
          renderLog(removed.id);
        },
      },
    });
  }

  $('#filters').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    filter = b.dataset.filter;
    $$('.chip').forEach((c) => c.classList.toggle('is-on', c === b));
    renderLog();
  });

  $('#clearLogBtn').addEventListener('click', () => {
    if (!entries.length) return;
    const backup = entries.slice();
    entries = [];
    saveEntries();
    renderLog();
    showToast('Журнал очищен', {
      detail: declOfNum(backup.length, ['запись', 'записи', 'записей']) + ' удалено',
      action: { label: 'вернуть', run: () => { entries = backup; saveEntries(); renderLog(); } },
      ttl: 7000,
    });
  });

  /* ═══════════════════════════════════════════════════════════
     ФОРМА
     ═══════════════════════════════════════════════════════════ */

  const form = $('#logForm');
  const fOperator = $('#fOperator');
  const fFreq = $('#fFreq');
  const fType = $('#fType');
  const fSignal = $('#fSignal');
  const fSignalOut = $('#fSignalOut');
  const fText = $('#fText');
  const fCount = $('#fCount');
  const fAutoTime = $('#fAutoTime');

  function updateCount() {
    fCount.textContent = fText.value.length + ' / 280';
    fCount.classList.toggle('is-near', fText.value.length > 250);
  }

  fSignal.addEventListener('input', () => { fSignalOut.textContent = fSignal.value; });
  fText.addEventListener('input', updateCount);

  function fieldError(input, msg) {
    const err = input.closest('.field').querySelector('[data-err]');
    if (!err) return;
    err.textContent = msg || '';
    err.classList.toggle('is-on', Boolean(msg));
    if (msg) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  const freqOk = () => {
    const f = Number(fFreq.value);
    return Number.isFinite(f) && f >= 4600 && f <= 4700;
  };

  function validate() {
    let ok = true;
    if (!fOperator.value.trim()) {
      fieldError(fOperator, 'Укажите оператора — кто вёл наблюдение');
      ok = false;
    } else fieldError(fOperator, '');
    if (!freqOk()) {
      fieldError(fFreq, 'Частота от 4600 до 4700 кГц');
      ok = false;
    } else fieldError(fFreq, '');
    return ok;
  }

  fOperator.addEventListener('input', () => {
    if (fOperator.value.trim()) fieldError(fOperator, '');
  });
  fFreq.addEventListener('input', () => {
    if (freqOk()) fieldError(fFreq, '');
  });

  function prefillForm(type, text) {
    fFreq.value = tunedFreq().toFixed(2);
    const radio = form.querySelector('input[name="fmode"][value="' + state.mode.toUpperCase() + '"]');
    if (radio) radio.checked = true;
    if (type) fType.value = type;
    const s = clamp(Math.round(state.signal * 9.5) || 1, 1, 10);
    fSignal.value = String(s);
    fSignalOut.textContent = String(s);
    if (text) {
      fText.value = text;
      updateCount();
    }
    $('#formSection').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    setTimeout(() => fOperator.focus({ preventScroll: true }), reduced ? 0 : 420);
  }

  $('#toCardBtn').addEventListener('click', () => {
    if (!state.power) {
      showToast('Сначала включите приёмник', { detail: 'кнопка «приём» на шасси' });
      return;
    }
    prefillForm(null, null);
    if (!fOperator.value.trim()) {
      showToast('Данные приёмника перенесены', { detail: 'осталось указать оператора' });
    }
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!validate()) {
      const bad = form.querySelector('[aria-invalid="true"]');
      if (bad) bad.focus();
      return;
    }

    const entry = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      ts: Date.now(),
      operator: fOperator.value.trim().slice(0, 40),
      freq: Number(fFreq.value),
      mode: (form.querySelector('input[name="fmode"]:checked') || {}).value || 'USB',
      signal: Number(fSignal.value),
      type: fType.value,
      text: fText.value.trim().slice(0, 280),
      auto: fAutoTime.checked,
    };

    entries.unshift(entry);
    saveEntries();

    if (filter !== 'all' && filter !== entry.type) {
      filter = 'all';
      $$('.chip').forEach((c) => c.classList.toggle('is-on', c.dataset.filter === 'all'));
    }
    renderLog(entry.id);
    showToast('Запись внесена в журнал', {
      detail: fmtTime(entry.ts) + ' · ' + (TYPE_META[entry.type] || TYPE_META.buzz).label,
    });

    fText.value = '';
    updateCount();
    fType.value = 'buzz';
    $('#logTitle').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
  });

  form.addEventListener('reset', () => {
    setTimeout(() => {
      fieldError(fOperator, '');
      fieldError(fFreq, '');
      fFreq.value = tunedFreq().toFixed(2);
      fSignal.value = '9';
      fSignalOut.textContent = '9';
      fType.value = 'buzz';
      updateCount();
    }, 0);
  });

  /* ═══════════════════════════════════════════════════════════
     СТАРТ
     ═══════════════════════════════════════════════════════════ */

  $('#footYear').textContent = new Date().getFullYear();

  fitCanvases();
  let resizeT;
  window.addEventListener('resize', () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(fitCanvases, 160);
  });

  paintDial();
  paintReadout();
  updateCount();
  syncSignal();
  renderLog();
  requestAnimationFrame(drawFrame);

  setTimeout(() => {
    if (!state.power) {
      showToast('Нажмите «приём»', {
        detail: 'включится 4625 кГц · USB · жужжание',
        ttl: 9000,
      });
    }
  }, 1600);

})();
