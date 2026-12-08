/* =====================================================================
 * ESPSIM — project library, batch 1
 * ---------------------------------------------------------------------
 * ESPSIM's own projects on popular maker topics (night lights, games,
 * timers, robots, home gadgets…). Every circuit, sketch and description
 * here was written for ESPSIM; none is copied from another simulator.
 *
 * These projects use free placement: the board sits on the left and each
 * part is laid out automatically in rows to its right, with wires running
 * straight from the board's pins to the parts. That keeps every project
 * readable at a glance, and the step-by-step guides (tutorials.js) work on
 * them exactly as on the breadboard projects.
 *
 * Builder API (on top of TB() from templates.js):
 *   const b = PB('esp32_devkit', 'mcu');   board placed, id 'mcu'
 *   b.add('d1', 'led', {color:'red'})       place the next part in the grid
 *   b.ws('mcu:D4>r1:A r1:B>d1:A d1:K>mcu:GND')   several wires at once
 *   b.led('d1', 'D4', 'red')                LED + 220 Ω resistor to GND
 *   b.code(`…sketch…`)                      sketch for the board
 * ===================================================================== */

/** Starts a project on `boardType`, with the board's id set to `id`. */
function PB(boardType, id = 'mcu') {
  const b = TB();
  const BX = 100, BY = 260;                 // board position
  b.part(id, boardType, BX, BY);
  const groups = [];                        // [[partId, …], …] laid out together
  let grouping = null;                      // non-null while led()/btn() add several parts
  b.add = (pid, type, props = {}, st) => {
    b.part(pid, type, 0, 0, props);         // final position is set in done()
    if (st) b.state(pid, st);
    if (grouping) grouping.push(pid); else groups.push([pid]);
    return b;
  };
  // 'a>b c>d' → one wire per pair
  b.ws = s => { s.trim().split(/\s+/).forEach(pair => { const [a, c] = pair.split('>'); b.w(a, c); }); return b; };
  const group = fn => { grouping = []; fn(); groups.push(grouping); grouping = null; return b; };
  // An LED with its series resistor, cathode to the board's ground.
  b.led = (did, pin, color = 'red', r = '220') => group(() => {
    const rid = 'r' + did;
    b.add(rid, 'resistor', { r }).add(did, 'led', { color });
    b.ws(`${id}:${pin}>${rid}:A ${rid}:B>${did}:A ${did}:K>${id}:GND`);
  });
  // A 2-pin pushbutton between a pin and ground (use INPUT_PULLUP).
  b.btn = (bid, pin) => b.add(bid, 'button2').ws(`${id}:${pin}>${bid}:A ${bid}:B>${id}:GND`);
  b.group = group;     // b.group(() => { b.add(…); b.add(…); }) keeps parts side by side
  const code = b.code;
  b.code = src => code(id, src);

  /* ---- automatic layout, run once everything is added ----
   * Each group of parts is placed next to the board pins it uses: groups
   * wired to the board's top header go in rows above the board, groups on
   * the bottom header go below it, sorted left to right by pin position so
   * wires stay short and rarely cross. Ground wires are then moved to the
   * nearest GND pin. */
  const done = b.done;
  b.done = () => {
    const d = done();
    const P = Object.fromEntries(d.parts.map(p => [p.id, p]));
    const board = P[id], bdef = PARTS[boardType];
    const bpins = bdef.pins(board);
    const [bx0, by0, bw, bh] = bdef.box(board);
    const top = Math.min(...bpins.map(q => q.y));
    const isPower = n => /^(GND|3V3|5V|VIN|VBUS|VSYS)/.test(n);
    const pinOf = (pid, n) => PARTS[P[pid].type].pins(P[pid]).find(q => q.n === n);
    const plan = groups.map(g => {
      // board pins this group connects to (signal pins preferred)
      const hits = [];
      for (const w of d.wires) for (const [me, other] of [[w.a, w.b], [w.b, w.a]])
        if (g.includes(me.p) && other.p === id) hits.push(bpins.find(q => q.n === other.n));
      const sig = hits.filter(q => q && !isPower(q.n));
      const use = sig.length ? sig : hits.filter(Boolean);
      const ax = use.length ? use.reduce((a, q) => a + q.x, 0) / use.length : 0;
      const above = !use.length || use.filter(q => q.y === top).length * 2 >= use.length;
      const boxes = g.map(pid => PARTS[P[pid].type].box(P[pid]));
      const w = boxes.reduce((a, bb) => a + bb[2], 0) + (g.length - 1) * 14;
      const h = Math.max(...boxes.map(bb => bb[3]));
      return { g, ax, above, boxes, w, h };
    });
    for (const above of [true, false]) {
      const list = plan.filter(q => q.above === above).sort((a, c) => a.ax - c.ax);
      const left = BX + bx0 - 60, maxRight = BX + bx0 + Math.max(bw, 520) + 560;   // rows may run past the board
      let cx = left, rowH = 0;
      // first row edge: just outside the board
      let edge = above ? BY + bx0 * 0 + by0 - 50 : BY + by0 + bh + 50;
      for (const it of list) {
        let x = Math.max(cx, BX + it.ax - it.w / 2);
        if (x + it.w > maxRight && cx > left) {          // new row, further from the board
          edge = above ? edge - rowH - 46 : edge + rowH + 46;
          cx = left; rowH = 0; x = Math.max(cx, BX + it.ax - it.w / 2);
        }
        let px = x;
        it.g.forEach((pid, i) => {
          const [ox, oy, w, h] = it.boxes[i];
          const part = P[pid];
          part.x = px - ox;
          part.y = above ? edge - (oy + h) : edge - oy;
          px += w + 14;
        });
        cx = x + it.w + 26; rowH = Math.max(rowH, it.h);
      }
    }
    // ground wires → nearest GND pin on the board
    const gnds = bpins.filter(q => q.label === 'GND');
    for (const w of d.wires) for (const [me, other] of [['a', 'b'], ['b', 'a']]) {
      if (w[me].p !== id || w[me].n.replace(/_\d+$/, '') !== 'GND' || w[other].p === id) continue;
      const op = P[w[other].p], q = pinOf(w[other].p, w[other].n);
      if (!q) continue;
      const [wx, wy] = pinWorld(op, q);
      // prefer a GND on the header facing the part, then the nearest one
      const facing = gnds.filter(g => (wy < BY + by0 + bh / 2) === (g.y === top));
      let best = null, bd = 1e9;
      for (const g of (facing.length ? facing : gnds)) { const dd = Math.hypot(BX + g.x - wx, BY + g.y - wy); if (dd < bd) { bd = dd; best = g; } }
      if (best) w[me].n = best.n;
    }
    return d;
  };
  return b;
}

/** Registers a batch-1 project. `meta.topic` notes the maker topic it covers. */
function proj(id, meta, build) { tpl(id, Object.assign({ level: 'Beginner' }, meta), build); }

// New categories for these projects, shown after "Sound" in the picker.
TEMPLATE_CATS.splice(TEMPLATE_CATS.indexOf('Sound') + 1, 0, 'Games', 'Home and safety', 'Robots and motion');

/* ===================== Lights ===================== */

proj('night-light', { title: 'Automatic night light', cat: 'Sensors', board: 'esp32_devkit', topic: 'night-light',
  desc: 'An LDR in a divider tells the ESP32 how bright the room is. Below a threshold the LED fades on. Drag on the LDR while running to change the light level.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('ldr', 'ldr', {}, { lux: 400 }).add('rfix', 'resistor', { r: '10k' }));
  // 3V3 → LDR → node (GPIO 34) → 10k → GND. More light = lower LDR resistance = higher voltage.
  b.ws('mcu:3V3>ldr:A ldr:B>mcu:D34 ldr:B>rfix:A rfix:B>mcu:GND');
  b.led('d1', 'D18', 'yellow');
  b.code(`
// Automatic night light
// The LDR and the 10 kΩ resistor form a voltage divider on GPIO 34.
// Bright room → LDR resistance drops → GPIO 34 voltage rises.
const int SENSE = 34;   // ADC1 input (input-only pin, fine for analogRead)
const int LED = 18;     // PWM output for the lamp
const int DARK = 2048;  // below this ADC reading we call it "dark" (about 10 lux, a dim room)

int level = 0;          // current LED brightness, 0..255

void setup() {
  Serial.begin(115200);
  ledcAttach(LED, 5000, 8);   // 5 kHz PWM, 8-bit duty (0..255)
}

void loop() {
  int light = analogRead(SENSE);
  // Fade towards the target instead of snapping, so the lamp feels natural.
  int target = light < DARK ? 255 : 0;
  if (level < target) level += 5;
  if (level > target) level -= 5;
  ledcWrite(LED, level);

  Serial.print("light:");
  Serial.print(light);
  Serial.print(" lamp:");
  Serial.println(level);
  delay(30);
}
`);
  return b.done();
});

proj('knight-rider', { title: 'Scanner lights', cat: 'ESP32', board: 'esp32_devkit', topic: 'knight-rider',
  desc: 'Six LEDs sweep back and forth with a short fading tail, driven from an array of pins.' }, () => {
  const b = PB('esp32_devkit');
  ['D13', 'D12', 'D14', 'D27', 'D26', 'D25'].forEach((p, i) => b.led('d' + i, p, 'red'));
  b.code(`
// Scanner lights: one bright LED runs back and forth, the LED it just
// left stays dimly lit to make a short tail.
const int PINS[] = {13, 12, 14, 27, 26, 25};
const int N = 6;

void setup() {
  for (int i = 0; i < N; i++) ledcAttach(PINS[i], 5000, 8);
}

// Lights LED 'pos' fully and 'prev' at a low level; all others off.
void show(int pos, int prev) {
  for (int i = 0; i < N; i++) {
    int duty = 0;
    if (i == pos) duty = 255;
    else if (i == prev) duty = 30;
    ledcWrite(PINS[i], duty);
  }
}

void loop() {
  for (int i = 0; i < N; i++) { show(i, i - 1); delay(80); }      // left → right
  for (int i = N - 1; i >= 0; i--) { show(i, i + 1); delay(80); } // right → left
}
`);
  return b.done();
});

