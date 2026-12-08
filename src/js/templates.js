/* =====================================================================
 * ESPSIM — starter templates
 * ---------------------------------------------------------------------
 * Each template is built in code with a tiny helper so the circuits are
 * easy to read and to fix:
 *   b.bb('bb')                         – breadboard at the origin
 *   b.at('r1','resistor','bb:a10',{r:'220'})
 *                                      – first pin of the part in hole a10
 *   b.part('esp','esp32_devkit',x,y)   – free placement
 *   b.w('esp:D4','bb:b10')             – a wire between two pins
 *   b.code('esp', `…sketch…`)
 * Breadboard holes: rows a–e (top half), f–j (bottom half), columns
 * 1–63; rails TP/TN (top +/−) and BP/BN (bottom +/−).
 * ===================================================================== */

const TEMPLATES = [];
function tpl(id, meta, build) { TEMPLATES.push(Object.assign({ id, build }, meta)); }

function TB() {
  const parts = [], wires = [];
  let wid = 0;
  const b = {
    part(id, type, x, y, props = {}, rot = 0) { parts.push({ id, type, x, y, rot, props }); return b; },
    bb(id = 'bb', type = 'breadboard', x = 0, y = 0) { return b.part(id, type, x, y); },
    // A power source sits left of the breadboard, wired to the top rails.
    supply(id, type, props = {}) {
      b.part(id, type, -70, 70, props);
      return b.w(id + ':P', 'bb:TP2').w(id + ':N', 'bb:TN2');
    },
    hole(ref) {
      let [pid, h] = ref.split(':');
      const p = parts.find(q => q.id === pid);
      // Rail holes skip every sixth column; use the next one if needed.
      const m = /^(TP|TN|BP|BN)(\d+)$/.exec(h);
      if (m && (+m[2] - 1) % 6 === 5) h = m[1] + (+m[2] + 1);
      const pin = PARTS[p.type].pins(p).find(q => q.n === h);
      if (!pin) throw new Error('No pin ' + ref);
      return pinWorld(p, pin);
    },
    // Places a part so its FIRST pin sits on the given hole/pin.
    at(id, type, ref, props = {}, rot = 0) {
      const [x, y] = b.hole(ref);
      const p0 = PARTS[type].pins({ type, props, rot })[0];
      const [rx, ry] = rotPt(p0.x, p0.y, rot);
      return b.part(id, type, x - rx, y - ry, props, rot);
    },
    w(a, c, color) {
      const fix = r => { const m = /^(\w+):(TP|TN|BP|BN)(\d+)$/.exec(r); return m && (+m[3] - 1) % 6 === 5 ? `${m[1]}:${m[2]}${+m[3] + 1}` : r; };
      a = fix(a); c = fix(c);
      const [ap, an] = a.split(':'), [cp, cn] = c.split(':');
      wires.push({ id: 'w' + (++wid), a: { p: ap, n: an }, b: { p: cp, n: cn }, color });
      return b;
    },
    state(id, st) { parts.find(p => p.id === id).state = st; return b; },
    code(id, src) { parts.find(p => p.id === id).code = src.replace(/^\n/, ''); return b; },
    done() { return { parts, wires }; }
  };
  return b;
}

/* ===================== Circuit labs (no microcontroller) ===================== */

tpl('blink-press', { title: 'Blink and press', cat: 'Logic', level: 'Beginner', board: null,
  desc: 'A 2 Hz clock and a pushbutton feed an AND gate: the LED blinks only while you hold the button.' }, () => {
  const b = TB().bb();
  b.supply('ps', 'dc_supply', { v: '5' });
  b.at('clk', 'clock', 'bb:a5', { f: '2' });          // OUT a5, GND a6
  b.w('bb:b6', 'bb:TN7');
  b.at('btn', 'button', 'bb:e12');                    // 1 = col12, 2 = col14
  b.w('bb:a12', 'bb:TP13');
  b.at('rpd', 'resistor', 'bb:j14', { r: '10k' }, 0); // col14 bottom → col18 bottom
  b.w('bb:j18', 'bb:BN17');
  b.w('bb:b14', 'bb:g14');
  b.at('and', 'gate_and', 'bb:a24');                  // GND a24, A a25, B a26, Y a27, VCC a28
  b.w('bb:b24', 'bb:TN23').w('bb:b28', 'bb:TP29').w('bb:c5', 'bb:c25').w('bb:h14', 'bb:c26');
  b.at('r1', 'resistor', 'bb:e27', { r: '330' }, 1);  // vertical: col27 e → ... rot 1 goes down
  b.at('d1', 'led', 'bb:j27', { color: 'red' });      // A col27 bottom, K col28
  b.w('bb:j28', 'bb:BN29').w('bb:BN31', 'bb:TN31');
  return b.done();
});

tpl('hello-breadboard', { title: 'Hello, breadboard', cat: 'Basics', level: 'Beginner', board: null,
  desc: 'A battery, a slide switch, a resistor and an LED: the first circuit everyone builds.' }, () => {
  const b = TB().bb();
  b.supply('bat', 'battery_9v');
  b.at('sw', 'slide_switch', 'bb:a10');               // L a10, C a11, R a12
  b.w('bb:TP9', 'bb:b11');
  b.state('sw', { right: true });
  b.at('r1', 'resistor', 'bb:c12', { r: '470' });     // col12 → col16
  b.at('d1', 'led', 'bb:d16', { color: 'green' });    // A col16, K col17
  b.w('bb:e17', 'bb:TN17');
  return b.done();
});

tpl('mosfet-switch', { title: 'MOSFET switch', cat: 'Semiconductors', level: 'Beginner', board: null,
  desc: 'A slide switch drives the gate of a 2N7000, which switches an LED on the low side.' }, () => {
  const b = TB().bb();
  b.supply('ps', 'dc_supply', { v: '5' });
  b.at('sw', 'slide_switch', 'bb:a8');                // L a8, C a9, R a10
  b.w('bb:TP7', 'bb:b10').w('bb:b8', 'bb:TN8');
  b.w('bb:c9', 'bb:c16');                             // switch → gate
  b.at('q1', 'nmos_2n7000', 'bb:e15');                // S e15, G e16, D e17
  b.state('sw', { right: true });
  b.at('rg', 'resistor', 'bb:j16', { r: '10k' });     // gate pulldown: col16 bottom → col20
  b.w('bb:f16', 'bb:d16').w('bb:j20', 'bb:BN19').w('bb:a15', 'bb:TN15');
  b.at('r1', 'resistor', 'bb:a25', { r: '330' });     // col25 → col29
  b.w('bb:TP25', 'bb:b25');
  b.at('d1', 'led', 'bb:c29', { color: 'yellow' });   // A col29, K col30
  b.w('bb:d30', 'bb:d17');
  b.w('bb:BN31', 'bb:TN31');
  return b.done();
});

tpl('mosfet-modules', { title: 'IRF520 and D4184 MOSFET modules', cat: 'Semiconductors', level: 'Intermediate', board: null,
  desc: 'One 5 V switch drives two MOSFET modules, each switching a 12 V lamp. Compare how fully each turns on.' }, () => {
  const b = TB();
  b.part('ad', 'adapter_12v', 0, 200, { v: '12' });
  b.part('ps', 'dc_supply', 0, 360, { v: '5' });
  b.part('sw', 'slide_switch', 120, 360);
  b.part('m1', 'irf520_module', 260, 200);
  b.part('m2', 'd4184_module', 260, 360);
  b.part('l1', 'lamp', 400, 120, { v: '12', w: '3' });
  b.part('l2', 'lamp', 400, 280, { v: '12', w: '3' });
  b.part('mm', 'multimeter', 520, 200, { mode: 'mA' });
  b.w('ps:P', 'sw:L').w('ps:N', 'sw:R').w('sw:C', 'm1:SIG').w('sw:C', 'm2:SIG');
  b.w('ad:N', 'm1:GND').w('ad:N', 'm2:GND').w('ad:N', 'ps:N');
  b.w('ad:P', 'l1:A').w('ad:P', 'l2:A').w('l1:B', 'm1:LOAD').w('l2:B', 'm2:LOAD');
  return b.done();
});

tpl('zener-regulator', { title: 'Zener regulator', cat: 'Power', level: 'Beginner', board: null,
  desc: 'A 5.1 V zener (1N4733A) and a series resistor hold about 5 V from a 12 V supply.' }, () => {
  const b = TB().bb();
  b.supply('ps', 'dc_supply', { v: '12' });
  b.at('rs', 'resistor', 'bb:a10', { r: '470' });     // col10 → col14
  b.w('bb:TP9', 'bb:b10');
  b.at('dz', 'zener', 'bb:j10', { vz: '5.1' });       // anode col10 (to GND), cathode col14
  b.w('bb:c14', 'bb:g14');
  b.w('bb:j10', 'bb:BN9');
  b.at('rl', 'resistor', 'bb:d14', { r: '1k' });      // load col14 → col18
  b.w('bb:e18', 'bb:TN19');
  b.part('mm', 'multimeter', 700, 330, { mode: 'V' }).w('mm:COM', 'bb:BN25');
  b.w('bb:a14', 'mm:VA');
  b.w('bb:BN31', 'bb:TN31');
  return b.done();
});

