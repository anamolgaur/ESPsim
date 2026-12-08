/* =====================================================================
 * ESPSIM — project library, batch 11 (2.9): the new parts and boards
 * ---------------------------------------------------------------------
 *   sd-*         microSD logging, reading settings, listing files, and
 *                every batch-8 sensor logged to a CSV file
 *   la-*         the logic analyzer watching PWM, servo pulses, tones,
 *                a shift register and Morse code
 *   mp3-*        the DFPlayer Mini MP3 module
 *   bar-*        the 10-segment LED bar graph
 *   bmp180-*     the BMP180 pressure sensor
 *   nokia-*      the Nokia 5110 screen
 *   port-<new board>-*   the first projects on the six new boards
 * Written for ESPSIM.
 * ===================================================================== */

/* SD module on the ESP32's VSPI pins, CS on GPIO5. */
const SD_WIRES = 'mcu:GND>sd:GND mcu:3V3>sd:VCC mcu:D19>sd:MISO mcu:D23>sd:MOSI mcu:D18>sd:SCK mcu:D5>sd:CS';
const sdAdd = (b, card = 'empty') => b.add('sd', 'sd_card', { card }).ws(SD_WIRES);

/* ---------------------------------------------------------------------
 * Every sensor from batch 8 logged to the card
 * ------------------------------------------------------------------- */
for (const S of SENSOR_KITS) {
  if (S.k === 'hcsr04') continue;            // its TRIG/ECHO pins are free, but D12 is a boot pin next to the card's SPI; skip
  proj(`sd-log-${S.k}`, { title: `${kitWhat(S)} logger on a microSD card`, cat: 'Storage', board: 'esp32_devkit', topic: `${S.k}-sd-card`,
    desc: `Writes the ${S.what} from a ${S.name} to /${S.k}.csv every five seconds, with the time since start. Open the file on a computer as a spreadsheet. The file list on the card module shows it grow.` }, () => {
    const b = PB('esp32_devkit');
    S.wire(b);
    sdAdd(b);
    b.code(`${S.inc ? S.inc + '\n' : ''}#include <SD.h>
// ${kitWhat(S)} logger: one line "seconds,value" every 5 s.
${S.glob}
const int SD_CS = 5;
const char* FILE_NAME = "/${S.k}.csv";

void setup() {
  Serial.begin(115200);
${S.setup || ''}
  if (!SD.begin(SD_CS)) {
    Serial.println("No SD card: check the wiring and that a card is in.");
    while (true) delay(1000);
  }
  // write the header line only when the file is new
  if (!SD.exists(FILE_NAME)) {
    File f = SD.open(FILE_NAME, FILE_APPEND);
    f.println("seconds,${S.what.replace(/ /g, '_')}_${S.unit === '%' ? 'percent' : S.unit}");
    f.close();
  }
}

void loop() {
${S.read}
  // open, add one line, close: a card pulled out between writes keeps everything up to here
  File f = SD.open(FILE_NAME, FILE_APPEND);
  if (f) {
    f.print(millis() / 1000);
    f.print(",");
    f.println(v, ${S.dec});
    f.close();
    Serial.printf("logged %.${S.dec}f\\n", v);
  } else {
    Serial.println("could not open the file");
  }
  delay(5000);
}
`);
    return b.done();
  });
}

