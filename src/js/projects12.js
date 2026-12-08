/* =====================================================================
 * ESPSIM built-in projects, batch 12 (2.10): the parts added in parts9.js
 *   sh1107-*     128×128 OLED            touch-*    touch-screen TFT
 *   dpdt-*       DPDT relay              clock-*    biaxial stepper clock
 *   meter-*      NeoPixel meter          tv-*       composite TV output
 *   nucleo-*     STM32 Nucleo boards     chip-*     custom chips
 * Written for ESPSIM.
 * ===================================================================== */

/* ---- SH1107 128×128 OLED on I²C (SDA 21, SCL 22) ---- */
const SH_WIRES = 'mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA';
const SH_PROJECTS = [
  { k: 'hello', title: 'SH1107 OLED hello', d: 'Text, a circle and a frame on the square 128×128 OLED.',
    loop: '  oled.clearDisplay();\n  oled.drawRect(0, 0, 128, 128, SH110X_WHITE);\n  oled.setTextSize(2);\n  oled.setCursor(16, 20);\n  oled.print("ESPSIM");\n  oled.drawCircle(64, 80, 24, SH110X_WHITE);\n  oled.display();\n  delay(1000);' },
  { k: 'radar', title: 'SH1107 radar sweep', d: 'A line sweeps round like a radar screen, with range rings. Shows sin/cos drawing on a square display.',
    glob: 'float a = 0;',
    loop: '  oled.clearDisplay();\n  for (int r = 20; r <= 60; r += 20) oled.drawCircle(64, 64, r, SH110X_WHITE);\n  oled.drawLine(64, 64, 64 + 60 * cos(a), 64 + 60 * sin(a), SH110X_WHITE);\n  oled.display();\n  a += 0.1;          // radians per frame\n  delay(30);' },
  { k: 'knob', title: 'SH1107 knob gauge', d: 'A potentiometer moves a needle on a round dial and the value shows underneath.',
    add: b => b.add('pot', 'pot', {}, { pos: 0.4 }).ws('mcu:GND>pot:L pot:W>mcu:D34 pot:R>mcu:3V3'),
    loop: '  int v = analogRead(34);                 // 0-4095\n  float a = PI + PI * v / 4095.0;           // left (π) to right (2π)\n  oled.clearDisplay();\n  oled.drawCircle(64, 70, 50, SH110X_WHITE);\n  oled.drawLine(64, 70, 64 + 46 * cos(a), 70 + 46 * sin(a), SH110X_WHITE);\n  oled.setTextSize(2);\n  oled.setCursor(40, 100);\n  oled.print(v * 100 / 4095);\n  oled.print("%");\n  oled.display();\n  delay(50);' }
];
for (const X of SH_PROJECTS) {
  proj(`sh1107-${X.k}`, { title: X.title, cat: 'Displays', board: 'esp32_devkit', topic: `sh1107-${X.k}`, desc: X.d }, () => {
    const b = PB('esp32_devkit');
    b.add('oled', 'oled_sh1107').ws(SH_WIRES);
    if (X.add) X.add(b);
    b.code(`#include <Adafruit_SH110X.h>
// ${X.title}. Like the SSD1306 library: draw into memory, then display().
Adafruit_SH1107 oled(128, 128, &Wire);
${X.glob || ''}

void setup() {
  Serial.begin(115200);
  if (!oled.begin(0x3C)) Serial.println("SH1107 not found");
  oled.setTextColor(SH110X_WHITE);
}

void loop() {
${X.loop}
}
`);
    return b.done();
  });
}

