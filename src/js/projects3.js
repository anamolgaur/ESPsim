/* =====================================================================
 * ESPSIM — project library, batch 3
 * ---------------------------------------------------------------------
 * Bluetooth, GPS, LoRa, nRF24, ESP-NOW, colour TFT screens and the
 * NodeMCU, ESP32-S3 and Mega boards. Written for ESPSIM.
 *
 * Two-board projects (radio links) use DUO(): two boards side by side
 * with parts placed by hand, since the automatic layout in PB() is for
 * one board.
 * ===================================================================== */

// New project categories for this batch.
TEMPLATE_CATS.splice(TEMPLATE_CATS.indexOf('Wi-Fi') + 1, 0, 'Communication');
TEMPLATE_CATS.splice(TEMPLATE_CATS.indexOf('Arduino'), 0, 'ESP8266');

/** Two boards side by side: ids 'tx' (left) and 'rx' (right). */
function DUO(typeA, typeB, gap = 380) {
  const b = TB();
  b.part('tx', typeA, 100, 300);
  b.part('rx', typeB, 100 + gap, 300);
  b.gap = gap;
  // at(id, type, x, y, props, state): place a part at board-relative coordinates
  b.at = (pid, type, x, y, props = {}, st) => { b.part(pid, type, x, y, props); if (st) b.state(pid, st); return b; };
  b.ws = s => { s.trim().split(/\s+/).forEach(pair => { const [a, c] = pair.split('>'); b.w(a, c); }); return b; };
  return b;
}

/* ===================== Bluetooth ===================== */

proj('hc05-led', { title: 'Bluetooth LED switch', cat: 'Communication', board: 'arduino_uno', topic: 'bluetooth-led',
  desc: 'An HC-05 module on SoftwareSerial. Press 1 or 0 in the phone app to switch the LED; the Uno answers on the phone screen.' }, () => {
  const b = PB('arduino_uno');
  b.add('bt', 'hc05').ws('mcu:5V>bt:VCC bt:GND>mcu:GND bt:TXD>mcu:D10 mcu:D11>bt:RXD');
  b.led('d1', 'D13', 'green');
  b.code(`
#include <SoftwareSerial.h>
// Bluetooth LED switch.
// SoftwareSerial makes a second serial port on any two pins:
// D10 receives from the HC-05's TXD, D11 sends to its RXD.
// (On real hardware put a 1k/2k divider on D11 → RXD: the HC-05 is 3.3 V.)
SoftwareSerial bt(10, 11);   // RX, TX
const int LED = 13;

void setup() {
  pinMode(LED, OUTPUT);
  Serial.begin(9600);
  bt.begin(9600);            // HC-05 default baud rate
  bt.println("Ready: 1 = on, 0 = off");
}

void loop() {
  if (bt.available()) {
    char c = bt.read();
    if (c == '1') { digitalWrite(LED, HIGH); bt.println("LED on"); }
    if (c == '0') { digitalWrite(LED, LOW);  bt.println("LED off"); }
    Serial.print("Got: "); Serial.println(c);
  }
}
`);
  return b.done();
});

proj('hc05-car', { title: 'Bluetooth robot car', cat: 'Robots and motion', level: 'Intermediate', board: 'arduino_uno', topic: 'bluetooth-car',
  desc: 'Drive a two-wheel car from the phone: arrows move, the square stops. An L298N runs both motors from a 9 V battery.' }, () => {
  const b = PB('arduino_uno');
  b.add('bt', 'hc05').ws('mcu:5V>bt:VCC bt:GND>mcu:GND bt:TXD>mcu:D2 mcu:D3>bt:RXD');
  b.add('drv', 'l298n').add('bat', 'battery_9v').add('ml', 'dc_motor').add('mr', 'dc_motor');
  b.ws('mcu:D5>drv:ENA mcu:D7>drv:IN1 mcu:D8>drv:IN2 mcu:D9>drv:IN3 mcu:D10>drv:IN4 mcu:D6>drv:ENB');
  b.ws('bat:P>drv:V12 bat:N>drv:GND drv:GND>mcu:GND drv:OUT1>ml:A drv:OUT2>ml:B drv:OUT3>mr:A drv:OUT4>mr:B');
  b.code(`
#include <SoftwareSerial.h>
// Bluetooth robot car. The phone app sends one letter per key:
// F forward, B back, L left, R right, S stop.
SoftwareSerial bt(2, 3);
const int ENA = 5, IN1 = 7, IN2 = 8, IN3 = 9, IN4 = 10, ENB = 6;
const int SPEED = 200;

// left/right: 1 forward, -1 back, 0 stop
void drive(int left, int right) {
  digitalWrite(IN1, left > 0);  digitalWrite(IN2, left < 0);
  digitalWrite(IN3, right > 0); digitalWrite(IN4, right < 0);
  analogWrite(ENA, left ? SPEED : 0);
  analogWrite(ENB, right ? SPEED : 0);
}

void setup() {
  int pins[] = {ENA, IN1, IN2, IN3, IN4, ENB};
  for (int i = 0; i < 6; i++) pinMode(pins[i], OUTPUT);
  bt.begin(9600);
  bt.println("Car ready");
}

void loop() {
  if (!bt.available()) return;
  char c = bt.read();
  switch (c) {
    case 'F': drive(1, 1);   bt.println("forward"); break;
    case 'B': drive(-1, -1); bt.println("back");    break;
    case 'L': drive(-1, 1);  bt.println("left");    break;
    case 'R': drive(1, -1);  bt.println("right");   break;
    case 'S': drive(0, 0);   bt.println("stop");    break;
  }
}
`);
  return b.done();
});

proj('bt-esp32-relay', { title: 'ESP32 Bluetooth relay', cat: 'Communication', board: 'esp32_devkit', topic: 'bluetooth-relay',
  desc: 'The ESP32\'s own Bluetooth, no module needed. Pair the phone, then 1 and 0 switch a relay and A asks for its state.' }, () => {
  const b = PB('esp32_devkit');
  b.add('phone', 'bt_phone');
  b.add('rel', 'relay').ws('mcu:VIN>rel:VCC rel:GND>mcu:GND mcu:D26>rel:IN');
  b.code(`
#include <BluetoothSerial.h>
// ESP32 Bluetooth relay. BluetoothSerial works like Serial, but over
// Bluetooth Classic: the phone sees a device called "ESPSIM-Relay".
BluetoothSerial SerialBT;
const int RELAY = 26;
bool on = false;

void setup() {
  Serial.begin(115200);
  pinMode(RELAY, OUTPUT);
  SerialBT.begin("ESPSIM-Relay");
  Serial.println("Pair your phone with ESPSIM-Relay");
}

void loop() {
  if (SerialBT.available()) {
    char c = SerialBT.read();
    if (c == '1') on = true;
    if (c == '0') on = false;
    if (c == '1' || c == '0' || c == 'A') SerialBT.println(on ? "Relay is ON" : "Relay is OFF");
    digitalWrite(RELAY, on);
  }
  delay(10);
}
`);
  return b.done();
});

