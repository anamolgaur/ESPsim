/* =====================================================================
 * ESPSIM — project library, batch 10: addressable LEDs and the TB6612
 * ---------------------------------------------------------------------
 *   NEO_EFFECTS × NEO_SHAPES     light effects with Adafruit_NeoPixel on
 *                                rings (12/16/24), strips (8/30)
 *   FastLED versions             the same ideas with the FastLED library
 *   NEO_MATRIX                   pictures and animations on an 8×8 panel
 *   sensor gauges                any sensor from batch 8 as a colour bar
 *                                on a ring, on the ESP32 and other boards
 *   colour remotes               ring colour from web/MQTT/BLE/IR/knob
 *   MicroPython effects          neopixel module on ESP32 and Pico
 *   TB6612 projects              the small MOSFET motor driver
 * Written for ESPSIM.
 * ===================================================================== */

/* ---------------------------------------------------------------------
 * Shapes. N = number of pixels. All on ESP32 GPIO23, powered from VIN
 * (5 V from USB). On hardware: a 300-500 Ω resistor in the data line and
 * a 1000 µF capacitor across the supply protect the first pixel, and a
 * long strip needs its own 5 V supply (up to 60 mA per pixel at full white).
 * ------------------------------------------------------------------- */
const NEO_SHAPES = [
  { k: 'ring12', t: 'neopixel_ring', n: 12, name: '12-LED ring' },
  { k: 'ring16', t: 'neopixel_ring16', n: 16, name: '16-LED ring' },
  { k: 'ring24', t: 'neopixel_ring24', n: 24, name: '24-LED ring' },
  { k: 'strip8', t: 'neopixel_strip', n: 8, name: '8-LED stick' },
  { k: 'strip30', t: 'neopixel_strip30', n: 30, name: '30-LED strip' }
];
const neoWire = (b, S, pin = 'D23', vin = 'VIN') => b.add('px', S.t).ws(`mcu:${vin}>px:VCC px:GND>mcu:GND mcu:${pin}>px:DIN`);

/* Each effect: a short description and the body of loop() (plus optional
 * globals). They use N, pixels and the helper wheel() defined below. */
