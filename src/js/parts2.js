/* =====================================================================
 * ESPSIM — parts batch 2
 * ---------------------------------------------------------------------
 * New parts and the Arduino libraries that talk to them:
 *
 *   stepper_uln2003  28BYJ-48 stepper + ULN2003 board   Stepper, AccelStepper
 *   a4988_stepper    NEMA 17 stepper + A4988 driver      AccelStepper (DRIVER)
 *   l298n            dual H-bridge motor driver          (plain pins / PWM)
 *   max7219_matrix   8×8 LED matrix, 1 or 4 modules      LedControl
 *   tm1637           4-digit 7-segment display           TM1637Display
 *   mpu6050          accelerometer + gyro (I²C)          Adafruit_MPU6050, Wire
 *   ds3231           real-time clock (I²C)               RTClib, Wire
 *   ds18b20          1-Wire thermometer                  OneWire + DallasTemperature
 *   ir_receiver      IR receiver with a clickable remote IRremote (new and old API)
 *   rc522            RFID reader with two tags           MFRC522
 *   hx711_loadcell   load cell + HX711 amplifier         HX711
 *   lm35, tmp36      analog thermometers                 analogRead
 *   rotary_encoder   KY-040 encoder with push switch     plain pins
 *   sensor modules   soil, gas, sound, flame, water, rain, IR obstacle,
 *                    tilt, reed, vibration (AO and/or DO outputs)
 *
 * How the "smart" parts work: the circuit solver still carries power and
 * logic levels (a module with no power does nothing, a wrong pin reads
 * nothing). The library classes then find the part that is wired to the
 * pins the sketch names and exchange data with it directly, the same way
 * the existing LCD, OLED and DHT22 support works.
 *
 * Steppers are driven electrically: every level change the sketch writes
 * is time-stamped (MCU.write keeps a short history per pin), and the motor
 * replays those changes, so fast step rates are not lost between solver
 * steps.
 * ===================================================================== */

/* ---------- registration helpers for the runtime ---------- */

// Functions that add classes/objects to every sketch's API (see makeApi).
['Stepper', 'AccelStepper', 'LedControl', 'TM1637Display', 'Adafruit_MPU6050', 'sensors_event_t', 'RTC_DS3231', 'RTC_DS1307',
  'DateTime', 'TimeSpan', 'OneWire', 'DallasTemperature', 'IRrecv', 'decode_results', 'MFRC522', 'HX711', 'MPU6050'].forEach(c => CPP_CLASSES.add(c));

/** Level changes written to the MCU pin wired to `pin` of part P, after time `since`. */
function pinChanges(sim, P, pin, since) {
  const src = sim.mcuPinOnNet(P, pin);
  if (src && src.pin.hist) return src.pin.hist.filter(e => e[0] > since);
  return [];
}
/** Current logic level at a part's input pin (relative to its GND pin). */
function logicIn(sim, P, pin, gnd = 'GND', thr = 1.5) { return sim.v(P, pin) - sim.v(P, gnd) > thr ? 1 : 0; }
/** The part of `type` wired (directly) to an MCU GPIO through pin `pinName`. */
function partOnGpio(M, sim, g, type, pinName) {
  const net = M.B.gpioNet.get(M.gpio(g));
  const r = sim.partsOnNet(net, pinName).find(x => x.P.type === type);
  return r ? r.P : null;
}
const bcd = v => ((v / 10) | 0) << 4 | (v % 10);

/* ---------- small drawing helpers (ART_DEFS gradients from art.js) ---------- */
const D2 = {
  pcb: (x, y, w, h, c) => A.pcb(x, y, w, h, c, { rx: 2 }),
  pins(names, x0 = 0, labelY = -6, col = '#f0f3f5') {
    // one continuous black header strip behind the pins, with a moulded ridge
    const strip = names.length ? `<rect x="${x0 - 4.6}" y="-6.2" width="${(names.length - 1) * 10 + 9.2}" height="5.4" rx=".6" fill="#16171a"/><rect x="${x0 - 4.6}" y="-6.2" width="${(names.length - 1) * 10 + 9.2}" height="1.2" fill="#2c2e33"/>` : '';
    return strip + names.map((n, i) => {
      const x = x0 + i * 10;
      return `<rect x="${x - 4.4}" y="-1.4" width=".4" height="1" fill="#000" opacity=".5"/>` + A.leg(x, -2, x, 0) + PIN(x, 0) + T(x, labelY, n, { size: 2.3, fill: col });
    }).join('');
  },
  chip: (x, y, w, h, label) => A.qfp(x, y, w, h, label)
};

/* =====================================================================
 * Stepper motors
 * ===================================================================== */

// Half-step index (0..7) for each IN1..IN4 pattern; full steps are the odd
// indices (two coils on). Patterns with opposite coils on are ignored.
const HALF_STEP = { 0b1000: 0, 0b1100: 1, 0b0100: 2, 0b0110: 3, 0b0010: 4, 0b0011: 5, 0b0001: 6, 0b1001: 7 };

function stepperArt(cx, cy, r, label) {
  // round motor can with flange, shaft and a pointer on the shaft
  return `<g filter="url(#esShadow)"><circle cx="${cx}" cy="${cy}" r="${r}" fill="#c8ccd2"/></g><circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#esKnob)"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r * 0.72}" fill="none" stroke="#8d939b" stroke-width=".6"/>` +
    `<g class="rot"><circle cx="${cx}" cy="${cy}" r="${r * 0.32}" fill="#e2b33a"/><rect x="${cx - 1.4}" y="${cy - r * 0.62}" width="2.8" height="${r * 0.62}" rx="1" fill="#2b2b2b"/></g>` +
    `<circle cx="${cx}" cy="${cy}" r="${r * 0.12}" fill="url(#esMetal)"/>` + T(cx, cy + r * 0.86, label, { size: 2.8, fill: '#41464d' });
}

defPart({
  type: 'stepper_uln2003', name: 'Stepper 28BYJ-48 + ULN2003', cat: 'Outputs', ref: 'M',
  desc: '5 V geared stepper with its ULN2003 driver board. 2048 full steps per turn. Library: Stepper or AccelStepper (pins IN1, IN3, IN2, IN4 order).',
  pins: () => modulePins(['IN1', 'IN2', 'IN3', 'IN4', 'VCC', 'GND']),
  box: () => [-16, -96, 82, 96],
  svg: () => {
    let s = D2.pcb(-14, -46, 78, 42, '#1d6b3d');
    s += A.qfp(4, -40, 30, 12, 'ULN2003');
    ['A', 'B', 'C', 'D'].forEach((n, i) => { s += `<circle class="l${i}" cx="${44 + i * 5}" cy="-34" r="1.8" fill="#ff3030" opacity=".15"/>` + T(44 + i * 5, -29, n, { size: 2.2 }); });
    s += `<rect x="24" y="-24" width="30" height="8" rx="1" fill="#f2f2f2"/>` + T(39, -18.5, 'MOTOR', { size: 2.4, fill: '#333' });
    s += stepperArt(25, -72, 22, '28BYJ-48 5V');
    s += `<path d="M14 -54 C 14 -46, 30 -50, 30 -24" fill="none" stroke="#3a7bd5" stroke-width="1.4"/><path d="M18 -54 C 18 -44, 34 -48, 36 -24" fill="none" stroke="#e05a9a" stroke-width="1.4"/><path d="M22 -54 C 22 -44, 40 -46, 42 -24" fill="none" stroke="#f0c330" stroke-width="1.4"/><path d="M28 -54 C 30 -44, 46 -44, 48 -24" fill="none" stroke="#f07a30" stroke-width="1.4"/><path d="M32 -54 C 36 -44, 52 -44, 52 -24" fill="none" stroke="#e33" stroke-width="1.4"/>`;
    s += D2.pins(['IN1', 'IN2', 'IN3', 'IN4', '+5V', 'GND']);
    s += `<text class="ang" x="25" y="-98" font-size="3.6" fill="#cfd3d8" text-anchor="middle">0°</text>`;
    return s;
  },
  paint(p, g, vis) {
    g.querySelector('.rot').setAttribute('transform', `rotate(${((vis.ang || 0) % 360).toFixed(1)} 25 -72)`);
    for (let i = 0; i < 4; i++) g.querySelector('.l' + i).setAttribute('opacity', (vis.coils >> (3 - i)) & 1 ? 1 : 0.15);
    g.querySelector('.ang').textContent = `${Math.round(vis.ang || 0)}°  ${vis.rev ? vis.rev + ' turns' : ''}`;
  },
  stamp(P, S) {
    const g = P.n('GND');
    for (const n of ['IN1', 'IN2', 'IN3', 'IN4']) S.r(P.n(n), g, 2700);          // ULN2003 input resistors
    S.r(P.n('VCC'), g, P.st.coils ? 30 : 5000);                               // coil current when energised
  },
  step(P, sim) {
    const st = P.st, pw = powered(sim, P, 'VCC', 'GND', 4);
    st.lt = st.lt ?? -1;
    // Merge the time-stamped changes of the four inputs and replay them.
    const ev = [];
    ['IN1', 'IN2', 'IN3', 'IN4'].forEach((n, i) => pinChanges(sim, P, n, st.lt).forEach(([t, l]) => ev.push([t, i, l])));
    ev.sort((a, b) => a[0] - b[0]);
    st.lv = st.lv || [0, 0, 0, 0];
    const apply = () => {
      const pat = (st.lv[0] << 3) | (st.lv[1] << 2) | (st.lv[2] << 1) | st.lv[3];
      st.coils = pat;
      const idx = HALF_STEP[pat];
      if (idx == null || !pw) return;
      if (st.idx != null) {
        const d = (idx - st.idx + 8) % 8;
        if (d === 1 || d === 2) st.pos = (st.pos || 0) + d;
        else if (d === 7 || d === 6) st.pos = (st.pos || 0) - (8 - d);
      }
      st.idx = idx;
    };
    if (ev.length) for (const [t, i, l] of ev) { st.lv[i] = l; st.lt = Math.max(st.lt, t); apply(); }
    else { ['IN1', 'IN2', 'IN3', 'IN4'].forEach((n, i) => { st.lv[i] = logicIn(sim, P, n); }); apply(); }
    // 4096 half-steps per output turn (64 internal steps × 64:1 gearbox)
    const ang = (st.pos || 0) * 360 / 4096;
    P.vis.ang = ((ang % 360) + 360) % 360; P.vis.rev = Math.trunc(ang / 360); P.vis.coils = pw ? st.coils : 0; P.vis.steps = (st.pos || 0) / 2;
  }
});