proj('bt-esp32-light', { title: 'Light level over Bluetooth', cat: 'Communication', board: 'esp32_devkit', topic: 'bluetooth-sensor',
  desc: 'Press A on the phone to get the light level from an LDR, or Send to start a reading every two seconds (send it again to stop).' }, () => {
  const b = PB('esp32_devkit');
  b.add('phone', 'bt_phone', { msg: 'auto' });
  b.group(() => b.add('ldr', 'ldr', {}, { lux: 350 }).add('rfix', 'resistor', { r: '10k' }));
  b.ws('mcu:3V3>ldr:A ldr:B>mcu:D34 mcu:D34>rfix:A rfix:B>mcu:GND');
  b.code(`
#include <BluetoothSerial.h>
// Light level over Bluetooth. The LDR and 10k resistor form a divider:
// more light → lower LDR resistance → higher voltage on GPIO34.
BluetoothSerial SerialBT;
bool autoSend = false;
unsigned long last = 0;

void report() {
  int raw = analogRead(34);
  SerialBT.printf("Light %d%%\\n", raw * 100 / 4095);
}

void setup() {
  SerialBT.begin("ESPSIM-Light");
}

void loop() {
  if (SerialBT.available()) {
    String cmd = SerialBT.readStringUntil('\\n');
    cmd.trim();
    if (cmd == "A") report();
    if (cmd == "auto") { autoSend = !autoSend; SerialBT.println(autoSend ? "Auto on" : "Auto off"); }
  }
  if (autoSend && millis() - last > 2000) { last = millis(); report(); }
  delay(10);
}
`);
  return b.done();
});

/* ===================== GPS ===================== */

proj('gps-oled', { title: 'GPS position display', cat: 'Communication', board: 'esp32_devkit', topic: 'gps-tracker',
  desc: 'A NEO-6M on Serial2 feeds TinyGPS++, and the OLED shows latitude, longitude, satellites and speed. Raise the speed slider to watch it move.' }, () => {
  const b = PB('esp32_devkit');
  b.add('gps', 'gps_neo6m', {}, { kmh: 0, sats: 7 }).ws('mcu:3V3>gps:VCC gps:GND>mcu:GND gps:TX>mcu:RX2 mcu:TX2>gps:RX');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`
#include <TinyGPSPlus.h>
#include <Adafruit_SSD1306.h>
// GPS position display.
// The module sends text lines ("NMEA sentences") once a second; we feed
// every character to TinyGPS++, which pulls out position, speed and time.
TinyGPSPlus gps;
Adafruit_SSD1306 display(128, 64, &Wire, -1);

void setup() {
  Serial.begin(115200);
  Serial2.begin(9600, SERIAL_8N1, 16, 17);   // RX2 = GPIO16, TX2 = GPIO17
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.setTextColor(SSD1306_WHITE);
}

void loop() {
  while (Serial2.available()) gps.encode(Serial2.read());
  display.clearDisplay();
  display.setCursor(0, 0);
  if (gps.location.isValid()) {
    display.printf("Lat %.5f\\nLon %.5f\\n", gps.location.lat(), gps.location.lng());
    display.printf("Sats %d\\nSpeed %.1f km/h", gps.satellites.value(), gps.speed.kmph());
  } else {
    display.print("Waiting for fix...");
  }
  display.display();
  delay(200);
}
`);
  return b.done();
});

proj('gps-speedometer', { title: 'GPS speedometer', cat: 'Communication', board: 'arduino_uno', topic: 'gps-speedometer',
  desc: 'Speed and the top speed of the trip on an LCD, from a GPS on SoftwareSerial. The button resets the top speed.' }, () => {
  const b = PB('arduino_uno');
  b.add('gps', 'gps_neo6m', {}, { kmh: 36 }).ws('mcu:5V>gps:VCC gps:GND>mcu:GND gps:TX>mcu:D4 mcu:D3>gps:RX');
  b.add('lcd', 'lcd_i2c').ws('mcu:5V>lcd:VCC lcd:GND>mcu:GND mcu:A4>lcd:SDA mcu:A5>lcd:SCL');
  b.btn('btn', 'D7');
  b.code(`
#include <SoftwareSerial.h>
#include <TinyGPSPlus.h>
#include <LiquidCrystal_I2C.h>
// GPS speedometer with a trip maximum.
SoftwareSerial gpsSerial(4, 3);    // RX from GPS TX, TX to GPS RX
TinyGPSPlus gps;
LiquidCrystal_I2C lcd(0x27, 16, 2);
float maxSpeed = 0;

void setup() {
  pinMode(7, INPUT_PULLUP);
  gpsSerial.begin(9600);
  lcd.init(); lcd.backlight();
}

void loop() {
  while (gpsSerial.available()) gps.encode(gpsSerial.read());
  if (digitalRead(7) == LOW) maxSpeed = 0;
  float v = gps.speed.isValid() ? gps.speed.kmph() : 0;
  if (v > maxSpeed) maxSpeed = v;
  lcd.setCursor(0, 0); lcd.print("Speed "); lcd.print(v, 1); lcd.print(" km/h  ");
  lcd.setCursor(0, 1); lcd.print("Max   "); lcd.print(maxSpeed, 1); lcd.print(" km/h  ");
  delay(250);
}
`);
  return b.done();
});

proj('gps-home-distance', { title: 'Distance to home', cat: 'Communication', board: 'esp32_devkit', topic: 'gps-distance',
  desc: 'The first fix is saved as "home". After that the ESP32 prints how far away you are and which way home is, as a compass point.' }, () => {
  const b = PB('esp32_devkit');
  b.add('gps', 'gps_neo6m', {}, { kmh: 60, head: 45 }).ws('mcu:3V3>gps:VCC gps:GND>mcu:GND gps:TX>mcu:RX2 mcu:TX2>gps:RX');
  b.code(`
#include <TinyGPSPlus.h>
// Distance to home. distanceBetween uses the haversine formula (the
// shortest path over the Earth's surface) and returns metres.
TinyGPSPlus gps;
double homeLat = 0, homeLng = 0;
bool haveHome = false;

void setup() {
  Serial.begin(115200);
  Serial2.begin(9600, SERIAL_8N1, 16, 17);
}

void loop() {
  while (Serial2.available()) gps.encode(Serial2.read());
  if (gps.location.isUpdated()) {
    double lat = gps.location.lat(), lng = gps.location.lng();
    if (!haveHome) { homeLat = lat; homeLng = lng; haveHome = true; Serial.println("Home saved"); }
    double d = TinyGPSPlus::distanceBetween(lat, lng, homeLat, homeLng);
    double c = TinyGPSPlus::courseTo(lat, lng, homeLat, homeLng);
    Serial.printf("%.0f m from home, head %s\\n", d, TinyGPSPlus::cardinal(c));
  }
  delay(100);
}
`);
  return b.done();
});

proj('gps-clock', { title: 'GPS clock', cat: 'Displays', board: 'esp32_devkit', topic: 'gps-clock',
  desc: 'Satellites carry very accurate time. This clock reads UTC from the GPS and shows local time on a 4-digit display; set your offset in the sketch.' }, () => {
  const b = PB('esp32_devkit');
  b.add('gps', 'gps_neo6m').ws('mcu:3V3>gps:VCC gps:GND>mcu:GND gps:TX>mcu:RX2 mcu:TX2>gps:RX');
  b.add('disp', 'tm1637').ws('mcu:D18>disp:CLK mcu:D19>disp:DIO mcu:3V3>disp:VCC disp:GND>mcu:GND');
  b.code(`
#include <TinyGPSPlus.h>
#include <TM1637Display.h>
// GPS clock. OFFSET_MIN is your time zone in minutes from UTC
// (for example 330 for UTC+5:30, -300 for UTC-5).
TinyGPSPlus gps;
TM1637Display display(18, 19);
const int OFFSET_MIN = 0;

void setup() {
  Serial2.begin(9600, SERIAL_8N1, 16, 17);
  display.setBrightness(4);
}

void loop() {
  while (Serial2.available()) gps.encode(Serial2.read());
  if (gps.time.isValid()) {
    int mins = gps.time.hour() * 60 + gps.time.minute() + OFFSET_MIN;
    mins = (mins + 1440) % 1440;                    // wrap past midnight
    bool colon = gps.time.second() % 2 == 0;
    display.showNumberDecEx((mins / 60) * 100 + mins % 60, colon ? 0x40 : 0, true);
  }
  delay(100);
}
`);
  return b.done();
});