tpl('lm317', { title: 'LM317 adjustable supply', cat: 'Power', level: 'Beginner', board: null,
  desc: 'LM317 with a 240 Ω resistor and a 2 kΩ pot sets 1.25–11 V. An LED shows the output. Turn the pot.' }, () => {
  const b = TB().bb();
  b.supply('ad', 'adapter_12v', { v: '12' });
  b.at('u1', 'reg_lm317', 'bb:a20');                  // ADJ a20, OUT a21, IN a22
  b.w('bb:TP23', 'bb:b22');
  b.at('r1', 'resistor', 'bb:c21', { r: '240' }, 2);  // OUT col21 → col17 (rot 2 runs left)
  b.w('bb:d17', 'bb:d20');                            // bottom of R1 = ADJ
  b.at('pot', 'pot', 'bb:g18', { r: '2k' });          // L g18, W g19, R g20
  b.w('bb:e20', 'bb:f20').w('bb:j19', 'bb:BN19');     // pot between ADJ and GND (wiper)
  b.at('rl', 'resistor', 'bb:e21', { r: '1k' }, 1);   // load down
  b.at('d1', 'led', 'bb:j21', { color: 'red' });
  b.w('bb:j22', 'bb:BN23').w('bb:BN31', 'bb:TN31');
  b.part('mm', 'multimeter', 700, 330, { mode: 'V' }).w('mm:COM', 'bb:BN35');
  b.w('bb:d21', 'mm:VA');
  return b.done();
});

tpl('tl431', { title: 'TL431 5 V reference', cat: 'Power', level: 'Beginner', board: null,
  desc: 'TL431 with a 680 Ω feed resistor and two 10 kΩ divider resistors gives a precise 5 V from 12 V.' }, () => {
  const b = TB().bb();
  b.supply('ps', 'dc_supply', { v: '12' });
  b.at('r1', 'resistor', 'bb:a10', { r: '680' });     // col10 → col14
  b.w('bb:TP9', 'bb:b10');
  b.at('u1', 'tl431', 'bb:e20');                      // REF e20, A e21, K e22
  b.w('bb:c14', 'bb:c22');
  b.at('r2', 'resistor', 'bb:a22', { r: '10k' }, 2);  // K col22 → col18
  b.w('bb:b18', 'bb:b20');                            // divider mid = REF
  b.at('r3', 'resistor', 'bb:g20', { r: '10k' });     // REF col20 bottom → col24
  b.w('bb:d20', 'bb:f20').w('bb:j24', 'bb:BN25').w('bb:d21', 'bb:TN21');
  b.part('mm', 'multimeter', 700, 330, { mode: 'V' }).w('mm:COM', 'bb:BN35');
  b.w('bb:d22', 'mm:VA').w('bb:BN31', 'bb:TN31');
  return b.done();
});

tpl('uno-12v-lm2596', { title: 'Arduino on 12 V with an LM2596', cat: 'Power', level: 'Beginner', board: 'arduino_uno',
  desc: 'A buck module turns 12 V into 5 V for the Uno; a 10k/4.7k divider lets A0 measure the 12 V input.' }, () => {
  const b = TB();
  b.part('ad', 'adapter_12v', -120, 100, { v: '12' });
  b.part('buck', 'lm2596', 0, 100, { vout: '5' });
  b.part('uno', 'arduino_uno', 120, 140, { power: 'external' });
  b.part('r1', 'resistor', 0, 200, { r: '10k' });
  b.part('r2', 'resistor', 60, 200, { r: '4.7k' });
  b.w('ad:P', 'buck:IN+').w('ad:N', 'buck:IN-').w('buck:OUT+', 'uno:5V').w('buck:OUT-', 'uno:GND');
  b.w('ad:P', 'r1:A').w('r1:B', 'r2:A').w('r2:B', 'ad:N').w('r1:B', 'uno:A0');
  b.code('uno', `
// Measures the 12 V input through a 10k / 4.7k divider on A0.
const float R1 = 10000.0, R2 = 4700.0;

void setup() {
  Serial.begin(9600);
}

void loop() {
  int raw = analogRead(A0);
  float vA0 = raw * 5.0 / 1023.0;
  float vin = vA0 * (R1 + R2) / R2;
  Serial.print("Input: ");
  Serial.print(vin);
  Serial.println(" V");
  delay(500);
}
`);
  return b.done();
});

tpl('usb-3v3', { title: 'USB to 3.3 V', cat: 'Power', level: 'Beginner', board: null,
  desc: 'USB-C 5 V through an AP2112K-3.3 low-dropout regulator powering an LED.' }, () => {
  const b = TB().bb();
  b.supply('usb', 'usb_c');
  b.at('u1', 'ap2112', 'bb:c10');                     // VIN c10, GND c11, EN c12, VOUT c13
  b.w('bb:TP9', 'bb:d10').w('bb:e11', 'bb:TN11').w('bb:d12', 'bb:e10');
  b.at('r1', 'resistor', 'bb:e13', { r: '100' }, 1);
  b.at('d1', 'led', 'bb:j13', { color: 'blue' });
  b.w('bb:j14', 'bb:BN15').w('bb:BN31', 'bb:TN31');
  b.part('mm', 'multimeter', 700, 330, { mode: 'V' }).w('mm:COM', 'bb:BN35');
  b.w('bb:a13', 'mm:VA');
  return b.done();
});

tpl('one-cell-12v', { title: 'One cell to 12 V', cat: 'Power', level: 'Beginner', board: null,
  desc: 'An MT3608 boost module lifts a single 18650 cell to 12 V for a lamp. Watch the input current.' }, () => {
  const b = TB();
  b.part('cell', 'cell_18650', 0, 120, { soc: '80' });
  b.part('boost', 'mt3608', 140, 120, { vout: '12' });
  b.part('lamp', 'lamp', 300, 120, { v: '12', w: '3' });
  b.part('mm', 'multimeter', 300, 260, { mode: 'V' });
  b.w('cell:P', 'boost:IN+').w('cell:N', 'boost:IN-').w('boost:OUT+', 'lamp:A').w('lamp:B', 'boost:OUT-');
  b.w('boost:OUT+', 'mm:VA').w('boost:OUT-', 'mm:COM');
  return b.done();
});

tpl('aa-or-lipo', { title: 'Four AA or a 2S LiPo', cat: 'Power', level: 'Beginner', board: null,
  desc: 'A 2WD robot car on a 5 V regulator. Swap the 2S LiPo for the 4×AA pack in the inspector to compare.' }, () => {
  const b = TB();
  b.part('bat', 'lipo', 0, 160, { cells: '2', cellv: '3.9' });
  b.part('sw', 'slide_switch', 120, 160);
  b.part('reg', 'reg_7805', 200, 160);
  b.part('car', 'robot_2wd', 340, 160);
  b.part('mm', 'multimeter', 200, 300, { mode: 'V' });
  b.w('bat:P', 'sw:L').w('sw:C', 'reg:IN').w('bat:N', 'reg:GND');
  b.w('reg:OUT', 'car:L+').w('reg:OUT', 'car:R+').w('car:L-', 'reg:GND').w('car:R-', 'reg:GND');
  b.w('reg:OUT', 'mm:VA').w('reg:GND', 'mm:COM');
  return b.done();
});

tpl('powerbank-autooff', { title: 'Power bank auto-off', cat: 'Power', level: 'Beginner', board: null,
  desc: 'An IP5306 power bank under a light LED load switches itself off after about 32 s. Click it to wake it.' }, () => {
  const b = TB();
  b.part('cell', 'cell_18650', 0, 120, { soc: '90' });
  b.part('pb', 'ip5306', 140, 120);
  b.part('r1', 'resistor', 280, 60, { r: '220' });
  b.part('d1', 'led', 340, 60, { color: 'white' });
  b.part('mm', 'multimeter', 300, 220, { mode: 'mA' });
  b.w('cell:P', 'pb:BAT+').w('cell:N', 'pb:BAT-').w('pb:OUT+', 'r1:A').w('r1:B', 'd1:A').w('d1:K', 'mm:VA').w('mm:COM', 'pb:OUT-');
  return b.done();
});

tpl('shield-robot', { title: '18650 shield robot power', cat: 'Power', level: 'Beginner', board: null,
  desc: 'A two-cell 18650 shield powers a 2WD car through a slide switch.' }, () => {
  const b = TB();
  b.part('sh', 'shield_18650', 0, 200, { soc: '90' });
  b.part('sw', 'slide_switch', 160, 200);
  b.part('car', 'robot_2wd', 260, 200);
  b.w('sh:5V', 'sw:L').w('sw:C', 'car:L+').w('sw:C', 'car:R+').w('car:L-', 'sh:GND').w('car:R-', 'sh:GND').w('sw:R', 'sh:GND');
  return b.done();
});

tpl('protection-trip', { title: 'Protection board trip', cat: 'Power', level: 'Beginner', board: null,
  desc: 'A low-resistance motor pulls more than 3 A, so the DW01A protection board cuts the load. Click it to reset.' }, () => {
  const b = TB();
  b.part('cell', 'cell_18650', 0, 140, { soc: '100' });
  b.part('pcb', 'dw01a', 140, 140);
  b.part('m', 'dc_motor', 260, 140, { r: '0.5', vr: '3.7' });
  b.part('mm', 'multimeter', 380, 140, { mode: 'A' });
  b.w('cell:P', 'pcb:B+').w('cell:N', 'pcb:B-').w('pcb:P+', 'm:A').w('m:B', 'mm:VA').w('mm:COM', 'pcb:P-');
  return b.done();
});

