/* =====================================================================
 * ESPSIM — parts, boards and libraries added in 2.10
 * ---------------------------------------------------------------------
 *   oled_sh1107        1.12" 128×128 OLED (Adafruit_SH110X: SH1107)
 *                      plus Adafruit_SH1106G for the common 1.3" 128×64
 *                      OLEDs, which reuse ESPSIM's 128×64 OLED part
 *   tft_ili9341_touch  2.8" TFT with a resistive touch layer (XPT2046):
 *                      click or hold on the screen to touch it
 *   relay_dpdt         bare DPDT relay (two changeover contacts)
 *   stepper_biaxial    two concentric stepper motors (clock hands),
 *                      driven coil by coil like any bipolar stepper
 *   neopixel_meter     10 NeoPixels on an arc, for gauges
 *   pal_tv             small TV fed by composite video from an ESP32's
 *                      DAC pin (library ESP_8_BIT_GFX, 256×240, 8-bit colour)
 *   nucleo_c031c6, nucleo_l031k6   STM32 Nucleo boards
 *   custom_chip        a part whose pins and behaviour are written in
 *                      JavaScript in the inspector
 * Written for ESPSIM.
 * ===================================================================== */

/* =====================================================================
 * Displays built on the TFT machinery of parts3.js
 * ===================================================================== */
defTft('oled_sh1107', '1.12" OLED 128×128 (SH1107)', 128, 128, ['GND', 'VCC', 'SCL', 'SDA'],
  '128×128 monochrome I²C OLED (address 0x3C). Library: Adafruit_SH110X (Adafruit_SH1107 display(128, 128, &Wire)). Draw, then call display().', { sw: 62, pcb: '#14233f' });
defTft('tft_ili9341_touch', '2.8" touch TFT (ILI9341 + XPT2046)', 240, 320, ['VCC', 'GND', 'CS', 'RESET', 'DC', 'MOSI', 'SCK', 'LED', 'MISO', 'T_CLK', 'T_CS', 'T_DIN', 'T_DO', 'T_IRQ'],
  '240×320 colour TFT with a resistive touch layer. Display: Adafruit_ILI9341. Touch: XPT2046_Touchscreen (ts(T_CS, T_IRQ)). Click or hold on the screen to touch it.', { sw: 120, pcb: '#b3261e' });
/* touch: the screen area of the drawing maps to panel pixels */
(() => {
  const D = PARTS.tft_ili9341_touch, sw = 120, sh = sw * 320 / 240;
  D.interact = 'keys';
  D.hitKey = (lx, ly) => {
    const x = lx / sw, y = (ly + sh + 16) / sh;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return `touch:${Math.round(x * 239)},${Math.round(y * 319)}`;
  };
  D.input = (P, k, v) => {
    const m = /^touch:(\d+),(\d+)$/.exec(k);
    if (m) P.st.touch = { x: +m[1], y: +m[2], on: !!v };
  };
  // a faint ring where the screen is pressed
  const svg0 = D.svg, paint0 = D.paint;
  D.svg = p => svg0(p) + `<circle class="tch" r="5" fill="none" stroke="#fff" stroke-width="1" opacity="0"/>`;
  D.paint = (p, g, vis) => {
    paint0(p, g, vis);
    const c = g.querySelector('.tch');
    if (vis.t) { c.setAttribute('cx', (vis.t[0] / 239 * sw).toFixed(1)); c.setAttribute('cy', (-(sh + 16) + vis.t[1] / 319 * sh).toFixed(1)); c.setAttribute('opacity', 0.8); }
    else c.setAttribute('opacity', 0);
  };
  const step0 = D.step;
  D.step = (P, sim) => { step0(P, sim); P.vis.t = P.st.touch && P.st.touch.on ? [P.st.touch.x, P.st.touch.y] : null; };
})();
defTft('pal_tv', 'TV (composite video)', 256, 240, ['VIDEO', 'GND'],
  'A small TV with a composite (yellow RCA) input. An ESP32 makes the video signal on its DAC pin GPIO25 with the ESP_8_BIT_GFX library: 256×240 pixels, 256 colours.', { sw: 128, pcb: '#26282c' });