/* ---- Touch TFT: display on VSPI, touch on its own CS (GPIO 5) and IRQ (GPIO 27) ---- */
const TOUCH_WIRES = 'mcu:3V3>tft:VCC tft:GND>mcu:GND mcu:D15>tft:CS mcu:D4>tft:RESET mcu:D2>tft:DC mcu:D23>tft:MOSI mcu:D18>tft:SCK mcu:3V3>tft:LED mcu:D19>tft:MISO mcu:D18>tft:T_CLK mcu:D5>tft:T_CS mcu:D23>tft:T_DIN mcu:D19>tft:T_DO mcu:D27>tft:T_IRQ';
const TOUCH_HEAD = `#include <Adafruit_ILI9341.h>
#include <XPT2046_Touchscreen.h>
// The display and the touch chip share the SPI wires; each has its own CS.
Adafruit_ILI9341 tft(15, 2, 4);          // CS, DC, RST
XPT2046_Touchscreen ts(5, 27);           // T_CS, T_IRQ

// Raw touch readings run from about 200 to 3900. map() turns them into
// pixels; on a real panel you find these four numbers by touching the corners.
int touchX(TS_Point p) { return constrain(map(p.x, 200, 3900, 0, 240), 0, 239); }
int touchY(TS_Point p) { return constrain(map(p.y, 200, 3900, 0, 320), 0, 319); }`;
const TOUCH_PROJECTS = [
  { k: 'paint', title: 'Touch-screen paint', d: 'Draw with your finger (the mouse): each touch leaves a dot. The bar at the top clears the screen.',
    setup: '  tft.fillScreen(ILI9341_BLACK);\n  tft.fillRect(0, 0, 240, 30, ILI9341_RED);\n  tft.setCursor(80, 8); tft.setTextSize(2); tft.print("CLEAR");',
    loop: '  if (ts.touched()) {\n    TS_Point p = ts.getPoint();\n    int x = touchX(p), y = touchY(p);\n    if (y < 30) tft.fillRect(0, 30, 240, 290, ILI9341_BLACK);   // the clear bar\n    else tft.fillCircle(x, y, 4, ILI9341_CYAN);\n  }\n  delay(10);' },
  { k: 'buttons', title: 'Touch buttons switch LEDs', d: 'Two on-screen buttons turn a red and a green LED on and off.',
    add: b => { b.led('r', 'D25', 'red'); b.led('g', 'D26', 'green'); },
    glob: 'bool on[2] = {false, false};\nconst int LEDS[2] = {25, 26};\nbool wasTouched = false;\n\nvoid drawButton(int i) {\n  uint16_t c = on[i] ? (i ? ILI9341_GREEN : ILI9341_RED) : ILI9341_DARKGREY;\n  tft.fillRoundRect(20, 40 + i * 140, 200, 110, 12, c);\n  tft.setCursor(80, 85 + i * 140); tft.setTextSize(3); tft.setTextColor(ILI9341_WHITE);\n  tft.print(on[i] ? "ON " : "OFF");\n}',
    setup: '  for (int i = 0; i < 2; i++) { pinMode(LEDS[i], OUTPUT); drawButton(i); }',
    loop: '  bool t = ts.touched();\n  if (t && !wasTouched) {                 // act once per press\n    int y = touchY(ts.getPoint());\n    int i = y < 180 ? 0 : 1;\n    on[i] = !on[i];\n    digitalWrite(LEDS[i], on[i]);\n    drawButton(i);\n  }\n  wasTouched = t;\n  delay(20);' },
  { k: 'keypad', title: 'Touch keypad PIN lock', d: 'A 3×4 number pad on the screen. Type 1234 to unlock (the LED lights); # clears.',
    add: b => b.led('ok', 'D25', 'green'),
    glob: 'const char KEYS[] = "123456789*0#";\nString entry = "";\nbool wasTouched = false;\n\nvoid drawPad() {\n  tft.fillScreen(ILI9341_BLACK);\n  tft.setTextSize(3); tft.setTextColor(ILI9341_WHITE);\n  for (int i = 0; i < 12; i++) {\n    int x = (i % 3) * 80, y = 80 + (i / 3) * 60;\n    tft.drawRect(x + 2, y + 2, 76, 56, ILI9341_WHITE);\n    tft.setCursor(x + 30, y + 18); tft.print(KEYS[i]);\n  }\n}',
    setup: '  pinMode(25, OUTPUT);\n  drawPad();',
    loop: '  bool t = ts.touched();\n  if (t && !wasTouched) {\n    TS_Point p = ts.getPoint();\n    int x = touchX(p), y = touchY(p);\n    if (y >= 80) {\n      char k = KEYS[(y - 80) / 60 * 3 + x / 80];\n      if (k == \'#\') entry = "";\n      else if (entry.length() < 4) entry += k;\n      digitalWrite(25, entry == "1234");\n      tft.fillRect(0, 0, 240, 70, ILI9341_BLACK);\n      tft.setCursor(10, 20);\n      for (int i = 0; i < (int)entry.length(); i++) tft.print("*");\n      if (entry == "1234") tft.print(" OPEN");\n    }\n  }\n  wasTouched = t;\n  delay(20);' }
];
for (const X of TOUCH_PROJECTS) {
  proj(`touch-${X.k}`, { title: X.title, cat: 'Displays', board: 'esp32_devkit', topic: `touch-tft-${X.k}`, desc: X.d }, () => {
    const b = PB('esp32_devkit');
    b.add('tft', 'tft_ili9341_touch').ws(TOUCH_WIRES);
    if (X.add) X.add(b);
    b.code(`${TOUCH_HEAD}
${X.glob || ''}

void setup() {
  Serial.begin(115200);
  tft.begin();
  ts.begin();
  ts.setRotation(0);
${X.setup}
}

void loop() {
${X.loop}
}
`);
    return b.done();
  });
}

