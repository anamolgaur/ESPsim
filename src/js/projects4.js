/* =====================================================================
 * ESPSIM — project library, batch 4
 * ---------------------------------------------------------------------
 * More everyday maker topics on parts ESPSIM already had: LEDs, buttons,
 * buzzers, servos, displays, NeoPixels, sensors and Wi-Fi pages.
 * Written for ESPSIM.
 * ===================================================================== */

/* ===================== LEDs ===================== */

proj('led-dice', { title: 'LED dice', cat: 'Games', board: 'esp32_devkit', topic: 'led-dice',
  desc: 'Seven LEDs laid out like the spots on a die. Press the button and it rolls: the spots flicker, slow down and stop on a number.' }, () => {
  const b = PB('esp32_devkit');
  ['D13', 'D12', 'D14', 'D27', 'D26', 'D25', 'D33'].forEach((p, i) => b.led('d' + i, p, 'red'));
  b.btn('btn', 'D4');
  b.code(`
// LED dice. Spot positions:   0 . 1      LEDs on pins 13,12,14,27,26,25,33
//                             2 3 4      (3 is the middle spot)
//                             5 . 6
const int LEDS[7] = {13, 12, 14, 27, 26, 25, 33};
// which spots are lit for 1..6 (bit k = LED k)
const byte FACES[6] = {0b0001000, 0b1000001, 0b1001001, 0b1100011, 0b1101011, 0b1110111};

void show(int n) {
  for (int k = 0; k < 7; k++) digitalWrite(LEDS[k], (FACES[n - 1] >> k) & 1);
}

void setup() {
  Serial.begin(115200);
  for (int k = 0; k < 7; k++) pinMode(LEDS[k], OUTPUT);
  pinMode(4, INPUT_PULLUP);
  randomSeed(esp_random());
  show(6);
}

void loop() {
  if (digitalRead(4) == LOW) {
    int n = 1;
    for (int wait = 30; wait < 300; wait += 30) {   // slows down like a real die
      n = random(1, 7);
      show(n);
      delay(wait);
    }
    Serial.printf("Rolled %d\\n", n);
  }
}
`);
  return b.done();
});

proj('binary-counter', { title: 'Binary button counter', cat: 'Inputs', board: 'arduino_uno', topic: 'binary-counter',
  desc: 'Four LEDs count button presses from 0 to 15 in binary. A good way to see how bits add up.' }, () => {
  const b = PB('arduino_uno');
  ['D2', 'D3', 'D4', 'D5'].forEach((p, i) => b.led('d' + i, p, 'green'));
  b.btn('btn', 'D8');
  b.code(`
// Binary button counter. LED on pin 2 is the 1s bit, pin 5 the 8s bit.
int count = 0, lastBtn = HIGH;

void setup() {
  for (int p = 2; p <= 5; p++) pinMode(p, OUTPUT);
  pinMode(8, INPUT_PULLUP);
  Serial.begin(9600);
}

void loop() {
  int btn = digitalRead(8);
  if (btn == LOW && lastBtn == HIGH) {
    count = (count + 1) % 16;
    for (int bit = 0; bit < 4; bit++) digitalWrite(2 + bit, bitRead(count, bit));
    Serial.print(count); Serial.print(" = 0b"); Serial.println(count, BIN);
    delay(30);                                  // let the contacts settle (debounce)
  }
  lastBtn = btn;
}
`);
  return b.done();
});

proj('candle-flicker', { title: 'Candle flicker', cat: 'Basics', board: 'arduino_nano', topic: 'candle-led',
  desc: 'Two warm LEDs flicker at random brightness like a candle flame. PWM pins and random() do all the work.' }, () => {
  const b = PB('arduino_nano');
  b.led('d1', 'D9', 'yellow').led('d2', 'D10', 'orange');
  b.code(`
// Candle flicker. Each LED gets a new random brightness every few ms;
// keeping the values high (120–255) makes it look like a flame, not a strobe.
void setup() {
  pinMode(9, OUTPUT);
  pinMode(10, OUTPUT);
}

void loop() {
  analogWrite(9, random(120, 256));
  analogWrite(10, random(80, 200));
  delay(random(30, 120));
}
`);
  return b.done();
});

proj('rgb-rainbow', { title: 'RGB rainbow fade', cat: 'Basics', board: 'esp32_devkit', topic: 'rgb-led-rainbow',
  desc: 'One RGB LED glides through every colour of the rainbow by stepping the hue, using the ESP32\'s PWM channels.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('rr', 'resistor', { r: '220' }).add('rg', 'resistor', { r: '220' }).add('rb', 'resistor', { r: '220' }).add('rgb', 'rgb_led'));
  b.ws('mcu:D25>rr:A rr:B>rgb:R mcu:D26>rg:A rg:B>rgb:G mcu:D27>rb:A rb:B>rgb:B rgb:K>mcu:GND');
  b.code(`
// RGB rainbow. A hue goes round a colour wheel (0–359°); this converts it
// into red, green and blue levels, the way colour pickers do (HSV → RGB).
const int R = 25, G = 26, B = 27;

void hue(int h) {
  int x = (h % 60) * 255 / 60;           // rising part of each 60° slice
  int r, g, b;
  if (h < 60)       { r = 255; g = x;   b = 0; }
  else if (h < 120) { r = 255 - x; g = 255; b = 0; }
  else if (h < 180) { r = 0; g = 255; b = x; }
  else if (h < 240) { r = 0; g = 255 - x; b = 255; }
  else if (h < 300) { r = x; g = 0; b = 255; }
  else              { r = 255; g = 0; b = 255 - x; }
  ledcWrite(R, r); ledcWrite(G, g); ledcWrite(B, b);
}

void setup() {
  ledcAttach(R, 5000, 8); ledcAttach(G, 5000, 8); ledcAttach(B, 5000, 8);
}

void loop() {
  for (int h = 0; h < 360; h += 2) { hue(h); delay(20); }
}
`);
  return b.done();
});

proj('chaser-speed-knob', { title: 'LED chaser with speed knob', cat: 'Inputs', board: 'arduino_uno', topic: 'kit-led-chaser-pot',
  desc: 'Six LEDs light one after another; the potentiometer sets how fast the light runs.' }, () => {
  const b = PB('arduino_uno');
  b.add('pot', 'pot', {}, { pos: 0.3 }).ws('mcu:5V>pot:L pot:W>mcu:A0 pot:R>mcu:GND');
  ['D2', 'D3', 'D4', 'D5', 'D6', 'D7'].forEach((p, i) => b.led('d' + i, p, 'blue'));
  b.code(`
// LED chaser with a speed knob: 20 ms (fast) to 500 ms (slow) per step.
void setup() {
  for (int p = 2; p <= 7; p++) pinMode(p, OUTPUT);
}

void loop() {
  for (int p = 2; p <= 7; p++) {
    digitalWrite(p, HIGH);
    delay(map(analogRead(A0), 0, 1023, 20, 500));
    digitalWrite(p, LOW);
  }
}
`);
  return b.done();
});

proj('two-way-traffic', { title: 'Crossroads traffic lights', cat: 'Basics', board: 'esp32_devkit', topic: 'two-way-traffic-light',
  desc: 'Two sets of traffic lights at a crossing take turns. One street is never green while the other is.' }, () => {
  const b = PB('esp32_devkit');
  b.led('ar', 'D13', 'red').led('ay', 'D12', 'yellow').led('ag', 'D14', 'green');
  b.led('br', 'D25', 'red').led('by', 'D26', 'yellow').led('bg', 'D27', 'green');
  b.code(`
// Crossroads: street A (pins 13,12,14) and street B (25,26,27).
// A short all-red pause clears the junction between phases.
void set(int r, int y, int g, int pr, int py, int pg) {
  digitalWrite(r, pr); digitalWrite(y, py); digitalWrite(g, pg);
}

void setup() {
  int pins[] = {13, 12, 14, 25, 26, 27};
  for (int i = 0; i < 6; i++) pinMode(pins[i], OUTPUT);
}

void loop() {
  set(13, 12, 14, 0, 0, 1); set(25, 26, 27, 1, 0, 0); delay(4000);   // A green
  set(13, 12, 14, 0, 1, 0); delay(1500);                              // A yellow
  set(13, 12, 14, 1, 0, 0); delay(800);                               // all red
  set(25, 26, 27, 0, 0, 1); delay(4000);                              // B green
  set(25, 26, 27, 0, 1, 0); delay(1500);                              // B yellow
  set(25, 26, 27, 1, 0, 0); delay(800);
}
`);
  return b.done();
});