const NEO_EFFECTS = [
  { k: 'rainbow', name: 'Rainbow', d: 'A rainbow that turns slowly around the pixels.',
    loop: `  // ColorHSV takes a hue 0..65535 (once round the colour wheel)
  for (int i = 0; i < N; i++) pixels.setPixelColor(i, pixels.ColorHSV(hue + i * 65536L / N));
  pixels.show();
  hue += 256;
  delay(20);`, glob: 'long hue = 0;' },
  { k: 'wipe', name: 'Colour wipe', d: 'Fills the pixels one by one in red, then green, then blue.',
    glob: 'uint32_t colours[] = {0xFF0000, 0x00FF00, 0x0000FF};\nint which = 0;',
    loop: `  for (int i = 0; i < N; i++) {
    pixels.setPixelColor(i, colours[which]);
    pixels.show();
    delay(50);
  }
  which = (which + 1) % 3;` },
  { k: 'theater', name: 'Theatre chase', d: 'Every third pixel lit, stepping along like the bulbs round an old cinema sign.',
    glob: 'int offset = 0;',
    loop: `  pixels.clear();
  for (int i = offset; i < N; i += 3) pixels.setPixelColor(i, pixels.Color(255, 160, 40));
  pixels.show();
  offset = (offset + 1) % 3;
  delay(120);` },
  { k: 'comet', name: 'Comet', d: 'A bright head with a fading tail runs round and round.',
    glob: 'int head = 0;',
    loop: `  // dim every pixel a little: that leaves the fading tail behind the head
  for (int i = 0; i < N; i++) {
    uint32_t c = pixels.getPixelColor(i);
    pixels.setPixelColor(i, ((c >> 16) & 255) * 3 / 4, ((c >> 8) & 255) * 3 / 4, (c & 255) * 3 / 4);
  }
  pixels.setPixelColor(head, pixels.Color(80, 160, 255));
  pixels.show();
  head = (head + 1) % N;
  delay(40);` },
  { k: 'breathe', name: 'Breathing', d: 'All pixels fade in and out slowly in one colour, like a sleeping laptop.',
    loop: `  // a sine wave gives a softer fade than a straight ramp
  float s = (sin(millis() / 1000.0 * PI) + 1) / 2;     // 0..1, one breath every 2 s
  int v = 5 + s * 200;
  pixels.fill(pixels.Color(0, v / 2, v));
  pixels.show();
  delay(20);` },
  { k: 'twinkle', name: 'Twinkle', d: 'Random pixels light up in warm white and fade away, like fairy lights.',
    loop: `  for (int i = 0; i < N; i++) {
    uint32_t c = pixels.getPixelColor(i);
    pixels.setPixelColor(i, ((c >> 16) & 255) * 9 / 10, ((c >> 8) & 255) * 9 / 10, (c & 255) * 9 / 10);
  }
  if (random(3) == 0) pixels.setPixelColor(random(N), pixels.Color(255, 190, 90));
  pixels.show();
  delay(40);` },
  { k: 'fire', name: 'Fire flicker', d: 'Every pixel flickers in reds and oranges at random, like a candle or a fire.',
    loop: `  for (int i = 0; i < N; i++) {
    int heat = random(90, 255);               // brightness of this flame
    pixels.setPixelColor(i, heat, heat * random(20, 45) / 100, 0);
  }
  pixels.show();
  delay(random(40, 110));` },
  { k: 'police', name: 'Police lights', d: 'Half the pixels flash red, then the other half flash blue, twice each.',
    loop: `  for (int side = 0; side < 2; side++) {
    for (int flash = 0; flash < 2; flash++) {
      pixels.clear();
      for (int i = side * N / 2; i < (side + 1) * N / 2; i++) pixels.setPixelColor(i, side ? 0x0000FF : 0xFF0000);
      pixels.show(); delay(70);
      pixels.clear(); pixels.show(); delay(70);
    }
  }` },
  { k: 'scanner', name: 'Scanner', d: 'A red eye sweeps back and forth with a short glow either side.',
    glob: 'int pos = 0, dir = 1;',
    loop: `  pixels.clear();
  pixels.setPixelColor(pos, pixels.Color(255, 0, 0));
  if (pos > 0) pixels.setPixelColor(pos - 1, pixels.Color(40, 0, 0));
  if (pos < N - 1) pixels.setPixelColor(pos + 1, pixels.Color(40, 0, 0));
  pixels.show();
  pos += dir;
  if (pos == 0 || pos == N - 1) dir = -dir;   // turn round at either end
  delay(60);` },
  { k: 'fade', name: 'Colour fade', d: 'All pixels change smoothly from one colour to the next through the whole wheel.',
    glob: 'long hue = 0;',
    loop: `  pixels.fill(pixels.ColorHSV(hue, 255, 180));
  pixels.show();
  hue = (hue + 128) % 65536;
  delay(15);` },
  { k: 'sparkle', name: 'Sparkle', d: 'A dim blue background with single white sparks that flash for a moment.',
    loop: `  pixels.fill(pixels.Color(0, 0, 20));
  pixels.setPixelColor(random(N), pixels.Color(255, 255, 255));
  pixels.show();
  delay(60);` },
  { k: 'progress', name: 'Loading bar', d: 'Fills up from the first pixel to the last in green, then empties and starts again: the shape of a progress bar or a timer.',
    glob: 'int lit = 0;',
    loop: `  pixels.clear();
  for (int i = 0; i < lit; i++) pixels.setPixelColor(i, pixels.Color(0, 160, 40));
  pixels.show();
  lit = (lit + 1) % (N + 1);
  delay(lit == 0 ? 600 : 150);` }
];
for (const S of NEO_SHAPES) for (const E of NEO_EFFECTS) {
  proj(`neo-${E.k}-${S.k}`, { title: `${E.name} on a NeoPixel ${S.name}`, cat: 'Lights', board: 'esp32_devkit', topic: `neopixel-${S.k}-${E.k}`,
    desc: `${E.d} Adafruit_NeoPixel library, ${S.n} WS2812B pixels on GPIO23.` }, () => {
    const b = PB('esp32_devkit');
    neoWire(b, S);
    b.code(`#include <Adafruit_NeoPixel.h>
// ${E.name} on a ${S.name}. Each WS2812B pixel holds a 24-bit colour and
// passes the rest of the data on to the next pixel, so one wire drives them all.
const int PIN = 23, N = ${S.n};
Adafruit_NeoPixel pixels(N, PIN, NEO_GRB + NEO_KHZ800);
${E.glob || ''}

void setup() {
  pixels.begin();
  pixels.setBrightness(80);      // 0-255; keeps current (and heat) down
}

void loop() {
${E.loop}
}
`);
    return b.done();
  });
}

/* ---------------------------------------------------------------------
 * FastLED versions on the 30-LED strip
 * ------------------------------------------------------------------- */