/* ---- DPDT relay driven through an NPN transistor, with a flyback diode ---- */
const DPDT_DRIVE = 'mcu:VIN>k:COIL1 k:COIL2>q:C q:E>mcu:GND mcu:D26>rb:A rb:B>q:B k:COIL2>fd:A fd:K>mcu:VIN';
const dpdtBase = b => b.add('k', 'relay_dpdt').add('q', 'npn_2n2222').add('rb', 'resistor', { r: '1k' }).add('fd', 'diode').ws(DPDT_DRIVE);
proj('dpdt-reverse', { title: 'DPDT relay reverses a motor', cat: 'Robots and motion', board: 'esp32_devkit', topic: 'dpdt-relay-motor-reverse',
  desc: 'The classic DPDT job: the relay swaps the two motor wires, so the motor turns one way and then the other. A transistor drives the coil; the diode catches the spike when it switches off.' }, () => {
  const b = PB('esp32_devkit');
  dpdtBase(b);
  // battery → both COMs; NC/NO cross-wired so switching swaps the polarity at the motor
  b.add('bat', 'battery_9v').add('m', 'dc_motor').ws('bat:P>k:COM1 bat:N>k:COM2 k:NC1>m:A k:NO2>m:A k:NC2>m:B k:NO1>m:B');
  b.code(`
// DPDT relay reversing a DC motor.
// COM1 = battery +, COM2 = battery −. With the coil off, NC1/NC2 feed the
// motor one way; with it on, NO1/NO2 are cross-wired and feed it the other way.
const int RELAY = 26;          // to the transistor's base through 1k

void setup() {
  pinMode(RELAY, OUTPUT);
}

void loop() {
  digitalWrite(RELAY, LOW);    // forward
  delay(3000);
  digitalWrite(RELAY, HIGH);   // reverse
  delay(3000);
}
`);
  return b.done();
});
proj('dpdt-two-lamps', { title: 'DPDT relay switches two circuits', cat: 'Outputs', board: 'esp32_devkit', topic: 'dpdt-relay-two-circuits',
  desc: 'One relay, two separate circuits: each contact set switches its own LED between a red (off) and green (on) indicator. A button toggles the relay.' }, () => {
  const b = PB('esp32_devkit');
  dpdtBase(b);
  b.btn('btn', 'D27');
  for (const [n, c, pin] of [['r1', 'red', 'NC1'], ['g1', 'green', 'NO1'], ['r2', 'red', 'NC2'], ['g2', 'green', 'NO2']])
    b.add(n, 'led', { color: c }).add('R' + n, 'resistor', { r: '220' }).ws(`k:${pin}>R${n}:A R${n}:B>${n}:A ${n}:K>mcu:GND`);
  b.ws('mcu:3V3>k:COM1 mcu:3V3>k:COM2');
  b.code(`
// DPDT relay switching two circuits at once. Each COM is fed from 3.3 V;
// NC lights the red LED, NO the green one.
const int RELAY = 26, BUTTON = 27;
bool on = false;
int last = HIGH;

void setup() {
  pinMode(RELAY, OUTPUT);
  pinMode(BUTTON, INPUT_PULLUP);
}

void loop() {
  int now = digitalRead(BUTTON);
  if (now == LOW && last == HIGH) {
    on = !on;
    digitalWrite(RELAY, on);
  }
  last = now;
  delay(20);
}
`);
  return b.done();
});

