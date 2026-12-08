/* =====================================================================
 * ESPSIM — project library, batch 9: sensor kits on every board
 * ---------------------------------------------------------------------
 * Batch 8 built its sensor kits on the ESP32 DevKit. This batch moves
 * the same sensors and the four most asked-for outputs (serial plotter,
 * LCD, OLED, alarm) to the other boards, and the MicroPython kits to the
 * Raspberry Pi Pico.
 *
 * Instead of a second copy of every sensor, port() rewrites the ESP32
 * wiring and code for a board from the table below: which pin labels it
 * prints, which numbers the sketch uses, its ADC range and its supply
 * pins. Everything a port changes is listed in that table, so a wrong
 * pin is fixed in one place.
 * Written for ESPSIM.
 * ===================================================================== */
const KIT_BOARDS = [
  // t: board type · n: name · rail: supply for analog sensors · vin: 5 V pin
  // sda/scl: I2C labels (the board's default Wire pins) · adc: [label, code]
  // dig: one-wire/DHT pin · trig/echo: HC-SR04 · led/bz: alarm outputs
  // adcMax: top ADC reading · mv: ADC full scale in millivolts
  { t: 'arduino_uno', n: 'Uno', cat: 'Arduino', rail: '5V', vin: '5V', sda: 'A4', scl: 'A5', adc: ['A0', 'A0'], dig: ['D4', 4], trig: ['D7', 7], echo: ['D8', 8], led: ['D9', 9], bz: ['D10', 10], adcMax: 1023, mv: 5000 },
  { t: 'arduino_nano', n: 'Nano', cat: 'Arduino', rail: '5V', vin: '5V', sda: 'A4', scl: 'A5', adc: ['A0', 'A0'], dig: ['D4', 4], trig: ['D7', 7], echo: ['D8', 8], led: ['D9', 9], bz: ['D10', 10], adcMax: 1023, mv: 5000 },
  { t: 'arduino_mega', n: 'Mega', cat: 'Arduino', rail: '5V', vin: '5V', sda: 'D20', scl: 'D21', adc: ['A0', 'A0'], dig: ['D4', 4], trig: ['D7', 7], echo: ['D8', 8], led: ['D9', 9], bz: ['D10', 10], adcMax: 1023, mv: 5000 },
  { t: 'pico', n: 'Pico', cat: 'Raspberry Pi Pico', rail: '3V3', vin: 'VBUS', sda: 'GP4', scl: 'GP5', adc: ['GP26', 26], dig: ['GP15', 15], trig: ['GP14', 14], echo: ['GP13', 13], led: ['GP16', 16], bz: ['GP17', 17], adcMax: 1023, mv: 3300 },
  { t: 'esp32_c3', n: 'ESP32-C3', cat: 'ESP32', rail: '3V3', vin: '5V', sda: 'GPIO8', scl: 'GPIO9', adc: ['GPIO2', 2], dig: ['GPIO4', 4], trig: ['GPIO6', 6], echo: ['GPIO7', 7], led: ['GPIO10', 10], bz: ['GPIO20', 20], adcMax: 4095, mv: 3300 },
  { t: 'esp32_s3', n: 'ESP32-S3', cat: 'ESP32', rail: '3V3', vin: '5V', sda: 'GPIO8', scl: 'GPIO9', adc: ['GPIO1', 1], dig: ['GPIO4', 4], trig: ['GPIO5', 5], echo: ['GPIO6', 6], led: ['GPIO15', 15], bz: ['GPIO16', 16], adcMax: 4095, mv: 3300 },
  { t: 'esp8266_nodemcu', n: 'NodeMCU', cat: 'ESP8266', rail: '3V3', vin: 'VIN', sda: 'D2', scl: 'D1', adc: ['A0', 'A0'], dig: ['D5', 'D5'], trig: ['D6', 'D6'], echo: ['D7', 'D7'], led: ['D0', 'D0'], bz: ['D8', 'D8'], adcMax: 1023, mv: 3300 },
  { t: 'wemos_d1_mini', n: 'D1 mini', cat: 'ESP8266', rail: '3V3', vin: '5V', sda: 'D2', scl: 'D1', adc: ['A0', 'A0'], dig: ['D5', 'D5'], trig: ['D6', 'D6'], echo: ['D7', 'D7'], led: ['D0', 'D0'], bz: ['D8', 'D8'], adcMax: 1023, mv: 3300 },
  { t: 'bluepill', n: 'Blue Pill', cat: 'STM32', rail: '3V3', vin: '5V', sda: 'B7', scl: 'B6', adc: ['A0', 'PA0'], dig: ['B12', 'PB12'], trig: ['B13', 'PB13'], echo: ['B14', 'PB14'], led: ['B8', 'PB8'], bz: ['B9', 'PB9'], adcMax: 1023, mv: 3300 }
];
const PORT_SENSORS = ['dht22', 'ds18b20', 'bmp280', 'ldr', 'pot', 'soil', 'mq2', 'hcsr04', 'tmp36', 'ntc', 'mpu6050'];
const PORT_OUTPUTS = ['plot', 'lcd', 'oled', 'alarm'];