const SD_PROJECTS = [
  { k: 'config', title: 'Read settings from a microSD card', card: 'examples', d: 'Reads /config.txt line by line, splits each "name=value" line and uses the values (here, how often to blink). Change a setting by editing a text file instead of the sketch.',
    add: b => b.led('d1', 'D26', 'green'),
    code: `#include <SD.h>
// Settings from /config.txt, one "name=value" per line.
int interval = 5;            // defaults if the file has no value
String unit = "C";

void setup() {
  Serial.begin(115200);
  pinMode(26, OUTPUT);
  if (!SD.begin(5)) { Serial.println("No SD card"); return; }
  File f = SD.open("/config.txt");
  if (!f) { Serial.println("no config.txt, using defaults"); return; }
  while (f.available()) {
    String line = f.readStringUntil('\\n');
    line.trim();
    int eq = line.indexOf('=');
    if (eq < 0) continue;                       // not a setting
    String name = line.substring(0, eq), value = line.substring(eq + 1);
    Serial.println(name + " -> " + value);
    if (name == "interval") interval = value.toInt();
    if (name == "unit") unit = value;
  }
  f.close();
}

void loop() {
  // blink once per "interval" tenths of a second
  digitalWrite(26, HIGH); delay(interval * 50);
  digitalWrite(26, LOW); delay(interval * 50);
}
` },
  { k: 'list', title: 'List the files on a microSD card', card: 'examples', d: 'Walks through every folder on the card and prints each file with its size, the way a file manager would.',
    code: `#include <SD.h>
// Prints every file on the card, folders indented.
void listDir(File dir, int depth) {
  while (true) {
    File entry = dir.openNextFile();
    if (!entry) break;                         // no more files here
    for (int i = 0; i < depth; i++) Serial.print("  ");
    Serial.print(entry.name());
    if (entry.isDirectory()) {
      Serial.println("/");
      listDir(entry, depth + 1);
    } else {
      Serial.print("  ");
      Serial.print(entry.size());
      Serial.println(" bytes");
    }
    entry.close();
  }
}

void setup() {
  Serial.begin(115200);
  if (!SD.begin(5)) { Serial.println("No SD card"); return; }
  Serial.printf("Card: %llu MB, %llu bytes used\\n", SD.cardSize() / (1024 * 1024), SD.usedBytes());
  listDir(SD.open("/"), 0);
}

void loop() {}
` },
  { k: 'notes', title: 'Read a text file from microSD', card: 'examples', d: 'Prints /notes.txt one line at a time with line numbers, then shows the file size and line count.',
    code: `#include <SD.h>
void setup() {
  Serial.begin(115200);
  if (!SD.begin(5)) { Serial.println("No SD card"); return; }
  File f = SD.open("/notes.txt");
  if (!f) { Serial.println("notes.txt not found"); return; }
  int n = 0;
  while (f.available()) {
    String line = f.readStringUntil('\\n');
    n++;
    Serial.printf("%2d: %s\\n", n, line.c_str());
  }
  Serial.printf("%d lines, %d bytes\\n", n, (int)f.size());
  f.close();
}
void loop() {}
` },
  { k: 'button-log', title: 'Log button presses to microSD', d: 'Each press of the button adds a line with the time to /presses.txt; the second button prints the whole file back.',
    add: b => { b.btn('b1', 'D26'); b.btn('b2', 'D27'); },
    code: `#include <SD.h>
const int LOG_BTN = 26, SHOW_BTN = 27;
int lastLog = HIGH, lastShow = HIGH, count = 0;

void setup() {
  Serial.begin(115200);
  pinMode(LOG_BTN, INPUT_PULLUP);
  pinMode(SHOW_BTN, INPUT_PULLUP);
  if (!SD.begin(5)) Serial.println("No SD card");
}

void loop() {
  int l = digitalRead(LOG_BTN), s = digitalRead(SHOW_BTN);
  if (l == LOW && lastLog == HIGH) {
    File f = SD.open("/presses.txt", FILE_APPEND);
    f.printf("press %d at %lu ms\\n", ++count, millis());
    f.close();
    Serial.println("logged");
  }
  if (s == LOW && lastShow == HIGH) {
    File f = SD.open("/presses.txt");
    if (f) { while (f.available()) Serial.write(f.read()); f.close(); }
    else Serial.println("(nothing logged yet)");
  }
  lastLog = l; lastShow = s;
  delay(20);
}
` }
];
for (const X of SD_PROJECTS) {
  proj(`sd-${X.k}`, { title: X.title, cat: 'Storage', board: 'esp32_devkit', topic: `sd-card-${X.k}`, desc: X.d }, () => {
    const b = PB('esp32_devkit');
    sdAdd(b, X.card);
    if (X.add) X.add(b);
    b.code(X.code);
    return b.done();
  });
}

/* ---------------------------------------------------------------------
 * Logic analyzer
 * ------------------------------------------------------------------- */