/* ---- Biaxial stepper clock: each motor on its own TB6612 ---- */
const BIAX_WIRES = 'bat:P>d1:VM bat:N>d1:GND bat:P>d2:VM bat:N>d2:GND d1:GND>mcu:GND d2:GND>mcu:GND mcu:3V3>d1:VCC mcu:3V3>d2:VCC ' +
  'mcu:3V3>d1:PWMA mcu:3V3>d1:PWMB mcu:3V3>d2:PWMA mcu:3V3>d2:PWMB mcu:3V3>d1:STBY mcu:3V3>d2:STBY ' +
  'mcu:D25>d1:AIN1 mcu:D26>d1:AIN2 mcu:D27>d1:BIN1 mcu:D14>d1:BIN2 mcu:D32>d2:AIN1 mcu:D33>d2:AIN2 mcu:D18>d2:BIN1 mcu:D19>d2:BIN2 ' +
  'd1:AO1>clk:A1+ d1:AO2>clk:A1- d1:BO1>clk:B1+ d1:BO2>clk:B1- d2:AO1>clk:A2+ d2:AO2>clk:A2- d2:BO1>clk:B2+ d2:BO2>clk:B2-';
const BIAX_HEAD = `// Biaxial stepper: two motors on one shaft. Each is driven by a TB6612
// H-bridge; four pins per motor set the direction of current in coils A and B.
// Full steps go (A,B) = (+,+) (−,+) (−,−) (+,−); 200 steps per turn.
const int M1[4] = {25, 26, 27, 14};    // long hand: AIN1 AIN2 BIN1 BIN2
const int M2[4] = {32, 33, 18, 19};    // short hand
const int SEQ[4][2] = {{1, 1}, {-1, 1}, {-1, -1}, {1, -1}};
int phase1 = 0, phase2 = 0;

void coil(const int *p, int a, int b) {
  digitalWrite(p[0], a > 0); digitalWrite(p[1], a < 0);
  digitalWrite(p[2], b > 0); digitalWrite(p[3], b < 0);
}
// dir +1 = clockwise, -1 = anticlockwise
void step1(int dir) { phase1 = (phase1 + dir + 4) % 4; coil(M1, SEQ[phase1][0], SEQ[phase1][1]); }
void step2(int dir) { phase2 = (phase2 + dir + 4) % 4; coil(M2, SEQ[phase2][0], SEQ[phase2][1]); }`;
const BIAX_PROJECTS = [
  { k: 'clock', title: 'Stepper clock with two hands', d: 'A fast clock: the long hand goes round once per "hour" and the short hand moves 1/12 of a turn each time.',
    glob: 'int minuteSteps = 0;', loop: '  step1(1);\n  if (++minuteSteps == 200) {     // one full turn of the long hand\n    minuteSteps = 0;\n    for (int i = 0; i < 200 / 12; i++) { step2(1); delay(5); }\n  }\n  delay(10);' },
  { k: 'gauge', title: 'Two-needle gauge', d: 'Two potentiometers each set where one needle points, like a twin-needle car gauge.',
    add: b => { b.add('p1', 'pot', {}, { pos: 0.3 }).ws('mcu:GND>p1:L p1:W>mcu:D34 p1:R>mcu:3V3'); b.add('p2', 'pot', {}, { pos: 0.7 }).ws('mcu:GND>p2:L p2:W>mcu:D35 p2:R>mcu:3V3'); },
    glob: 'int pos1 = 0, pos2 = 0;', loop: '  int t1 = map(analogRead(34), 0, 4095, 0, 199);   // target step, 0-199\n  int t2 = map(analogRead(35), 0, 4095, 0, 199);\n  if (pos1 < t1) { step1(1); pos1++; } else if (pos1 > t1) { step1(-1); pos1--; }\n  if (pos2 < t2) { step2(1); pos2++; } else if (pos2 > t2) { step2(-1); pos2--; }\n  delay(4);' }
];
for (const X of BIAX_PROJECTS) {
  proj(`clock-${X.k}`, { title: X.title, cat: 'Robots and motion', board: 'esp32_devkit', topic: `biaxial-stepper-${X.k}`, desc: X.d }, () => {
    const b = PB('esp32_devkit');
    b.add('clk', 'stepper_biaxial').add('d1', 'tb6612').add('d2', 'tb6612').add('bat', 'battery_9v').ws(BIAX_WIRES);
    if (X.add) X.add(b);
    b.code(`${BIAX_HEAD}
${X.glob || ''}

void setup() {
  for (int i = 0; i < 4; i++) { pinMode(M1[i], OUTPUT); pinMode(M2[i], OUTPUT); }
  coil(M1, 1, 1); coil(M2, 1, 1);    // hold both rotors at phase 0
}

void loop() {
${X.loop}
}
`);
    return b.done();
  });
}

