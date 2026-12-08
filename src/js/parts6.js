/* =====================================================================
 * ESPSIM — parts and libraries added in 2.8
 * ---------------------------------------------------------------------
 *   tb6612            TB6612FNG dual motor driver (the small, efficient
 *                     MOSFET alternative to the L298N)
 *   FastLED           the other common LED-strip library: CRGB/CHSV
 *                     colours, fill_rainbow, fadeToBlackBy, beatsin8 …
 * The bigger NeoPixel rings, the 30-LED strip and the 8×8 matrix are
 * declared next to the original ones in core.js (defNeo).
 * Written for ESPSIM.
 * ===================================================================== */

/* =====================================================================
 * TB6612FNG
 * ---------------------------------------------------------------------
 * Same idea as the L298N: per motor, two direction inputs and a PWM
 * input. Differences that matter in practice and are modelled here:
 *   - MOSFET bridge, so only ~0.1-0.3 V is lost (L298N: ~1.5-2 V)
 *   - VM can be as low as 2.5 V (one Li-ion cell works), max 13.5 V
 *   - STBY must be pulled HIGH or both outputs stay off
 *   - no on-board 5 V regulator: VCC is the logic supply (2.7-5.5 V)
 * Truth table per channel: IN1 IN2 = 1 0 forward, 0 1 reverse,
 * 1 1 short brake, 0 0 coast; PWM low also brakes.
 * ===================================================================== */
const TB_PINS = ['VM', 'VCC', 'GND', 'AO1', 'AO2', 'BO2', 'BO1', 'PWMA', 'AIN2', 'AIN1', 'STBY', 'BIN1', 'BIN2', 'PWMB'];
defPart({
  type: 'tb6612', name: 'Motor driver (TB6612FNG)', cat: 'Outputs', ref: 'U', nonlinear: true,
  desc: 'Small dual motor driver for 2.5–13.5 V motors, up to 1.2 A each. AIN1/AIN2 set motor A direction, PWMA its speed (same for B). STBY must be HIGH. Loses far less voltage than an L298N.',
  pins: () => modulePins(TB_PINS),
  box: () => [-8, -50, 146, 50],
  svg: () => {
    let s = D2.pcb(-6, -48, 142, 44, '#1d3f8f');
    s += A.qfp(52, -36, 28, 14, 'TB6612');
    // the two decoupling caps and the output screw terminals of the breakout
    s += `<rect x="8" y="-40" width="10" height="6" rx="1" fill="#c9a66b"/><rect x="104" y="-40" width="10" height="6" rx="1" fill="#c9a66b"/>`;
    s += `<circle class="la" cx="30" cy="-30" r="1.8" fill="#38e070" opacity=".15"/><circle class="lb" cx="100" cy="-30" r="1.8" fill="#38e070" opacity=".15"/>`;
    s += T(30, -22, 'A', { size: 2.6 }) + T(100, -22, 'B', { size: 2.6 });
    return s + D2.pins(TB_PINS);
  },
  paint(p, g, vis) {
    g.querySelector('.la').setAttribute('opacity', vis.a ? Math.min(1, 0.3 + Math.abs(vis.a)) : 0.15);
    g.querySelector('.lb').setAttribute('opacity', vis.b ? Math.min(1, 0.3 + Math.abs(vis.b)) : 0.15);
  },
  stamp(P, S) {
    const g = P.n('GND'), vm = P.n('VM');
    for (const n of ['PWMA', 'AIN1', 'AIN2', 'STBY', 'BIN1', 'BIN2', 'PWMB']) S.r(P.n(n), g, 200000);
    S.r(vm, g, 20000); S.r(P.n('VCC'), g, 20000);
    // Each output follows VM (×0.97 for the MOSFET drop) when its input is high and the channel is enabled.
    const half = (out, inPin, pwm) => S.vcvs(P.n(out), g, vm, g, (P.st.run && P.st[inPin] ? 1 : 0) * (P.st[pwm] ?? 0) * 0.97, 0, 0.5);
    half('AO1', 'AIN1', 'PWMA'); half('AO2', 'AIN2', 'PWMA'); half('BO1', 'BIN1', 'PWMB'); half('BO2', 'BIN2', 'PWMB');
  },
  step(P, sim) {
    const vin = n => sim.v(P, n) - sim.v(P, 'GND');
    const logic = vin('VCC') > 2.6;
    for (const n of ['AIN1', 'AIN2', 'BIN1', 'BIN2', 'STBY']) P.st[n] = logic && vin(n) > 0.7 * vin('VCC');
    for (const n of ['PWMA', 'PWMB']) {
      // a PWM pin averages to duty × logic-high, so voltage / VCC ≈ duty
      P.st[n] = logic ? Math.max(0, Math.min(1, vin(n) / Math.max(2.7, vin('VCC')) * 1.02)) : 0;
    }
    P.st.run = logic && P.st.STBY && vin('VM') > 2.5;
    P.vis.a = P.st.run ? (P.st.AIN1 - P.st.AIN2) * P.st.PWMA : 0;
    P.vis.b = P.st.run ? (P.st.BIN1 - P.st.BIN2) * P.st.PWMB : 0;
  }
});