const FL_EFFECTS = [
  { k: 'rainbow', name: 'Rainbow', d: 'fill_rainbow paints the whole strip in one call; the start hue moves each frame.',
    glob: 'uint8_t hue = 0;', loop: '  fill_rainbow(leds, N, hue, 255 / N);\n  FastLED.show();\n  hue++;\n  delay(20);' },
  { k: 'confetti', name: 'Confetti', d: 'Random coloured dots appear and fade: fadeToBlackBy dims everything a little each frame.',
    loop: '  fadeToBlackBy(leds, N, 12);\n  leds[random8(N)] = CHSV(random8(), 200, 255);\n  FastLED.show();\n  delay(20);' },
  { k: 'sinelon', name: 'Sinelon', d: 'A dot swings back and forth with beatsin8, a sine wave in beats per minute, leaving a trail.',
    loop: '  fadeToBlackBy(leds, N, 20);\n  int pos = beatsin8(13, 0, N - 1);    // 13 swings a minute\n  leds[pos] = CHSV(millis() / 40, 255, 192);\n  FastLED.show();\n  delay(15);' },
  { k: 'bpm', name: 'Beat pulse', d: 'Colour stripes pulse in brightness to a 62 beats-per-minute beat.',
    loop: '  uint8_t beat = beatsin8(62, 64, 255);\n  for (int i = 0; i < N; i++) leds[i] = CHSV(i * 2 + millis() / 30, 255, beat - i * 3);\n  FastLED.show();\n  delay(15);' },
  { k: 'juggle', name: 'Juggle', d: 'Four coloured dots weave in and out of each other at different speeds.',
    loop: '  fadeToBlackBy(leds, N, 20);\n  for (int j = 0; j < 4; j++) leds[beatsin8(j + 7, 0, N - 1)] = CHSV(j * 64, 200, 255);\n  FastLED.show();\n  delay(15);' },
  { k: 'gradient', name: 'Gradient', d: 'A smooth blend from one named colour to another, with fill_gradient_RGB.',
    loop: '  fill_gradient_RGB(leds, 0, CRGB::DeepSkyBlue, N - 1, CRGB::HotPink);\n  FastLED.show();\n  delay(500);' },
  { k: 'wave', name: 'Ocean wave', d: 'Shades of blue roll along the strip, made with sin8 (a sine wave on 0-255).',
    glob: 'uint8_t t = 0;', loop: '  for (int i = 0; i < N; i++) leds[i] = CHSV(150 + sin8(i * 10 + t) / 10, 255, sin8(i * 8 - t * 2));\n  FastLED.show();\n  t += 3;\n  delay(20);' },
  { k: 'meteor', name: 'Meteor', d: 'A white meteor falls along the strip; its tail breaks up as random pixels fade faster.',
    glob: 'int head = 0;', loop: '  for (int i = 0; i < N; i++) if (random8(10) > 4) leds[i] = blend(leds[i], CRGB::Black, 60);\n  leds[head] = CRGB::White;\n  FastLED.show();\n  head = (head + 1) % N;\n  delay(30);' }
];
for (const E of FL_EFFECTS) {
  proj(`fastled-${E.k}`, { title: `FastLED ${E.name.toLowerCase()}`, cat: 'Lights', board: 'esp32_devkit', topic: `fastled-${E.k}`,
    desc: `${E.d} FastLED library, 30 WS2812B LEDs on GPIO23.` }, () => {
    const b = PB('esp32_devkit');
    neoWire(b, NEO_SHAPES[4]);
    b.code(`#include <FastLED.h>
// FastLED ${E.name.toLowerCase()}. leds[] is the picture; FastLED.show() sends it to the strip.
#define N 30
#define PIN 23
CRGB leds[N];
${E.glob || ''}

void setup() {
  // chip type, data pin and colour order (WS2812B pixels expect green first)
  FastLED.addLeds<WS2812B, PIN, GRB>(leds, N);
  FastLED.setBrightness(90);
}

void loop() {
${E.loop}
}
`);
    return b.done();
  });
}

/* ---------------------------------------------------------------------
 * 8×8 NeoPixel matrix. Pixel number = y * 8 + x (row by row from the top
 * left). Some panels snake back on every other row; then use
 * (y % 2 ? y * 8 + 7 - x : y * 8 + x).
 * ------------------------------------------------------------------- */