tpl('lipo-alarm', { title: 'LiPo low-voltage alarm', cat: 'Power', level: 'Beginner', board: null,
  desc: 'A tired 3S LiPo runs a 12 V lamp; the cell checker shows per-cell voltage and beeps below 3.3 V.' }, () => {
  const b = TB();
  b.part('bat', 'lipo', 0, 160, { cells: '3', cellv: '3.25' });
  b.part('lamp', 'lamp', 160, 120, { v: '12', w: '3' });
  b.part('cc', 'cell_checker', 160, 240, { cells: '3', alarm: '3.3' });
  b.w('bat:P', 'lamp:A').w('lamp:B', 'bat:N').w('bat:P', 'cc:P').w('bat:N', 'cc:N');
  return b.done();
});

tpl('mains-17v', { title: 'Mains to 17 V DC', cat: 'Power', level: 'Intermediate', board: null,
  desc: '230 V → 12-0-12 V transformer, two 1N4007 full-wave rectifier, 1000 µF smoothing, 100 Ω load. Scope shows the ripple.' }, () => {
  const b = TB();
  b.part('ac', 'ac_source', 0, 200, { vrms: '230', f: '50' });
  b.part('tr', 'transformer_ct', 80, 150);
  b.part('d1', 'diode', 200, 150);
  b.part('d2', 'diode', 200, 190);
  b.part('c1', 'electrolytic', 300, 230, { c: '1000u', vmax: '35' });
  b.part('rl', 'resistor', 340, 160, { r: '100' });
  b.part('sc', 'oscilloscope', 440, 260, { tdiv: '10m', vdiv: '5' });
  b.part('mm', 'multimeter', 560, 200, { mode: 'V' });
  b.w('ac:P', 'tr:P1').w('ac:N', 'tr:P2');
  b.w('tr:S1', 'd1:A').w('tr:S2', 'd2:A').w('d1:K', 'd2:K');
  b.w('d1:K', 'c1:P').w('c1:N', 'tr:CT').w('d1:K', 'rl:A').w('rl:B', 'tr:CT');
  b.w('d1:K', 'sc:CH1').w('tr:CT', 'sc:GND').w('d1:K', 'mm:VA').w('tr:CT', 'mm:COM');
  return b.done();
});

tpl('color-frequency', { title: 'Colour to frequency', cat: 'Sensors', level: 'Beginner', board: null,
  desc: 'A TCS3200 colour sensor; two slide switches choose the filter (S2/S3) and a counter reads the output frequency.' }, () => {
  const b = TB();
  b.part('ps', 'dc_supply', -40, 300, { v: '5' });
  b.part('cs', 'tcs3200', 120, 200);
  b.part('sw2', 'slide_switch', 100, 300);
  b.part('sw3', 'slide_switch', 160, 300);
  b.part('fc', 'freq_counter', 280, 200);
  b.w('ps:P', 'cs:VCC').w('ps:N', 'cs:GND').w('ps:P', 'cs:S0').w('ps:N', 'cs:S1');
  b.w('sw2:C', 'cs:S2').w('sw3:C', 'cs:S3').w('sw2:R', 'ps:P').w('sw3:R', 'ps:P').w('sw2:L', 'ps:N').w('sw3:L', 'ps:N');
  b.w('cs:OUT', 'fc:IN').w('ps:N', 'fc:GND');
  return b.done();
});

tpl('plus-minus-5v', { title: 'Plus and minus 5 V', cat: 'Power', level: 'Beginner', board: null,
  desc: 'Two 12 V sources in series make ±12 V around ground; a 7805 and a 7905 give +5 V and −5 V.' }, () => {
  const b = TB();
  b.part('s1', 'dc_supply', 0, 120, { v: '12' });
  b.part('s2', 'dc_supply', 0, 260, { v: '12' });
  b.part('u1', 'reg_7805', 160, 120);
  b.part('u2', 'reg_7905', 160, 260);
  b.part('m1', 'multimeter', 300, 120, { mode: 'V' });
  b.part('m2', 'multimeter', 300, 260, { mode: 'V' });
  b.part('r1', 'resistor', 200, 180, { r: '1k' });
  b.part('r2', 'resistor', 200, 320, { r: '1k' });
  // s1: + to 7805 IN, − to GND; s2: + to GND, − to 7905 IN.
  b.w('s1:P', 'u1:IN').w('s1:N', 'u1:GND').w('s2:P', 's1:N').w('s2:N', 'u2:IN').w('u2:GND', 's1:N');
  b.w('u1:OUT', 'm1:VA').w('u1:GND', 'm1:COM').w('u2:OUT', 'm2:VA').w('u2:GND', 'm2:COM');
  b.w('u1:OUT', 'r1:A').w('r1:B', 'u1:GND').w('u2:OUT', 'r2:A').w('r2:B', 'u2:GND');
  return b.done();
});

tpl('555-tone', { title: '555 tone', cat: 'Semiconductors', level: 'Intermediate', board: null,
  desc: 'A 555 in astable mode (1 kΩ, 10 kΩ, 100 nF) sings at about 690 Hz through a piezo. f = 1.44 / ((R1 + 2·R2)·C).' }, () => {
  const b = TB().bb();
  b.supply('bat', 'battery_9v');
  b.at('u1', 'ic_555', 'bb:f20');
  // row f cols 20–23: GND, TRIG, OUT, RESET   row e cols 20–23: VCC, DIS, THR, CTRL
  b.w('bb:j20', 'bb:BN19').w('bb:a20', 'bb:TP19');             // GND, VCC
  b.w('bb:j23', 'bb:BP23').w('bb:BP33', 'bb:TP33');            // RESET held high
  b.at('r1', 'resistor', 'bb:b21', { r: '1k' }, 2);            // R1: DIS (col21) ← col17
  b.w('bb:c17', 'bb:TP17');                                    //   …from VCC
  b.at('r2', 'resistor', 'bb:d21', { r: '10k' });              // R2: DIS → col25
  b.w('bb:e25', 'bb:d22');                                     //   …to THR
  b.w('bb:c22', 'bb:g21');                                     // THR ↔ TRIG
  b.at('c1', 'capacitor', 'bb:i26', { c: '100n' });            // timing cap col26 → col27
  b.w('bb:h21', 'bb:h26').w('bb:j27', 'bb:BN27');
  b.at('bz', 'buzzer', 'bb:g30', { kind: 'passive' });         // + col30, − col32
  b.w('bb:h22', 'bb:h30').w('bb:j32', 'bb:BN31').w('bb:BN37', 'bb:TN37');
  b.part('sc', 'oscilloscope', 460, 300, { tdiv: '1m', vdiv: '2' });
  b.w('bb:i30', 'sc:CH1').w('bb:BN43', 'sc:GND').w('bb:i21', 'sc:CH2');
  return b.done();
});

tpl('gate-lab', { title: 'Gate lab', cat: 'Logic', level: 'Beginner', board: null,
  desc: 'Two buttons drive AND, XOR and NOT gates. Fill in the truth table by pressing A and B.' }, () => {
  const b = TB();
  b.part('ps', 'dc_supply', -60, 300, { v: '5' });
  b.part('ba', 'button2', 40, 300);
  b.part('bb2', 'button2', 40, 360);
  b.part('ra', 'resistor', 100, 300, { r: '10k' });
  b.part('rb', 'resistor', 100, 360, { r: '10k' });
  b.part('g1', 'gate_and', 200, 220);
  b.part('g2', 'gate_xor', 200, 320);
  b.part('g3', 'gate_not', 200, 420);
  b.part('n1', 'note', 40, 250, { text: 'A (top) and B buttons' });
  const out = [['g1', 340, 180, 'red'], ['g2', 340, 280, 'green'], ['g3', 340, 380, 'blue']];
  b.w('ps:P', 'ba:A').w('ps:P', 'bb2:A').w('ba:B', 'ra:A').w('ra:B', 'ps:N').w('bb2:B', 'rb:A').w('rb:B', 'ps:N');
  for (const g of ['g1', 'g2', 'g3']) b.w(g + ':VCC', 'ps:P').w(g + ':GND', 'ps:N').w(g + ':A', 'ba:B');
  b.w('g1:B', 'bb2:B').w('g2:B', 'bb2:B');
  out.forEach(([g, x, y, c], i) => {
    b.part('r' + i, 'resistor', x, y, { r: '330' }).part('d' + i, 'led', x + 60, y, { color: c });
    b.w(g + ':Y', 'r' + i + ':A').w('r' + i + ':B', 'd' + i + ':A').w('d' + i + ':K', 'ps:N');
  });
  return b.done();
});