/* ===================== LoRa ===================== */

proj('lora-link', { title: 'LoRa sender and receiver', cat: 'Communication', level: 'Intermediate', board: 'esp32_devkit', topic: 'lora-sender-receiver',
  desc: 'Two ESP32s with Ra-02 modules. The left one sends a counter and its light level every two seconds; the right one prints each packet with its signal strength.' }, () => {
  const b = DUO('esp32_devkit', 'esp32_devkit');
  for (const [m, x] of [['tx', 100], ['rx', 100 + b.gap]]) {
    const L = 'lo' + m;
    b.at(L, 'lora_sx1278', x, 200);
    b.ws(`${L}:GND>${m}:GND ${m}:3V3>${L}:3V3 ${m}:D14>${L}:RST ${m}:D2>${L}:DIO0 ${m}:D5>${L}:NSS ${m}:D23>${L}:MOSI ${m}:D19>${L}:MISO ${m}:D18>${L}:SCK`);
  }
  b.at('ldr', 'ldr', 120, 470, {}, { lux: 300 }).at('rfix', 'resistor', 160, 470, { r: '10k' });
  b.ws('tx:3V3>ldr:A ldr:B>tx:D34 tx:D34>rfix:A rfix:B>tx:GND');
  b.code('tx', `
#include <SPI.h>
#include <LoRa.h>
// LoRa sender. 433E6 = 433 MHz; both boards must use the same frequency
// and sync word. Pins: NSS 5, RST 14, DIO0 2 (VSPI: SCK 18, MISO 19, MOSI 23).
int counter = 0;

void setup() {
  Serial.begin(115200);
  LoRa.setPins(5, 14, 2);
  if (!LoRa.begin(433E6)) { Serial.println("LoRa module not found"); while (true) delay(1000); }
  LoRa.setSyncWord(0xF3);
  Serial.println("Sender ready");
}

void loop() {
  int light = analogRead(34);
  LoRa.beginPacket();
  LoRa.print("#");
  LoRa.print(counter);
  LoRa.print(" light=");
  LoRa.print(light);
  LoRa.endPacket();
  Serial.printf("Sent #%d\\n", counter++);
  delay(2000);
}
`);
  b.code('rx', `
#include <SPI.h>
#include <LoRa.h>
// LoRa receiver. parsePacket() returns the size of a waiting packet (0 if
// none); RSSI is the signal strength in dBm (closer to 0 = stronger).
void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  LoRa.setPins(5, 14, 2);
  if (!LoRa.begin(433E6)) { Serial.println("LoRa module not found"); while (true) delay(1000); }
  LoRa.setSyncWord(0xF3);
  Serial.println("Receiver ready");
}

void loop() {
  int size = LoRa.parsePacket();
  if (size) {
    String msg = LoRa.readString();
    Serial.print("Got '"); Serial.print(msg);
    Serial.print("' RSSI "); Serial.println(LoRa.packetRssi());
    digitalWrite(LED_BUILTIN, HIGH); delay(50); digitalWrite(LED_BUILTIN, LOW);
  }
}
`);
  return b.done();
});

proj('lora-remote-relay', { title: 'LoRa remote switch', cat: 'Communication', level: 'Intermediate', board: 'esp32_devkit', topic: 'lora-relay',
  desc: 'A button on one ESP32 switches a relay on another over LoRa. The receiver confirms with a reply packet that lights an LED on the sender.' }, () => {
  const b = DUO('esp32_devkit', 'esp32_devkit');
  for (const [m, x] of [['tx', 100], ['rx', 100 + b.gap]]) {
    const L = 'lo' + m;
    b.at(L, 'lora_sx1278', x, 200);
    b.ws(`${L}:GND>${m}:GND ${m}:3V3>${L}:3V3 ${m}:D14>${L}:RST ${m}:D2>${L}:DIO0 ${m}:D5>${L}:NSS ${m}:D23>${L}:MOSI ${m}:D19>${L}:MISO ${m}:D18>${L}:SCK`);
  }
  b.at('btn', 'button2', 190, 470).ws('tx:D4>btn:A btn:B>tx:GND');
  b.at('rled', 'resistor', 260, 470, { r: '220' }).at('dled', 'led', 300, 470, { color: 'green' }).ws('tx:D26>rled:A rled:B>dled:A dled:K>tx:GND');
  b.at('rel', 'relay', 100 + b.gap + 140, 470).ws('rx:VIN>rel:VCC rel:GND>rx:GND rx:D26>rel:IN');
  b.code('tx', `
#include <SPI.h>
#include <LoRa.h>
// LoRa remote switch: sender. Each press sends "TOGGLE"; the receiver
// answers "ON" or "OFF", and the green LED shows the relay's state.
const int BUTTON = 4, LED = 26;
int lastBtn = HIGH;

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LED, OUTPUT);
  LoRa.setPins(5, 14, 2);
  LoRa.begin(433E6);
}

void loop() {
  int btn = digitalRead(BUTTON);
  if (btn == LOW && lastBtn == HIGH) {
    LoRa.beginPacket(); LoRa.print("TOGGLE"); LoRa.endPacket();
    Serial.println("Sent TOGGLE");
  }
  lastBtn = btn;
  if (LoRa.parsePacket()) {
    String reply = LoRa.readString();
    digitalWrite(LED, reply == "ON");
    Serial.println("Relay is " + reply);
  }
  delay(10);
}
`);
  b.code('rx', `
#include <SPI.h>
#include <LoRa.h>
// LoRa remote switch: receiver with the relay.
const int RELAY = 26;
bool on = false;

void setup() {
  Serial.begin(115200);
  pinMode(RELAY, OUTPUT);
  LoRa.setPins(5, 14, 2);
  LoRa.begin(433E6);
}

void loop() {
  if (LoRa.parsePacket()) {
    String cmd = LoRa.readString();
    if (cmd == "TOGGLE") {
      on = !on;
      digitalWrite(RELAY, on);
      delay(20);                              // give the sender time to listen
      LoRa.beginPacket(); LoRa.print(on ? "ON" : "OFF"); LoRa.endPacket();
      Serial.println(on ? "Relay ON" : "Relay OFF");
    }
  }
}
`);
  return b.done();
});

/* ===================== nRF24L01 ===================== */