const NEO_MATRIX = [
  { k: 'smiley', name: 'Smiley face', d: 'A yellow smiley drawn from an 8-row bitmap, one byte per row.',
    glob: 'const byte FACE[8] = {0b00111100, 0b01000010, 0b10100101, 0b10000001, 0b10100101, 0b10011001, 0b01000010, 0b00111100};',
    loop: '  for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++)\n    px.setPixelColor(xy(x, y), (FACE[y] >> (7 - x)) & 1 ? px.Color(255, 200, 0) : 0);\n  px.show();\n  delay(500);' },
  { k: 'heart', name: 'Beating heart', d: 'A red heart that grows brighter and dimmer like a heartbeat.',
    glob: 'const byte HEART[8] = {0b00000000, 0b01100110, 0b11111111, 0b11111111, 0b01111110, 0b00111100, 0b00011000, 0b00000000};',
    loop: '  // two quick beats then a pause\n  int beat[] = {60, 255, 60, 255, 60, 60};\n  for (int k = 0; k < 6; k++) {\n    for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++)\n      px.setPixelColor(xy(x, y), (HEART[y] >> (7 - x)) & 1 ? px.Color(beat[k], 0, beat[k] / 8) : 0);\n    px.show();\n    delay(150);\n  }' },
  { k: 'plasma', name: 'Plasma', d: 'Moving colour waves: each pixel\'s hue comes from sine waves of its position and the time.',
    loop: '  float t = millis() / 1000.0;\n  for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) {\n    float v = sin(x * 0.7 + t) + sin(y * 0.6 - t * 1.3) + sin((x + y) * 0.4 + t * 0.7);\n    px.setPixelColor(xy(x, y), px.ColorHSV((long)((v + 3) / 6 * 65535), 255, 150));\n  }\n  px.show();\n  delay(30);' },
  { k: 'rain', name: 'Digital rain', d: 'Green drops fall down the columns at random, each leaving a fading trail.',
    glob: 'int level[8][8];   // brightness of each pixel', loop: '  for (int y = 7; y > 0; y--) for (int x = 0; x < 8; x++) level[y][x] = level[y - 1][x] * 7 / 10;   // move down and fade\n  for (int x = 0; x < 8; x++) level[0][x] = random(8) == 0 ? 255 : level[0][x] / 3;\n  for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) px.setPixelColor(xy(x, y), px.Color(0, level[y][x], 0));\n  px.show();\n  delay(90);' },
  { k: 'life', name: 'Game of Life', d: 'Conway\'s Game of Life on an 8×8 board that wraps round at the edges. It restarts with a random board when it stops changing.',
    glob: 'bool cell[8][8], next[8][8];\nint gens = 0;\nvoid seed() { for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) cell[y][x] = random(3) == 0; gens = 0; }',
    setup: '  seed();',
    loop: '  bool changed = false;\n  for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) {\n    int n = 0;\n    for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++)\n      if ((dx || dy) && cell[(y + dy + 8) % 8][(x + dx + 8) % 8]) n++;\n    // a live cell survives with 2 or 3 neighbours; an empty one is born with exactly 3\n    next[y][x] = cell[y][x] ? (n == 2 || n == 3) : n == 3;\n    if (next[y][x] != cell[y][x]) changed = true;\n  }\n  for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) {\n    cell[y][x] = next[y][x];\n    px.setPixelColor(xy(x, y), cell[y][x] ? px.Color(0, 120, 255) : 0);\n  }\n  px.show();\n  if (!changed || ++gens > 60) seed();\n  delay(250);' },
  { k: 'arrows', name: 'Scrolling arrows', d: 'Chevrons scroll from left to right, the sort of sign used for a turn signal.',
    glob: 'int shift = 0;', loop: '  for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) {\n    // a ">" shape repeated every 4 columns\n    int d = x - shift + 16 - abs(y * 2 - 7) / 2;\n    px.setPixelColor(xy(x, y), (d % 4 == 0) ? px.Color(255, 110, 0) : 0);\n  }\n  px.show();\n  shift = (shift + 1) % 4;\n  delay(120);' }
];
for (const E of NEO_MATRIX) {
  proj(`neomatrix-${E.k}`, { title: `${E.name} on an 8×8 NeoPixel matrix`, cat: 'Lights', board: 'esp32_devkit', topic: `neopixel-matrix-${E.k}`,
    desc: `${E.d} 64 WS2812B pixels on GPIO23, numbered row by row.` }, () => {
    const b = PB('esp32_devkit');
    neoWire(b, { t: 'neopixel_matrix' });
    b.code(`#include <Adafruit_NeoPixel.h>
// ${E.name} on an 8×8 NeoPixel matrix.
Adafruit_NeoPixel px(64, 23, NEO_GRB + NEO_KHZ800);
// pixel number for column x, row y (row-by-row wiring)
int xy(int x, int y) { return y * 8 + x; }
${E.glob || ''}

void setup() {
  px.begin();
  px.setBrightness(60);
${E.setup || ''}
}

void loop() {
${E.loop}
}
`);
    return b.done();
  });
}

