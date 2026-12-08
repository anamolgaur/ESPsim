/* =====================================================================
 * ESPSIM — parts and libraries added in 2.9
 * ---------------------------------------------------------------------
 *   sd_card           microSD card module (SPI) with the SD library:
 *                     files are kept per card and shown on the part
 *   logic_analyzer    8-channel logic analyzer that draws every edge
 *                     the board makes, even ones faster than a frame
 *   dfplayer          DFPlayer Mini MP3 module (serial) with the
 *                     DFRobotDFPlayerMini library. ESPSIM does not play
 *                     sound files: the part shows the track, volume and
 *                     a progress bar, and BUSY goes LOW while "playing".
 * Written for ESPSIM.
 * ===================================================================== */

/* =====================================================================
 * microSD card module
 * ---------------------------------------------------------------------
 * The usual blue breakout: 3.3 V regulator and level shifter, so it
 * works from 5 V boards too. SPI: MISO, MOSI, SCK and a CS pin of your
 * choice. The card's files live in P.st.fs ({ path: text }) and survive a
 * reset of the board but not a reload of the page; the "Card" setting
 * can start with a few example files or with the card removed.
 * ===================================================================== */
const SD_SEED = {
  empty: {},
  examples: {
    '/config.txt': 'ssid=ESPSIM-Network\ninterval=10\nunit=C\n',
    '/notes.txt': 'This card came with ESPSIM.\nEach line is one note.\nThe last line has no newline at the end.',
    '/data/old.csv': 'time,value\n0,21.5\n10,21.7\n20,21.6\n'
  }
};
defPart({
  type: 'sd_card', name: 'microSD card module', cat: 'Storage', ref: 'U',
  desc: 'SPI microSD card reader. Wire MISO, MOSI, SCK to the board\'s SPI pins and CS to any pin. Library: SD (SD.begin(CS), SD.open, File.print/read). The files on the card show on the part.',
  props: { card: { label: 'Card', type: 'select', def: 'empty', options: ['empty', 'examples', 'removed'] } },
  pins: () => modulePins(['GND', 'VCC', 'MISO', 'MOSI', 'SCK', 'CS']),
  box: () => [-8, -96, 112, 96],
  svg: () => {
    let s = D2.pcb(-6, -94, 108, 90, '#1d4fa8');
    // card slot with the card half in it
    s += `<rect x="4" y="-90" width="44" height="34" rx="2" fill="#c8ccd2" stroke="#8c9198" stroke-width=".6"/>`;
    s += `<rect class="card" x="10" y="-86" width="32" height="26" rx="1.5" fill="#1b1d21"/><text class="cardl" x="26" y="-71" font-size="4" fill="#9aa3ad" text-anchor="middle">microSD</text>`;
    s += A.qfp(64, -84, 14, 10, 'LVC125') + `<rect x="62" y="-68" width="10" height="6" fill="#111"/>`;
    // file list window
    s += `<rect x="2" y="-52" width="96" height="40" rx="1.5" fill="#0b0d10"/><text class="fl" x="5" y="-46" font-size="3.4" fill="#9fe1b0" font-family="ui-monospace,monospace"></text>`;
    s += `<circle class="act" cx="90" cy="-84" r="1.8" fill="#ff3b3b" opacity=".15"/>`;
    return s + D2.pins(['GND', 'VCC', 'MISO', 'MOSI', 'SCK', 'CS']);
  },
  paint(p, g, vis) {
    g.querySelector('.card').setAttribute('opacity', vis.removed ? 0 : 1);
    g.querySelector('.cardl').textContent = vis.removed ? 'no card' : 'microSD';
    g.querySelector('.act').setAttribute('opacity', vis.act ? 1 : 0.15);
    const el = g.querySelector('.fl'), lines = vis.lines || [];
    if (el.dataset.k !== lines.join('|')) {
      el.dataset.k = lines.join('|');
      el.innerHTML = lines.map((l, i) => `<tspan x="5" dy="${i ? 4.6 : 0}">${l.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</tspan>`).join('');
    }
  },
  stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 400); for (const n of ['MISO', 'MOSI', 'SCK', 'CS']) S.r(P.n(n), P.n('GND'), 1e5); },
  step(P, sim) {
    const card = prop(P, 'card');
    if (P.st.seed !== card) { P.st.seed = card; P.st.fs = Object.assign({}, SD_SEED[card] || {}); }
    P.st.ok = card !== 'removed' && powered(sim, P, 'VCC', 'GND', 3);
    P.vis.removed = card === 'removed';
    P.vis.act = P.st.act > 0; if (P.st.act > 0) P.st.act--;
    // file list: name and size, newest write marked with *
    const names = Object.keys(P.st.fs || {}).sort();
    P.vis.lines = card === 'removed' ? ['(no card)'] : !names.length ? ['(empty card)'] :
      names.slice(0, 7).map(n => `${n === P.st.last ? '*' : ' '}${n.slice(0, 16).padEnd(16)} ${String((P.st.fs[n] || '').length).padStart(5)} B`).concat(names.length > 7 ? [`  +${names.length - 7} more`] : []);
  }
});