/* ===================== NeoPixels ===================== */

proj('neo-rainbow', { title: 'NeoPixel rainbow strip', cat: 'Displays', board: 'esp32_devkit', topic: 'neopixel-rainbow',
  desc: 'A rainbow scrolls along an 8-LED strip. ColorHSV picks colours by hue so the spread is even.' }, () => {
  const b = PB('esp32_devkit');
  b.add('strip', 'neopixel_strip').ws('mcu:VIN>strip:VCC strip:GND>mcu:GND mcu:D23>strip:DIN');
  b.code(`
#include <Adafruit_NeoPixel.h>
// NeoPixel rainbow. Hues run 0..65535 for one full colour circle.
const int N = 8;
Adafruit_NeoPixel strip(N, 23, NEO_GRB + NEO_KHZ800);
long first = 0;

void setup() {
  strip.begin();
  strip.setBrightness(60);
}

void loop() {
  for (int i = 0; i < N; i++) {
    long h = first + i * 65536L / N;
    strip.setPixelColor(i, strip.gamma32(strip.ColorHSV(h % 65536)));
  }
  strip.show();
  first += 512;
  delay(20);
}
`);
  return b.done();
});

proj('neo-fire', { title: 'NeoPixel fire', cat: 'Displays', board: 'esp32_devkit', topic: 'neopixel-fire',
  desc: 'Each pixel of the strip holds some "heat" that cools and is stirred at random, coloured from deep red to yellow, like a fireplace.' }, () => {
  const b = PB('esp32_devkit');
  b.add('strip', 'neopixel_strip').ws('mcu:VIN>strip:VCC strip:GND>mcu:GND mcu:D23>strip:DIN');
  b.code(`
#include <Adafruit_NeoPixel.h>
// NeoPixel fire. heat[] is 0..255 per pixel. Every frame: cool a little,
// drift heat upward, sometimes add a spark at the bottom.
const int N = 8;
Adafruit_NeoPixel strip(N, 23, NEO_GRB + NEO_KHZ800);
int heat[N];

void setup() {
  strip.begin();
}

void loop() {
  for (int i = 0; i < N; i++) heat[i] = max(0, heat[i] - random(0, 30));
  for (int i = N - 1; i >= 2; i--) heat[i] = (heat[i - 1] + heat[i - 2] * 2) / 3;
  if (random(10) < 6) heat[random(2)] = min(255, heat[0] + random(160, 255));
  for (int i = 0; i < N; i++) {
    int t = heat[i];
    // black → red → orange → yellow as heat rises
    int r = min(255, t * 2), g = max(0, t * 2 - 255), bl = max(0, t - 220) * 4;
    strip.setPixelColor(i, strip.Color(r, g / 2, bl));
  }
  strip.show();
  delay(60);
}
`);
  return b.done();
});

proj('neo-vu-knob', { title: 'NeoPixel level meter', cat: 'Displays', board: 'arduino_uno', topic: 'neopixel-vu',
  desc: 'A potentiometer fills the strip from green through yellow to red, like a volume meter, with a peak dot that falls back slowly.' }, () => {
  const b = PB('arduino_uno');
  b.add('pot', 'pot', {}, { pos: 0.7 }).ws('mcu:5V>pot:L pot:W>mcu:A0 pot:R>mcu:GND');
  b.add('strip', 'neopixel_strip').ws('mcu:5V>strip:VCC strip:GND>mcu:GND mcu:D6>strip:DIN');
  b.code(`
#include <Adafruit_NeoPixel.h>
// NeoPixel level meter with a falling peak dot.
const int N = 8;
Adafruit_NeoPixel strip(N, 6, NEO_GRB + NEO_KHZ800);
float peak = 0;

void setup() {
  strip.begin();
  strip.setBrightness(50);
}

void loop() {
  float level = analogRead(A0) * N / 1023.0;
  if (level > peak) peak = level; else peak -= 0.05;   // peak falls slowly
  for (int i = 0; i < N; i++) {
    uint32_t c = 0;
    if (i < level) c = i < 5 ? strip.Color(0, 200, 0) : i < 7 ? strip.Color(200, 160, 0) : strip.Color(220, 0, 0);
    if (i == (int)peak) c = strip.Color(200, 200, 200);
    strip.setPixelColor(i, c);
  }
  strip.show();
  delay(30);
}
`);
  return b.done();
});

proj('neo-ring-clock', { title: 'NeoPixel ring clock', cat: 'Displays', board: 'esp32_devkit', topic: 'neopixel-ring-clock',
  desc: 'A 12-LED ring shows the time from a DS3231: red for hours, green for minutes (in five-minute steps) and a blue dot for seconds.' }, () => {
  const b = PB('esp32_devkit');
  b.add('rtc', 'ds3231').ws('mcu:3V3>rtc:VCC rtc:GND>mcu:GND mcu:D21>rtc:SDA mcu:D22>rtc:SCL');
  b.add('ring', 'neopixel_ring').ws('mcu:VIN>ring:VCC ring:GND>mcu:GND mcu:D23>ring:DIN');
  b.code(`
#include <RTClib.h>
#include <Adafruit_NeoPixel.h>
// NeoPixel ring clock. Pixel 0 is 12 o'clock. Colours add up where hands
// overlap (hour + minute on the same pixel looks yellow).
RTC_DS3231 rtc;
Adafruit_NeoPixel ring(12, 23, NEO_GRB + NEO_KHZ800);

void setup() {
  rtc.begin();
  ring.begin();
  ring.setBrightness(40);
}

void loop() {
  DateTime t = rtc.now();
  int h = t.hour() % 12, m = t.minute() / 5, s = t.second() / 5;
  for (int i = 0; i < 12; i++) {
    int r = i == h ? 255 : 0, g = i == m ? 255 : 0, bl = i == s ? 255 : 0;
    ring.setPixelColor(i, ring.Color(r, g, bl));
  }
  ring.show();
  delay(200);
}
`);
  return b.done();
});

/* ===================== 7-segment ===================== */

proj('seg7-dice', { title: '7-segment dice', cat: 'Games', board: 'arduino_uno', topic: 'seven-segment-dice',
  desc: 'Hold the button to spin the digits; let go and a number from 1 to 6 stays on the 7-segment display.' }, () => {
  const b = PB('arduino_uno');
  b.group(() => b.add('seg', 'seg7').add('rc', 'resistor', { r: '330' }));
  const pins = { A: 'D2', B: 'D3', C: 'D4', D: 'D5', E: 'D6', F: 'D7', G: 'D8' };
  for (const [s, p] of Object.entries(pins)) b.w('mcu:' + p, 'seg:' + s);
  b.ws('seg:COM>rc:A rc:B>mcu:GND');
  b.btn('btn', 'D12');
  b.code(`
// 7-segment dice. Bits 0..6 of each pattern are segments a..g (pins 2..8).
const byte DIGITS[10] = {0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F};

void show(int d) {
  for (int s = 0; s < 7; s++) digitalWrite(2 + s, bitRead(DIGITS[d], s));
}

void setup() {
  for (int p = 2; p <= 8; p++) pinMode(p, OUTPUT);
  pinMode(12, INPUT_PULLUP);
  randomSeed(analogRead(A5));
  show(0);
}

void loop() {
  if (digitalRead(12) == LOW) {
    show(random(1, 7));      // changes very fast while the button is held
    delay(40);
  }
}
`);
  return b.done();
});