/* ---------------------------------------------------------------------
 * Sensor gauges: a 16-pixel ring shows a reading from green to red.
 * ------------------------------------------------------------------- */
const gaugeRange = S => S.range || (S.unit === '%' ? [0, 100] : S.k === 'hcsr04' ? [0, 200] : [0, 40]);
const gaugeCode = (S, pin, n) => `const int RING = ${pin}, N = ${n};
Adafruit_NeoPixel ring(N, RING, NEO_GRB + NEO_KHZ800);
const float LOW_END = ${gaugeRange(S)[0]}, HIGH_END = ${gaugeRange(S)[1]};   // empty ring .. full ring`;
const gaugeLoop = S => `${S.read}
  // how many pixels to light, and a colour from green (120°) at the bottom to red (0°) at the top
  float f = constrain((v - LOW_END) / (HIGH_END - LOW_END), 0, 1);
  int lit = round(f * N);
  ring.clear();
  for (int i = 0; i < lit; i++) ring.setPixelColor(i, ring.ColorHSV((long)(21845 * (1 - (float)i / N)), 255, 255));
  ring.show();
  Serial.print("${S.k}:"); Serial.println(v, ${S.dec});
  delay(200);`;
for (const S of SENSOR_KITS) {
  proj(`gauge-${S.k}`, { title: `${kitWhat(S)} gauge on a NeoPixel ring`, cat: 'Lights', board: 'esp32_devkit', topic: `${S.k}-neopixel`,
    desc: `The ${S.what} from a ${S.name} as a 16-pixel ring that fills from green to red: a gauge you can read across the room.` }, () => {
    const b = PB('esp32_devkit');
    S.wire(b);
    neoWire(b, NEO_SHAPES[1]);
    b.code(`${S.inc ? S.inc + '\n' : ''}#include <Adafruit_NeoPixel.h>
// ${kitWhat(S)} gauge: ${S.name} → 16-pixel ring on GPIO23.
${S.glob}
${gaugeCode(S, 23, 16)}

void setup() {
  Serial.begin(115200);
${S.setup || ''}
  ring.begin();
  ring.setBrightness(60);
}

void loop() {
${gaugeLoop(S)}
}
`);
    return b.done();
  });
}
// the same gauges on the other boards (ring on the board's alarm-LED pin)
const GAUGE_PORT = ['ldr', 'pot', 'soil', 'mq2', 'tmp36', 'ntc', 'dht22', 'hcsr04'];
for (const B of KIT_BOARDS) for (const sk of GAUGE_PORT) {
  const S = SENSOR_KITS.find(x => x.k === sk);
  proj(`gauge-${B.t}-${S.k}`, { title: `${B.n}: ${S.what} gauge on a NeoPixel ring`, cat: B.cat, board: B.t, topic: `${B.t.replace(/_/g, '-')}-${S.k}-neopixel`,
    desc: `The ${S.what} from a ${S.name} as a 12-pixel ring that fills from green to red. Wired for the ${B.n}: ring data on ${B.led[0]}.` }, () => {
    const b = PB(B.t);
    const ws0 = b.ws.bind(b);
    b.ws = str => ws0(portWires(str, B, !S.inc));
    S.wire(b);
    b.ws = ws0;
    b.add('px', 'neopixel_ring').ws(`mcu:${B.vin}>px:VCC px:GND>mcu:GND mcu:${B.led[0]}>px:DIN`);
    b.code(portCode(`${S.inc ? S.inc + '\n' : ''}#include <Adafruit_NeoPixel.h>
// ${B.n}: ${S.what} gauge on a 12-pixel ring.
${S.glob}
${gaugeCode(S, typeof B.led[1] === 'number' ? B.led[1] : B.led[1], 12)}

void setup() {
  Serial.begin(115200);
${S.setup || ''}
  ring.begin();
  ring.setBrightness(60);
}

void loop() {
${gaugeLoop(S)}
}
`, B));
    return b.done();
  });
}

/* ---------------------------------------------------------------------
 * Ring colour by remote: reuses the REMOTES table from batch 8. "level"
 * 0-100 becomes a hue (0 = off).
 * ------------------------------------------------------------------- */