/* =====================================================================
 * Logic analyzer
 * ---------------------------------------------------------------------
 * D0-D7 inputs. For a channel wired straight to a board pin it reads
 * that pin's edge history (every change the sketch made, with its time),
 * so a fast SPI or I²C burst shows correctly even though the screen only
 * updates 60 times a second. Other channels are sampled each step.
 * Time window: the "Span" setting. Channel names follow the net names
 * of whatever they are wired to.
 * ===================================================================== */
const LA_CH = ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7'];
const LA_COL = ['#f5d33a', '#5ad1ff', '#ff6f91', '#7cff9a', '#c79bff', '#ffa94d', '#4de0d0', '#eeeeee'];
defPart({
  type: 'logic_analyzer', name: 'Logic analyzer (8 channels)', cat: 'Instruments', ref: 'LA', instrument: true,
  desc: 'Shows the HIGH/LOW history of up to 8 signals, so you can see PWM, serial, SPI or I²C traffic. Set the time span in the inspector. A channel wired to a board pin catches every edge.',
  props: { span: { label: 'Span', type: 'select', def: '10 ms', options: ['100 µs', '1 ms', '10 ms', '100 ms', '1 s'] } },
  pins: () => [...LA_CH.map((n, i) => ({ n, x: i * 10, y: 0 })), { n: 'GND', x: 90, y: 0 }],
  box: () => [-14, -128, 132, 128],
  svg: p => {
    let s = R(-14, -126, 132, 120, '#23262c', { rx: 4, stroke: '#111' }) + R(-8, -120, 120, 96, '#06080a', { rx: 1 });
    for (let i = 1; i < 10; i++) s += L(-8 + i * 12, -120, -8 + i * 12, -24, '#141a20', 0.3);
    LA_CH.forEach((n, i) => { s += `<polyline class="w${i}" fill="none" stroke="${LA_COL[i]}" stroke-width="0.7"/>` + T(-5, -111 + i * 12, n, { size: 2.6, fill: '#777', anchor: 'start' }); });
    s += T(108, -18, prop(p, 'span') + ' wide', { size: 2.8, fill: '#999', anchor: 'end' });
    s += [...LA_CH, 'GND'].map((n, i) => L(i * 10, -10, i * 10, 0, i < 8 ? LA_COL[i] : '#888', 1.2) + PIN(i * 10, 0) + T(i * 10, -12, n, { size: 2.3, fill: '#bbb' })).join('');
    return s;
  },
  paint(p, g, vis) {
    const tr = vis.tr || [];
    for (let i = 0; i < 8; i++) g.querySelector('.w' + i).setAttribute('points', tr[i] || '');
  },
  stamp(P, S) { for (const n of LA_CH) S.r(P.n(n), P.n('GND'), 1e6); },
  step(P, sim) {
    const span = { '100 µs': 1e-4, '1 ms': 1e-3, '10 ms': 1e-2, '100 ms': 0.1, '1 s': 1 }[prop(P, 'span')] || 0.01;
    const now = sim.t, t0 = now - span;
    P.st.smp = P.st.smp || LA_CH.map(() => []);
    P.vis.tr = LA_CH.map((n, i) => {
      if (sim.netOfPin(P, n) == null || sim.partsOnNet(sim.netOfPin(P, n)).length < 2) return '';
      const y = lvl => (-111 + i * 12 + (lvl ? -4 : 3)).toFixed(1);
      const x = t => (-8 + 120 * (t - t0) / span).toFixed(2);
      const src = sim.mcuPinOnNet(P, n);
      let ev;
      const pin = src && src.pin;
      // PWM, tone() and servo pins are kept as "duty at frequency" rather than
      // single edges, so draw the square wave they stand for.
      const per = pin && (pin.tone ? 1 / pin.tone : pin.servo != null && pin.pwm == null ? 0.02 : pin.pwm != null ? 1 / (pin.pwmF || 1000) : 0);
      if (per) {
        const duty = pin.tone ? 0.5 : pin.pwm != null ? pin.pwm : (0.5 + pin.servo / 180 * 2) / 20;
        if (span / per > 1500) {
          // too many periods to draw one by one: a solid band says "switching fast"
          return `${x(t0)},${y(1)} ${x(now)},${y(1)} ${x(now)},${y(0)} ${x(t0)},${y(0)} ${x(t0)},${y(1)}`;
        }
        ev = [];
        for (let k = Math.floor(t0 / per); k * per <= now; k++) { ev.push([k * per, 1], [k * per + duty * per, 0]); }
        ev = ev.filter(e => e[0] >= t0 && e[0] <= now);
        ev.unshift([t0, ((t0 / per) % 1) < duty ? 1 : 0]);
      } else if (src && src.pin.hist && src.pin.hist.length) {
        // edges from the pin's history; the level before the window is the last edge before it
        const h = src.pin.hist; let start = 0;
        for (const e of h) if (e[0] <= t0) start = e[1] ? 1 : 0;
        ev = [[t0, start], ...h.filter(e => e[0] > t0 && e[0] <= now).map(e => [e[0], e[1] ? 1 : 0])];
      } else {
        const s = P.st.smp[i];
        s.push([now, sim.v(P, n) - sim.v(P, 'GND') > 1.5 ? 1 : 0]);
        while (s.length > 2 && s[1][0] < t0) s.shift();
        ev = s.length ? [[t0, s[0][1]], ...s.filter(e => e[0] > t0)] : [];
      }
      if (!ev.length) return '';
      // square wave: horizontal to each edge time, then vertical
      let pts = [`${x(ev[0][0])},${y(ev[0][1])}`], last = ev[0][1];
      for (const [t, l] of ev.slice(1)) { if (l === last) continue; pts.push(`${x(t)},${y(last)}`, `${x(t)},${y(l)}`); last = l; }
      pts.push(`${x(now)},${y(last)}`);
      return pts.join(' ');
    });
  }
});