(() => {
  const D = PARTS.pal_tv, sw = 128, sh = 120;
  D.cat = 'Outputs';
  D.box = () => [-16, -(sh + 32), sw + 32, sh + 32];
  // the TV has no VCC pin: it shows a picture while its VIDEO input is wired to a running ESP32's GPIO25
  D.stamp = (P, S) => { S.r(P.n('VIDEO'), P.n('GND'), 75); };
  D.step = (P, sim) => {
    const src = sim.mcuPinOnNet(P, 'VIDEO');
    const on = !!(src && src.board.mcu && src.board.mcu.running);
    if (!on && P.st.tft) P.st.tft = null;
    P.vis.on = on && !!P.st.tft;
    const t = P.st.tft;
    if (t && t.ver !== t.packed && sim.t - (t.packT || -1) >= 0.04) { t.packed = t.ver; t.packT = sim.t; P.vis.px = packTft(t.buf); P.vis.ver = t.ver; }
  };
  const svg0 = D.svg;
  // a TV cabinet round the screen, with a stand
  D.svg = p => `<rect x="-14" y="${-(sh + 30)}" width="${sw + 28}" height="${sh + 26}" rx="6" fill="#2a2c31" stroke="#111"/>` +
    `<rect x="${sw / 2 - 18}" y="-6" width="36" height="4" rx="1" fill="#1b1c20"/>` + svg0(p) +
    `<circle cx="${sw + 8}" cy="-12" r="2" fill="#e0b400"/>` + T(sw + 8, -16, 'VIDEO', { size: 2.2, fill: '#bbb' });
})();

LIB_EXT.push((api, M, sim, spec) => {
  const Base = api.Adafruit_SSD1306;
  /* ---- SH1106G: the 1.3" 128×64 OLED; same part as the SSD1306 one ---- */
  api.Adafruit_SH1106G = class extends Base {
    constructor(w = 128, h = 64) { super(w, h); }
    begin(addr = 0x3c) { return super.begin(2, addr); }
  };
  /* ---- SH1107 (128×128): drawn into the part's pixel buffer ---- */
  api.Adafruit_SH1107 = class extends Base {
    constructor(w = 128, h = 128) { super(w, h); this.W = w; this.H = h; this.mono = new Uint8Array(128 * 128); }
    begin() { this.P = sim.parts.find(Q => Q.type === 'oled_sh1107' && powered(sim, Q, 'VCC', 'GND', 2.6)) || null; return !!this.P; }
    width() { return this.W; } height() { return this.H; }
    clearDisplay() { this.mono.fill(0); }
    drawPixel(x, y, c) {
      x |= 0; y |= 0;
      if (x < 0 || y < 0 || x >= this.W || y >= this.H) return;
      const i = y * 128 + x;
      this.mono[i] = c === 2 ? this.mono[i] ^ 1 : c ? 1 : 0;
    }
    // like the real library, nothing shows until display()
    display() {
      const P = this.P; if (!P) return;
      const t = P.st.tft || (P.st.tft = { buf: new Uint16Array(128 * 128), ver: 1 });
      for (let i = 0; i < 128 * 128; i++) t.buf[i] = this.mono[i] ? 0xdf1f : 0;   // the pale blue-white of these panels
      t.ver++; sim.dirty = true;
    }
  };
  Object.assign(api, { SH110X_WHITE: 1, SH110X_BLACK: 0, SH110X_INVERSE: 2 });

  /* ---- XPT2046_Touchscreen ---- */
  class TS_Point { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } }
  api.TS_Point = TS_Point;
  api.XPT2046_Touchscreen = class {
    constructor(cs, irq = 255) { this.cs = cs; this.irq = irq; this.rot = 1; }
    dev() { return partOnGpio(M, sim, this.cs, 'tft_ili9341_touch', 'T_CS') || sim.parts.find(Q => Q.type === 'tft_ili9341_touch') || null; }
    begin() { return !!this.dev(); }
    setRotation(r) { this.rot = r & 3; }
    touched() { const P = this.dev(); return !!(P && P.st.touch && P.st.touch.on); }
    tirqTouched() { return this.touched(); } bufferEmpty() { return !this.touched(); }
    // Raw readings: about 200 at one edge to 3900 at the other, like a real panel.
    // Rotation turns them the way the library does, so map() them to pixels.
    getPoint() {
      const P = this.dev(), t = P && P.st.touch;
      if (!t || !t.on) return new TS_Point(0, 0, 0);
      const rx = Math.round(200 + t.x / 239 * 3700), ry = Math.round(200 + t.y / 319 * 3700);
      const [x, y] = [[4095 - rx, ry], [ry, rx], [rx, 4095 - ry], [4095 - ry, 4095 - rx]][this.rot];
      return new TS_Point(x, y, 1200 + (Math.random() * 200 | 0));
    }
    readData(px, py, pz) { const p = this.getPoint(); return [p.x, p.y, p.z]; }
  };

  /* ---- ESP_8_BIT_GFX: composite video on GPIO25 ---- */
  // colours are RGB332 bytes: rrrgggbb
  const c332 = c => { c &= 255; const r = (c >> 5) & 7, g = (c >> 2) & 7, b = c & 3; return ((r * 31 / 7) << 11) | ((g * 63 / 7) << 5) | (b * 31 / 3); };
  const Tft = Object.getPrototypeOf(api.Adafruit_ILI9341);
  api.ESP_8_BIT_GFX = class extends Tft {
    constructor(ntsc = true, bits = 8) { super(['pal_tv'], -1); this.ntsc = ntsc; }
    begin() {
      const P = partOnGpio(M, sim, 25, 'pal_tv', 'VIDEO');
      if (!P) { M.out('warn', 'ESP_8_BIT_GFX: wire the TV\'s VIDEO input to GPIO25 (the DAC pin the library uses).'); return false; }
      this.types = ['pal_tv']; return this.attach();
    }
    attach() {
      const P = partOnGpio(M, sim, 25, 'pal_tv', 'VIDEO'); if (!P) return false;
      this.P = P; this.pw = 256; this.ph = 240; this.setRotation(this.rot);
      P.st.tft = P.st.tft || { buf: new Uint16Array(256 * 240), ver: 1 }; this.buf16 = P.st.tft.buf; return true;
    }
    drawPixel(x, y, c) { super.drawPixel(x, y, c332(c)); }
    waitForFrame() { sim.dirty = true; }
    // the 8-bit library's own colour helper
    color332(r, g, b) { return (r & 0xe0) | ((g & 0xe0) >> 3) | (b >> 6); }
  };
  api.ESP_8_BIT_composite = api.ESP_8_BIT_GFX;
});
for (const c of ['Adafruit_SH1106G', 'Adafruit_SH1107', 'XPT2046_Touchscreen', 'TS_Point', 'ESP_8_BIT_GFX']) CPP_CLASSES.add(c);