tpl('flipflop-lab', { title: 'Flip-flop lab', cat: 'Logic', level: 'Beginner', board: null,
  desc: 'A 1 Hz clock, two D flip-flops in a chain, a multiplexer and three LEDs. Hold D, then flip SELECT.' }, () => {
  const b = TB();
  b.part('ps', 'dc_supply', -80, 320, { v: '5' });
  b.part('clk', 'clock', 0, 140, { f: '1' });
  b.part('bd', 'button2', 0, 260);
  b.part('rd', 'resistor', 60, 260, { r: '10k' });
  b.part('bs', 'slide_switch', 0, 380);
  b.part('f1', 'dff', 160, 160);
  b.part('f2', 'dff', 260, 160);
  b.part('mx', 'mux2', 220, 300);
  b.part('n', 'note', 0, 410, { text: 'Button = D input, slide = SELECT' });
  b.w('ps:P', 'bd:A').w('bd:B', 'rd:A').w('rd:B', 'ps:N').w('clk:GND', 'ps:N');
  b.w('bs:R', 'ps:P').w('bs:L', 'ps:N');
  for (const g of ['f1', 'f2', 'mx']) b.w(g + ':VCC', 'ps:P').w(g + ':GND', 'ps:N');
  b.w('bd:B', 'f1:D').w('clk:OUT', 'f1:CLK').w('clk:OUT', 'f2:CLK').w('f1:Q', 'f2:D');
  b.w('f1:Q', 'mx:A').w('f2:Q', 'mx:B').w('bs:C', 'mx:S');
  [['f1:Q', 380, 120, 'red'], ['f2:Q', 380, 200, 'green'], ['mx:Y', 380, 280, 'yellow']].forEach(([src, x, y, c], i) => {
    b.part('r' + i, 'resistor', x, y, { r: '330' }).part('d' + i, 'led', x + 60, y, { color: c });
    b.w(src, 'r' + i + ':A').w('r' + i + ':B', 'd' + i + ':A').w('d' + i + ':K', 'ps:N');
  });
  return b.done();
});

tpl('binary-counter', { title: 'Binary counter', cat: 'Logic', level: 'Advanced', board: null,
  desc: 'Two 74HC74 chips (four D flip-flops) wired as a ripple counter count 0–15 on four LEDs.' }, () => {
  const b = TB();
  b.part('ps', 'dc_supply', -100, 320, { v: '5' });
  b.part('clk', 'clock', -20, 160, { f: '4' });
  b.part('u1', 'ic_74hc74', 80, 220);
  b.part('u2', 'ic_74hc74', 240, 220);
  const V = 'ps:P', G = 'ps:N';
  b.w('clk:GND', G);
  for (const u of ['u1', 'u2']) {
    b.w(u + ':VCC', V).w(u + ':GND', G);
    for (const k of ['1', '2']) b.w(`${u}:${k}CLR`, V).w(`${u}:${k}PRE`, V).w(`${u}:${k}NQ`, `${u}:${k}D`); // each FF toggles
  }
  // Ripple: each stage clocks on the previous stage's Q-bar rising (= Q falling).
  b.w('clk:OUT', 'u1:1CLK').w('u1:1NQ', 'u1:2CLK').w('u1:2NQ', 'u2:1CLK').w('u2:1NQ', 'u2:2CLK');
  ['u1:1Q', 'u1:2Q', 'u2:1Q', 'u2:2Q'].forEach((q, i) => {
    const x = 420 + (3 - i) * 40;
    b.part('r' + i, 'resistor', x, 150, { r: '330' }, 1).part('d' + i, 'led', x, 230, { color: 'red' });
    b.w(q, 'r' + i + ':A').w('r' + i + ':B', 'd' + i + ':A').w('d' + i + ':K', G);
  });
  b.part('n', 'note', 420, 120, { text: 'bit3  bit2  bit1  bit0' });
  return b.done();
});

tpl('decade-chaser', { title: 'Decade chaser', cat: 'Logic', level: 'Intermediate', board: null,
  desc: 'A 555 clocks a CD4017 decade counter; ten LEDs light one after another.' }, () => {
  const b = TB();
  b.part('ps', 'dc_supply', -60, 380, { v: '9' });
  b.part('t', 'ic_555', 40, 220);
  b.part('r1', 'resistor', 20, 150, { r: '10k' });
  b.part('r2', 'resistor', 20, 120, { r: '33k' });
  b.part('c1', 'electrolytic', 20, 330, { c: '10u' });
  b.part('u', 'ic_cd4017', 200, 220);
  b.part('rl', 'resistor', 300, 380, { r: '470' });
  const V = 'ps:P', G = 'ps:N';
  b.w('t:VCC', V).w('t:GND', G).w('t:RESET', V).w('r1:A', V).w('r1:B', 't:DIS').w('t:DIS', 'r2:A').w('r2:B', 't:THR').w('t:THR', 't:TRIG');
  b.w('t:TRIG', 'c1:P').w('c1:N', G);
  b.w('u:VCC', V).w('u:GND', G).w('u:EN', G).w('u:RST', G).w('t:OUT', 'u:CLK');
  const cols = ['red', 'orange', 'yellow', 'green', 'blue', 'white', 'red', 'orange', 'yellow', 'green'];
  for (let i = 0; i < 10; i++) {
    b.part('d' + i, 'led', 200 + i * 20, 120, { color: cols[i] }, 0);
    b.w('u:Q' + i, 'd' + i + ':A').w('d' + i + ':K', 'rl:A');
  }
  b.w('rl:B', G);
  return b.done();
});

tpl('switch-shifter', { title: 'Switch shifter', cat: 'Logic', level: 'Intermediate', board: null,
  desc: 'A 74HC165 loads eight DIP switches in parallel, then shifts them out one bit per clock to an LED.' }, () => {
  const b = TB();
  b.part('ps', 'dc_supply', -60, 420, { v: '5' });
  b.part('u', 'ic_74hc165', 160, 260);
  b.part('dip', 'dip_switch', 140, 120);
  b.part('clk', 'clock', 40, 320, { f: '1' });
  b.part('ld', 'button2', 40, 440);
  b.part('rld', 'resistor', 100, 440, { r: '10k' });
  b.part('n', 'note', 40, 470, { text: 'Hold LOAD to copy the switches' });
  const V = 'ps:P', G = 'ps:N';
  b.state('dip', { sw0: true, sw2: true, sw3: true, sw6: true });
  b.state('u', { sr: 0b10110010 });
  b.w('u:VCC', V).w('u:GND', G).w('u:CLKINH', G).w('u:SER', G).w('clk:GND', G).w('clk:OUT', 'u:CLK');
  // SH/LD: pulled high (shift); pressing LOAD pulls it low (parallel load).
  b.w('rld:A', V).w('rld:B', 'u:SHLD').w('ld:A', 'u:SHLD').w('ld:B', G);
  'ABCDEFGH'.split('').forEach((c, i) => {
    b.part('rp' + i, 'resistor', 300 + i * 0, 90 + i * 0, { r: '10k' });
    b.w('dip:A' + (i + 1), V).w('dip:B' + (i + 1), 'u:' + c).w('u:' + c, 'rp' + i + ':A').w('rp' + i + ':B', G);
  });
  // tidy the pulldown resistors into a column
  b.part('r1', 'resistor', 360, 260, { r: '330' }).part('d1', 'led', 420, 260, { color: 'green' });
  b.w('u:QH', 'r1:A').w('r1:B', 'd1:A').w('d1:K', G);
  const out = b.done();
  out.parts.filter(p => /^rp\d$/.test(p.id)).forEach((p, i) => { p.x = 300; p.y = 60 + i * 20; });
  return out;
});

/* ===================== ESP32 starters ===================== */

const ESP_BLINK = `
// Blink the ESP32's on-board LED (GPIO 2).
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(115200);
  Serial.println("Hello from ESPSIM!");
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
`;
tpl('esp32-blink', { title: 'ESP32 blink', cat: 'ESP32', level: 'Beginner', board: 'esp32_devkit',
  desc: 'The classic first sketch: the on-board LED on GPIO 2 blinks every half second.' }, () =>
  TB().part('esp', 'esp32_devkit', 100, 100).code('esp', ESP_BLINK).done());

tpl('esp32-led', { title: 'External LED', cat: 'ESP32', level: 'Beginner', board: 'esp32_devkit',
  desc: 'GPIO 4 → 220 Ω → LED → GND on a breadboard.' }, () => {
  const b = TB().bb();
  b.part('esp', 'esp32_devkit', 120, 300);
  b.at('r1', 'resistor', 'bb:c20', { r: '220' });
  b.at('d1', 'led', 'bb:c24', { color: 'red' });
  b.w('esp:D4', 'bb:a20').w('bb:a25', 'bb:TN25').w('esp:GND', 'bb:TN23');
  b.code('esp', `
const int LED = 4;

void setup() {
  pinMode(LED, OUTPUT);
}

void loop() {
  digitalWrite(LED, HIGH);
  delay(1000);
  digitalWrite(LED, LOW);
  delay(1000);
}
`);
  return b.done();
});

tpl('esp32-button', { title: 'Button and LED', cat: 'ESP32', level: 'Beginner', board: 'esp32_devkit',
  desc: 'A pushbutton on GPIO 15 with the internal pull-up turns an LED on GPIO 4 on and off.' }, () => {
  const b = TB().bb();
  b.part('esp', 'esp32_devkit', 120, 300);
  b.at('btn', 'button', 'bb:e10');
  b.at('r1', 'resistor', 'bb:c20', { r: '220' });
  b.at('d1', 'led', 'bb:c24', { color: 'green' });
  b.w('esp:D15', 'bb:a10').w('bb:a12', 'bb:TN12').w('esp:D4', 'bb:a20').w('bb:a25', 'bb:TN25').w('esp:GND', 'bb:TN30');
  b.code('esp', `
const int BUTTON = 15;   // other side of the button goes to GND
const int LED = 4;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);  // reads HIGH until pressed
  pinMode(LED, OUTPUT);
  Serial.begin(115200);
}

void loop() {
  bool pressed = digitalRead(BUTTON) == LOW;
  digitalWrite(LED, pressed ? HIGH : LOW);
  static bool last = false;
  if (pressed != last) {
    Serial.println(pressed ? "pressed" : "released");
    last = pressed;
  }
  delay(10);
}
`);
  return b.done();
});