/* =====================================================================
 * DFPlayer Mini
 * ---------------------------------------------------------------------
 * Serial at 9600 baud: wire the module's TX to the board's RX and its RX
 * to the board's TX (with a 1k resistor on hardware). The card holds the
 * number of tracks set in the inspector; each "plays" for its length.
 * ===================================================================== */
const DF_LEN = n => 12 + ((n * 7) % 11);      // seconds, different per track
defPart({
  type: 'dfplayer', name: 'MP3 player (DFPlayer Mini)', cat: 'Outputs', ref: 'U',
  desc: 'MP3 player module with a microSD slot and a small amplifier for a 3 W speaker. Controlled over serial (9600 baud) with DFRobotDFPlayerMini. ESPSIM shows the track and volume but does not play audio. BUSY is LOW while a track plays.',
  props: { tracks: { label: 'Tracks on card', type: 'select', def: '10', options: ['3', '5', '10', '20', '50'] } },
  uart: {
    read(P) { const s = P.st.toBoard || ''; P.st.toBoard = ''; return s; },
    write() {},                                 // commands come through the library, not as text
    open(P) { P.st.opened = true; }
  },
  pins: () => modulePins(['VCC', 'RX', 'TX', 'SPK1', 'GND', 'SPK2', 'BUSY']),
  box: () => [-8, -96, 86, 96],
  svg: () => {
    let s = D2.pcb(-6, -94, 82, 52, '#141414');
    s += `<rect x="6" y="-90" width="40" height="30" rx="1.5" fill="#c8ccd2"/><rect x="11" y="-86" width="30" height="22" rx="1" fill="#1b1d21"/>`;
    s += A.qfp(58, -82, 12, 12, 'YX5200');
    s += `<circle class="busy" cx="68" cy="-56" r="1.6" fill="#38a0ff" opacity=".1"/>`;
    // the speaker beside the module
    s += `<circle cx="34" cy="-22" r="16" fill="#1d1f24" stroke="#444" stroke-width="1"/><circle class="cone" cx="34" cy="-22" r="9" fill="#2a2d33"/><circle cx="34" cy="-22" r="3" fill="#111"/>`;
    s += `<text class="now" x="56" y="-34" font-size="3.6" fill="#9fe1b0" font-family="ui-monospace,monospace"></text><text class="vol" x="56" y="-28" font-size="3" fill="#888"></text>`;
    s += `<rect x="56" y="-24" width="20" height="2.4" fill="#222"/><rect class="bar" x="56" y="-24" width="0" height="2.4" fill="#38a0ff"/>`;
    return s + D2.pins(['VCC', 'RX', 'TX', 'SPK1', 'GND', 'SPK2', 'BUSY']);
  },
  paint(p, g, vis) {
    g.querySelector('.busy').setAttribute('opacity', vis.play ? 1 : 0.1);
    g.querySelector('.now').textContent = vis.track ? `${vis.play ? '▶' : '❚❚'} ${String(vis.track).padStart(4, '0')}.mp3` : 'stopped';
    g.querySelector('.vol').textContent = `vol ${vis.vol ?? 0}/30`;
    g.querySelector('.bar').setAttribute('width', (20 * (vis.pos || 0)).toFixed(1));
    g.querySelector('.cone').setAttribute('r', vis.play ? (9 + Math.sin(Date.now() / 60) * 0.8 * (vis.vol || 0) / 30).toFixed(2) : 9);
  },
  stamp(P, S) {
    S.r(P.n('VCC'), P.n('GND'), P.st.playing ? 60 : 300);
    // BUSY: driven LOW while playing, pulled HIGH (to VCC) when idle
    if (P.st.playing) S.v(P.n('BUSY'), P.n('GND'), 0, 200); else S.r(P.n('BUSY'), P.n('VCC'), 10000);
  },
  step(P, sim) {
    const st = P.st;
    st.ok = powered(sim, P, 'VCC', 'GND', 3);
    if (!st.ok) { st.playing = false; P.vis.play = false; P.vis.track = 0; return; }
    if (st.playing) {
      st.pos = (st.pos || 0) + (sim.t - (st.lt ?? sim.t));
      if (st.pos >= DF_LEN(st.track)) {
        st.done = st.track;                       // reported to the sketch by available()/read()
        if (st.loopOne) st.pos = 0;
        else if (st.all) { st.track = st.track % st.n + 1; st.pos = 0; }
        else st.playing = false;
      }
    }
    st.lt = sim.t;
    P.vis.play = !!st.playing; P.vis.track = st.track || 0; P.vis.vol = st.vol ?? 20;
    P.vis.pos = st.track ? Math.min(1, (st.pos || 0) / DF_LEN(st.track)) : 0;
  }
});

