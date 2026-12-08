/* =====================================================================
 * ESPSIM — boards added in 2.9
 * ---------------------------------------------------------------------
 *   attiny85      ATtiny85 on a small adapter board (8 pins, PB0-PB5)
 *   pico2         Raspberry Pi Pico 2 (RP2350)
 *   pico2_w       Raspberry Pi Pico 2 W (RP2350 + Wi-Fi/Bluetooth)
 *   esp32_s2      ESP32-S2 board (Wi-Fi, no Bluetooth, native USB)
 *   esp32_c6      ESP32-C6 DevKitC (Wi-Fi 6, Bluetooth LE, Zigbee/Thread radio)
 *   esp32_h2      ESP32-H2 DevKitM (Bluetooth LE and Zigbee/Thread, no Wi-Fi)
 *
 * ESPSIM runs a sketch by translating it, not by running the chip's
 * machine code, so a board here is its pinout, its supply, its ADC and PWM
 * ranges and which radios it has. Timing details that only show up in
 * machine code (cycle counts, the RP2350's second core type) are not
 * modelled. Zigbee and Thread are not simulated: the C6/H2 radios work
 * for Wi-Fi (C6) and Bluetooth LE only.
 * Pin numbers follow the Arduino cores (ATTinyCore, arduino-pico,
 * arduino-esp32 3.x). The ESP32-S2/C6/H2 header layouts are simplified:
 * every usable GPIO is there, in number order, not in the order printed
 * on a particular DevKit.
 * Written for ESPSIM.
 * ===================================================================== */
const gpioNum = l => { const m = /^GPIO(\d+)$/.exec(l); return m ? +m[1] : undefined; };

/* ----- ATtiny85 ----- */
// Physical pins: 1 PB5/RESET, 2 PB3, 3 PB4, 4 GND | 5 PB0, 6 PB1, 7 PB2, 8 VCC
defBoard({
  type: 'attiny85', name: 'ATtiny85', desc: 'Tiny 8-pin AVR: 6 I/O pins (PB0–PB5), 3 analog inputs, PWM on PB0, PB1, PB4. Runs from 2.7–5.5 V. Has no hardware serial port; ESPSIM still shows Serial output to help you debug. I²C (TinyWireM / Wire) is SDA PB0, SCL PB2.',
  kicadLib: 'MCU_Microchip_ATtiny', kicadPart: 'ATtiny85-20P', fp: 'Package_DIP:DIP-8_W7.62mm',
  top: ['VCC', 'PB2', 'PB1', 'PB0'],
  bottom: ['PB5', 'PB3', 'PB4', 'GND'],
  gap: 40, gpioOf: l => { const m = /^PB(\d)$/.exec(l); return m ? +m[1] : undefined; }, box: [-14, -6, 58, 52],
  // "USB" here means powered at 5 V by a programmer or USB adapter; choose
  // "external" to power VCC yourself (from a battery, for example).
  powerStamp: (P, S, x, g, ext) => { if (!ext) S.v(P.n('VCC'), g, 5, 0.2); },
  body: () => '',
  mcu: {
    family: 'avr', variant: 'attiny85', vcc: 5, adcBits: 10, pwmBits: 8, logicRail: 'VCC', rail3v3: 'VCC', maxI: 0.04, fiveTolerant: true,
    i2c: { sda: 0, scl: 2 }, inputOnly: [], adc: [2, 3, 4, 5], dac: [], pwm: [0, 1, 4],
    consts: { A0: 5, A1: 2, A2: 4, A3: 3, PB0: 0, PB1: 1, PB2: 2, PB3: 3, PB4: 4, PB5: 5, SDA: 0, SCL: 2 }
  }
});
boardArt('attiny85', () => {
  let s = A.pcb(-14, -6, 58, 52, '#3b2a6b', { holes: [] });
  // the DIP-8 chip in its socket, pin 1 notch on the left
  s += A.rect(-2, 12, 34, 22, '#2a2a2a', { rx: 1 }) + A.rect(0, 14, 30, 18, '#18181a', { rx: 1, shade: 'esV' });
  s += `<circle cx="3" cy="29" r="1.4" fill="#0b0b0b" stroke="#444" stroke-width=".3"/>` + T(15, 22, 'ATTINY85', { size: 3.4, fill: '#a3a8b0', weight: 600 }) + T(15, 27, '20PU', { size: 2.6, fill: '#777' });
  return s;
});