const LA_PROJECTS = [
  { k: 'pwm', title: 'See PWM on a logic analyzer', span: '10 ms', d: 'Three LEDs at 10 %, 50 % and 90 % brightness. The analyzer shows why: the same 1 kHz square wave, with the HIGH part a different share of each period.',
    add: b => { b.led('l1', 'D25', 'red'); b.led('l2', 'D26', 'red'); b.led('l3', 'D27', 'red'); b.ws('mcu:D25>la:D0 mcu:D26>la:D1 mcu:D27>la:D2'); },
    code: `// Same frequency, different duty cycle. Set the analyzer to 10 ms.
void setup() {
  ledcAttach(25, 1000, 8);   // 1 kHz, 8-bit (0-255)
  ledcAttach(26, 1000, 8);
  ledcAttach(27, 1000, 8);
  ledcWrite(25, 26);         // 10 %
  ledcWrite(26, 128);        // 50 %
  ledcWrite(27, 230);        // 90 %
}
void loop() {}
` },
  { k: 'servo', title: 'Servo pulses on a logic analyzer', span: '100 ms', d: 'A servo sweeps while the analyzer shows its control signal: one pulse every 20 ms, 0.5 ms wide at 0° and 2.5 ms wide at 180°.',
    add: b => b.add('sv', 'servo').ws('mcu:VIN>sv:V+ sv:GND>mcu:GND mcu:D27>sv:SIG mcu:D27>la:D0'),
    code: `#include <ESP32Servo.h>
// Watch the pulse width change with the angle (analyzer span: 100 ms).
Servo arm;
void setup() { arm.attach(27); }
void loop() {
  for (int a = 0; a <= 180; a += 45) { arm.write(a); delay(800); }
}
` },
  { k: 'tones', title: 'Musical notes on a logic analyzer', span: '10 ms', d: 'A buzzer plays a scale. On the analyzer each note is a square wave, and higher notes have more waves in the same 10 ms.',
    add: b => b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D25>bz:P bz:N>mcu:GND mcu:D25>la:D0'),
    code: `// C major scale: each note is a square wave at its frequency.
const int NOTES[] = {262, 294, 330, 349, 392, 440, 494, 523};
void setup() {}
void loop() {
  for (int i = 0; i < 8; i++) { tone(25, NOTES[i]); delay(600); }
  noTone(25);
  delay(1000);
}
` },
  { k: 'shift', title: 'Watch shiftOut on a logic analyzer', span: '1 ms', d: 'A 74HC595 drives 8 LEDs as a binary counter. The analyzer shows the three signals that make it work: data, the clock that shifts each bit in, and the latch that shows the new byte.',
    add: b => {
      b.add('sr', 'ic_74hc595');
      b.ws('mcu:D23>sr:SER mcu:D18>sr:SRCLK mcu:D5>sr:RCLK mcu:3V3>sr:VCC sr:GND>mcu:GND sr:OE>mcu:GND mcu:3V3>sr:SRCLR mcu:D23>la:D0 mcu:D18>la:D1 mcu:D5>la:D2');
      ['QA', 'QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH'].forEach((q, i) => b.add('o' + i, 'led', { color: 'green' }).add('ro' + i, 'resistor', { r: '220' }).ws(`sr:${q}>ro${i}:A ro${i}:B>o${i}:A o${i}:K>mcu:GND`));
    },
    code: `// Binary counter on 8 LEDs through a 74HC595.
// D0 = data (SER), D1 = shift clock, D2 = latch on the analyzer.
const int DATA = 23, CLOCK = 18, LATCH = 5;
byte n = 0;
void setup() { pinMode(DATA, OUTPUT); pinMode(CLOCK, OUTPUT); pinMode(LATCH, OUTPUT); }
void loop() {
  digitalWrite(LATCH, LOW);
  shiftOut(DATA, CLOCK, MSBFIRST, n);   // 8 clock pulses, one bit each
  digitalWrite(LATCH, HIGH);            // the rising edge copies the byte to the outputs
  n++;
  delay(300);
}
` },
  { k: 'morse', title: 'Morse code on a logic analyzer', span: '1 s', d: 'An LED sends SOS in Morse code; with a 1 s span the analyzer shows the short and long marks and the gaps between letters.',
    add: b => { b.led('l1', 'D26', 'yellow'); b.ws('mcu:D26>la:D0'); },
    code: `// SOS: dot = 1 unit, dash = 3, gap inside a letter = 1, between letters = 3.
const int LED = 26, UNIT = 60;
void mark(int units) { digitalWrite(LED, HIGH); delay(units * UNIT); digitalWrite(LED, LOW); delay(UNIT); }
void setup() { pinMode(LED, OUTPUT); }
void loop() {
  for (int i = 0; i < 3; i++) mark(1);  delay(2 * UNIT);   // S
  for (int i = 0; i < 3; i++) mark(3);  delay(2 * UNIT);   // O
  for (int i = 0; i < 3; i++) mark(1);                     // S
  delay(7 * UNIT);                                         // gap between words
}
` }
];
for (const X of LA_PROJECTS) {
  proj(`la-${X.k}`, { title: X.title, cat: 'Instruments', board: 'esp32_devkit', topic: `logic-analyzer-${X.k}`, desc: X.d }, () => {
    const b = PB('esp32_devkit');
    b.add('la', 'logic_analyzer', { span: X.span }).ws('la:GND>mcu:GND');
    X.add(b);
    b.code(X.code);
    return b.done();
  });
}

/* ---------------------------------------------------------------------
 * DFPlayer Mini: module TX → GPIO16 (RX2), board TX2 (GPIO17) → module RX
 * ------------------------------------------------------------------- */