defPart({
  type: 'a4988_stepper', name: 'Stepper NEMA 17 + A4988', cat: 'Outputs', ref: 'M',
  desc: '200-step motor on an A4988 driver. Each rising edge on STEP moves one step in the DIR direction; EN low enables. Library: AccelStepper (DRIVER) or plain pulses.',
  props: { micro: { label: 'Microstepping', type: 'select', def: '1', options: ['1', '2', '4', '8', '16'] } },
  pins: () => modulePins(['EN', 'STEP', 'DIR', 'VDD', 'GND']),
  box: () => [-12, -100, 74, 100],
  svg: p => {
    let s = D2.pcb(-10, -34, 60, 30, '#1f5bb5');
    s += `<rect x="12" y="-28" width="16" height="14" fill="#1a1a1a"/><rect x="14" y="-26" width="12" height="10" fill="url(#esMetalH)"/>` + T(20, -30, 'A4988', { size: 2.8 });
    s += `<circle cx="36" cy="-20" r="3" fill="url(#esMetal)"/><line x1="34" y1="-20" x2="38" y2="-20" stroke="#555" stroke-width=".8"/>`;
    // square NEMA body seen from the front
    s += `<g filter="url(#esShadow)"><rect x="-6" y="-96" width="52" height="52" rx="4" fill="#2a2c30"/></g><rect x="-6" y="-96" width="52" height="52" rx="4" fill="url(#esV)"/>`;
    for (const [x, y] of [[0, -90], [40, -90], [0, -50], [40, -50]]) s += `<circle cx="${x}" cy="${y}" r="2.2" fill="#111" stroke="#666" stroke-width=".4"/>`;
    s += `<circle cx="20" cy="-70" r="13" fill="url(#esMetal)"/><g class="rot"><circle cx="20" cy="-70" r="4" fill="#ddd"/><rect x="19" y="-82" width="2" height="12" fill="#e2b33a"/></g>`;
    s += T(20, -48.5, 'NEMA 17', { size: 2.6, fill: '#9aa0a7' }) + `<text class="ang" x="20" y="-100" font-size="3.6" fill="#cfd3d8" text-anchor="middle">0°</text>`;
    return s + D2.pins(['EN', 'STEP', 'DIR', 'VDD', 'GND']);
  },
  paint(p, g, vis) {
    g.querySelector('.rot').setAttribute('transform', `rotate(${((vis.ang || 0) % 360).toFixed(1)} 20 -70)`);
    g.querySelector('.ang').textContent = `${Math.round(vis.ang || 0)}°  ${vis.steps || 0} steps`;
  },
  stamp(P, S) { const g = P.n('GND'); S.r(P.n('VDD'), g, 1000); for (const n of ['EN', 'STEP', 'DIR']) S.r(P.n(n), g, 100000); },
  step(P, sim) {
    const st = P.st, pw = powered(sim, P, 'VDD', 'GND', 2.8);
    const en = logicIn(sim, P, 'EN') === 0;                     // active low (floating = pulled low on the board)
    const dir = logicIn(sim, P, 'DIR') ? 1 : -1;
    st.lt = st.lt ?? -1;
    let edges = 0;
    const ch = pinChanges(sim, P, 'STEP', st.lt);
    if (ch.length) { for (const [t, l] of ch) { if (l && !st.last) edges++; st.last = l; st.lt = Math.max(st.lt, t); } }
    else { const l = logicIn(sim, P, 'STEP'); if (l && !st.last) edges++; st.last = l; }
    if (pw && en) st.pos = (st.pos || 0) + dir * edges;
    const micro = +prop(P, 'micro') || 1;
    P.vis.ang = ((((st.pos || 0) * 1.8 / micro) % 360) + 360) % 360; P.vis.steps = st.pos || 0;
  }
});

/* =====================================================================
 * L298N dual H-bridge
 * ===================================================================== */
defPart({
  type: 'l298n', name: 'Motor driver (L298N)', cat: 'Outputs', ref: 'U', nonlinear: true,
  desc: 'Drives two DC motors from 7–12 V. IN1/IN2 set motor A direction, ENA (PWM) its speed; IN3/IN4/ENB for motor B. About 1.5 V is lost in the bridge.',
  pins: () => modulePins(['OUT1', 'OUT2', 'OUT3', 'OUT4', 'V12', 'GND', '5V', 'ENA', 'IN1', 'IN2', 'IN3', 'IN4', 'ENB']),
  box: () => [-8, -62, 136, 62],
  svg: () => {
    let s = D2.pcb(-6, -60, 132, 56, '#b8212a');
    // heat sink fins
    s += `<rect x="30" y="-58" width="44" height="26" rx="1" fill="#16171a"/>` + Array.from({ length: 10 }, (_, i) => `<rect x="${32 + i * 4.2}" y="-57" width="2.6" height="24" fill="url(#esMetalH)"/>`).join('');
    s += A.rect(36, -30, 32, 10, '#141414', { rx: 1 }) + T(52, -23.5, 'L298N', { size: 3.4, fill: '#ccc' });
    s += `<rect x="-4" y="-46" width="24" height="10" fill="#1d6fd8"/><rect x="100" y="-46" width="24" height="10" fill="#1d6fd8"/>` + T(8, -48, 'MOTOR A', { size: 2.4 }) + T(112, -48, 'MOTOR B', { size: 2.4 });
    s += `<circle class="la" cx="12" cy="-28" r="1.8" fill="#ff3030" opacity=".15"/><circle class="lb" cx="108" cy="-28" r="1.8" fill="#ff3030" opacity=".15"/>`;
    s += A.boardLed(86, -28, '#ff3030', 'pwr', 'PWR');
    return s + D2.pins(['OUT1', 'OUT2', 'OUT3', 'OUT4', '12V', 'GND', '5V', 'ENA', 'IN1', 'IN2', 'IN3', 'IN4', 'ENB']);
  },
  paint(p, g, vis) {
    g.querySelector('.la').setAttribute('opacity', vis.a ? Math.min(1, 0.3 + Math.abs(vis.a)) : 0.15);
    g.querySelector('.lb').setAttribute('opacity', vis.b ? Math.min(1, 0.3 + Math.abs(vis.b)) : 0.15);
    g.querySelector('.pwr').setAttribute('opacity', vis.on ? 1 : 0.1);
  },
  stamp(P, S, x, sim) {
    const g = P.n('GND'), v = P.n('V12');
    for (const n of ['ENA', 'IN1', 'IN2', 'IN3', 'IN4', 'ENB']) S.r(P.n(n), g, 50000);
    S.r(v, g, 2000);
    // On-board 5 V regulator (78M05) output, available when 12 V is present.
    if (P.st.reg5) S.v(P.n('5V'), g, 5, 1); else S.r(P.n('5V'), g, 1e6);
    // Each half bridge: follows the 12 V rail (minus ~1.5 V) when its IN is high and the enable is on.
    const half = (out, inPin, en) => {
      const f = P.st[en] ?? 0, hi = P.st[inPin] ? 1 : 0;
      S.vcvs(P.n(out), g, v, g, hi * f * 0.88, 0, 2);
    };
    half('OUT1', 'IN1', 'ENA'); half('OUT2', 'IN2', 'ENA'); half('OUT3', 'IN3', 'ENB'); half('OUT4', 'IN4', 'ENB');
  },
  step(P, sim) {
    const vin = n => (sim.v(P, n) - sim.v(P, 'GND'));
    for (const n of ['IN1', 'IN2', 'IN3', 'IN4']) P.st[n] = vin(n) > 2.3;
    // ENA/ENB: jumper default is "on" when nothing is wired; a PWM pin gives a fraction.
    for (const n of ['ENA', 'ENB']) {
      // A PWM pin averages to duty × logic high, so voltage / logic-high = duty.
      const src = sim.mcuPinOnNet(P, n), wired = sim.netOfPin(P, n) != null && sim.partsOnNet(sim.netOfPin(P, n)).length > 1;
      const vh = src ? (src.board.mcu.spec.vcc || 3.3) : 5;
      P.st[n] = wired ? Math.max(0, Math.min(1, vin(n) / vh)) : 1;
    }
    const on = vin('V12') > 6;
    P.st.reg5 = vin('V12') > 7;
    P.vis.on = on;
    P.vis.a = on ? (P.st.IN1 - P.st.IN2) * P.st.ENA : 0;
    P.vis.b = on ? (P.st.IN3 - P.st.IN4) * P.st.ENB : 0;
  }
});

/* =====================================================================
 * MAX7219 8×8 LED matrix (1 or 4 modules)
 * ===================================================================== */
defPart({
  type: 'max7219_matrix', name: 'LED matrix 8×8 (MAX7219)', cat: 'Displays', ref: 'U',
  desc: 'Red 8×8 dot matrix with a MAX7219 driver. Choose 1 or 4 chained modules. Library: LedControl (DIN, CLK, CS).',
  props: { count: { label: 'Modules', type: 'select', def: '1', options: ['1', '4'] } },
  pins: () => modulePins(['VCC', 'GND', 'DIN', 'CS', 'CLK']),
  box: p => { const n = +prop(p, 'count') || 1; return [-10, -88, 64 * n + 6, 88]; },
  svg: p => {
    const n = +prop(p, 'count') || 1;
    let s = D2.pcb(-8, -86, 64 * n + 2, 82, '#1d6b3d');
    for (let m = 0; m < n; m++) {
      const x0 = -4 + m * 64;
      s += `<rect x="${x0}" y="-84" width="58" height="58" rx="1" fill="#111"/>`;
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++)
        s += `<circle class="d${m}_${r}_${c}" cx="${x0 + 4 + c * 7.1}" cy="${-80 + 4 + r * 7.1}" r="2.7" fill="#3a0d0d"/>`;
    }
    s += A.qfp(18, -21, 22, 8, 'MAX7219');
    return s + D2.pins(['VCC', 'GND', 'DIN', 'CS', 'CLK']);
  },
  paint(p, g, vis) {
    const rows = vis.rows || [], n = +prop(p, 'count') || 1;
    for (let m = 0; m < n; m++) for (let r = 0; r < 8; r++) {
      const bits = (rows[m] || [])[r] || 0;
      for (let c = 0; c < 8; c++) {
        const el = g.querySelector(`.d${m}_${r}_${c}`);
        const on = (bits >> (7 - c)) & 1;
        if (el && el.dataset.on !== String(on)) { el.dataset.on = on; el.setAttribute('fill', on ? '#ff2a2a' : '#3a0d0d'); }
      }
    }
  },
  stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), P.st.lit ? 40 : 2000); for (const n of ['DIN', 'CS', 'CLK']) S.r(P.n(n), P.n('GND'), 1e5); },
  step(P, sim) {
    const pw = powered(sim, P, 'VCC', 'GND', 3);
    const mx = P.st.mx || [];
    P.vis.rows = pw ? mx.map((d, i) => (P.st.off && P.st.off[i]) ? [0, 0, 0, 0, 0, 0, 0, 0] : d) : [];
    P.st.lit = pw && mx.some(d => d && d.some(Boolean));
  }
});