/* =====================================================================
 * Libraries: SD, DFRobotDFPlayerMini
 * ===================================================================== */
for (const c of ['File', 'DFRobotDFPlayerMini', 'Adafruit_BMP085', 'Adafruit_PCD8544']) CPP_CLASSES.add(c);
LIB_EXT.push((api, M, sim, spec) => {
  /* ---- SD ---- */
  let sdCs = -1;
  const card = () => { const P = sdCs < 0 ? null : partOnGpio(M, sim, sdCs, 'sd_card', 'CS'); return P && P.st.ok ? P : null; };
  const norm = p => { p = String(p); if (!p.startsWith('/')) p = '/' + p; return p.replace(/\/+/g, '/'); };
  const touch = P => { P.st.act = 6; sim.dirty = true; };
  // a File object over one path (or a directory listing)
  const fileObj = (P, path, mode) => {
    const fs = P.st.fs;
    const isDir = !(path in fs) && (path === '/' || Object.keys(fs).some(k => k.startsWith(path + '/')));
    let pos = mode === 'a' || mode === 'w' ? (fs[path] || '').length : 0;
    let dirList = isDir ? [...new Set(Object.keys(fs).filter(k => k.startsWith(path === '/' ? '/' : path + '/')).map(k => {
      const rest = k.slice(path === '/' ? 1 : path.length + 1); const i = rest.indexOf('/');
      return (path === '/' ? '/' : path + '/') + (i < 0 ? rest : rest.slice(0, i));
    }))].sort() : [];
    const w = str => { touch(P); fs[path] = (fs[path] || '') + str; P.st.last = path; pos = fs[path].length; return str.length; };
    const F = {
      valueOf: () => 1, __ok: true,
      name: () => path.split('/').pop(), path: () => path, size: () => (fs[path] || '').length, isDirectory: () => isDir,
      available() { return isDir ? 0 : Math.max(0, (fs[path] || '').length - pos); },
      read() { touch(P); const t = fs[path] || ''; return pos < t.length ? t.charCodeAt(pos++) : -1; },
      peek() { const t = fs[path] || ''; return pos < t.length ? t.charCodeAt(pos) : -1; },
      readString() { touch(P); const t = (fs[path] || '').slice(pos); pos += t.length; return t; },
      readStringUntil(c) { touch(P); const t = fs[path] || ''; const ch = typeof c === 'number' ? String.fromCharCode(c) : c; const i = t.indexOf(ch, pos); const r = t.slice(pos, i < 0 ? t.length : i); pos = i < 0 ? t.length : i + 1; return r; },
      parseInt() { const t = (fs[path] || '').slice(pos); const m = /-?\d+/.exec(t); if (!m) { pos = (fs[path] || '').length; return 0; } pos += m.index + m[0].length; return +m[0]; },
      parseFloat() { const t = (fs[path] || '').slice(pos); const m = /-?\d+(\.\d+)?/.exec(t); if (!m) { pos = (fs[path] || '').length; return 0; } pos += m.index + m[0].length; return +m[0]; },
      seek(n) { pos = Math.max(0, Math.min(n, (fs[path] || '').length)); return true; }, position: () => pos,
      print(v, f) { return mode === 'r' ? 0 : w(fmtPrint(v, f)); },
      println(v, f) { return mode === 'r' ? 0 : w((v === undefined ? '' : fmtPrint(v, f)) + '\r\n'); },
      printf(fmt, ...a) { return mode === 'r' ? 0 : w(__sprintf(fmt, ...a)); },
      write(v) { return mode === 'r' ? 0 : w(typeof v === 'number' ? String.fromCharCode(v) : String(v)); },
      flush() {}, close() {},
      openNextFile() { const n = dirList.shift(); return n ? fileObj(P, n, 'r') : null; },
      rewindDirectory() { dirList = fileObj(P, path, 'r').__list(); }, __list: () => dirList.slice()
    };
    return F;
  };
  // A failed open gives null, so  if (!file)  works as in C++.
  const none = null;
  Object.assign(api, {
    // ESP32's SD library opens FILE_WRITE from the start (it empties the file);
    // the Arduino (AVR) one appends. FILE_APPEND always appends.
    FILE_READ: 'r', FILE_WRITE: spec.family === 'esp32' ? 'w' : 'a', FILE_APPEND: 'a', O_READ: 'r', O_WRITE: 'a',
    CARD_NONE: 0, CARD_MMC: 1, CARD_SD: 2, CARD_SDHC: 3, CARD_UNKNOWN: 4,
    SD: {
      begin(cs = (spec.family === 'avr' ? 10 : spec.family === 'esp32' ? 5 : 17)) { sdCs = M.gpio(cs); const P = card(); if (P) touch(P); return !!P; },
      end() {},
      exists(p) { const P = card(); if (!P) return false; p = norm(p); return p in P.st.fs || Object.keys(P.st.fs).some(k => k.startsWith(p + '/')); },
      open(p, mode = 'r') {
        const P = card(); if (!P) return none; p = norm(p);
        // ESP32's SD library treats FILE_WRITE as "start again"; the AVR one appends. ESPSIM follows the board.
        if (mode === 'w') P.st.fs[p] = '';
        if (mode === 'r' && !(p in P.st.fs) && !Object.keys(P.st.fs).some(k => k.startsWith(p + '/')) && p !== '/') return none;
        if (mode !== 'r' && !(p in P.st.fs)) { P.st.fs[p] = ''; P.st.last = p; }
        touch(P);
        return fileObj(P, p, mode);
      },
      remove(p) { const P = card(); if (!P) return false; p = norm(p); if (!(p in P.st.fs)) return false; delete P.st.fs[p]; touch(P); return true; },
      mkdir(p) { return !!card(); }, rmdir(p) { const P = card(); if (!P) return false; p = norm(p); for (const k of Object.keys(P.st.fs)) if (k.startsWith(p + '/')) delete P.st.fs[k]; return true; },
      rename(a, b) { const P = card(); if (!P) return false; a = norm(a); b = norm(b); if (!(a in P.st.fs)) return false; P.st.fs[b] = P.st.fs[a]; delete P.st.fs[a]; return true; },
      cardType() { return card() ? 3 : 0; },
      cardSize() { return card() ? 8 * 1024 * 1024 * 1024 : 0; },     // an 8 GB card
      totalBytes() { return card() ? 8 * 1024 * 1024 * 1024 : 0; },
      usedBytes() { const P = card(); return P ? Object.values(P.st.fs).reduce((a, t) => a + t.length, 0) : 0; }
    }
  });

  /* ---- DFRobotDFPlayerMini ---- */
  api.DFRobotDFPlayerMini = class {
    constructor() { this.dev = null; this.lastDone = 0; }
    begin(stream) { this.dev = stream && stream.dev && stream.dev.type === 'dfplayer' ? stream.dev : null; if (this.dev) this.st().n = +prop(this.dev, 'tracks') || 10; return !!(this.dev && this.dev.st.ok !== false); }
    st() { return this.dev ? this.dev.st : {}; }
    go(n) { const s = this.st(); if (!this.dev) return; s.n = +prop(this.dev, 'tracks') || 10; if (n < 1 || n > s.n) return; s.track = n; s.pos = 0; s.playing = true; sim.dirty = true; }
    play(n = 1) { const s = this.st(); s.loopOne = false; s.all = false; this.go(n); }
    playMp3Folder(n) { this.play(n); } playFolder(f, n) { this.play(n); } playLargeFolder(f, n) { this.play(n); }
    loop(n) { this.play(n); this.st().loopOne = true; }
    enableLoopAll() { const s = this.st(); s.all = true; if (!s.playing) this.go(s.track || 1); } disableLoopAll() { this.st().all = false; }
    enableLoop() { this.st().loopOne = true; } disableLoop() { this.st().loopOne = false; }
    next() { const s = this.st(); this.go(((s.track || 0) % (s.n || 10)) + 1); }
    previous() { const s = this.st(); this.go(s.track > 1 ? s.track - 1 : (s.n || 10)); }
    randomAll() { const s = this.st(); s.all = true; this.go(1 + (Math.random() * (s.n || 10) | 0)); }
    pause() { this.st().playing = false; } start() { const s = this.st(); if (s.track) s.playing = true; }
    stop() { const s = this.st(); s.playing = false; s.pos = 0; }
    volume(v) { this.st().vol = Math.max(0, Math.min(30, v | 0)); } volumeUp() { const s = this.st(); s.vol = Math.min(30, (s.vol ?? 20) + 1); } volumeDown() { const s = this.st(); s.vol = Math.max(0, (s.vol ?? 20) - 1); }
    EQ() {} outputDevice() {} setTimeOut() {} reset() { this.stop(); } sleep() { this.stop(); }
    readVolume() { return this.st().vol ?? 20; }
    readState() { return this.st().playing ? 1 : 0; }      // 1 = playing, 0 = stopped
    readCurrentFileNumber() { return this.st().track || 0; }
    readFileCounts() { return this.dev ? +prop(this.dev, 'tracks') || 10 : -1; }
    // available(): true once when a track has finished; read() then says which
    available() { const s = this.st(); if (s.done && s.done !== this.lastDone) { this.lastDone = s.done; this.evt = 5; this.val = s.done; s.done = 0; this.lastDone = 0; return true; } return false; }
    readType() { return this.evt ?? 0; }
    read() { return this.val ?? 0; }
  };
  Object.assign(api, { DFPlayerPlayFinished: 5, DFPlayerError: 6, DFPlayerCardInserted: 7, DFPlayerCardRemoved: 8, DFPlayerCardOnline: 9, TimeOut: 0, WrongStack: 1,
    DFPLAYER_EQ_NORMAL: 0, DFPLAYER_EQ_POP: 1, DFPLAYER_EQ_ROCK: 2, DFPLAYER_EQ_JAZZ: 3, DFPLAYER_EQ_CLASSIC: 4, DFPLAYER_EQ_BASS: 5, DFPLAYER_DEVICE_SD: 2 });
});