const MP3_WIRES = 'mcu:VIN>mp3:VCC mp3:GND>mcu:GND mp3:TX>mcu:RX2 mcu:TX2>mp3:RX';
const MP3_HEAD = `#include <DFRobotDFPlayerMini.h>
// DFPlayer Mini on Serial2: module TX → GPIO16, GPIO17 → module RX
// (on hardware put a 1k resistor in that line). Tracks are 0001.mp3, 0002.mp3 …
DFRobotDFPlayerMini player;

bool startPlayer() {
  Serial2.begin(9600, SERIAL_8N1, 16, 17);
  if (!player.begin(Serial2)) {
    Serial.println("DFPlayer not found: check TX/RX and that a card is in.");
    return false;
  }
  player.volume(20);          // 0-30
  return true;
}`;
const MP3_PROJECTS = [
  { k: 'buttons', title: 'MP3 player with play, next and previous buttons', d: 'Three buttons: play/pause, next track, previous track. The module shows the track number and BUSY lights while it plays.',
    add: b => { b.btn('play', 'D25'); b.btn('next', 'D26'); b.btn('prev', 'D27'); },
    glob: 'const int PLAY = 25, NEXT = 26, PREV = 27;\nbool playing = false;\nint last[3] = {HIGH, HIGH, HIGH};',
    setup: '  pinMode(PLAY, INPUT_PULLUP); pinMode(NEXT, INPUT_PULLUP); pinMode(PREV, INPUT_PULLUP);',
    loop: `  int pins[3] = {PLAY, NEXT, PREV};
  for (int i = 0; i < 3; i++) {
    int now = digitalRead(pins[i]);
    if (now == LOW && last[i] == HIGH) {
      if (i == 0) {
        if (!playing) { if (player.readCurrentFileNumber() == 0) player.play(1); else player.start(); }
        else player.pause();
        playing = !playing;
      }
      if (i == 1) { player.next(); playing = true; }
      if (i == 2) { player.previous(); playing = true; }
      Serial.printf("track %d %s\\n", player.readCurrentFileNumber(), playing ? "playing" : "paused");
    }
    last[i] = now;
  }
  delay(20);` },
  { k: 'volume', title: 'MP3 player volume knob', d: 'Plays every track in turn; a potentiometer sets the volume from 0 to 30, and it only sends a new value when the knob really moves.',
    add: b => b.add('pot', 'pot', {}, { pos: 0.6 }).ws('mcu:GND>pot:L pot:W>mcu:D34 pot:R>mcu:3V3'),
    glob: 'int lastVol = -1;', setup: '  player.enableLoopAll();',
    loop: `  int vol = map(analogRead(34), 0, 4095, 0, 30);
  if (abs(vol - lastVol) >= 1) { player.volume(vol); lastVol = vol; Serial.printf("volume %d\\n", vol); }
  delay(100);` },
  { k: 'doorbell', title: 'MP3 doorbell', d: 'A doorbell button plays track 1 (a chime on your card) and ignores further presses until it has finished, so nobody can make it play twenty times.',
    add: b => b.btn('bell', 'D25'),
    glob: 'const int BELL = 25;', setup: '  pinMode(BELL, INPUT_PULLUP);',
    loop: `  // readState(): 1 while playing. Only start the chime when it is idle.
  if (digitalRead(BELL) == LOW && player.readState() != 1) {
    player.play(1);
    Serial.println("ding dong");
  }
  delay(30);` },
  { k: 'motion', title: 'Motion-triggered MP3 greeting', d: 'A PIR sensor plays a random greeting when someone walks past, then waits 20 seconds before it can play again.',
    add: b => b.add('pir', 'pir').ws('mcu:VIN>pir:VCC pir:GND>mcu:GND pir:OUT>mcu:D27'),
    glob: 'unsigned long lastPlay = 0;\nconst unsigned long QUIET = 20000;', setup: '  pinMode(27, INPUT);',
    loop: `  if (digitalRead(27) == HIGH && (lastPlay == 0 || millis() - lastPlay > QUIET)) {
    int track = random(1, player.readFileCounts() + 1);
    player.play(track);
    lastPlay = millis();
    Serial.printf("hello! (track %d)\\n", track);
  }
  delay(100);` },
  { k: 'playlist', title: 'MP3 playlist that moves on by itself', d: 'Plays track 1, and each time a track finishes the module reports it (DFPlayerPlayFinished) and the sketch starts the next one, wrapping round at the end.',
    glob: 'int track = 1;', setup: '  player.play(track);',
    loop: `  if (player.available() && player.readType() == DFPlayerPlayFinished) {
    Serial.printf("track %d finished\\n", player.read());
    track = track % player.readFileCounts() + 1;
    player.play(track);
  }
  delay(50);` },
  { k: 'web', title: 'MP3 player web remote', d: 'A web page with Play, Pause, Next, Previous and volume links controls the player over Wi-Fi.',
    inc: '#include <WiFi.h>\n#include <WebServer.h>', glob: 'WebServer server(80);\nString cmd = "";',
    setup: `  WiFi.begin("ESPSIM-Network", "password");
  while (WiFi.status() != WL_CONNECTED) delay(250);
  Serial.println(WiFi.localIP());
  server.on("/", []() {
    if (server.hasArg("c")) { cmd = server.arg("c"); }
    String h = "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width'><style>body{font-family:sans-serif;background:#000;color:#eee;padding:20px}a{color:#9cf;margin-right:14px}</style></head><body>";
    h += "<h2>MP3 player</h2><p><a href='/?c=play'>Play</a><a href='/?c=pause'>Pause</a><a href='/?c=prev'>Previous</a><a href='/?c=next'>Next</a></p>";
    h += "<p><a href='/?c=down'>Volume -</a><a href='/?c=up'>Volume +</a></p></body></html>";
    server.send(200, "text/html", h);
  });
  server.begin();`,
    loop: `  server.handleClient();
  // the page only records the command; the player is driven here
  if (cmd.length()) {
    if (cmd == "play") { if (player.readCurrentFileNumber() == 0) player.play(1); else player.start(); }
    if (cmd == "pause") player.pause();
    if (cmd == "next") player.next();
    if (cmd == "prev") player.previous();
    if (cmd == "up") player.volumeUp();
    if (cmd == "down") player.volumeDown();
    Serial.println(cmd);
    cmd = "";
  }
  delay(2);` }
];
for (const X of MP3_PROJECTS) {
  proj(`mp3-${X.k}`, { title: X.title, cat: 'Sound', board: 'esp32_devkit', topic: `dfplayer-${X.k}`, desc: X.d + ' ESPSIM shows the playing track; it does not play the audio.' }, () => {
    const b = PB('esp32_devkit');
    b.add('mp3', 'dfplayer').ws(MP3_WIRES);
    if (X.add) X.add(b);
    b.code(`${X.inc ? X.inc + '\n' : ''}${MP3_HEAD}
${X.glob || ''}

void setup() {
  Serial.begin(115200);
  if (!startPlayer()) while (true) delay(1000);
${X.setup || ''}
}

void loop() {
${X.loop}
}
`);
    return b.done();
  });
}

/* ---------------------------------------------------------------------
 * LED bar graph: anodes on ten pins through 220 Ω resistors, cathodes to GND
 * ------------------------------------------------------------------- */