proj('seg7-countdown', { title: '7-segment countdown', cat: 'Displays', board: 'esp32_devkit', topic: 'seven-segment-countdown',
  desc: 'Press start and the display counts down from 9; at zero the buzzer beeps three times.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('seg', 'seg7').add('rc', 'resistor', { r: '330' }));
  const pins = { A: 'D13', B: 'D12', C: 'D14', D: 'D27', E: 'D26', F: 'D25', G: 'D33' };
  for (const [s, p] of Object.entries(pins)) b.w('mcu:' + p, 'seg:' + s);
  b.ws('seg:COM>rc:A rc:B>mcu:GND');
  b.btn('btn', 'D4');
  b.add('bz', 'buzzer', { kind: 'active' }).ws('mcu:D18>bz:P bz:N>mcu:GND');
  b.code(`
// 7-segment countdown. Segment pins a..g in order.
const int SEG[7] = {13, 12, 14, 27, 26, 25, 33};
const byte DIGITS[10] = {0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F};

void show(int d) { for (int s = 0; s < 7; s++) digitalWrite(SEG[s], (DIGITS[d] >> s) & 1); }

void setup() {
  for (int s = 0; s < 7; s++) pinMode(SEG[s], OUTPUT);
  pinMode(4, INPUT_PULLUP);
  pinMode(18, OUTPUT);
  show(9);
}

void loop() {
  if (digitalRead(4) == LOW) {
    for (int d = 9; d >= 0; d--) { show(d); delay(1000); }
    for (int i = 0; i < 3; i++) { digitalWrite(18, HIGH); delay(200); digitalWrite(18, LOW); delay(200); }
    show(9);
  }
}
`);
  return b.done();
});

/* ===================== LCD and OLED ===================== */

proj('lcd-scroll', { title: 'Scrolling LCD message', cat: 'Displays', board: 'arduino_uno', topic: 'lcd-scrolling-text',
  desc: 'A message longer than the 16-character screen scrolls across the top line while the bottom line shows how long the sketch has run.' }, () => {
  const b = PB('arduino_uno');
  b.add('lcd', 'lcd_i2c').ws('mcu:5V>lcd:VCC lcd:GND>mcu:GND mcu:A4>lcd:SDA mcu:A5>lcd:SCL');
  b.code(`
#include <LiquidCrystal_I2C.h>
// Scrolling message: show a 16-character window that moves one place
// along the text each step, wrapping round at the end.
LiquidCrystal_I2C lcd(0x27, 16, 2);
String msg = "Welcome to the ESPSIM workbench - wire it, code it, run it.   ";
int pos = 0;

void setup() {
  lcd.init();
  lcd.backlight();
}

void loop() {
  String view = "";
  for (int i = 0; i < 16; i++) view += msg[(pos + i) % msg.length()];
  lcd.setCursor(0, 0); lcd.print(view);
  lcd.setCursor(0, 1); lcd.print("Up "); lcd.print(millis() / 1000); lcd.print(" s   ");
  pos = (pos + 1) % msg.length();
  delay(250);
}
`);
  return b.done();
});

proj('lcd-custom-chars', { title: 'LCD custom characters', cat: 'Displays', board: 'esp32_devkit', topic: 'lcd-custom-characters',
  desc: 'Draws your own 5×8 symbols on a character LCD: a heart, a bell and a smiley, plus a battery icon that fills with the knob.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pot', 'pot', {}, { pos: 0.5 }).ws('mcu:3V3>pot:L pot:W>mcu:D34 pot:R>mcu:GND');
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.code(`
#include <LiquidCrystal_I2C.h>
// LCD custom characters. Each symbol is 8 rows of 5 pixels (bits 4..0).
// The LCD holds up to 8 of them, numbered 0..7.
LiquidCrystal_I2C lcd(0x27, 16, 2);
byte heart[8]  = {0b00000, 0b01010, 0b11111, 0b11111, 0b01110, 0b00100, 0b00000, 0b00000};
byte bell[8]   = {0b00100, 0b01110, 0b01110, 0b01110, 0b11111, 0b00000, 0b00100, 0b00000};
byte smile[8]  = {0b00000, 0b01010, 0b01010, 0b00000, 0b10001, 0b01110, 0b00000, 0b00000};
byte battery[8];

void makeBattery(int level) {      // level 0..6 rows filled from the bottom
  battery[0] = 0b01110;
  for (int r = 1; r < 8; r++) battery[r] = (7 - r) < level ? 0b11111 : 0b10001;
  battery[7] = 0b11111;
  lcd.createChar(3, battery);
}

void setup() {
  lcd.init(); lcd.backlight();
  lcd.createChar(0, heart);
  lcd.createChar(1, bell);
  lcd.createChar(2, smile);
  lcd.setCursor(0, 0);
  lcd.print("I "); lcd.write(0); lcd.print(" ESPSIM "); lcd.write(1); lcd.print(" "); lcd.write(2);
}

void loop() {
  int pct = analogRead(34) * 100 / 4095;
  makeBattery(pct * 7 / 100);
  lcd.setCursor(0, 1); lcd.write(3); lcd.print(" "); lcd.print(pct); lcd.print("%   ");
  delay(200);
}
`);
  return b.done();
});

proj('oled-bounce', { title: 'OLED bouncing ball', cat: 'Displays', board: 'esp32_devkit', topic: 'oled-bouncing-ball',
  desc: 'A ball bounces round the OLED with simple physics: gravity pulls it down and each bounce loses a little energy.' }, () => {
  const b = PB('esp32_devkit');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.btn('btn', 'D4');
  b.code(`
#include <Adafruit_SSD1306.h>
// OLED bouncing ball. Velocity changes by gravity each frame; at the
// floor the vertical speed flips and shrinks to 85 %. The button kicks it.
Adafruit_SSD1306 display(128, 64, &Wire, -1);
float x = 10, y = 10, vx = 1.6, vy = 0;
const float G = 0.25, R = 4;

void setup() {
  pinMode(4, INPUT_PULLUP);
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
}

void loop() {
  if (digitalRead(4) == LOW) vy = -5;
  vy += G;
  x += vx; y += vy;
  if (y > 63 - R) { y = 63 - R; vy = -vy * 0.85; }
  if (x < R || x > 127 - R) { vx = -vx; x = constrain(x, R, 127 - R); }
  display.clearDisplay();
  display.drawRect(0, 0, 128, 64, SSD1306_WHITE);
  display.fillCircle(x, y, R, SSD1306_WHITE);
  display.display();
  delay(20);
}
`);
  return b.done();
});

proj('oled-bar-graph', { title: 'OLED knob bars', cat: 'Displays', board: 'arduino_nano', topic: 'oled-bar-graph',
  desc: 'Two potentiometers drive two bars on the OLED with their values in percent: a simple dashboard for any two sensors.' }, () => {
  const b = PB('arduino_nano');
  b.add('p1', 'pot', {}, { pos: 0.3 }).ws('mcu:5V>p1:L p1:W>mcu:A0 p1:R>mcu:GND');
  b.add('p2', 'pot', {}, { pos: 0.8 }).ws('mcu:5V>p2:L p2:W>mcu:A1 p2:R>mcu:GND');
  b.add('oled', 'oled').ws('mcu:5V>oled:VCC oled:GND>mcu:GND mcu:A5>oled:SCL mcu:A4>oled:SDA');
  b.code(`
#include <Adafruit_SSD1306.h>
// OLED knob bars. On the Nano, I²C is A4 (SDA) and A5 (SCL).
Adafruit_SSD1306 display(128, 64, &Wire, -1);

void bar(int y, const char* name, int pct) {
  display.setCursor(0, y); display.print(name);
  display.drawRect(24, y, 80, 10, SSD1306_WHITE);
  display.fillRect(24, y, pct * 80 / 100, 10, SSD1306_WHITE);
  display.setCursor(108, y); display.print(pct);
}

void setup() {
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.setTextColor(SSD1306_WHITE);
}

void loop() {
  display.clearDisplay();
  bar(12, "A0", analogRead(A0) * 100L / 1023);
  bar(36, "A1", analogRead(A1) * 100L / 1023);
  display.display();
  delay(100);
}
`);
  return b.done();
});