tpl('esp32-fade', { title: 'Fade with PWM', cat: 'ESP32', level: 'Beginner', board: 'esp32_devkit',
  desc: 'The ESP32 LEDC peripheral fades an LED smoothly up and down.' }, () => {
  const b = TB().bb();
  b.part('esp', 'esp32_devkit', 120, 300);
  b.at('r1', 'resistor', 'bb:c20', { r: '220' });
  b.at('d1', 'led', 'bb:c24', { color: 'blue' });
  b.w('esp:D18', 'bb:a20').w('bb:a25', 'bb:TN25').w('esp:GND', 'bb:TN23');
  b.code('esp', `
const int LED = 18;

void setup() {
  // ESP32 core 3.x: attach a PWM channel at 5 kHz, 8-bit resolution
  ledcAttach(LED, 5000, 8);
}

void loop() {
  for (int d = 0; d <= 255; d += 5) { ledcWrite(LED, d); delay(20); }
  for (int d = 255; d >= 0; d -= 5) { ledcWrite(LED, d); delay(20); }
}
`);
  return b.done();
});

tpl('esp32-pot', { title: 'Potentiometer dimmer', cat: 'ESP32', level: 'Beginner', board: 'esp32_devkit',
  desc: 'A pot on GPIO 34 (ADC) sets the LED brightness and prints the reading. Open the plotter.' }, () => {
  const b = TB().bb();
  b.part('esp', 'esp32_devkit', 120, 300);
  b.at('pot', 'pot', 'bb:e8');
  b.at('r1', 'resistor', 'bb:c20', { r: '220' });
  b.at('d1', 'led', 'bb:c24', { color: 'yellow' });
  b.w('esp:3V3', 'bb:a8').w('esp:D34', 'bb:a9').w('esp:GND', 'bb:a10');
  b.w('esp:D18', 'bb:a20').w('bb:a25', 'bb:TN25').w('esp:GND_2', 'bb:TN23');
  b.code('esp', `
const int POT = 34;   // ADC1 pin: works with Wi-Fi on
const int LED = 18;

void setup() {
  Serial.begin(115200);
  ledcAttach(LED, 5000, 12);  // 12-bit PWM to match the 12-bit ADC
}

void loop() {
  int raw = analogRead(POT);            // 0..4095
  float volts = raw * 3.3 / 4095.0;
  ledcWrite(LED, raw);
  Serial.print("raw:");
  Serial.print(raw);
  Serial.print(" volts:");
  Serial.println(volts);
  delay(100);
}
`);
  return b.done();
});

tpl('esp32-traffic', { title: 'Traffic light', cat: 'ESP32', level: 'Beginner', board: 'esp32_devkit',
  desc: 'Red, amber and green LEDs on GPIO 16, 17 and 5 run a traffic-light sequence.' }, () => {
  const b = TB().bb();
  b.part('esp', 'esp32_devkit', 120, 300);
  [['red', 16, 'RX2', 20], ['yellow', 17, 'TX2', 30], ['green', 5, 'D5', 40]].forEach(([c, g, lbl, col], i) => {
    b.at('r' + i, 'resistor', `bb:c${col}`, { r: '220' });
    b.at('d' + i, 'led', `bb:c${col + 4}`, { color: c });
    b.w('esp:' + lbl, `bb:a${col}`).w(`bb:a${col + 5}`, `bb:TN${col + 5}`);
  });
  b.w('esp:GND', 'bb:TN50');
  b.code('esp', `
const int RED = 16, AMBER = 17, GREEN = 5;

void light(int r, int a, int g, int ms) {
  digitalWrite(RED, r);
  digitalWrite(AMBER, a);
  digitalWrite(GREEN, g);
  delay(ms);
}

void setup() {
  pinMode(RED, OUTPUT);
  pinMode(AMBER, OUTPUT);
  pinMode(GREEN, OUTPUT);
}

void loop() {
  light(HIGH, LOW, LOW, 3000);   // stop
  light(HIGH, HIGH, LOW, 1000);  // get ready
  light(LOW, LOW, HIGH, 3000);   // go
  light(LOW, HIGH, LOW, 1000);   // slow down
}
`);
  return b.done();
});

tpl('esp32-servo', { title: 'Servo sweep', cat: 'ESP32', level: 'Beginner', board: 'esp32_devkit',
  desc: 'An SG90 servo on GPIO 13, powered from VIN (5 V), sweeps 0–180°.' }, () => {
  const b = TB();
  b.part('esp', 'esp32_devkit', 100, 140);
  b.part('sv', 'servo', 380, 120);
  b.w('esp:D13', 'sv:SIG').w('esp:VIN', 'sv:V+').w('esp:GND', 'sv:GND');
  b.code('esp', `
#include <ESP32Servo.h>
Servo servo;

void setup() {
  servo.attach(13);
}

void loop() {
  for (int a = 0; a <= 180; a += 2) { servo.write(a); delay(15); }
  for (int a = 180; a >= 0; a -= 2) { servo.write(a); delay(15); }
}
`);
  return b.done();
});

tpl('esp32-lcd', { title: 'LCD 16×2 counter', cat: 'Displays', level: 'Beginner', board: 'esp32_devkit',
  desc: 'An I²C LCD (SDA 21, SCL 22) shows a greeting and a running counter.' }, () => {
  const b = TB();
  b.part('esp', 'esp32_devkit', 100, 200);
  b.part('lcd', 'lcd_i2c', 420, 160);
  b.w('esp:GND', 'lcd:GND').w('esp:VIN', 'lcd:VCC').w('esp:D21', 'lcd:SDA').w('esp:D22', 'lcd:SCL');
  b.code('esp', `
#include <LiquidCrystal_I2C.h>
LiquidCrystal_I2C lcd(0x27, 16, 2);
int count = 0;

void setup() {
  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0);
  lcd.print("Hello, ESPSIM!");
}

void loop() {
  lcd.setCursor(0, 1);
  lcd.print("Count: ");
  lcd.print(count++);
  delay(1000);
}
`);
  return b.done();
});

tpl('esp32-oled', { title: 'OLED graphics', cat: 'Displays', level: 'Intermediate', board: 'esp32_devkit',
  desc: 'An SSD1306 OLED shows text, shapes and a bouncing ball.' }, () => {
  const b = TB();
  b.part('esp', 'esp32_devkit', 100, 200);
  b.part('oled', 'oled', 440, 160);
  b.w('esp:GND', 'oled:GND').w('esp:3V3', 'oled:VCC').w('esp:D22', 'oled:SCL').w('esp:D21', 'oled:SDA');
  b.code('esp', `
#include <Adafruit_SSD1306.h>
Adafruit_SSD1306 display(128, 64, &Wire, -1);
int x = 10, y = 30, dx = 3, dy = 2;

void setup() {
  Serial.begin(115200);
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("OLED not found - check wiring");
    while (true) delay(100);
  }
}

void loop() {
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(0, 0);
  display.println("ESPSIM OLED");
  display.drawRect(0, 12, 128, 52, SSD1306_WHITE);
  display.fillCircle(x, y, 4, SSD1306_WHITE);
  display.display();
  x += dx; y += dy;
  if (x < 5 || x > 122) dx = -dx;
  if (y < 17 || y > 58) dy = -dy;
  delay(30);
}
`);
  return b.done();
});

tpl('esp32-neopixel', { title: 'NeoPixel rainbow', cat: 'Displays', level: 'Beginner', board: 'esp32_devkit',
  desc: 'A 12-LED ring on GPIO 5 runs a rainbow.' }, () => {
  const b = TB();
  b.part('esp', 'esp32_devkit', 100, 200);
  b.part('ring', 'neopixel_ring', 420, 180);
  b.w('esp:GND', 'ring:GND').w('esp:VIN', 'ring:VCC').w('esp:D5', 'ring:DIN');
  b.code('esp', `
#include <Adafruit_NeoPixel.h>
#define PIN 5
#define COUNT 12
Adafruit_NeoPixel ring(COUNT, PIN, NEO_GRB + NEO_KHZ800);
long hue = 0;

void setup() {
  ring.begin();
  ring.setBrightness(80);
}

void loop() {
  for (int i = 0; i < COUNT; i++) {
    ring.setPixelColor(i, ring.ColorHSV(hue + i * 65536L / COUNT));
  }
  ring.show();
  hue += 512;
  delay(20);
}
`);
  return b.done();
});