/* ---- NeoPixel meter ---- */
const METER_PROJECTS = [
  { k: 'knob', title: 'NeoPixel meter from a knob', d: 'Turn the knob and the arc fills from green through yellow to red.',
    add: b => b.add('pot', 'pot', {}, { pos: 0.6 }).ws('mcu:GND>pot:L pot:W>mcu:D34 pot:R>mcu:3V3'), level: 'map(analogRead(34), 0, 4095, 0, 10)' },
  { k: 'temp', title: 'NeoPixel thermometer arc', d: 'A DHT22 temperature from 15 °C to 35 °C shown on the arc.',
    add: b => b.add('dht', 'dht22', {}, { t: 27, h: 50 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D27 mcu:3V3>rpu:A rpu:B>dht:DATA'),
    inc: '#include <DHT.h>', glob: 'DHT dht(27, DHT22);', setup: '  dht.begin();', level: 'constrain((int)((dht.readTemperature() - 15) / 2), 0, 10)', wait: 2000 },
  { k: 'distance', title: 'NeoPixel parking meter', d: 'An HC-SR04 measures distance: the closer the object, the more of the arc lights.',
    add: b => b.add('us', 'hcsr04', {}, { cm: 40 }).ws('mcu:VIN>us:VCC us:GND>mcu:GND mcu:D5>us:TRIG us:ECHO>mcu:D18'),
    glob: 'long cm() {\n  digitalWrite(5, LOW); delayMicroseconds(2);\n  digitalWrite(5, HIGH); delayMicroseconds(10); digitalWrite(5, LOW);\n  return pulseIn(18, HIGH, 30000) / 58;\n}', setup: '  pinMode(5, OUTPUT); pinMode(18, INPUT);', level: 'constrain(10 - (int)(cm() / 10), 0, 10)' }
];
for (const X of METER_PROJECTS) {
  proj(`meter-${X.k}`, { title: X.title, cat: 'NeoPixels', board: 'esp32_devkit', topic: `neopixel-meter-${X.k}`, desc: X.d }, () => {
    const b = PB('esp32_devkit');
    b.add('m', 'neopixel_meter').ws('mcu:VIN>m:VCC m:GND>mcu:GND mcu:D23>m:DIN');
    X.add(b);
    b.code(`#include <Adafruit_NeoPixel.h>
${X.inc ? X.inc + '\n' : ''}// ${X.title}. 10 pixels on an arc, pixel 0 on the left.
Adafruit_NeoPixel meter(10, 23, NEO_GRB + NEO_KHZ800);
${X.glob || ''}

// Light the first n pixels: green, then yellow, then red near the end.
void show(int n) {
  for (int i = 0; i < 10; i++) {
    uint32_t c = i < 5 ? meter.Color(0, 120, 0) : i < 8 ? meter.Color(120, 90, 0) : meter.Color(140, 0, 0);
    meter.setPixelColor(i, i < n ? c : 0);
  }
  meter.show();
}

void setup() {
  meter.begin();
${X.setup || ''}
}

void loop() {
  show(${X.level});
  delay(${X.wait || 50});
}
`);
    return b.done();
  });
}

/* ---- Composite TV output (ESP32 DAC on GPIO25) ---- */
const TV_PROJECTS = [
  { k: 'hello', title: 'ESP32 on a TV: hello', d: 'The ESP32 makes a composite video picture on GPIO25: coloured bars and text on a TV.',
    loop: '  for (int i = 0; i < 8; i++) video.fillRect(i * 32, 0, 32, 160, 0xE0 >> (i % 3 * 3) | (i * 37));\n  video.fillRect(0, 160, 256, 80, 0);\n  video.setCursor(60, 190); video.setTextSize(2); video.setTextColor(0xFF);\n  video.print("ESPSIM TV");\n  video.waitForFrame();\n  delay(1000);' },
  { k: 'bounce', title: 'Bouncing ball on a TV', d: 'A square ball bounces round the TV screen; waitForFrame keeps it in step with the picture.',
    glob: 'int x = 40, y = 40, dx = 3, dy = 2;',
    loop: '  video.fillScreen(0x02);                 // dark blue (RGB332)\n  video.fillRect(x, y, 12, 12, 0xFC);       // yellow\n  x += dx; y += dy;\n  if (x < 0 || x > 244) dx = -dx;\n  if (y < 0 || y > 228) dy = -dy;\n  video.waitForFrame();\n  delay(20);' }
];
for (const X of TV_PROJECTS) {
  proj(`tv-${X.k}`, { title: X.title, cat: 'Displays', board: 'esp32_devkit', topic: `composite-video-${X.k}`, desc: X.d }, () => {
    const b = PB('esp32_devkit');
    b.add('tv', 'pal_tv').ws('mcu:D25>tv:VIDEO tv:GND>mcu:GND');
    b.code(`#include <ESP_8_BIT_GFX.h>
// ${X.title}. The DAC on GPIO25 makes the video signal for the TV's
// yellow RCA input. 256×240 pixels; colours are one byte: RRRGGGBB.
ESP_8_BIT_GFX video(true, 8);     // true = NTSC, false = PAL
${X.glob || ''}

void setup() {
  video.begin();
}

void loop() {
${X.loop}
}
`);
    return b.done();
  });
}

/* ---- STM32 Nucleo boards ---- */
for (const N of [{ t: 'nucleo_c031c6', n: 'Nucleo-C031C6' }, { t: 'nucleo_l031k6', n: 'Nucleo-L031K6' }]) {
  proj(`${N.t.replace('_', '-')}-blink`, { title: `${N.n} blink`, cat: 'STM32', board: N.t, topic: `${N.t.replace('_', '-')}-blink`,
    desc: `The Nucleo's green LED (D13) blinks and an external LED on D9 fades, with the time printed over the ST-LINK serial port.` }, () => {
    const b = PB(N.t);
    b.led('led', 'D9', 'red');
    b.code(`
// ${N.n} blink and fade. LED_BUILTIN is the green user LED on D13.
const int FADE = 9;

void setup() {
  Serial.begin(115200);          // reaches the PC through the ST-LINK USB
  pinMode(LED_BUILTIN, OUTPUT);
  pinMode(FADE, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, !digitalRead(LED_BUILTIN));
  for (int v = 0; v < 256; v += 5) { analogWrite(FADE, v); delay(10); }
  Serial.println(millis());
}
`);
    return b.done();
  });
}

/* ---- Custom chips: the behaviour is written in JavaScript on the part ---- */
const CHIP_PROJECTS = [
  { k: 'inverter', title: 'Custom chip: Schmitt inverter', d: 'A custom chip turns a slow, noisy knob voltage into a clean inverted signal for an LED.',
    pins: 'VCC,GND,IN,OUT', code: null,
    wire: 'mcu:3V3>chip:VCC chip:GND>mcu:GND mcu:GND>pot:L pot:W>chip:IN pot:R>mcu:3V3 chip:OUT>rl:A rl:B>led:A led:K>mcu:GND',
    add: b => b.add('pot', 'pot', {}, { pos: 0.3 }).add('rl', 'resistor', { r: '220' }).add('led', 'led', { color: 'red' }),
    sketch: '// The circuit works without the board: the chip does it all.\nvoid setup() {}\nvoid loop() { delay(100); }' },
  { k: 'divider', title: 'Custom chip: divide by four', d: 'Write a frequency divider in JavaScript: the chip counts rising edges from the board and toggles two outputs at ÷2 and ÷4.',
    pins: 'VCC,GND,CLK,Q1,Q2',
    code: `// Divide-by-2 and divide-by-4 counter.
function step(io) {
  const s = io.state;
  const clk = io.read('CLK');
  if (clk && !s.last) s.n = ((s.n || 0) + 1) & 3;   // count rising edges
  s.last = clk;
  io.write('Q1', s.n & 1);
  io.write('Q2', s.n & 2);
  io.label('count ' + (s.n || 0));
}`,
    wire: 'mcu:3V3>chip:VCC chip:GND>mcu:GND mcu:D25>chip:CLK chip:Q1>r1:A r1:B>l1:A l1:K>mcu:GND chip:Q2>r2:A r2:B>l2:A l2:K>mcu:GND',
    add: b => b.add('r1', 'resistor', { r: '220' }).add('l1', 'led', { color: 'green' }).add('r2', 'resistor', { r: '220' }).add('l2', 'led', { color: 'yellow' }),
    sketch: 'const int CLK = 25;\n\nvoid setup() { pinMode(CLK, OUTPUT); }\n\n// a 2 Hz clock: the green LED changes at 1 Hz, the yellow one at 0.5 Hz\nvoid loop() {\n  digitalWrite(CLK, HIGH); delay(250);\n  digitalWrite(CLK, LOW);  delay(250);\n}' }
];
for (const X of CHIP_PROJECTS) {
  proj(`chip-${X.k}`, { title: X.title, cat: 'Logic', board: 'esp32_devkit', topic: `custom-chip-${X.k}`, desc: X.d }, () => {
    const b = PB('esp32_devkit');
    b.add('chip', 'custom_chip', X.code ? { pins: X.pins, code: X.code } : { pins: X.pins });
    X.add(b);
    b.ws(X.wire);
    b.code(X.sketch + '\n');
    return b.done();
  });
}

/* ---- L293D: two DC motors from an Arduino Uno ---- */
proj('l293d-two-motors', { title: 'L293D drives two DC motors', cat: 'Robots and motion', board: 'arduino_uno', topic: 'l293d-motor-driver',
  desc: 'The L293D chip runs two motors forwards, backwards and at different speeds: the inputs set the direction, PWM on the enable pins sets the speed. A 9 V battery powers the motors; the Uno powers the logic.' }, () => {
  const b = PB('arduino_uno');
  b.add('drv', 'l293d').add('bat', 'battery_9v').add('ml', 'dc_motor').add('mr', 'dc_motor');
  b.ws('mcu:5V>drv:VCC1 bat:P>drv:VCC2 bat:N>drv:GND drv:GND>mcu:GND mcu:D5>drv:EN12 mcu:D6>drv:EN34 mcu:D2>drv:1A mcu:D3>drv:2A mcu:D4>drv:3A mcu:D7>drv:4A drv:1Y>ml:A drv:2Y>ml:B drv:3Y>mr:A drv:4Y>mr:B');
  b.code(`
// L293D with two DC motors.
// Direction: 1A HIGH + 2A LOW turns the left motor one way, the opposite
// pair turns it the other way, both the same stops it (brake).
// Speed: PWM on EN12 (left) and EN34 (right), 0-255.
const int EN_L = 5, EN_R = 6;            // PWM pins
const int L1 = 2, L2 = 3, R1 = 4, R2 = 7;

void motor(int in1, int in2, int en, int speed) {   // speed -255..255
  digitalWrite(in1, speed > 0);
  digitalWrite(in2, speed < 0);
  analogWrite(en, abs(speed));
}

void setup() {
  int pins[] = {EN_L, EN_R, L1, L2, R1, R2};
  for (int i = 0; i < 6; i++) pinMode(pins[i], OUTPUT);
}

void loop() {
  motor(L1, L2, EN_L, 255);  motor(R1, R2, EN_R, 255);  delay(2000);   // forwards
  motor(L1, L2, EN_L, 150);  motor(R1, R2, EN_R, -150); delay(1500);   // spin on the spot
  motor(L1, L2, EN_L, -200); motor(R1, R2, EN_R, -200); delay(2000);   // backwards
  motor(L1, L2, EN_L, 0);    motor(R1, R2, EN_R, 0);    delay(1000);   // stop
}
`);
  return b.done();
});