proj('level-meter', { title: 'Knob level meter', cat: 'Inputs', board: 'esp32_devkit', topic: 'bar-chaser',
  desc: 'A potentiometer fills a five-LED bar graph, like a volume meter. Drag the knob while it runs.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pot', 'pot', { r: '10k' }, { pos: 0.4 }).ws('mcu:3V3>pot:L pot:W>mcu:D34 pot:R>mcu:GND');
  [['D13', 'green'], ['D12', 'green'], ['D14', 'yellow'], ['D27', 'yellow'], ['D26', 'red']].forEach(([p, c], i) => b.led('d' + i, p, c));
  b.code(`
// Knob level meter: the pot's position (0..4095) is split into five
// equal steps; each step lights one more LED.
const int POT = 34;
const int LEDS[] = {13, 12, 14, 27, 26};

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 5; i++) pinMode(LEDS[i], OUTPUT);
}

void loop() {
  int raw = analogRead(POT);
  int lit = map(raw, 0, 4095, 0, 5);   // how many LEDs to light
  for (int i = 0; i < 5; i++) digitalWrite(LEDS[i], i < lit ? HIGH : LOW);
  Serial.printf("raw %d -> %d LEDs\\n", raw, lit);
  delay(50);
}
`);
  return b.done();
});

proj('rgb-mixer', { title: 'RGB colour mixer', cat: 'Inputs', board: 'esp32_devkit', topic: 'rgb-mixer',
  desc: 'Three knobs set the red, green and blue brightness of one RGB LED, and the mix is printed as a hex colour.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pr', 'pot', {}, { pos: 0.8 }).add('pg', 'pot', {}, { pos: 0.3 }).add('pb', 'pot', {}, { pos: 0.5 });
  b.ws('mcu:3V3>pr:L pr:R>mcu:GND pr:W>mcu:D34 mcu:3V3>pg:L pg:R>mcu:GND pg:W>mcu:D35 mcu:3V3>pb:L pb:R>mcu:GND pb:W>mcu:D32');
  b.add('rr', 'resistor', { r: '220' }).add('rg', 'resistor', { r: '220' }).add('rb', 'resistor', { r: '220' }).add('rgb', 'rgb_led');
  b.ws('mcu:D25>rr:A rr:B>rgb:R mcu:D26>rg:A rg:B>rgb:G mcu:D27>rb:A rb:B>rgb:B rgb:K>mcu:GND');
  b.code(`
// RGB colour mixer: each pot is read on its own ADC pin and scaled
// from 12-bit (0..4095) to an 8-bit PWM duty (0..255).
const int POT_R = 34, POT_G = 35, POT_B = 32;
const int LED_R = 25, LED_G = 26, LED_B = 27;

void setup() {
  Serial.begin(115200);
  ledcAttach(LED_R, 5000, 8);
  ledcAttach(LED_G, 5000, 8);
  ledcAttach(LED_B, 5000, 8);
}

void loop() {
  int r = analogRead(POT_R) / 16;   // 4096 / 16 = 256 steps
  int g = analogRead(POT_G) / 16;
  int bl = analogRead(POT_B) / 16;
  ledcWrite(LED_R, r);
  ledcWrite(LED_G, g);
  ledcWrite(LED_B, bl);
  Serial.printf("#%02X%02X%02X\\n", r, g, bl);  // e.g. #CC4D80
  delay(100);
}
`);
  return b.done();
});

proj('police-lights', { title: 'Police lights and siren', cat: 'Sound', board: 'esp32_devkit', topic: 'police-siren',
  desc: 'Red and blue LEDs flash in turn while a passive buzzer sweeps up and down like a siren.' }, () => {
  const b = PB('esp32_devkit');
  b.led('dr', 'D18', 'red').led('db', 'D19', 'blue');
  b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
// Police lights and siren. The tone rises from 600 Hz to 1200 Hz and
// falls back; the lights swap every time the sweep changes direction.
const int RED = 18, BLUE = 19, BUZZER = 25;

void setup() {
  pinMode(RED, OUTPUT);
  pinMode(BLUE, OUTPUT);
}

void loop() {
  digitalWrite(RED, HIGH); digitalWrite(BLUE, LOW);
  for (int f = 600; f <= 1200; f += 20) { tone(BUZZER, f); delay(8); }  // rising
  digitalWrite(RED, LOW); digitalWrite(BLUE, HIGH);
  for (int f = 1200; f >= 600; f -= 20) { tone(BUZZER, f); delay(8); } // falling
}
`);
  return b.done();
});

proj('crosswalk', { title: 'Pedestrian crossing', cat: 'ESP32', board: 'esp32_devkit', topic: 'crosswalk',
  desc: 'Cars get green until someone presses the button; then the lights change, the walk LED lights and a beeper ticks.' }, () => {
  const b = PB('esp32_devkit');
  b.led('cr', 'D13', 'red').led('cy', 'D12', 'yellow').led('cg', 'D14', 'green').led('wk', 'D27', 'white');
  b.btn('btn', 'D4');
  b.add('bz', 'buzzer', { kind: 'active' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
// Pedestrian crossing.
// Normal state: cars green. A press is remembered, then the sequence
// green → amber → red (+ walk light and ticking) → back to green runs.
const int CAR_R = 13, CAR_Y = 12, CAR_G = 14, WALK = 27;
const int BUTTON = 4, BEEP = 25;

void cars(int r, int y, int g) {
  digitalWrite(CAR_R, r); digitalWrite(CAR_Y, y); digitalWrite(CAR_G, g);
}

void setup() {
  Serial.begin(115200);
  pinMode(CAR_R, OUTPUT); pinMode(CAR_Y, OUTPUT); pinMode(CAR_G, OUTPUT);
  pinMode(WALK, OUTPUT); pinMode(BEEP, OUTPUT);
  pinMode(BUTTON, INPUT_PULLUP);   // pressed = LOW
  cars(LOW, LOW, HIGH);
}

void loop() {
  if (digitalRead(BUTTON) == LOW) {
    Serial.println("Request received, changing lights");
    delay(1000);
    cars(LOW, HIGH, LOW);  delay(1500);          // amber
    cars(HIGH, LOW, LOW);                         // red for cars
    digitalWrite(WALK, HIGH);
    for (int i = 0; i < 8; i++) {                 // ~4 s of ticking
      digitalWrite(BEEP, HIGH); delay(60);
      digitalWrite(BEEP, LOW);  delay(440);
    }
    digitalWrite(WALK, LOW);
    cars(LOW, HIGH, LOW);  delay(1000);          // amber again
    cars(LOW, LOW, HIGH);                         // back to green
  }
}
`);
  return b.done();
});

proj('neopixel-distance', { title: 'Distance colour ring', cat: 'Sensors', level: 'Intermediate', board: 'esp32_devkit', topic: 'distance-rainbow',
  desc: 'An HC-SR04 measures distance and a 12-LED ring shows it: more LEDs and a redder colour as things get closer.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('us', 'hcsr04', {}, { cm: 40 }).add('re1', 'resistor', { r: '1k' }).add('re2', 'resistor', { r: '2k' }));
  // ECHO is a 5 V signal: 1k/2k divider → about 3.3 V for the ESP32.
  b.ws('mcu:VIN>us:VCC us:GND>mcu:GND mcu:D5>us:TRIG us:ECHO>re1:A re1:B>mcu:D18 re1:B>re2:A re2:B>mcu:GND');
  b.add('ring', 'neopixel_ring').ws('mcu:VIN>ring:VCC ring:GND>mcu:GND mcu:D23>ring:DIN');
  b.code(`
#include <Adafruit_NeoPixel.h>
// Distance colour ring.
// 0..100 cm is mapped onto the ring: closer = more LEDs and a hue that
// slides from green (far) to red (near).
const int TRIG = 5, ECHO = 18, RING_PIN = 23, COUNT = 12;
Adafruit_NeoPixel ring(COUNT, RING_PIN, NEO_GRB + NEO_KHZ800);

// One HC-SR04 reading in cm (0 when nothing echoes back).
float readCm() {
  digitalWrite(TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH); delayMicroseconds(10);   // 10 µs trigger pulse
  digitalWrite(TRIG, LOW);
  long us = pulseIn(ECHO, HIGH, 30000);               // time of flight
  return us / 58.0;                                   // sound: ~58 µs per cm, there and back
}

void setup() {
  Serial.begin(115200);
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  ring.begin();
  ring.setBrightness(80);
}

void loop() {
  float cm = readCm();
  if (cm <= 0 || cm > 100) cm = 100;
  int lit = map((int)cm, 100, 0, 1, COUNT);           // near = more LEDs
  long hue = map((int)cm, 0, 100, 0, 21845);          // 0 = red, 21845 = green
  ring.clear();
  for (int i = 0; i < lit; i++) ring.setPixelColor(i, ring.ColorHSV(hue, 255, 255));
  ring.show();
  Serial.printf("%.0f cm, %d LEDs\\n", cm, lit);
  delay(100);
}
`);
  return b.done();
});

/* ===================== Sensors and displays ===================== */

proj('lcd-climate', { title: 'LCD climate display', cat: 'Displays', board: 'esp32_devkit', topic: 'lcd-i2c-thermometer',
  desc: 'A DHT22 measures temperature and humidity and a 16×2 I²C LCD shows both, with a comfort word on the second line.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('dht', 'dht22', {}, { t: 23.5, h: 48 }).add('rpu', 'resistor', { r: '10k' }));
  b.ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D4 mcu:3V3>rpu:A rpu:B>dht:DATA');
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.code(`
#include <DHT.h>
#include <LiquidCrystal_I2C.h>
// LCD climate display.
// Line 1: temperature and humidity. Line 2: a simple comfort label.
DHT dht(4, DHT22);                    // data on GPIO 4, 10k pull-up to 3V3
LiquidCrystal_I2C lcd(0x27, 16, 2);   // PCF8574 backpack at address 0x27

void setup() {
  dht.begin();
  lcd.init();
  lcd.backlight();
  lcd.print("Reading...");
}

void loop() {
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  lcd.clear();
  if (isnan(t) || isnan(h)) {          // sensor missing or miswired
    lcd.print("Sensor error");
  } else {
    lcd.setCursor(0, 0);
    lcd.print(t, 1); lcd.print((char)223); lcd.print("C  ");   // 223 = degree sign on HD44780
    lcd.print(h, 0); lcd.print("%");
    lcd.setCursor(0, 1);
    if (t < 18) lcd.print("Chilly");
    else if (t > 27) lcd.print("Warm");
    else if (h > 65) lcd.print("Humid");
    else lcd.print("Comfortable");
  }
  delay(2000);                          // DHT22 needs ~2 s between reads
}
`);
  return b.done();
});