tpl('esp32-dht', { title: 'Weather station (DHT22)', cat: 'Sensors', level: 'Beginner', board: 'esp32_devkit',
  desc: 'Reads temperature and humidity from a DHT22 on GPIO 4. Change the readings in the inspector.' }, () => {
  const b = TB().bb();
  b.part('esp', 'esp32_devkit', 120, 300);
  b.at('dht', 'dht22', 'bb:a20');                     // VCC a20, DATA a21, NC a22, GND a23
  b.at('rpu', 'resistor', 'bb:c17', { r: '10k' });    // pull-up 3V3 rail col17 → col21
  b.w('bb:b17', 'bb:TP17').w('esp:3V3', 'bb:TP15').w('bb:b20', 'bb:TP20').w('bb:b23', 'bb:TN23').w('esp:GND', 'bb:TN25');
  b.w('esp:D4', 'bb:e21');
  b.code('esp', `
#include <DHT.h>
DHT dht(4, DHT22);

void setup() {
  Serial.begin(115200);
  dht.begin();
}

void loop() {
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  if (isnan(t) || isnan(h)) {
    Serial.println("Failed to read from DHT sensor!");
  } else {
    Serial.printf("Temperature: %.1f C  Humidity: %.0f %%\\n", t, h);
  }
  delay(2000);
}
`);
  return b.done();
});

tpl('esp32-ultrasonic', { title: 'Ultrasonic distance', cat: 'Sensors', level: 'Beginner', board: 'esp32_devkit',
  desc: 'HC-SR04 on 5 V; a 1k/2k divider brings ECHO down to 3.3 V. LED lights when something is closer than 20 cm.' }, () => {
  const b = TB().bb();
  b.part('esp', 'esp32_devkit', 120, 300);
  b.at('us', 'hcsr04', 'bb:a30');
  b.state('us', { cm: 12 });                     // VCC a30, TRIG a31, ECHO a32, GND a33
  b.at('rd1', 'resistor', 'bb:e32', { r: '1k' }, 1);  // ECHO → divider mid (row j? vertical)
  b.w('esp:VIN', 'bb:TP29').w('bb:b30', 'bb:TP30').w('bb:b33', 'bb:TN33').w('esp:GND', 'bb:TN40');
  b.at('rd2', 'resistor', 'bb:i32', { r: '2k' }, 0);  // mid col32 → col36
  b.w('bb:j36', 'bb:BN36').w('bb:BN41', 'bb:TN41');
  b.w('esp:D5', 'bb:c31').w('esp:D18', 'bb:h32');
  b.at('r1', 'resistor', 'bb:c45', { r: '220' }).at('d1', 'led', 'bb:c49', { color: 'red' });
  b.w('esp:D4', 'bb:a45').w('bb:a50', 'bb:TN50');
  b.code('esp', `
const int TRIG = 5, ECHO = 18, LED = 4;

void setup() {
  Serial.begin(115200);
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  pinMode(LED, OUTPUT);
}

void loop() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  long us = pulseIn(ECHO, HIGH, 30000);
  float cm = us / 58.0;
  Serial.print("Distance: ");
  Serial.print(cm);
  Serial.println(" cm");
  digitalWrite(LED, (us > 0 && cm < 20) ? HIGH : LOW);
  delay(200);
}
`);
  return b.done();
});

tpl('esp32-ldr', { title: 'Night light (LDR)', cat: 'Sensors', level: 'Beginner', board: 'esp32_devkit',
  desc: 'A photoresistor divider on GPIO 35 turns the LED on when it gets dark.' }, () => {
  const b = TB().bb();
  b.part('esp', 'esp32_devkit', 120, 300);
  b.at('ldr', 'ldr', 'bb:c10');                       // col10, col11
  b.at('rf', 'resistor', 'bb:e11', { r: '10k' }, 1);  // col11 down to bottom half
  b.w('esp:3V3', 'bb:a10').w('bb:j11', 'bb:BN11').w('bb:BN30', 'bb:TN30').w('esp:GND', 'bb:TN34').w('esp:D35', 'bb:a11');
  b.at('r1', 'resistor', 'bb:c20', { r: '220' }).at('d1', 'led', 'bb:c24', { color: 'white' });
  b.w('esp:D4', 'bb:a20').w('bb:a25', 'bb:TN25');
  b.code('esp', `
const int LDR = 35, LED = 4;
const int DARK = 1200;    // adjust after watching the readings

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
}

void loop() {
  int light = analogRead(LDR);   // bright = high value with this divider
  Serial.println(light);
  digitalWrite(LED, light < DARK ? HIGH : LOW);
  delay(200);
}
`);
  return b.done();
});

tpl('esp32-melody', { title: 'Buzzer melody', cat: 'Sound', level: 'Beginner', board: 'esp32_devkit',
  desc: 'A passive piezo on GPIO 25 plays a short tune with tone().' }, () => {
  const b = TB();
  b.part('esp', 'esp32_devkit', 100, 200);
  b.part('bz', 'buzzer', 400, 160, { kind: 'passive' });
  b.w('esp:D25', 'bz:P').w('esp:GND', 'bz:N');
  b.code('esp', `
const int BUZZER = 25;
int notes[] = {262, 294, 330, 349, 392, 440, 494, 523};
int beats[] = {1, 1, 1, 1, 1, 1, 1, 2};

void setup() { }

void loop() {
  for (int i = 0; i < 8; i++) {
    tone(BUZZER, notes[i]);
    delay(250 * beats[i]);
    noTone(BUZZER);
    delay(50);
  }
  delay(1000);
}
`);
  return b.done();
});

tpl('esp32-webserver', { title: 'Wi-Fi web server', cat: 'Wi-Fi', level: 'Intermediate', board: 'esp32_devkit',
  desc: 'The ESP32 joins a simulated network and serves a page with ON/OFF buttons for an LED. Open the Browser tab.' }, () => {
  const b = TB().bb();
  b.part('esp', 'esp32_devkit', 120, 300);
  b.at('r1', 'resistor', 'bb:c20', { r: '220' }).at('d1', 'led', 'bb:c24', { color: 'green' });
  b.w('esp:D4', 'bb:a20').w('bb:a25', 'bb:TN25').w('esp:GND', 'bb:TN23');
  b.code('esp', `
#include <WiFi.h>
#include <WebServer.h>

const char* ssid = "ESPSIM-Network";   // simulated network
const char* password = "";
WebServer server(80);
const int LED = 4;
bool ledOn = false;

void sendPage() {
  String html = "<h1>ESP32 LED</h1>";
  html += "<p>The LED is ";
  html += ledOn ? "ON" : "OFF";
  html += "</p><p><a href='/on'>Turn ON</a> | <a href='/off'>Turn OFF</a></p>";
  server.send(200, "text/html", html);
}

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  WiFi.begin(ssid, password);
  Serial.print("Connecting");
  while (WiFi.status() != WL_CONNECTED) {
    delay(250);
    Serial.print(".");
  }
  Serial.println();
  Serial.print("Open http://");
  Serial.println(WiFi.localIP());
  server.on("/", sendPage);
  server.on("/on", []() { ledOn = true; digitalWrite(LED, HIGH); sendPage(); });
  server.on("/off", []() { ledOn = false; digitalWrite(LED, LOW); sendPage(); });
  server.begin();
}

void loop() {
  server.handleClient();
  delay(2);
}
`);
  return b.done();
});

tpl('esp32-keypad', { title: 'Keypad PIN lock', cat: 'Inputs', level: 'Intermediate', board: 'esp32_devkit',
  desc: 'A 4×4 keypad; enter 1234# to light the green LED. Keys are scanned electrically, the way the library does it on hardware.' }, () => {
  const b = TB();
  b.part('esp', 'esp32_devkit', 100, 260);
  b.part('kp', 'keypad', 420, 200);
  b.part('r1', 'resistor', 420, 300, { r: '220' }).part('d1', 'led', 480, 300, { color: 'green' });
  const rows = ['D13', 'D12', 'D14', 'D27'], cols = ['D26', 'D25', 'D33', 'D32'];
  rows.forEach((p, i) => b.w('esp:' + p, 'kp:R' + (i + 1)));
  cols.forEach((p, i) => b.w('esp:' + p, 'kp:C' + (i + 1)));
  b.w('esp:D2', 'r1:A').w('r1:B', 'd1:A').w('d1:K', 'esp:GND_2');
  b.code('esp', `
#include <Keypad.h>
const byte ROWS = 4, COLS = 4;
char keys[ROWS][COLS] = {
  {'1','2','3','A'},
  {'4','5','6','B'},
  {'7','8','9','C'},
  {'*','0','#','D'}
};
byte rowPins[ROWS] = {13, 12, 14, 27};
byte colPins[COLS] = {26, 25, 33, 32};
Keypad keypad = Keypad(makeKeymap(keys), rowPins, colPins, ROWS, COLS);
String entered = "";
const int LED = 2;

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  Serial.println("Enter PIN then #");
}

void loop() {
  char key = keypad.getKey();
  if (key) {
    Serial.print(key);
    if (key == '#') {
      Serial.println();
      bool ok = entered == "1234";
      Serial.println(ok ? "Unlocked" : "Wrong PIN");
      digitalWrite(LED, ok ? HIGH : LOW);
      entered = "";
    } else if (key == '*') {
      entered = "";
      digitalWrite(LED, LOW);
    } else {
      entered += key;
    }
  }
  delay(20);
}
`);
  return b.done();
});

