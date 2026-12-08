/* =====================================================================
 * ESPSIM built-in projects, batch 13 (2.11)
 *   cpy-*        CircuitPython on the Pico and the ESP32-S3
 *   gap-*        projects the courses needed: SPI and timing on the Pico,
 *                ESP8266 and STM32, and harder STM32 projects
 * Written for ESPSIM.
 * ===================================================================== */
TEMPLATE_CATS.splice(TEMPLATE_CATS.indexOf('MicroPython') + 1, 0, 'CircuitPython');
const cpy = (id, meta, build) => proj(id, Object.assign({ cat: 'CircuitPython' }, meta), build);

/* ---- CircuitPython: the same five ideas on two boards ---- */
const CPY_BOARDS = [
  // code names (board.X) and the matching pin labels on the drawing (…W)
  { t: 'pico', n: 'Pico', led: 'GP15', ledW: 'GP15', btn: 'GP16', btnW: 'GP16', adcW: 'GP26', adcName: 'A0', neo: 'GP0', neoW: 'GP0', ref: '3V3' },
  { t: 'esp32_s3', n: 'ESP32-S3', led: 'IO4', ledW: 'GPIO4', btn: 'IO5', btnW: 'GPIO5', adcW: 'GPIO1', adcName: 'IO1', neo: 'IO6', neoW: 'GPIO6', ref: '3V3' }
];
const CPY_PROJECTS = [
  { k: 'blink', title: 'blink', d: 'The first CircuitPython program: an LED on and off every half second, using digitalio.',
    add: (b, B) => b.led('led', B.ledW, 'red'),
    code: B => `import board
import digitalio
import time

# A pin becomes a DigitalInOut object; direction says it drives the LED.
led = digitalio.DigitalInOut(board.${B.led})
led.direction = digitalio.Direction.OUTPUT

while True:
    led.value = True      # on
    time.sleep(0.5)
    led.value = False     # off
    time.sleep(0.5)
` },
  { k: 'button', title: 'button and LED', d: 'A button with the internal pull-up switches an LED. Pressed reads False, because the button connects the pin to GND.',
    add: (b, B) => { b.led('led', B.ledW, 'green'); b.btn('btn', B.btnW); },
    code: B => `import board
import digitalio

led = digitalio.DigitalInOut(board.${B.led})
led.direction = digitalio.Direction.OUTPUT

button = digitalio.DigitalInOut(board.${B.btn})
button.direction = digitalio.Direction.INPUT
button.pull = digitalio.Pull.UP       # reads True until the button is pressed

while True:
    led.value = not button.value      # pressed (False) lights the LED
` },
  { k: 'dimmer', title: 'knob dimmer', d: 'A potentiometer sets an LED\'s brightness. AnalogIn.value and PWMOut.duty_cycle both run from 0 to 65535, so the reading goes straight across.',
    add: (b, B) => { b.led('led', B.ledW, 'yellow'); b.add('pot', 'pot', {}, { pos: 0.4 }).ws(`mcu:GND>pot:L pot:W>mcu:${B.adcW} pot:R>mcu:${B.ref}`); },
    code: B => `import board
import analogio
import pwmio
import time

knob = analogio.AnalogIn(board.${B.adcName})
led = pwmio.PWMOut(board.${B.led}, frequency=1000)

while True:
    led.duty_cycle = knob.value       # 0-65535 in, 0-65535 out
    volts = knob.value * 3.3 / 65535
    print("knob:", round(volts, 2), "V")
    time.sleep(0.1)
` },
  { k: 'rainbow', title: 'NeoPixel rainbow', d: 'A ring of 12 NeoPixels shows a moving rainbow with CircuitPython\'s neopixel library, at 30 % brightness.',
    add: (b, B) => b.add('ring', 'neopixel_ring').ws(`mcu:${B.ref}>ring:VCC ring:GND>mcu:GND mcu:${B.neoW}>ring:DIN`),
    code: B => `import board
import neopixel
import time

pixels = neopixel.NeoPixel(board.${B.neo}, 12, brightness=0.3, auto_write=False)

def wheel(pos):
    # 0-255 round the colour wheel: red -> green -> blue -> red
    if pos < 85:
        return (255 - pos * 3, pos * 3, 0)
    if pos < 170:
        pos -= 85
        return (0, 255 - pos * 3, pos * 3)
    pos -= 170
    return (pos * 3, 0, 255 - pos * 3)

step = 0
while True:
    for i in range(12):
        pixels[i] = wheel((i * 256 // 12 + step) % 256)
    pixels.show()             # auto_write is off, so send all 12 at once
    step = (step + 4) % 256
    time.sleep(0.03)
` },
  { k: 'timer', title: 'two blinks without sleep', d: 'Two LEDs blink at different rates with time.monotonic(): each checks its own clock, so neither waits for the other.',
    add: (b, B) => { b.led('l1', B.ledW, 'red'); b.led('l2', B.btnW, 'green'); },
    code: B => `import board
import digitalio
import time

def out(pin):
    p = digitalio.DigitalInOut(pin)
    p.direction = digitalio.Direction.OUTPUT
    return p

red = out(board.${B.led})
green = out(board.${B.btn})
red_last = green_last = time.monotonic()

while True:
    now = time.monotonic()            # seconds since start, as a float
    if now - red_last >= 0.25:
        red.value = not red.value
        red_last = now
    if now - green_last >= 0.7:
        green.value = not green.value
        green_last = now
` }
];
for (const B of CPY_BOARDS) for (const X of CPY_PROJECTS) {
  cpy(`cpy-${B.t.replace('_', '-')}-${X.k}`, { title: `${B.n} CircuitPython ${X.title}`, board: B.t, topic: `${B.t === 'pico' ? '' : 'esp32-s3-'}circuitpython-${X.k}`, desc: X.d }, () => {
    const b = PB(B.t);
    X.add(b, B);
    b.code(X.code(B));
    return b.done();
  });
}