/* =====================================================================
 * DPDT relay (bare, 5 V coil)
 * ===================================================================== */
defPart({
  type: 'relay_dpdt', name: 'DPDT relay (5 V coil)', cat: 'Outputs', ref: 'K',
  desc: 'A bare relay with two changeover contacts that switch together. Energise the coil (COIL1/COIL2, about 70 Ω, 5 V): COM1 moves from NC1 to NO1 and COM2 from NC2 to NO2. A board pin cannot drive the coil directly: use a transistor and a flyback diode.',
  pins: () => [{ n: 'COIL1', x: 0, y: 0 }, { n: 'COIL2', x: 10, y: 0 }, { n: 'NC1', x: 30, y: 0 }, { n: 'COM1', x: 40, y: 0 }, { n: 'NO1', x: 50, y: 0 },
    { n: 'NC2', x: 30, y: -50 }, { n: 'COM2', x: 40, y: -50 }, { n: 'NO2', x: 50, y: -50 }],
  box: () => [-6, -54, 62, 58],
  svg: () => {
    let s = `<rect x="-4" y="-44" width="58" height="38" rx="2" fill="#20232a" stroke="#0c0d10"/><rect x="-2" y="-42" width="54" height="34" rx="1.5" fill="url(#esV)" opacity=".35"/>`;
    s += T(25, -30, 'DPDT 5VDC', { size: 3.6, fill: '#c9ccd2', weight: 600 }) + T(25, -24, 'ESPSIM', { size: 2.6, fill: '#888' });
    // contact positions as a small diagram on the case
    s += `<g class="arm" stroke="#e0b400" stroke-width=".8"><line x1="18" y1="-16" x2="24" y2="-12"/><line x1="38" y1="-16" x2="44" y2="-12"/></g>`;
    for (const p of [[0, 0], [10, 0], [30, 0], [40, 0], [50, 0]]) s += LEG(p[0], -6, p[0], 0) + PIN(p[0], 0);
    for (const x of [30, 40, 50]) s += LEG(x, -44, x, -50) + PIN(x, -50);
    s += T(5, -9, 'COIL', { size: 2.2, fill: '#aaa' }) + ['NC1', 'COM1', 'NO1'].map((n, i) => T(30 + i * 10, -9, n, { size: 2, fill: '#aaa' })).join('') + ['NC2', 'COM2', 'NO2'].map((n, i) => T(30 + i * 10, -40, n, { size: 2, fill: '#aaa' })).join('');
    return s;
  },
  paint(p, g, vis) { g.querySelector('.arm').setAttribute('transform', vis.on ? 'translate(0 -4)' : ''); },
  stamp(P, S) {
    S.r(P.n('COIL1'), P.n('COIL2'), 70);
    S.r(P.n('COM1'), P.n(P.st.on ? 'NO1' : 'NC1'), 0.05);
    S.r(P.n('COM2'), P.n(P.st.on ? 'NO2' : 'NC2'), 0.05);
  },
  step(P, sim) {
    // pulls in above ~3.75 V and drops out below ~0.5 V (hysteresis, like a real coil)
    const v = Math.abs(sim.v(P, 'COIL1') - sim.v(P, 'COIL2'));
    const on = P.st.on ? v > 0.5 : v > 3.75;
    if (on !== !!P.st.on) { P.st.on = on; P.vis.click = (P.vis.click || 0) + 1; }
    P.vis.on = !!P.st.on;
  }
});

