/* =====================================================================
 * ESPSIM — difficulty levels, board families and courses (2.11)
 * ---------------------------------------------------------------------
 * 1. difficultyOf(T): every project gets Easy, Medium or Hard, worked out
 *    from what the project actually contains (see the scoring below), so
 *    the 1,300+ generated projects are tagged the same way as hand-written
 *    ones. A project can still set meta.difficulty to override it.
 * 2. FAMILIES: boards grouped by microcontroller family, used to group the
 *    project library and to pick each course's projects.
 * 3. COURSES: one course per family. A course is
 *      Meet the board  → built from the board's own definition (pins, ADC,
 *                        I²C pins, voltage), so it can never disagree with
 *                        what the simulator does
 *      Chapters        → the protocols and techniques, each with a project
 *                        to open and try
 *      Project ladder  → the family's projects from Easy to Hard, each
 *                        with an explanation of its code (explainCode)
 * Written for ESPSIM. All text here is ESPSIM's own.
 * ===================================================================== */

/* ---------------------------------------------------------------------
 * 1. Difficulty
 * Score = code size + parts + wires + one weight per advanced technique.
 * The weights reflect what tends to trip learners up: networking and
 * interrupts are harder than another LED.
 * ------------------------------------------------------------------- */
const DIFF_FEATURES = [
  // [label, pattern in the code, weight]
  ['Wi-Fi', /WiFi\.|network\.WLAN|ESP8266WiFi/, 5],
  ['web server', /WebServer|server\.on\(|ESP8266WebServer/, 4],
  ['MQTT', /PubSubClient|umqtt|MQTTClient/, 5],
  ['Bluetooth', /BLEDevice|BluetoothSerial|bluetooth\.BLE/, 5],
  ['ESP-NOW', /esp_now|espnow/, 5],
  ['radio', /LoRa\.|RF24|RH_/, 4],
  ['HTTP and JSON', /HTTPClient|ArduinoJson|deserializeJson|urequests/, 4],
  ['interrupts', /attachInterrupt|IRAM_ATTR|irq\(/, 4],
  ['timers without delay', /millis\(\)\s*-|ticks_diff/, 2],
  ['state machine', /enum\s+\w+\s*\{|switch\s*\(\s*state/, 3],
  ['structs and classes', /\bstruct\s+\w+\s*\{|\bclass\s+\w+/, 3],
  ['arrays', /\w+\s*\[\s*\d*\s*\]\s*=\s*\{/, 1],
  ['I²C', /Wire\.|I2C\(|Adafruit_SSD1306|LiquidCrystal_I2C|Adafruit_BMP|MPU6050|RTC_DS3231/, 2],
  ['SPI', /SPI\.|Adafruit_ILI9341|TFT_eSPI|MFRC522|SD\.begin|GxEPD2/, 2],
  ['storage', /Preferences|EEPROM|SD\.open|LittleFS|SPIFFS/, 2],
  ['FreeRTOS tasks', /xTaskCreate/, 5],
  ['PID or filtering', /\bkp\b|\bKp\b|integral|alpha\s*\*/, 3]
];
const diffCache = new Map();
function difficultyOf(T) {
  if (diffCache.has(T.id)) return diffCache.get(T.id);
  let d; try { d = T.build(); } catch (e) { d = { parts: [], wires: [] }; }
  const board = d.parts.find(p => PARTS[p.type] && PARTS[p.type].board);
  const code = board ? String(board.code || '') : '';
  // count only lines that do something: no blanks, no comment-only lines
  const lines = code.split('\n').filter(l => { const t = l.trim(); return t && !t.startsWith('//') && !t.startsWith('#') && !t.startsWith('*') && !t.startsWith('/*'); }).length;
  const parts = d.parts.filter(p => PARTS[p.type] && !PARTS[p.type].breadboard && !PARTS[p.type].board).length;
  const feats = DIFF_FEATURES.filter(f => f[1].test(code));
  const score = lines / 6 + parts * 0.8 + d.wires.length * 0.12 + feats.reduce((a, f) => a + f[2], 0);
  // An explicit level set by hand wins over the computed one.
  const manual = T.difficulty || (T.level === 'Advanced' ? 'Hard' : null);
  const level = manual || (score < 7 ? 'Easy' : score < 11.5 ? 'Medium' : 'Hard');
  const r = { level, score, lines, parts, features: feats.map(f => f[0]), board: board ? board.type : (T.board || null) };
  diffCache.set(T.id, r);
  return r;
}
const LEVELS = ['Easy', 'Medium', 'Hard'];

/* ---------------------------------------------------------------------
 * 2. Board families
 * ------------------------------------------------------------------- */
const FAMILIES = [
  { id: 'esp32', name: 'ESP32', main: 'esp32_devkit', boards: ['esp32_devkit', 'esp32_c3', 'esp32_s2', 'esp32_s3', 'esp32_c6', 'esp32_h2'], wireless: true, python: true },
  { id: 'arduino', name: 'Arduino (AVR)', main: 'arduino_uno', boards: ['arduino_uno', 'arduino_nano', 'arduino_mega', 'arduino_leonardo', 'attiny85'] },
  { id: 'pico', name: 'Raspberry Pi Pico', main: 'pico', boards: ['pico', 'pico_w', 'pico2', 'pico2_w'], python: true, wirelessBoards: ['pico_w', 'pico2_w'] },
  { id: 'esp8266', name: 'ESP8266', main: 'esp8266_nodemcu', boards: ['esp8266_nodemcu', 'wemos_d1_mini'], wireless: true },
  { id: 'stm32', name: 'STM32', main: 'bluepill', boards: ['bluepill', 'nucleo_c031c6', 'nucleo_l031k6'] },
  { id: 'none', name: 'Circuits (no microcontroller)', main: null, boards: [null] }
];
function familyOf(boardType) {
  return FAMILIES.find(f => f.boards.includes(boardType || null)) || FAMILIES[FAMILIES.length - 1];
}

/* ---------------------------------------------------------------------
 * 3a. Meet the board: facts read from the board definition
 * ------------------------------------------------------------------- */
function boardFacts(type) {
  const D = PARTS[type], m = D.mcu, pins = D.pins({ type, props: {} });
  const fam = { esp32: 'Espressif ESP32 (Xtensa or RISC-V, 160–240 MHz)', avr: 'Microchip AVR (8-bit, 16 MHz)', rp2040: 'Raspberry Pi RP2040 (dual Cortex-M0+, 133 MHz)', rp2350: 'Raspberry Pi RP2350 (dual Cortex-M33, 150 MHz)', esp8266: 'Espressif ESP8266 (Xtensa, 80 MHz)', stm32: 'STMicroelectronics STM32 (ARM Cortex-M)' }[m.family] || m.family;
  const roleOf = g => {
    const r = [];
    if (g == null) return r;
    if ((m.adc || []).includes(g)) r.push('analog in');
    if ((m.dac || []).includes(g)) r.push('DAC');
    if (m.i2c && m.i2c.sda === g) r.push('I²C SDA');
    if (m.i2c && m.i2c.scl === g) r.push('I²C SCL');
    if ((m.inputOnly || []).includes(g)) r.push('input only');
    if (m.led && m.led.gpio === g) r.push('on-board LED');
    return r;
  };
  const rows = pins.map(p => {
    const g = p.gpio;
    const power = /^(GND|3V3|3\.3V|5V|VIN|VCC|VBUS|VSYS|IOREF|AVDD|AREF|RST|RESET|EN|3V3_EN|ADC_VREF|RUN)/i.test(p.n);
    return { pin: p.label || p.n, gpio: g, roles: power ? ['power or control'] : roleOf(g) };
  });
  return { name: D.name, desc: D.desc, chip: fam, vcc: m.vcc, adcBits: m.adcBits, pwmBits: m.pwmBits, i2c: m.i2c, led: m.led, maxI: m.maxI, five: m.fiveTolerant, rows };
}

/* ---------------------------------------------------------------------
 * 3b. Chapters. Each has text, a board-specific note (optional), and a
 * project finder: the first project of the family matching `try`.
 * ------------------------------------------------------------------- */
const CHAPTERS = [
  { id: 'digital', title: 'Digital pins: outputs and inputs', try: /blink|button|traffic/i,
    text: `A digital pin is either HIGH (close to the supply voltage) or LOW (close to 0 V).
As an <b>output</b>, pinMode(pin, OUTPUT) then digitalWrite(pin, HIGH) connects the pin to the supply through the chip's output transistor. That is enough to light an LED, as long as a resistor limits the current: a pin can only supply a few milliamps safely.
As an <b>input</b>, digitalRead(pin) reports whether the voltage on the pin is above or below the chip's threshold (roughly half the supply). An input that is connected to nothing "floats" and reads random values, so a button always needs a pull-up or pull-down resistor. INPUT_PULLUP switches on a resistor inside the chip that pulls the pin HIGH; the button then connects it to GND, so pressed reads LOW.
Mechanical buttons "bounce": one press makes several quick on/off edges. Waiting 20–50 ms after a change, or only acting when the reading has been stable, removes the bounce.` },
  { id: 'pwm', title: 'PWM: dimming and speed control', try: /fade|pwm|dimmer|servo/i,
    text: `A digital pin cannot output 1.5 V, but it can switch on and off very fast. Pulse-width modulation (PWM) keeps the frequency fixed and changes the <b>duty cycle</b>, the fraction of each period the pin is HIGH. An LED switched at 50 % duty looks half as bright because the eye averages it; a motor sees half the average voltage.
analogWrite(pin, value) sets the duty cycle (0 = always off, 255 = always on with 8-bit resolution). Hobby servos use PWM differently: the pulse width (1–2 ms, repeated every 20 ms) sets the angle, which the Servo library handles for you.` },
  { id: 'adc', title: 'Analog input: reading voltages', try: /pot|knob|ldr|light/i,
    text: `An analog-to-digital converter (ADC) measures a voltage and returns a number. With an N-bit ADC the reading runs from 0 to 2^N − 1, so reading = voltage ÷ reference × (2^N − 1).
A potentiometer used as a voltage divider is the simplest analog sensor: its middle pin gives any voltage between GND and the supply. Light-dependent resistors and thermistors become sensors the same way, by putting them in a divider with a fixed resistor.
map(value, inLow, inHigh, outLow, outHigh) rescales a reading, for example from 0–4095 to 0–100 %.` },
  { id: 'uart', title: 'Serial (UART): talking to the computer', try: /serial|gps|hc05|bluetooth/i,
    text: `A UART sends bytes one bit at a time over a TX wire and receives on an RX wire, at an agreed speed called the baud rate (9600 and 115200 are common). There is no clock wire, so both sides must use the same baud rate. TX of one device always goes to RX of the other.
Serial.begin(baud) starts the port that goes to the computer over USB; Serial.print and Serial.println send text you can read in ESPSIM's serial monitor, which is the first tool for finding out what a sketch is doing. Serial.available() and Serial.read() receive what you type. Modules such as GPS receivers, Bluetooth serial modules and MP3 players use a second UART.` },
  { id: 'i2c', title: 'I²C: many devices on two wires', try: /oled|lcd|bmp|mpu|ds3231|i2c/i,
    text: `I²C uses two wires shared by every device: SDA (data) and SCL (clock). Each device has a 7-bit address (an SSD1306 OLED is usually 0x3C, a BMP280 0x76 or 0x77), and the microcontroller starts every conversation by sending the address of the device it wants. Both lines need pull-up resistors; most modules have them on board.
Wire.begin() starts the bus. Libraries such as Adafruit_SSD1306 or LiquidCrystal_I2C do the reading and writing for you, but an "I²C scanner" sketch that tries every address is the quickest way to check the wiring.` },
  { id: 'spi', title: 'SPI: fast displays, SD cards and radios', try: /tft|sd-|spi|rfid|rc522|nrf24|lora/i,
    text: `SPI is faster than I²C and uses four signals: SCK (clock), MOSI (data from the microcontroller), MISO (data back to it) and one CS (chip select) line per device. Devices share SCK, MOSI and MISO; the microcontroller pulls one CS line LOW to choose who it is talking to.
That is why every SPI device in a project has its own CS pin number in the code, and why a colour TFT plus an SD card plus a touch controller can share the same three data wires.` },
  { id: 'onewire', title: 'One-wire sensors: DS18B20 and DHT22', try: /ds18b20|dht/i,
    text: `Some sensors send their data over a single wire with carefully timed pulses. The DS18B20 temperature sensor uses the Dallas 1-Wire bus, where several sensors can share one pin, each with a unique 64-bit address. The DHT11 and DHT22 use their own one-wire protocol and give temperature and humidity.
Both need a pull-up resistor (about 4.7–10 kΩ) on the data line, and both are slow: a DHT22 should be read at most every two seconds.` },
  { id: 'timing', title: 'Timing without delay() and interrupts', try: /millis|interrupt|debounce|stopwatch|multitask/i,
    text: `delay(1000) stops the whole program for a second, so nothing else can happen. To do several things at once, record when something last happened and compare with millis(), the number of milliseconds since the board started: if (millis() - last >= 1000) { last = millis(); ... }. Each task checks its own clock and the loop keeps running.
An <b>interrupt</b> runs a short function the instant a pin changes, even in the middle of other code: attachInterrupt(digitalPinToInterrupt(pin), handler, FALLING). Keep handlers tiny, and mark variables they change as volatile.` },
  { id: 'wifi', title: 'Wi-Fi and web servers', try: /web|wifi|http/i, only: f => f.wireless || f.wirelessBoards,
    text: `WiFi.begin(ssid, password) joins a network; once WiFi.status() is WL_CONNECTED the board has an IP address. A WebServer object then answers browsers: server.on("/", handler) says which function serves which page, and server.handleClient() must be called in loop() to deal with requests.
In ESPSIM the network is simulated: the board joins a pretend access point and the Browser tab talks to its web server, so nothing leaves your computer.` },
  { id: 'iot', title: 'MQTT, Bluetooth and talking between boards', try: /mqtt|ble|esp-now|espnow/i, only: f => f.wireless || f.wirelessBoards,
    text: `MQTT is a messaging system for small devices: each device connects to a broker, publishes messages to named topics (like home/kitchen/temp) and subscribes to the topics it cares about. Bluetooth Low Energy (BLE) offers "characteristics" that a phone can read, write or be notified about. ESP-NOW lets ESP32 and ESP8266 boards send short messages straight to each other without a router.
ESPSIM includes a broker, a phone and a dashboard so you can try all three without any hardware.` },
  { id: 'python', title: 'MicroPython', try: /mpy|micropython/i, only: f => f.python,
    text: `MicroPython runs Python directly on the microcontroller. Instead of setup() and loop(), the script runs from top to bottom and usually ends in a while True: loop. from machine import Pin gives you pins: Pin(2, Pin.OUT).value(1) lights an LED, and time.sleep(0.5) waits. Python is slower than compiled C++, but you can change and rerun code in seconds.
In ESPSIM, choose MicroPython in the code editor's language menu.` },
  { id: 'circuitpython', title: 'CircuitPython', try: /cpy|circuitpython/i, only: f => f.python,
    text: `CircuitPython is Adafruit's version of Python for microcontrollers. The language is the same as MicroPython, but the hardware has friendlier names: import board gives every pin by its printed name (board.GP15, board.LED, board.A0), digitalio.DigitalInOut(pin) is a digital pin whose .direction and .value you set like variables, analogio.AnalogIn(pin).value reads 0–65535 on every board, and pwmio.PWMOut(pin).duty_cycle sets brightness on the same 0–65535 scale.
time.monotonic() returns the seconds since start as a decimal, which is CircuitPython's way of timing without sleeping. On a real board the program is saved as code.py on the CIRCUITPY drive.` }
];

/* ---------------------------------------------------------------------
 * 3c. Explaining a sketch: every recognised call gets one plain sentence,
 * in the order it first appears. Unknown calls are left out rather than
 * guessed at.
 * ------------------------------------------------------------------- */
const CODE_GLOSSARY = [
  [/#include\s*<([^>]+)>/, m => `Loads the ${m[1].replace(/\.h$/, '')} library, which provides ready-made code for a part or protocol.`],
  [/void setup\(\)/, () => 'setup() runs once when the board starts: it prepares pins and libraries.'],
  [/void loop\(\)/, () => 'loop() then runs over and over for as long as the board has power.'],
  [/pinMode\([^,]+,\s*INPUT_PULLUP/, () => 'pinMode(…, INPUT_PULLUP) makes a pin an input with the internal pull-up resistor on, so an open button reads HIGH and a pressed one LOW.'],
  [/pinMode\([^,]+,\s*OUTPUT/, () => 'pinMode(…, OUTPUT) lets a pin drive things such as LEDs or transistor bases.'],
  [/digitalWrite\(/, () => 'digitalWrite(pin, HIGH or LOW) switches an output pin on or off.'],
  [/digitalRead\(/, () => 'digitalRead(pin) reads an input pin: HIGH or LOW.'],
  [/analogRead\(/, () => 'analogRead(pin) measures the voltage on an analog pin and returns a number (0–1023 on AVR, 0–4095 on ESP32).'],
  [/analogWrite\(|ledcWrite\(/, () => 'analogWrite / ledcWrite sets a PWM duty cycle, which dims LEDs and sets motor speed.'],
  [/map\(/, () => 'map() rescales a number from one range to another, for example a reading to a percentage or an angle.'],
  [/constrain\(/, () => 'constrain() keeps a value inside limits so it cannot go out of range.'],
  [/millis\(\)/, () => 'millis() is the time since start-up in milliseconds; comparing it with a saved time lets the sketch do things on a schedule without stopping.'],
  [/delay\(/, () => 'delay(ms) pauses the program for that many milliseconds.'],
  [/Serial\.begin\(/, () => 'Serial.begin(baud) opens the serial port to the computer at that speed.'],
  [/Serial\.print/, () => 'Serial.print / println send text to the serial monitor, useful for checking values.'],
  [/Serial\.available\(\)/, () => 'Serial.available() says whether characters have arrived from the serial monitor.'],
  [/tone\(/, () => 'tone(pin, frequency) makes a square wave of that frequency for a buzzer; noTone stops it.'],
  [/\.attach\(/, () => 'servo.attach(pin) connects a Servo object to its signal pin; write(angle) then moves it.'],
  [/Wire\.begin/, () => 'Wire.begin() starts the I²C bus.'],
  [/\.begin\(\s*SSD1306_SWITCHCAPVCC|display\.begin/, () => 'display.begin(…) starts the OLED; nothing appears until display() copies the drawing to the screen.'],
  [/\.display\(\)/, () => 'display() sends everything drawn so far to the screen in one go.'],
  [/lcd\.(init|begin)\(/, () => 'lcd.init / begin starts the character LCD; setCursor(col, row) and print() write text.'],
  [/dht\.read(Temperature|Humidity)/, () => 'dht.readTemperature / readHumidity ask the DHT sensor for a measurement.'],
  [/pulseIn\(/, () => 'pulseIn(pin, HIGH) measures how long a pulse lasts in microseconds: for an HC-SR04 that is the echo time, and dividing by 58 gives centimetres.'],
  [/attachInterrupt\(/, () => 'attachInterrupt(…) runs a function the moment a pin changes, without waiting for loop().'],
  [/WiFi\.begin\(/, () => 'WiFi.begin(name, password) joins a Wi-Fi network.'],
  [/server\.on\(/, () => 'server.on("/path", handler) chooses which function answers each web address.'],
  [/server\.handleClient\(\)/, () => 'server.handleClient() lets the web server answer any browser request waiting.'],
  [/client\.publish\(|\.publish\(/, () => 'publish(topic, message) sends an MQTT message to everyone subscribed to that topic.'],
  [/\.subscribe\(/, () => 'subscribe(topic) asks the MQTT broker to forward messages on that topic.'],
  [/setPixelColor\(|leds\[/, () => 'setPixelColor / leds[i] set the colour of one NeoPixel; show() sends all colours down the data wire.'],
  [/Preferences|EEPROM/, () => 'Preferences / EEPROM keep values in memory that survives a reset or power cut.'],
  [/SD\.open\(/, () => 'SD.open(name) opens a file on the microSD card to read or write.'],
  [/esp_now_send\(/, () => 'esp_now_send(…) sends a short message straight to another ESP board.'],
  [/BLEDevice::init/, () => 'BLEDevice::init(name) starts Bluetooth Low Energy under that name.'],
  [/\bfor\s*\(/, () => 'A for loop repeats a block a set number of times, counting with a variable.'],
  [/\bif\s*\(/, () => 'if (…) runs code only when a condition is true; else covers the other case.'],
  [/\bswitch\s*\(/, () => 'switch picks one of several blocks depending on a value, often the current state of a state machine.'],
  [/from machine import/, () => 'from machine import … gives a MicroPython script access to the pins and buses.'],
  [/while True:/, () => 'while True: is MicroPython\'s equivalent of loop(): it repeats forever.'],
  [/time\.sleep/, () => 'time.sleep(seconds) pauses the MicroPython script.']
];
function explainCode(code) {
  const found = [];
  for (const [re, f] of CODE_GLOSSARY) {
    const m = re.exec(code);
    if (m) found.push({ at: m.index, text: f(m) });
  }
  return found.sort((a, b) => a.at - b.at).map(f => f.text);
}

/* ---------------------------------------------------------------------
 * 3d. A course for one family
 * ------------------------------------------------------------------- */
function familyProjects(f) {
  return TEMPLATES.filter(t => f.boards.includes(t.board || null)).map(t => ({ t, d: difficultyOf(t) })).sort((a, b) => a.d.score - b.d.score);
}
function courseFor(fid) {
  const f = FAMILIES.find(x => x.id === fid);
  const list = familyProjects(f);
  const chapters = CHAPTERS.filter(c => f.main && (!c.only || c.only(f))).map(c => {
    // the easiest project of this family that matches the chapter
    const hit = list.find(x => c.try.test(x.t.id + ' ' + x.t.title));
    return Object.assign({}, c, { project: hit ? hit.t : null });
  });
  // the ladder: up to 10 projects per level, easiest first, one per topic so
  // the course does not repeat the same idea on ten sensors
  const ladder = {};
  for (const L of LEVELS) {
    const seen = new Set(); ladder[L] = [];
    // hand-written projects first; the generated kit and port projects
    // (one recipe repeated over many sensors) fill in, at most 3 per level
    const gen = x => /^(kit|port|remote|gauge)-/.test(x.t.id);
    let nGen = 0;
    for (const x of [...list.filter(x => !gen(x)), ...list.filter(gen)]) {
      if (gen(x) && nGen >= 3) break;
      if (x.d.level !== L) continue;
      // the same idea on another board of the family counts as a repeat:
      // drop "Uno:" style prefixes and board names before comparing titles
      const key = x.t.title.replace(/^[^:]{1,20}:\s*/, '').replace(/\b(ESP32(-[A-Z0-9]+)?|Uno|Nano|Mega|Leonardo|ATtiny85|Pico( 2)?( W)?|NodeMCU|D1 mini|ESP8266|Blue Pill|Nucleo-\w+|STM32)\b/gi, '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key); ladder[L].push(x.t); if (gen(x)) nGen++;
      if (ladder[L].length >= 10) break;
    }
    ladder[L].sort((a, b) => difficultyOf(a).score - difficultyOf(b).score);
  }
  return { family: f, facts: f.main ? boardFacts(f.main) : null, chapters, ladder, total: list.length };
}