proj('oled-weather', { title: 'OLED weather station', cat: 'Displays', level: 'Intermediate', board: 'esp32_devkit', topic: 'weather-station',
  desc: 'A BMP280 (pressure) and a DHT22 (humidity) share an OLED that shows all three readings and a pressure trend arrow.' }, () => {
  const b = PB('esp32_devkit');
  b.add('bmp', 'bmp280').ws('mcu:3V3>bmp:VCC bmp:GND>mcu:GND mcu:D22>bmp:SCL mcu:D21>bmp:SDA');
  b.group(() => b.add('dht', 'dht22').add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D4 mcu:3V3>rpu:A rpu:B>dht:DATA'));
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`
#include <Adafruit_BMP280.h>
#include <Adafruit_SSD1306.h>
#include <DHT.h>
// OLED weather station. The BMP280 and the OLED share the I²C bus
// (SDA 21, SCL 22) at different addresses; the DHT22 is on GPIO 4.
Adafruit_BMP280 bmp;
Adafruit_SSD1306 display(128, 64, &Wire, -1);
DHT dht(4, DHT22);
float lastP = 0;     // previous pressure, for the trend

void setup() {
  Serial.begin(115200);
  if (!bmp.begin(0x76)) Serial.println("BMP280 not found");
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) Serial.println("OLED not found");
  dht.begin();
}

void loop() {
  float t = bmp.readTemperature();
  float p = bmp.readPressure() / 100.0;   // Pa → hPa
  float h = dht.readHumidity();

  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(2);
  display.setCursor(0, 0);
  display.print(t, 1); display.print(" C");
  display.setTextSize(1);
  display.setCursor(0, 24);
  display.print("Pressure "); display.print(p, 1); display.print(" hPa");
  display.setCursor(0, 36);
  display.print("Humidity "); display.print(h, 0); display.print(" %");
  display.setCursor(0, 52);
  // Rising pressure usually means fairer weather, falling means change.
  if (lastP == 0 || abs(p - lastP) < 0.2) display.print("Trend: steady");
  else if (p > lastP) display.print("Trend: rising");
  else display.print("Trend: falling");
  display.display();
  lastP = p;
  delay(2000);
}
`);
  return b.done();
});