tpl('esp32-pir-relay', { title: 'Motion lamp (PIR + relay)', cat: 'Sensors', level: 'Intermediate', board: 'esp32_devkit',
  desc: 'A PIR sensor triggers a relay that switches a 12 V lamp for 5 seconds. Click the PIR to wave.' }, () => {
  const b = TB();
  b.part('esp', 'esp32_devkit', 80, 300);
  b.part('pir', 'pir', 380, 240);
  b.part('rl', 'relay', 380, 420);
  b.part('ad', 'adapter_12v', 520, 420, { v: '12' });
  b.part('lamp', 'lamp', 520, 260, { v: '12', w: '3' });
  b.w('esp:VIN', 'pir:VCC').w('esp:GND', 'pir:GND').w('esp:D27', 'pir:OUT');
  b.w('esp:VIN', 'rl:VCC').w('esp:GND_2', 'rl:GND').w('esp:D26', 'rl:IN');
  b.w('ad:P', 'rl:COM').w('rl:NO', 'lamp:A').w('lamp:B', 'ad:N');
  b.code('esp', `
const int PIR = 27, RELAY = 26;
unsigned long lastMotion = 0;

void setup() {
  Serial.begin(115200);
  pinMode(PIR, INPUT);
  pinMode(RELAY, OUTPUT);
}

void loop() {
  if (digitalRead(PIR) == HIGH) {
    if (millis() - lastMotion > 5000) Serial.println("Motion!");
    lastMotion = millis();
  }
  digitalWrite(RELAY, (millis() - lastMotion < 5000 && lastMotion > 0) ? HIGH : LOW);
  delay(50);
}
`);
  return b.done();
});

tpl('esp32-touch', { title: 'Capacitive touch', cat: 'Inputs', level: 'Beginner', board: 'esp32_devkit',
  desc: 'touchRead() on T0 (GPIO 4). Hold the pad to light the on-board LED.' }, () => {
  const b = TB();
  b.part('esp', 'esp32_devkit', 100, 200);
  b.part('pad', 'touch_pad', 400, 180);
  b.w('esp:D4', 'pad:P');
  b.code('esp', `
const int THRESHOLD = 40;

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  int v = touchRead(T0);   // lower value = touched
  Serial.println(v);
  digitalWrite(LED_BUILTIN, v < THRESHOLD ? HIGH : LOW);
  delay(100);
}
`);
  return b.done();
});

tpl('esp32-prefs', { title: 'Boot counter (Preferences)', cat: 'ESP32', level: 'Intermediate', board: 'esp32_devkit',
  desc: 'Stores a counter in flash with Preferences. Stop and Run again: the count survives, as it does after a hardware reset.' }, () =>
  TB().part('esp', 'esp32_devkit', 100, 200).code('esp', `
#include <Preferences.h>
Preferences prefs;

void setup() {
  Serial.begin(115200);
  prefs.begin("app", false);
  int boots = prefs.getInt("boots", 0) + 1;
  prefs.putInt("boots", boots);
  prefs.end();
  Serial.printf("This board has started %d times.\\n", boots);
}

void loop() { }
`).done());

tpl('esp32-joystick', { title: 'Joystick plotter', cat: 'Inputs', level: 'Beginner', board: 'esp32_devkit',
  desc: 'Two analog axes on GPIO 32/33 and the switch on GPIO 25. Open the Serial plotter.' }, () => {
  const b = TB();
  b.part('esp', 'esp32_devkit', 100, 220);
  b.part('js', 'joystick', 420, 200);
  b.w('esp:GND', 'js:GND').w('esp:3V3', 'js:VCC').w('esp:D32', 'js:VRX').w('esp:D33', 'js:VRY').w('esp:D25', 'js:SW');
  b.code('esp', `
void setup() {
  Serial.begin(115200);
  pinMode(25, INPUT_PULLUP);
}

void loop() {
  int x = analogRead(32), y = analogRead(33);
  bool pressed = digitalRead(25) == LOW;
  Serial.printf("x:%d y:%d button:%d\\n", x, y, pressed ? 4095 : 0);
  delay(50);
}
`);
  return b.done();
});

tpl('esp32-bmp280', { title: 'Altimeter (BMP280 + LCD)', cat: 'Sensors', level: 'Intermediate', board: 'esp32_devkit',
  desc: 'BMP280 pressure sensor and an LCD share the I²C bus. Change the pressure to "climb".' }, () => {
  const b = TB();
  b.part('esp', 'esp32_devkit', 80, 260);
  b.part('bmp', 'bmp280', 400, 200);
  b.part('lcd', 'lcd_i2c', 420, 380);
  b.w('esp:3V3', 'bmp:VCC').w('esp:GND', 'bmp:GND').w('esp:D22', 'bmp:SCL').w('esp:D21', 'bmp:SDA');
  b.w('esp:VIN', 'lcd:VCC').w('esp:GND_2', 'lcd:GND').w('esp:D22', 'lcd:SCL').w('esp:D21', 'lcd:SDA');
  b.code('esp', `
#include <Adafruit_BMP280.h>
#include <LiquidCrystal_I2C.h>
Adafruit_BMP280 bmp;
LiquidCrystal_I2C lcd(0x27, 16, 2);

void setup() {
  lcd.init();
  lcd.backlight();
  if (!bmp.begin(0x76)) {
    lcd.print("No BMP280!");
    while (true) delay(100);
  }
}

void loop() {
  lcd.setCursor(0, 0);
  lcd.printf("%.1f hPa  %.1fC ", bmp.readPressure() / 100.0, bmp.readTemperature());
  lcd.setCursor(0, 1);
  lcd.printf("Alt: %.0f m      ", bmp.readAltitude(1013.25));
  delay(500);
}
`);
  return b.done();
});

tpl('esp32-rgb', { title: 'RGB colour cycle', cat: 'ESP32', level: 'Beginner', board: 'esp32_devkit',
  desc: 'A common-cathode RGB LED on three PWM pins (each through 220 Ω) cycles through colours.' }, () => {
  const b = TB();
  b.part('esp', 'esp32_devkit', 80, 240);
  b.part('led', 'rgb_led', 420, 140);
  b.part('rr', 'resistor', 380, 200, { r: '220' }).part('rg', 'resistor', 380, 230, { r: '220' }).part('rb', 'resistor', 380, 260, { r: '220' });
  b.w('esp:D25', 'rr:A').w('rr:B', 'led:R').w('esp:D26', 'rg:A').w('rg:B', 'led:G').w('esp:D27', 'rb:A').w('rb:B', 'led:B').w('led:K', 'esp:GND');
  b.code('esp', `
const int R = 25, G = 26, B = 27;

void setColor(int r, int g, int b) {
  analogWrite(R, r);
  analogWrite(G, g);
  analogWrite(B, b);
}

void setup() { }

void loop() {
  setColor(255, 0, 0);   delay(700);
  setColor(0, 255, 0);   delay(700);
  setColor(0, 0, 255);   delay(700);
  setColor(255, 180, 0); delay(700);
  setColor(160, 0, 255); delay(700);
}
`);
  return b.done();
});

tpl('esp32-c3-blink', { title: 'ESP32-C3 blink', cat: 'ESP32', level: 'Beginner', board: 'esp32_c3',
  desc: 'The C3 SuperMini\'s LED is on GPIO 8 and lights when the pin is LOW.' }, () =>
  TB().part('c3', 'esp32_c3', 100, 200).code('c3', `
void setup() {
  pinMode(8, OUTPUT);
}

void loop() {
  digitalWrite(8, LOW);   // active-low LED: LOW = on
  delay(300);
  digitalWrite(8, HIGH);
  delay(300);
}
`).done());

/* ===================== Arduino / Pico / STM32 ===================== */

tpl('uno-blink', { title: 'Uno blink', cat: 'Arduino', level: 'Beginner', board: 'arduino_uno',
  desc: 'Pin 13\'s on-board "L" LED blinks.' }, () =>
  TB().part('uno', 'arduino_uno', 120, 160).code('uno', `
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(1000);
  digitalWrite(LED_BUILTIN, LOW);
  delay(1000);
}
`).done());

tpl('uno-interrupt', { title: 'Interrupt counter', cat: 'Arduino', level: 'Intermediate', board: 'arduino_uno',
  desc: 'A button on pin 2 triggers an interrupt that counts presses.' }, () => {
  const b = TB();
  b.part('uno', 'arduino_uno', 120, 200);
  b.part('btn', 'button2', 160, 80);
  b.w('uno:D2', 'btn:A').w('btn:B', 'uno:GND');
  b.code('uno', `
volatile int presses = 0;

void onPress() {
  presses++;
}

void setup() {
  Serial.begin(9600);
  pinMode(2, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(2), onPress, FALLING);
}

void loop() {
  static int shown = -1;
  if (presses != shown) {
    shown = presses;
    Serial.print("Presses: ");
    Serial.println(shown);
  }
}
`);
  return b.done();
});

tpl('uno-595', { title: 'Shift register LEDs (74HC595)', cat: 'Arduino', level: 'Intermediate', board: 'arduino_uno',
  desc: 'shiftOut() drives eight LEDs through a 74HC595 with only three pins.' }, () => {
  const b = TB();
  b.part('uno', 'arduino_uno', 100, 320);
  b.part('sr', 'ic_74hc595', 160, 160);
  const V = 'uno:5V', G = 'uno:GND';
  b.w('sr:VCC', V).w('sr:GND', G).w('sr:OE', G).w('sr:SRCLR', V);
  b.w('uno:D11', 'sr:SER').w('uno:D12', 'sr:SRCLK').w('uno:D8', 'sr:RCLK');
  'ABCDEFGH'.split('').forEach((c, i) => {
    b.part('d' + i, 'led', 300 + i * 20, 80, { color: i < 4 ? 'red' : 'green' });
    b.part('r' + i, 'resistor', 300 + i * 20, 100, { r: '330' }, 1);
    b.w('sr:Q' + c, 'd' + i + ':A').w('d' + i + ':K', 'r' + i + ':A').w('r' + i + ':B', G);
  });
  b.code('uno', `
const int DATA = 11, CLOCK = 12, LATCH = 8;

void setup() {
  pinMode(DATA, OUTPUT);
  pinMode(CLOCK, OUTPUT);
  pinMode(LATCH, OUTPUT);
}

void show(byte value) {
  digitalWrite(LATCH, LOW);
  shiftOut(DATA, CLOCK, MSBFIRST, value);
  digitalWrite(LATCH, HIGH);
}

void loop() {
  for (int i = 0; i < 256; i++) {
    show(i);
    delay(150);
  }
}
`);
  return b.done();
});