proj('oled-analog-clock', { title: 'OLED analog clock', cat: 'Displays', board: 'esp32_devkit', topic: 'oled-analog-clock',
  desc: 'A clock face with three hands on the OLED, timed with millis() from a start time you set in the sketch.' }, () => {
  const b = PB('esp32_devkit');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`
#include <Adafruit_SSD1306.h>
// OLED analog clock. Without a clock chip, millis() counts from power-up,
// so we add it to a start time. Set START_H and START_M to now.
Adafruit_SSD1306 display(128, 64, &Wire, -1);
const int START_H = 10, START_M = 8;
const int CX = 32, CY = 32, R = 30;

void hand(float turns, int len) {
  float a = turns * TWO_PI - HALF_PI;
  display.drawLine(CX, CY, CX + cos(a) * len, CY + sin(a) * len, SSD1306_WHITE);
}

void setup() {
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.setTextColor(SSD1306_WHITE);
}

void loop() {
  long s = millis() / 1000 + (START_H * 60L + START_M) * 60L;
  int h = (s / 3600) % 12, m = (s / 60) % 60, sec = s % 60;
  display.clearDisplay();
  display.drawCircle(CX, CY, R, SSD1306_WHITE);
  for (int i = 0; i < 12; i++) { float a = i * TWO_PI / 12; display.drawPixel(CX + sin(a) * (R - 3), CY - cos(a) * (R - 3), SSD1306_WHITE); }
  hand((h + m / 60.0) / 12.0, 15);
  hand((m + sec / 60.0) / 60.0, 23);
  hand(sec / 60.0, 27);
  display.setTextSize(2); display.setCursor(72, 24);
  display.printf("%02d:%02d", h == 0 ? 12 : h, m);
  display.display();
  delay(200);
}
`);
  return b.done();
});

/* ===================== Servos ===================== */

proj('servo-button-sweep', { title: 'Servo sweep on a button', cat: 'Robots and motion', board: 'arduino_uno', topic: 'kit-servo-button',
  desc: 'Each press of the button makes the servo sweep from 0° to 180° and back once.' }, () => {
  const b = PB('arduino_uno');
  b.add('sv', 'servo').ws('mcu:5V>sv:V+ sv:GND>mcu:GND mcu:D9>sv:SIG');
  b.btn('btn', 'D2');
  b.code(`
#include <Servo.h>
// Servo sweep on a button. A loop of small 1° steps with a short delay
// gives a smooth, even movement.
Servo servo;

void setup() {
  servo.attach(9);
  servo.write(0);
  pinMode(2, INPUT_PULLUP);
}

void loop() {
  if (digitalRead(2) == LOW) {
    for (int a = 0; a <= 180; a++) { servo.write(a); delay(8); }
    for (int a = 180; a >= 0; a--) { servo.write(a); delay(8); }
  }
}
`);
  return b.done();
});

proj('pir-servo-door', { title: 'Motion-opened door', cat: 'Home and safety', board: 'esp32_devkit', topic: 'automatic-door',
  desc: 'When the PIR sensor sees someone, a servo opens the door, holds it for three seconds after the last movement, then closes it.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pir', 'pir').ws('mcu:VIN>pir:VCC pir:OUT>mcu:D27 pir:GND>mcu:GND');
  b.add('sv', 'servo').ws('mcu:VIN>sv:V+ sv:GND>mcu:GND mcu:D13>sv:SIG');
  b.code(`
#include <ESP32Servo.h>
// Motion-opened door. lastSeen is reset every time the PIR fires, so the
// door stays open while people keep moving through it.
Servo door;
unsigned long lastSeen = 0;
bool open = false;

void setup() {
  Serial.begin(115200);
  pinMode(27, INPUT);
  door.attach(13);
  door.write(0);
}

void loop() {
  if (digitalRead(27) == HIGH) {
    lastSeen = millis();
    if (!open) { door.write(90); open = true; Serial.println("Opening"); }
  }
  if (open && millis() - lastSeen > 3000) { door.write(0); open = false; Serial.println("Closing"); }
  delay(50);
}
`);
  return b.done();
});

proj('pan-tilt-joystick', { title: 'Pan-tilt with a joystick', cat: 'Robots and motion', board: 'esp32_devkit', topic: 'pan-tilt',
  desc: 'Two servos follow a joystick\'s X and Y, like a camera mount. Pressing the stick centres both.' }, () => {
  const b = PB('esp32_devkit');
  b.add('joy', 'joystick').ws('joy:GND>mcu:GND mcu:3V3>joy:VCC joy:VRX>mcu:D34 joy:VRY>mcu:D35 joy:SW>mcu:D27');
  b.add('pan', 'servo').ws('mcu:VIN>pan:V+ pan:GND>mcu:GND mcu:D13>pan:SIG');
  b.add('tilt', 'servo').ws('mcu:VIN>tilt:V+ tilt:GND>mcu:GND mcu:D12>tilt:SIG');
  b.code(`
#include <ESP32Servo.h>
// Pan-tilt. The stick moves the servos gradually (speed control), so
// letting go holds the position instead of springing back.
Servo pan, tilt;
float p = 90, t = 90;

void setup() {
  pinMode(27, INPUT_PULLUP);
  pan.attach(13);
  tilt.attach(12);
}

void loop() {
  int x = analogRead(34) - 2048, y = analogRead(35) - 2048;   // -2048..2047
  if (abs(x) > 200) p = constrain(p + x / 800.0, 0, 180);     // small dead zone
  if (abs(y) > 200) t = constrain(t + y / 800.0, 0, 180);
  if (digitalRead(27) == LOW) { p = 90; t = 90; }
  pan.write(p);
  tilt.write(t);
  delay(15);
}
`);
  return b.done();
});

proj('solar-tracker', { title: 'Light-seeking tracker', cat: 'Robots and motion', board: 'arduino_uno', topic: 'solar-tracker',
  desc: 'Two LDRs, one on each side, steer a servo towards the brighter side, the way a solar panel follows the sun.' }, () => {
  const b = PB('arduino_uno');
  b.group(() => b.add('ldrL', 'ldr', {}, { lux: 600 }).add('rL', 'resistor', { r: '10k' }));
  b.ws('mcu:5V>ldrL:A ldrL:B>mcu:A0 mcu:A0>rL:A rL:B>mcu:GND');
  b.group(() => b.add('ldrR', 'ldr', {}, { lux: 200 }).add('rR', 'resistor', { r: '10k' }));
  b.ws('mcu:5V>ldrR:A ldrR:B>mcu:A1 mcu:A1>rR:A rR:B>mcu:GND');
  b.add('sv', 'servo').ws('mcu:5V>sv:V+ sv:GND>mcu:GND mcu:D9>sv:SIG');
  b.code(`
#include <Servo.h>
// Light-seeking tracker. Compare the two sides; turn a degree toward the
// brighter one. The dead band stops it twitching when they are close.
Servo servo;
int angle = 90;

void setup() {
  Serial.begin(9600);
  servo.attach(9);
}

void loop() {
  int left = analogRead(A0), right = analogRead(A1);
  int diff = left - right;
  if (diff > 20 && angle < 180) angle++;
  if (diff < -20 && angle > 0) angle--;
  servo.write(angle);
  Serial.print("L "); Serial.print(left); Serial.print("  R "); Serial.print(right);
  Serial.print("  angle "); Serial.println(angle);
  delay(20);
}
`);
  return b.done();
});

/* ===================== Distance ===================== */