proj('parking-aid', { title: 'Parking distance aid', cat: 'Sensors', board: 'esp32_devkit', topic: 'laser-ruler',
  desc: 'An ultrasonic sensor drives three LEDs and a beeper that beeps faster as an object gets closer. Drag the sensor to move the object.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('us', 'hcsr04', {}, { cm: 60 }).add('re1', 'resistor', { r: '1k' }).add('re2', 'resistor', { r: '2k' }));
  b.ws('mcu:VIN>us:VCC us:GND>mcu:GND mcu:D5>us:TRIG us:ECHO>re1:A re1:B>mcu:D18 re1:B>re2:A re2:B>mcu:GND');
  b.led('dg', 'D13', 'green').led('dy', 'D12', 'yellow').led('dr', 'D14', 'red');
  b.add('bz', 'buzzer', { kind: 'active' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
// Parking distance aid.
//  > 80 cm : green          40–80 cm : amber, slow beeps
//  15–40 cm: red, fast beeps  < 15 cm : red, continuous tone
const int TRIG = 5, ECHO = 18, GREEN = 13, AMBER = 12, RED = 14, BEEP = 25;

float readCm() {
  digitalWrite(TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  long us = pulseIn(ECHO, HIGH, 30000);
  return us ? us / 58.0 : 400;      // no echo → treat as far away
}

void lights(int g, int a, int r) {
  digitalWrite(GREEN, g); digitalWrite(AMBER, a); digitalWrite(RED, r);
}

void setup() {
  Serial.begin(115200);
  pinMode(TRIG, OUTPUT); pinMode(ECHO, INPUT);
  pinMode(GREEN, OUTPUT); pinMode(AMBER, OUTPUT); pinMode(RED, OUTPUT); pinMode(BEEP, OUTPUT);
}

void loop() {
  float cm = readCm();
  Serial.printf("%.0f cm\\n", cm);
  if (cm > 80)      { lights(1, 0, 0); digitalWrite(BEEP, LOW); delay(100); }
  else if (cm > 40) { lights(0, 1, 0); digitalWrite(BEEP, HIGH); delay(60); digitalWrite(BEEP, LOW); delay(440); }
  else if (cm > 15) { lights(0, 0, 1); digitalWrite(BEEP, HIGH); delay(60); digitalWrite(BEEP, LOW); delay(140); }
  else              { lights(0, 0, 1); digitalWrite(BEEP, HIGH); delay(100); }
}
`);
  return b.done();
});

proj('visitor-counter', { title: 'Doorway visitor counter', cat: 'Sensors', board: 'esp32_devkit', topic: 'visitor-counter',
  desc: 'Counts people passing an ultrasonic sensor in a doorway and shows the total on an LCD. Move the slider under 50 cm and back to count one.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('us', 'hcsr04', {}, { cm: 120 }).add('re1', 'resistor', { r: '1k' }).add('re2', 'resistor', { r: '2k' }));
  b.ws('mcu:VIN>us:VCC us:GND>mcu:GND mcu:D5>us:TRIG us:ECHO>re1:A re1:B>mcu:D18 re1:B>re2:A re2:B>mcu:GND');
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.code(`
#include <LiquidCrystal_I2C.h>
// Doorway visitor counter.
// Someone is "in the doorway" while the distance is below 50 cm. We count
// on the change from clear → blocked, so a person standing still is
// counted once, not on every reading.
const int TRIG = 5, ECHO = 18;
LiquidCrystal_I2C lcd(0x27, 16, 2);
int visitors = 0;
bool blocked = false;

float readCm() {
  digitalWrite(TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  long us = pulseIn(ECHO, HIGH, 30000);
  return us ? us / 58.0 : 400;
}

void showCount() {
  lcd.setCursor(0, 1);
  lcd.print("Count: ");
  lcd.print(visitors);
  lcd.print("     ");     // wipe leftover digits
}

void setup() {
  pinMode(TRIG, OUTPUT); pinMode(ECHO, INPUT);
  lcd.init(); lcd.backlight();
  lcd.print("Visitors today");
  showCount();
}

void loop() {
  bool now = readCm() < 50;
  if (now && !blocked) { visitors++; showCount(); }   // rising edge only
  blocked = now;
  delay(80);
}
`);
  return b.done();
});

proj('ntc-thermometer', { title: 'Thermistor thermometer', cat: 'Sensors', board: 'esp32_devkit', topic: 'ntc-thermometer',
  desc: 'A 10k NTC thermistor and the Beta equation turn an ADC reading into degrees, shown on an OLED with a bar.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('ntc', 'ntc', {}, { t: 24 }).add('rfix', 'resistor', { r: '10k' }));
  // 3V3 → 10k → node (GPIO 34) → NTC → GND
  b.ws('mcu:3V3>rfix:A rfix:B>mcu:D34 rfix:B>ntc:A ntc:B>mcu:GND');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`
#include <Adafruit_SSD1306.h>
// Thermistor thermometer.
// 1. Divider: Vout = 3.3 * Rntc / (10k + Rntc)  → solve for Rntc.
// 2. Beta equation: 1/T = 1/T25 + ln(R/R25)/B  (T in kelvin, T25 = 298.15 K).
const int SENSE = 34;
const float R_FIXED = 10000.0, R_25 = 10000.0, T_25 = 298.15, BETA = 3950.0;  // R_25: NTC resistance at 25 °C
Adafruit_SSD1306 display(128, 64, &Wire, -1);

void setup() {
  Serial.begin(115200);
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
}

void loop() {
  int raw = analogRead(SENSE);
  if (raw < 1) raw = 1;
  if (raw > 4094) raw = 4094;
  float r = R_FIXED * raw / (4095.0 - raw);            // thermistor resistance
  float kelvin = 1.0 / (1.0 / T_25 + log(r / R_25) / BETA);
  float c = kelvin - 273.15;

  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(3);
  display.setCursor(0, 8);
  display.print(c, 1);
  display.setTextSize(1);
  display.print(" C");
  // bar from -10 °C to 50 °C
  int w = constrain(map((int)c, -10, 50, 0, 128), 0, 128);
  display.drawRect(0, 48, 128, 10, SSD1306_WHITE);
  display.fillRect(0, 48, w, 10, SSD1306_WHITE);
  display.display();
  Serial.printf("R = %.0f ohm, T = %.2f C\\n", r, c);
  delay(500);
}
`);
  return b.done();
});

proj('love-meter', { title: 'Hand-warmth meter', cat: 'Sensors', board: 'esp32_devkit', topic: 'love-meter',
  desc: 'Hold the thermistor (raise its temperature in the inspector) and watch up to four LEDs light as it warms above room temperature.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('ntc', 'ntc', {}, { t: 22 }).add('rfix', 'resistor', { r: '10k' }));
  b.ws('mcu:3V3>rfix:A rfix:B>mcu:D34 rfix:B>ntc:A ntc:B>mcu:GND');
  ['D13', 'D12', 'D14', 'D27'].forEach((p, i) => b.led('d' + i, p, i < 2 ? 'yellow' : 'red'));
  b.code(`
// Hand-warmth meter.
// The first reading is taken as room temperature; every 2 °C above it
// lights one more LED.
const int SENSE = 34;
const int LEDS[] = {13, 12, 14, 27};
float baseline;

float readC() {
  int raw = constrain(analogRead(SENSE), 1, 4094);
  float r = 10000.0 * raw / (4095.0 - raw);
  return 1.0 / (1.0 / 298.15 + log(r / 10000.0) / 3950.0) - 273.15;
}

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 4; i++) pinMode(LEDS[i], OUTPUT);
  baseline = readC();
  Serial.printf("Room temperature: %.1f C\\n", baseline);
}

void loop() {
  float c = readC();
  int lit = constrain((int)((c - baseline) / 2.0), 0, 4);
  for (int i = 0; i < 4; i++) digitalWrite(LEDS[i], i < lit ? HIGH : LOW);
  Serial.printf("%.1f C  (+%.1f)\\n", c, c - baseline);
  delay(200);
}
`);
  return b.done();
});

proj('light-theremin', { title: 'Light theremin', cat: 'Sound', board: 'esp32_devkit', topic: 'light-theremin',
  desc: 'Wave a hand over the LDR: the amount of light sets the pitch of a passive buzzer. Drag on the LDR while running.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('ldr', 'ldr', {}, { lux: 300 }).add('rfix', 'resistor', { r: '10k' }));
  b.ws('mcu:3V3>ldr:A ldr:B>mcu:D34 ldr:B>rfix:A rfix:B>mcu:GND');
  b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
// Light theremin: brighter light → higher note.
const int SENSE = 34, BUZZER = 25;

void setup() {
  Serial.begin(115200);
}

void loop() {
  int light = analogRead(SENSE);                 // 0..4095
  int freq = map(light, 0, 4095, 120, 1500);     // pitch range in Hz
  tone(BUZZER, freq);
  Serial.printf("light %d -> %d Hz\\n", light, freq);
  delay(20);
}
`);
  return b.done();
});

/* ===================== Timers and tools ===================== */

proj('reaction-timer', { title: 'Reaction timer', cat: 'Games', board: 'esp32_devkit', topic: 'reaction-timer',
  desc: 'After a random wait the LED lights; press the button as fast as you can. Your time in milliseconds appears in the serial monitor.' }, () => {
  const b = PB('esp32_devkit');
  b.led('d1', 'D18', 'green').btn('btn', 'D4');
  b.code(`
// Reaction timer.
// Pressing before the LED lights counts as a false start.
const int LED = 18, BUTTON = 4;

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  pinMode(BUTTON, INPUT_PULLUP);
  randomSeed(analogRead(36));         // a floating pin gives a varied seed
  Serial.println("Get ready...");
}

void loop() {
  delay(random(1500, 4000));          // unpredictable wait
  if (digitalRead(BUTTON) == LOW) {   // already pressing = cheating
    Serial.println("False start! Release and try again.");
    while (digitalRead(BUTTON) == LOW) delay(10);
    return;
  }
  digitalWrite(LED, HIGH);
  unsigned long start = millis();
  while (digitalRead(BUTTON) == HIGH) delay(1);   // wait for the press
  unsigned long ms = millis() - start;
  digitalWrite(LED, LOW);
  Serial.printf("Reaction time: %lu ms\\n", ms);
  while (digitalRead(BUTTON) == LOW) delay(10);   // wait for release
  Serial.println("Again...");
}
`);
  return b.done();
});

proj('lcd-stopwatch', { title: 'LCD stopwatch', cat: 'Displays', board: 'esp32_devkit', topic: 'lcd-stopwatch',
  desc: 'Start/stop and lap/reset buttons with a 16×2 LCD showing minutes, seconds and hundredths.' }, () => {
  const b = PB('esp32_devkit');
  b.btn('bStart', 'D4').btn('bReset', 'D15');
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.code(`
#include <LiquidCrystal_I2C.h>
// LCD stopwatch.
// Button 1 (GPIO 4): start / stop.  Button 2 (GPIO 15): lap while
// running, reset while stopped. Time is kept with millis().
const int B_START = 4, B_RESET = 15;
LiquidCrystal_I2C lcd(0x27, 16, 2);
bool running = false;
unsigned long startAt = 0, elapsed = 0;
int lastStart = HIGH, lastReset = HIGH;

// Prints a time as mm:ss.hh at the given row.
void showTime(int row, unsigned long ms) {
  char buf[17];
  sprintf(buf, "%02lu:%02lu.%02lu", ms / 60000, (ms / 1000) % 60, (ms / 10) % 100);
  lcd.setCursor(0, row);
  lcd.print(row == 0 ? "Time " : "Lap  ");
  lcd.print(buf);
}

void setup() {
  pinMode(B_START, INPUT_PULLUP);
  pinMode(B_RESET, INPUT_PULLUP);
  lcd.init(); lcd.backlight();
  showTime(0, 0);
}

void loop() {
  int s = digitalRead(B_START), r = digitalRead(B_RESET);
  if (s == LOW && lastStart == HIGH) {             // start/stop pressed
    if (running) elapsed += millis() - startAt;
    else startAt = millis();
    running = !running;
  }
  if (r == LOW && lastReset == HIGH) {             // lap/reset pressed
    if (running) showTime(1, elapsed + millis() - startAt);
    else { elapsed = 0; lcd.clear(); }
  }
  lastStart = s; lastReset = r;
  showTime(0, running ? elapsed + millis() - startAt : elapsed);
  delay(30);
}
`);
  return b.done();
});

proj('pomodoro', { title: 'Focus timer', cat: 'Displays', board: 'esp32_devkit', topic: 'pomodoro-timer',
  desc: 'A 25-minute work / 5-minute break timer on an LCD with a buzzer at each change. Run at 10× speed to watch a full cycle.' }, () => {
  const b = PB('esp32_devkit');
  b.btn('btn', 'D4');
  b.add('bz', 'buzzer', { kind: 'active' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.code(`
#include <LiquidCrystal_I2C.h>
// Focus timer: work for WORK_MIN minutes, rest for BREAK_MIN, repeat.
// The button pauses and resumes.
const int BUTTON = 4, BEEP = 25;
const int WORK_MIN = 25, BREAK_MIN = 5;
LiquidCrystal_I2C lcd(0x27, 16, 2);

bool working = true, paused = false;
long left;                    // seconds left in this phase
int lastBtn = HIGH;
unsigned long lastTick = 0;

void beep(int n) {
  for (int i = 0; i < n; i++) { digitalWrite(BEEP, HIGH); delay(120); digitalWrite(BEEP, LOW); delay(120); }
}

void draw() {
  char buf[17];
  lcd.setCursor(0, 0);
  lcd.print(working ? "Work      " : "Break     ");
  lcd.print(paused ? "paused" : "      ");
  sprintf(buf, "%02ld:%02ld", left / 60, left % 60);
  lcd.setCursor(0, 1);
  lcd.print(buf);
}

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(BEEP, OUTPUT);
  lcd.init(); lcd.backlight();
  left = WORK_MIN * 60L;
  draw();
}

void loop() {
  int btn = digitalRead(BUTTON);
  if (btn == LOW && lastBtn == HIGH) { paused = !paused; draw(); }
  lastBtn = btn;
  if (!paused && millis() - lastTick >= 1000) {   // one second passed
    lastTick = millis();
    left--;
    if (left < 0) {                               // phase over: switch
      working = !working;
      left = (working ? WORK_MIN : BREAK_MIN) * 60L;
      beep(working ? 2 : 3);
    }
    draw();
  }
  delay(20);
}
`);
  return b.done();
});

proj('metronome', { title: 'Metronome', cat: 'Sound', board: 'esp32_devkit', topic: 'metronome',
  desc: 'A knob sets the tempo from 40 to 208 BPM; the buzzer clicks and the LED flashes, with an accent on beat one.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pot', 'pot', {}, { pos: 0.45 }).ws('mcu:3V3>pot:L pot:W>mcu:D34 pot:R>mcu:GND');
  b.led('d1', 'D18', 'red');
  b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
// Metronome. Four beats to a bar; beat one is higher and longer.
const int POT = 34, LED = 18, BUZZER = 25;
int beat = 0;

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
}

void loop() {
  int bpm = map(analogRead(POT), 0, 4095, 40, 208);
  long period = 60000L / bpm;              // ms between beats
  bool accent = (beat == 0);
  digitalWrite(LED, HIGH);
  tone(BUZZER, accent ? 1760 : 880);
  delay(accent ? 60 : 30);
  noTone(BUZZER);
  digitalWrite(LED, LOW);
  Serial.printf("%d BPM  beat %d\\n", bpm, beat + 1);
  beat = (beat + 1) % 4;
  delay(period - (accent ? 60 : 30));
}
`);
  return b.done();
});

proj('morse-sender', { title: 'Morse code sender', cat: 'Sound', board: 'esp32_devkit', topic: 'morse-sender',
  desc: 'Type a message in the serial monitor and the ESP32 flashes and beeps it in Morse code.' }, () => {
  const b = PB('esp32_devkit');
  b.led('d1', 'D18', 'yellow');
  b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
// Morse code sender.
// Timing follows the usual rule: dot = 1 unit, dash = 3, gap inside a
// letter = 1, between letters = 3, between words = 7.
const int LED = 18, BUZZER = 25, UNIT = 90;     // ms per unit
const char* CODES[] = {".-", "-...", "-.-.", "-..", ".", "..-.", "--.", "....", "..", ".---",
  "-.-", ".-..", "--", "-.", "---", ".--.", "--.-", ".-.", "...", "-", "..-", "...-", ".--",
  "-..-", "-.--", "--.."};
const char* DIGITS[] = {"-----", ".----", "..---", "...--", "....-", ".....", "-....", "--...", "---..", "----."};

void signal(int units) {
  digitalWrite(LED, HIGH); tone(BUZZER, 700);
  delay(units * UNIT);
  digitalWrite(LED, LOW); noTone(BUZZER);
  delay(UNIT);                                   // gap after each symbol
}

void sendChar(char c) {
  String code = "";
  if (c >= 'a' && c <= 'z') c = c - 32;          // to upper case
  if (c >= 'A' && c <= 'Z') code = CODES[c - 'A'];
  else if (c >= '0' && c <= '9') code = DIGITS[c - '0'];
  else if (c == ' ') { delay(4 * UNIT); return; } // word gap (7 total)
  else return;                                    // skip anything else
  for (int i = 0; i < code.length(); i++) signal(code[i] == '.' ? 1 : 3);
  delay(2 * UNIT);                                // letter gap (3 total)
}

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  Serial.println("Type a message and press Enter");
}

void loop() {
  if (Serial.available()) {
    String msg = Serial.readStringUntil('\\n');
    Serial.print("Sending: "); Serial.println(msg);
    for (int i = 0; i < msg.length(); i++) sendChar(msg[i]);
    Serial.println("Done");
  }
}
`);
  return b.done();
});