/* =====================================================================
 * LED bar graph (10 segments)
 * ---------------------------------------------------------------------
 * Ten separate LEDs in one package: anodes A1-A10 on top, cathodes
 * C1-C10 underneath. Each segment needs its own resistor, like any LED.
 * ===================================================================== */
const BAR_TOP = Array.from({ length: 10 }, (_, i) => 'A' + (i + 1));
const BAR_BOT = Array.from({ length: 10 }, (_, i) => 'C' + (i + 1));
defPart({
  type: 'led_bar', name: 'LED bar graph (10)', cat: 'Basics', ref: 'D', nonlinear: true,
  desc: 'Ten LEDs in one block, for level meters. Anodes A1–A10 on top, cathodes C1–C10 below. Each segment needs a resistor (220 Ω).',
  props: { color: { label: 'Colour', type: 'select', def: 'red', options: ['red', 'green', 'yellow', 'blue', 'mixed'] } },
  pins: () => [...BAR_TOP.map((n, i) => ({ n, x: i * 10, y: -50 })), ...BAR_BOT.map((n, i) => ({ n, x: i * 10, y: 0 }))],
  box: () => [-8, -54, 106, 58],
  svg: () => {
    let s = R(-6, -44, 102, 38, '#1a1a1c', { rx: 1.5 });
    for (let i = 0; i < 10; i++) s += `<rect class="sg${i}" x="${i * 10 - 3}" y="-40" width="6" height="30" rx=".6" fill="#2b1414"/>`;
    for (let i = 0; i < 10; i++) s += LEG(i * 10, -46, i * 10, -50) + PIN(i * 10, -50) + LEG(i * 10, -4, i * 10, 0) + PIN(i * 10, 0);
    return s + T(-4, -47, 'A1', { size: 2.2, fill: '#aaa' }) + T(-4, 4, 'C1', { size: 2.2, fill: '#aaa' });
  },
  paint(p, g, vis) {
    const col = prop(p, 'color');
    const pick = i => col !== 'mixed' ? col : i < 6 ? 'green' : i < 8 ? 'yellow' : 'red';
    const rgb = { red: [255, 40, 40], green: [60, 255, 90], yellow: [255, 210, 40], blue: [60, 140, 255] };
    for (let i = 0; i < 10; i++) {
      const b = (vis.b || [])[i] || 0, c = rgb[pick(i)];
      const el = g.querySelector('.sg' + i);
      el.setAttribute('fill', b > 0.02 ? `rgb(${c.map(v => Math.round(30 + (v - 30) * Math.min(1, b))).join(',')})` : '#2b1414');
      el.style.filter = b > 0.1 ? `drop-shadow(0 0 2px rgb(${c.join(',')}))` : '';
    }
  },
  stamp(P, S, x) {
    const col = prop(P, 'color');
    for (let i = 0; i < 10; i++) {
      const c = col !== 'mixed' ? col : i < 6 ? 'green' : i < 8 ? 'yellow' : 'red';
      stampDiode(P, S, x, P.n(BAR_TOP[i]), P.n(BAR_BOT[i]), LED_MODELS[c] || LED_MODELS.red, 'vd' + i);
    }
  },
  step(P, sim) {
    const col = prop(P, 'color');
    P.vis.b = BAR_TOP.map((a, i) => {
      const c = col !== 'mixed' ? col : i < 6 ? 'green' : i < 8 ? 'yellow' : 'red';
      const I = diodeCurrent(P, sim, a, BAR_BOT[i], LED_MODELS[c] || LED_MODELS.red);
      return Math.min(1, Math.pow(Math.max(0, I) / 0.012, 0.6));
    });
  }
});