/* Rewrites ESP32 DevKit wiring for board B. */
function portWires(s, B, analogRail) {
  return s.replace(/mcu:D34\b/g, 'mcu:' + B.adc[0]).replace(/mcu:D21\b/g, 'mcu:' + B.sda).replace(/mcu:D22\b/g, 'mcu:' + B.scl)
    .replace(/mcu:D4\b/g, 'mcu:' + B.dig[0]).replace(/mcu:D13\b/g, 'mcu:' + B.trig[0]).replace(/mcu:D12\b/g, 'mcu:' + B.echo[0])
    .replace(/mcu:D26\b/g, 'mcu:' + B.led[0]).replace(/mcu:D25\b/g, 'mcu:' + B.bz[0])
    .replace(/mcu:VIN\b/g, 'mcu:' + B.vin).replace(/mcu:3V3\b/g, 'mcu:' + (analogRail ? B.rail : '3V3'));
}
/* Rewrites ESP32 sketch text for board B: pin numbers, ADC range, mV. */
function portCode(s, B) {
  const sc = n => Math.round(n * B.adcMax / 4095);
  return s.replace(/= 34;/g, `= ${B.adc[1]};`).replace(/\((4|D4)\b/g, `(${B.dig[1]}`)
    .replace('TRIG = 13, ECHO = 12', `TRIG = ${B.trig[1]}, ECHO = ${B.echo[1]}`)
    .replace('LED = 26, BUZZER = 25', `LED = ${B.led[1]}, BUZZER = ${B.bz[1]}`)
    .replace(/analogReadMilliVolts\((\w+)\)/g, `(analogRead($1) * ${B.mv}.0 / ${B.adcMax})`)
    .replace(/WET = 1200/, `WET = ${sc(1200)}`).replace(/FULL = 3500/, `FULL = ${sc(3500)}`)
    .replace(/\b4095(\.0)?\b/g, (m, d) => B.adcMax + (d || ''))
    .replace(/on GPIO4/g, `on ${B.dig[0]}`).replace(/GPIO34/g, B.adc[0]);
}
for (const B of KIT_BOARDS) for (const sk of PORT_SENSORS) for (const ok of PORT_OUTPUTS) {
  const S = SENSOR_KITS.find(x => x.k === sk), O = KIT_OUTPUTS.find(x => x.k === ok);
  proj(`kit-${B.t}-${S.k}-${O.k}`, { title: `${B.n}: ${O.title(S)}`, cat: B.cat, board: B.t, topic: `${B.t.replace(/_/g, '-')}-${S.k}-${O.k}`, desc: portCode(O.desc(S), B) + ` Wired for the ${B.n}.` }, () => {
    const b = PB(B.t);
    // build with the ESP32 recipe, then move every wire to this board's pins
    const ws0 = b.ws.bind(b);
    const analog = !S.inc;                // I2C / digital modules stay on 3.3 V
    b.ws = (str) => ws0(portWires(str, B, analog));
    const led0 = b.led && b.led.bind(b);
    if (led0) b.led = (id, pin, col) => led0(id, pin === 'D26' ? B.led[0] : pin, col);
    S.wire(b);
    if (O.add) O.add(b, S);
    const inc = [S.inc, O.inc].filter(Boolean).join('\n');
    const glob = [S.glob, O.glob(S)].filter(Boolean).join('\n');
    b.code(portCode(`${inc}${inc ? '\n' : ''}// ${B.n}: ${O.title(S)}
${glob}

void setup() {
  Serial.begin(115200);
${[S.setup, O.setup(S)].filter(Boolean).join('\n')}
}

void loop() {
${O.loop(S)}
}
`, B));
    return b.done();
  });
}

/* MicroPython kits on the Pico: rp2 ADCs read 16-bit with read_u16(). */
const PICO = KIT_BOARDS.find(x => x.t === 'pico');
for (const ps of PY_SENSORS) {
  const S = SENSOR_KITS.find(x => x.k === ps.s);
  for (const O of PY_OUTPUTS) {
    mpy(`kit-mpy-pico-${ps.k}-${O.k}`, { title: O.title(S).replace('MicroPython', 'Pico MicroPython'), board: O.k === 'mqtt' ? 'pico_w' : 'pico', topic: `pico-micropython-${ps.k}-${O.k}`, desc: O.desc(S) + ' Wired for the Raspberry Pi Pico.' }, () => {
      // MQTT needs Wi-Fi, which only the Pico W has; same pins otherwise
      const b = PB(O.k === 'mqtt' ? 'pico_w' : 'pico');
      const ws0 = b.ws.bind(b);
      b.ws = str => ws0(portWires(str, PICO, true));
      S.wire(b);
      if (O.add) O.add(b);
      const lines = ['from machine import Pin, ADC', 'import time'];
      if (ps.imp) lines.push(ps.imp);
      if (O.head) lines.push(O.head.replace('scl=Pin(22), sda=Pin(21)', 'scl=Pin(5), sda=Pin(4)'));
      if (ps.adc) lines.push('adc = ADC(26)                    # GP26 = ADC0; read_u16() gives 0-65535');
      if (ps.init) lines.push(ps.init.replace('Pin(4)', 'Pin(15)').replace('trigger_pin=13, echo_pin=12', 'trigger_pin=14, echo_pin=13'));
      if (O.head2) lines.push(O.head2(ps));
      const read = ps.read.replace(/adc\.read\(\)/g, '(adc.read_u16() >> 4)');   // 16-bit → 12-bit, so the ESP32 maths still fits
      b.code(`
# ${O.title(S).replace('MicroPython', 'Pico MicroPython')} (save as main.py)
${lines.join('\n')}

while True:
    ${read}
${O.loop(Object.assign({}, S, { k: ps.k, unit: ps.unit }))}
`);
      return b.done();
    });
  }
}