proj('kitchen-timer', { title: 'Kitchen timer', cat: 'Displays', board: 'esp32_devkit', topic: 'kitchen-timer',
  desc: 'Turn the knob to set 1 to 60 minutes, press start, and the 4-digit time counts down on the LCD; the buzzer sounds at zero.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pot', 'pot', {}, { pos: 0.1 }).ws('mcu:3V3>pot:L pot:W>mcu:D34 pot:R>mcu:GND');
  b.btn('btn', 'D4');
  b.add('bz', 'buzzer', { kind: 'active' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.code(`
#include <LiquidCrystal_I2C.h>
// Kitchen timer.
// While idle the knob sets the minutes; the button starts or cancels.
const int POT = 34, BUTTON = 4, BEEP = 25;
LiquidCrystal_I2C lcd(0x27, 16, 2);
bool running = false;
long left = 0;                  // seconds remaining
unsigned long lastTick = 0;
int lastBtn = HIGH;

void show(const char* label, long secs) {
  char buf[17];
  sprintf(buf, "%-8s%02ld:%02ld  ", label, secs / 60, secs % 60);
  lcd.setCursor(0, 0);
  lcd.print(buf);
}

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(BEEP, OUTPUT);
  lcd.init(); lcd.backlight();
  lcd.setCursor(0, 1);
  lcd.print("Knob sets time");
}

void loop() {
  int btn = digitalRead(BUTTON);
  bool pressed = (btn == LOW && lastBtn == HIGH);
  lastBtn = btn;

  if (!running) {
    int minutes = map(analogRead(POT), 0, 4095, 1, 60);
    show("Set", minutes * 60L);
    if (pressed) { left = minutes * 60L; running = true; lastTick = millis(); }
  } else {
    if (pressed) { running = false; return; }      // cancel
    if (millis() - lastTick >= 1000) { lastTick = millis(); left--; }
    show("Left", left);
    if (left <= 0) {
      running = false;
      lcd.setCursor(0, 1); lcd.print("Time is up!    ");
      for (int i = 0; i < 6; i++) { digitalWrite(BEEP, HIGH); delay(200); digitalWrite(BEEP, LOW); delay(150); }
      lcd.setCursor(0, 1); lcd.print("Knob sets time");
    }
  }
  delay(30);
}
`);
  return b.done();
});

/* ===================== Games ===================== */

proj('led-simon', { title: 'Memory colour game', cat: 'Games', level: 'Intermediate', board: 'esp32_devkit', topic: 'arcade-simon',
  desc: 'Four coloured LEDs play a growing sequence; repeat it on the four buttons. Each colour has its own note.' }, () => {
  const b = PB('esp32_devkit');
  [['D13', 'red'], ['D12', 'green'], ['D14', 'blue'], ['D27', 'yellow']].forEach(([p, c], i) => b.led('d' + i, p, c));
  ['D4', 'D15', 'D18', 'D19'].forEach((p, i) => b.btn('b' + i, p));
  b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
// Memory colour game.
// Each round adds one random colour. Watch, then press the buttons in
// the same order. A mistake plays a low tone and starts over.
const int LEDS[] = {13, 12, 14, 27};
const int BTNS[] = {4, 15, 18, 19};
const int NOTES[] = {330, 392, 494, 587};   // E4, G4, B4, D5
const int BUZZER = 25, MAXLEN = 32;
int seq[MAXLEN];
int len = 0;

void flash(int i, int ms) {
  digitalWrite(LEDS[i], HIGH); tone(BUZZER, NOTES[i]);
  delay(ms);
  digitalWrite(LEDS[i], LOW); noTone(BUZZER);
  delay(120);
}

// Waits for any button and returns its index (and waits for release).
int waitButton() {
  while (true) {
    for (int i = 0; i < 4; i++) {
      if (digitalRead(BTNS[i]) == LOW) {
        flash(i, 200);
        while (digitalRead(BTNS[i]) == LOW) delay(5);
        return i;
      }
    }
    delay(5);
  }
}

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 4; i++) { pinMode(LEDS[i], OUTPUT); pinMode(BTNS[i], INPUT_PULLUP); }
  randomSeed(analogRead(36));
}

void loop() {
  seq[len++] = random(4);                    // grow the sequence
  Serial.printf("Round %d\\n", len);
  delay(500);
  for (int i = 0; i < len; i++) flash(seq[i], 350);
  for (int i = 0; i < len; i++) {
    if (waitButton() != seq[i]) {            // wrong button
      tone(BUZZER, 110); delay(700); noTone(BUZZER);
      Serial.printf("Game over. Score: %d\\n", len - 1);
      len = 0;
      delay(800);
      return;
    }
  }
  if (len == MAXLEN) { Serial.println("You win!"); len = 0; }
}
`);
  return b.done();
});

proj('whack-a-mole', { title: 'Whack-a-light', cat: 'Games', board: 'esp32_devkit', topic: 'whack-a-mole',
  desc: 'A random LED lights for a moment; hit its button before it goes out. The game speeds up as your score climbs.' }, () => {
  const b = PB('esp32_devkit');
  [['D13', 'red'], ['D12', 'yellow'], ['D14', 'green']].forEach(([p, c], i) => b.led('d' + i, p, c));
  ['D4', 'D15', 'D18'].forEach((p, i) => b.btn('b' + i, p));
  b.code(`
// Whack-a-light. Three misses and the game restarts.
const int LEDS[] = {13, 12, 14};
const int BTNS[] = {4, 15, 18};
int score = 0, misses = 0;

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 3; i++) { pinMode(LEDS[i], OUTPUT); pinMode(BTNS[i], INPUT_PULLUP); }
  randomSeed(analogRead(36));
}

void loop() {
  int target = random(3);
  int window = max(300, 1200 - score * 40);    // less time as you score
  digitalWrite(LEDS[target], HIGH);
  unsigned long start = millis();
  int hit = -1;
  while (millis() - start < window && hit < 0) {
    for (int i = 0; i < 3; i++) if (digitalRead(BTNS[i]) == LOW) hit = i;
    delay(2);
  }
  digitalWrite(LEDS[target], LOW);
  if (hit == target) score++;
  else misses++;
  Serial.printf("Score %d  Misses %d\\n", score, misses);
  if (misses >= 3) {
    Serial.printf("Game over with %d points\\n", score);
    score = 0; misses = 0;
    delay(1500);
  }
  while (hit >= 0 && digitalRead(BTNS[hit]) == LOW) delay(5);  // wait for release
  delay(random(200, 700));
}
`);
  return b.done();
});

proj('oled-dice', { title: 'OLED dice', cat: 'Games', board: 'esp32_devkit', topic: 'oled-dice',
  desc: 'Press the button to roll: the face tumbles for a moment and lands on a random number, drawn with pips on the OLED.' }, () => {
  const b = PB('esp32_devkit');
  b.btn('btn', 'D4');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`
#include <Adafruit_SSD1306.h>
// OLED dice. Pips are drawn from a table of which of the seven pip
// positions (corners, middles, centre) each face uses.
Adafruit_SSD1306 display(128, 64, &Wire, -1);
const int BUTTON = 4;
// pip positions on a 48×48 face whose top-left is (40, 8)
const int PX[] = {52, 76, 52, 76, 52, 76, 64};
const int PY[] = {20, 20, 32, 32, 44, 44, 32};
// for faces 1..6: bitmask of which positions are used
const int FACE[] = {0b1000000, 0b0100100, 0b1100100, 0b0110011, 0b1110011, 0b0111111};

void drawFace(int n) {
  display.clearDisplay();
  display.drawRoundRect(40, 8, 48, 48, 6, SSD1306_WHITE);
  for (int i = 0; i < 7; i++)
    if (FACE[n - 1] & (1 << (6 - i))) display.fillCircle(PX[i], PY[i], 4, SSD1306_WHITE);
  display.display();
}

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  randomSeed(analogRead(36));
  drawFace(6);
}

void loop() {
  if (digitalRead(BUTTON) == LOW) {
    for (int i = 0; i < 10; i++) { drawFace(random(1, 7)); delay(40 + i * 15); }  // tumbling, slowing down
    drawFace(random(1, 7));
    while (digitalRead(BUTTON) == LOW) delay(10);
  }
}
`);
  return b.done();
});

proj('oled-jumper', { title: 'OLED jumping game', cat: 'Games', level: 'Intermediate', board: 'esp32_devkit', topic: 'dino-game',
  desc: 'A runner on the OLED jumps over scrolling blocks when you press the button. Score goes up with every block cleared.' }, () => {
  const b = PB('esp32_devkit');
  b.btn('btn', 'D4');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`
#include <Adafruit_SSD1306.h>
// OLED jumping game.
// Simple physics: when you jump, vertical speed starts at -JUMP and
// gravity adds GRAV every frame until the runner lands again.
Adafruit_SSD1306 display(128, 64, &Wire, -1);
const int BUTTON = 4, GROUND = 54;
const float GRAV = 0.9, JUMP = 7.5;
float y = GROUND, vy = 0;
int blockX = 128, score = 0, speed = 3;
bool over = false;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.setTextColor(SSD1306_WHITE);
}

void loop() {
  bool press = digitalRead(BUTTON) == LOW;
  if (over) {                                 // wait for a press to restart
    if (press) { over = false; score = 0; speed = 3; blockX = 128; y = GROUND; vy = 0; delay(200); }
    return;
  }
  if (press && y >= GROUND) vy = -JUMP;       // only jump from the ground
  vy += GRAV;
  y += vy;
  if (y > GROUND) { y = GROUND; vy = 0; }

  blockX -= speed;
  if (blockX < -8) { blockX = 128 + random(0, 40); score++; if (score % 5 == 0) speed++; }

  // collision: runner is x 10..18, block is 8 wide and 12 tall
  if (blockX < 18 && blockX + 8 > 10 && y > GROUND - 12) over = true;

  display.clearDisplay();
  display.drawFastHLine(0, GROUND + 1, 128, SSD1306_WHITE);
  display.fillRect(10, (int)y - 10, 8, 10, SSD1306_WHITE);      // runner
  display.fillRect(blockX, GROUND - 11, 8, 12, SSD1306_WHITE);  // block
  display.setCursor(90, 0);
  display.print(score);
  if (over) { display.setCursor(30, 24); display.print("GAME OVER"); }
  display.display();
  delay(30);
}
`);
  return b.done();
});

proj('oled-paddle', { title: 'OLED paddle game', cat: 'Games', level: 'Intermediate', board: 'esp32_devkit', topic: 'pong-oled',
  desc: 'Keep the ball in play with a paddle you steer with the knob. Drag on the knob while running.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pot', 'pot', {}, { pos: 0.5 }).ws('mcu:3V3>pot:L pot:W>mcu:D34 pot:R>mcu:GND');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`
#include <Adafruit_SSD1306.h>
// OLED paddle game: the ball bounces off the walls and your paddle on
// the left; let it past and the rally count resets.
Adafruit_SSD1306 display(128, 64, &Wire, -1);
const int POT = 34, PADDLE_H = 16;
float bx = 64, by = 32, vx = 2.2, vy = 1.4;
int rally = 0, best = 0;

void setup() {
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.setTextColor(SSD1306_WHITE);
}