/* =====================================================================
 * FastLED (subset)
 * ---------------------------------------------------------------------
 * Colours are kept as 0xRRGGBB numbers, so  leds[i] = CRGB::Red;  and
 * leds[i] = CHSV(h, 255, 255);  both work. Member access such as
 * leds[i].r is not supported (ESPSIM translates sketches to JavaScript
 * and a number has no .r); use CRGB(r, g, b) to build a colour instead.
 * The translator turns  FastLED.addLeds<WS2812B, PIN, GRB>(leds, N)
 * into  FastLED.addLeds(leds, N, PIN)  (see the pre-pass in core.js).
 * ===================================================================== */
const FL_NAMED = { Black: 0, White: 0xffffff, Red: 0xff0000, Green: 0x008000, Lime: 0x00ff00, Blue: 0x0000ff, Yellow: 0xffff00, Orange: 0xffa500,
  Purple: 0x800080, Cyan: 0x00ffff, Magenta: 0xff00ff, Pink: 0xffc0cb, Aqua: 0x00ffff, Gold: 0xffd700, DarkOrange: 0xff8c00, Indigo: 0x4b0082,
  Violet: 0xee82ee, Teal: 0x008080, Navy: 0x000080, Maroon: 0x800000, Gray: 0x808080, Brown: 0xa52a2a, Coral: 0xff7f50, Crimson: 0xdc143c,
  DeepSkyBlue: 0x00bfff, HotPink: 0xff69b4, LightBlue: 0xadd8e6, OrangeRed: 0xff4500, SkyBlue: 0x87ceeb, Turquoise: 0x40e0d0, Amethyst: 0x9966cc,
  FairyLight: 0xffe42d, WarmWhite: 0xffe4b5 };