const NEO_REMOTE = { k: 'neopixel', name: 'NeoPixel ring colour', noun: 'Ring', steps: 'to any colour',
  add: b => neoWire(b, NEO_SHAPES[0], 'D23'),
  inc: '#include <Adafruit_NeoPixel.h>',
  glob: 'Adafruit_NeoPixel ring(12, 23, NEO_GRB + NEO_KHZ800);\nint level = 0;                   // 0 = off, 1..100 = hue round the colour wheel',
  setup: '  ring.begin();\n  ring.setBrightness(70);',
  apply: '  ring.fill(level ? ring.ColorHSV((long)level * 65535 / 100) : 0);\n  ring.show();' };
for (const R of REMOTES) {
  const O = NEO_REMOTE;
  proj(`remote-neopixel-${R.k}`, { title: `NeoPixel colour by ${R.how}`, cat: R.cat, board: 'esp32_devkit', topic: `neopixel-${R.k}-control`, desc: R.desc(O).replace('the NeoPixel ring colour', 'the colour of a NeoPixel ring') }, () => {
    const b = PB('esp32_devkit');
    O.add(b);
    if (R.add) R.add(O)(b);
    const inc = [O.inc, R.inc].filter(Boolean).join('\n');
    b.code(`${inc}\n// NeoPixel colour by ${R.how}. apply() shows "level" as a colour.
${O.glob}
${R.glob || ''}

void apply() {
${O.apply}
}

${R.extra ? R.extra(O) : ''}
void setup() {
  Serial.begin(115200);
${O.setup}
  apply();
${R.setup(O)}
}

void loop() {
${typeof R.loop === 'function' ? R.loop(O) : R.loop}
}
`);
    return b.done();
  });
}

/* ---------------------------------------------------------------------
 * MicroPython neopixel effects (ESP32 GPIO23, Pico GP0)
 * ------------------------------------------------------------------- */
const PY_NEO = [
  { k: 'rainbow', name: 'rainbow', body: '    for i in range(N):\n        np[i] = wheel((i * 256 // N + t) & 255)\n    np.write()\n    t += 4\n    time.sleep_ms(20)' },
  { k: 'chase', name: 'chase', body: '    for i in range(N):\n        np[i] = (0, 60, 255) if (i + t) % 4 == 0 else (0, 0, 0)\n    np.write()\n    t += 1\n    time.sleep_ms(100)' },
  { k: 'breathe', name: 'breathing', body: '    v = int((math.sin(time.ticks_ms() / 1000 * math.pi) + 1) * 100)\n    np.fill((v, 0, v // 2))\n    np.write()\n    time.sleep_ms(20)' },
  { k: 'fire', name: 'fire flicker', body: '    for i in range(N):\n        h = random.randint(90, 255)\n        np[i] = (h, h * random.randint(20, 45) // 100, 0)\n    np.write()\n    time.sleep_ms(random.randint(40, 110))' },
  { k: 'twinkle', name: 'twinkle', body: '    for i in range(N):\n        r, g, b = np[i]\n        np[i] = (r * 9 // 10, g * 9 // 10, b * 9 // 10)   # fade every pixel a little\n    if random.randint(0, 2) == 0:\n        np[random.randint(0, N - 1)] = (255, 190, 90)\n    np.write()\n    time.sleep_ms(40)' },
  { k: 'scanner', name: 'scanner', body: '    np.fill((0, 0, 0))\n    p = t % (2 * N - 2)\n    p = p if p < N else 2 * N - 2 - p     # bounce back at the end\n    np[p] = (255, 0, 0)\n    np.write()\n    t += 1\n    time.sleep_ms(60)' },
  { k: 'progress', name: 'loading bar', body: '    np.fill((0, 0, 0))\n    for i in range(t % (N + 1)):\n        np[i] = (0, 160, 40)\n    np.write()\n    t += 1\n    time.sleep_ms(150)' },
  { k: 'police', name: 'police lights', body: '    for side in (0, 1):\n        for flash in (0, 1):\n            np.fill((0, 0, 0))\n            for i in range(side * N // 2, (side + 1) * N // 2):\n                np[i] = (0, 0, 255) if side else (255, 0, 0)\n            np.write()\n            time.sleep_ms(70)\n            np.fill((0, 0, 0))\n            np.write()\n            time.sleep_ms(70)' }
];
for (const [board, pin, label, vin, bn] of [['esp32_devkit', 23, 'D23', 'VIN', 'ESP32'], ['pico', 0, 'GP0', 'VBUS', 'Pico']]) for (const E of PY_NEO) {
  mpy(`mpy-neo-${board === 'pico' ? 'pico-' : ''}${E.k}`, { title: `${bn} MicroPython NeoPixel ${E.name}`, board, topic: `${board === 'pico' ? 'pico-' : ''}micropython-neopixel-${E.k}`,
    desc: `A NeoPixel ${E.name} on a 12-pixel ring with MicroPython's built-in neopixel module (data on ${label}).` }, () => {
    const b = PB(board);
    b.add('px', 'neopixel_ring').ws(`mcu:${vin}>px:VCC px:GND>mcu:GND mcu:${label}>px:DIN`);
    b.code(`
# ${bn} NeoPixel ${E.name} (MicroPython, save as main.py)
from machine import Pin
import neopixel, time, math, random

N = 12
np = neopixel.NeoPixel(Pin(${pin}), N)    # np[i] = (r, g, b), then np.write()

def wheel(p):
    # 0..255 round the colour wheel: red → green → blue → red
    if p < 85:
        return (255 - p * 3, p * 3, 0)
    if p < 170:
        p -= 85
        return (0, 255 - p * 3, p * 3)
    p -= 170
    return (p * 3, 0, 255 - p * 3)

t = 0
while True:
${E.body}
`);
    return b.done();
  });
}