void loop() {
  int py = map(analogRead(POT), 0, 4095, 0, 64 - PADDLE_H);   // paddle top
  bx += vx; by += vy;
  if (by < 1 || by > 62) vy = -vy;                             // top/bottom walls
  if (bx > 126) vx = -vx;                                      // right wall
  if (bx < 5 && by >= py && by <= py + PADDLE_H) {             // paddle hit
    vx = abs(vx) * 1.05;                                       // a little faster each hit
    vy += (by - (py + PADDLE_H / 2)) * 0.1;                    // edge hits angle the ball
    rally++;
    if (rally > best) best = rally;
  }
  if (bx < 0) { bx = 64; by = 32; vx = 2.2; vy = 1.4; rally = 0; }  // missed

  display.clearDisplay();
  display.fillRect(2, py, 3, PADDLE_H, SSD1306_WHITE);
  display.fillCircle((int)bx, (int)by, 2, SSD1306_WHITE);
  display.setCursor(60, 0);
  display.print(rally); display.print(" / best "); display.print(best);
  display.display();
  delay(25);
}
`);
  return b.done();
});

proj('keypad-guess', { title: 'Guess the number', cat: 'Games', board: 'esp32_devkit', topic: 'number-guess',
  desc: 'The ESP32 picks a number from 1 to 100. Type guesses on the keypad, press # to enter, and the LCD says higher or lower.' }, () => {
  const b = PB('esp32_devkit');
  b.add('kp', 'keypad');
  ['D13', 'D12', 'D14', 'D27'].forEach((p, i) => b.w('mcu:' + p, 'kp:R' + (i + 1)));
  ['D26', 'D25', 'D33', 'D32'].forEach((p, i) => b.w('mcu:' + p, 'kp:C' + (i + 1)));
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.code(`
#include <Keypad.h>
#include <LiquidCrystal_I2C.h>
// Guess the number. Digits build the guess, * clears it, # submits.
const byte ROWS = 4, COLS = 4;
char keys[ROWS][COLS] = {
  {'1', '2', '3', 'A'},
  {'4', '5', '6', 'B'},
  {'7', '8', '9', 'C'},
  {'*', '0', '#', 'D'}
};
byte rowPins[ROWS] = {13, 12, 14, 27};
byte colPins[COLS] = {26, 25, 33, 32};
Keypad keypad = Keypad(makeKeymap(keys), rowPins, colPins, ROWS, COLS);
LiquidCrystal_I2C lcd(0x27, 16, 2);

int secret, tries = 0;
String entry = "";

void newGame() {
  secret = random(1, 101);
  tries = 0;
  lcd.clear();
  lcd.print("Guess 1-100");
}

void setup() {
  lcd.init(); lcd.backlight();
  randomSeed(analogRead(36));
  newGame();
}

void loop() {
  char k = keypad.getKey();
  if (!k) return;
  if (k >= '0' && k <= '9' && entry.length() < 3) entry += k;
  else if (k == '*') entry = "";
  else if (k == '#' && entry.length() > 0) {
    int g = entry.toInt();
    entry = "";
    tries++;
    lcd.clear();
    if (g == secret) {
      lcd.print("Yes! "); lcd.print(secret);
      lcd.setCursor(0, 1); lcd.print(tries); lcd.print(" tries");
      delay(2500);
      newGame();
      return;
    }
    lcd.print(g); lcd.print(g < secret ? " is too low" : " is too high");
  }
  lcd.setCursor(0, 1);
  lcd.print("> "); lcd.print(entry); lcd.print("    ");
}
`);
  return b.done();
});

proj('keypad-piano', { title: 'Keypad piano', cat: 'Sound', board: 'esp32_devkit', topic: 'digital-piano',
  desc: 'The 16 keys of a membrane keypad play notes from C4 upward on a passive buzzer, and the serial monitor names each note.' }, () => {
  const b = PB('esp32_devkit');
  b.add('kp', 'keypad');
  ['D13', 'D12', 'D14', 'D27'].forEach((p, i) => b.w('mcu:' + p, 'kp:R' + (i + 1)));
  ['D26', 'D4', 'D33', 'D32'].forEach((p, i) => b.w('mcu:' + p, 'kp:C' + (i + 1)));
  b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
#include <Keypad.h>
// Keypad piano. Each key maps to a semitone: key 'a' = C4 (262 Hz),
// and every step up multiplies the frequency by 2^(1/12).
const byte ROWS = 4, COLS = 4;
char keys[ROWS][COLS] = {
  {'a', 'b', 'c', 'd'},
  {'e', 'f', 'g', 'h'},
  {'i', 'j', 'k', 'l'},
  {'m', 'n', 'o', 'p'}
};
byte rowPins[ROWS] = {13, 12, 14, 27};
byte colPins[COLS] = {26, 4, 33, 32};
Keypad keypad = Keypad(makeKeymap(keys), rowPins, colPins, ROWS, COLS);
const int BUZZER = 25;
const char* NAMES[] = {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"};

void setup() {
  Serial.begin(115200);
  Serial.println("Press keys to play");
}

void loop() {
  char k = keypad.getKey();          // returns a key once per press
  if (k) {
    int semis = k - 'a';             // 0..15 semitones above C4
    int f = 262 * pow(2, semis / 12.0);
    Serial.printf("%s%d  %d Hz\\n", NAMES[semis % 12], 4 + semis / 12, f);
    tone(BUZZER, f, 250);            // play a quarter-second note
  }
}
`);
  return b.done();
});

/* ===================== Home and safety ===================== */