/* =====================================================================
 * TM1637 4-digit display
 * ===================================================================== */
const SEG7 = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];
defPart({
  type: 'tm1637', name: '4-digit display (TM1637)', cat: 'Displays', ref: 'U',
  desc: 'Four 7-segment digits with a colon, driven over two wires. Library: TM1637Display (CLK, DIO).',
  pins: () => modulePins(['CLK', 'DIO', 'VCC', 'GND']),
  box: () => [-30, -44, 92, 44],
  svg: () => {
    let s = D2.pcb(-28, -42, 88, 38, '#1f5bb5');
    s += `<rect x="-24" y="-40" width="80" height="28" rx="1" fill="#141414"/>`;
    // segment geometry for one digit (a..g) at origin, 12 wide × 20 tall
    const seg = ['M2 0h8l-1 2h-6z', 'M10.5 0.5l1 1-1 8-1.5 1-1-1 1-8z', 'M10 11l1.5 1-1 8-1.5 1-1-1 1-8z', 'M1 20h8l1 2h-10z', 'M1.5 11l1 1-1 8-1.5 1 0-1 1-8z', 'M2 0.5l1 1-1 8-1.5 1 0-1 1-8z', 'M2 10h8l-1 1.6h-6z'];
    for (let d = 0; d < 4; d++) {
      const x = -20 + d * 18 + (d > 1 ? 4 : 0);
      s += `<g transform="translate(${x} -37) skewX(-6)">` + seg.map((path, i) => `<path class="s${d}_${i}" d="${path}" fill="#3a0d0d"/>`).join('') + '</g>';
    }
    s += `<circle class="col" cx="16" cy="-30" r="1.1" fill="#3a0d0d"/><circle class="col" cx="16" cy="-22" r="1.1" fill="#3a0d0d"/>`;
    return s + D2.pins(['CLK', 'DIO', 'VCC', 'GND']);
  },
  paint(p, g, vis) {
    const d = vis.seg || [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) for (let k = 0; k < 7; k++) {
      const el = g.querySelector(`.s${i}_${k}`); const on = (d[i] >> k) & 1;
      if (el.dataset.on !== String(on)) { el.dataset.on = on; el.setAttribute('fill', on ? '#ff3b2f' : '#3a0d0d'); }
    }
    const colon = (d[1] & 0x80) ? '#ff3b2f' : '#3a0d0d';
    g.querySelectorAll('.col').forEach(c => c.setAttribute('fill', colon));
  },
  stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 400); S.r(P.n('CLK'), P.n('GND'), 1e5); S.r(P.n('DIO'), P.n('GND'), 1e5); },
  step(P, sim) { const pw = powered(sim, P, 'VCC', 'GND', 3); P.vis.seg = pw && P.st.on !== false ? (P.st.seg || [0, 0, 0, 0]) : [0, 0, 0, 0]; }
});

/* =====================================================================
 * I²C sensors: MPU6050 and DS3231
 * Each defines i2cRead/i2cWrite over a register map, so raw Wire code
 * works as well as the libraries.
 * ===================================================================== */
function mpuValues(P) {
  // Tilt angles → gravity vector in g; gyro in °/s.
  const roll = (P.st.roll ?? 0) * Math.PI / 180, pitch = (P.st.pitch ?? 0) * Math.PI / 180;
  const ax = -Math.sin(pitch), ay = Math.sin(roll) * Math.cos(pitch), az = Math.cos(roll) * Math.cos(pitch);
  return { ax, ay, az, gx: P.st.gx ?? 0, gy: P.st.gy ?? 0, gz: P.st.gz ?? 0, t: P.st.t ?? 24 };
}
defPart({
  type: 'mpu6050', name: 'Motion sensor (MPU6050)', cat: 'Sensors', ref: 'U',
  desc: '3-axis accelerometer and gyroscope on I²C (0x68). Tilt it with the sliders. Library: Adafruit_MPU6050, or read registers with Wire.',
  props: { addr: { label: 'I²C address', type: 'select', def: '0x68', options: ['0x68', '0x69'] } },
  controls: () => [{ key: 'roll', label: 'Roll (°)', min: -90, max: 90, step: 1, def: 0 }, { key: 'pitch', label: 'Pitch (°)', min: -90, max: 90, step: 1, def: 0 },
    { key: 'gz', label: 'Turn rate Z (°/s)', min: -250, max: 250, step: 1, def: 0 }, { key: 't', label: 'Temperature (°C)', min: -20, max: 60, step: 0.5, def: 24 }],
  pins: () => modulePins(['VCC', 'GND', 'SCL', 'SDA', 'XDA', 'XCL', 'AD0', 'INT']),
  box: () => [-8, -42, 86, 42],
  svg: () => {
    let s = D2.pcb(-6, -40, 82, 36, '#1f5bb5');
    s += A.qfp(28, -32, 14, 14, 'MPU') + A.hole(0, -34, 1.4) + A.hole(70, -34, 1.4);
    s += `<g class="tilt" transform="translate(58 -24)"><line x1="-6" y1="0" x2="6" y2="0" stroke="#fff" stroke-width=".8"/><line x1="0" y1="-6" x2="0" y2="6" stroke="#fff" stroke-width=".8"/><circle class="bub" cx="0" cy="0" r="1.6" fill="#7cf"/></g>`;
    s += T(10, -26, 'GY-521', { size: 3, fill: '#fff' }) + T(58, -14, 'X→ Y↑', { size: 2.2, fill: '#cde' });
    return s + D2.pins(['VCC', 'GND', 'SCL', 'SDA', 'XDA', 'XCL', 'AD0', 'INT']);
  },
  paint(p, g, vis) { g.querySelector('.bub').setAttribute('cx', ((vis.pitch || 0) / 15).toFixed(2)); g.querySelector('.bub').setAttribute('cy', (-(vis.roll || 0) / 15).toFixed(2)); },
  stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 1000); },
  step(P) { P.vis.roll = P.st.roll ?? 0; P.vis.pitch = P.st.pitch ?? 0; },
  input(P, k, v) { P.st[k] = +v; },
  i2cWrite(P, bytes) { if (bytes.length) { P.st.reg = bytes[0]; if (bytes[0] === 0x6b && bytes.length > 1) P.st.sleep = !!(bytes[1] & 0x40); } },
  i2cRead(P, n) {
    const v = mpuValues(P), s16 = x => { x = Math.max(-32768, Math.min(32767, Math.round(x))); return [(x >> 8) & 255, x & 255]; };
    const map = {};
    const put = (r, x) => { const [h, l] = s16(x); map[r] = h; map[r + 1] = l; };
    put(0x3b, v.ax * 16384); put(0x3d, v.ay * 16384); put(0x3f, v.az * 16384);
    put(0x41, (v.t - 36.53) * 340); put(0x43, v.gx * 131); put(0x45, v.gy * 131); put(0x47, v.gz * 131);
    map[0x75] = 0x68;                     // WHO_AM_I
    const out = [];
    for (let i = 0; i < n; i++) out.push(map[(P.st.reg || 0) + i] ?? 0);
    P.st.reg = (P.st.reg || 0) + n;
    return out;
  }
});

/** Current RTC time: what the sketch set (or the computer's clock at start) plus simulated time. */
function rtcEpoch(P, sim) {
  if (P.st.base == null) { P.st.base = Math.floor(Date.now() / 1000) - new Date().getTimezoneOffset() * 60; P.st.t0 = sim.t; }
  return P.st.base + Math.floor(sim.t - P.st.t0);
}
defPart({
  type: 'ds3231', name: 'Real-time clock (DS3231)', cat: 'Sensors', ref: 'U',
  desc: 'Battery-backed clock on I²C (0x68). Starts at your computer\'s local time; rtc.adjust() changes it. Library: RTClib.',
  props: { addr: { label: 'I²C address', type: 'select', def: '0x68', options: ['0x68'] } },
  pins: () => modulePins(['GND', 'VCC', 'SDA', 'SCL', 'SQW', '32K']),
  box: () => [-8, -52, 66, 52],
  svg: () => {
    let s = D2.pcb(-6, -50, 62, 46, '#1f5bb5');
    s += `<circle cx="34" cy="-30" r="16" fill="url(#esMetal)" stroke="#888" stroke-width=".5"/>` + T(34, -29, 'CR2032', { size: 3.2, fill: '#555' });
    s += A.qfp(0, -44, 16, 12, 'DS3231') + `<text class="tm" x="8" y="-22" font-size="3.2" fill="#fff" text-anchor="middle"></text>`;
    return s + D2.pins(['GND', 'VCC', 'SDA', 'SCL', 'SQW', '32K']);
  },
  paint(p, g, vis) { g.querySelector('.tm').textContent = vis.hm || ''; },
  stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 5000); },
  step(P, sim) { const d = new Date(rtcEpoch(P, sim) * 1000); P.vis.hm = d.toISOString().slice(11, 16); },
  i2cWrite(P, bytes) { if (bytes.length) P.st.reg = bytes[0]; },
  i2cRead(P, n, sim) {
    const d = new Date(rtcEpoch(P, sim) * 1000);
    const regs = [bcd(d.getUTCSeconds()), bcd(d.getUTCMinutes()), bcd(d.getUTCHours()), d.getUTCDay() + 1, bcd(d.getUTCDate()), bcd(d.getUTCMonth() + 1), bcd(d.getUTCFullYear() % 100)];
    const out = [];
    for (let i = 0; i < n; i++) { const r = (P.st.reg || 0) + i; out.push(r < 7 ? regs[r] : r === 0x11 ? 25 : 0); }
    P.st.reg = (P.st.reg || 0) + n;
    return out;
  }
});