tpl('uno-7seg', { title: '7-segment counter', cat: 'Arduino', level: 'Beginner', board: 'arduino_uno',
  desc: 'Counts 0–9 on a common-cathode display driven straight from pins 2–8.' }, () => {
  const b = TB().bb();
  b.part('uno', 'arduino_uno', 120, 320);
  b.at('seg', 'seg7', 'bb:c30');                      // top row c30..c34 (G F COM A B), bottom g30..g34 (E D COM C DP)
  b.at('rc', 'resistor', 'bb:a32', { r: '330' });      // COM (col32 top) → col36
  b.w('bb:b36', 'bb:TN36').w('uno:GND', 'bb:TN40');
  const map = { A: 'b33', B: 'b34', C: 'j33', D: 'j31', E: 'j30', F: 'b31', G: 'b30' };
  ['A', 'B', 'C', 'D', 'E', 'F', 'G'].forEach((s, i) => b.w('uno:D' + (2 + i), 'bb:' + map[s]));
  b.code('uno', `
// Segments a..g on pins 2..8
const byte digits[10] = {
  0b0111111, 0b0000110, 0b1011011, 0b1001111, 0b1100110,
  0b1101101, 0b1111101, 0b0000111, 0b1111111, 0b1101111
};

void setup() {
  for (int p = 2; p <= 8; p++) pinMode(p, OUTPUT);
}

void loop() {
  for (int d = 0; d < 10; d++) {
    for (int s = 0; s < 7; s++) digitalWrite(2 + s, bitRead(digits[d], s));
    delay(700);
  }
}
`);
  return b.done();
});

tpl('nano-serial', { title: 'Nano serial chat', cat: 'Arduino', level: 'Beginner', board: 'arduino_nano',
  desc: 'Type in the serial monitor: "on" / "off" control the LED, anything else is echoed.' }, () =>
  TB().bb().at('nano', 'arduino_nano', 'bb:d10').code('nano', `
void setup() {
  Serial.begin(9600);
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.println("Type on or off");
}

void loop() {
  if (Serial.available()) {
    String cmd = Serial.readStringUntil('\\n');
    cmd.trim();
    if (cmd == "on") { digitalWrite(LED_BUILTIN, HIGH); Serial.println("LED on"); }
    else if (cmd == "off") { digitalWrite(LED_BUILTIN, LOW); Serial.println("LED off"); }
    else { Serial.print("You said: "); Serial.println(cmd); }
  }
}
`).done());

tpl('pico-blink', { title: 'Pico blink', cat: 'Raspberry Pi Pico', level: 'Beginner', board: 'pico',
  desc: 'The Pico\'s on-board LED (GP25) blinks; GP15 drives an external LED in turn.' }, () => {
  const b = TB().bb();
  b.at('pico', 'pico', 'bb:e5');
  b.at('r1', 'resistor', 'bb:j29', { r: '220' }, 0).at('d1', 'led', 'bb:i33', { color: 'red' });
  b.w('bb:j24', 'bb:j29').w('bb:j34', 'bb:BN34').w('bb:j22', 'bb:BN22');
  b.code('pico', `
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  pinMode(15, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  digitalWrite(15, LOW);
  delay(400);
  digitalWrite(LED_BUILTIN, LOW);
  digitalWrite(15, HIGH);
  delay(400);
}
`);
  return b.done();
});

tpl('bluepill-blink', { title: 'Blue Pill blink', cat: 'STM32', level: 'Beginner', board: 'bluepill',
  desc: 'PC13\'s LED is active-low on the Blue Pill.' }, () =>
  TB().part('bp', 'bluepill', 100, 200).code('bp', `
void setup() {
  pinMode(PC13, OUTPUT);
  Serial.begin(115200);
}

void loop() {
  digitalWrite(PC13, LOW);    // LED on
  Serial.println("on");
  delay(250);
  digitalWrite(PC13, HIGH);   // LED off
  Serial.println("off");
  delay(750);
}
`).done());

/* ===================== EE lab basics ===================== */

tpl('lab-divider', { title: 'Voltage divider', cat: 'EE lab', level: 'Beginner', board: null,
  desc: 'Two resistors split 9 V. Predict Vout = Vin·R2/(R1+R2), then measure it.' }, () => {
  const b = TB().bb();
  b.supply('bat', 'battery_9v');
  b.at('r1', 'resistor', 'bb:a10', { r: '10k' });     // col10 → col14
  b.at('r2', 'resistor', 'bb:c14', { r: '4.7k' });    // col14 → col18
  b.w('bb:TP9', 'bb:b10').w('bb:d18', 'bb:TN18');
  b.part('mm', 'multimeter', 700, 330, { mode: 'V' }).w('mm:COM', 'bb:TN25');
  b.w('bb:e14', 'mm:VA');
  return b.done();
});

tpl('lab-ohm', { title: 'Ohm\'s law', cat: 'EE lab', level: 'Beginner', board: null,
  desc: 'A bench supply, a resistor and an ammeter in series. Change V or R and check I = V / R.' }, () => {
  const b = TB();
  b.part('ps', 'dc_supply', 0, 200, { v: '5' });
  b.part('r1', 'resistor', 120, 120, { r: '1k' });
  b.part('am', 'multimeter', 260, 200, { mode: 'mA' });
  b.part('vm', 'multimeter', 120, 300, { mode: 'V' });
  b.w('ps:P', 'r1:A').w('r1:B', 'am:VA').w('am:COM', 'ps:N').w('r1:A', 'vm:VA').w('r1:B', 'vm:COM');
  return b.done();
});

tpl('lab-rc', { title: 'RC charging', cat: 'EE lab', level: 'Intermediate', board: null,
  desc: 'A 5 Hz square wave charges a 10 µF capacitor through 4.7 kΩ. τ = RC = 47 ms; the scope shows the curve.' }, () => {
  const b = TB();
  b.part('clk', 'clock', 0, 200, { f: '5', v: '5' });
  b.part('r1', 'resistor', 80, 120, { r: '4.7k' });
  b.part('c1', 'electrolytic', 180, 200, { c: '10u' });
  b.part('sc', 'oscilloscope', 300, 220, { tdiv: '20m', vdiv: '1' });
  b.w('clk:OUT', 'r1:A').w('r1:B', 'c1:P').w('c1:N', 'clk:GND').w('clk:OUT', 'sc:CH2').w('r1:B', 'sc:CH1').w('clk:GND', 'sc:GND');
  return b.done();
});

tpl('lab-led-resistor', { title: 'LED resistor calculator', cat: 'EE lab', level: 'Beginner', board: null,
  desc: 'R = (Vs − Vf) / I. Set the resistor so the LED draws about 10 mA from 5 V, and check with the ammeter.' }, () => {
  const b = TB();
  b.part('ps', 'dc_supply', 0, 200, { v: '5' });
  b.part('r1', 'resistor', 120, 120, { r: '1k' });
  b.part('d1', 'led', 200, 120, { color: 'red' });
  b.part('am', 'multimeter', 300, 200, { mode: 'mA' });
  b.w('ps:P', 'r1:A').w('r1:B', 'd1:A').w('d1:K', 'am:VA').w('am:COM', 'ps:N');
  return b.done();
});

tpl('lab-pwm-scope', { title: 'PWM on the scope', cat: 'EE lab', level: 'Intermediate', board: 'arduino_uno',
  desc: 'analogWrite() averaged by an RC filter: see the PWM-derived voltage settle on the scope.' }, () => {
  const b = TB();
  b.part('uno', 'arduino_uno', 60, 300);
  b.part('r1', 'resistor', 160, 120, { r: '10k' });
  b.part('c1', 'electrolytic', 240, 180, { c: '10u' });
  b.part('sc', 'oscilloscope', 340, 200, { tdiv: '50m', vdiv: '1' });
  b.w('uno:D9', 'r1:A').w('r1:B', 'c1:P').w('c1:N', 'uno:GND').w('r1:B', 'sc:CH1').w('uno:GND', 'sc:GND');
  b.code('uno', `
void setup() { }

void loop() {
  analogWrite(9, 64);   // 25 %  → about 1.25 V after filtering
  delay(1500);
  analogWrite(9, 191);  // 75 %  → about 3.75 V
  delay(1500);
}
`);
  return b.done();
});

const TEMPLATE_CATS = ['ESP32', 'Wi-Fi', 'Displays', 'Sensors', 'Inputs', 'Sound', 'Arduino', 'Raspberry Pi Pico', 'STM32', 'Basics', 'Logic', 'Semiconductors', 'Power', 'EE lab'];