proj('nrf-hello', { title: 'nRF24L01 hello', cat: 'Communication', board: 'arduino_uno', topic: 'nrf24-hello',
  desc: 'Two Unos with nRF24L01 radios on pipe "00001". The left one sends a text with a counter once a second; the right one prints it.' }, () => {
  const b = DUO('arduino_uno', 'arduino_uno', 420);
  for (const [m, x] of [['tx', 100], ['rx', 100 + b.gap]]) {
    const N = 'nrf' + m;
    b.at(N, 'nrf24l01', x + 80, 200);
    b.ws(`${N}:GND>${m}:GND ${m}:3V3>${N}:VCC ${m}:D9>${N}:CE ${m}:D8>${N}:CSN ${m}:D13>${N}:SCK ${m}:D11>${N}:MOSI ${m}:D12>${N}:MISO`);
  }
  b.code('tx', `
#include <SPI.h>
#include <RF24.h>
// nRF24L01 transmitter. RF24 radio(CE, CSN). Both sides use the same
// 5-byte pipe address. The radio needs 3.3 V, never 5 V.
RF24 radio(9, 8);
const byte address[6] = "00001";
int n = 0;

void setup() {
  Serial.begin(9600);
  if (!radio.begin()) Serial.println("Radio not found");
  radio.openWritingPipe(address);
  radio.setPALevel(RF24_PA_MIN);
  radio.stopListening();             // this board only sends
}

void loop() {
  char text[32];
  sprintf(text, "Hello #%d", n++);
  bool ok = radio.write(&text, sizeof(text));
  Serial.print(text); Serial.println(ok ? "  delivered" : "  no answer");
  delay(1000);
}
`);
  b.code('rx', `
#include <SPI.h>
#include <RF24.h>
// nRF24L01 receiver.
RF24 radio(9, 8);
const byte address[6] = "00001";

void setup() {
  Serial.begin(9600);
  radio.begin();
  radio.openReadingPipe(0, address);
  radio.setPALevel(RF24_PA_MIN);
  radio.startListening();            // this board only receives
}

void loop() {
  if (radio.available()) {
    char text[32] = "";
    radio.read(&text, sizeof(text));
    Serial.println(text);
  }
}
`);
  return b.done();
});

proj('nrf-joystick-servo', { title: 'Wireless joystick servo', cat: 'Robots and motion', level: 'Intermediate', board: 'arduino_uno', topic: 'nrf24-servo',
  desc: 'A joystick on one Uno steers a servo on another over nRF24L01. Both values travel together in a small struct.' }, () => {
  const b = DUO('arduino_uno', 'arduino_uno', 420);
  for (const [m, x] of [['tx', 100], ['rx', 100 + b.gap]]) {
    const N = 'nrf' + m;
    b.at(N, 'nrf24l01', x + 80, 200);
    b.ws(`${N}:GND>${m}:GND ${m}:3V3>${N}:VCC ${m}:D9>${N}:CE ${m}:D8>${N}:CSN ${m}:D13>${N}:SCK ${m}:D11>${N}:MOSI ${m}:D12>${N}:MISO`);
  }
  b.at('joy', 'joystick', 200, 560, {}, { x: 0.8, y: 0.5 }).ws('joy:GND>tx:GND tx:5V>joy:VCC joy:VRX>tx:A0 joy:VRY>tx:A1 joy:SW>tx:D2');
  b.at('sv', 'servo', 100 + b.gap + 140, 560).ws('rx:5V>sv:V+ sv:GND>rx:GND rx:D3>sv:SIG');
  b.code('tx', `
#include <SPI.h>
#include <RF24.h>
// Wireless joystick: transmitter. A struct groups the values into one
// packet (it must stay under 32 bytes).
struct Packet {
  int x;
  int y;
  bool pressed;
};
RF24 radio(9, 8);
const byte address[6] = "JOY01";
Packet p;

void setup() {
  pinMode(2, INPUT_PULLUP);
  radio.begin();
  radio.openWritingPipe(address);
  radio.stopListening();
}

void loop() {
  p.x = analogRead(A0);
  p.y = analogRead(A1);
  p.pressed = digitalRead(2) == LOW;
  radio.write(&p, sizeof(p));
  delay(20);
}
`);
  b.code('rx', `
#include <SPI.h>
#include <RF24.h>
#include <Servo.h>
// Wireless joystick: receiver. The same struct layout on both sides.
struct Packet {
  int x;
  int y;
  bool pressed;
};
RF24 radio(9, 8);
const byte address[6] = "JOY01";
Servo servo;
Packet p;

void setup() {
  Serial.begin(9600);
  servo.attach(3);
  radio.begin();
  radio.openReadingPipe(0, address);
  radio.startListening();
}

void loop() {
  if (radio.available()) {
    radio.read(&p, sizeof(p));
    int angle = map(p.x, 0, 1023, 0, 180);
    servo.write(angle);
    Serial.print("x="); Serial.print(p.x); Serial.print(" angle="); Serial.println(angle);
  }
}
`);
  return b.done();
});

/* ===================== ESP-NOW ===================== */

proj('espnow-button-led', { title: 'ESP-NOW wireless button', cat: 'Communication', board: 'esp32_devkit', topic: 'esp-now-led',
  desc: 'A button on one ESP32 lights an LED on another with ESP-NOW: no router and no pairing, just the other board\'s address (here: broadcast).' }, () => {
  const b = DUO('esp32_devkit', 'esp32_devkit');
  b.at('btn', 'button2', 180, 470).ws('tx:D4>btn:A btn:B>tx:GND');
  b.at('rled', 'resistor', 100 + b.gap + 120, 470, { r: '220' }).at('dled', 'led', 100 + b.gap + 160, 470, { color: 'yellow' }).ws('rx:D26>rled:A rled:B>dled:A dled:K>rx:GND');
  b.code('tx', `
#include <esp_now.h>
#include <WiFi.h>
// ESP-NOW sender. FF:FF:FF:FF:FF:FF is the broadcast address: every
// ESP-NOW board nearby receives it. Use the receiver's MAC to target one.
uint8_t receiver[] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};

typedef struct {
  bool pressed;
  int presses;
} Message;
Message msg;
esp_now_peer_info_t peer;
int lastBtn = HIGH;

void onSent(const uint8_t *mac, esp_now_send_status_t status) {
  Serial.println(status == ESP_NOW_SEND_SUCCESS ? "delivered" : "failed");
}

void setup() {
  Serial.begin(115200);
  pinMode(4, INPUT_PULLUP);
  WiFi.mode(WIFI_STA);
  Serial.print("My MAC: "); Serial.println(WiFi.macAddress());
  if (esp_now_init() != ESP_OK) { Serial.println("ESP-NOW init failed"); return; }
  esp_now_register_send_cb(onSent);
  memcpy(peer.peer_addr, receiver, 6);
  peer.channel = 0;
  peer.encrypt = false;
  esp_now_add_peer(&peer);
}

void loop() {
  int btn = digitalRead(4);
  if (btn != lastBtn) {
    msg.pressed = btn == LOW;
    if (msg.pressed) msg.presses++;
    esp_now_send(receiver, (uint8_t *) &msg, sizeof(msg));
  }
  lastBtn = btn;
  delay(20);
}
`);
  b.code('rx', `
#include <esp_now.h>
#include <WiFi.h>
// ESP-NOW receiver. The callback runs whenever a packet arrives; copy the
// bytes into the same struct the sender used.
typedef struct {
  bool pressed;
  int presses;
} Message;
Message msg;
const int LED = 26;

void onReceive(const uint8_t *mac, const uint8_t *data, int len) {
  memcpy(&msg, data, sizeof(msg));
  digitalWrite(LED, msg.pressed);
  Serial.printf("pressed=%d total=%d\\n", msg.pressed, msg.presses);
}

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  WiFi.mode(WIFI_STA);
  esp_now_init();
  esp_now_register_recv_cb(esp_now_recv_cb_t(onReceive));
}

void loop() {
  delay(100);
}
`);
  return b.done();
});