/* =====================================================================
 * Biaxial stepper: two motors on one axis, each with its own hand.
 * Each motor is a bipolar stepper (coils A and B). Full steps are found
 * from which way current flows in each coil:
 *   (A,B) = (+,+) → (−,+) → (−,−) → (+,−) → … one direction, reversed the other.
 * 200 steps per turn (1.8°). Half-stepping shows as the hand moving half a step.
 * ===================================================================== */
const BIAX_PINS = ['A1-', 'A1+', 'B1+', 'B1-', 'A2-', 'A2+', 'B2+', 'B2-'];
defPart({
  type: 'stepper_biaxial', name: 'Biaxial stepper (clock hands)', cat: 'Outputs', ref: 'M', nonlinear: true,
  desc: 'Two stepper motors on one shaft, each turning its own hand: the inner motor (A1/B1) the long hand, the outer (A2/B2) the short one. 200 steps per turn. Drive each with an H-bridge (for example two A4988s or an L298N per motor).',
  pins: () => modulePins(BIAX_PINS),
  box: () => [-12, -104, 94, 104],
  svg: () => {
    let s = `<rect x="-10" y="-102" width="90" height="96" rx="4" fill="#3a3d44" stroke="#14161a"/>`;
    s += `<circle cx="35" cy="-56" r="40" fill="#f2efe6" stroke="#2b2d31" stroke-width="2"/>`;
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; s += `<line x1="${35 + 34 * Math.sin(a)}" y1="${-56 - 34 * Math.cos(a)}" x2="${35 + 38 * Math.sin(a)}" y2="${-56 - 38 * Math.cos(a)}" stroke="#333" stroke-width="${i % 3 ? 0.8 : 1.8}"/>`; }
    s += `<line class="h2" x1="35" y1="-56" x2="35" y2="-78" stroke="#1d1f24" stroke-width="3" stroke-linecap="round"/>`;
    s += `<line class="h1" x1="35" y1="-56" x2="35" y2="-88" stroke="#c0392b" stroke-width="1.6" stroke-linecap="round"/><circle cx="35" cy="-56" r="2.6" fill="#1d1f24"/>`;
    return s + D2.pins(BIAX_PINS);
  },
  paint(p, g, vis) {
    g.querySelector('.h1').setAttribute('transform', `rotate(${(vis.a1 || 0).toFixed(1)} 35 -56)`);
    g.querySelector('.h2').setAttribute('transform', `rotate(${(vis.a2 || 0).toFixed(1)} 35 -56)`);
  },
  stamp(P, S) { for (const m of ['1', '2']) { S.r(P.n('A' + m + '+'), P.n('A' + m + '-'), 4); S.r(P.n('B' + m + '+'), P.n('B' + m + '-'), 4); } },
  step(P, sim) {
    for (const m of ['1', '2']) {
      const a = sim.v(P, 'A' + m + '+') - sim.v(P, 'A' + m + '-'), b = sim.v(P, 'B' + m + '+') - sim.v(P, 'B' + m + '-');
      const sa = Math.abs(a) > 1 ? Math.sign(a) : 0, sb = Math.abs(b) > 1 ? Math.sign(b) : 0;
      if (!sa && !sb) continue;                                  // no current: the rotor stays put
      // electrical angle in half steps: 8 positions per 4 full steps
      const ang = Math.round(Math.atan2(sb, sa) / (Math.PI / 4));   // -3..4
      const prev = P.st['e' + m];
      if (prev != null) {
        let d = ang - prev; while (d > 4) d -= 8; while (d < -4) d += 8;
        P.st['pos' + m] = (P.st['pos' + m] || 0) + d;              // in half steps
      }
      P.st['e' + m] = ang;
    }
    P.vis.a1 = ((P.st.pos1 || 0) * 0.9) % 360;   // 0.9° per half step
    P.vis.a2 = ((P.st.pos2 || 0) * 0.9) % 360;
  }
});