/* =====================================================================
 * DS18B20 1-Wire thermometer
 * ===================================================================== */
defPart({
  type: 'ds18b20', name: 'Thermometer (DS18B20)', cat: 'Sensors', ref: 'U',
  desc: 'Digital thermometer on a 1-Wire bus. Needs a 4.7 kΩ pull-up on DQ. Several can share one pin. Library: OneWire + DallasTemperature.',
  controls: () => [{ key: 't', label: 'Temperature (°C)', min: -55, max: 125, step: 0.5, def: 22 }],
  pins: () => [{ n: 'GND', x: 0, y: 0 }, { n: 'DQ', x: 10, y: 0 }, { n: 'VDD', x: 20, y: 0 }],
  box: () => [-4, -30, 28, 30],
  svg: () => A.leg(0, 0, 4, -10) + A.leg(10, 0, 10, -10) + A.leg(20, 0, 16, -10) +
    `<g filter="url(#esShadow)"><path d="M-1 -10 h22 v-8 a11 11 0 0 0 -22 0 z" fill="#1a1a1a"/></g><path d="M-1 -10 h22 v-8 a11 11 0 0 0 -22 0 z" fill="url(#esH)"/>` +
    T(10, -18, 'DS18B20', { size: 2.6, fill: '#bbb' }) + `<text class="v" x="10" y="-31" font-size="3.2" fill="#cfd3d8" text-anchor="middle"></text>` +
    T(0, 6, 'GND', { size: 2.2, fill: '#999' }) + T(10, 6, 'DQ', { size: 2.2, fill: '#999' }) + T(20, 6, 'VDD', { size: 2.2, fill: '#999' }) + PIN(0, 0) + PIN(10, 0) + PIN(20, 0),
  paint(p, g, vis) { g.querySelector('.v').textContent = (vis.t ?? 22).toFixed(1) + ' °C'; },
  stamp(P, S) { S.r(P.n('VDD'), P.n('GND'), 20000); S.r(P.n('DQ'), P.n('GND'), 1e6); },
  step(P) { P.vis.t = P.st.t ?? 22; },
  input(P, k, v) { P.st[k] = +v; }
});

/* =====================================================================
 * IR receiver with a clickable remote
 * ===================================================================== */
// Command codes of the common 21-key NEC "car MP3" remote, in key order.
const IR_KEYS = [['CH-', 0x45], ['CH', 0x46], ['CH+', 0x47], ['|<<', 0x44], ['>>|', 0x40], ['>||', 0x43], ['-', 0x07], ['+', 0x15], ['EQ', 0x09],
  ['0', 0x16], ['100+', 0x19], ['200+', 0x0d], ['1', 0x0c], ['2', 0x18], ['3', 0x5e], ['4', 0x08], ['5', 0x1c], ['6', 0x5a], ['7', 0x42], ['8', 0x52], ['9', 0x4a]];
const rev8 = b => { let r = 0; for (let i = 0; i < 8; i++) r = (r << 1) | ((b >> i) & 1); return r; };
// The 32-bit value older IRremote versions print (e.g. 0xFFA25D for CH-).
const necLegacy = cmd => (0xff << 16 | rev8(cmd) << 8 | rev8(~cmd & 0xff)) >>> 0;
defPart({
  type: 'ir_receiver', name: 'IR receiver + remote', cat: 'Inputs', ref: 'U', interact: 'keys',
  desc: 'VS1838B receiver module with a 21-key NEC remote. Click the remote\'s keys while running. Library: IRremote (IrReceiver or IRrecv).',
  pins: () => modulePins(['OUT', 'GND', 'VCC']),
  box: () => [-8, -104, 72, 104],
  svg: () => {
    let s = D2.pcb(-6, -24, 32, 20, '#1d1d1f');
    s += `<path d="M2 -24 v-8 a8 8 0 0 1 16 0 v8 z" fill="#202022"/><path d="M2 -24 v-8 a8 8 0 0 1 16 0 v8 z" fill="url(#esDome)"/>`;
    s += `<circle class="rx" cx="22" cy="-14" r="1.6" fill="#ff3030" opacity=".1"/>`;
    // remote body
    s += `<g filter="url(#esShadow)"><rect x="30" y="-102" width="32" height="94" rx="5" fill="#1b1c1f"/></g><rect x="30" y="-102" width="32" height="94" rx="5" fill="url(#esV)"/>`;
    IR_KEYS.forEach(([lbl], i) => {
      const r = Math.floor(i / 3), c = i % 3, x = 35 + c * 9.5, y = -98 + r * 12.6;
      s += `<rect class="k${i}" x="${x}" y="${y}" width="8" height="9" rx="2" fill="${r < 2 ? '#d93a3a' : r === 2 ? '#2f6fe0' : '#e8e8e8'}"/>` + T(x + 4, y + 6, lbl, { size: lbl.length > 2 ? 2 : 2.8, fill: r < 3 ? '#fff' : '#222' });
    });
    return s + D2.pins(['OUT', 'GND', 'VCC']);
  },
  hitKey(lx, ly) {
    const c = Math.floor((lx - 35) / 9.5), r = Math.floor((ly + 98) / 12.6);
    if (c < 0 || c > 2 || r < 0 || r > 6 || lx < 35 || lx > 63) return null;
    return 'k' + (r * 3 + c);
  },
  paint(p, g, vis) { g.querySelector('.rx').setAttribute('opacity', vis.rx ? 1 : 0.1); },
  // OUT: 10k pull-up to VCC inside the module, pulled low while a burst is received.
  stamp(P, S) { const g = P.n('GND'); S.r(P.n('VCC'), g, 3000); S.r(P.n('OUT'), P.n('VCC'), 10000); if (P.st.burst) S.v(P.n('OUT'), g, 0, 200); },
  step(P, sim, dt) {
    // OUT idles high (open collector with pull-up); flicker low briefly after a key press.
    P.st.burst = Math.max(0, (P.st.burst || 0) - dt);
    P.vis.rx = P.st.burst > 0;
  },
  input(P, k, v) {
    if (!v || !/^k\d+$/.test(k)) return;
    const key = IR_KEYS[+k.slice(1)]; if (!key) return;
    (P.st.q = P.st.q || []).push(key[1]);
    P.st.burst = 0.07;
  }
});

/* =====================================================================
 * RC522 RFID reader with two tags
 * ===================================================================== */
defPart({
  type: 'rc522', name: 'RFID reader (RC522)', cat: 'Inputs', ref: 'U', interact: 'keys',
  desc: '13.56 MHz RFID reader on SPI with a white card and a blue key fob. Click a tag to hold it on the reader. Library: MFRC522 (SS = SDA pin, RST).',
  props: { uid1: { label: 'Card UID', type: 'text', def: 'DE AD BE EF' }, uid2: { label: 'Key fob UID', type: 'text', def: '4A 7C 21 09' } },
  pins: () => modulePins(['SDA', 'SCK', 'MOSI', 'MISO', 'IRQ', 'GND', 'RST', '3V3']),
  box: () => [-8, -100, 120, 100],
  svg: p => {
    let s = D2.pcb(-6, -72, 82, 68, '#1f5bb5');
    s += `<rect x="2" y="-68" width="66" height="50" rx="3" fill="none" stroke="url(#esGold)" stroke-width="2.2"/><rect x="8" y="-62" width="54" height="38" rx="2" fill="none" stroke="url(#esGold)" stroke-width="1.6"/>`;
    s += A.qfp(28, -18, 12, 10, 'RC522');
    s += `<g class="t1"><rect x="80" y="-96" width="30" height="20" rx="2" fill="#f4f4f2" stroke="#bbb" stroke-width=".4"/>` + T(95, -84, 'CARD', { size: 3, fill: '#555' }) + `</g>`;
    s += `<g class="t2"><path d="M86 -60 h18 a5 5 0 0 1 5 5 v10 a10 10 0 0 1 -10 10 h-8 a10 10 0 0 1 -10 -10 v-10 a5 5 0 0 1 5 -5z" fill="#2f6fe0"/><circle cx="95" cy="-55" r="2" fill="#123"/>` + T(95, -42, 'FOB', { size: 3, fill: '#fff' }) + `</g>`;
    s += `<text class="msg" x="35" y="-76" font-size="3.4" fill="#cfd3d8" text-anchor="middle"></text>`;
    return s + D2.pins(['SDA', 'SCK', 'MOSI', 'MISO', 'IRQ', 'GND', 'RST', '3.3V']);
  },
  hitKey(lx, ly) { if (lx >= 80 && lx <= 110 && ly >= -96 && ly <= -76) return 'tag1'; if (lx >= 76 && lx <= 114 && ly >= -60 && ly <= -34) return 'tag2'; return null; },
  paint(p, g, vis) {
    g.querySelector('.t1').setAttribute('transform', vis.tag === 1 ? 'translate(-60 26)' : '');
    g.querySelector('.t2').setAttribute('transform', vis.tag === 2 ? 'translate(-60 -4)' : '');
    g.querySelector('.msg').textContent = vis.tag ? 'tag on reader' : '';
  },
  stamp(P, S) { S.r(P.n('3V3'), P.n('GND'), 300); },
  step(P) { P.vis.tag = P.st.tag || 0; },
  input(P, k, v) {
    if (!v) return;
    const n = k === 'tag1' ? 1 : k === 'tag2' ? 2 : 0; if (!n) return;
    P.st.tag = P.st.tag === n ? 0 : n;                // click again to take it away
    P.st.fresh = !!P.st.tag;
  }
});

/* =====================================================================
 * HX711 + load cell
 * ===================================================================== */