proj('door-alarm', { title: 'Door alarm', cat: 'Home and safety', board: 'esp32_devkit', topic: 'door-alarm',
  desc: 'A switch stands in for a magnetic door contact. Opening the door while armed sounds the buzzer; a keypad-free arm button toggles the alarm.' }, () => {
  const b = PB('esp32_devkit');
  b.add('door', 'slide_switch', {}, { right: false }).ws('mcu:D4>door:C door:L>mcu:GND');
  b.btn('arm', 'D15');
  b.led('dArm', 'D18', 'red').led('dOk', 'D19', 'green');
  b.add('bz', 'buzzer', { kind: 'active' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
// Door alarm.
// The contact closes (pin reads LOW) while the door is shut. Opening it
// while armed sounds the alarm until you disarm with the button.
const int DOOR = 4, ARM_BTN = 15, LED_ARMED = 18, LED_OK = 19, SIREN = 25;
bool armed = false, alarm = false;
int lastBtn = HIGH;

void setup() {
  Serial.begin(115200);
  pinMode(DOOR, INPUT_PULLUP);
  pinMode(ARM_BTN, INPUT_PULLUP);
  pinMode(LED_ARMED, OUTPUT); pinMode(LED_OK, OUTPUT); pinMode(SIREN, OUTPUT);
}

void loop() {
  bool doorOpen = digitalRead(DOOR) == HIGH;
  int btn = digitalRead(ARM_BTN);
  if (btn == LOW && lastBtn == HIGH) {        // toggle armed on each press
    armed = !armed;
    alarm = false;
    Serial.println(armed ? "Armed" : "Disarmed");
  }
  lastBtn = btn;
  if (armed && doorOpen && !alarm) { alarm = true; Serial.println("ALARM: door opened"); }

  digitalWrite(LED_ARMED, armed);
  digitalWrite(LED_OK, !doorOpen);            // green while the door is shut
  // pulse the siren so it is easy to hear
  digitalWrite(SIREN, alarm && (millis() / 200) % 2);
  delay(20);
}
`);
  return b.done();
});

proj('thermostat-fan', { title: 'Thermostat fan', cat: 'Home and safety', board: 'esp32_devkit', topic: 'thermostat-fan',
  desc: 'A DHT22 switches a relay-driven fan on above 28 °C and off below 26 °C, so it does not chatter around one value.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('dht', 'dht22', {}, { t: 27, h: 50 }).add('rpu', 'resistor', { r: '10k' }));
  b.ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D4 mcu:3V3>rpu:A rpu:B>dht:DATA');
  b.add('rel', 'relay').ws('mcu:VIN>rel:VCC rel:GND>mcu:GND mcu:D26>rel:IN');
  b.add('fan', 'dc_motor').add('bat', 'battery_aa4');
  b.ws('bat:P>rel:COM rel:NO>fan:A fan:B>bat:N');
  b.code(`
#include <DHT.h>
// Thermostat fan with hysteresis.
// ON above 28 °C, OFF below 26 °C. Between the two the relay keeps its
// last state, so small wobbles in temperature don't click it on and off.
DHT dht(4, DHT22);
const int RELAY = 26;
const float ON_AT = 28.0, OFF_AT = 26.0;
bool fanOn = false;

void setup() {
  Serial.begin(115200);
  pinMode(RELAY, OUTPUT);
  dht.begin();
}

void loop() {
  float t = dht.readTemperature();
  if (!isnan(t)) {
    if (!fanOn && t > ON_AT) fanOn = true;
    if (fanOn && t < OFF_AT) fanOn = false;
    digitalWrite(RELAY, fanOn ? HIGH : LOW);
    Serial.printf("%.1f C  fan %s\\n", t, fanOn ? "ON" : "off");
  }
  delay(2000);
}
`);
  return b.done();
});

proj('motion-alarm', { title: 'Motion alarm with LCD log', cat: 'Home and safety', board: 'esp32_devkit', topic: 'motion-light',
  desc: 'A PIR sensor triggers a buzzer and LED, and the LCD keeps a count of events and how long ago the last one was. Click the PIR to simulate motion.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pir', 'pir').ws('mcu:VIN>pir:VCC pir:GND>mcu:GND pir:OUT>mcu:D27');
  b.led('d1', 'D18', 'red');
  b.add('bz', 'buzzer', { kind: 'active' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.code(`
#include <LiquidCrystal_I2C.h>
// Motion alarm with LCD log.
const int PIR = 27, LED = 18, BEEP = 25;
LiquidCrystal_I2C lcd(0x27, 16, 2);
int events = 0;
bool lastMotion = false;
unsigned long lastAt = 0;

void setup() {
  pinMode(PIR, INPUT);
  pinMode(LED, OUTPUT); pinMode(BEEP, OUTPUT);
  lcd.init(); lcd.backlight();
}

void loop() {
  bool motion = digitalRead(PIR) == HIGH;
  if (motion && !lastMotion) {              // new event
    events++;
    lastAt = millis();
    for (int i = 0; i < 3; i++) { digitalWrite(BEEP, HIGH); delay(80); digitalWrite(BEEP, LOW); delay(80); }
  }
  lastMotion = motion;
  digitalWrite(LED, motion);

  lcd.setCursor(0, 0);
  lcd.print("Events: "); lcd.print(events); lcd.print("   ");
  lcd.setCursor(0, 1);
  if (events == 0) lcd.print("No motion yet   ");
  else { lcd.print("Last: "); lcd.print((millis() - lastAt) / 1000); lcd.print(" s ago   "); }
  delay(100);
}
`);
  return b.done();
});

proj('keypad-servo-lock', { title: 'Keypad servo lock', cat: 'Home and safety', level: 'Intermediate', board: 'esp32_devkit', topic: 'keypad-lock',
  desc: 'Enter the code 2580 and press # to turn the servo bolt open for five seconds. Three wrong codes lock you out for ten seconds.' }, () => {
  const b = PB('esp32_devkit');
  b.add('kp', 'keypad');
  ['D13', 'D12', 'D14', 'D27'].forEach((p, i) => b.w('mcu:' + p, 'kp:R' + (i + 1)));
  ['D26', 'D25', 'D33', 'D32'].forEach((p, i) => b.w('mcu:' + p, 'kp:C' + (i + 1)));
  b.add('sv', 'servo').ws('mcu:VIN>sv:V+ sv:GND>mcu:GND mcu:D18>sv:SIG');
  b.led('dg', 'D19', 'green').led('dr', 'D23', 'red');
  b.code(`
#include <Keypad.h>
#include <ESP32Servo.h>
// Keypad servo lock.
// * clears the entry; # checks it. The servo moves from 0° (locked) to
// 90° (open) and back after five seconds.
const byte ROWS = 4, COLS = 4;
char keys[ROWS][COLS] = {
  {'1', '2', '3', 'A'},
  {'4', '5', '6', 'B'},
  {'7', '8', '9', 'C'},
  {'*', '0', '#', 'D'}
};
byte rowPins[ROWS] = {13, 12, 14, 27};
byte colPins[COLS] = {26, 25, 33, 32};
Keypad keypad = Keypad(makeKeymap(keys), rowPins, colPins, ROWS, COLS);
Servo bolt;
const int GREEN = 19, RED = 23;
const String CODE = "2580";      // change me
String entry = "";
int wrong = 0;

void setup() {
  Serial.begin(115200);
  pinMode(GREEN, OUTPUT); pinMode(RED, OUTPUT);
  bolt.attach(18);
  bolt.write(0);
  digitalWrite(RED, HIGH);
  Serial.println("Locked. Enter code then #");
}

void loop() {
  char k = keypad.getKey();
  if (!k) return;
  if (k == '*') { entry = ""; return; }
  if (k != '#') { entry += k; Serial.print('*'); return; }

  Serial.println();
  if (entry == CODE) {
    wrong = 0;
    Serial.println("Open");
    digitalWrite(RED, LOW); digitalWrite(GREEN, HIGH);
    bolt.write(90);
    delay(5000);
    bolt.write(0);
    digitalWrite(GREEN, LOW); digitalWrite(RED, HIGH);
    Serial.println("Locked");
  } else if (++wrong >= 3) {
    Serial.println("Too many tries, wait 10 s");
    for (int i = 0; i < 20; i++) { digitalWrite(RED, i % 2); delay(500); }
    digitalWrite(RED, HIGH);
    wrong = 0;
  } else {
    Serial.println("Wrong code");
  }
  entry = "";
}
`);
  return b.done();
});

proj('voting-machine', { title: 'Three-way voting box', cat: 'Displays', board: 'esp32_devkit', topic: 'voting-machine',
  desc: 'Three buttons vote for options A, B and C; the LCD shows running totals and a fourth button shows the leader.' }, () => {
  const b = PB('esp32_devkit');
  ['D4', 'D15', 'D18', 'D19'].forEach((p, i) => b.btn('b' + i, p));
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.code(`
#include <LiquidCrystal_I2C.h>
// Three-way voting box. Each press is counted once (on the press, not
// while held) thanks to the 'last' array of previous button states.
const int BTNS[] = {4, 15, 18};   // A, B, C
const int RESULT = 19;
LiquidCrystal_I2C lcd(0x27, 16, 2);
int votes[3] = {0, 0, 0};
int last[3] = {HIGH, HIGH, HIGH};

void showTotals() {
  lcd.clear();
  lcd.print("A:"); lcd.print(votes[0]);
  lcd.print(" B:"); lcd.print(votes[1]);
  lcd.print(" C:"); lcd.print(votes[2]);
}

void setup() {
  for (int i = 0; i < 3; i++) pinMode(BTNS[i], INPUT_PULLUP);
  pinMode(RESULT, INPUT_PULLUP);
  lcd.init(); lcd.backlight();
  showTotals();
}

void loop() {
  for (int i = 0; i < 3; i++) {
    int s = digitalRead(BTNS[i]);
    if (s == LOW && last[i] == HIGH) { votes[i]++; showTotals(); }
    last[i] = s;
  }
  if (digitalRead(RESULT) == LOW) {
    int best = 0;
    for (int i = 1; i < 3; i++) if (votes[i] > votes[best]) best = i;
    lcd.setCursor(0, 1);
    bool tie = false;
    for (int i = 0; i < 3; i++) if (i != best && votes[i] == votes[best]) tie = true;
    if (tie) lcd.print("It's a tie      ");
    else { lcd.print("Leader: "); lcd.print((char)('A' + best)); lcd.print("       "); }
  }
  delay(20);
}
`);
  return b.done();
});

/* ===================== Robots and motion ===================== */

proj('servo-knob', { title: 'Servo follows a knob', cat: 'Robots and motion', board: 'esp32_devkit', topic: 'kit-servo-knob-pin-3',
  desc: 'The potentiometer angle is copied to an SG90 servo, the basic building block of a robot arm joint.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pot', 'pot', {}, { pos: 0.3 }).ws('mcu:3V3>pot:L pot:W>mcu:D34 pot:R>mcu:GND');
  b.add('sv', 'servo').ws('mcu:VIN>sv:V+ sv:GND>mcu:GND mcu:D13>sv:SIG');
  b.code(`
#include <ESP32Servo.h>
// Servo follows a knob. A little smoothing stops the servo twitching
// when the reading wobbles by a few counts.
const int POT = 34;
Servo servo;
float smooth = 0;

void setup() {
  Serial.begin(115200);
  servo.attach(13);
}

void loop() {
  int raw = analogRead(POT);
  smooth = smooth * 0.8 + raw * 0.2;             // simple low-pass filter
  int angle = map((int)smooth, 0, 4095, 0, 180);
  servo.write(angle);
  Serial.printf("angle %d\\n", angle);
  delay(20);
}
`);
  return b.done();
});

proj('sonar-sweep', { title: 'Sonar sweep', cat: 'Robots and motion', level: 'Intermediate', board: 'esp32_devkit', topic: 'ultrasonic-radar',
  desc: 'A servo sweeps an ultrasonic sensor from 15° to 165° and draws what it sees as a radar fan on the OLED.' }, () => {
  const b = PB('esp32_devkit');
  b.add('sv', 'servo').ws('mcu:VIN>sv:V+ sv:GND>mcu:GND mcu:D13>sv:SIG');
  b.group(() => b.add('us', 'hcsr04', {}, { cm: 35 }).add('re1', 'resistor', { r: '1k' }).add('re2', 'resistor', { r: '2k' }));
  b.ws('mcu:VIN>us:VCC us:GND>mcu:GND mcu:D5>us:TRIG us:ECHO>re1:A re1:B>mcu:D18 re1:B>re2:A re2:B>mcu:GND');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`
#include <ESP32Servo.h>
#include <Adafruit_SSD1306.h>
// Sonar sweep. The OLED shows a half-circle with the sensor at the
// bottom centre; each reading becomes a dot at (angle, distance).
const int TRIG = 5, ECHO = 18, MAX_CM = 100;
Servo servo;
Adafruit_SSD1306 display(128, 64, &Wire, -1);

float readCm() {
  digitalWrite(TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  long us = pulseIn(ECHO, HIGH, 30000);
  return us ? us / 58.0 : MAX_CM;
}

void plot(int angle, float cm) {
  float a = angle * PI / 180.0;
  float r = min(cm, (float)MAX_CM) * 60.0 / MAX_CM;          // scale to 60 px
  display.drawLine(64, 63, 64 + 60 * cos(a), 63 - 60 * sin(a), SSD1306_BLACK);  // clear old ray
  display.fillCircle(64 + r * cos(a), 63 - r * sin(a), 1, SSD1306_WHITE);
  display.display();
}

void setup() {
  Serial.begin(115200);
  pinMode(TRIG, OUTPUT); pinMode(ECHO, INPUT);
  servo.attach(13);
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.clearDisplay();
  display.drawCircle(64, 63, 60, SSD1306_WHITE);
  display.display();
}

void sweep(int from, int to, int step) {
  for (int a = from; a != to; a += step) {
    servo.write(a);
    delay(40);                       // let the servo arrive
    float cm = readCm();
    plot(a, cm);
    Serial.printf("%d,%.0f\\n", a, cm);
  }
}

void loop() {
  sweep(15, 165, 5);
  sweep(165, 15, -5);
}
`);
  return b.done();
});

proj('smart-bin', { title: 'Touch-free bin lid', cat: 'Robots and motion', board: 'esp32_devkit', topic: 'smart-dustbin',
  desc: 'When a hand comes within 20 cm of the ultrasonic sensor the servo opens the lid, holds it for three seconds and closes it gently.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('us', 'hcsr04', {}, { cm: 60 }).add('re1', 'resistor', { r: '1k' }).add('re2', 'resistor', { r: '2k' }));
  b.ws('mcu:VIN>us:VCC us:GND>mcu:GND mcu:D5>us:TRIG us:ECHO>re1:A re1:B>mcu:D18 re1:B>re2:A re2:B>mcu:GND');
  b.add('sv', 'servo').ws('mcu:VIN>sv:V+ sv:GND>mcu:GND mcu:D13>sv:SIG');
  b.code(`
#include <ESP32Servo.h>
// Touch-free bin lid. Closing is done a few degrees at a time so the lid
// does not slam.
const int TRIG = 5, ECHO = 18;
const int CLOSED = 0, OPEN = 100;
Servo lid;

float readCm() {
  digitalWrite(TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  long us = pulseIn(ECHO, HIGH, 30000);
  return us ? us / 58.0 : 400;
}

void setup() {
  Serial.begin(115200);
  pinMode(TRIG, OUTPUT); pinMode(ECHO, INPUT);
  lid.attach(13);
  lid.write(CLOSED);
}

void loop() {
  if (readCm() < 20) {
    Serial.println("Hand detected: opening");
    lid.write(OPEN);
    delay(3000);
    while (readCm() < 20) delay(200);         // stay open while the hand is there
    for (int a = OPEN; a >= CLOSED; a -= 4) { lid.write(a); delay(30); }
    Serial.println("Closed");
  }
  delay(100);
}
`);
  return b.done();
});

proj('joystick-cursor', { title: 'Joystick pixel cursor', cat: 'Inputs', board: 'esp32_devkit', topic: 'joystick-bar',
  desc: 'Move a dot around the OLED with a thumb joystick; press the stick to leave a mark, like a tiny drawing toy.' }, () => {
  const b = PB('esp32_devkit');
  b.add('js', 'joystick').ws('mcu:3V3>js:VCC js:GND>mcu:GND js:VRX>mcu:D34 js:VRY>mcu:D35 js:SW>mcu:D4');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`
#include <Adafruit_SSD1306.h>
// Joystick pixel cursor.
// The stick rests at mid-scale (~2048). We subtract that, ignore a small
// dead zone, and use the rest as a speed.
Adafruit_SSD1306 display(128, 64, &Wire, -1);
const int JX = 34, JY = 35, JSW = 4, DEAD = 200;
float x = 64, y = 32;
bool marks[128][64];

void setup() {
  pinMode(JSW, INPUT_PULLUP);
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
}

void loop() {
  int dx = analogRead(JX) - 2048, dy = analogRead(JY) - 2048;
  if (abs(dx) > DEAD) x += dx / 600.0;
  if (abs(dy) > DEAD) y += dy / 600.0;
  x = constrain(x, 0, 127);
  y = constrain(y, 0, 63);
  if (digitalRead(JSW) == LOW) marks[(int)x][(int)y] = true;

  display.clearDisplay();
  for (int i = 0; i < 128; i++)
    for (int j = 0; j < 64; j++)
      if (marks[i][j]) display.drawPixel(i, j, SSD1306_WHITE);
  display.drawCircle((int)x, (int)y, 3, SSD1306_WHITE);
  display.display();
  delay(30);
}
`);
  return b.done();
});

/* ===================== Other boards ===================== */

proj('uno-chaser', { title: 'Uno LED chaser', cat: 'Arduino', board: 'arduino_uno', topic: 'kit-flowing-lights-2-to-9',
  desc: 'Eight LEDs on pins 2 to 9 light one after another; the knob on A0 sets the speed.' }, () => {
  const b = PB('arduino_uno');
  b.add('pot', 'pot', {}, { pos: 0.5 }).ws('mcu:5V>pot:L pot:W>mcu:A0 pot:R>mcu:GND');
  for (let i = 0; i < 8; i++) b.led('d' + i, 'D' + (i + 2), ['red', 'yellow', 'green', 'blue'][i % 4]);
  b.code(`
// Uno LED chaser on pins 2..9; speed from the pot on A0.
void setup() {
  for (int p = 2; p <= 9; p++) pinMode(p, OUTPUT);
}

void loop() {
  for (int p = 2; p <= 9; p++) {
    int wait = map(analogRead(A0), 0, 1023, 30, 400);   // 10-bit ADC on the Uno
    digitalWrite(p, HIGH);
    delay(wait);
    digitalWrite(p, LOW);
  }
}
`);
  return b.done();
});

proj('uno-servo-lcd', { title: 'Uno servo angle display', cat: 'Arduino', board: 'arduino_uno', topic: 'kit-servo-knob-pin-3',
  desc: 'A pot on A0 drives a servo on pin 9 while a 16×2 LCD shows the angle and a bar.' }, () => {
  const b = PB('arduino_uno');
  b.add('pot', 'pot', {}, { pos: 0.6 }).ws('mcu:5V>pot:L pot:W>mcu:A0 pot:R>mcu:GND');
  b.add('sv', 'servo').ws('mcu:5V>sv:V+ sv:GND>mcu:GND mcu:D9>sv:SIG');
  b.add('lcd', 'lcd_i2c').ws('mcu:5V>lcd:VCC lcd:GND>mcu:GND mcu:SDA>lcd:SDA mcu:SCL>lcd:SCL');
  b.code(`
#include <Servo.h>
#include <LiquidCrystal_I2C.h>
// Uno servo angle display. The bar uses one character per 11.25°.
Servo servo;
LiquidCrystal_I2C lcd(0x27, 16, 2);

void setup() {
  servo.attach(9);
  lcd.init(); lcd.backlight();
}

void loop() {
  int angle = map(analogRead(A0), 0, 1023, 0, 180);
  servo.write(angle);
  lcd.setCursor(0, 0);
  lcd.print("Angle: "); lcd.print(angle); lcd.print((char)223); lcd.print("   ");
  lcd.setCursor(0, 1);
  int cells = map(angle, 0, 180, 0, 16);
  for (int i = 0; i < 16; i++) lcd.print(i < cells ? (char)255 : ' ');  // 255 = solid block
  delay(50);
}
`);
  return b.done();
});

proj('nano-dial', { title: 'Nano analog dial', cat: 'Arduino', board: 'arduino_nano', topic: 'nano-dial',
  desc: 'Read a knob on A0, print the voltage, and fade the LED on pin 9 to match. Open the plotter to watch the curve.' }, () => {
  const b = PB('arduino_nano');
  b.add('pot', 'pot', {}, { pos: 0.5 }).ws('mcu:5V>pot:L pot:W>mcu:A0 pot:R>mcu:GND');
  b.led('d1', 'D9', 'green');
  b.code(`
// Nano analog dial. analogRead gives 0..1023 for 0..5 V; analogWrite on
// pin 9 takes 0..255, so divide by 4.
void setup() {
  Serial.begin(9600);
}

void loop() {
  int raw = analogRead(A0);
  analogWrite(9, raw / 4);
  Serial.print("volts:");
  Serial.println(raw * 5.0 / 1023.0);
  delay(50);
}
`);
  return b.done();
});

proj('pico-chaser', { title: 'Pico button chaser', cat: 'Raspberry Pi Pico', board: 'pico', topic: 'pico-chaser',
  desc: 'Four LEDs on GP12 to GP15 chase; each press of the button on GP16 reverses the direction.' }, () => {
  const b = PB('pico');
  ['GP12', 'GP13', 'GP14', 'GP15'].forEach((p, i) => b.led('d' + i, p, ['red', 'yellow', 'green', 'blue'][i]));
  b.btn('btn', 'GP16');
  b.code(`
// Pico button chaser. Arduino pin numbers on the Pico are GP numbers.
const int LEDS[] = {12, 13, 14, 15};
const int BUTTON = 16;
int pos = 0, dir = 1, last = HIGH;

void setup() {
  for (int i = 0; i < 4; i++) pinMode(LEDS[i], OUTPUT);
  pinMode(BUTTON, INPUT_PULLUP);
}

void loop() {
  for (int i = 0; i < 4; i++) digitalWrite(LEDS[i], i == pos);
  // check the button several times during the wait so presses aren't missed
  for (int t = 0; t < 15; t++) {
    int s = digitalRead(BUTTON);
    if (s == LOW && last == HIGH) dir = -dir;
    last = s;
    delay(10);
  }
  pos = (pos + dir + 4) % 4;
}
`);
  return b.done();
});

proj('pico-night-light', { title: 'Pico night light', cat: 'Raspberry Pi Pico', board: 'pico', topic: 'kit-pico-fn-night-lamp-ldr',
  desc: 'An LDR on GP26 (ADC0) dims an LED on GP15 in the dark and turns it off in daylight.' }, () => {
  const b = PB('pico');
  b.group(() => b.add('ldr', 'ldr', {}, { lux: 5 }).add('rfix', 'resistor', { r: '10k' }));
  b.ws('mcu:3V3>ldr:A ldr:B>mcu:GP26 ldr:B>rfix:A rfix:B>mcu:GND');
  b.led('d1', 'GP15', 'white');
  b.code(`
// Pico night light. The darker it is, the brighter the LED.
void setup() {
  Serial.begin(115200);
}

void loop() {
  int light = analogRead(26);                 // 0..1023 by default
  int duty = constrain(map(light, 300, 800, 255, 0), 0, 255);   // ~3 lux = full, ~60 lux = off
  analogWrite(15, duty);
  Serial.printf("light %d  led %d\\n", light, duty);
  delay(50);
}
`);
  return b.done();
});

proj('c3-button-fade', { title: 'ESP32-C3 button fade', cat: 'ESP32', board: 'esp32_c3', topic: 'esp32c3-pwm-fade',
  desc: 'Hold the button to brighten an LED on GPIO 5 smoothly; release it and the LED fades back down.' }, () => {
  const b = PB('esp32_c3');
  b.led('d1', 'GPIO5', 'blue').btn('btn', 'GPIO4');
  b.code(`
// ESP32-C3 button fade.
const int LED = 5, BUTTON = 4;
int level = 0;

void setup() {
  ledcAttach(LED, 5000, 8);
  pinMode(BUTTON, INPUT_PULLUP);
}

void loop() {
  if (digitalRead(BUTTON) == LOW) level = min(255, level + 4);
  else level = max(0, level - 2);
  ledcWrite(LED, level);
  delay(10);
}
`);
  return b.done();
});

proj('c3-servo', { title: 'ESP32-C3 servo sweep', cat: 'ESP32', board: 'esp32_c3', topic: 'esp32c3-servo',
  desc: 'An SG90 on GPIO 6 sweeps slowly; the speed comes from a pot on GPIO 2 (ADC).' }, () => {
  const b = PB('esp32_c3');
  b.add('pot', 'pot', {}, { pos: 0.5 }).ws('mcu:3V3>pot:L pot:W>mcu:GPIO2 pot:R>mcu:GND');
  b.add('sv', 'servo').ws('mcu:5V>sv:V+ sv:GND>mcu:GND mcu:GPIO6>sv:SIG');
  b.code(`
#include <ESP32Servo.h>
// ESP32-C3 servo sweep with adjustable speed.
Servo servo;
int angle = 0, step = 1;

void setup() {
  servo.attach(6);
}

void loop() {
  servo.write(angle);
  angle += step;
  if (angle >= 180 || angle <= 0) step = -step;           // bounce at the ends
  delay(map(analogRead(2), 0, 4095, 2, 30));              // knob = time per degree
}
`);
  return b.done();
});

proj('bluepill-chaser', { title: 'Blue Pill LED chaser', cat: 'STM32', board: 'bluepill', topic: 'stm32-chaser',
  desc: 'Four LEDs on PB12 to PB15 run a chase pattern while PC13\'s on-board LED marks each lap.' }, () => {
  const b = PB('bluepill');
  ['B12', 'B13', 'B14', 'B15'].forEach((p, i) => b.led('d' + i, p, ['red', 'yellow', 'green', 'blue'][i]));
  b.code(`
// Blue Pill LED chaser. STM32 pins are named by port and number.
const int LEDS[] = {PB12, PB13, PB14, PB15};

void setup() {
  for (int i = 0; i < 4; i++) pinMode(LEDS[i], OUTPUT);
  pinMode(PC13, OUTPUT);
}

void loop() {
  digitalWrite(PC13, LOW);           // on-board LED is active-low: on
  delay(50);
  digitalWrite(PC13, HIGH);
  for (int i = 0; i < 4; i++) {
    digitalWrite(LEDS[i], HIGH);
    delay(150);
    digitalWrite(LEDS[i], LOW);
  }
}
`);
  return b.done();
});