/* NeoPixel meter: 10 pixels on a half-circle arc, numbered left to right.
 * Built with defNeo (so data, power draw and colours work like every other
 * NeoPixel part); only the drawing is replaced. */
defNeo('neopixel_meter', 'NeoPixel meter (10)', 10, false);
Object.assign(PARTS.neopixel_meter, {
  desc: '10 addressable RGB LEDs on an arc, for a speedometer-style gauge. Pixel 0 is on the left. Library: Adafruit_NeoPixel or FastLED.',
  box: () => [-30, -70, 92, 70],
  svg: () => {
    let s = `<path d="M-26 -10 A42 42 0 0 1 58 -10 L46 -10 A30 30 0 0 0 -14 -10 Z" fill="#111"/>`;
    for (let i = 0; i < 10; i++) { const a = Math.PI - i / 9 * Math.PI; s += neoPkg(i, 16 + 36 * Math.cos(a), -10 - 36 * Math.sin(a), 7.2); }
    ['GND', 'VCC', 'DIN', 'DOUT'].forEach((n, i) => (s += LEG(i * 10, -5, i * 10, 0) + PIN(i * 10, 0) + T(i * 10, -1.5, n, { size: 2.2, fill: '#bbb' })));
    return s;
  }
});

/* =====================================================================
 * STM32 Nucleo boards (Arduino-style headers; pin names as printed)
 * Pin ids: D0-D15 → 0-15, A0-A5 → 16-21 (A6/A7 on the Nucleo-32 → 22, 23)
 * ===================================================================== */