proj('espnow-weather', { title: 'ESP-NOW weather link', cat: 'Communication', level: 'Intermediate', board: 'esp32_devkit', topic: 'esp-now-dht',
  desc: 'An outdoor ESP32 reads a DHT22 and sends temperature and humidity every five seconds; the indoor one shows them on an LCD with the time since the last reading.' }, () => {
  const b = DUO('esp32_devkit', 'esp32_devkit');
  b.at('dht', 'dht22', 160, 470, {}, { t: 12.5, h: 71 }).at('rpu', 'resistor', 210, 470, { r: '10k' });
  b.ws('tx:3V3>dht:VCC dht:GND>tx:GND dht:DATA>tx:D4 tx:3V3>rpu:A rpu:B>tx:D4');
  b.at('lcd', 'lcd_i2c', 100 + b.gap + 20, 220).ws('rx:VIN>lcd:VCC lcd:GND>rx:GND rx:D21>lcd:SDA rx:D22>lcd:SCL');
  b.code('tx', `
#include <esp_now.h>
#include <WiFi.h>
#include <DHT.h>
// Outdoor unit: reads the DHT22 and broadcasts a struct.
uint8_t indoor[] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};
struct Reading {
  float temp;
  float hum;
  int count;
};
Reading r;
DHT dht(4, DHT22);
esp_now_peer_info_t peer;

void setup() {
  Serial.begin(115200);
  dht.begin();
  WiFi.mode(WIFI_STA);
  esp_now_init();
  memcpy(peer.peer_addr, indoor, 6);
  esp_now_add_peer(&peer);
}

void loop() {
  r.temp = dht.readTemperature();
  r.hum = dht.readHumidity();
  r.count++;
  esp_now_send(indoor, (uint8_t *) &r, sizeof(r));
  Serial.printf("Sent %.1f C %.0f%%\\n", r.temp, r.hum);
  delay(5000);
}
`);
  b.code('rx', `
#include <esp_now.h>
#include <WiFi.h>
#include <LiquidCrystal_I2C.h>
// Indoor unit: shows the latest reading and how old it is.
struct Reading {
  float temp;
  float hum;
  int count;
};
Reading r;
LiquidCrystal_I2C lcd(0x27, 16, 2);
unsigned long lastRx = 0;
bool got = false;

void onReceive(const uint8_t *mac, const uint8_t *data, int len) {
  memcpy(&r, data, sizeof(r));
  lastRx = millis();
  got = true;
}

void setup() {
  lcd.init(); lcd.backlight();
  lcd.print("Waiting...");
  WiFi.mode(WIFI_STA);
  esp_now_init();
  esp_now_register_recv_cb(esp_now_recv_cb_t(onReceive));
}

void loop() {
  if (got) {
    char line[17];
    sprintf(line, "Out %5.1fC %3.0f%%", r.temp, r.hum);
    lcd.setCursor(0, 0); lcd.print(line);
    sprintf(line, "%lus ago  #%d   ", (millis() - lastRx) / 1000, r.count);
    lcd.setCursor(0, 1); lcd.print(line);
  }
  delay(500);
}
`);
  return b.done();
});

/* ===================== Colour TFT ===================== */

proj('tft-hello', { title: 'Colour TFT basics', cat: 'Displays', board: 'esp32_devkit', topic: 'ili9341-hello',
  desc: 'Text sizes, colours and shapes on a 2.8" ILI9341 screen with the Adafruit library, redrawn with a new accent colour every two seconds.' }, () => {
  const b = PB('esp32_devkit');
  b.add('tft', 'tft_ili9341').ws('mcu:3V3>tft:VCC tft:GND>mcu:GND mcu:D15>tft:CS mcu:D4>tft:RESET mcu:D2>tft:DC mcu:D23>tft:MOSI mcu:D18>tft:SCK mcu:3V3>tft:LED mcu:D19>tft:MISO');
  b.code(`
#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ILI9341.h>
// Colour TFT basics. Colours are 16-bit "RGB565": 5 bits red, 6 green,
// 5 blue. color565(r, g, b) converts from the usual 0–255 values.
Adafruit_ILI9341 tft(15, 2, 4);     // CS, DC, RST (SPI: MOSI 23, SCK 18)
uint16_t accents[] = {ILI9341_RED, ILI9341_GREEN, ILI9341_CYAN, ILI9341_ORANGE, ILI9341_MAGENTA};
int k = 0;

void setup() {
  tft.begin();
  tft.setRotation(0);
}

void loop() {
  uint16_t a = accents[k++ % 5];
  tft.fillScreen(ILI9341_BLACK);
  tft.fillRect(0, 0, 240, 40, a);
  tft.setTextColor(ILI9341_BLACK); tft.setTextSize(3);
  tft.setCursor(12, 10); tft.print("ESPSIM");
  tft.setTextColor(ILI9341_WHITE); tft.setTextSize(2);
  tft.setCursor(12, 60); tft.print("ILI9341 240x320");
  tft.drawRect(20, 100, 90, 60, a);
  tft.fillCircle(170, 130, 30, a);
  tft.fillTriangle(30, 280, 120, 190, 210, 280, tft.color565(90, 90, 255));
  tft.setTextSize(1); tft.setCursor(12, 300);
  tft.print("Accent colour "); tft.print(k % 5);
  delay(2000);
}
`);
  return b.done();
});

proj('tft-gauge', { title: 'Round gauge on a TFT', cat: 'Displays', level: 'Intermediate', board: 'esp32_devkit', topic: 'tft-gauge',
  desc: 'A potentiometer drives a needle gauge on a 240×240 ST7789 screen, drawn with TFT_eSPI. Only the needle is redrawn, so it moves smoothly.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pot', 'pot', {}, { pos: 0.4 }).ws('mcu:3V3>pot:L pot:W>mcu:D34 pot:R>mcu:GND');
  b.add('tft', 'tft_st7789').ws('tft:GND>mcu:GND mcu:3V3>tft:VCC mcu:D18>tft:SCL mcu:D23>tft:SDA mcu:D4>tft:RES mcu:D2>tft:DC mcu:3V3>tft:BLK');
  b.code(`
#include <TFT_eSPI.h>
// Round gauge. TFT_eSPI is configured in its User_Setup.h on real
// hardware (driver ST7789, 240×240, pins). Angles: 0 % at -135°,
// 100 % at +135°, measured from straight up.
TFT_eSPI tft = TFT_eSPI();
const int CX = 120, CY = 130, R = 90;
float lastA = 0;

void needle(float deg, uint16_t color) {
  float a = (deg - 90) * DEG_TO_RAD;
  tft.drawLine(CX, CY, CX + cos(a) * (R - 12), CY + sin(a) * (R - 12), color);
  tft.drawLine(CX + 1, CY, CX + 1 + cos(a) * (R - 12), CY + sin(a) * (R - 12), color);
}

void setup() {
  tft.init();
  tft.fillScreen(TFT_BLACK);
  tft.drawCircle(CX, CY, R, TFT_DARKGREY);
  for (int p = 0; p <= 100; p += 10) {       // tick marks every 10 %
    float a = (-135 + p * 2.7 - 90) * DEG_TO_RAD;
    tft.drawLine(CX + cos(a) * (R - 8), CY + sin(a) * (R - 8), CX + cos(a) * R, CY + sin(a) * R, p >= 80 ? TFT_RED : TFT_WHITE);
  }
  tft.setTextDatum(MC_DATUM);
}

void loop() {
  int pct = analogRead(34) * 100 / 4095;
  float deg = -135 + pct * 2.7;
  if (abs(deg - lastA) > 0.5) {
    needle(lastA, TFT_BLACK);                // erase the old needle
    needle(deg, TFT_ORANGE);
    tft.fillCircle(CX, CY, 6, TFT_WHITE);
    lastA = deg;
    tft.setTextColor(TFT_WHITE, TFT_BLACK);
    tft.drawString(String(pct) + " %  ", CX, CY + 50, 4);
  }
  delay(30);
}
`);
  return b.done();
});

