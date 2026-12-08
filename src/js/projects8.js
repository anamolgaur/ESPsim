/* =====================================================================
 * ESPSIM — project library, batch 8: kits
 * ---------------------------------------------------------------------
 * About 300 projects built from three tables instead of written one by
 * one. Each table entry carries real wiring and real code, and every
 * generated project goes through the same automated run test as the
 * hand-written ones.
 *
 *   SENSOR_KITS × KIT_OUTPUTS   one sensor shown or sent somewhere
 *                               (LCD, OLED, 4-digit display, alarm, web
 *                               page, MQTT, BLE, e-paper, HTTP, min/max log,
 *                               serial plotter), ESP32 DevKit, C++
 *   PY_SENSORS × PY_OUTPUTS     the same sensors in MicroPython
 *   BASICS × PORT_BOARDS        the first projects (blink, button, fade,
 *                               knob dimmer, servo, tune, traffic light,
 *                               night light) on every board ESPSIM has
 *   REMOTE_OUTPUTS × REMOTES    a relay, servo, LED dimmer or buzzer
 *                               driven from a web page, MQTT, BLE, an IR
 *                               remote or a rotary knob
 * Written for ESPSIM.
 * ===================================================================== */

/* =====================================================================
 * Sensors (ESP32 DevKit pins chosen so no output below collides:
 * analog on GPIO34, one-wire/DHT on GPIO4, I2C on 21/22, ultrasound on
 * 13/12, load cell on 32/33)
 * ===================================================================== */