/* ----- Raspberry Pi Pico 2 and Pico 2 W (RP2350) ----- */
// Same pinout as the Pico / Pico W. The RP2350 has a 12-bit ADC like the
// RP2040; arduino-pico reports 10 bits by default, so analogRead is 0-1023.
function rp2350Board(type, name, base, extraDesc) {
  const src = PARTS[base];
  defPart(Object.assign({}, src, {
    type, name, desc: `RP2350 (dual Cortex-M33 at 150 MHz, 520 KB RAM), 3.3 V logic, 3 ADC inputs, same pinout as the ${src.name.replace('Raspberry Pi ', '')}.${extraDesc}`,
    kicad: Object.assign({}, src.kicad, { part: type === 'pico2' ? 'Pico2' : 'Pico2W' }),
    mcu: Object.assign({}, src.mcu, { variant: type })
  }));
  boardArt(type, () => {
    let s = A.pcb(-22, -6, 216, 82, '#1e7d3c', { holes: [[-16, 6], [-16, 58], [186, 6], [186, 58]], holeR: 1.8 });
    s += A.usbMicro(-30, 26, 16, 18) + A.tact(20, 52, 'BOOTSEL') + A.qfp(74, 18, 38, 38, 'RP2350', 'A2');
    s += A.rect(42, 22, 22, 14, '#18191c', { rx: 1 }) + T(53, 31, 'W25Q32', { size: 3.2, fill: '#8e939a' });
    if (type === 'pico2_w') {
      s += `<rect x="120" y="18" width="34" height="34" rx="1.5" fill="url(#esMetal)" stroke="#7d828a" stroke-width=".4"/>` + T(137, 37, 'CYW43439', { size: 3.4, fill: '#3b4047', weight: 700 });
      s += `<rect x="164" y="10" width="24" height="52" rx="1" fill="#1a6a33"/><path d="M168 14 h16 v6 h-12 v6 h12 v6 h-12 v6 h12 v6 h-12 v6 h12" fill="none" stroke="url(#esGold)" stroke-width="1.2"/>`;
      s += A.boardLed(8, 26, '#30ff55', 'bled', 'LED') + A.silk(40, 68, 'Pico 2 W · ESPSIM', { size: 3.2 });
    } else {
      s += A.boardLed(10, 26, '#30ff55', 'bled', 'GP25') + T(158, 40, 'Pico 2', { size: 10, fill: '#eef9f1', weight: 700 }) + A.silk(158, 50, 'RP2350', { size: 3.4 });
    }
    for (let i = 0; i < 20; i++) s += `<rect x="${i * 10 - 1.5}" y="-6" width="3" height="1.6" fill="url(#esGold)"/><rect x="${i * 10 - 1.5}" y="74.4" width="3" height="1.6" fill="url(#esGold)"/>`;
    return s;
  });
}
rp2350Board('pico2', 'Raspberry Pi Pico 2', 'pico', '');
rp2350Board('pico2_w', 'Raspberry Pi Pico 2 W', 'pico_w', ' Wi-Fi and Bluetooth (CYW43439); the on-board LED hangs off the radio chip.');

/* ----- ESP32-S2 ----- */
defBoard({
  type: 'esp32_s2', name: 'ESP32-S2 board', desc: 'Single-core ESP32-S2 with Wi-Fi and native USB, but no Bluetooth. 3.3 V logic, 2 DACs (GPIO17, GPIO18), touch pins. Pins shown in number order.',
  kicadPart: 'ESP32-S2', fp: 'Module:ESP32-S2-MINI-1',
  top: ['3V3', 'GPIO1', 'GPIO2', 'GPIO3', 'GPIO4', 'GPIO5', 'GPIO6', 'GPIO7', 'GPIO8', 'GPIO9', 'GPIO10', 'GPIO11', 'GPIO12', 'GPIO13', 'GPIO14', '5V'],
  bottom: ['GND', 'GPIO15', 'GPIO16', 'GPIO17', 'GPIO18', 'GPIO21', 'GPIO33', 'GPIO34', 'GPIO35', 'GPIO36', 'GPIO37', 'GPIO38', 'GPIO39', 'GPIO40', 'GPIO45', 'GND'],
  gap: 80, gpioOf: gpioNum, box: [-22, -6, 176, 92],
  powerStamp: (P, S, x, g, ext) => powerUSB33(P, S, x, g, ext, { vin: '5V', v33: '3V3' }),
  body: () => '',
  mcu: {
    family: 'esp32', variant: 's2', vcc: 3.3, adcBits: 13, pwmBits: 8, logicRail: '3V3', rail3v3: '3V3', maxI: 0.04, ble: false,
    i2c: { sda: 8, scl: 9 }, led: { gpio: 15, model: 'blue' }, inputOnly: [46], adc: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18], dac: [17, 18],
    touch: { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, 11: 11, 12: 12, 13: 13, 14: 14 }, wifi: true,
    consts: { LED_BUILTIN: 15, A0: 1, A1: 2, A2: 3, A3: 4, A4: 5, A5: 6, SDA: 8, SCL: 9, DAC1: 17, DAC2: 18, TX: 43, RX: 44, MOSI: 35, MISO: 37, SCK: 36, SS: 34 }
  }
});