/* ---------------------------------------------------------------------
 * TB6612FNG projects. Motors run from a 2-cell Li-ion pack (7.4 V) or a
 * 9 V battery on VM; the logic (VCC) comes from the board's 3.3 V.
 * Pins: PWMA D25, AIN1 D26, AIN2 D27, STBY D14, BIN1 D32, BIN2 D33, PWMB D13.
 * ------------------------------------------------------------------- */
const TB_WIRES = 'bat:P>drv:VM bat:N>drv:GND drv:GND>mcu:GND mcu:3V3>drv:VCC mcu:D25>drv:PWMA mcu:D26>drv:AIN1 mcu:D27>drv:AIN2 mcu:D14>drv:STBY drv:AO1>ma:A drv:AO2>ma:B';
const TB_B = ' mcu:D13>drv:PWMB mcu:D32>drv:BIN1 mcu:D33>drv:BIN2 drv:BO1>mb:A drv:BO2>mb:B';
const TB_HEAD = `// TB6612FNG pins. IN1/IN2 choose the direction, PWM the speed, STBY must be HIGH.
const int PWMA = 25, AIN1 = 26, AIN2 = 27, STBY = 14;
const int PWMB = 13, BIN1 = 32, BIN2 = 33;

// speed -255..255: the sign is the direction, 0 brakes
void motor(int pwm, int in1, int in2, int speed) {
  digitalWrite(in1, speed > 0);
  digitalWrite(in2, speed < 0);
  analogWrite(pwm, min(abs(speed), 255));
}

void driverSetup() {
  int pins[] = {AIN1, AIN2, BIN1, BIN2, STBY};
  for (int i = 0; i < 5; i++) pinMode(pins[i], OUTPUT);
  digitalWrite(STBY, HIGH);        // wake the driver
}`;
const TB_PROJECTS = [
  { k: 'knob', title: 'TB6612 motor speed knob', d: 'A potentiometer sets speed and direction: centre is stop, turn left to reverse, right to go forward.',
    wire: b => b.add('pot', 'pot', {}, { pos: 0.8 }).ws('mcu:GND>pot:L pot:W>mcu:D34 pot:R>mcu:3V3'),   // turning right raises the voltage
    loop: '  // 0..4095 → -255..255, with a small dead band round the middle so it can really stop\n  int s = map(analogRead(34), 0, 4095, -255, 255);\n  if (abs(s) < 20) s = 0;\n  motor(PWMA, AIN1, AIN2, s);\n  Serial.println(s);\n  delay(50);' },
  { k: 'ramp', title: 'TB6612 soft start and stop', d: 'The motor speeds up slowly, runs, slows down, then does the same in reverse. Ramping is easier on the gears and the battery than a sudden full start.',
    loop: '  for (int s = 0; s <= 255; s += 5) { motor(PWMA, AIN1, AIN2, s); delay(20); }\n  delay(1500);\n  for (int s = 255; s >= -255; s -= 5) { motor(PWMA, AIN1, AIN2, s); delay(20); }\n  delay(1500);\n  for (int s = -255; s <= 0; s += 5) { motor(PWMA, AIN1, AIN2, s); delay(20); }\n  delay(1000);' },
  { k: 'two-motors', two: true, title: 'TB6612 two motors', d: 'Both channels in a short routine: forward, spin left, spin right, back, stop. The same moves a two-wheel robot uses.',
    loop: '  int moves[5][2] = {{200, 200}, {-180, 180}, {180, -180}, {-200, -200}, {0, 0}};\n  const char* names[] = {"forward", "spin left", "spin right", "back", "stop"};\n  for (int i = 0; i < 5; i++) {\n    Serial.println(names[i]);\n    motor(PWMA, AIN1, AIN2, moves[i][0]);\n    motor(PWMB, BIN1, BIN2, moves[i][1]);\n    delay(1500);\n  }' },
  { k: 'joystick', two: true, title: 'TB6612 joystick drive', d: 'A joystick drives two motors like a tank: up and down for speed, left and right to turn.',
    wire: b => b.add('js', 'joystick').ws('mcu:3V3>js:VCC js:GND>mcu:GND js:VRX>mcu:D35 js:VRY>mcu:D34'),
    loop: '  int y = map(analogRead(34), 0, 4095, 255, -255);   // stick up = forward\n  int x = map(analogRead(35), 0, 4095, -255, 255);\n  if (abs(x) < 25) x = 0;\n  if (abs(y) < 25) y = 0;\n  // mix: turning slows one side and speeds the other\n  motor(PWMA, AIN1, AIN2, constrain(y + x, -255, 255));\n  motor(PWMB, BIN1, BIN2, constrain(y - x, -255, 255));\n  delay(30);' },
  { k: 'standby', title: 'TB6612 standby to save power', d: 'Runs the motor for a few seconds, then pulls STBY low. In standby the driver draws almost nothing, which matters on battery.',
    loop: '  digitalWrite(STBY, HIGH);\n  motor(PWMA, AIN1, AIN2, 180);\n  Serial.println("running");\n  delay(3000);\n  motor(PWMA, AIN1, AIN2, 0);\n  digitalWrite(STBY, LOW);         // outputs off, driver asleep\n  Serial.println("standby");\n  delay(3000);' },
  { k: 'web', title: 'TB6612 motor from a web page', d: 'A web page with Reverse, Stop and Forward buttons and a speed slider drives the motor over Wi-Fi.',
    inc: '#include <WiFi.h>\n#include <WebServer.h>', glob: 'WebServer server(80);\nint speed = 0;',
    setup: '  WiFi.begin("ESPSIM-Network", "password");\n  while (WiFi.status() != WL_CONNECTED) delay(250);\n  Serial.println(WiFi.localIP());\n  server.on("/", []() {\n    if (server.hasArg("s")) { speed = constrain(server.arg("s").toInt(), -255, 255); }   // loop() applies it\n    String h = "<!DOCTYPE html><html><head><meta name=\'viewport\' content=\'width=device-width\'><style>body{font-family:sans-serif;background:#000;color:#eee;padding:20px}a{color:#9cf;margin-right:14px}</style></head><body>";\n    h += "<h2>Speed " + String(speed) + "</h2><p><a href=\'/?s=-200\'>Reverse</a><a href=\'/?s=0\'>Stop</a><a href=\'/?s=200\'>Forward</a></p>";\n    h += "<form><input type=\'range\' name=\'s\' min=\'-255\' max=\'255\' value=\'" + String(speed) + "\' onchange=\'this.form.submit()\'></form></body></html>";\n    server.send(200, "text/html", h);\n  });\n  server.begin();',
    loop: '  server.handleClient();\n  motor(PWMA, AIN1, AIN2, speed);\n  delay(2);' }
];
for (const X of TB_PROJECTS) {
  proj(`tb6612-${X.k}`, { title: X.title, cat: 'Robots and motion', board: 'esp32_devkit', topic: `tb6612-${X.k}`, desc: X.d }, () => {
    const b = PB('esp32_devkit');
    b.add('drv', 'tb6612').add('bat', 'battery_9v').add('ma', 'dc_motor');
    if (X.two) b.add('mb', 'dc_motor');
    b.ws(TB_WIRES + (X.two ? TB_B : ''));
    if (X.wire) X.wire(b);
    b.code(`${X.inc ? X.inc + '\n' : ''}// ${X.title}
${TB_HEAD}
${X.glob || ''}

void setup() {
  Serial.begin(115200);
  driverSetup();
${X.setup || ''}
}

void loop() {
${X.loop}
}
`);
    return b.done();
  });
}