/* =====================================================================
 * BMP180 — the older Bosch pressure sensor (address 0x77, fixed)
 * Library: Adafruit_BMP085 (the BMP180 is register-compatible with it).
 * ===================================================================== */
defPart({
  type: 'bmp180', name: 'Pressure sensor (BMP180)', cat: 'Sensors', ref: 'U',
  desc: 'I²C barometric pressure & temperature, address 0x77. Library: Adafruit_BMP085 (works for the BMP180).',
  props: { addr: { label: 'I²C address', type: 'select', def: '0x77', options: ['0x77'] } },
  controls: () => [{ key: 't', label: 'Temperature (°C)', min: -40, max: 85, step: 0.1, def: 21 }, { key: 'p', label: 'Pressure (hPa)', min: 300, max: 1100, step: 0.5, def: 1013.25 }],
  pins: () => modulePins(['VIN', 'GND', 'SCL', 'SDA']),
  box: () => [-6, -30, 42, 30],
  svg: () => moduleSvg(['VIN', 'GND', 'SCL', 'SDA'], 42, 30, '#2a5fa8', 'BMP180') + R(12, -20, 6, 6, '#c9ccd1'),
  stamp(P, S) { S.r(P.n('VIN'), P.n('GND'), 1e4); },
  input(P, k, v) { P.st[k] = +v; }
});
LIB_EXT.push((api, M, sim, spec) => {
  // The BMP180 module labels its supply VIN; i2cDevices looks for VCC, so search the bus directly.
  const find = () => {
    const m = M.B.mcu ? M.B.mcu.i2c : M.B.def.mcu.i2c;
    const sda = M.B.gpioNet.get(m.sda), scl = M.B.gpioNet.get(m.scl);
    const r = sim.partsOnNet(sda, 'SDA').find(x => x.P.type === 'bmp180' && sim.netOfPin(x.P, 'SCL') === scl && powered(sim, x.P, 'VIN', 'GND', 2.5));
    return r ? r.P : null;
  };
  api.Adafruit_BMP085 = class {
    begin() { return !!find(); }
    readTemperature() { const P = find(); return P ? P.st.t ?? 21 : NaN; }
    readPressure() { const P = find(); return P ? Math.round((P.st.p ?? 1013.25) * 100) : 0; }        // Pa, a whole number
    readAltitude(sea = 101325) { const p = this.readPressure(); return 44330 * (1 - Math.pow(p / sea, 0.1903)); }
    readSealevelPressure(alt = 0) { return Math.round(this.readPressure() / Math.pow(1 - alt / 44330, 5.255)); }
  };
});