/* ----- ESP32-C6 ----- */
defBoard({
  type: 'esp32_c6', name: 'ESP32-C6 DevKitC', desc: 'RISC-V ESP32-C6 with Wi-Fi 6 and Bluetooth LE (its Zigbee/Thread radio is not simulated). 3.3 V logic, RGB LED on GPIO8. Pins shown in number order.',
  kicadPart: 'ESP32-C6', fp: 'Module:ESP32-C6-WROOM-1',
  top: ['3V3', 'GPIO0', 'GPIO1', 'GPIO2', 'GPIO3', 'GPIO4', 'GPIO5', 'GPIO6', 'GPIO7', 'GPIO8', 'GPIO9', '5V'],
  bottom: ['GND', 'GPIO10', 'GPIO11', 'GPIO12', 'GPIO13', 'GPIO15', 'GPIO18', 'GPIO19', 'GPIO20', 'GPIO21', 'GPIO22', 'GPIO23'],
  gap: 70, gpioOf: gpioNum, box: [-22, -6, 136, 82],
  powerStamp: (P, S, x, g, ext) => powerUSB33(P, S, x, g, ext, { vin: '5V', v33: '3V3' }),
  body: () => '',
  mcu: {
    family: 'esp32', variant: 'c6', vcc: 3.3, adcBits: 12, pwmBits: 8, logicRail: '3V3', rail3v3: '3V3', maxI: 0.04,
    i2c: { sda: 23, scl: 22 }, led: { gpio: 8, model: 'white' }, inputOnly: [], adc: [0, 1, 2, 3, 4, 5, 6], dac: [], touch: {}, wifi: true,
    consts: { LED_BUILTIN: 8, RGB_BUILTIN: 8, A0: 0, A1: 1, A2: 2, A3: 3, A4: 4, A5: 5, A6: 6, SDA: 23, SCL: 22, TX: 16, RX: 17, MOSI: 19, MISO: 20, SCK: 21, SS: 18 }
  }
});

/* ----- ESP32-H2 ----- */
defBoard({
  type: 'esp32_h2', name: 'ESP32-H2 DevKitM', desc: 'Low-power RISC-V ESP32-H2 with Bluetooth LE and Zigbee/Thread, and no Wi-Fi (the Zigbee/Thread radio is not simulated). 3.3 V logic, RGB LED on GPIO8. Pins shown in number order.',
  kicadPart: 'ESP32-H2', fp: 'Module:ESP32-H2-MINI-1',
  top: ['3V3', 'GPIO0', 'GPIO1', 'GPIO2', 'GPIO3', 'GPIO4', 'GPIO5', 'GPIO8', 'GPIO9', '5V'],
  bottom: ['GND', 'GPIO10', 'GPIO11', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO22', 'GPIO25', 'GPIO26', 'GPIO27'],
  gap: 70, gpioOf: gpioNum, box: [-22, -6, 116, 82],
  powerStamp: (P, S, x, g, ext) => powerUSB33(P, S, x, g, ext, { vin: '5V', v33: '3V3' }),
  body: () => '',
  mcu: {
    family: 'esp32', variant: 'h2', vcc: 3.3, adcBits: 12, pwmBits: 8, logicRail: '3V3', rail3v3: '3V3', maxI: 0.04,
    i2c: { sda: 12, scl: 22 }, led: { gpio: 8, model: 'white' }, inputOnly: [], adc: [1, 2, 3, 4, 5], dac: [], touch: {}, wifi: false,
    consts: { LED_BUILTIN: 8, RGB_BUILTIN: 8, A0: 1, A1: 2, A2: 3, A3: 4, A4: 5, SDA: 12, SCL: 22, TX: 24, RX: 23 }
  }
});

/* shared look for the three new ESP32 boards: black PCB, module with a
 * metal can and a PCB antenna, USB-C, BOOT and RESET buttons */
for (const [type, chip, w, h] of [['esp32_s2', 'S2', 176, 92], ['esp32_c6', 'C6', 136, 82], ['esp32_h2', 'H2', 116, 82]]) {
  boardArt(type, () => {
    let s = A.pcb(-22, -6, w, h, '#15181d', { rx: 3 });
    s += A.usbC(-28, h / 2 - 14, 14, 16) + A.tact(-6, 14, '') + A.tact(-6, h - 30, '');
    s += A.silk(2, 15, 'RST', { size: 2.6, anchor: 'start' }) + A.silk(2, h - 29, 'BOOT', { size: 2.6, anchor: 'start' });
    const mx = w - 82, mw = 54, mh = h - 26;
    s += `<rect x="${mx}" y="8" width="${mw}" height="${mh}" rx="1.5" fill="url(#esMetal)" stroke="#7d828a" stroke-width=".4"/>` +
      T(mx + mw / 2, 8 + mh / 2 - 2, 'ESP32-' + chip, { size: 5, fill: '#3b4047', weight: 700 }) + T(mx + mw / 2, 8 + mh / 2 + 6, 'ESPSIM', { size: 3, fill: '#555b63' });
    s += `<path d="M${mx + mw + 4} 12 h12 v8 h-9 v6 h9 v6 h-9 v6 h9" fill="none" stroke="url(#esGold)" stroke-width="1.2"/>`;
    s += A.boardLed(18, h / 2 - 6, '#f0f0ff', 'bled', type === 'esp32_s2' ? '15' : '8') + A.boardLed(18, h / 2 + 8, '#ff3b30', 'pwr', '');
    return s;
  });
}