const BAR_BOARDS = [
  { t: 'esp32_devkit', n: 'ESP32', pins: ['D13', 'D12', 'D14', 'D27', 'D26', 'D25', 'D33', 'D32', 'D23', 'D22'], code: '13, 12, 14, 27, 26, 25, 33, 32, 23, 22', adc: ['D34', 34], rail: '3V3', max: 4095 },
  { t: 'arduino_uno', n: 'Uno', pins: ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11'], code: '2, 3, 4, 5, 6, 7, 8, 9, 10, 11', adc: ['A0', 'A0'], rail: '5V', max: 1023 }
];
const barWire = (b, B, color = 'mixed') => {
  b.add('bar', 'led_bar', { color });
  B.pins.forEach((p, i) => b.add('rb' + i, 'resistor', { r: '220' }).ws(`mcu:${p}>rb${i}:A rb${i}:B>bar:A${i + 1} bar:C${i + 1}>mcu:GND`));
};
const BAR_PROJECTS = [
  { k: 'knob', title: 'Bar graph level meter', d: 'A potentiometer fills the bar graph from green through yellow to red.',
    add: (b, B) => b.add('pot', 'pot', {}, { pos: 0.55 }).ws(`mcu:GND>pot:L pot:W>mcu:${B.adc[0]} pot:R>mcu:${B.rail}`),
    loop: B => `  int lit = map(analogRead(${B.adc[1]}), 0, ${B.max}, 0, 10);
  show(lit);
  delay(30);` },
  { k: 'scanner', title: 'Bar graph scanner', d: 'One lit segment runs back and forth, with a short delay at each step.',
    glob: 'int pos = 0, dir = 1;',
    loop: () => `  for (int i = 0; i < 10; i++) digitalWrite(SEG[i], i == pos);
  pos += dir;
  if (pos == 0 || pos == 9) dir = -dir;
  delay(70);` },
  { k: 'countdown', title: 'Bar graph 10-second countdown', d: 'All ten segments light, then one goes out each second; at zero the whole bar flashes. A visual kitchen timer.',
    loop: () => `  for (int left = 10; left >= 0; left--) { show(left); delay(1000); }
  for (int k = 0; k < 5; k++) { show(10); delay(150); show(0); delay(150); }` },
  { k: 'vu', title: 'Bar graph sound meter', d: 'A sound sensor drives the bar like the meter on a mixing desk: it jumps up with a loud sound and falls back slowly.',
    add: (b, B) => b.add('mic', 'sound_sensor', {}, { db: 60 }).ws(`mic:AO>mcu:${B.adc[0]} mic:GND>mcu:GND mcu:${B.rail}>mic:VCC`),
    glob: 'int level = 0;',
    loop: B => `  int peak = 0;
  for (int i = 0; i < 40; i++) peak = max(peak, analogRead(${B.adc[1]}));
  int target = map(peak, 0, ${B.max}, 0, 10);
  // up at once, down one step at a time: easier to read
  level = target > level ? target : max(0, level - 1);
  show(level);
  delay(40);` }
];
for (const B of BAR_BOARDS) for (const X of BAR_PROJECTS) {
  proj(`bar-${B.t}-${X.k}`, { title: `${B.n}: ${X.title.toLowerCase().replace(/^bar/, 'Bar')}`, cat: 'Displays', board: B.t, topic: `${B.t.replace(/_/g, '-')}-led-bar-${X.k}`, desc: X.d + ` Ten segments, each through its own 220 Ω resistor.` }, () => {
    const b = PB(B.t);
    barWire(b, B, X.k === 'scanner' ? 'red' : 'mixed');
    if (X.add) X.add(b, B);
    b.code(`// ${X.title} (${B.n}). Segment 1 is the bottom of the bar.
const int SEG[10] = {${B.code}};
${X.glob || ''}

// light the first n segments
void show(int n) {
  for (int i = 0; i < 10; i++) digitalWrite(SEG[i], i < n);
}

void setup() {
  for (int i = 0; i < 10; i++) pinMode(SEG[i], OUTPUT);
}

void loop() {
${X.loop(B)}
}
`);
    return b.done();
  });
}

/* ---------------------------------------------------------------------
 * BMP180
 * ------------------------------------------------------------------- */
const BMP180_WIRES = 'mcu:3V3>bmp:VIN bmp:GND>mcu:GND mcu:D22>bmp:SCL mcu:D21>bmp:SDA';
const BMP180_PROJECTS = [
  { k: 'serial', title: 'BMP180 pressure, temperature and altitude', d: 'Prints the three readings every two seconds. Altitude comes from the pressure, so it is only right if the sea-level pressure in the sketch matches today\'s weather.',
    loop: '  Serial.printf("%.1f C  %.1f hPa  %.0f m\\n", bmp.readTemperature(), bmp.readPressure() / 100.0, bmp.readAltitude(SEA_LEVEL_PA));\n  delay(2000);' },
  { k: 'oled', title: 'BMP180 altimeter on an OLED', d: 'A small altimeter: altitude in large digits with pressure and temperature underneath.',
    add: b => b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA'), inc: '#include <Adafruit_SSD1306.h>',
    glob: 'Adafruit_SSD1306 display(128, 64, &Wire, -1);', setup: '  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);\n  display.setTextColor(SSD1306_WHITE);',
    loop: '  display.clearDisplay();\n  display.setTextSize(1); display.setCursor(0, 0); display.print("Altitude");\n  display.setTextSize(3); display.setCursor(0, 14); display.print(bmp.readAltitude(SEA_LEVEL_PA), 0); display.setTextSize(1); display.print(" m");\n  display.setCursor(0, 50); display.printf("%.1f hPa  %.1f C", bmp.readPressure() / 100.0, bmp.readTemperature());\n  display.display();\n  delay(1000);' },
  { k: 'trend', title: 'BMP180 weather trend', d: 'Keeps the pressure from an hour ago (sped up here to one reading every 10 s) and says whether it is rising, steady or falling. Falling pressure often means worse weather is coming.',
    glob: 'float history[6];\nint count = 0;',
    loop: '  float p = bmp.readPressure() / 100.0;\n  // keep the last 6 readings; the oldest is history[0]\n  if (count < 6) history[count++] = p;\n  else { for (int i = 0; i < 5; i++) history[i] = history[i + 1]; history[5] = p; }\n  float change = p - history[0];\n  const char* trend = change > 1 ? "rising" : change < -1 ? "falling" : "steady";\n  Serial.printf("%.1f hPa, %s (%+.1f)\\n", p, trend, change);\n  delay(10000);' },
  { k: 'lcd', title: 'BMP180 on a 16×2 LCD', d: 'Pressure and temperature on an I²C LCD that shares the same two I²C wires as the sensor.',
    add: b => b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL'), inc: '#include <LiquidCrystal_I2C.h>',
    glob: 'LiquidCrystal_I2C lcd(0x27, 16, 2);', setup: '  lcd.init();\n  lcd.backlight();',
    loop: '  lcd.setCursor(0, 0); lcd.print("P "); lcd.print(bmp.readPressure() / 100.0, 1); lcd.print(" hPa  ");\n  lcd.setCursor(0, 1); lcd.print("T "); lcd.print(bmp.readTemperature(), 1); lcd.print(" C  ");\n  delay(1000);' }
];
for (const X of BMP180_PROJECTS) {
  proj(`bmp180-${X.k}`, { title: X.title, cat: 'Sensors', board: 'esp32_devkit', topic: `bmp180-${X.k}`, desc: X.d }, () => {
    const b = PB('esp32_devkit');
    b.add('bmp', 'bmp180').ws(BMP180_WIRES);
    if (X.add) X.add(b);
    b.code(`#include <Adafruit_BMP085.h>
${X.inc ? X.inc + '\n' : ''}// ${X.title}. The BMP180 uses the BMP085 library.
Adafruit_BMP085 bmp;
const float SEA_LEVEL_PA = 101325;    // today's sea-level pressure in Pa, from a weather report
${X.glob || ''}

void setup() {
  Serial.begin(115200);
  if (!bmp.begin()) Serial.println("BMP180 not found");
${X.setup || ''}
}

void loop() {
${X.loop}
}
`);
    return b.done();
  });
}

/* ---------------------------------------------------------------------
 * Nokia 5110 (software SPI: CLK 18, DIN 23, DC 2, CE 5, RST 4; BL on 15)
 * ------------------------------------------------------------------- */
const NOKIA_WIRES = 'mcu:D4>lcd:RST mcu:D5>lcd:CE mcu:D2>lcd:DC mcu:D23>lcd:DIN mcu:D18>lcd:CLK mcu:3V3>lcd:VCC mcu:D15>lcd:BL lcd:GND>mcu:GND';
const NOKIA_PROJECTS = [
  { k: 'hello', title: 'Nokia 5110 hello', d: 'Text in two sizes, a frame and a line on the 84×48 screen, with the backlight on.',
    setup: '  lcd.setTextSize(1);\n  lcd.setCursor(0, 0);\n  lcd.println("ESPSIM");\n  lcd.setTextSize(2);\n  lcd.println("Hello");\n  lcd.drawRect(0, 34, 84, 14, BLACK);\n  lcd.drawLine(4, 41, 79, 41, BLACK);\n  lcd.display();', loop: '  delay(1000);' },
  { k: 'dht', title: 'Nokia 5110 thermometer', d: 'Temperature and humidity from a DHT22 in large figures, updated every two seconds.',
    add: b => b.group(() => b.add('dht', 'dht22', {}, { t: 22.5, h: 50 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D27 mcu:3V3>rpu:A rpu:B>dht:DATA')),
    inc: '#include <DHT.h>', glob: 'DHT dht(27, DHT22);', setup: '  dht.begin();',
    loop: '  lcd.clearDisplay();\n  lcd.setTextSize(1); lcd.setCursor(0, 0); lcd.print("Temperature");\n  lcd.setTextSize(2); lcd.setCursor(0, 10); lcd.print(dht.readTemperature(), 1); lcd.print("C");\n  lcd.setTextSize(1); lcd.setCursor(0, 32); lcd.print("Humidity "); lcd.print(dht.readHumidity(), 0); lcd.print("%");\n  lcd.display();\n  delay(2000);' },
  { k: 'ball', title: 'Nokia 5110 bouncing ball', d: 'A ball bounces round the screen, the simplest animation: erase, move, draw, show.',
    glob: 'float x = 10, y = 10, dx = 1.7, dy = 1.1;',
    loop: '  lcd.clearDisplay();\n  lcd.drawRect(0, 0, 84, 48, BLACK);\n  lcd.fillCircle(x, y, 3, BLACK);\n  lcd.display();\n  x += dx; y += dy;\n  if (x < 4 || x > 79) dx = -dx;   // bounce off the frame\n  if (y < 4 || y > 43) dy = -dy;\n  delay(30);' },
  { k: 'graph', title: 'Nokia 5110 scrolling graph', d: 'A potentiometer reading drawn as a line graph that scrolls to the left, like a heart monitor.',
    add: b => b.add('pot', 'pot', {}, { pos: 0.5 }).ws('mcu:GND>pot:L pot:W>mcu:D34 pot:R>mcu:3V3'),
    glob: 'int ys[84];',
    loop: '  for (int i = 0; i < 83; i++) ys[i] = ys[i + 1];   // shift left\n  ys[83] = 47 - map(analogRead(34), 0, 4095, 0, 40);\n  lcd.clearDisplay();\n  lcd.setCursor(0, 0); lcd.print("knob");\n  for (int i = 1; i < 84; i++) lcd.drawLine(i - 1, ys[i - 1], i, ys[i], BLACK);\n  lcd.display();\n  delay(50);' },
  { k: 'clock', title: 'Nokia 5110 stopwatch', d: 'A stopwatch: one button starts and stops it, the other resets it to zero.',
    add: b => { b.btn('go', 'D26'); b.btn('rst', 'D27'); },
    glob: 'bool running = false;\nunsigned long start = 0, held = 0;\nint lastGo = HIGH;', setup: '  pinMode(26, INPUT_PULLUP);\n  pinMode(27, INPUT_PULLUP);',
    loop: '  int go = digitalRead(26);\n  if (go == LOW && lastGo == HIGH) {\n    if (running) held += millis() - start; else start = millis();\n    running = !running;\n  }\n  lastGo = go;\n  if (digitalRead(27) == LOW) { running = false; held = 0; }\n  unsigned long ms = held + (running ? millis() - start : 0);\n  lcd.clearDisplay();\n  lcd.setTextSize(2); lcd.setCursor(0, 12);\n  lcd.printf("%02lu:%02lu", ms / 60000, (ms / 1000) % 60);\n  lcd.setTextSize(1); lcd.setCursor(60, 18); lcd.printf(".%lu", (ms / 100) % 10);\n  lcd.setCursor(0, 40); lcd.print(running ? "running" : "stopped");\n  lcd.display();\n  delay(50);' }
];
for (const X of NOKIA_PROJECTS) {
  proj(`nokia-${X.k}`, { title: X.title, cat: 'Displays', board: 'esp32_devkit', topic: `nokia-5110-${X.k}`, desc: X.d }, () => {
    const b = PB('esp32_devkit');
    b.add('lcd', 'nokia5110').ws(NOKIA_WIRES);
    if (X.add) X.add(b);
    b.code(`#include <Adafruit_PCD8544.h>
${X.inc ? X.inc + '\n' : ''}// ${X.title}. Software SPI: CLK, DIN, DC, CE, RST.
Adafruit_PCD8544 lcd(18, 23, 2, 5, 4);
const int BACKLIGHT = 15;
${X.glob || ''}

void setup() {
  Serial.begin(115200);
  pinMode(BACKLIGHT, OUTPUT);
  digitalWrite(BACKLIGHT, HIGH);
  lcd.begin();
  lcd.setContrast(55);        // 40-60 suits most screens; too high turns it all grey
  lcd.clearDisplay();
  lcd.setTextColor(BLACK);
${X.setup || ''}
}

void loop() {
${X.loop}
}
`);
    return b.done();
  });
}

/* ---------------------------------------------------------------------
 * First projects on the new boards (the BASICS table from batch 8)
 * ------------------------------------------------------------------- */
const NEW_BOARDS = [
  { t: 'attiny85', n: 'ATtiny85', cat: 'Arduino', led: ['PB0', 0], led2: ['PB1', 1], led3: ['PB2', 2], btn: ['PB3', 3], adc: ['PB4', 'A2'], servo: ['PB1', 1], bz: ['PB1', 1], rail: 'VCC', servoV: 'VCC', adcMax: 1023, pwmMax: 255 },
  { t: 'pico2', n: 'Pico 2', cat: 'Raspberry Pi Pico', led: ['GP15', 15], led2: ['GP14', 14], led3: ['GP13', 13], btn: ['GP16', 16], adc: ['GP26', 26], servo: ['GP17', 17], bz: ['GP18', 18], rail: '3V3', adcMax: 1023, pwmMax: 255 },
  { t: 'pico2_w', n: 'Pico 2 W', cat: 'Raspberry Pi Pico', led: ['GP15', 15], led2: ['GP14', 14], led3: ['GP13', 13], btn: ['GP16', 16], adc: ['GP26', 26], servo: ['GP17', 17], bz: ['GP18', 18], rail: '3V3', adcMax: 1023, pwmMax: 255 },
  { t: 'esp32_s2', n: 'ESP32-S2', cat: 'ESP32', led: ['GPIO5', 5], led2: ['GPIO6', 6], led3: ['GPIO7', 7], btn: ['GPIO10', 10], adc: ['GPIO1', 1], servo: ['GPIO12', 12], bz: ['GPIO13', 13], rail: '3V3', adcMax: 8191, pwmMax: 255, servoLib: 'ESP32Servo' },
  { t: 'esp32_c6', n: 'ESP32-C6', cat: 'ESP32', led: ['GPIO4', 4], led2: ['GPIO5', 5], led3: ['GPIO6', 6], btn: ['GPIO9', 9], adc: ['GPIO2', 2], servo: ['GPIO10', 10], bz: ['GPIO11', 11], rail: '3V3', adcMax: 4095, pwmMax: 255, servoLib: 'ESP32Servo' },
  { t: 'esp32_h2', n: 'ESP32-H2', cat: 'ESP32', led: ['GPIO4', 4], led2: ['GPIO5', 5], led3: ['GPIO10', 10], btn: ['GPIO9', 9], adc: ['GPIO2', 2], servo: ['GPIO11', 11], bz: ['GPIO12', 12], rail: '3V3', adcMax: 4095, pwmMax: 255, servoLib: 'ESP32Servo' }
];
for (const B of NEW_BOARDS) for (const X of BASICS) {
  proj(`port-${B.t}-${X.k}`, { title: X.title(B), cat: B.cat, board: B.t, topic: `${B.t.replace(/_/g, '-')}-${X.k}`, desc: X.desc(B) }, () => {
    const b = PB(B.t);
    X.wire(b, B);
    b.code(X.code(B));
    return b.done();
  });
}

/* Radio projects that show what sets the new ESP32s apart */
proj('s2-web-led', { title: 'ESP32-S2 web switch', cat: 'Wi-Fi', board: 'esp32_s2', topic: 'esp32-s2-web-server',
  desc: 'The ESP32-S2 has Wi-Fi but no Bluetooth. This page switches an LED on GPIO5 on and off.' }, () => {
  const b = PB('esp32_s2');
  b.led('d1', 'GPIO5', 'green');
  b.code(`#include <WiFi.h>
#include <WebServer.h>
// ESP32-S2 web switch: open the Browser tab once Wi-Fi is up.
WebServer server(80);
bool on = false;

void page() {
  String h = "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width'><style>body{font-family:sans-serif;background:#000;color:#eee;padding:20px}a{color:#9cf;margin-right:14px}</style></head><body>";
  h += "<h2>LED is " + String(on ? "on" : "off") + "</h2><p><a href='/on'>On</a><a href='/off'>Off</a></p></body></html>";
  server.send(200, "text/html", h);
}

void setup() {
  Serial.begin(115200);
  pinMode(5, OUTPUT);
  WiFi.begin("ESPSIM-Network", "password");
  while (WiFi.status() != WL_CONNECTED) delay(250);
  Serial.println(WiFi.localIP());
  server.on("/", page);
  server.on("/on", []() { on = true; digitalWrite(5, HIGH); page(); });
  server.on("/off", []() { on = false; digitalWrite(5, LOW); page(); });
  server.begin();
}

void loop() {
  server.handleClient();
  delay(2);
}
`);
  return b.done();
});
for (const [type, n] of [['esp32_c6', 'ESP32-C6'], ['esp32_h2', 'ESP32-H2']]) {
  proj(`${type.replace('esp32_', '')}-ble-led`, { title: `${n} Bluetooth LED`, cat: 'Communication', board: type, topic: `${type.replace(/_/g, '-')}-ble`,
    desc: `A phone app writes 1 or 0 to a Bluetooth LE characteristic to switch the LED on GPIO4.${type === 'esp32_h2' ? ' The H2 has no Wi-Fi, so Bluetooth LE (and Zigbee/Thread, not simulated) is how it talks.' : ''}` }, () => {
    const b = PB(type);
    b.led('d1', 'GPIO4', 'blue');
    b.add('phone', 'ble_phone');
    b.code(`#include <BLEDevice.h>
#include <BLEServer.h>
// ${n} Bluetooth LED. Connect with the phone, then press 1 or 0.
const int LED = 4;

class Writes : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* c) {
    String v = c->getValue();
    digitalWrite(LED, v == "1");
    Serial.println(v == "1" ? "on" : "off");
  }
};
class Links : public BLEServerCallbacks {
  void onConnect(BLEServer* s) {}
  void onDisconnect(BLEServer* s) { s->startAdvertising(); }
};

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  BLEDevice::init("ESPSIM-${n}");
  BLEServer* server = BLEDevice::createServer();
  server->setCallbacks(new Links());
  BLEService* service = server->createService("4fafc201-1fb5-459e-8fcc-c5c9c331914b");
  BLECharacteristic* ch = service->createCharacteristic("beb5483e-36e1-4688-b7f5-ea07361b26a8", BLECharacteristic::PROPERTY_WRITE);
  ch->setCallbacks(new Writes());
  service->start();
  BLEDevice::startAdvertising();
}

void loop() {
  delay(100);
}
`);
    return b.done();
  });
}
for (const [board, n, ledPin] of [['pico2', 'Pico 2', 'GP15'], ['pico2_w', 'Pico 2 W', 'GP15']]) {
  mpy(`mpy-${board.replace('_', '-')}-blink`, { title: `${n} MicroPython blink`, board, topic: `${board.replace('_', '-')}-micropython-blink`,
    desc: `The first MicroPython program on the ${n}: an LED on ${ledPin} toggled every half second with a Timer, so the main loop stays free.` }, () => {
    const b = PB(board);
    b.led('d1', ledPin, 'red');
    b.code(`
# ${n} blink with a Timer (MicroPython, save as main.py)
from machine import Pin, Timer
led = Pin(15, Pin.OUT)
tim = Timer()
# the timer calls toggle() 2 times a second in the background
tim.init(freq=2, mode=Timer.PERIODIC, callback=lambda t: led.toggle())
`);
    return b.done();
  });
}