const flRgb = (r, g, b) => ((r & 255) << 16) | ((g & 255) << 8) | (b & 255);
/* FastLED's "rainbow" hue wheel: 0..255 around the circle. */
function flHsv(h, s = 255, v = 255) {
  h = ((h % 256) + 256) % 256 / 256 * 6;
  const i = Math.floor(h), f = h - i, S = s / 255, V = v / 255;
  const p = V * (1 - S), q = V * (1 - S * f), t = V * (1 - S * (1 - f));
  const [r, g, b] = [[V, t, p], [q, V, p], [p, V, t], [p, q, V], [t, p, V], [V, p, q]][i % 6];
  return flRgb(Math.round(r * 255), Math.round(g * 255), Math.round(b * 255));
}
const flScale = (c, k) => flRgb(((c >> 16) & 255) * k / 256, ((c >> 8) & 255) * k / 256, (c & 255) * k / 256);
const flBlend = (a, b, amt) => flRgb(
  ((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * amt / 255), ((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * amt / 255),
  (a & 255) + (((b & 255) - (a & 255)) * amt / 255));

LIB_EXT.push((api, M, sim, spec) => {
  const CRGB = (r, g, b) => (g === undefined ? r >>> 0 & 0xffffff : flRgb(r, g, b));
  Object.assign(CRGB, FL_NAMED);
  const CHSV = (h, s, v) => flHsv(h, s, v);
  const strips = [];
  let bright = 255;
  const FastLED = {
    addLeds(arr, n, pin) {
      // fill the sketch's array with black so leds[i] reads a number
      for (let i = 0; i < n; i++) if (typeof arr[i] !== 'number') arr[i] = 0;
      const g = M.gpio(pin), p = M.pin(g); p.mode = 'out'; p.level = 0;
      strips.push({ arr, n, g }); sim.dirty = true;
      return { setCorrection() { return this; }, setDither() { return this; } };
    },
    show(b) {
      const k = b === undefined ? bright : b;
      for (const s of strips) M.pin(s.g).neo = Array.from({ length: s.n }, (_, i) => flScale(s.arr[i] | 0, k + 1 > 256 ? 256 : k + 1));
      sim.dirty = true;
    },
    setBrightness(b) { bright = Math.max(0, Math.min(255, b | 0)); }, getBrightness() { return bright; },
    clear(push) { for (const s of strips) for (let i = 0; i < s.n; i++) s.arr[i] = 0; if (push) FastLED.show(); },
    setMaxPowerInVoltsAndMilliamps() {}, setCorrection() {}, setDither() {},
    // FastLED.delay(ms) = show() + delay(ms). ESPSIM only does the show();
    // use a plain delay() after it, as the projects here do.
    delay() { FastLED.show(); }
  };
  Object.assign(api, {
    CRGB, CHSV, FastLED, LEDColorCorrection: { TypicalLEDStrip: 0, TypicalSMD5050: 0 }, TypicalLEDStrip: 0,
    WS2812B: 'WS2812B', WS2812: 'WS2812', NEOPIXEL: 'NEOPIXEL', GRB: 'GRB', RGB: 'RGB',
    fill_solid(a, n, c) { for (let i = 0; i < n; i++) a[i] = c; },
    fill_rainbow(a, n, h0, dh = 5) { for (let i = 0; i < n; i++) a[i] = flHsv((h0 + i * dh) & 255); },
    fill_gradient_RGB(a, i0, c0, i1, c1) { for (let i = i0; i <= i1; i++) a[i] = flBlend(c0, c1, i1 === i0 ? 0 : (i - i0) * 255 / (i1 - i0)); },
    fadeToBlackBy(a, n, amt) { for (let i = 0; i < n; i++) a[i] = flScale(a[i] | 0, 256 - amt); },
    nscale8(a, n, k) { for (let i = 0; i < n; i++) a[i] = flScale(a[i] | 0, k); },
    blend: (a, b, amt) => flBlend(a, b, amt),
    scale8: (v, k) => (v * k) >> 8, qadd8: (a, b) => Math.min(255, a + b), qsub8: (a, b) => Math.max(0, a - b),
    random8: (a, b) => (b === undefined ? (a === undefined ? Math.random() * 256 | 0 : Math.random() * a | 0) : a + (Math.random() * (b - a) | 0)),
    random16: (a) => (a === undefined ? Math.random() * 65536 | 0 : Math.random() * a | 0),
    sin8: x => Math.round(128 + 127.5 * Math.sin((x & 255) / 256 * 2 * Math.PI)) & 255,
    cos8: x => Math.round(128 + 127.5 * Math.cos((x & 255) / 256 * 2 * Math.PI)) & 255,
    // beatsin8(bpm, low, high): a sine wave at bpm beats per minute, scaled to low..high
    beatsin8: (bpm, lo = 0, hi = 255, tb = 0, ph = 0) => Math.round(lo + (hi - lo) * (0.5 + 0.5 * Math.sin((((M.codeT * 1000) - tb) / 60000 * bpm + ph / 256) * 2 * Math.PI))),
    beatsin16: (bpm, lo = 0, hi = 65535) => Math.round(lo + (hi - lo) * (0.5 + 0.5 * Math.sin((M.codeT * 1000) / 60000 * bpm * 2 * Math.PI))),
    beat8: (bpm) => Math.floor((M.codeT * 1000) / 60000 * bpm * 256) & 255,
    // XY for 8×8 matrices wired row by row
    XY: (x, y) => y * 8 + x
  });
});