defPart({
  type: 'hx711_loadcell', name: 'Load cell + HX711', cat: 'Sensors', ref: 'U',
  desc: '5 kg bar load cell with an HX711 24-bit amplifier. Set the weight on it with the slider. Library: HX711 (DT, SCK).',
  controls: () => [{ key: 'g', label: 'Weight (g)', min: 0, max: 5000, step: 1, def: 0 }],
  pins: () => modulePins(['GND', 'DT', 'SCK', 'VCC']),
  box: () => [-60, -40, 106, 40],
  svg: () => {
    let s = D2.pcb(-6, -30, 42, 26, '#1d6b3d') + A.qfp(6, -26, 14, 10, 'HX711');
    s += `<g filter="url(#esShadow)"><rect x="-58" y="-38" width="48" height="12" rx="1" fill="#c9ced6"/></g><rect x="-58" y="-38" width="48" height="12" rx="1" fill="url(#esMetal)"/>` +
      `<circle cx="-42" cy="-32" r="3" fill="#888"/><circle cx="-26" cy="-32" r="3" fill="#888"/><rect x="-37" y="-36" width="6" height="8" fill="#e9e04a"/>`;
    s += `<path d="M-10 -32 C -4 -32, -6 -22, 0 -20" fill="none" stroke="#e33" stroke-width="1"/><path d="M-10 -30 C -4 -30, -6 -18, 0 -16" fill="none" stroke="#222" stroke-width="1"/>`;
    s += `<text class="w" x="-34" y="-41" font-size="3.4" fill="#cfd3d8" text-anchor="middle">0 g</text>`;
    return s + D2.pins(['GND', 'DT', 'SCK', 'VCC']);
  },
  paint(p, g, vis) { g.querySelector('.w').textContent = Math.round(vis.g || 0) + ' g'; },
  stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 3000); },
  step(P) { P.vis.g = P.st.g ?? 0; },
  input(P, k, v) { P.st[k] = +v; }
});

/* =====================================================================
 * Analog thermometers
 * ===================================================================== */
function defAnalogTemp(type, name, desc, vOf) {
  defPart({
    type, name, cat: 'Sensors', ref: 'U', desc,
    controls: () => [{ key: 't', label: 'Temperature (°C)', min: -40, max: 125, step: 0.5, def: 25 }],
    pins: () => [{ n: 'VCC', x: 0, y: 0 }, { n: 'OUT', x: 10, y: 0 }, { n: 'GND', x: 20, y: 0 }],
    box: () => [-4, -28, 28, 28],
    svg: () => A.leg(0, 0, 4, -10) + A.leg(10, 0, 10, -10) + A.leg(20, 0, 16, -10) +
      `<g filter="url(#esShadow)"><path d="M-1 -10 h22 v-8 a11 11 0 0 0 -22 0 z" fill="#1a1a1a"/></g><path d="M-1 -10 h22 v-8 a11 11 0 0 0 -22 0 z" fill="url(#esH)"/>` +
      T(10, -17, name.split(' ')[0], { size: 2.8, fill: '#bbb' }) + `<text class="v" x="10" y="-29" font-size="3.2" fill="#cfd3d8" text-anchor="middle"></text>` +
      ['+Vs', 'OUT', 'GND'].map((n, i) => T(i * 10, 6, n, { size: 2.2, fill: '#999' })).join('') + PIN(0, 0) + PIN(10, 0) + PIN(20, 0),
    paint(p, g, vis) { g.querySelector('.v').textContent = (vis.t ?? 25).toFixed(1) + ' °C'; },
    stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 50000); S.v(P.n('OUT'), P.n('GND'), vOf(P.st.t ?? 25), 100); },
    step(P) { P.vis.t = P.st.t ?? 25; },
    input(P, k, v) { P.st[k] = +v; }
  });
}
defAnalogTemp('lm35', 'LM35 temperature sensor', 'Analog thermometer: 10 mV per °C (250 mV at 25 °C). Read it with analogRead.', t => Math.max(0, t * 0.01));
defAnalogTemp('tmp36', 'TMP36 temperature sensor', 'Analog thermometer: 0.5 V offset + 10 mV per °C (750 mV at 25 °C).', t => Math.max(0, 0.5 + t * 0.01));

/* =====================================================================
 * KY-040 rotary encoder
 * ===================================================================== */
defPart({
  type: 'rotary_encoder', name: 'Rotary encoder (KY-040)', cat: 'Inputs', ref: 'SW', interact: 'keys',
  desc: '20-detent quadrature encoder with push switch. Click the left or right half of the knob to turn it one click, the centre to press. CLK/DT have 10k pull-ups on the module.',
  pins: () => modulePins(['GND', '+', 'SW', 'DT', 'CLK']),
  box: () => [-8, -54, 56, 54],
  svg: () => {
    let s = D2.pcb(-6, -52, 52, 48, '#1d1d1f');
    s += `<rect x="4" y="-48" width="32" height="28" rx="2" fill="url(#esMetal)"/>`;
    s += `<g class="kn"><circle cx="20" cy="-34" r="12" fill="#2a2c30"/>` + Array.from({ length: 20 }, (_, i) => { const a = i * Math.PI / 10; return `<line x1="${20 + 10.5 * Math.cos(a)}" y1="${-34 + 10.5 * Math.sin(a)}" x2="${20 + 12 * Math.cos(a)}" y2="${-34 + 12 * Math.sin(a)}" stroke="#555" stroke-width=".8"/>`; }).join('') +
      `<circle cx="20" cy="-34" r="9" fill="url(#esKnob)"/><rect x="19.2" y="-44" width="1.6" height="7" fill="#ddd"/></g>`;
    s += T(6, -14, '◀', { size: 4, fill: '#9aa0a7' }) + T(34, -14, '▶', { size: 4, fill: '#9aa0a7' }) + `<text class="cnt" x="20" y="-12" font-size="3" fill="#cfd3d8" text-anchor="middle"></text>`;
    return s + D2.pins(['GND', '+', 'SW', 'DT', 'CLK']);
  },
  hitKey(lx, ly) { if (ly < -48 || ly > -8) return null; if (Math.hypot(lx - 20, ly + 34) < 4) return 'press'; return lx < 20 ? 'ccw' : 'cw'; },
  paint(p, g, vis) { g.querySelector('.kn').setAttribute('transform', `rotate(${(vis.det || 0) * 18} 20 -34)`); g.querySelector('.cnt').textContent = vis.sw ? 'pressed' : ''; },
  stamp(P, S) {
    const g = P.n('GND'), v = P.n('+');
    S.r(v, g, 20000);
    // CLK/DT: 10k pull-ups to + on the module, pulled low by the contacts.
    const [a, b] = P.st.ab || [1, 1];
    S.r(P.n('CLK'), v, 10000); S.r(P.n('DT'), v, 10000);
    if (!a) S.r(P.n('CLK'), g, 5); if (!b) S.r(P.n('DT'), g, 5);
    if (P.st.sw) S.r(P.n('SW'), g, 5);
  },
  step(P, sim, dt) {
    // Play queued detents as the 4-state quadrature sequence, 1 ms per state.
    const st = P.st; st.ab = st.ab || [1, 1]; st.q = st.q || [];
    st.tt = (st.tt || 0) + dt;
    if (st.cur == null && st.q.length) { st.cur = st.q.shift(); st.ph = 0; st.tt = 0; }
    if (st.cur != null && st.tt >= 0.001) {
      st.tt = 0;
      // CW: CLK falls first, then DT; CCW: DT first.
      const seqCW = [[0, 1], [0, 0], [1, 0], [1, 1]], seqCCW = [[1, 0], [0, 0], [0, 1], [1, 1]];
      st.ab = (st.cur > 0 ? seqCW : seqCCW)[st.ph++];
      if (st.ph >= 4) { st.det = (st.det || 0) + st.cur; st.cur = null; }
    }
    P.vis.det = st.det || 0; P.vis.sw = !!st.sw;
  },
  input(P, k, v) {
    if (k === 'press') { P.st.sw = !!v; return; }
    if (!v) return;
    (P.st.q = P.st.q || []).push(k === 'cw' ? 1 : -1);
  }
});

/* =====================================================================
 * Sensor modules with AO (analog) and/or DO (digital, active-low) outputs
 * ===================================================================== */
/**
 * o.level(st) → 0..1 fraction of VCC on AO (or the switch state for
 * digital-only modules); o.doHigh(st, frac) → DO level.
 */