proj('tft-graph', { title: 'Live sensor graph', cat: 'Displays', board: 'esp32_devkit', topic: 'tft-graph',
  desc: 'The light level from an LDR is plotted across the ILI9341 screen, wrapping round when it reaches the right edge. Move the light slider to draw.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('ldr', 'ldr', {}, { lux: 300 }).add('rfix', 'resistor', { r: '10k' }));
  b.ws('mcu:3V3>ldr:A ldr:B>mcu:D34 mcu:D34>rfix:A rfix:B>mcu:GND');
  b.add('tft', 'tft_ili9341').ws('mcu:3V3>tft:VCC tft:GND>mcu:GND mcu:D15>tft:CS mcu:D4>tft:RESET mcu:D2>tft:DC mcu:D23>tft:MOSI mcu:D18>tft:SCK mcu:3V3>tft:LED mcu:D19>tft:MISO');
  b.code(`
#include <Adafruit_ILI9341.h>
// Live sensor graph in landscape (setRotation(1) → 320×240).
Adafruit_ILI9341 tft(15, 2, 4);
const int TOP = 30, H = 200;
int x = 0, lastY = -1;

void setup() {
  tft.begin();
  tft.setRotation(1);
  tft.fillScreen(ILI9341_BLACK);
  tft.setTextColor(ILI9341_WHITE); tft.setTextSize(2);
  tft.setCursor(4, 6); tft.print("Light level");
}

void loop() {
  int v = analogRead(34);
  int y = TOP + H - map(v, 0, 4095, 0, H);
  tft.drawFastVLine(x, TOP, H + 1, ILI9341_BLACK);   // clear this column
  if (x + 1 < 320) tft.drawFastVLine(x + 1, TOP, H + 1, ILI9341_DARKGREY);  // cursor line
  if (lastY >= 0 && x > 0) tft.drawLine(x - 1, lastY, x, y, ILI9341_GREEN);
  lastY = y;
  x = (x + 1) % 320;
  if (x == 0) lastY = -1;
  delay(40);
}
`);
  return b.done();
});

proj('tft-analog-clock', { title: 'Analog clock on a TFT', cat: 'Displays', level: 'Intermediate', board: 'esp32_devkit', topic: 'tft-clock',
  desc: 'A DS3231 keeps time and a 240×240 screen shows a clock face with hour, minute and second hands.' }, () => {
  const b = PB('esp32_devkit');
  b.add('rtc', 'ds3231').ws('mcu:3V3>rtc:VCC rtc:GND>mcu:GND mcu:D21>rtc:SDA mcu:D22>rtc:SCL');
  b.add('tft', 'tft_st7789').ws('tft:GND>mcu:GND mcu:3V3>tft:VCC mcu:D18>tft:SCL mcu:D23>tft:SDA mcu:D4>tft:RES mcu:D2>tft:DC mcu:3V3>tft:BLK');
  b.code(`
#include <RTClib.h>
#include <Adafruit_ST7789.h>
// Analog clock. Each hand is a line from the centre; its angle is
// (fraction of a turn) × 360°, measured clockwise from 12 o'clock.
RTC_DS3231 rtc;
Adafruit_ST7789 tft(-1, 2, 4);      // no CS pin on this module
const int C = 120;
int lastS = -1;

void hand(float turns, int len, uint16_t color) {
  float a = turns * TWO_PI - HALF_PI;
  tft.drawLine(C, C, C + cos(a) * len, C + sin(a) * len, color);
}

void face() {
  tft.fillCircle(C, C, 112, ST77XX_BLACK);
  tft.drawCircle(C, C, 112, ST77XX_WHITE);
  for (int i = 0; i < 12; i++) {
    float a = i * 30 * DEG_TO_RAD;
    tft.fillCircle(C + sin(a) * 100, C - cos(a) * 100, i % 3 == 0 ? 4 : 2, ST77XX_WHITE);
  }
}

void setup() {
  rtc.begin();
  tft.init(240, 240);
  tft.fillScreen(ST77XX_BLACK);
}

void loop() {
  DateTime t = rtc.now();
  if (t.second() != lastS) {
    lastS = t.second();
    face();
    hand((t.hour() % 12 + t.minute() / 60.0) / 12.0, 55, ST77XX_WHITE);
    hand((t.minute() + t.second() / 60.0) / 60.0, 85, ST77XX_CYAN);
    hand(t.second() / 60.0, 95, ST77XX_RED);
    tft.fillCircle(C, C, 4, ST77XX_RED);
  }
  delay(50);
}
`);
  return b.done();
});

proj('tft-snake', { title: 'Snake on a TFT', cat: 'Games', level: 'Intermediate', board: 'esp32_devkit', topic: 'tft-snake',
  desc: 'Steer a snake with the joystick on a 240×240 screen. Eat the red food to grow; hitting a wall or yourself starts over.' }, () => {
  const b = PB('esp32_devkit');
  b.add('joy', 'joystick').ws('joy:GND>mcu:GND mcu:3V3>joy:VCC joy:VRX>mcu:D34 joy:VRY>mcu:D35 joy:SW>mcu:D27');
  b.add('tft', 'tft_st7789').ws('tft:GND>mcu:GND mcu:3V3>tft:VCC mcu:D18>tft:SCL mcu:D23>tft:SDA mcu:D4>tft:RES mcu:D2>tft:DC mcu:3V3>tft:BLK');
  b.code(`
#include <Adafruit_ST7789.h>
// Snake on a 24×24 grid of 10-pixel cells. The body is stored as two
// arrays of coordinates; the head is index 0.
Adafruit_ST7789 tft(-1, 2, 4);
const int N = 24, CELL = 10, MAXLEN = 100;
int sx[MAXLEN], sy[MAXLEN], len = 3;
int dx = 1, dy = 0, fx = 15, fy = 12, score = 0;

void cell(int x, int y, uint16_t c) { tft.fillRect(x * CELL, y * CELL, CELL - 1, CELL - 1, c); }

void restart() {
  tft.fillScreen(ST77XX_BLACK);
  len = 3; dx = 1; dy = 0; score = 0;
  for (int i = 0; i < len; i++) { sx[i] = 10 - i; sy[i] = 12; }
  cell(fx, fy, ST77XX_RED);
}

void setup() {
  Serial.begin(115200);
  tft.init(240, 240);
  randomSeed(analogRead(32));
  restart();
}

void loop() {
  // joystick: centre ≈ 2048; only turn, never reverse onto yourself
  int jx = analogRead(34), jy = analogRead(35);
  if (jx < 1000 && dx == 0) { dx = -1; dy = 0; }
  else if (jx > 3000 && dx == 0) { dx = 1; dy = 0; }
  else if (jy < 1000 && dy == 0) { dx = 0; dy = -1; }
  else if (jy > 3000 && dy == 0) { dx = 0; dy = 1; }

  int nx = sx[0] + dx, ny = sy[0] + dy;
  bool dead = nx < 0 || ny < 0 || nx >= N || ny >= N;
  for (int i = 0; i < len && !dead; i++) if (sx[i] == nx && sy[i] == ny) dead = true;
  if (dead) { Serial.printf("Game over, score %d\\n", score); delay(800); restart(); return; }

  bool ate = nx == fx && ny == fy;
  if (!ate) cell(sx[len - 1], sy[len - 1], ST77XX_BLACK);   // erase the tail
  else if (len < MAXLEN) { len++; score++; }
  for (int i = len - 1; i > 0; i--) { sx[i] = sx[i - 1]; sy[i] = sy[i - 1]; }
  sx[0] = nx; sy[0] = ny;
  cell(nx, ny, ST77XX_GREEN);
  if (ate) { fx = random(N); fy = random(N); cell(fx, fy, ST77XX_RED); }
  delay(150);
}
`);
  return b.done();
});