const NUC_GPIO = l => { let m = /^D(\d+)$/.exec(l); if (m) return +m[1]; m = /^A(\d)$/.exec(l); if (m) return 16 + +m[1]; };
const NUC_CONSTS = { LED_BUILTIN: 13, A0: 16, A1: 17, A2: 18, A3: 19, A4: 20, A5: 21, A6: 22, A7: 23, SDA: 14, SCL: 15, MOSI: 11, MISO: 12, SCK: 13, SS: 10 };
defBoard({
  type: 'nucleo_c031c6', name: 'STM32 Nucleo-C031C6', desc: 'STM32C031 (Cortex-M0+, 48 MHz) on a Nucleo-64 board with Arduino Uno headers. 3.3 V logic, 12-bit ADC, LED on D13, I²C on D14/D15 (SDA/SCL).',
  kicadPart: 'NUCLEO64-C031C6', fp: 'Module:ST_Morpho_Connector_144_STLink',
  top: ['D15', 'D14', 'AVDD', 'GND', 'D13', 'D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0'],
  bottom: ['IOREF', 'RESET', '3V3', '5V', 'GND', 'GND', 'VIN', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5'],
  xs: { top: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 110, 120, 130, 140, 150, 160, 170, 180], bottom: [30, 40, 50, 60, 70, 80, 90, 110, 120, 130, 140, 150, 160] },
  gap: 190, gpioOf: l => (l === 'D14' ? 14 : l === 'D15' ? 15 : NUC_GPIO(l)), box: [-60, -8, 260, 206],
  powerStamp: (P, S, x, g, ext) => powerUSB5(P, S, x, g, ext, { vin: 'VIN', v5: '5V', v33: '3V3' }),
  body: () => '',
  mcu: { family: 'stm32', variant: 'c031', vcc: 3.3, adcBits: 12, pwmBits: 8, logicRail: '3V3', rail3v3: '3V3', maxI: 0.015, fiveTolerant: true,
    i2c: { sda: 14, scl: 15 }, led: { gpio: 13, model: 'green' }, inputOnly: [], adc: [16, 17, 18, 19, 20, 21], dac: [], consts: NUC_CONSTS }
});
defBoard({
  type: 'nucleo_l031k6', name: 'STM32 Nucleo-L031K6', desc: 'Low-power STM32L031 (Cortex-M0+, 32 MHz) on a Nucleo-32 board, the size of an Arduino Nano. 3.3 V logic, 12-bit ADC, LED on D13, I²C on A4/A5.',
  kicadPart: 'NUCLEO32-L031K6', fp: 'Module:Arduino_Nano',
  top: ['D1', 'D0', 'RST', 'GND', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12'],
  bottom: ['VIN', 'GND', 'RST', '5V', 'A7', 'A6', 'A5', 'A4', 'A3', 'A2', 'A1', 'A0', 'AREF', '3V3', 'D13'],
  gap: 60, gpioOf: NUC_GPIO, box: [-30, -6, 176, 72],
  powerStamp: (P, S, x, g, ext) => powerUSB5(P, S, x, g, ext, { vin: 'VIN', v5: '5V', v33: '3V3' }),
  body: () => '',
  mcu: { family: 'stm32', variant: 'l031', vcc: 3.3, adcBits: 12, pwmBits: 8, logicRail: '3V3', rail3v3: '3V3', maxI: 0.015, fiveTolerant: true,
    i2c: { sda: 20, scl: 21 }, led: { gpio: 13, model: 'green' }, inputOnly: [], adc: [16, 17, 18, 19, 20, 21, 22, 23], dac: [], consts: Object.assign({}, NUC_CONSTS, { SDA: 20, SCL: 21 }) }
});
boardArt('nucleo_c031c6', () => {
  const outline = 'M-60 -8 H200 V198 H-60 Z';
  let s = `<g filter="url(#esShadow)"><path d="${outline}" fill="#f4f5f2"/></g>`;
  // ST-LINK programmer section at the top left, then the target MCU
  s += `<rect x="-56" y="20" width="60" height="70" rx="2" fill="#e8eae5" stroke="#c9ccc4" stroke-width=".6"/>` + A.usbMicro(-70, 40, 16, 18);
  s += A.qfp(-38, 40, 22, 22, 'STM32F', '103') + A.silk(-26, 84, 'ST-LINK V2-1', { size: 3, fill: '#4a4f57' });
  s += `<g transform="rotate(45 110 110)">${A.rect(96, 96, 28, 28, '#202226', { rx: 1.5, shade: 'esV' })}</g>` + T(110, 112, 'STM32C031', { size: 4, fill: '#9ca1a8', weight: 600 });
  s += A.tact(150, 140, 'RESET') + A.tact(30, 140, 'USER');
  s += A.boardLed(60, 40, '#3cff6b', 'bled', 'LD4') + A.boardLed(-20, 98, '#ff3b30', 'pwr', 'PWR');
  s += T(110, 64, 'NUCLEO', { size: 11, fill: '#0b2e5c', weight: 800 }) + A.silk(110, 74, 'C031C6 · ESPSIM', { size: 3.6, fill: '#35506f' });
  return s;
});
boardArt('nucleo_l031k6', () => {
  let s = A.pcb(-30, -6, 176, 72, '#f4f5f2', { holes: [] });
  s += A.usbMicro(-38, 22, 16, 16) + A.qfp(20, 18, 22, 22, 'STM32F', '103') + A.qfp(80, 20, 22, 22, 'STM32', 'L031');
  s += A.tact(126, 42, 'RST') + A.boardLed(126, 20, '#3cff6b', 'bled', 'LD3');
  s += A.silk(60, 58, 'NUCLEO-L031K6 · ESPSIM', { size: 3.4, fill: '#35506f' });
  return s;
});

/* =====================================================================
 * Custom chip
 * ---------------------------------------------------------------------
 * The inspector has two settings: the pin names (comma separated) and a
 * short JavaScript program. The program is run once to set up, and its
 * step(io) function is called every simulation step:
 *     io.read('IN')            → true/false (input above half the supply)
 *     io.volts('IN')           → voltage against the chip's GND pin
 *     io.write('OUT', true)    → drive a pin HIGH (VCC) or LOW (GND)
 *     io.release('OUT')        → stop driving it (high impedance)
 *     io.t                     → simulation time in seconds
 *     io.state                 → an object kept between steps
 *     io.label('text')         → text shown on the chip
 * The chip needs pins named VCC and GND for power. The code runs in the
 * simulator's background thread with the same rights as a sketch: it can
 * only see its own pins. An error stops the chip and shows on it.
 * ===================================================================== */
const CHIP_DEFAULT = `// A Schmitt-trigger inverter with a 2-step delay.
// step(io) runs every simulation step.
function step(io) {
  const s = io.state;
  if (io.read('IN') && !s.high) s.high = true;
  if (!io.read('IN') && io.volts('IN') < 1.0) s.high = false;
  io.write('OUT', !s.high);
  io.label(s.high ? 'IN high' : 'IN low');
}`;
const chipPins = P => String(prop(P, 'pins') || 'VCC,GND,IN,OUT').split(',').map(s => s.trim()).filter(Boolean).slice(0, 16);
defPart({
  type: 'custom_chip', name: 'Custom chip', cat: 'Logic', ref: 'U', nonlinear: true,
  desc: 'A chip you program yourself in JavaScript: name its pins, then write step(io) to read inputs and drive outputs. Include VCC and GND pins. See the comments in the default code.',
  props: { pins: { label: 'Pins (comma separated)', type: 'text', def: 'VCC,GND,IN,OUT' }, code: { label: 'Behaviour (JavaScript)', type: 'code', def: CHIP_DEFAULT } },
  pins: p => chipPins(p).map((n, i) => ({ n, x: (i >> 1) * 10, y: i % 2 ? -40 : 0 })),
  box: p => { const n = Math.ceil(chipPins(p).length / 2); return [-6, -44, n * 10 + 2, 48]; },
  svg: p => {
    const pins = chipPins(p), n = Math.ceil(pins.length / 2);
    let s = `<rect x="-4" y="-34" width="${n * 10 - 2}" height="28" rx="1.2" fill="url(#esChip)" stroke="#0b0b0b" stroke-width=".4"/><circle cx="-1" cy="-9" r="1" fill="#0b0b0b" stroke="#444" stroke-width=".2"/>`;
    s += `<text class="lab" x="${(n * 10 - 10) / 2}" y="-18" font-size="3" fill="#c9ccd2" text-anchor="middle">CHIP</text>`;
    pins.forEach((nm, i) => { const x = (i >> 1) * 10, y = i % 2 ? -40 : 0; s += LEG(x, i % 2 ? -34 : -6, x, y) + PIN(x, y) + T(x, i % 2 ? -29 : -9.5, nm, { size: 2, fill: '#ddd' }); });
    return s;
  },
  paint(p, g, vis) { const t = g.querySelector('.lab'); t.textContent = vis.err ? '⚠ ' + vis.err.slice(0, 40) : (vis.label || 'CHIP'); t.setAttribute('fill', vis.err ? '#ff8080' : '#c9ccd2'); },
  stamp(P, S) {
    const pins = chipPins(P), g = pins.includes('GND') ? P.n('GND') : null;
    if (!g) return;
    if (pins.includes('VCC')) S.r(P.n('VCC'), g, 20000);
    const out = P.st.out || {};
    for (const n of pins) {
      if (n === 'VCC' || n === 'GND') continue;
      if (n in out) S.v(P.n(n), g, out[n] ? (P.st.vcc || 0) : 0, 50);      // a push-pull output, 50 Ω
      else S.r(P.n(n), g, 1e6);                                           // an input
    }
  },
  step(P, sim) {
    const pins = chipPins(P);
    if (!P.st.fn && !P.st.err) {
      try {
        // The user's own code, compiled once. It sees only the io object it is given.
        P.st.fn = new Function('"use strict";\n' + String(prop(P, 'code')) + '\n;return typeof step === "function" ? step : null;')();
        if (!P.st.fn) P.st.err = 'no step(io) function';
      } catch (e) { P.st.err = e.message; }
      P.st.mem = {};
    }
    P.vis.err = P.st.err || null;
    if (!P.st.fn) return;
    const gnd = pins.includes('GND') ? sim.v(P, 'GND') : 0;
    P.st.vcc = pins.includes('VCC') ? sim.v(P, 'VCC') - gnd : 0;
    if (P.st.vcc < 1.5) { P.st.out = {}; return; }                        // unpowered
    const vcc = P.st.vcc, out = Object.assign({}, P.st.out || {});
    const has = n => { if (!pins.includes(n)) throw new Error('no pin ' + n); };
    const io = {
      read: n => { has(n); return sim.v(P, n) - gnd > vcc / 2; },
      volts: n => { has(n); return sim.v(P, n) - gnd; },
      write: (n, v) => { has(n); out[n] = !!v; },
      release: n => { delete out[n]; },
      label: t => { P.vis.label = String(t).slice(0, 24); },
      t: sim.t, state: P.st.mem
    };
    try { P.st.fn(io); } catch (e) { P.st.err = e.message; P.st.fn = null; }
    const changed = JSON.stringify(out) !== JSON.stringify(P.st.out || {});
    P.st.out = out;
    if (changed) sim.dirty = true;
  }
});

/* =====================================================================
 * L293D: quadruple half-H driver in a DIP-16, two DC motors or one
 * bipolar stepper. Pinout as on the real chip:
 *   1 EN12  2 1A  3 1Y  4 GND  5 GND  6 2Y  7 2A  8 VCC2 (motor supply)
 *   9 EN34 10 3A 11 3Y 12 GND 13 GND 14 4Y 15 4A 16 VCC1 (5 V logic)
 * Each output follows its input (Y = A) while its enable is high, from
 * the motor supply minus about 1.4 V lost in the transistors; with the
 * enable low the output floats. PWM on EN sets speed.
 * ===================================================================== */
const L293_PINS = ['EN12', '1A', '1Y', 'GND', 'GND_2', '2Y', '2A', 'VCC2', 'EN34', '3A', '3Y', 'GND_3', 'GND_4', '4Y', '4A', 'VCC1'];
defPart({
  type: 'l293d', name: 'L293D motor driver IC', cat: 'Outputs', ref: 'U', nonlinear: true,
  desc: 'Four half-H drivers in one chip: two DC motors in both directions, or one bipolar stepper. VCC1 = 5 V logic, VCC2 = motor supply (4.5–36 V). 1A/2A drive outputs 1Y/2Y while EN12 is high; PWM on EN12 sets speed. Same for 3/4.',
  kicad: { lib: 'Driver_Motor', part: 'L293D', fp: 'Package_DIP:DIP-16_W7.62mm', pins: Object.fromEntries(L293_PINS.map((n, i) => [n, String(i + 1)])) },
  pins: () => dipPins(L293_PINS).map(p => Object.assign(p, { gnd: /^GND/.test(p.n), label: p.n.replace(/_\d$/, '') })),
  box: () => [-5, 2, 80, 26],
  svg: () => dipSvg(L293_PINS, 'L293D', 'motor driver'),
  stamp(P, S) {
    const g = P.n('GND');
    for (const n of ['GND_2', 'GND_3', 'GND_4']) S.r(P.n(n), g, 0.01);      // the four GND pins are one heat-sink frame
    for (const n of ['EN12', 'EN34', '1A', '2A', '3A', '4A']) S.r(P.n(n), g, 100000);
    S.r(P.n('VCC1'), g, 250); S.r(P.n('VCC2'), g, 5000);
    for (const k of ['1', '2', '3', '4']) {
      const en = P.st[k < '3' ? 'EN12' : 'EN34'] ?? 0;
      if (P.st.ok && en > 0) S.vcvs(P.n(k + 'Y'), g, P.n('VCC2'), g, (P.st[k + 'A'] ? 1 : 0) * en * P.st.drop, 0, 1.5);
      else S.r(P.n(k + 'Y'), g, 1e6);                                       // disabled: high impedance
    }
  },
  step(P, sim) {
    const v = n => sim.v(P, n) - sim.v(P, 'GND');
    const v2 = v('VCC2');
    P.st.ok = v('VCC1') > 4.0 && v2 > 4.5;
    P.st.drop = v2 > 0 ? Math.max(0, (v2 - 1.4) / v2) : 0;                  // ~1.4 V lost in the output stage
    for (const k of ['1A', '2A', '3A', '4A']) P.st[k] = v(k) > 2.3;
    for (const n of ['EN12', 'EN34']) {
      const src = sim.mcuPinOnNet(P, n), vh = src ? (src.board.mcu.spec.vcc || 5) : 5;
      P.st[n] = Math.max(0, Math.min(1, (v(n) - 0.2) / (vh - 0.4)));        // PWM averages to a fraction
      if (P.st[n] < 0.05) P.st[n] = 0;
    }
    P.vis.out = P.st.ok ? { '1Y': P.st['1A'] && P.st.EN12 > 0, '2Y': P.st['2A'] && P.st.EN12 > 0, '3Y': P.st['3A'] && P.st.EN34 > 0, '4Y': P.st['4A'] && P.st.EN34 > 0 } : {};
  }
});