function defSensorModule(o) {
  const names = o.pins;
  defPart({
    type: o.type, name: o.name, cat: 'Sensors', ref: 'U', desc: o.desc,
    controls: () => [o.ctl],
    pins: () => modulePins(names),
    box: () => [-8, -(o.h || 40), names.length * 10 + 6 + (o.extraW || 0), o.h || 40],
    svg: () => {
      const w = names.length * 10 + 2 + (o.extraW || 0);
      let s = D2.pcb(-6, -(o.h || 40) + 2, w, (o.h || 40) - 6, o.color || '#1d1d1f');
      s += o.art(w);
      if (names.includes('DO')) s += A.boardLed(w - 12, -12, '#30ff55', 'dled', '') + `<circle class="dl" cx="${w - 12}" cy="-12" r="2" fill="#30ff55" opacity=".1"/>`;
      s += `<text class="v" x="${w / 2 - 6}" y="${-(o.h || 40) - 1}" font-size="3.2" fill="#cfd3d8" text-anchor="middle"></text>`;
      return s + D2.pins(names);
    },
    paint(p, g, vis) { g.querySelector('.v').textContent = vis.txt || ''; const d = g.querySelector('.dl'); if (d) d.setAttribute('opacity', vis.d ? 1 : 0.1); },
    stamp(P, S, x, sim) {
      const g = P.n('GND'), v = P.n('VCC');
      S.r(v, g, 8000);
      const st = P.st, val = st[o.ctl.key] ?? o.ctl.def;
      const frac = o.level(val);
      if (names.includes('AO')) S.vcvs(P.n('AO'), g, v, g, frac, 0, 1000);
      if (names.includes('DO')) {
        const high = o.doHigh(val, frac);
        S.vcvs(P.n('DO'), g, v, g, high ? 1 : 0, 0, 200);
      }
    },
    step(P) { const val = P.st[o.ctl.key] ?? o.ctl.def; P.vis.txt = o.text(val); P.vis.d = names.includes('DO') && !o.doHigh(val, o.level(val)); },
    input(P, k, v) { P.st[k] = +v; }
  });
}
const pct = v => Math.round(v) + '%';
defSensorModule({
  type: 'soil_moisture', name: 'Soil moisture sensor', pins: ['VCC', 'GND', 'DO', 'AO'], color: '#1f5bb5', h: 74,
  desc: 'Resistive fork probe and comparator board. AO falls as the soil gets wetter; DO goes LOW when wetter than the board\'s threshold.',
  ctl: { key: 'm', label: 'Moisture (%)', min: 0, max: 100, step: 1, def: 30 },
  level: m => 0.95 - m / 100 * 0.7, doHigh: m => m < 45, text: m => pct(m) + ' wet',
  art: () => `<path d="M2 -72 h8 v30 l-4 6 l-4 -6z M24 -72 h8 v30 l-4 6 l-4 -6z" fill="url(#esGold)"/>` + A.qfp(8, -30, 12, 8, 'LM393')
});
defSensorModule({
  type: 'gas_mq2', name: 'Gas sensor (MQ-2)', pins: ['VCC', 'GND', 'DO', 'AO'], color: '#1d1d1f', h: 54,
  desc: 'Smoke / LPG / methane sensor with a heated element. AO rises with gas concentration; DO goes LOW above the threshold. Needs 5 V.',
  ctl: { key: 'ppm', label: 'Gas (ppm)', min: 0, max: 5000, step: 10, def: 200 },
  level: c => 0.1 + 0.8 * Math.min(1, Math.log10(1 + c) / Math.log10(5001)), doHigh: c => c < 1000, text: c => Math.round(c) + ' ppm',
  art: () => `<circle cx="16" cy="-30" r="14" fill="url(#esMetal)"/><circle cx="16" cy="-30" r="11" fill="url(#esMesh)"/><circle cx="16" cy="-30" r="11" fill="url(#esDome)" opacity=".4"/>`
});
defSensorModule({
  type: 'sound_sensor', name: 'Sound sensor (KY-038)', pins: ['AO', 'GND', 'VCC', 'DO'], color: '#c0392b', h: 46,
  desc: 'Electret microphone with an amplifier. AO follows the sound level; DO goes LOW on loud sounds (claps).',
  ctl: { key: 'db', label: 'Sound level (dB)', min: 30, max: 110, step: 1, def: 40 },
  level: d => 0.5 + Math.min(0.45, (d - 30) / 160), doHigh: d => d < 75, text: d => Math.round(d) + ' dB',
  art: () => `<circle cx="14" cy="-26" r="9" fill="#1a1a1a"/><circle cx="14" cy="-26" r="7" fill="url(#esMesh)"/>` + `<rect x="28" y="-34" width="8" height="14" fill="#2f6fe0"/>`
});
defSensorModule({
  type: 'flame_sensor', name: 'Flame sensor', pins: ['AO', 'GND', 'VCC', 'DO'], color: '#1d1d1f', h: 44,
  desc: 'IR photodiode tuned to flame light. AO drops as the flame gets closer; DO goes LOW when a flame is seen.',
  ctl: { key: 'f', label: 'Flame (0–100)', min: 0, max: 100, step: 1, def: 0 },
  level: f => 0.95 - f / 100 * 0.85, doHigh: f => f < 40, text: f => f > 0 ? 'flame ' + Math.round(f) : 'no flame',
  art: () => `<rect x="8" y="-40" width="10" height="14" rx="5" fill="#111"/><ellipse cx="13" cy="-38" rx="4.5" ry="4" fill="url(#esDome)"/>`
});
defSensorModule({
  type: 'water_level', name: 'Water level sensor', pins: ['S', 'VCC', 'GND'], color: '#c0392b', h: 80,
  desc: 'Exposed traces that conduct more the deeper they sit in water. S is an analog voltage that rises with the level.',
  ctl: { key: 'mm', label: 'Water depth (mm)', min: 0, max: 40, step: 1, def: 10 },
  level: d => Math.min(0.85, d / 40 * 0.85), doHigh: () => true, text: d => Math.round(d) + ' mm',
  art: () => Array.from({ length: 5 }, (_, i) => `<rect x="${2 + i * 5}" y="-76" width="2" height="44" fill="url(#esGold)"/>`).join('')
});
// water_level's analog pin is called S
PARTS.water_level.stamp = (P, S) => { const g = P.n('GND'), v = P.n('VCC'); S.r(v, g, 8000); const d = P.st.mm ?? 10; S.vcvs(P.n('S'), g, v, g, Math.min(0.85, d / 40 * 0.85), 0, 1000); };
defSensorModule({
  type: 'rain_sensor', name: 'Rain sensor', pins: ['VCC', 'GND', 'DO', 'AO'], color: '#1f5bb5', h: 44, extraW: 30,
  desc: 'Rain plate on a comparator board. AO falls as more of the plate is wet; DO goes LOW when it rains.',
  ctl: { key: 'r', label: 'Rain on plate (%)', min: 0, max: 100, step: 1, def: 0 },
  level: r => 0.95 - r / 100 * 0.75, doHigh: r => r < 30, text: r => r > 0 ? pct(r) + ' wet' : 'dry',
  art: w => `<rect x="${w - 34}" y="-40" width="28" height="22" fill="#1d4f91"/>` + Array.from({ length: 5 }, (_, i) => `<path d="M${w - 32} ${-37 + i * 4} h24" stroke="url(#esGold)" stroke-width="1.2"/>`).join('')
});
defSensorModule({
  type: 'ir_obstacle', name: 'IR obstacle sensor', pins: ['VCC', 'GND', 'OUT'], color: '#1d1d1f', h: 44,
  desc: 'IR LED and photodiode pair. OUT goes LOW when something is closer than the set range (2–30 cm). Also used for line following.',
  ctl: { key: 'cm', label: 'Object distance (cm)', min: 1, max: 60, step: 1, def: 40 },
  level: () => 0, doHigh: c => c > 10, text: c => Math.round(c) + ' cm',
  art: () => `<rect x="2" y="-42" width="6" height="12" rx="3" fill="#ddd"/><rect x="12" y="-42" width="6" height="12" rx="3" fill="#111"/>` + A.qfp(4, -26, 10, 7, '393')
});
PARTS.ir_obstacle.stamp = (P, S) => { const g = P.n('GND'), v = P.n('VCC'); S.r(v, g, 8000); S.vcvs(P.n('OUT'), g, v, g, (P.st.cm ?? 40) > 10 ? 1 : 0, 0, 200); };
PARTS.ir_obstacle.step = P => { P.vis.txt = Math.round(P.st.cm ?? 40) + ' cm'; P.vis.d = (P.st.cm ?? 40) <= 10; };
PARTS.ir_obstacle.svg = (orig => p => orig(p) + `<circle class="dl" cx="22" cy="-30" r="2" fill="#30ff55" opacity=".1"/>`)(PARTS.ir_obstacle.svg);

/* Two-pin switches (tilt, reed, vibration): a contact between A and B. */
function defSwitchSensor(type, name, desc, ctl, closed, art) {
  defPart({
    type, name, cat: 'Sensors', ref: 'SW', desc,
    controls: () => [ctl],
    pins: () => [{ n: 'A', x: 0, y: 0 }, { n: 'B', x: 10, y: 0 }],
    box: () => [-6, -28, 22, 28],
    svg: () => A.leg(0, 0, 0, -8) + A.leg(10, 0, 10, -8) + art + `<text class="v" x="5" y="-29" font-size="3" fill="#cfd3d8" text-anchor="middle"></text>` + PIN(0, 0) + PIN(10, 0),
    paint(p, g, vis) { g.querySelector('.v').textContent = vis.txt || ''; },
    stamp(P, S) { S.r(P.n('A'), P.n('B'), closed(P.st[ctl.key] ?? ctl.def) ? 0.1 : 1e8); },
    step(P) { const c = closed(P.st[ctl.key] ?? ctl.def); P.vis.txt = c ? 'closed' : 'open'; },
    input(P, k, v) { P.st[k] = +v; }
  });
}
defSwitchSensor('tilt_switch', 'Tilt switch (ball)', 'A metal ball closes the contact when the switch is upright and opens it when tilted past ~45°.',
  { key: 'deg', label: 'Tilt (°)', min: 0, max: 90, step: 1, def: 0 }, d => d < 45,
  `<g filter="url(#esShadow)"><rect x="-3" y="-26" width="16" height="18" rx="7" fill="#c9ced6"/></g><rect x="-3" y="-26" width="16" height="18" rx="7" fill="url(#esCyl)"/>`);
defSwitchSensor('reed_switch', 'Reed switch', 'Glass reed contact that closes when a magnet comes near. Use for door and window sensors.',
  { key: 'mm', label: 'Magnet distance (mm)', min: 0, max: 50, step: 1, def: 40 }, d => d < 15,
  `<rect x="-4" y="-16" width="18" height="7" rx="3.5" fill="#cfe8f2" opacity=".7"/><path d="M-2 -12.5 h6 M6 -12 h6" stroke="#888" stroke-width=".8"/>`);
defSwitchSensor('vibration_switch', 'Vibration switch (SW-420)', 'Spring contact that closes briefly when shaken. Set the shaking strength.',
  { key: 'v', label: 'Shaking (0–10)', min: 0, max: 10, step: 1, def: 0 }, v => v > 0 && Math.random() < v / 12,
  `<rect x="-3" y="-24" width="16" height="16" rx="2" fill="#1d6b3d"/><circle cx="5" cy="-16" r="5" fill="url(#esMetal)"/>`);
// the vibration switch has to be re-evaluated every step to flicker
PARTS.vibration_switch.nonlinear = true;

/* =====================================================================
 * Libraries
 * ===================================================================== */