const ANALOG_IN = 'mcu:D34';
const SENSOR_KITS = [
  { k: 'dht22', name: 'DHT22', what: 'temperature', unit: 'C', dec: 1, cat: 'climate',
    wire: b => b.group(() => b.add('dht', 'dht22', {}, { t: 23.5, h: 48 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D4 mcu:3V3>rpu:A rpu:B>dht:DATA')),
    inc: '#include <DHT.h>', glob: 'DHT dht(4, DHT22);           // data on GPIO4, 10k pull-up to 3.3 V', setup: '  dht.begin();',
    read: '  float v = dht.readTemperature();   // °C; NaN if the sensor did not answer',
    alarm: { above: true, th: 28, hyst: 1, word: 'too warm' }, live: ['dht', 't', 31] },
  { k: 'ds18b20', name: 'DS18B20', what: 'temperature', unit: 'C', dec: 2, cat: 'climate',
    wire: b => b.group(() => b.add('ds', 'ds18b20', {}, { t: 19.5 }).add('rpu', 'resistor', { r: '4.7k' }).ws('mcu:3V3>ds:VDD ds:GND>mcu:GND ds:DQ>mcu:D4 mcu:3V3>rpu:A rpu:B>ds:DQ')),
    inc: '#include <OneWire.h>\n#include <DallasTemperature.h>', glob: 'OneWire wire(4);                 // 1-Wire bus on GPIO4, 4.7k pull-up\nDallasTemperature probe(&wire);', setup: '  probe.begin();',
    read: '  probe.requestTemperatures();       // conversion takes up to 750 ms\n  float v = probe.getTempCByIndex(0);',
    alarm: { above: true, th: 25, hyst: 0.5, word: 'too warm' }, live: ['ds', 't', 30] },
  { k: 'bmp280', name: 'BMP280', what: 'air pressure', unit: 'hPa', dec: 1, cat: 'climate',
    wire: b => b.add('bmp', 'bmp280').ws('mcu:3V3>bmp:VCC bmp:GND>mcu:GND mcu:D22>bmp:SCL mcu:D21>bmp:SDA'),
    inc: '#include <Adafruit_BMP280.h>', glob: 'Adafruit_BMP280 bmp;             // I2C, address 0x76', setup: '  if (!bmp.begin(0x76)) Serial.println("BMP280 not found");',
    read: '  float v = bmp.readPressure() / 100.0;   // Pa → hPa',
    alarm: { above: false, th: 1000, hyst: 1, word: 'low pressure, weather turning' }, live: ['bmp', 'p', 985] },
  { k: 'ldr', name: 'LDR', what: 'light level', unit: '%', dec: 0, cat: 'light',
    wire: b => { b.group(() => b.add('ldr', 'ldr', {}, { lux: 300 }).add('rfix', 'resistor', { r: '10k' })); b.ws(`mcu:3V3>ldr:A ldr:B>${ANALOG_IN} ${ANALOG_IN}>rfix:A rfix:B>mcu:GND`); },
    glob: 'const int LDR_PIN = 34;          // LDR from 3.3 V, 10k to GND: brighter = higher', read: '  float v = analogRead(LDR_PIN) * 100.0 / 4095;',
    alarm: { above: false, th: 20, hyst: 3, word: 'dark' }, live: ['ldr', 'lux', 2] },
  { k: 'pot', name: 'potentiometer', what: 'knob position', unit: '%', dec: 0, cat: 'input',
    wire: b => b.add('pot', 'pot', {}, { pos: 0.4 }).ws(`mcu:3V3>pot:L pot:W>${ANALOG_IN} pot:R>mcu:GND`),
    glob: 'const int KNOB = 34;', read: '  float v = analogRead(KNOB) * 100.0 / 4095;',
    alarm: { above: true, th: 80, hyst: 5, word: 'over the limit' }, live: ['pot', 'pos', 0.05] },
  { k: 'soil', name: 'soil moisture sensor', what: 'soil moisture', unit: '%', dec: 0, cat: 'garden',
    wire: b => b.add('soil', 'soil_moisture', {}, { m: 45 }).ws(`mcu:3V3>soil:VCC soil:GND>mcu:GND soil:AO>${ANALOG_IN}`),
    glob: 'const int SOIL = 34;             // AO falls as the soil gets wetter\nconst int DRY = 4095, WET = 1200;   // calibrate: reading in dry air, in a glass of water',
    read: '  float v = constrain(map(analogRead(SOIL), DRY, WET, 0, 100), 0, 100);',
    alarm: { above: false, th: 30, hyst: 5, word: 'dry, water the plant' }, live: ['soil', 'm', 10] },
  { k: 'mq2', name: 'MQ-2 gas sensor', what: 'gas level', unit: '%', dec: 0, cat: 'safety',
    wire: b => b.add('gas', 'gas_mq2', {}, { ppm: 300 }).ws(`mcu:VIN>gas:VCC gas:GND>mcu:GND gas:AO>${ANALOG_IN}`),
    glob: 'const int GAS = 34;              // AO rises with gas; the heater needs 5 V (VIN)', read: '  float v = analogRead(GAS) * 100.0 / 4095;',
    alarm: { above: true, th: 40, hyst: 5, word: 'gas detected' }, live: ['gas', 'ppm', 3000] },
  { k: 'hcsr04', name: 'HC-SR04', what: 'distance', unit: 'cm', dec: 1, cat: 'distance',
    wire: b => b.add('us', 'hcsr04', {}, { cm: 60 }).ws('mcu:VIN>us:VCC us:GND>mcu:GND mcu:D13>us:TRIG us:ECHO>mcu:D12'),
    glob: 'const int TRIG = 13, ECHO = 12;  // on hardware put a divider on ECHO: it is a 5 V signal',
    setup: '  pinMode(TRIG, OUTPUT);\n  pinMode(ECHO, INPUT);',
    read: '  digitalWrite(TRIG, LOW); delayMicroseconds(2);\n  digitalWrite(TRIG, HIGH); delayMicroseconds(10); digitalWrite(TRIG, LOW);\n  float v = pulseIn(ECHO, HIGH, 30000) / 58.0;   // echo time → cm (0 = no echo)',
    alarm: { above: false, th: 20, hyst: 3, word: 'something is close' }, live: ['us', 'cm', 12] },
  { k: 'tmp36', name: 'TMP36', what: 'temperature', unit: 'C', dec: 1, cat: 'climate',
    wire: b => b.add('tmp', 'tmp36', {}, { t: 22 }).ws(`mcu:3V3>tmp:VCC tmp:OUT>${ANALOG_IN} tmp:GND>mcu:GND`),
    glob: 'const int TMP = 34;              // 10 mV per °C, 500 mV at 0 °C', read: '  float v = (analogReadMilliVolts(TMP) - 500) / 10.0;',
    alarm: { above: true, th: 27, hyst: 1, word: 'too warm' }, live: ['tmp', 't', 33] },
  { k: 'ntc', name: 'NTC thermistor', what: 'temperature', unit: 'C', dec: 1, cat: 'climate',
    wire: b => { b.group(() => b.add('rfix', 'resistor', { r: '10k' }).add('ntc', 'ntc', {}, { t: 24 })); b.ws(`mcu:3V3>rfix:A rfix:B>${ANALOG_IN} ${ANALOG_IN}>ntc:A ntc:B>mcu:GND`); },
    glob: 'const int NTC_PIN = 34;          // 10k fixed resistor on top, NTC to GND\nconst float BETA = 3950, R0 = 10000, TREF = 298.15;',
    read: '  int raw = analogRead(NTC_PIN);\n  float r = R0 * raw / (4095.0 - raw);              // thermistor resistance\n  float v = 1.0 / (1.0 / TREF + log(r / R0) / BETA) - 273.15;   // β equation',
    alarm: { above: true, th: 30, hyst: 1, word: 'too warm' }, live: ['ntc', 't', 40] },
  { k: 'mpu6050', name: 'MPU6050', what: 'tilt', unit: 'deg', dec: 0, cat: 'motion',
    wire: b => b.add('imu', 'mpu6050').ws('mcu:3V3>imu:VCC imu:GND>mcu:GND mcu:D22>imu:SCL mcu:D21>imu:SDA'),
    inc: '#include <Adafruit_MPU6050.h>', glob: 'Adafruit_MPU6050 mpu;            // I2C, address 0x68', setup: '  if (!mpu.begin()) Serial.println("MPU6050 not found");',
    read: '  sensors_event_t a, g, t;\n  mpu.getEvent(&a, &g, &t);\n  // tilt from gravity: the angle of the board around its X axis\n  float v = atan2(a.acceleration.y, a.acceleration.z) * 180 / PI;',
    alarm: { above: true, th: 30, hyst: 3, word: 'tilted' }, live: ['imu', 'roll', 45] },
  { k: 'hx711', name: 'HX711 load cell', what: 'weight', unit: 'g', dec: 0, cat: 'weight',
    wire: b => b.add('lc', 'hx711_loadcell', {}, { g: 0 }).ws('lc:GND>mcu:GND mcu:D32>lc:DT mcu:D33>lc:SCK mcu:3V3>lc:VCC'),
    inc: '#include <HX711.h>', glob: 'HX711 scale;\nconst float CALIBRATION = 420.0;  // raw counts per gram: weigh something known to find yours',
    setup: '  scale.begin(32, 33);             // DT, SCK\n  scale.set_scale(CALIBRATION);\n  scale.tare();                    // start with the pan empty: this reads as 0 g',
    read: '  float v = scale.get_units(3);    // average of 3 readings',
    alarm: { above: true, th: 1000, hyst: 50, word: 'overloaded' }, live: ['lc', 'g', 1500] },
  { k: 'water', name: 'water level sensor', what: 'water level', unit: '%', dec: 0, cat: 'garden',
    wire: b => b.add('wl', 'water_level', {}, { mm: 20 }).ws(`wl:S>${ANALOG_IN} mcu:3V3>wl:VCC wl:GND>mcu:GND`),
    glob: 'const int LEVEL = 34;\nconst int FULL = 3500;           // reading with the strip fully under water',
    read: '  float v = constrain(analogRead(LEVEL) * 100.0 / FULL, 0, 100);',
    alarm: { above: true, th: 80, hyst: 5, word: 'nearly full' }, live: ['wl', 'mm', 38] },
  { k: 'sound', name: 'sound sensor', what: 'sound level', unit: '%', dec: 0, cat: 'sound',
    wire: b => b.add('mic', 'sound_sensor', {}, { db: 45 }).ws(`mic:AO>${ANALOG_IN} mic:GND>mcu:GND mcu:3V3>mic:VCC`),
    glob: 'const int MIC = 34;',
    read: '  // the peak of 50 quick samples, so a short sound is not missed\n  int peak = 0;\n  for (int i = 0; i < 50; i++) { peak = max(peak, analogRead(MIC)); delayMicroseconds(200); }\n  float v = peak * 100.0 / 4095;',
    alarm: { above: true, th: 60, hyst: 5, word: 'too loud' }, live: ['mic', 'db', 90] },
  { k: 'flame', name: 'flame sensor', what: 'flame strength', unit: '%', dec: 0, cat: 'safety',
    wire: b => b.add('fl', 'flame_sensor', {}, { f: 0 }).ws(`fl:AO>${ANALOG_IN} fl:GND>mcu:GND mcu:3V3>fl:VCC`),
    glob: 'const int FLAME = 34;            // AO drops as a flame gets closer', read: '  float v = 100 - analogRead(FLAME) * 100.0 / 4095;',
    alarm: { above: true, th: 50, hyst: 5, word: 'flame seen' }, live: ['fl', 'f', 1] },
  { k: 'rain', name: 'rain sensor', what: 'wetness', unit: '%', dec: 0, cat: 'garden',
    wire: b => b.add('rain', 'rain_sensor').ws(`mcu:3V3>rain:VCC rain:GND>mcu:GND rain:AO>${ANALOG_IN}`),
    glob: 'const int RAIN = 34;             // AO falls as more of the plate is wet', read: '  float v = 100 - analogRead(RAIN) * 100.0 / 4095;',
    alarm: { above: true, th: 30, hyst: 5, word: 'raining' }, live: ['rain', 'wet', 1] }
];
const kitWhat = S => S.what.charAt(0).toUpperCase() + S.what.slice(1);
const kitUnitTxt = S => (S.unit === '%' ? '%' : ' ' + S.unit);

/* =====================================================================
 * Outputs for the sensor kits. Each returns the parts it adds and the
 * pieces of the sketch: includes, globals, setup lines and the loop.
 * ===================================================================== */
const KIT_OUTPUTS = [
  { k: 'plot', title: S => `${S.name} on the serial plotter`, cat: 'Sensors',
    desc: S => `Reads the ${S.what} twice a second and prints it as name:value, so the Serial Plotter tab draws a live graph.`,
    glob: () => '', setup: () => '',
    loop: S => `${S.read}\n  // "label:value" lines are what the plotter understands\n  Serial.print("${S.k}:");\n  Serial.println(v, ${S.dec});\n  delay(500);` },
  { k: 'lcd', title: S => `${S.name} ${S.what} on an LCD`, cat: 'Displays',
    desc: S => `The ${S.what} from a ${S.name} on a 16×2 I2C LCD, updated every second, with the lowest and highest values since start on the second line.`,
    add: b => b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL'),
    inc: '#include <LiquidCrystal_I2C.h>', glob: () => 'LiquidCrystal_I2C lcd(0x27, 16, 2);\nfloat lo = 1e9, hi = -1e9;     // range since start',
    setup: () => '  lcd.init();\n  lcd.backlight();',
    loop: S => `${S.read}\n  lo = min(lo, v); hi = max(hi, v);\n  lcd.clear();\n  lcd.setCursor(0, 0);\n  lcd.print("${kitWhat(S).slice(0, 9)} ");\n  lcd.print(v, ${S.dec}); lcd.print("${kitUnitTxt(S)}");\n  lcd.setCursor(0, 1);\n  lcd.print("L "); lcd.print(lo, ${Math.min(S.dec, 1)}); lcd.print(" H "); lcd.print(hi, ${Math.min(S.dec, 1)});\n  delay(1000);` },
  { k: 'oled', title: S => `${S.name} ${S.what} on an OLED`, cat: 'Displays',
    desc: S => `A large readout of the ${S.what} on a 128×64 OLED, with a small bar that shows where the value sits in its usual range.`,
    add: b => b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA'),
    inc: '#include <Adafruit_SSD1306.h>', glob: S => `Adafruit_SSD1306 display(128, 64, &Wire, -1);\nconst float LOW_END = ${S.range ? S.range[0] : 0}, HIGH_END = ${S.range ? S.range[1] : 100};   // range of the bar`,
    setup: () => '  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) Serial.println("OLED not found");\n  display.setTextColor(SSD1306_WHITE);',
    loop: S => `${S.read}\n  display.clearDisplay();\n  display.setTextSize(1);\n  display.setCursor(0, 0);\n  display.print("${kitWhat(S)}");\n  display.setTextSize(3);\n  display.setCursor(0, 18);\n  display.print(v, ${S.dec});\n  display.setTextSize(1);\n  display.print("${kitUnitTxt(S)}");\n  // bar along the bottom: 0 at LOW_END, full at HIGH_END\n  int w = constrain((v - LOW_END) * 128 / (HIGH_END - LOW_END), 0, 128);\n  display.drawRect(0, 54, 128, 10, SSD1306_WHITE);\n  display.fillRect(0, 54, w, 10, SSD1306_WHITE);\n  display.display();\n  delay(500);` },
  { k: 'tm1637', title: S => `${S.name} on a 4-digit display`, cat: 'Displays',
    desc: S => `The ${S.what} as a whole number on a TM1637 four-digit display: bright, readable from across a room and only two wires.`,
    add: b => b.add('disp', 'tm1637').ws('mcu:D19>disp:CLK mcu:D18>disp:DIO mcu:3V3>disp:VCC disp:GND>mcu:GND'),
    inc: '#include <TM1637Display.h>', glob: () => 'TM1637Display digits(19, 18);    // CLK, DIO',
    setup: () => '  digits.setBrightness(5);',
    loop: S => `${S.read}\n  digits.showNumberDec((int)round(v));\n  Serial.println(v, ${S.dec});\n  delay(500);` },
  { k: 'alarm', title: S => `${kitWhat(S)} alarm with a ${S.name}`, cat: 'Home and safety',
    desc: S => `A red LED and a buzzer come on when the ${S.what} is ${S.alarm.above ? 'above' : 'below'} ${S.alarm.th}${kitUnitTxt(S)} (${S.alarm.word}). A small gap between the on and off points (hysteresis) stops it chattering at the edge.`,
    add: b => { b.led('dal', 'D26', 'red'); b.add('bz', 'buzzer', { kind: 'active' }).ws('mcu:D25>bz:P bz:N>mcu:GND'); },
    glob: S => `const int LED = 26, BUZZER = 25;\nconst float LIMIT = ${S.alarm.th}, GAP = ${S.alarm.hyst};   // on past LIMIT, off ${S.alarm.hyst}${kitUnitTxt(S)} back\nbool alarm = false;`,
    setup: () => '  pinMode(LED, OUTPUT);\n  pinMode(BUZZER, OUTPUT);',
    loop: S => `${S.read}\n  if (!alarm && v ${S.alarm.above ? '>' : '<'} LIMIT) { alarm = true; Serial.println("ALARM: ${S.alarm.word}"); }\n  if (alarm && v ${S.alarm.above ? '<' : '>'} LIMIT ${S.alarm.above ? '-' : '+'} GAP) { alarm = false; Serial.println("back to normal"); }\n  digitalWrite(LED, alarm);\n  // beep in 200 ms pulses while the alarm is on\n  digitalWrite(BUZZER, alarm && (millis() / 200) % 2);\n  Serial.print("${S.k}:"); Serial.println(v, ${S.dec});\n  delay(100);` },
  { k: 'web', title: S => `${kitWhat(S)} web page`, cat: 'Wi-Fi',
    desc: S => `The ESP32 serves a page with the ${S.what} from a ${S.name}, refreshed every five seconds, and the same reading as JSON on /json. Open the Browser tab once Wi-Fi is up.`,
    inc: '#include <WiFi.h>\n#include <WebServer.h>',
    glob: () => 'const char* WIFI_NAME = "ESPSIM-Network";\nconst char* WIFI_PASS = "password";\nWebServer server(80);\nfloat v = 0;                     // latest reading, shared with the page handlers\nunsigned long lastRead = 0;',
    setup: S => `  WiFi.begin(WIFI_NAME, WIFI_PASS);\n  while (WiFi.status() != WL_CONNECTED) delay(250);\n  Serial.println(WiFi.localIP());\n  server.on("/", []() {\n    String h = "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width'>";\n    h += "<meta http-equiv='refresh' content='5'><style>body{font-family:sans-serif;background:#000;color:#eee;padding:20px}b{font-size:48px}</style></head><body>";\n    h += "<p>${kitWhat(S)}</p><b>" + String(v, ${S.dec}) + "${kitUnitTxt(S)}</b></body></html>";\n    server.send(200, "text/html", h);\n  });\n  server.on("/json", []() {\n    server.send(200, "application/json", "{\\"${S.k}\\":" + String(v, ${S.dec}) + "}");\n  });\n  server.begin();`,
    loop: S => `  server.handleClient();\n  // read once a second without blocking the web server\n  if (millis() - lastRead >= 1000) {\n    lastRead = millis();\n${S.read.replace(/float v = /, 'v = ').replace(/^/gm, '  ')}\n  }\n  delay(2);` },
  { k: 'mqtt', title: S => `${kitWhat(S)} over MQTT`, cat: 'IoT',
    desc: S => `The ${S.what} is published every five seconds on espsim/${S.k} (retained). The dashboard tablet shows each message; on hardware point BROKER at your own MQTT server.`,
    add: (b, S) => b.add('dash', 'mqtt_dash', { sub: 'espsim/#' }),
    inc: '#include <WiFi.h>\n#include <PubSubClient.h>',
    glob: () => 'const char* WIFI_NAME = "ESPSIM-Network";\nconst char* WIFI_PASS = "password";\nconst char* BROKER = "broker.local";\nWiFiClient net;\nPubSubClient mqtt(net);\nunsigned long lastSend = 0;',
    setup: () => '  WiFi.begin(WIFI_NAME, WIFI_PASS);\n  while (WiFi.status() != WL_CONNECTED) delay(250);\n  mqtt.setServer(BROKER, 1883);',
    loop: S => `  while (!mqtt.connected()) {\n    if (!mqtt.connect("espsim-${S.k}")) delay(2000);\n  }\n  mqtt.loop();\n  if (millis() - lastSend >= 5000) {\n    lastSend = millis();\n${S.read.replace(/^/gm, '  ')}\n    char buf[16];\n    dtostrf(v, 1, ${S.dec}, buf);\n    mqtt.publish("espsim/${S.k}", buf, true);\n    Serial.println(buf);\n  }\n  delay(10);` },
  { k: 'ble', title: S => `${kitWhat(S)} over Bluetooth LE`, cat: 'Communication',
    desc: S => `A BLE characteristic that notifies the phone with the ${S.what} every two seconds while it is connected. When the phone disconnects, the board advertises again.`,
    add: b => b.add('phone', 'ble_phone'),
    inc: '#include <BLEDevice.h>\n#include <BLEServer.h>\n#include <BLE2902.h>',
    glob: () => '#define SERVICE_UUID "4fafc201-1fb5-459e-8fcc-c5c9c331914b"\n#define VALUE_UUID   "beb5483e-36e1-4688-b7f5-ea07361b26a8"\nBLEServer* server = NULL;\nBLECharacteristic* value = NULL;\nint lastCount = 0;',
    setup: S => `  BLEDevice::init("ESPSIM-${S.k}");\n  server = BLEDevice::createServer();\n  BLEService* service = server->createService(SERVICE_UUID);\n  value = service->createCharacteristic(VALUE_UUID, BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY);\n  value->addDescriptor(new BLE2902());\n  service->start();\n  BLEDevice::startAdvertising();`,
    loop: S => `${S.read}\n  value->setValue(String(v, ${S.dec}) + "${kitUnitTxt(S)}");\n  int n = server->getConnectedCount();\n  if (n) value->notify();\n  if (n == 0 && lastCount > 0) BLEDevice::startAdvertising();   // ready for the next phone\n  lastCount = n;\n  delay(2000);` },
  { k: 'epaper', title: S => `${kitWhat(S)} on e-paper`, cat: 'Displays',
    desc: S => `The ${S.what} on a 1.54" e-paper panel. The number changes with a quick partial refresh every 30 seconds; the picture stays even if the power is cut.`,
    add: b => b.add('epd', 'epaper_154').ws('mcu:3V3>epd:VCC epd:GND>mcu:GND mcu:D23>epd:DIN mcu:D18>epd:CLK mcu:D5>epd:CS mcu:TX2>epd:DC mcu:RX2>epd:RST mcu:D15>epd:BUSY'),
    inc: '#include <GxEPD2_BW.h>\n#include <Fonts/FreeSansBold24pt7b.h>\n#include <Fonts/FreeSans9pt7b.h>',
    glob: () => '// CS 5, DC 17, RST 16, BUSY 15\nGxEPD2_BW<GxEPD2_154_D67, GxEPD2_154_D67::HEIGHT> epd(GxEPD2_154_D67(5, 17, 16, 15));',
    setup: S => `  epd.init(115200);\n  epd.setTextColor(GxEPD_BLACK);\n  epd.setFullWindow();\n  epd.firstPage();\n  do {\n    epd.fillScreen(GxEPD_WHITE);\n    epd.setFont(&FreeSans9pt7b);\n    epd.setCursor(10, 30);\n    epd.print("${kitWhat(S)}");\n    epd.setCursor(10, 180);\n    epd.print("${S.unit}");\n  } while (epd.nextPage());`,
    loop: S => `${S.read}\n  epd.setPartialWindow(0, 60, 200, 90);\n  epd.firstPage();\n  do {\n    epd.fillRect(0, 60, 200, 90, GxEPD_WHITE);\n    epd.setFont(&FreeSansBold24pt7b);\n    epd.setCursor(10, 130);\n    epd.print(v, ${Math.min(S.dec, 1)});\n  } while (epd.nextPage());\n  Serial.println(v, ${S.dec});\n  delay(30000);` },
  { k: 'http', title: S => `Send ${S.what} to a web API`, cat: 'IoT',
    desc: S => `Every ten seconds the ${S.what} is posted as JSON to the test server (api.example.com/readings), which lists each request. Swap in your own server's address on hardware.`,
    add: b => b.add('web', 'web_api'),
    inc: '#include <WiFi.h>\n#include <HTTPClient.h>',
    glob: () => 'const char* WIFI_NAME = "ESPSIM-Network";\nconst char* WIFI_PASS = "password";',
    setup: () => '  WiFi.begin(WIFI_NAME, WIFI_PASS);\n  while (WiFi.status() != WL_CONNECTED) delay(250);',
    loop: S => `${S.read}\n  String body = "{\\"sensor\\":\\"${S.k}\\",\\"value\\":" + String(v, ${S.dec}) + "}";\n  HTTPClient http;\n  http.begin("http://api.example.com/readings");\n  http.addHeader("Content-Type", "application/json");\n  int code = http.POST(body);\n  Serial.printf("%s -> %d\\n", body.c_str(), code);\n  http.end();\n  delay(10000);` },
  { k: 'minmax', title: S => `${kitWhat(S)} min/max recorder`, cat: 'Sensors',
    desc: S => `Keeps the lowest and highest ${S.what} in flash with Preferences, so they survive a reset or power cut. Hold the button to clear them.`,
    add: b => b.btn('clr', 'D27'),
    inc: '#include <Preferences.h>', glob: () => 'Preferences store;\nconst int CLEAR_BTN = 27;\nfloat lo, hi;',
    setup: () => '  pinMode(CLEAR_BTN, INPUT_PULLUP);\n  store.begin("minmax");\n  lo = store.getFloat("lo", 1e9);    // defaults when nothing is stored yet\n  hi = store.getFloat("hi", -1e9);',
    loop: S => `${S.read}\n  if (digitalRead(CLEAR_BTN) == LOW) { lo = 1e9; hi = -1e9; Serial.println("cleared"); }\n  // write only when a record changes: flash wears out with constant writes\n  if (v < lo) { lo = v; store.putFloat("lo", lo); }\n  if (v > hi) { hi = v; store.putFloat("hi", hi); }\n  Serial.printf("now %.${S.dec}f  min %.${S.dec}f  max %.${S.dec}f\\n", v, lo, hi);\n  delay(1000);` }
];
// bar ranges for the OLED output, per sensor
Object.assign(SENSOR_KITS.find(s => s.k === 'dht22'), { range: [0, 40] });
Object.assign(SENSOR_KITS.find(s => s.k === 'ds18b20'), { range: [0, 40] });
Object.assign(SENSOR_KITS.find(s => s.k === 'bmp280'), { range: [950, 1050] });
Object.assign(SENSOR_KITS.find(s => s.k === 'hcsr04'), { range: [0, 200] });
Object.assign(SENSOR_KITS.find(s => s.k === 'tmp36'), { range: [0, 40] });
Object.assign(SENSOR_KITS.find(s => s.k === 'ntc'), { range: [0, 60] });
Object.assign(SENSOR_KITS.find(s => s.k === 'mpu6050'), { range: [-90, 90] });
Object.assign(SENSOR_KITS.find(s => s.k === 'hx711'), { range: [0, 2000] });

for (const S of SENSOR_KITS) for (const O of KIT_OUTPUTS) {
  proj(`kit-${S.k}-${O.k}`, { title: O.title(S), cat: O.cat, board: 'esp32_devkit', topic: `${S.k}-${O.k}`, desc: O.desc(S) }, () => {
    const b = PB('esp32_devkit');
    S.wire(b);
    if (O.add) O.add(b, S);
    const inc = [S.inc, O.inc].filter(Boolean).join('\n');
    const glob = [S.glob, O.glob(S)].filter(Boolean).join('\n');
    b.code(`${inc}${inc ? '\n' : ''}// ${O.title(S)}: ${S.name} → ${O.k === 'plot' ? 'serial plotter' : O.k}
${glob}

void setup() {
  Serial.begin(115200);
${[S.setup, O.setup(S)].filter(Boolean).join('\n')}
}

void loop() {
${O.loop(S)}
}
`);
    return b.done();
  });
}

/* =====================================================================
 * MicroPython sensor kits (ESP32)
 * ===================================================================== */
const PY_SENSORS = [
  { k: 'dht22', s: 'dht22', imp: 'import dht', init: 'sensor = dht.DHT22(Pin(4))', read: 'sensor.measure()\n    v = sensor.temperature()', unit: 'C' },
  { k: 'ds18b20', s: 'ds18b20', imp: 'import onewire, ds18x20', init: 'bus = ds18x20.DS18X20(onewire.OneWire(Pin(4)))\nroms = bus.scan()                # addresses of the sensors found', read: 'bus.convert_temp()\n    time.sleep_ms(750)           # conversion time\n    v = bus.read_temp(roms[0])', unit: 'C' },
  { k: 'ldr', s: 'ldr', adc: true, read: 'v = adc.read() * 100 / 4095', unit: '%' },
  { k: 'pot', s: 'pot', adc: true, read: 'v = adc.read() * 100 / 4095', unit: '%' },
  { k: 'soil', s: 'soil', adc: true, read: 'v = min(100, max(0, (4095 - adc.read()) * 100 / (4095 - 1200)))   # dry 4095, wet 1200', unit: '%' },
  { k: 'mq2', s: 'mq2', adc: true, read: 'v = adc.read() * 100 / 4095', unit: '%' },
  { k: 'hcsr04', s: 'hcsr04', imp: 'from hcsr04 import HCSR04', init: 'sensor = HCSR04(trigger_pin=13, echo_pin=12)', read: 'v = sensor.distance_cm()', unit: 'cm' },
  { k: 'tmp36', s: 'tmp36', adc: true, read: 'v = (adc.read() * 3300 / 4095 - 500) / 10   # 10 mV/°C, 500 mV at 0 °C', unit: 'C' },
  { k: 'ntc', s: 'ntc', adc: true, imp: 'import math', read: 'raw = adc.read()\n    r = 10000 * raw / (4095 - raw)\n    v = 1 / (1 / 298.15 + math.log(r / 10000) / 3950) - 273.15', unit: 'C' },
  { k: 'water', s: 'water', adc: true, read: 'v = min(100, adc.read() * 100 / 3500)', unit: '%' },
  { k: 'sound', s: 'sound', adc: true, read: 'v = max(adc.read() for _ in range(50)) * 100 / 4095   # peak of 50 samples', unit: '%' },
  { k: 'flame', s: 'flame', adc: true, read: 'v = 100 - adc.read() * 100 / 4095', unit: '%' },
  { k: 'rain', s: 'rain', adc: true, read: 'v = 100 - adc.read() * 100 / 4095', unit: '%' }
];
const PY_OUTPUTS = [
  { k: 'print', title: S => `MicroPython ${S.name} readings`, desc: S => `Reads the ${S.what} once a second in MicroPython and prints it; the serial plotter can graph the values.`,
    head: '', loop: S => `    print("${S.k}:", round(v, 1))\n    time.sleep(1)` },
  { k: 'oled', title: S => `MicroPython ${S.name} on an OLED`, desc: S => `The ${S.what} on a 128×64 OLED with the ssd1306 driver, plus a bar graph line.`,
    add: b => b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA'),
    head: 'from machine import SoftI2C\nimport ssd1306\noled = ssd1306.SSD1306_I2C(128, 64, SoftI2C(scl=Pin(22), sda=Pin(21)))',
    loop: S => `    oled.fill(0)\n    oled.text("${kitWhat(S).slice(0, 16)}", 0, 0)\n    oled.text("{:.1f} ${S.unit}".format(v), 0, 24)\n    oled.rect(0, 52, 128, 10, 1)\n    oled.fill_rect(0, 52, int(max(0, min(128, v * 128 / ${S.range ? S.range[1] : 100}))), 10, 1)\n    oled.show()\n    time.sleep(1)` },
  { k: 'mqtt', title: S => `MicroPython ${S.name} over MQTT`, desc: S => `umqtt.simple publishes the ${S.what} every five seconds on espsim/${S.k}; the dashboard tablet shows it.`,
    add: b => b.add('dash', 'mqtt_dash', { sub: 'espsim/#' }),
    head: 'import network\nfrom umqtt.simple import MQTTClient\nwlan = network.WLAN(network.STA_IF)\nwlan.active(True)\nwlan.connect("ESPSIM-Network", "password")\nwhile not wlan.isconnected():\n    time.sleep_ms(200)',
    head2: S => `client = MQTTClient("espsim-mpy-${S.k}", "broker.local")\nclient.connect()`,
    loop: S => `    client.publish(b"espsim/${S.k}", "{:.1f}".format(v), retain=True)\n    print("sent", round(v, 1))\n    time.sleep(5)` }
];
for (const ps of PY_SENSORS) {
  const S = SENSOR_KITS.find(x => x.k === ps.s);
  for (const O of PY_OUTPUTS) {
    const meta = Object.assign({}, S, { name: S.name });
    mpy(`kit-mpy-${ps.k}-${O.k}`, { title: O.title(meta), board: 'esp32_devkit', topic: `micropython-${ps.k}-${O.k}`, desc: O.desc(meta) }, () => {
      const b = PB('esp32_devkit');
      S.wire(b);
      if (O.add) O.add(b);
      const lines = ['from machine import Pin, ADC', 'import time'];
      if (ps.imp) lines.push(ps.imp);
      if (O.head) lines.push(O.head);
      if (ps.adc) lines.push('adc = ADC(Pin(34))', 'adc.atten(ADC.ATTN_11DB)          # full 0-3.3 V range');
      if (ps.init) lines.push(ps.init);
      if (O.head2) lines.push(O.head2(ps));
      b.code(`
# ${O.title(meta)} (MicroPython, save as main.py)
${lines.join('\n')}

while True:
    ${ps.read}
${O.loop(Object.assign({}, meta, { k: ps.k, unit: ps.unit }))}
`);
      return b.done();
    });
  }
}

/* =====================================================================
 * The first projects on every board
 * ---------------------------------------------------------------------
 * Pin labels as printed on each board; GPIO numbers as the sketch uses
 * them. pwmMax / adcMax follow each chip (ESP8266 analogWrite is 0-1023).
 * ===================================================================== */
const PORT_BOARDS = [
  { t: 'arduino_uno', n: 'Uno', cat: 'Arduino', led: ['D9', 9], led2: ['D10', 10], led3: ['D11', 11], btn: ['D2', 2], adc: ['A0', 'A0'], servo: ['D6', 6], bz: ['D8', 8], rail: '5V', adcMax: 1023, pwmMax: 255 },
  { t: 'arduino_nano', n: 'Nano', cat: 'Arduino', led: ['D9', 9], led2: ['D10', 10], led3: ['D11', 11], btn: ['D2', 2], adc: ['A0', 'A0'], servo: ['D6', 6], bz: ['D8', 8], rail: '5V', adcMax: 1023, pwmMax: 255 },
  { t: 'arduino_mega', n: 'Mega', cat: 'Arduino', led: ['D9', 9], led2: ['D10', 10], led3: ['D11', 11], btn: ['D2', 2], adc: ['A0', 'A0'], servo: ['D6', 6], bz: ['D8', 8], rail: '5V', adcMax: 1023, pwmMax: 255 },
  { t: 'arduino_leonardo', n: 'Leonardo', cat: 'Arduino', led: ['D9', 9], led2: ['D10', 10], led3: ['D11', 11], btn: ['D4', 4], adc: ['A0', 'A0'], servo: ['D6', 6], bz: ['D8', 8], rail: '5V', adcMax: 1023, pwmMax: 255 },
  { t: 'pico', n: 'Pico', cat: 'Raspberry Pi Pico', led: ['GP15', 15], led2: ['GP14', 14], led3: ['GP13', 13], btn: ['GP16', 16], adc: ['GP26', 26], servo: ['GP17', 17], bz: ['GP18', 18], rail: '3V3', adcMax: 1023, pwmMax: 255 },
  { t: 'pico_w', n: 'Pico W', cat: 'Raspberry Pi Pico', led: ['GP15', 15], led2: ['GP14', 14], led3: ['GP13', 13], btn: ['GP16', 16], adc: ['GP26', 26], servo: ['GP17', 17], bz: ['GP18', 18], rail: '3V3', adcMax: 1023, pwmMax: 255 },
  { t: 'esp32_c3', n: 'ESP32-C3', cat: 'ESP32', led: ['GPIO5', 5], led2: ['GPIO6', 6], led3: ['GPIO7', 7], btn: ['GPIO10', 10], adc: ['GPIO2', 2], servo: ['GPIO20', 20], bz: ['GPIO21', 21], rail: '3V3', adcMax: 4095, pwmMax: 255, servoLib: 'ESP32Servo' },
  { t: 'esp32_s3', n: 'ESP32-S3', cat: 'ESP32', led: ['GPIO4', 4], led2: ['GPIO5', 5], led3: ['GPIO6', 6], btn: ['GPIO15', 15], adc: ['GPIO1', 1], servo: ['GPIO16', 16], bz: ['GPIO17', 17], rail: '3V3', adcMax: 4095, pwmMax: 255, servoLib: 'ESP32Servo' },
  { t: 'esp8266_nodemcu', n: 'NodeMCU', cat: 'ESP8266', led: ['D5', 'D5'], led2: ['D6', 'D6'], led3: ['D7', 'D7'], btn: ['D1', 'D1'], adc: ['A0', 'A0'], servo: ['D2', 'D2'], bz: ['D8', 'D8'], rail: '3V3', adcMax: 1023, pwmMax: 1023 },
  { t: 'wemos_d1_mini', n: 'D1 mini', cat: 'ESP8266', led: ['D5', 'D5'], led2: ['D6', 'D6'], led3: ['D7', 'D7'], btn: ['D1', 'D1'], adc: ['A0', 'A0'], servo: ['D2', 'D2'], bz: ['D8', 'D8'], rail: '3V3', adcMax: 1023, pwmMax: 1023 },
  { t: 'bluepill', n: 'Blue Pill', cat: 'STM32', led: ['B6', 'PB6'], led2: ['B7', 'PB7'], led3: ['B8', 'PB8'], btn: ['B12', 'PB12'], adc: ['A0', 'PA0'], servo: ['B9', 'PB9'], bz: ['B13', 'PB13'], rail: '3V3', adcMax: 1023, pwmMax: 255 }
];
const BASICS = [
  { k: 'blink', title: B => `${B.n} blink`, desc: B => `The first sketch on the ${B.n}: an LED on pin ${B.led[0]} on for half a second, off for half a second.`,
    wire: (b, B) => b.led('d1', B.led[0], 'red'),
    code: B => `// ${B.n} blink: LED with a 220 ohm resistor on ${B.led[0]}.
const int LED = ${B.led[1]};

void setup() {
  pinMode(LED, OUTPUT);
}

void loop() {
  digitalWrite(LED, HIGH);
  delay(500);
  digitalWrite(LED, LOW);
  delay(500);
}
` },
  { k: 'button', title: B => `${B.n} button toggle`, desc: B => `Each press of a button on ${B.btn[0]} switches the LED on ${B.led[0]} on or off. The internal pull-up means no resistor is needed for the button.`,
    wire: (b, B) => { b.btn('btn', B.btn[0]); b.led('d1', B.led[0], 'green'); },
    code: B => `// ${B.n} button toggle. The button connects the pin to GND, so a press reads LOW.
const int BUTTON = ${B.btn[1]}, LED = ${B.led[1]};
bool on = false;
int last = HIGH;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LED, OUTPUT);
  Serial.begin(115200);
}

void loop() {
  int now = digitalRead(BUTTON);
  if (now == LOW && last == HIGH) {      // the moment it is pressed
    on = !on;
    digitalWrite(LED, on);
    Serial.println(on ? "on" : "off");
    delay(30);                           // let the contacts settle (debounce)
  }
  last = now;
}
` },
  { k: 'fade', title: B => `${B.n} LED fade`, desc: B => `The LED on ${B.led[0]} fades up and down smoothly with PWM (analogWrite 0 to ${B.pwmMax}).`,
    wire: (b, B) => b.led('d1', B.led[0], 'blue'),
    code: B => `// ${B.n} fade. analogWrite switches the pin on and off quickly; the
// fraction of time it is on sets the brightness (0 to ${B.pwmMax} on this board).
const int LED = ${B.led[1]};
const int MAX = ${B.pwmMax};
int level = 0, step = ${B.pwmMax > 255 ? 20 : 5};

void setup() {
  pinMode(LED, OUTPUT);
}

void loop() {
  analogWrite(LED, level);
  level += step;
  if (level <= 0 || level >= MAX) { step = -step; level = constrain(level, 0, MAX); }
  delay(20);
}
` },
  { k: 'dimmer', title: B => `${B.n} knob dimmer`, desc: B => `A potentiometer on ${B.adc[0]} sets the LED brightness. map() turns the 0–${B.adcMax} reading into 0–${B.pwmMax} for analogWrite.`,
    wire: (b, B) => { b.add('pot', 'pot', {}, { pos: 0.5 }).ws(`mcu:${B.rail}>pot:L pot:W>mcu:${B.adc[0]} pot:R>mcu:GND`); b.led('d1', B.led[0], 'yellow'); },
    code: B => `// ${B.n} knob dimmer.
const int KNOB = ${B.adc[1]}, LED = ${B.led[1]};

void setup() {
  pinMode(LED, OUTPUT);
  Serial.begin(115200);
}

void loop() {
  int raw = analogRead(KNOB);                  // 0..${B.adcMax}
  int duty = map(raw, 0, ${B.adcMax}, 0, ${B.pwmMax});
  analogWrite(LED, duty);
  Serial.println(raw);
  delay(50);
}
` },
  { k: 'servo', title: B => `${B.n} knob servo`, desc: B => `A potentiometer turns a servo from 0° to 180°. The servo signal is on ${B.servo[0]}.`,
    wire: (b, B) => { b.add('pot', 'pot', {}, { pos: 0.3 }).ws(`mcu:${B.rail}>pot:L pot:W>mcu:${B.adc[0]} pot:R>mcu:GND`); b.add('sv', 'servo').ws(`mcu:${B.servoV || (B.t.startsWith('pico') ? 'VBUS' : B.t === 'esp8266_nodemcu' ? 'VIN' : '5V')}>sv:V+ sv:GND>mcu:GND mcu:${B.servo[0]}>sv:SIG`); },
    code: B => `#include <${B.servoLib || 'Servo'}.h>
// ${B.n} knob servo. Servos take a 50 Hz pulse of 0.5-2.5 ms; the library
// makes it from an angle. Power servos from 5 V, not the 3.3 V pin.
Servo arm;
const int KNOB = ${B.adc[1]};

void setup() {
  arm.attach(${typeof B.servo[1] === 'number' ? B.servo[1] : B.servo[1]});
}

void loop() {
  int angle = map(analogRead(KNOB), 0, ${B.adcMax}, 0, 180);
  arm.write(angle);
  delay(20);
}
` },
  { k: 'tune', title: B => `${B.n} buzzer tune`, desc: B => `A passive buzzer on ${B.bz[0]} plays a short tune with tone(), once a few seconds.`,
    wire: (b, B) => b.add('bz', 'buzzer', { kind: 'passive' }).ws(`mcu:${B.bz[0]}>bz:P bz:N>mcu:GND`),
    code: B => `// ${B.n} buzzer tune. tone(pin, frequency, length) plays one note.
const int BUZZER = ${B.bz[1]};
// C major arpeggio up and down (Hz), and how long each note lasts (ms)
const int NOTES[] = {262, 330, 392, 523, 392, 330, 262};
const int LENGTH[] = {200, 200, 200, 400, 200, 200, 400};

void setup() {}

void loop() {
  for (int i = 0; i < 7; i++) {
    tone(BUZZER, NOTES[i], LENGTH[i]);
    delay(LENGTH[i] * 1.3);          // a small gap between notes
  }
  noTone(BUZZER);
  delay(3000);
}
` },
  { k: 'traffic', title: B => `${B.n} traffic light`, desc: B => `Red, amber and green LEDs run the usual traffic light sequence, with the times in one table at the top.`,
    wire: (b, B) => { b.led('r', B.led[0], 'red'); b.led('a', B.led2[0], 'yellow'); b.led('g', B.led3[0], 'green'); },
    code: B => `// ${B.n} traffic light: red ${B.led[0]}, amber ${B.led2[0]}, green ${B.led3[0]}.
const int RED = ${B.led[1]}, AMBER = ${B.led2[1]}, GREEN = ${B.led3[1]};

void show(bool r, bool a, bool g, int ms) {
  digitalWrite(RED, r); digitalWrite(AMBER, a); digitalWrite(GREEN, g);
  delay(ms);
}

void setup() {
  pinMode(RED, OUTPUT); pinMode(AMBER, OUTPUT); pinMode(GREEN, OUTPUT);
}

void loop() {
  show(1, 0, 0, 4000);    // stop
  show(1, 1, 0, 1500);    // get ready
  show(0, 0, 1, 4000);    // go
  show(0, 1, 0, 1500);    // stop if you can
}
` },
  { k: 'nightlight', title: B => `${B.n} night light`, desc: B => `An LDR on ${B.adc[0]} measures the light; when the room gets dark the LED on ${B.led[0]} turns on.`,
    wire: (b, B) => { b.group(() => b.add('ldr', 'ldr', {}, { lux: 200 }).add('rfix', 'resistor', { r: '10k' })); b.ws(`mcu:${B.rail}>ldr:A ldr:B>mcu:${B.adc[0]} mcu:${B.adc[0]}>rfix:A rfix:B>mcu:GND`); b.led('d1', B.led[0], 'white'); },
    code: B => `// ${B.n} night light. LDR from ${B.rail} to ${B.adc[0]}, 10k from ${B.adc[0]} to GND:
// the reading drops in the dark.
const int LDR = ${B.adc[1]}, LED = ${B.led[1]};
const int DARK = ${Math.round(B.adcMax * 0.25)};     // below this the light comes on
const int GAP = ${Math.round(B.adcMax * 0.04)};       // and goes off above DARK + GAP

bool on = false;

void setup() {
  pinMode(LED, OUTPUT);
  Serial.begin(115200);
}

void loop() {
  int light = analogRead(LDR);
  if (!on && light < DARK) on = true;
  if (on && light > DARK + GAP) on = false;
  digitalWrite(LED, on);
  Serial.println(light);
  delay(200);
}
` }
];
// Projects that the library already has for a board are skipped.
const PORT_SKIP = new Set(['arduino_uno-blink', 'arduino_uno-button', 'arduino_nano-blink', 'pico-blink', 'pico-traffic', 'pico-servo', 'pico-nightlight', 'esp32_c3-fade', 'esp32_c3-servo', 'esp8266_nodemcu-blink', 'wemos_d1_mini-blink', 'arduino_uno-tune']);
for (const B of PORT_BOARDS) for (const X of BASICS) {
  if (PORT_SKIP.has(`${B.t}-${X.k}`)) continue;
  proj(`port-${B.t}-${X.k}`, { title: X.title(B), cat: B.cat, board: B.t, topic: `${B.t.replace(/_/g, '-')}-${X.k}`, desc: X.desc(B) }, () => {
    const b = PB(B.t);
    X.wire(b, B);
    b.code(X.code(B));
    return b.done();
  });
}

/* =====================================================================
 * Remote-controlled outputs (ESP32 DevKit)
 * ===================================================================== */
const REMOTE_OUTPUTS = [
  { k: 'relay', name: 'relay', noun: 'Relay', add: b => b.add('rel', 'relay').ws('mcu:VIN>rel:VCC rel:GND>mcu:GND mcu:D26>rel:IN'),
    glob: 'const int RELAY = 26;\nint level = 0;                   // 0 = off, anything else = on', setup: '  pinMode(RELAY, OUTPUT);',
    apply: '  digitalWrite(RELAY, level > 0);', steps: 'on or off' },
  { k: 'servo', name: 'servo', noun: 'Servo', add: b => b.add('sv', 'servo').ws('mcu:VIN>sv:V+ sv:GND>mcu:GND mcu:D27>sv:SIG'),
    inc: '#include <ESP32Servo.h>', glob: 'Servo arm;\nint level = 0;                   // 0..100 % of the travel', setup: '  arm.attach(27);',
    apply: '  arm.write(map(level, 0, 100, 0, 180));', steps: 'to any angle' },
  { k: 'dimmer', name: 'LED dimmer', noun: 'Lamp', add: b => b.led('lamp', 'D25', 'white'),
    glob: 'const int LAMP = 25;\nint level = 0;                   // brightness 0..100 %', setup: '  pinMode(LAMP, OUTPUT);',
    apply: '  analogWrite(LAMP, level * level * 255 / 10000);   // squared: looks even to the eye', steps: 'to any brightness' },
  { k: 'buzzer', name: 'buzzer', noun: 'Buzzer', add: b => b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D14>bz:P bz:N>mcu:GND'),
    glob: 'const int BUZZER = 14;\nint level = 0;                   // 0 = quiet, else pitch from 200 Hz up', setup: '',
    apply: '  if (level > 0) tone(BUZZER, 200 + level * 18); else noTone(BUZZER);', steps: 'to any pitch' }
];
const REMOTES = [
  { k: 'web', how: 'web page', cat: 'Wi-Fi', desc: O => `A web page with Off, 50 % and Full buttons and a slider sets the ${O.name} ${O.steps}. Open the Browser tab once Wi-Fi is up.`,
    inc: '#include <WiFi.h>\n#include <WebServer.h>', glob: 'WebServer server(80);',
    setup: O => `  WiFi.begin("ESPSIM-Network", "password");\n  while (WiFi.status() != WL_CONNECTED) delay(250);\n  Serial.println(WiFi.localIP());\n  server.on("/", []() {\n    if (server.hasArg("v")) { level = constrain(server.arg("v").toInt(), 0, 100); apply(); }\n    String h = "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width'><style>body{font-family:sans-serif;background:#000;color:#eee;padding:20px}a{color:#9cf;margin-right:14px}</style></head><body>";\n    h += "<h2>${O.noun}: " + String(level) + " %</h2>";\n    h += "<p><a href='/?v=0'>Off</a><a href='/?v=50'>50 %</a><a href='/?v=100'>Full</a></p>";\n    h += "<form><input type='range' name='v' min='0' max='100' value='" + String(level) + "' onchange='this.form.submit()'></form></body></html>";\n    server.send(200, "text/html", h);\n  });\n  server.begin();`,
    loop: '  server.handleClient();\n  delay(2);' },
  { k: 'mqtt', how: 'MQTT', cat: 'IoT', desc: O => `The ${O.name} follows espsim/${O.k}: ON, OFF or a number 0-100 (the dashboard's slider sends one). The board confirms on espsim/${O.k}/state.`,
    add: O => b => b.add('dash', 'mqtt_dash', { topic: `espsim/${O.k}`, slTopic: `espsim/${O.k}`, sub: `espsim/${O.k}/state` }),
    inc: '#include <WiFi.h>\n#include <PubSubClient.h>', glob: 'WiFiClient net;\nPubSubClient mqtt(net);',
    extra: O => `void onMessage(char* topic, byte* payload, unsigned int length) {\n  String m = "";\n  for (unsigned int i = 0; i < length; i++) m += (char)payload[i];\n  level = m == "ON" ? 100 : m == "OFF" ? 0 : constrain(m.toInt(), 0, 100);\n  apply();\n  mqtt.publish("espsim/${O.k}/state", String(level).c_str(), true);\n}\n`,
    setup: () => '  WiFi.begin("ESPSIM-Network", "password");\n  while (WiFi.status() != WL_CONNECTED) delay(250);\n  mqtt.setServer("broker.local", 1883);\n  mqtt.setCallback(onMessage);',
    loop: O => `  while (!mqtt.connected()) {\n    if (mqtt.connect("espsim-remote-${O.k}")) mqtt.subscribe("espsim/${O.k}");\n    else delay(2000);\n  }\n  mqtt.loop();\n  delay(5);` },
  { k: 'ble', how: 'Bluetooth LE', cat: 'Communication', desc: O => `The phone app writes to a BLE characteristic: 0 is off, 1 is full, and the arrow keys step the ${O.name} down and up by 10 %.`,
    add: () => b => b.add('phone', 'ble_phone'),
    inc: '#include <BLEDevice.h>\n#include <BLEServer.h>',
    extra: () => `// Called when the phone writes. Keys: 0 off, 1 full, F (up arrow) +10, B (down arrow) -10.\nclass Writes : public BLECharacteristicCallbacks {\n  void onWrite(BLECharacteristic* c) {\n    String v = c->getValue();\n    if (v == "0") level = 0;\n    else if (v == "1") level = 100;\n    else if (v == "F") level = min(100, level + 10);\n    else if (v == "B") level = max(0, level - 10);\n    apply();\n    Serial.printf("level %d\\n", level);\n  }\n};\nclass Links : public BLEServerCallbacks {\n  void onConnect(BLEServer* s) {}\n  void onDisconnect(BLEServer* s) { s->startAdvertising(); }\n};\n`,
    glob: '',
    setup: O => `  BLEDevice::init("ESPSIM-${O.noun}");\n  BLEServer* server = BLEDevice::createServer();\n  server->setCallbacks(new Links());\n  BLEService* service = server->createService("4fafc201-1fb5-459e-8fcc-c5c9c331914b");\n  BLECharacteristic* ch = service->createCharacteristic("beb5483e-36e1-4688-b7f5-ea07361b26a8", BLECharacteristic::PROPERTY_WRITE);\n  ch->setCallbacks(new Writes());\n  service->start();\n  BLEDevice::startAdvertising();`,
    loop: () => '  delay(100);' },
  { k: 'ir', how: 'IR remote', cat: 'Inputs', desc: O => `An IR remote drives the ${O.name}: 0 is off, 1 to 9 set 10 % to 90 %, and the up and down keys step by 10 %.`,
    add: () => b => b.add('ir', 'ir_receiver').ws('mcu:D15>ir:OUT ir:GND>mcu:GND mcu:3V3>ir:VCC'),
    inc: '#include <IRremote.hpp>', glob: '',
    setup: () => '  IrReceiver.begin(15, ENABLE_LED_FEEDBACK);',
    extra: () => `// Command codes of the common 21-key NEC remote (print yours with Serial to check).\nconst uint8_t DIGITS[10] = {0x16, 0x0C, 0x18, 0x5E, 0x08, 0x1C, 0x5A, 0x42, 0x52, 0x4A};\nconst uint8_t UP = 0x46, DOWN = 0x15;\n`,
    loop: () => `  if (IrReceiver.decode()) {\n    uint8_t c = IrReceiver.decodedIRData.command;\n    for (int d = 0; d < 10; d++) if (c == DIGITS[d]) level = d * 10;\n    if (c == UP) level = min(100, level + 10);\n    if (c == DOWN) level = max(0, level - 10);\n    apply();\n    Serial.printf("key 0x%02X -> %d %%\\n", c, level);\n    IrReceiver.resume();\n  }\n  delay(10);` },
  { k: 'knob', how: 'rotary knob', cat: 'Inputs', desc: O => `A rotary encoder sets the ${O.name} in 5 % clicks; pressing the knob switches between off and the last setting.`,
    add: () => b => b.add('enc', 'rotary_encoder').ws('enc:GND>mcu:GND mcu:3V3>enc:+ enc:SW>mcu:D4 enc:DT>mcu:D18 enc:CLK>mcu:D19'),
    glob: 'const int CLK = 19, DT = 18, SW = 4;\nint lastClk = HIGH, lastSw = HIGH, saved = 50;',
    setup: () => '  pinMode(CLK, INPUT_PULLUP); pinMode(DT, INPUT_PULLUP); pinMode(SW, INPUT_PULLUP);',
    loop: () => `  // one click: CLK falls; DT tells the direction at that moment\n  int clk = digitalRead(CLK);\n  if (clk == LOW && lastClk == HIGH) {\n    level = constrain(level + (digitalRead(DT) == HIGH ? 5 : -5), 0, 100);\n    apply();\n    Serial.println(level);\n  }\n  lastClk = clk;\n  int sw = digitalRead(SW);\n  if (sw == LOW && lastSw == HIGH) {\n    if (level) { saved = level; level = 0; } else level = saved;\n    apply();\n  }\n  lastSw = sw;\n  delay(1);` }
];
for (const O of REMOTE_OUTPUTS) for (const R of REMOTES) {
  proj(`remote-${O.k}-${R.k}`, { title: `${O.noun} by ${R.how}`, cat: R.cat, board: 'esp32_devkit', topic: `${O.k}-${R.k}-control`, desc: R.desc(O) }, () => {
    const b = PB('esp32_devkit');
    O.add(b);
    if (R.add) R.add(O)(b);
    const inc = [O.inc, R.inc].filter(Boolean).join('\n');
    b.code(`${inc}${inc ? '\n' : ''}// ${O.noun} by ${R.how}. apply() moves the output to "level".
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