/* ---- Course gaps: SPI and timing on boards that had no example ---- */
// SPI: a MAX7219 matrix on hardware SPI pins
const GAP_SPI = [
  { t: 'pico', n: 'Pico', w: 'mcu:VBUS>m:VCC m:GND>mcu:GND mcu:GP19>m:DIN mcu:GP17>m:CS mcu:GP18>m:CLK', din: 19, clk: 18, cs: 17 },
  { t: 'esp8266_nodemcu', n: 'NodeMCU', w: 'mcu:VIN>m:VCC m:GND>mcu:GND mcu:D7>m:DIN mcu:D8>m:CS mcu:D5>m:CLK', din: 13, clk: 14, cs: 15 },
  { t: 'bluepill', n: 'Blue Pill', w: 'mcu:5V>m:VCC m:GND>mcu:GND mcu:A7>m:DIN mcu:A4>m:CS mcu:A5>m:CLK', din: 'PA7', clk: 'PA5', cs: 'PA4' }
];
for (const G of GAP_SPI) {
  proj(`gap-${G.t.replace('_', '-')}-spi-matrix`, { title: `${G.n} SPI: scrolling dot on a MAX7219`, cat: 'Displays', board: G.t, topic: `${G.t.replace('_', '-')}-spi-max7219`,
    desc: 'The MAX7219 is driven over SPI: DIN carries data, CLK the clock, CS chooses the chip. A dot runs across the 8×8 matrix row by row.' }, () => {
    const b = PB(G.t);
    b.add('m', 'max7219_matrix').ws(G.w);
    b.code(`#include <LedControl.h>
// ${G.n} driving a MAX7219 8x8 matrix over SPI.
// LedControl(DIN, CLK, CS, number of chips) sends 16-bit SPI words:
// a register address (which row) and the data (which LEDs in that row).
LedControl lc(${G.din}, ${G.clk}, ${G.cs}, 1);

void setup() {
  lc.shutdown(0, false);    // wake the chip from power saving
  lc.setIntensity(0, 6);    // brightness 0-15
  lc.clearDisplay(0);
}

void loop() {
  for (int row = 0; row < 8; row++) {
    for (int col = 0; col < 8; col++) {
      lc.setLed(0, row, col, true);
      delay(40);
      lc.setLed(0, row, col, false);
    }
  }
}
`);
    return b.done();
  });
}
// Timing: two LEDs and a button handled together with millis()
const GAP_TIME = [
  { t: 'pico', n: 'Pico', a: ['GP15', 15], c: ['GP14', 14], btn: ['GP16', 16] },
  { t: 'esp8266_nodemcu', n: 'NodeMCU', a: ['D1', 5], c: ['D2', 4], btn: ['D5', 14] },
  { t: 'bluepill', n: 'Blue Pill', a: ['B0', 'PB0'], c: ['B1', 'PB1'], btn: ['A0', 'PA0'] }
];
for (const G of GAP_TIME) {
  proj(`gap-${G.t.replace('_', '-')}-millis`, { title: `${G.n} multitasking with millis()`, cat: 'Basics', board: G.t, topic: `${G.t.replace('_', '-')}-millis-multitask`,
    desc: 'Two LEDs blink at different speeds while a button is read with debouncing, all without delay(). Each job keeps its own "last time" and checks millis().' }, () => {
    const b = PB(G.t);
    b.led('la', G.a[0], 'red'); b.led('lc', G.c[0], 'green'); b.btn('btn', G.btn[0]);
    b.code(`
// ${G.n}: three jobs at once with millis().
const int LED_A = ${G.a[1]}, LED_B = ${G.c[1]}, BUTTON = ${G.btn[1]};
unsigned long lastA = 0, lastB = 0, lastBtn = 0;
int presses = 0, stable = HIGH, lastRead = HIGH;

void setup() {
  Serial.begin(115200);
  pinMode(LED_A, OUTPUT);
  pinMode(LED_B, OUTPUT);
  pinMode(BUTTON, INPUT_PULLUP);
}

void loop() {
  unsigned long now = millis();
  // job 1: LED A every 250 ms
  if (now - lastA >= 250) { lastA = now; digitalWrite(LED_A, !digitalRead(LED_A)); }
  // job 2: LED B every 700 ms
  if (now - lastB >= 700) { lastB = now; digitalWrite(LED_B, !digitalRead(LED_B)); }
  // job 3: debounce the button: accept a change only after 30 ms unchanged
  int r = digitalRead(BUTTON);
  if (r != lastRead) { lastRead = r; lastBtn = now; }
  if (now - lastBtn > 30 && r != stable) {
    stable = r;
    if (stable == LOW) Serial.println(String("presses: ") + (++presses));
  }
}
`);
    return b.done();
  });
}
// Harder STM32 projects: a state machine and an I2C display
proj('gap-bluepill-traffic-fsm', { title: 'Blue Pill pedestrian crossing (state machine)', cat: 'STM32', board: 'bluepill', topic: 'stm32-state-machine-crossing',
  desc: 'A pedestrian crossing written as a state machine: an enum of states, a switch that runs the current one, and millis() timing. The button requests the crossing; the lights run their sequence without blocking.' }, () => {
  const b = PB('bluepill');
  b.led('r', 'B0', 'red'); b.led('y', 'B1', 'yellow'); b.led('g', 'B10', 'green'); b.led('walk', 'B11', 'green'); b.btn('btn', 'A0');
  b.code(`
// Pedestrian crossing as a finite state machine.
enum State { CARS_GO, CARS_SLOW, WALK, WAIT };
int state = CARS_GO;           // holds one of the State values
unsigned long entered = 0;        // when the current state started
bool requested = false;

const int RED = PB0, AMBER = PB1, GREEN = PB10, WALK_LED = PB11, BUTTON = PA0;

void lights(bool r, bool a, bool g, bool w) {
  digitalWrite(RED, r); digitalWrite(AMBER, a); digitalWrite(GREEN, g); digitalWrite(WALK_LED, w);
}
void go(int s) { state = s; entered = millis(); }

void setup() {
  int out[] = {RED, AMBER, GREEN, WALK_LED};
  for (int i = 0; i < 4; i++) pinMode(out[i], OUTPUT);
  pinMode(BUTTON, INPUT_PULLUP);
  go(CARS_GO);
}

void loop() {
  unsigned long t = millis() - entered;     // time in this state
  if (digitalRead(BUTTON) == LOW) requested = true;
  switch (state) {
    case CARS_GO:   lights(0, 0, 1, 0); if (requested && t > 2000) go(CARS_SLOW); break;
    case CARS_SLOW: lights(0, 1, 0, 0); if (t > 1500) go(WALK); break;
    case WALK:      lights(1, 0, 0, 1); requested = false; if (t > 4000) go(WAIT); break;
    case WAIT:      lights(1, 1, 0, (t / 250) % 2); if (t > 2000) go(CARS_GO); break;  // walk light flashes
  }
}
`);
  return b.done();
});
proj('gap-bluepill-oled-meter', { title: 'Blue Pill voltmeter on an OLED', cat: 'STM32', board: 'bluepill', topic: 'stm32-oled-voltmeter',
  desc: 'The Blue Pill reads a voltage on PA1, averages 16 samples to steady it, and shows the value and a bar graph on an I²C OLED.' }, () => {
  const b = PB('bluepill');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:B6>oled:SCL mcu:B7>oled:SDA');
  b.add('pot', 'pot', {}, { pos: 0.6 }).ws('mcu:GND>pot:L pot:W>mcu:A1 pot:R>mcu:3V3');
  b.code(`#include <Wire.h>
#include <Adafruit_SSD1306.h>
// Blue Pill voltmeter: I2C OLED on PB6 (SCL) / PB7 (SDA), input on PA1.
Adafruit_SSD1306 display(128, 64, &Wire, -1);

float readVolts() {
  long sum = 0;
  for (int i = 0; i < 16; i++) sum += analogRead(PA1);   // average away the noise
  return (sum / 16.0) * 3.3 / 1023.0;                      // 10-bit ADC, 3.3 V reference
}

void setup() {
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.setTextColor(SSD1306_WHITE);
}

void loop() {
  float v = readVolts();
  display.clearDisplay();
  display.setTextSize(3);
  display.setCursor(4, 8);
  display.print(v, 2);
  display.print("V");
  display.drawRect(0, 44, 128, 14, SSD1306_WHITE);
  display.fillRect(2, 46, (int)(v / 3.3 * 124), 10, SSD1306_WHITE);
  display.display();
  delay(100);
}
`);
  return b.done();
});