proj('tft-weather', { title: 'Colour weather panel', cat: 'Displays', board: 'esp32_devkit', topic: 'tft-weather-station',
  desc: 'Temperature, pressure and humidity from a BMP280 and DHT22 in large coloured numbers on the ILI9341. The temperature colour changes from blue to red.' }, () => {
  const b = PB('esp32_devkit');
  b.add('bmp', 'bmp280').ws('mcu:3V3>bmp:VCC bmp:GND>mcu:GND mcu:D22>bmp:SCL mcu:D21>bmp:SDA');
  b.group(() => b.add('dht', 'dht22', {}, { t: 26, h: 55 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D27 mcu:3V3>rpu:A rpu:B>dht:DATA'));
  b.add('tft', 'tft_ili9341').ws('mcu:3V3>tft:VCC tft:GND>mcu:GND mcu:D15>tft:CS mcu:D4>tft:RESET mcu:D2>tft:DC mcu:D23>tft:MOSI mcu:D18>tft:SCK mcu:3V3>tft:LED mcu:D19>tft:MISO');
  b.code(`
#include <Adafruit_BMP280.h>
#include <DHT.h>
#include <Adafruit_ILI9341.h>
// Colour weather panel.
Adafruit_BMP280 bmp;
DHT dht(27, DHT22);
Adafruit_ILI9341 tft(15, 2, 4);

// Blue at 10 °C, red at 35 °C, mixed in between.
uint16_t tempColour(float t) {
  int k = constrain(map((int)t, 10, 35, 0, 255), 0, 255);
  return tft.color565(k, 60, 255 - k);
}

void row(int y, const char* label, String value, uint16_t c) {
  tft.fillRect(0, y, 240, 90, ILI9341_BLACK);
  tft.setTextColor(ILI9341_LIGHTGREY); tft.setTextSize(2); tft.setCursor(10, y + 6); tft.print(label);
  tft.setTextColor(c); tft.setTextSize(5); tft.setCursor(10, y + 34); tft.print(value);
}

void setup() {
  bmp.begin(0x76);
  dht.begin();
  tft.begin();
  tft.fillScreen(ILI9341_BLACK);
}

void loop() {
  float t = bmp.readTemperature();
  float p = bmp.readPressure() / 100.0;
  float h = dht.readHumidity();
  row(0, "Temperature", String(t, 1) + "C", tempColour(t));
  row(105, "Pressure hPa", String(p, 0), ILI9341_YELLOW);
  row(210, "Humidity", String(h, 0) + "%", ILI9341_CYAN);
  delay(2000);
}
`);
  return b.done();
});

/* ===================== NodeMCU ESP8266 ===================== */

proj('esp8266-blink', { title: 'NodeMCU blink', cat: 'ESP8266', board: 'esp8266_nodemcu', topic: 'esp8266-blink',
  desc: 'The first sketch on a NodeMCU: blink the blue LED on the module. It is wired "active low", so writing LOW turns it on.' }, () => {
  const b = PB('esp8266_nodemcu');
  b.led('d1', 'D5', 'red');
  b.code(`
// NodeMCU blink. LED_BUILTIN is GPIO2 (pin D4), active LOW on this board.
// An external LED on D5 (GPIO14) blinks the opposite way.
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  pinMode(D5, OUTPUT);
  Serial.begin(115200);
}

void loop() {
  digitalWrite(LED_BUILTIN, LOW);   // on
  digitalWrite(D5, LOW);
  delay(500);
  digitalWrite(LED_BUILTIN, HIGH);  // off
  digitalWrite(D5, HIGH);
  delay(500);
}
`);
  return b.done();
});

proj('esp8266-web-led', { title: 'NodeMCU web switch', cat: 'ESP8266', level: 'Intermediate', board: 'esp8266_nodemcu', topic: 'esp8266-webserver',
  desc: 'The NodeMCU joins Wi-Fi and serves a page with On and Off links for an LED. Open the board\'s address in the built-in browser panel.' }, () => {
  const b = PB('esp8266_nodemcu');
  b.led('d1', 'D1', 'green');
  b.code(`
#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
// NodeMCU web switch. server.on() links a path to a function; the
// function sends the reply.
const char* SSID = "ESPSIM-WiFi";
const char* PASS = "";
ESP8266WebServer server(80);
bool on = false;

void page() {
  String html = "<h1>NodeMCU</h1><p>LED is ";
  html += on ? "ON" : "OFF";
  html += "</p><a href='/on'>On</a> <a href='/off'>Off</a>";
  server.send(200, "text/html", html);
}

void setup() {
  Serial.begin(115200);
  pinMode(D1, OUTPUT);
  WiFi.begin(SSID, PASS);
  while (WiFi.status() != WL_CONNECTED) { delay(250); Serial.print("."); }
  Serial.print("\\nOpen http://"); Serial.println(WiFi.localIP());
  server.on("/", page);
  server.on("/on", []() { on = true; digitalWrite(D1, HIGH); page(); });
  server.on("/off", []() { on = false; digitalWrite(D1, LOW); page(); });
  server.begin();
}

void loop() {
  server.handleClient();
}
`);
  return b.done();
});

proj('esp8266-dht-oled', { title: 'NodeMCU climate display', cat: 'ESP8266', board: 'esp8266_nodemcu', topic: 'esp8266-dht',
  desc: 'A DHT22 on D2 and an OLED on the NodeMCU\'s I²C pins (D2 is also SDA, so the DHT moves to D5). Shows temperature, humidity and heat index.' }, () => {
  const b = PB('esp8266_nodemcu');
  b.group(() => b.add('dht', 'dht22', {}, { t: 29, h: 66 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D5 mcu:3V3>rpu:A rpu:B>dht:DATA'));
  b.add('oled', 'oled').ws('mcu:3V3_2>oled:VCC oled:GND>mcu:GND_2 mcu:D1>oled:SCL mcu:D2>oled:SDA');
  b.code(`
#include <DHT.h>
#include <Adafruit_SSD1306.h>
// NodeMCU climate display. The ESP8266's I²C pins are D1 (SCL) and
// D2 (SDA). The heat index is how warm it feels with the humidity.
DHT dht(D5, DHT22);
Adafruit_SSD1306 display(128, 64, &Wire, -1);

void setup() {
  dht.begin();
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.setTextColor(SSD1306_WHITE);
}

void loop() {
  float t = dht.readTemperature(), h = dht.readHumidity();
  float feels = dht.computeHeatIndex(t, h, false);
  display.clearDisplay();
  display.setTextSize(2); display.setCursor(0, 0);
  display.print(t, 1); display.println(" C");
  display.print(h, 0); display.println(" %");
  display.setTextSize(1); display.setCursor(0, 48);
  display.print("Feels like "); display.print(feels, 1); display.print(" C");
  display.display();
  delay(2000);
}
`);
  return b.done();
});

/* ===================== ESP32-S3 ===================== */

proj('s3-touch-lamp', { title: 'ESP32-S3 touch lamp', cat: 'ESP32', board: 'esp32_s3', topic: 'esp32s3-touch',
  desc: 'Touch the pad to step an LED through four brightness levels. The S3\'s touch pins read higher when touched, the opposite of the original ESP32.' }, () => {
  const b = PB('esp32_s3');
  b.add('pad', 'touch_pad').ws('mcu:GPIO4>pad:P');
  b.led('d1', 'GPIO5', 'yellow');
  b.code(`
// ESP32-S3 touch lamp. On the S3, touchRead() rises when a finger is on
// the pad (on the original ESP32 it falls). We compare with the value at
// start-up and step the brightness on each new touch.
const int PAD = 4, LED = 5;
const int LEVELS[] = {0, 40, 120, 255};
int level = 0, base = 0;
bool wasTouched = false;

void setup() {
  Serial.begin(115200);
  ledcAttach(LED, 5000, 8);
  base = touchRead(PAD);
  Serial.printf("Untouched reading %d\\n", base);
}

void loop() {
  int v = touchRead(PAD);
  bool touched = abs(v - base) > base / 3;
  if (touched && !wasTouched) {
    level = (level + 1) % 4;
    ledcWrite(LED, LEVELS[level]);
    Serial.printf("Level %d\\n", level);
  }
  wasTouched = touched;
  delay(30);
}
`);
  return b.done();
});

proj('s3-traffic', { title: 'ESP32-S3 traffic light', cat: 'ESP32', board: 'esp32_s3', topic: 'esp32s3-traffic-light',
  desc: 'A three-LED traffic light on the S3 with a pedestrian button that shortens the green phase.' }, () => {
  const b = PB('esp32_s3');
  b.led('dr', 'GPIO15', 'red').led('dy', 'GPIO16', 'yellow').led('dg', 'GPIO17', 'green');
  b.btn('btn', 'GPIO18');
  b.code(`
// ESP32-S3 traffic light. Green normally lasts 6 s; pressing the button
// cuts it short so pedestrians wait less.
const int RED = 15, YEL = 16, GRN = 17, BTN = 18;

void lights(int r, int y, int g) { digitalWrite(RED, r); digitalWrite(YEL, y); digitalWrite(GRN, g); }

void setup() {
  pinMode(RED, OUTPUT); pinMode(YEL, OUTPUT); pinMode(GRN, OUTPUT);
  pinMode(BTN, INPUT_PULLUP);
  Serial.begin(115200);
}

void loop() {
  lights(0, 0, 1);
  for (int t = 0; t < 60; t++) {               // up to 6 s of green
    if (digitalRead(BTN) == LOW && t > 10) { Serial.println("Button: changing early"); break; }
    delay(100);
  }
  lights(0, 1, 0); delay(1500);
  lights(1, 0, 0); delay(4000);
  lights(1, 1, 0); delay(1000);
}
`);
  return b.done();
});

/* ===================== Arduino Mega ===================== */

proj('mega-bar-16', { title: 'Mega 16-LED bar graph', cat: 'Arduino', board: 'arduino_mega', topic: 'mega-bargraph',
  desc: 'Sixteen LEDs on pins 22 to 37 show a knob\'s position as a bar. The Mega has enough pins to drive them all directly.' }, () => {
  const b = PB('arduino_mega');
  b.add('pot', 'pot', {}, { pos: 0.6 }).ws('mcu:5V>pot:L pot:W>mcu:A0 pot:R>mcu:GND_2');
  for (let i = 0; i < 16; i++) b.led('d' + i, 'D' + (22 + i), i < 10 ? 'green' : i < 13 ? 'yellow' : 'red', '330');
  b.code(`
// Mega 16-LED bar graph. map() turns 0–1023 into 0–16 lit LEDs.
const int FIRST = 22, COUNT = 16;

void setup() {
  for (int i = 0; i < COUNT; i++) pinMode(FIRST + i, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  int lit = map(analogRead(A0), 0, 1023, 0, COUNT);
  for (int i = 0; i < COUNT; i++) digitalWrite(FIRST + i, i < lit ? HIGH : LOW);
  Serial.println(lit);
  delay(50);
}
`);
  return b.done();
});

proj('mega-gps-serial1', { title: 'Mega GPS on Serial1', cat: 'Arduino', board: 'arduino_mega', topic: 'mega-gps',
  desc: 'The Mega has four hardware serial ports, so the GPS gets Serial1 (pins 19 and 18) and Serial stays free for the monitor.' }, () => {
  const b = PB('arduino_mega');
  b.add('gps', 'gps_neo6m', {}, { kmh: 12 }).ws('mcu:5V>gps:VCC gps:GND>mcu:GND gps:TX>mcu:D19 mcu:D18>gps:RX');
  b.code(`
#include <TinyGPSPlus.h>
// Mega GPS on Serial1: RX1 = pin 19, TX1 = pin 18. Hardware ports are
// more reliable than SoftwareSerial at higher speeds.
TinyGPSPlus gps;

void setup() {
  Serial.begin(9600);
  Serial1.begin(9600);
}

void loop() {
  while (Serial1.available()) gps.encode(Serial1.read());
  if (gps.location.isUpdated()) {
    Serial.print(gps.location.lat(), 6); Serial.print(", ");
    Serial.print(gps.location.lng(), 6); Serial.print("  ");
    Serial.print(gps.speed.kmph(), 1); Serial.println(" km/h");
  }
}
`);
  return b.done();
});

proj('mega-keypad-calc', { title: 'Mega keypad calculator', cat: 'Arduino', level: 'Intermediate', board: 'arduino_mega', topic: 'keypad-calculator',
  desc: 'A 4×4 keypad and LCD make a small calculator: A adds, B subtracts, C multiplies, D divides, # shows the result and * clears.' }, () => {
  const b = PB('arduino_mega');
  b.add('kp', 'keypad').ws('mcu:D22>kp:R1 mcu:D23>kp:R2 mcu:D24>kp:R3 mcu:D25>kp:R4 mcu:D26>kp:C1 mcu:D27>kp:C2 mcu:D28>kp:C3 mcu:D29>kp:C4');
  b.add('lcd', 'lcd_i2c').ws('mcu:5V>lcd:VCC lcd:GND>mcu:GND mcu:SDA>lcd:SDA mcu:SCL>lcd:SCL');
  b.code(`
#include <Keypad.h>
#include <LiquidCrystal_I2C.h>
// Mega keypad calculator with whole numbers.
const byte ROWS = 4, COLS = 4;
char keys[ROWS][COLS] = {
  {'1', '2', '3', 'A'},
  {'4', '5', '6', 'B'},
  {'7', '8', '9', 'C'},
  {'*', '0', '#', 'D'}
};
byte rowPins[ROWS] = {22, 23, 24, 25};
byte colPins[COLS] = {26, 27, 28, 29};
Keypad keypad = Keypad(makeKeymap(keys), rowPins, colPins, ROWS, COLS);
LiquidCrystal_I2C lcd(0x27, 16, 2);
long a = 0, b = 0;
char op = 0;

void show() {
  lcd.clear();
  lcd.print(a);
  if (op) { lcd.print(' '); lcd.print(op == 'A' ? '+' : op == 'B' ? '-' : op == 'C' ? 'x' : '/'); lcd.print(' '); lcd.print(b); }
}

void setup() {
  lcd.init(); lcd.backlight();
  show();
}

void loop() {
  char k = keypad.getKey();
  if (!k) return;
  if (k >= '0' && k <= '9') {
    if (op) b = b * 10 + (k - '0'); else a = a * 10 + (k - '0');
  } else if (k >= 'A' && k <= 'D') {
    op = k;
  } else if (k == '*') {
    a = 0; b = 0; op = 0;
  } else if (k == '#' && op) {
    long r = op == 'A' ? a + b : op == 'B' ? a - b : op == 'C' ? a * b : (b ? a / b : 0);
    lcd.clear(); lcd.print("= "); lcd.print(r);
    a = r; b = 0; op = 0;
    return;
  }
  show();
}
`);
  return b.done();
});