LIB_EXT.push((api, M, sim, spec) => {
  /* ---- Wire: real register reads/writes for parts that define i2cRead ---- */
  const addrOf = P => P.def.props.addr ? parseInt(prop(P, 'addr'), 16) : -1;
  const devAt = a => sim.i2cDevices(M.B).find(P => addrOf(P) === a) || null;
  const oldEnd = api.Wire.endTransmission.bind(api.Wire);
  Object.assign(api.Wire, {
    tx: [], rx: [],
    beginTransmission(a) { this.addr = a; this.tx = []; },
    write(b) { if (typeof b === 'string') for (const c of b) this.tx.push(c.charCodeAt(0)); else this.tx.push(b & 255); return 1; },
    endTransmission() {
      const P = devAt(this.addr);
      if (P && P.def.i2cWrite) { P.def.i2cWrite(P, this.tx, sim); return 0; }
      return P ? 0 : oldEnd();
    },
    requestFrom(a, n) { const P = devAt(a); this.rx = P && P.def.i2cRead ? P.def.i2cRead(P, n | 0, sim) : []; return this.rx.length; },
    available() { return this.rx.length; },
    read() { return this.rx.length ? this.rx.shift() : -1; }
  });

  /* ---- Stepper (Arduino) ---- */
  api.Stepper = class {
    constructor(steps, p1, p2, p3, p4) { this.steps = steps; this.pins = [p1, p2, p3, p4].filter(p => p != null).map(g => M.gpio(g)); this.n = 0; this.delayUs = 60e6 / steps / 10; for (const g of this.pins) M.write(g, 0); }
    setSpeed(rpm) { this.delayUs = 60e6 / this.steps / Math.max(0.01, rpm); }
    // Arduino Stepper's 4-wire sequence: 1010, 0110, 0101, 1001
    out(i) { const seq = [[1, 0, 1, 0], [0, 1, 1, 0], [0, 1, 0, 1], [1, 0, 0, 1]][i & 3]; this.pins.forEach((g, k) => M.write(g, seq[k])); sim.dirty = true; }
    *step(n) {
      const dir = n > 0 ? 1 : -1;
      for (let k = 0; k < Math.abs(n); k++) { this.n = (this.n + dir + 4) % 4; this.out(this.n); yield ['d', this.delayUs / 1e6]; }
    }
  };

  /* ---- AccelStepper (constant acceleration ramps, like the library) ---- */
  api.AccelStepper = class {
    constructor(iface = 4, p1 = 2, p2 = 3, p3 = 4, p4 = 5) {
      this.iface = iface; this.pins = [p1, p2, p3, p4].map(g => M.gpio(g));
      this.pos = 0; this.target = 0; this.spd = 0; this.maxSpeed = 1; this.acc = 0; this.last = 0; this.n = 0;
      const used = iface === 1 ? 2 : 4;
      for (let i = 0; i < used; i++) M.write(this.pins[i], 0);
    }
    static get DRIVER() { return 1; } static get FULL4WIRE() { return 4; } static get HALF4WIRE() { return 8; } static get FULL2WIRE() { return 2; }
    setMaxSpeed(s) { this.maxSpeed = Math.abs(s); }
    setAcceleration(a) { this.acc = Math.abs(a); }
    setSpeed(s) { this.spd = Math.max(-this.maxSpeed, Math.min(this.maxSpeed, s)); }
    speed() { return this.spd; }
    moveTo(t) { this.target = Math.round(t); }
    move(d) { this.target = this.pos + Math.round(d); }
    currentPosition() { return this.pos; } targetPosition() { return this.target; }
    distanceToGo() { return this.target - this.pos; }
    setCurrentPosition(p) { this.pos = this.target = Math.round(p); this.spd = 0; }
    isRunning() { return this.spd !== 0 || this.target !== this.pos; }
    stop() { const s = this.acc ? (this.spd * this.spd) / (2 * this.acc) : 0; this.target = this.pos + Math.sign(this.spd) * Math.ceil(s); }
    setPinsInverted() {} enableOutputs() {} disableOutputs() {} setEnablePin() {} setMinPulseWidth() {}
    // Writes the coil pattern / step pulse for one step in direction d.
    pulse(d) {
      this.pos += d;
      if (this.iface === 1) {                     // DRIVER: STEP=p1, DIR=p2
        M.write(this.pins[1], d > 0 ? 1 : 0);
        M.write(this.pins[0], 1); M.write(this.pins[0], 0);   // a short pulse; the driver counts it from the pin history
      } else if (this.iface === 8) {             // HALF4WIRE
        this.n = (this.n + d + 8) % 8;
        const seq = [[1, 0, 0, 0], [1, 0, 1, 0], [0, 0, 1, 0], [0, 1, 1, 0], [0, 1, 0, 0], [0, 1, 0, 1], [0, 0, 0, 1], [1, 0, 0, 1]][this.n];
        this.pins.forEach((g, k) => M.write(g, seq[k]));
      } else {                                    // FULL4WIRE
        this.n = (this.n + d + 4) % 4;
        const seq = [[1, 0, 1, 0], [0, 1, 1, 0], [0, 1, 0, 1], [1, 0, 0, 1]][this.n];
        this.pins.forEach((g, k) => M.write(g, seq[k]));
      }
      sim.dirty = true;
    }
    // Constant speed: steps when a step interval has passed. Returns true if it stepped.
    runSpeed() {
      if (!this.spd) return false;
      const now = M.codeT, iv = 1 / Math.abs(this.spd);
      if (now - this.last < iv) return false;
      this.last = now;
      this.pulse(this.spd > 0 ? 1 : -1);
      return true;
    }
    // Accelerating move towards the target. Call as often as possible.
    run() {
      const togo = this.target - this.pos;
      if (togo === 0 && Math.abs(this.spd) < 1) { this.spd = 0; return false; }
      const now = M.codeT, dt = Math.max(0, now - (this.lastRun ?? now)); this.lastRun = now;
      if (this.acc > 0) {
        const stopDist = (this.spd * this.spd) / (2 * this.acc);
        const want = Math.sign(togo) * ((Math.abs(togo) <= stopDist) ? 0 : this.maxSpeed);
        const dv = this.acc * Math.max(dt, 1e-4);
        if (this.spd < want) this.spd = Math.min(want, this.spd + dv);
        else if (this.spd > want) this.spd = Math.max(want, this.spd - dv);
        if (Math.abs(this.spd) < 1 && togo !== 0) this.spd = Math.sign(togo) * Math.min(this.maxSpeed, Math.max(1, Math.sqrt(2 * this.acc)));
      } else this.spd = Math.sign(togo) * this.maxSpeed;
      if (togo !== 0 && Math.sign(this.spd) !== Math.sign(togo)) { this.runSpeed(); return true; }
      return togo !== 0 ? (this.runSpeed(), true) : false;
    }
    *runToPosition() { while (this.run()) yield ['d', Math.min(0.0005, 0.25 / Math.max(1, Math.abs(this.spd)))]; this.spd = 0; }
    *runToNewPosition(p) { this.moveTo(p); yield* this.runToPosition(); }
  };

  /* ---- LedControl (MAX7219) ---- */
  api.LedControl = class {
    constructor(din, clk, cs, n = 1) { this.din = M.gpio(din); this.n = n; for (const g of [din, clk, cs]) M.write(M.gpio(g), 0); }
    dev() {
      const P = partOnGpio(M, sim, this.din, 'max7219_matrix', 'DIN');
      if (!P) return null;
      const cnt = +prop(P, 'count') || 1;
      if (!P.st.mx || P.st.mx.length !== cnt) { P.st.mx = Array.from({ length: cnt }, () => [0, 0, 0, 0, 0, 0, 0, 0]); P.st.off = Array(cnt).fill(true); }
      return P;
    }
    // LedControl numbers device 0 as the one nearest the input; on 4-in-1
    // boards that is the rightmost matrix, so index from the right.
    m(addr) { const P = this.dev(); if (!P) return null; const i = P.st.mx.length - 1 - addr; return i >= 0 ? { P, i } : null; }
    getDeviceCount() { return this.n; }
    shutdown(a, b) { const d = this.m(a); if (d) d.P.st.off[d.i] = !!b; }
    setIntensity() {} setScanLimit() {}
    clearDisplay(a) { const d = this.m(a); if (d) d.P.st.mx[d.i] = [0, 0, 0, 0, 0, 0, 0, 0]; }
    setLed(a, r, c, s) { const d = this.m(a); if (!d || r < 0 || r > 7 || c < 0 || c > 7) return; const bit = 1 << (7 - c); d.P.st.mx[d.i][r] = s ? d.P.st.mx[d.i][r] | bit : d.P.st.mx[d.i][r] & ~bit; }
    setRow(a, r, v) { const d = this.m(a); if (d && r >= 0 && r < 8) d.P.st.mx[d.i][r] = v & 255; }
    setColumn(a, c, v) { for (let r = 0; r < 8; r++) this.setLed(a, r, c, (v >> (7 - r)) & 1); }
  };

  /* ---- TM1637Display ---- */
  api.TM1637Display = class {
    constructor(clk, dio) { this.clk = M.gpio(clk); this.dio = M.gpio(dio); }
    dev() { const P = partOnGpio(M, sim, this.clk, 'tm1637', 'CLK'); if (P && !P.st.seg) P.st.seg = [0, 0, 0, 0]; return P; }
    setBrightness(b, on = true) { const P = this.dev(); if (P) P.st.on = !!on; }
    setSegments(data, len = 4, pos = 0) { const P = this.dev(); if (!P) return; for (let i = 0; i < len && pos + i < 4; i++) P.st.seg[pos + i] = data[i] & 255; }
    clear() { this.setSegments([0, 0, 0, 0]); }
    encodeDigit(d) { return SEG7[d & 15]; }
    showNumberDec(num, lead = false, len = 4, pos = 0) { this.showNumberDecEx(num, 0, lead, len, pos); }
    // dots: 0x40 lights the colon (bit 7 of digit 2 on the usual modules)
    showNumberDecEx(num, dots = 0, lead = false, len = 4, pos = 0) {
      num = Math.trunc(num);
      const neg = num < 0; let v = Math.abs(num);
      const out = [];
      for (let i = len - 1; i >= 0; i--) {
        const first = i === len - 1 || v > 0 || lead;
        if (v === 0 && i < len - 1 && !lead) out[i] = 0; else out[i] = SEG7[v % 10];
        if (!first) out[i] = 0;
        v = Math.floor(v / 10);
      }
      if (num === 0) out[len - 1] = SEG7[0];
      if (neg) { const k = out.findIndex(x => x); if (k > 0) out[k - 1] = 0x40; }
      if (dots & 0x40 && len >= 2) out[1 - pos >= 0 ? 1 - pos : 0] |= 0x80;
      this.setSegments(out, len, pos);
    }
    showNumberHexEx(num, dots = 0, lead = false, len = 4, pos = 0) {
      const out = []; for (let i = len - 1; i >= 0; i--) { out[i] = SEG7[num & 15]; num >>= 4; }
      this.setSegments(out, len, pos);
    }
  };
  // segment bit names used by TM1637 sketches
  Object.assign(api, { SEG_A: 1, SEG_B: 2, SEG_C: 4, SEG_D: 8, SEG_E: 16, SEG_F: 32, SEG_G: 64, SEG_DP: 128 });

  /* ---- Adafruit_MPU6050 ---- */
  api.sensors_event_t = class { constructor() { this.acceleration = { x: 0, y: 0, z: 0 }; this.gyro = { x: 0, y: 0, z: 0 }; this.temperature = 0; } };
  api.Adafruit_MPU6050 = class {
    begin(addr = 0x68) { this.addr = addr; return !!this.dev(); }
    dev() { return sim.i2cDevices(M.B).find(P => P.type === 'mpu6050' && parseInt(prop(P, 'addr'), 16) === this.addr) || null; }
    setAccelerometerRange() {} setGyroRange() {} setFilterBandwidth() {} getAccelerometerRange() { return 0; } getGyroRange() { return 0; }
    getEvent(a, g, t) {
      const P = this.dev(); if (!P) return false;
      const v = mpuValues(P), G = 9.80665, rad = Math.PI / 180;
      if (a) a.acceleration = { x: v.ax * G, y: v.ay * G, z: v.az * G };
      if (g) g.gyro = { x: v.gx * rad, y: v.gy * rad, z: v.gz * rad };
      if (t) t.temperature = v.t;
      return true;
    }
  };
  Object.assign(api, { MPU6050_RANGE_2_G: 0, MPU6050_RANGE_4_G: 1, MPU6050_RANGE_8_G: 2, MPU6050_RANGE_16_G: 3, MPU6050_RANGE_250_DEG: 0, MPU6050_RANGE_500_DEG: 1,
    MPU6050_RANGE_1000_DEG: 2, MPU6050_RANGE_2000_DEG: 3, MPU6050_BAND_21_HZ: 4, MPU6050_BAND_44_HZ: 3, MPU6050_BAND_5_HZ: 6, MPU6050_BAND_260_HZ: 0 });

  /* ---- RTClib ---- */
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  class DateTime {
    // DateTime(unix) | DateTime(y, mo, d, h, mi, s) | DateTime(__DATE__, __TIME__)
    constructor(a = 946684800, mo, d = 1, h = 0, mi = 0, s = 0) {
      if (typeof a === 'string') {
        const m = /^(\w{3})\s+(\d+)\s+(\d{4})$/.exec(a.trim()), t = String(mo || '00:00:00').split(':').map(Number);
        this.u = m ? Date.UTC(+m[3], MONTHS[m[1]] - 1, +m[2], t[0], t[1], t[2]) / 1000 : 946684800;
      } else if (mo != null) this.u = Date.UTC(a < 100 ? 2000 + a : a, mo - 1, d, h, mi, s) / 1000;
      else this.u = a instanceof DateTime ? a.u : +a;
    }
    get dt() { return new Date(this.u * 1000); }
    year() { return this.dt.getUTCFullYear(); } month() { return this.dt.getUTCMonth() + 1; } day() { return this.dt.getUTCDate(); }
    hour() { return this.dt.getUTCHours(); } minute() { return this.dt.getUTCMinutes(); } second() { return this.dt.getUTCSeconds(); }
    dayOfTheWeek() { return this.dt.getUTCDay(); } unixtime() { return this.u; }
    twelveHour() { const h = this.hour() % 12; return h || 12; } isPM() { return this.hour() >= 12; }
    timestamp() { return this.dt.toISOString().slice(0, 19); }
    toString(buf) { return this.timestamp(); }
  }
  api.DateTime = DateTime;
  api.TimeSpan = class { constructor(d = 0, h = 0, m = 0, s = 0) { this.s = d * 86400 + h * 3600 + m * 60 + s; } totalseconds() { return this.s; } };
  api.__DATE__ = (() => { const d = new Date(); return d.toDateString().slice(4).replace(/ (\d) /, '  $1 '); })();
  api.__TIME__ = new Date().toTimeString().slice(0, 8);
  api.daysOfTheWeek = DAYS;
  const rtcClass = type => class {
    begin() { return !!this.dev(); }
    dev() { return sim.i2cDevices(M.B).find(P => P.type === 'ds3231') || null; }
    now() { const P = this.dev(); return new DateTime(P ? rtcEpoch(P, sim) : 946684800); }
    adjust(dt) { const P = this.dev(); if (!P) return; P.st.base = dt.u; P.st.t0 = sim.t; }
    lostPower() { return false; } isrunning() { return true; }
    getTemperature() { const P = this.dev(); return P ? 25 : NaN; }
  };
  api.RTC_DS3231 = rtcClass('ds3231'); api.RTC_DS1307 = rtcClass('ds3231');

  /* ---- OneWire + DallasTemperature (DS18B20) ---- */
  api.OneWire = class { constructor(g) { this.g = M.gpio(g); } reset() { return this.sensors().length ? 1 : 0; } sensors() {
    const net = M.B.gpioNet.get(this.g);
    return sim.partsOnNet(net, 'DQ').filter(r => r.P.type === 'ds18b20' && powered(sim, r.P, 'VDD', 'GND', 2.8)).map(r => r.P);
  } };
  api.DallasTemperature = class {
    constructor(ow) { this.ow = ow; this.res = 12; }
    begin() {}
    // Without a 4.7k pull-up the bus never goes high: report "not connected".
    bus() {
      const list = this.ow ? this.ow.sensors() : [];
      if (!list.length) return [];
      const v = M.readVolts(this.ow.g);
      return v != null && v > spec.vcc * 0.6 ? list : [];
    }
    getDeviceCount() { return this.bus().length; }
    setResolution(r) { this.res = r; }
    *requestTemperatures() { yield ['d', [0.094, 0.188, 0.375, 0.75][Math.max(0, Math.min(3, this.res - 9))]]; }
    getTempCByIndex(i) {
      const P = this.bus()[i | 0]; if (!P) return -127;
      const q = 1 / (1 << (this.res - 8));             // resolution step (0.0625 °C at 12 bits)
      return Math.round((P.st.t ?? 22) / q) * q;
    }
    getTempFByIndex(i) { const c = this.getTempCByIndex(i); return c === -127 ? -196.6 : c * 9 / 5 + 32; }
  };
  api.DEVICE_DISCONNECTED_C = -127;

  /* ---- IRremote: IrReceiver (v3/v4) and IRrecv (v2) ---- */
  const irPart = g => partOnGpio(M, sim, g, 'ir_receiver', 'OUT');
  const irPop = g => { const P = irPart(g); if (!P || !powered(sim, P, 'VCC', 'GND', 2.5) || !(P.st.q && P.st.q.length)) return null; return P.st.q.shift(); };
  api.IrReceiver = {
    g: -1, decodedIRData: { command: 0, address: 0, decodedRawData: 0, protocol: 0, flags: 0 },
    begin(g) { this.g = M.gpio(g); M.pin(this.g).mode = 'in'; },
    decode() {
      const c = irPop(this.g); if (c == null) return false;
      this.decodedIRData = { command: c, address: 0, protocol: 8, flags: 0, decodedRawData: ((~c & 0xff) << 24 | c << 16 | 0xff00) >>> 0 };
      return true;
    },
    resume() {}, start() {}, stop() {}, enableIRIn() {},
    printIRResultShort(ser) { (ser || api.Serial).println(`Protocol=NEC Address=0x0 Command=0x${this.decodedIRData.command.toString(16).toUpperCase()} Raw-Data=0x${this.decodedIRData.decodedRawData.toString(16).toUpperCase()} 32 bits LSB first`); }
  };
  Object.assign(api, { NEC: 8, ENABLE_LED_FEEDBACK: true, DISABLE_LED_FEEDBACK: false, IRDATA_FLAGS_IS_REPEAT: 1 });
  api.decode_results = class { constructor() { this.value = 0; this.decode_type = 0; this.bits = 0; } };
  api.IRrecv = class {
    constructor(g) { this.g = M.gpio(g); }
    enableIRIn() { M.pin(this.g).mode = 'in'; } begin() { this.enableIRIn(); } blink13() {}
    decode(res) { const c = irPop(this.g); if (c == null) return false; if (res) { res.value = necLegacy(c); res.decode_type = 8; res.bits = 32; } this.last = c; return true; }
    resume() {}
  };

  /* ---- MFRC522 ---- */
  api.MFRC522 = class {
    constructor(ss, rst) { this.ss = M.gpio(ss); this.uid = { size: 0, uidByte: [0, 0, 0, 0], sak: 0x08 }; }
    dev() { const P = partOnGpio(M, sim, this.ss, 'rc522', 'SDA'); return P && powered(sim, P, '3V3', 'GND', 2.8) ? P : null; }
    PCD_Init() {} PCD_DumpVersionToSerial() { api.Serial.println(this.dev() ? 'Firmware Version: 0x92 = v2.0' : 'Firmware Version: 0x0 = (unknown)\nWARNING: Communication failure, is the MFRC522 properly connected?'); }
    PCD_SetAntennaGain() {} PCD_AntennaOn() {}
    PICC_IsNewCardPresent() { const P = this.dev(); if (!P || !P.st.tag || !P.st.fresh) return false; return true; }
    PICC_ReadCardSerial() {
      const P = this.dev(); if (!P || !P.st.tag) return false;
      const hex = String(prop(P, P.st.tag === 1 ? 'uid1' : 'uid2')).trim().split(/\s+/).map(h => parseInt(h, 16) & 255);
      this.uid = { size: hex.length, uidByte: hex, sak: 0x08 };
      P.st.fresh = false;                       // like HaltA: read once per presentation
      return true;
    }
    PICC_HaltA() {} PCD_StopCrypto1() {}
    PICC_GetType() { return 4; } PICC_GetTypeName() { return 'MIFARE 1KB'; }
  };

  /* ---- HX711 ---- */
  api.HX711 = class {
    constructor() { this.dt = -1; this.scale = 1; this.offset = 0; }
    begin(dt, sck) { this.dt = M.gpio(dt); M.write(M.gpio(sck), 0); }
    dev() { const P = partOnGpio(M, sim, this.dt, 'hx711_loadcell', 'DT'); return P && powered(sim, P, 'VCC', 'GND', 2.6) ? P : null; }
    // Raw counts: ~ 8 400 000 offset plus ~ 420 counts per gram (typical 5 kg cell at gain 128).
    read() { const P = this.dev(); return P ? Math.round(8400000 + (P.st.g ?? 0) * 420 + (Math.random() - 0.5) * 40) : 0; }
    is_ready() { return !!this.dev(); } wait_ready() {}
    read_average(n = 10) { let s = 0; for (let i = 0; i < n; i++) s += this.read(); return s / n; }
    get_value(n = 1) { return this.read_average(n) - this.offset; }
    get_units(n = 1) { return this.get_value(n) / this.scale; }
    tare(n = 10) { this.offset = this.read_average(n); }
    set_scale(s = 1) { this.scale = s; } get_scale() { return this.scale; }
    set_offset(o) { this.offset = o; } get_offset() { return this.offset; }
    power_down() {} power_up() {}
  };
});