proj('ultrasonic-theremin', { title: 'Ultrasonic theremin', cat: 'Sound', board: 'esp32_devkit', topic: 'ultrasonic-theremin',
  desc: 'Move your hand closer to the HC-SR04 and the pitch rises. Beyond 50 cm it goes quiet.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('us', 'hcsr04', {}, { cm: 20 }).add('re1', 'resistor', { r: '1k' }).add('re2', 'resistor', { r: '2k' }));
  b.ws('mcu:VIN>us:VCC us:GND>mcu:GND mcu:D5>us:TRIG us:ECHO>re1:A re1:B>mcu:D18 mcu:D18>re2:A re2:B>mcu:GND');
  b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
// Ultrasonic theremin. The echo time in µs divided by 58 gives cm.
// The 1k/2k divider brings the 5 V echo pulse down to about 3.3 V.
const int TRIG = 5, ECHO = 18, SPK = 25;

float distanceCm() {
  digitalWrite(TRIG, LOW); delayMicroseconds(2);
  digitalWrite(TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  long us = pulseIn(ECHO, HIGH, 30000);
  return us / 58.0;
}

void setup() {
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  Serial.begin(115200);
}

void loop() {
  float d = distanceCm();
  if (d > 2 && d < 50) {
    int f = map((int)d, 2, 50, 1500, 200);   // closer = higher
    tone(SPK, f);
    Serial.printf("%.0f cm -> %d Hz\\n", d, f);
  } else noTone(SPK);
  delay(40);
}
`);
  return b.done();
});

proj('ultrasonic-led-bar', { title: 'Distance LED bar', cat: 'Sensors', board: 'arduino_uno', topic: 'ultrasonic-led-bar',
  desc: 'Five LEDs light up as an object comes closer: one at 100 cm, all five under 20 cm.' }, () => {
  const b = PB('arduino_uno');
  b.add('us', 'hcsr04', {}, { cm: 45 }).ws('mcu:5V>us:VCC us:GND>mcu:GND mcu:D9>us:TRIG us:ECHO>mcu:D10');
  ['D3', 'D4', 'D5', 'D6', 'D7'].forEach((p, i) => b.led('d' + i, p, i < 3 ? 'green' : i < 4 ? 'yellow' : 'red'));
  b.code(`
// Distance LED bar. On a 5 V Uno the echo pin can connect directly.
const int TRIG = 9, ECHO = 10;

void setup() {
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  for (int p = 3; p <= 7; p++) pinMode(p, OUTPUT);
}

void loop() {
  digitalWrite(TRIG, HIGH); delayMicroseconds(10); digitalWrite(TRIG, LOW);
  int cm = pulseIn(ECHO, HIGH, 30000) / 58;
  int lit = cm == 0 ? 0 : constrain(map(cm, 100, 20, 1, 5), 0, 5);
  for (int i = 0; i < 5; i++) digitalWrite(3 + i, i < lit);
  delay(60);
}
`);
  return b.done();
});

proj('ultrasonic-tank-lcd', { title: 'Tank level by ultrasound', cat: 'Sensors', board: 'esp32_devkit', topic: 'ultrasonic-water-level',
  desc: 'An HC-SR04 at the top of a 100 cm tank measures the gap to the water. The LCD shows the fill level as a percentage and a bar.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('us', 'hcsr04', {}, { cm: 35 }).add('re1', 'resistor', { r: '1k' }).add('re2', 'resistor', { r: '2k' }));
  b.ws('mcu:VIN>us:VCC us:GND>mcu:GND mcu:D5>us:TRIG us:ECHO>re1:A re1:B>mcu:D18 mcu:D18>re2:A re2:B>mcu:GND');
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.code(`
#include <LiquidCrystal_I2C.h>
// Tank level by ultrasound. TANK_CM is the sensor-to-bottom depth;
// level = (depth - gap) / depth.
LiquidCrystal_I2C lcd(0x27, 16, 2);
const int TRIG = 5, ECHO = 18;
const float TANK_CM = 100;

void setup() {
  pinMode(TRIG, OUTPUT); pinMode(ECHO, INPUT);
  lcd.init(); lcd.backlight();
}

void loop() {
  digitalWrite(TRIG, HIGH); delayMicroseconds(10); digitalWrite(TRIG, LOW);
  float gap = pulseIn(ECHO, HIGH, 30000) / 58.0;
  int pct = constrain((int)((TANK_CM - gap) * 100 / TANK_CM), 0, 100);
  lcd.setCursor(0, 0); lcd.print("Level "); lcd.print(pct); lcd.print("%   ");
  lcd.setCursor(0, 1);
  for (int i = 0; i < 16; i++) lcd.print(i < pct * 16 / 100 ? (char)255 : ' ');
  delay(500);
}
`);
  return b.done();
});

/* ===================== Light and motion ===================== */

proj('pir-night-light', { title: 'Motion night light', cat: 'Home and safety', board: 'esp32_devkit', topic: 'pir-ldr-light',
  desc: 'The lamp only turns on for movement when it is dark: a PIR sees the motion and an LDR checks the light. It stays on for ten seconds.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pir', 'pir').ws('mcu:VIN>pir:VCC pir:OUT>mcu:D27 pir:GND>mcu:GND');
  b.group(() => b.add('ldr', 'ldr', {}, { lux: 8 }).add('rfix', 'resistor', { r: '10k' }));
  b.ws('mcu:3V3>ldr:A ldr:B>mcu:D34 mcu:D34>rfix:A rfix:B>mcu:GND');
  b.led('lamp', 'D26', 'white');
  b.code(`
// Motion night light: motion AND darkness. Lower readings = darker.
const int PIR = 27, LDR = 34, LAMP = 26, DARK = 1200;
unsigned long onUntil = 0;

void setup() {
  Serial.begin(115200);
  pinMode(PIR, INPUT);
  pinMode(LAMP, OUTPUT);
}

void loop() {
  bool dark = analogRead(LDR) < DARK;
  if (dark && digitalRead(PIR) == HIGH) onUntil = millis() + 10000;
  bool on = millis() < onUntil;
  digitalWrite(LAMP, on);
  delay(50);
}
`);
  return b.done();
});

proj('laser-tripwire', { title: 'Light-beam tripwire', cat: 'Home and safety', board: 'arduino_uno', topic: 'laser-tripwire',
  desc: 'A light beam falls on an LDR. When something blocks it, the alarm sounds until you press reset. Lower the light slider to break the beam.' }, () => {
  const b = PB('arduino_uno');
  b.group(() => b.add('ldr', 'ldr', {}, { lux: 800 }).add('rfix', 'resistor', { r: '10k' }));
  b.ws('mcu:5V>ldr:A ldr:B>mcu:A0 mcu:A0>rfix:A rfix:B>mcu:GND');
  b.add('bz', 'buzzer', { kind: 'active' }).ws('mcu:D8>bz:P bz:N>mcu:GND');
  b.btn('btn', 'D2');
  b.code(`
// Light-beam tripwire. The alarm latches: once tripped it stays on
// until the reset button, even if the beam comes back.
const int BEAM_OK = 600;
bool alarm = false;

void setup() {
  Serial.begin(9600);
  pinMode(8, OUTPUT);
  pinMode(2, INPUT_PULLUP);
}

void loop() {
  int light = analogRead(A0);
  if (light < BEAM_OK && !alarm) { alarm = true; Serial.println("Beam broken!"); }
  if (digitalRead(2) == LOW) alarm = false;
  digitalWrite(8, alarm && (millis() / 150) % 2);
  delay(10);
}
`);
  return b.done();
});

/* ===================== Climate ===================== */

proj('dht-comfort', { title: 'Room comfort meter', cat: 'Sensors', board: 'esp32_devkit', topic: 'comfort-meter',
  desc: 'Reads a DHT22 and tells you on the OLED whether the room is too cold, too dry, too humid or comfortable, with an RGB LED colour to match.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('dht', 'dht22', {}, { t: 23, h: 38 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D4 mcu:3V3>rpu:A rpu:B>dht:DATA'));
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.group(() => b.add('rr', 'resistor', { r: '220' }).add('rg', 'resistor', { r: '220' }).add('rb', 'resistor', { r: '220' }).add('rgb', 'rgb_led'));
  b.ws('mcu:D25>rr:A rr:B>rgb:R mcu:D26>rg:A rg:B>rgb:G mcu:D27>rb:A rb:B>rgb:B rgb:K>mcu:GND');
  b.code(`
#include <DHT.h>
#include <Adafruit_SSD1306.h>
// Room comfort meter. The ranges are common indoor guidelines
// (about 20–25 °C and 40–60 % humidity); adjust them to taste.
DHT dht(4, DHT22);
Adafruit_SSD1306 display(128, 64, &Wire, -1);

void color(int r, int g, int b) { digitalWrite(25, r); digitalWrite(26, g); digitalWrite(27, b); }

void setup() {
  dht.begin();
  pinMode(25, OUTPUT); pinMode(26, OUTPUT); pinMode(27, OUTPUT);
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.setTextColor(SSD1306_WHITE);
}

void loop() {
  float t = dht.readTemperature(), h = dht.readHumidity();
  const char* verdict = "Comfortable";
  if (t < 20) { verdict = "Too cold"; color(0, 0, 1); }
  else if (t > 25) { verdict = "Too warm"; color(1, 0, 0); }
  else if (h < 40) { verdict = "Too dry"; color(1, 1, 0); }
  else if (h > 60) { verdict = "Too humid"; color(0, 1, 1); }
  else color(0, 1, 0);
  display.clearDisplay();
  display.setTextSize(1); display.setCursor(0, 0);
  display.printf("%.1f C   %.0f %%", t, h);
  display.setTextSize(2); display.setCursor(0, 28);
  display.print(verdict);
  display.display();
  delay(2000);
}
`);
  return b.done();
});

proj('humidity-fan', { title: 'Bathroom fan controller', cat: 'Home and safety', board: 'esp32_devkit', topic: 'humidity-fan',
  desc: 'A relay runs an extractor fan when humidity goes above 70 % and keeps it running until it drops below 60 %, plus two minutes more.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('dht', 'dht22', {}, { t: 24, h: 76 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D4 mcu:3V3>rpu:A rpu:B>dht:DATA'));
  b.add('rel', 'relay').ws('mcu:VIN>rel:VCC rel:GND>mcu:GND mcu:D26>rel:IN');
  b.code(`
#include <DHT.h>
// Bathroom fan: on above 70 %, off below 60 % after a 2-minute overrun.
DHT dht(4, DHT22);
const int FAN = 26;
bool fan = false;
unsigned long dryAt = 0;

void setup() {
  Serial.begin(115200);
  pinMode(FAN, OUTPUT);
  dht.begin();
}

void loop() {
  float h = dht.readHumidity();
  if (h > 70) { fan = true; dryAt = 0; }
  if (fan && h < 60) {
    if (dryAt == 0) dryAt = millis();
    if (millis() - dryAt > 120000) fan = false;
  }
  digitalWrite(FAN, fan);
  Serial.printf("%.0f %%  fan %s\\n", h, fan ? "on" : "off");
  delay(2000);
}
`);
  return b.done();
});

proj('ntc-plotter', { title: 'Temperature plotter', cat: 'Sensors', board: 'arduino_uno', topic: 'temperature-logger',
  desc: 'A thermistor\'s temperature, plus a moving average, printed in the format the serial plotter draws as two lines.' }, () => {
  const b = PB('arduino_uno');
  b.group(() => b.add('ntc', 'ntc', {}, { t: 22 }).add('rfix', 'resistor', { r: '10k' }));
  b.ws('mcu:5V>rfix:A rfix:B>mcu:A0 mcu:A0>ntc:A ntc:B>mcu:GND');
  b.code(`
// Temperature plotter. B-parameter equation for a 10k NTC (B = 3950):
// 1/T = 1/T25 + ln(R/R25)/B, with T in kelvin.
const float B = 3950, R_25 = 10000, T_25 = 298.15;
float avg = 0;

void setup() {
  Serial.begin(9600);
}

void loop() {
  int raw = analogRead(A0);
  float r = 10000.0 * raw / (1023 - raw);         // NTC is the bottom resistor
  float c = 1.0 / (1.0 / T_25 + log(r / R_25) / B) - 273.15;
  avg = avg == 0 ? c : avg * 0.9 + c * 0.1;        // smooth it
  Serial.print("temp:"); Serial.print(c, 2);
  Serial.print(" average:"); Serial.println(avg, 2);
  delay(200);
}
`);
  return b.done();
});

/* ===================== Sound ===================== */

proj('ode-to-joy', { title: 'Buzzer melody', cat: 'Sound', board: 'arduino_uno', topic: 'buzzer-melody',
  desc: 'Plays the opening of Beethoven\'s "Ode to Joy" (public domain) on a passive buzzer, with notes and lengths stored in arrays.' }, () => {
  const b = PB('arduino_uno');
  b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D8>bz:P bz:N>mcu:GND');
  b.btn('btn', 'D2');
  b.code(`
// Buzzer melody. Each note is a frequency in Hz; beats are in quarters.
// Press the button to play it again.
const int E4 = 330, F4 = 349, G4 = 392, D4 = 294, C4 = 262;
int notes[] = {E4, E4, F4, G4, G4, F4, E4, D4, C4, C4, D4, E4, E4, D4, D4};
int beats[] = {1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1.5, 0.5, 2};
const int N = 15, QUARTER = 350;   // ms per beat

void play() {
  for (int i = 0; i < N; i++) {
    int ms = beats[i] * QUARTER;
    tone(8, notes[i], ms * 0.9);    // a short gap keeps repeated notes separate
    delay(ms);
  }
}

void setup() {
  pinMode(2, INPUT_PULLUP);
  play();
}

void loop() {
  if (digitalRead(2) == LOW) play();
}
`);
  return b.done();
});

proj('button-piano', { title: 'Four-button piano', cat: 'Sound', board: 'esp32_devkit', topic: 'button-piano',
  desc: 'Four buttons play C, D, E and G on a buzzer while held. Play a tune by holding them in turn.' }, () => {
  const b = PB('esp32_devkit');
  b.btn('b1', 'D13').btn('b2', 'D12').btn('b3', 'D14').btn('b4', 'D27');
  b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
// Four-button piano. The first held button wins.
const int KEYS[4] = {13, 12, 14, 27};
const int NOTES[4] = {262, 294, 330, 392};   // C4 D4 E4 G4
int playing = -1;

void setup() {
  for (int i = 0; i < 4; i++) pinMode(KEYS[i], INPUT_PULLUP);
}

void loop() {
  int k = -1;
  for (int i = 0; i < 4; i++) if (digitalRead(KEYS[i]) == LOW) { k = i; break; }
  if (k != playing) {
    if (k >= 0) tone(25, NOTES[k]); else noTone(25);
    playing = k;
  }
  delay(5);
}
`);
  return b.done();
});