/* =====================================================================
 * Nokia 5110 LCD (PCD8544): 84×48 pixels, SPI, grey-green with a
 * blue backlight. Library: Adafruit_PCD8544 (BLACK = 1, WHITE = 0).
 * ===================================================================== */
defPart({
  type: 'nokia5110', name: 'Nokia 5110 LCD (84×48)', cat: 'Outputs', ref: 'DS',
  desc: 'The old phone screen: 84×48 dots, SPI, 3.3 V logic. Pins RST, CE, DC, DIN, CLK, VCC, BL (backlight, HIGH = on), GND. Library: Adafruit_PCD8544.',
  pins: () => modulePins(['RST', 'CE', 'DC', 'DIN', 'CLK', 'VCC', 'BL', 'GND']),
  box: () => [-8, -92, 86, 92],
  svg: () => {
    let s = D2.pcb(-6, -90, 82, 86, '#b3262d');
    s += R(-2, -84, 74, 6, '#d9d9d9') + R(-2, -16, 74, 6, '#d9d9d9');           // metal frame top and bottom
    s += `<rect class="glass" x="0" y="-76" width="70" height="58" rx="1" fill="#9cad8c"/>`;
    s += `<image class="scr" x="2" y="-74" width="66" height="38" preserveAspectRatio="none" style="image-rendering:pixelated"/>`;
    return s + D2.pins(['RST', 'CE', 'DC', 'DIN', 'CLK', 'VCC', 'BL', 'GND']);
  },
  paint(p, g, vis) {
    g.querySelector('.glass').setAttribute('fill', vis.bl ? '#a9d4ff' : '#9cad8c');
    const img = g.querySelector('.scr');
    if (!vis.on || !vis.bmp) { img.removeAttribute('href'); img.dataset.v = ''; return; }
    if (img.dataset.v !== String(vis.ver)) { img.dataset.v = String(vis.ver); img.setAttribute('href', nokiaToDataURL(vis.bmp)); }
  },
  stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 3000); S.r(P.n('BL'), P.n('GND'), 220); for (const n of ['RST', 'CE', 'DC', 'DIN', 'CLK']) S.r(P.n(n), P.n('GND'), 1e5); },
  step(P, sim) {
    const on = powered(sim, P, 'VCC', 'GND', 2.6);
    P.vis.on = on; P.vis.bl = on && sim.v(P, 'BL') - sim.v(P, 'GND') > 1.5;
    if (P.st.lcd) { P.vis.ver = P.st.lcd.ver; P.vis.bmp = P.st.lcd.bits; }
  }
});
const _nokiaCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
function nokiaToDataURL(bits) {
  const c = _nokiaCanvas; c.width = 84; c.height = 48;
  const ctx = c.getContext('2d'), im = ctx.createImageData(84, 48);
  for (let i = 0; i < 84 * 48; i++) {
    const on = bits.charCodeAt(i) === 49;
    im.data[i * 4] = 20; im.data[i * 4 + 1] = 28; im.data[i * 4 + 2] = 24; im.data[i * 4 + 3] = on ? 235 : 0;
  }
  ctx.putImageData(im, 0, 0);
  return c.toDataURL();
}
LIB_EXT.push((api, M, sim, spec) => {
  const Base = api.Adafruit_SSD1306;
  api.Adafruit_PCD8544 = class extends Base {
    // (CLK, DIN, DC, CE, RST) for software SPI, or (DC, CE, RST) for hardware SPI
    constructor(...a) { super(84, 48); this.ce = a.length >= 5 ? a[3] : a[1]; }
    dev() { return partOnGpio(M, sim, this.ce, 'nokia5110', 'CE'); }
    begin() { return !!this.dev(); }
    setContrast() {} setBias() {} setReinitInterval() {}
    // The PCD8544 library defines BLACK = 1 (a dark dot) and WHITE = 0, the
    // opposite of the OLED names ESPSIM shares, so the colour is flipped here.
    drawPixel(x, y, c) { super.drawPixel(x, y, c === 2 ? 2 : c ? 0 : 1); }
    display() {
      const P = this.dev(); if (!P) return;
      let s = '';
      for (let y = 0; y < 48; y++) for (let x = 0; x < 84; x++) s += this.buf[y * 128 + x] ? '1' : '0';
      P.st.lcd = P.st.lcd || { ver: 0 }; P.st.lcd.bits = s; P.st.lcd.ver++; sim.dirty = true;
    }
  };
});