proj('touch-piano', { title: 'Touch piano', cat: 'Sound', board: 'esp32_devkit', topic: 'esp32-touch-piano',
  desc: 'Four ESP32 touch pads play four notes. No buttons needed: the chip senses your finger on bare copper.' }, () => {
  const b = PB('esp32_devkit');
  b.add('t1', 'touch_pad').ws('mcu:D4>t1:P');
  b.add('t2', 'touch_pad').ws('mcu:D15>t2:P');
  b.add('t3', 'touch_pad').ws('mcu:D13>t3:P');
  b.add('t4', 'touch_pad').ws('mcu:D12>t4:P');
  b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
// Touch piano. On the ESP32, touchRead() drops when a finger is on the
// pad (around 70 untouched, under 30 touched).
const int PADS[4] = {4, 15, 13, 12};      // T0, T3, T4, T5
const int NOTES[4] = {262, 330, 392, 523};
const int THRESHOLD = 40;

void setup() {
  Serial.begin(115200);
}

void loop() {
  int k = -1;
  for (int i = 0; i < 4; i++) if (touchRead(PADS[i]) < THRESHOLD) { k = i; break; }
  if (k >= 0) tone(25, NOTES[k]); else noTone(25);
  delay(10);
}
`);
  return b.done();
});

proj('siren-button', { title: 'Two-tone siren', cat: 'Sound', board: 'arduino_nano', topic: 'siren',
  desc: 'Hold the button for a rising-and-falling siren with flashing red and blue LEDs.' }, () => {
  const b = PB('arduino_nano');
  b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D8>bz:P bz:N>mcu:GND');
  b.led('dr', 'D5', 'red').led('db', 'D6', 'blue');
  b.btn('btn', 'D2');
  b.code(`
// Two-tone siren: sweep 600 → 1200 Hz and back while the button is held.
void setup() {
  pinMode(2, INPUT_PULLUP);
  pinMode(5, OUTPUT); pinMode(6, OUTPUT);
}

void loop() {
  if (digitalRead(2) == HIGH) { noTone(8); digitalWrite(5, LOW); digitalWrite(6, LOW); return; }
  for (int f = 600; f < 1200 && digitalRead(2) == LOW; f += 15) { tone(8, f); digitalWrite(5, HIGH); digitalWrite(6, LOW); delay(6); }
  for (int f = 1200; f > 600 && digitalRead(2) == LOW; f -= 15) { tone(8, f); digitalWrite(5, LOW); digitalWrite(6, HIGH); delay(6); }
}
`);
  return b.done();
});

/* ===================== Games and timers ===================== */

proj('two-player-reflex', { title: 'Two-player reflex duel', cat: 'Games', board: 'esp32_devkit', topic: 'two-player-reaction',
  desc: 'Wait for the middle LED, then race to press your button. Pressing too early loses the round. The serial monitor keeps score.' }, () => {
  const b = PB('esp32_devkit');
  b.btn('p1', 'D13').btn('p2', 'D27');
  b.led('go', 'D26', 'yellow').led('w1', 'D12', 'green').led('w2', 'D25', 'blue');
  b.code(`
// Two-player reflex duel.
const int B1 = 13, B2 = 27, GO = 26, W1 = 12, W2 = 25;
int score1 = 0, score2 = 0;

void flash(int led) { for (int i = 0; i < 3; i++) { digitalWrite(led, HIGH); delay(150); digitalWrite(led, LOW); delay(150); } }

void setup() {
  Serial.begin(115200);
  pinMode(B1, INPUT_PULLUP); pinMode(B2, INPUT_PULLUP);
  pinMode(GO, OUTPUT); pinMode(W1, OUTPUT); pinMode(W2, OUTPUT);
}

void loop() {
  unsigned long start = millis() + random(1500, 4000);
  int winner = 0;
  while (millis() < start) {                       // false start check
    if (digitalRead(B1) == LOW) { winner = 2; break; }
    if (digitalRead(B2) == LOW) { winner = 1; break; }
    delay(1);
  }
  if (!winner) {
    digitalWrite(GO, HIGH);
    while (!winner) {
      if (digitalRead(B1) == LOW) winner = 1;
      else if (digitalRead(B2) == LOW) winner = 2;
      delay(1);
    }
    digitalWrite(GO, LOW);
  }
  if (winner == 1) score1++; else score2++;
  Serial.printf("Player %d wins the round. Score %d : %d\\n", winner, score1, score2);
  flash(winner == 1 ? W1 : W2);
  delay(1000);
}
`);
  return b.done();
});

proj('tm1637-stopwatch', { title: '4-digit stopwatch', cat: 'Displays', board: 'arduino_uno', topic: 'tm1637-stopwatch',
  desc: 'Start, stop and reset on two buttons, showing seconds and hundredths on a TM1637 display.' }, () => {
  const b = PB('arduino_uno');
  b.add('disp', 'tm1637').ws('mcu:D2>disp:CLK mcu:D3>disp:DIO mcu:5V>disp:VCC disp:GND>mcu:GND');
  b.btn('bGo', 'D4').btn('bReset', 'D5');
  b.code(`
#include <TM1637Display.h>
// 4-digit stopwatch: SS.hh (up to 99.99 s). The colon acts as the point.
TM1637Display display(2, 3);
bool running = false;
unsigned long startAt = 0, elapsed = 0;
int lastGo = HIGH;

void setup() {
  pinMode(4, INPUT_PULLUP); pinMode(5, INPUT_PULLUP);
  display.setBrightness(5);
  display.showNumberDecEx(0, 0x40, true);
}

void loop() {
  int go = digitalRead(4);
  if (go == LOW && lastGo == HIGH) {
    if (running) elapsed += millis() - startAt; else startAt = millis();
    running = !running;
  }
  lastGo = go;
  if (digitalRead(5) == LOW && !running) elapsed = 0;
  unsigned long ms = elapsed + (running ? millis() - startAt : 0);
  display.showNumberDecEx((ms / 10) % 10000, 0x40, true);
  delay(10);
}
`);
  return b.done();
});

proj('keypad-countdown', { title: 'Keypad countdown timer', cat: 'Displays', board: 'esp32_devkit', topic: 'keypad-timer',
  desc: 'Type a number of seconds on the keypad and press # to start; the LCD counts down and the buzzer sounds at zero. * clears.' }, () => {
  const b = PB('esp32_devkit');
  b.add('kp', 'keypad').ws('mcu:D13>kp:R1 mcu:D12>kp:R2 mcu:D14>kp:R3 mcu:D27>kp:R4 mcu:D26>kp:C1 mcu:D25>kp:C2 mcu:D33>kp:C3 mcu:D32>kp:C4');
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.add('bz', 'buzzer', { kind: 'active' }).ws('mcu:D18>bz:P bz:N>mcu:GND');
  b.code(`
#include <Keypad.h>
#include <LiquidCrystal_I2C.h>
// Keypad countdown timer.
const byte ROWS = 4, COLS = 4;
char keys[ROWS][COLS] = {{'1','2','3','A'},{'4','5','6','B'},{'7','8','9','C'},{'*','0','#','D'}};
byte rowPins[ROWS] = {13, 12, 14, 27};
byte colPins[COLS] = {26, 25, 33, 32};
Keypad keypad = Keypad(makeKeymap(keys), rowPins, colPins, ROWS, COLS);
LiquidCrystal_I2C lcd(0x27, 16, 2);
long entry = 0;

void setup() {
  pinMode(18, OUTPUT);
  lcd.init(); lcd.backlight();
  lcd.print("Seconds, then #");
}

void loop() {
  char k = keypad.getKey();
  if (!k) return;
  if (k >= '0' && k <= '9' && entry < 99999) entry = entry * 10 + (k - '0');
  if (k == '*') entry = 0;
  lcd.setCursor(0, 1); lcd.print(entry); lcd.print(" s          ");
  if (k == '#' && entry > 0) {
    for (long s = entry; s >= 0; s--) {
      lcd.setCursor(0, 1); lcd.printf("%02ld:%02ld left     ", s / 60, s % 60);
      delay(1000);
    }
    for (int i = 0; i < 5; i++) { digitalWrite(18, HIGH); delay(150); digitalWrite(18, LOW); delay(100); }
    entry = 0;
    lcd.setCursor(0, 1); lcd.print("Done            ");
  }
}
`);
  return b.done();
});

proj('joystick-direction-leds', { title: 'Joystick direction lights', cat: 'Inputs', board: 'arduino_uno', topic: 'joystick-leds',
  desc: 'Four LEDs in a cross show which way the joystick is pushed; pressing it lights all four.' }, () => {
  const b = PB('arduino_uno');
  b.add('joy', 'joystick').ws('joy:GND>mcu:GND mcu:5V>joy:VCC joy:VRX>mcu:A0 joy:VRY>mcu:A1 joy:SW>mcu:D2');
  b.led('up', 'D9', 'green').led('down', 'D10', 'green').led('left', 'D11', 'yellow').led('right', 'D12', 'yellow');
  b.code(`
// Joystick direction lights. Centre reads about 512; ±200 is the dead zone.
void setup() {
  pinMode(2, INPUT_PULLUP);
  for (int p = 9; p <= 12; p++) pinMode(p, OUTPUT);
}

void loop() {
  int x = analogRead(A0) - 512, y = analogRead(A1) - 512;
  bool all = digitalRead(2) == LOW;
  digitalWrite(9, all || y < -200);    // up
  digitalWrite(10, all || y > 200);    // down
  digitalWrite(11, all || x < -200);   // left
  digitalWrite(12, all || x > 200);    // right
  delay(20);
}
`);
  return b.done();
});

proj('relay-timer', { title: 'Push-button relay timer', cat: 'Home and safety', board: 'esp32_devkit', topic: 'staircase-timer',
  desc: 'Like a staircase light: one press switches the relay on for 30 seconds; another press during that time restarts the count.' }, () => {
  const b = PB('esp32_devkit');
  b.btn('btn', 'D4');
  b.add('rel', 'relay').ws('mcu:VIN>rel:VCC rel:GND>mcu:GND mcu:D26>rel:IN');
  b.code(`
// Staircase light timer.
const int BTN = 4, RELAY = 26;
const unsigned long ON_MS = 30000;
unsigned long until = 0;

void setup() {
  Serial.begin(115200);
  pinMode(BTN, INPUT_PULLUP);
  pinMode(RELAY, OUTPUT);
}

void loop() {
  if (digitalRead(BTN) == LOW) until = millis() + ON_MS;
  bool on = millis() < until;
  digitalWrite(RELAY, on);
  static unsigned long lastPrint = 0;
  if (on && millis() - lastPrint > 1000) { lastPrint = millis(); Serial.printf("%lu s left\\n", (until - millis()) / 1000); }
  delay(20);
}
`);
  return b.done();
});

proj('voltmeter-lcd', { title: 'LCD voltmeter', cat: 'Sensors', board: 'arduino_uno', topic: 'voltmeter',
  desc: 'Measures 0–25 V through a 30k/7.5k divider and shows the voltage on an LCD. A 9 V battery is connected as the test source.' }, () => {
  const b = PB('arduino_uno');
  b.add('bat', 'battery_9v');
  b.group(() => b.add('r1', 'resistor', { r: '30k' }).add('r2', 'resistor', { r: '7.5k' }));
  b.ws('bat:P>r1:A r1:B>mcu:A0 mcu:A0>r2:A r2:B>mcu:GND bat:N>mcu:GND');
  b.add('lcd', 'lcd_i2c').ws('mcu:5V>lcd:VCC lcd:GND>mcu:GND mcu:A4>lcd:SDA mcu:A5>lcd:SCL');
  b.code(`
#include <LiquidCrystal_I2C.h>
// LCD voltmeter. The divider scales the input by 7.5/(30+7.5) = 1/5,
// so 25 V becomes 5 V at A0. Multiply back by 5 to get the real voltage.
LiquidCrystal_I2C lcd(0x27, 16, 2);
const float RATIO = (30.0 + 7.5) / 7.5;

void setup() {
  lcd.init(); lcd.backlight();
  lcd.print("Voltmeter 0-25V");
}

void loop() {
  float vA0 = analogRead(A0) * 5.0 / 1023.0;
  float v = vA0 * RATIO;
  lcd.setCursor(0, 1); lcd.print(v, 2); lcd.print(" V     ");
  delay(300);
}
`);
  return b.done();
});

/* ===================== Wi-Fi ===================== */

proj('wifi-scanner', { title: 'Wi-Fi network scanner', cat: 'Wi-Fi', board: 'esp32_devkit', topic: 'wifi-scan',
  desc: 'Lists the Wi-Fi networks the ESP32 can see, with signal strength and a simple bar, every ten seconds.' }, () => {
  const b = PB('esp32_devkit');
  b.code(`
#include <WiFi.h>
// Wi-Fi scanner. RSSI is in dBm: -50 is excellent, -80 is weak.
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
}

void loop() {
  int n = WiFi.scanNetworks();
  Serial.printf("%d networks found\\n", n);
  for (int i = 0; i < n; i++) {
    int rssi = WiFi.RSSI(i);
    int bars = constrain(map(rssi, -90, -40, 0, 5), 0, 5);
    String bar = "";
    for (int k = 0; k < 5; k++) bar += k < bars ? "#" : ".";
    Serial.printf("%-20s %4d dBm %s\\n", WiFi.SSID(i).c_str(), rssi, bar.c_str());
  }
  delay(10000);
}
`);
  return b.done();
});

proj('web-thermometer', { title: 'Web thermometer', cat: 'Wi-Fi', board: 'esp32_devkit', topic: 'esp32-dht-webserver',
  desc: 'The ESP32 serves a small page with the DHT22\'s temperature and humidity that refreshes itself every five seconds.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('dht', 'dht22', {}, { t: 22.5, h: 51 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D4 mcu:3V3>rpu:A rpu:B>dht:DATA'));
  b.code(`
#include <WiFi.h>
#include <WebServer.h>
#include <DHT.h>
// Web thermometer. The page's <meta http-equiv="refresh"> makes the
// browser reload it every 5 s, so the numbers stay current.
const char* SSID = "ESPSIM-WiFi";
const char* PASS = "";
WebServer server(80);
DHT dht(4, DHT22);

void page() {
  float t = dht.readTemperature(), h = dht.readHumidity();
  String html = "<meta http-equiv='refresh' content='5'><h1>Room</h1>";
  html += "<p>Temperature: " + String(t, 1) + " &deg;C</p>";
  html += "<p>Humidity: " + String(h, 0) + " %</p>";
  server.send(200, "text/html", html);
}

void setup() {
  Serial.begin(115200);
  dht.begin();
  WiFi.begin(SSID, PASS);
  while (WiFi.status() != WL_CONNECTED) delay(250);
  Serial.print("Open http://"); Serial.println(WiFi.localIP());
  server.on("/", page);
  server.begin();
}

void loop() {
  server.handleClient();
}
`);
  return b.done();
});

proj('web-servo', { title: 'Servo from a web page', cat: 'Wi-Fi', board: 'esp32_devkit', topic: 'esp32-web-servo',
  desc: 'Links on the ESP32\'s page set a servo to 0°, 45°, 90°, 135° or 180°. The page shows the current angle.' }, () => {
  const b = PB('esp32_devkit');
  b.add('sv', 'servo').ws('mcu:VIN>sv:V+ sv:GND>mcu:GND mcu:D13>sv:SIG');
  b.code(`
#include <WiFi.h>
#include <WebServer.h>
#include <ESP32Servo.h>
// Servo from a web page. The angle travels in the address:
// /set?a=90 → server.arg("a") gives "90".
WebServer server(80);
Servo servo;
int angle = 90;

void page() {
  String html = "<h1>Servo</h1><p>Angle: " + String(angle) + "&deg;</p><p>";
  for (int a = 0; a <= 180; a += 45) html += "<a href='/set?a=" + String(a) + "'>" + String(a) + "</a> ";
  server.send(200, "text/html", html + "</p>");
}

void setup() {
  Serial.begin(115200);
  servo.attach(13);
  servo.write(angle);
  WiFi.begin("ESPSIM-WiFi", "");
  while (WiFi.status() != WL_CONNECTED) delay(250);
  Serial.print("Open http://"); Serial.println(WiFi.localIP());
  server.on("/", page);
  server.on("/set", []() {
    angle = constrain(server.arg("a").toInt(), 0, 180);
    servo.write(angle);
    page();
  });
  server.begin();
}

void loop() {
  server.handleClient();
}
`);
  return b.done();
});

/* ===================== Raspberry Pi Pico ===================== */

proj('pico-traffic', { title: 'Pico traffic light', cat: 'Raspberry Pi Pico', board: 'pico', topic: 'pico-traffic-light',
  desc: 'The classic red, amber, green sequence on a Raspberry Pi Pico, written in Arduino C++ for the RP2040.' }, () => {
  const b = PB('pico');
  b.led('dr', 'GP15', 'red').led('dy', 'GP14', 'yellow').led('dg', 'GP13', 'green');
  b.code(`
// Pico traffic light (UK order: red, red+amber, green, amber).
const int RED = 15, AMBER = 14, GREEN = 13;

void lights(int r, int a, int g) { digitalWrite(RED, r); digitalWrite(AMBER, a); digitalWrite(GREEN, g); }

void setup() {
  pinMode(RED, OUTPUT); pinMode(AMBER, OUTPUT); pinMode(GREEN, OUTPUT);
}

void loop() {
  lights(1, 0, 0); delay(3000);
  lights(1, 1, 0); delay(1000);
  lights(0, 0, 1); delay(3000);
  lights(0, 1, 0); delay(1000);
}
`);
  return b.done();
});

proj('pico-pot-servo', { title: 'Pico knob servo', cat: 'Raspberry Pi Pico', board: 'pico', topic: 'pico-servo',
  desc: 'A potentiometer on GP26 (ADC0) sets a servo\'s angle on GP16. The Pico\'s ADC reads 0–1023 here by default.' }, () => {
  const b = PB('pico');
  b.add('pot', 'pot', {}, { pos: 0.25 }).ws('mcu:3V3>pot:L pot:W>mcu:GP26 pot:R>mcu:GND');
  b.add('sv', 'servo').ws('mcu:VBUS>sv:V+ sv:GND>mcu:GND mcu:GP16>sv:SIG');
  b.code(`
#include <Servo.h>
// Pico knob servo. The servo is powered from VBUS (USB 5 V); its signal
// works fine at the Pico's 3.3 V.
Servo servo;

void setup() {
  servo.attach(16);
}

void loop() {
  servo.write(map(analogRead(26), 0, 1023, 0, 180));
  delay(15);
}
`);
  return b.done();
});
