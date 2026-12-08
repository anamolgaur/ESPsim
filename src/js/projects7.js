/* =====================================================================
 * ESPSIM — project library, batch 7: web requests, USB keyboard/mouse,
 * Leonardo, Pico W and Wemos D1 mini. Written for ESPSIM.
 *
 * HTTP projects call the "Web API (test server)" part by its host name
 * (api.example.com by default; example.com is reserved for examples, so
 * the sketches don't point at anyone's real service). On hardware put
 * your own server's address there.
 * ===================================================================== */

const WIFI_C = `const char* WIFI_NAME = "ESPSIM-Network";
const char* WIFI_PASS = "password";`;
const WIFI_WAIT = `  WiFi.begin(WIFI_NAME, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) delay(250);
  Serial.println("Wi-Fi connected");`;

/* ===================== HTTP (C++) ===================== */

proj('http-get-json', { title: 'Read JSON from a web API', cat: 'IoT', board: 'esp32_devkit', topic: 'http-get-json',
  desc: 'Every ten seconds the ESP32 fetches http://api.example.com/data, reads the temperature and humidity from the JSON with ArduinoJson and shows them on an OLED. Move the test server\'s sliders to change the answer.' }, () => {
  const b = PB('esp32_devkit');
  b.add('web', 'web_api');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <Adafruit_SSD1306.h>
${WIFI_C}
const char* URL = "http://api.example.com/data";

Adafruit_SSD1306 display(128, 64, &Wire, -1);

void show(const String& a, const String& b) {
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1); display.setCursor(0, 0); display.print("api.example.com");
  display.setTextSize(2); display.setCursor(0, 20); display.print(a);
  display.setCursor(0, 44); display.print(b);
  display.display();
}

void setup() {
  Serial.begin(115200);
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
${WIFI_WAIT}
}

void loop() {
  HTTPClient http;
  http.begin(URL);
  int code = http.GET();                 // waits for the answer
  if (code == HTTP_CODE_OK) {
    String body = http.getString();
    Serial.println(body);
    JsonDocument doc;
    DeserializationError err = deserializeJson(doc, body);
    if (err) {
      Serial.print("JSON error: "); Serial.println(err.c_str());
    } else {
      float t = doc["temperature"];
      int h = doc["humidity"];
      show(String(t, 1) + " C", String(h) + " %");
    }
  } else {
    // negative codes are connection errors, e.g. -1 = connection refused
    Serial.printf("HTTP error %d %s\\n", code, http.errorToString(code).c_str());
  }
  http.end();
  delay(10000);
}
`);
  return b.done();
});

proj('http-post-sensor', { title: 'Post readings to a web API', cat: 'IoT', board: 'esp32_devkit', topic: 'http-post',
  desc: 'A potentiometer reading is sent as JSON with an HTTP POST every five seconds. The test server lists each request and what it received; the board prints the status code.' }, () => {
  const b = PB('esp32_devkit');
  b.add('web', 'web_api');
  b.add('pot', 'pot', {}, { pos: 0.35 }).ws('mcu:3V3>pot:L pot:W>mcu:D34 pot:R>mcu:GND');
  b.code(`#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
${WIFI_C}

void setup() {
  Serial.begin(115200);
${WIFI_WAIT}
}

void loop() {
  // build {"device":"knob-1","level":42}
  JsonDocument doc;
  doc["device"] = "knob-1";
  int level = analogRead(34) * 100 / 4095;
  doc["level"] = level;
  String body;
  serializeJson(doc, body);

  HTTPClient http;
  http.begin("http://api.example.com/readings");
  http.addHeader("Content-Type", "application/json");
  int code = http.POST(body);
  Serial.printf("POST %s -> %d\\n", body.c_str(), code);
  if (code > 0) Serial.println(http.getString());
  http.end();
  delay(5000);
}
`);
  return b.done();
});

proj('http-board-to-board', { title: 'One board asks another over HTTP', cat: 'IoT', level: 'Intermediate', board: 'esp32_devkit', topic: 'http-client-server',
  desc: 'The right ESP32 runs a web server with a DHT22 on /temp. The left one asks http://rx.local/temp every three seconds and lights a red LED when it is warmer than 25 °C.' }, () => {
  const b = DUO('esp32_devkit', 'esp32_devkit');
  b.at('rled', 'resistor', 160, 470, { r: '220' }).at('dled', 'led', 200, 470, { color: 'red' }).ws('tx:D26>rled:A rled:B>dled:A dled:K>tx:GND');
  b.at('dht', 'dht22', 100 + b.gap + 140, 470, {}, { t: 23.5, h: 50 }).at('rpu', 'resistor', 100 + b.gap + 190, 470, { r: '10k' })
    .ws('rx:3V3>dht:VCC dht:GND>rx:GND dht:DATA>rx:D4 rx:3V3>rpu:A rpu:B>dht:DATA');
  b.code('tx', `#include <WiFi.h>
#include <HTTPClient.h>
// Client board. In ESPSIM a board is reached as <its id>.local; on a
// real network use the server board's IP address or its mDNS name.
${WIFI_C}
const int LED = 26;

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
${WIFI_WAIT}
}

void loop() {
  HTTPClient http;
  http.begin("http://rx.local/temp");
  int code = http.GET();
  if (code == 200) {
    float t = http.getString().toFloat();
    Serial.printf("remote: %.1f C\\n", t);
    digitalWrite(LED, t > 25.0);
  } else {
    Serial.printf("no answer (%d)\\n", code);
  }
  http.end();
  delay(3000);
}
`);
  b.code('rx', `#include <WiFi.h>
#include <WebServer.h>
#include <DHT.h>
// Server board: answers GET /temp with the temperature as plain text.
${WIFI_C}
WebServer server(80);
DHT dht(4, DHT22);

void setup() {
  Serial.begin(115200);
  dht.begin();
${WIFI_WAIT}
  server.on("/temp", []() {
    server.send(200, "text/plain", String(dht.readTemperature(), 1));
  });
  server.begin();
}

void loop() {
  server.handleClient();
  delay(2);
}
`);
  return b.done();
});

proj('ota-blink', { title: 'Blink with over-the-air updates', cat: 'ESP32', board: 'esp32_devkit', topic: 'arduino-ota',
  desc: 'The starting point for any sketch you want to update over Wi-Fi: ArduinoOTA set up with a host name and progress messages, plus a blink. ArduinoOTA.handle() must run often in loop().' }, () => {
  const b = PB('esp32_devkit');
  b.led('d1', 'D26', 'green');
  b.code(`#include <WiFi.h>
#include <ArduinoOTA.h>
// After the first upload by USB, the Arduino IDE shows "espsim-blink"
// under Tools > Port > Network ports, and later uploads go over Wi-Fi.
// Set a password on anything that stays on a shared network.
${WIFI_C}
const int LED = 26;
unsigned long last = 0;

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
${WIFI_WAIT}
  ArduinoOTA.setHostname("espsim-blink");
  ArduinoOTA.setPassword("change-me");
  ArduinoOTA.onStart([]() { Serial.println("OTA start"); });
  ArduinoOTA.onEnd([]() { Serial.println("OTA done, restarting"); });
  ArduinoOTA.onProgress([](unsigned int done, unsigned int total) {
    Serial.printf("%u%%\\r", done * 100 / total);
  });
  ArduinoOTA.begin();
}

void loop() {
  ArduinoOTA.handle();              // listens for an upload
  // millis() blink, so handle() is never held up by delay()
  if (millis() - last >= 500) {
    last = millis();
    digitalWrite(LED, !digitalRead(LED));
  }
}
`);
  return b.done();
});

/* ===================== HTTP (MicroPython) ===================== */

mpy('mpy-http-get', { title: 'MicroPython web API reader', board: 'esp32_devkit', topic: 'micropython-urequests',
  desc: 'urequests fetches JSON from the test server every five seconds and prints the values; a second request reads the time from /time.' }, () => {
  const b = PB('esp32_devkit');
  b.add('web', 'web_api');
  b.code(`
# urequests: an HTTP client for MicroPython.
import network, time, urequests

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect("ESPSIM-Network", "password")
while not wlan.isconnected():
    time.sleep_ms(200)

r = urequests.get("http://api.example.com/time")
print("server time:", r.json()["iso"])
r.close()

while True:
    try:
        r = urequests.get("http://api.example.com/data")
        if r.status_code == 200:
            data = r.json()
            print("temperature", data["temperature"], "humidity", data["humidity"])
        else:
            print("HTTP", r.status_code)
        r.close()                 # free the socket: important on small boards
    except OSError as e:
        print("request failed:", e)
    time.sleep(5)
`);
  return b.done();
});

/* ===================== Pico W ===================== */

mpy('mpy-picow-blink', { title: 'Pico W blink', board: 'pico_w', topic: 'pico-w-blink',
  desc: 'On the Pico W the green LED is wired to the radio chip, not to GP25, so it is reached as Pin("LED").' }, () => {
  const b = PB('pico_w');
  b.code(`
# Pico W blink. Pin("LED") works on the Pico and the Pico W alike.
from machine import Pin
import time

led = Pin("LED", Pin.OUT)
while True:
    led.toggle()
    time.sleep(0.5)
`);
  return b.done();
});

mpy('mpy-picow-web', { title: 'Pico W web switch', board: 'pico_w', topic: 'pico-w-webserver',
  desc: 'A small web page served by the Pico W with buttons that switch an LED on GP15. Open the Browser tab once it has joined Wi-Fi.' }, () => {
  const b = PB('pico_w');
  b.led('d1', 'GP15', 'yellow');
  b.code(`
# Pico W web switch with a plain socket server.
import network, socket, time
from machine import Pin

led = Pin(15, Pin.OUT)
wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect("ESPSIM-Network", "password")
while not wlan.isconnected():
    time.sleep_ms(200)
print("open http://" + wlan.ifconfig()[0])

PAGE = """<!DOCTYPE html><html><body style="font-family:sans-serif">
<h1>Pico W</h1><p>LED is {}</p>
<a href="/?led=on"><button>On</button></a> <a href="/?led=off"><button>Off</button></a>
</body></html>"""

s = socket.socket()
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("0.0.0.0", 80))
s.listen(1)
while True:
    conn, addr = s.accept()
    request = conn.recv(1024).decode()
    if "led=on" in request:
        led.on()
    elif "led=off" in request:
        led.off()
    conn.send("HTTP/1.0 200 OK\\r\\nContent-Type: text/html\\r\\n\\r\\n")
    conn.send(PAGE.format("on" if led.value() else "off"))
    conn.close()
`);
  return b.done();
});

mpy('mpy-picow-mqtt', { title: 'Pico W MQTT thermometer', board: 'pico_w', topic: 'pico-w-mqtt',
  desc: 'The RP2040\'s own temperature sensor (ADC 4) published every five seconds with umqtt.simple. The dashboard\'s ON and OFF buttons switch the LED.' }, () => {
  const b = PB('pico_w');
  b.add('dash', 'mqtt_dash', { topic: 'espsim/picow/led', sub: 'espsim/picow/#' });
  b.code(`
# Pico W thermometer over MQTT.
import network, time
from machine import Pin, ADC
from umqtt.simple import MQTTClient

led = Pin("LED", Pin.OUT)
sensor = ADC(4)                 # internal temperature sensor

def chip_temp():
    volts = sensor.read_u16() * 3.3 / 65535
    return 27 - (volts - 0.706) / 0.001721   # from the RP2040 datasheet

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect("ESPSIM-Network", "password")
while not wlan.isconnected():
    time.sleep_ms(200)

def on_msg(topic, msg):
    led.value(msg == b"ON")

client = MQTTClient("espsim-picow", "broker.local")
client.set_callback(on_msg)
client.connect()
client.subscribe(b"espsim/picow/led")

last = 0
while True:
    client.check_msg()
    if time.ticks_diff(time.ticks_ms(), last) > 5000:
        last = time.ticks_ms()
        t = "{:.1f}".format(chip_temp())
        client.publish(b"espsim/picow/temp", t)
        print("published", t)
    time.sleep_ms(50)
`);
  return b.done();
});

mpy('mpy-picow-ble', { title: 'Pico W Bluetooth switch', board: 'pico_w', topic: 'pico-w-bluetooth',
  desc: 'The same BLE peripheral helper as on the ESP32, on the Pico W: the phone writes 1 or 0 to switch the LED.' }, () => {
  const b = PB('pico_w');
  b.add('phone', 'ble_phone');
  b.code(`
# Pico W BLE switch (copy ble_advertising.py and ble_simple_peripheral.py
# to the board from MicroPython's examples/bluetooth folder).
import bluetooth, time
from machine import Pin
from ble_simple_peripheral import BLESimplePeripheral

led = Pin("LED", Pin.OUT)
uart = BLESimplePeripheral(bluetooth.BLE(), name="PicoW-ESPSIM")

def on_rx(data):
    if data == b"1":
        led.on()
    elif data == b"0":
        led.off()
    uart.send(b"on" if led.value() else b"off")

uart.on_write(on_rx)
while True:
    time.sleep_ms(100)
`);
  return b.done();
});

/* ===================== Wemos D1 mini ===================== */

proj('d1mini-blink', { title: 'D1 mini blink', cat: 'ESP8266', board: 'wemos_d1_mini', topic: 'd1-mini-blink',
  desc: 'The D1 mini\'s blue LED (D4, on when the pin is LOW) and an external LED on D5 blink in turn.' }, () => {
  const b = PB('wemos_d1_mini');
  b.led('d1', 'D5', 'red');
  b.code(`// D1 mini blink. LED_BUILTIN is D4 (GPIO2) and lights when LOW.
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  pinMode(D5, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, LOW);  digitalWrite(D5, LOW);  delay(400);
  digitalWrite(LED_BUILTIN, HIGH); digitalWrite(D5, HIGH); delay(400);
}
`);
  return b.done();
});

proj('d1mini-weather-web', { title: 'D1 mini weather page', cat: 'ESP8266', board: 'wemos_d1_mini', topic: 'd1-mini-dht-webserver',
  desc: 'A DHT22 on D2 and a web page that shows its readings and refreshes itself every five seconds. Open the Browser tab once Wi-Fi is up.' }, () => {
  const b = PB('wemos_d1_mini');
  b.group(() => b.add('dht', 'dht22', {}, { t: 19.5, h: 58 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D2 mcu:3V3>rpu:A rpu:B>dht:DATA'));
  b.code(`#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <DHT.h>
${WIFI_C}
ESP8266WebServer server(80);
DHT dht(D2, DHT22);

void page() {
  String h = "<!DOCTYPE html><html><head><meta http-equiv='refresh' content='5'>";
  h += "<style>body{font-family:sans-serif;background:#000;color:#eee;padding:16px}</style></head><body>";
  h += "<h2>Room</h2><p>Temperature " + String(dht.readTemperature(), 1) + " &deg;C</p>";
  h += "<p>Humidity " + String(dht.readHumidity(), 0) + " %</p></body></html>";
  server.send(200, "text/html", h);
}

void setup() {
  Serial.begin(115200);
  dht.begin();
${WIFI_WAIT}
  Serial.println(WiFi.localIP());
  server.on("/", page);
  server.begin();
}

void loop() {
  server.handleClient();
}
`);
  return b.done();
});

proj('d1mini-http-led', { title: 'D1 mini web API alarm', cat: 'ESP8266', board: 'wemos_d1_mini', topic: 'esp8266-http-client',
  desc: 'ESP8266HTTPClient polls the test server and lights an LED when {value} goes above 30. Slide the server\'s value up to trip it.' }, () => {
  const b = PB('wemos_d1_mini');
  b.add('web', 'web_api', { body1: '{value}' });
  b.led('d1', 'D6', 'red');
  b.code(`#include <ESP8266WiFi.h>
#include <ESP8266HTTPClient.h>
${WIFI_C}
WiFiClient net;

void setup() {
  Serial.begin(115200);
  pinMode(D6, OUTPUT);
${WIFI_WAIT}
}

void loop() {
  HTTPClient http;
  http.begin(net, "http://api.example.com/data");   // ESP8266 needs the client
  int code = http.GET();
  if (code == 200) {
    float v = http.getString().toFloat();
    digitalWrite(D6, v > 30);
    Serial.printf("value %.1f %s\\n", v, v > 30 ? "ALARM" : "ok");
  }
  http.end();
  delay(2000);
}
`);
  return b.done();
});

/* ===================== Leonardo (USB keyboard and mouse) ===================== */

proj('leonardo-keyboard', { title: 'USB keyboard button', cat: 'Arduino', board: 'arduino_leonardo', topic: 'leonardo-keyboard',
  desc: 'The Leonardo plugs in as a USB keyboard. Each press of the button types a line on the computer, with a counter.' }, () => {
  const b = PB('arduino_leonardo');
  b.add('pc', 'usb_pc');
  b.btn('btn', 'D4');
  b.code(`#include <Keyboard.h>
// The 32u4 has USB built in, so it can be a keyboard. Keep a way to stop
// it (here: only typing on a button press), or it can fill the screen.
const int BUTTON = 4;
int count = 0;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  Keyboard.begin();
}

void loop() {
  if (digitalRead(BUTTON) == LOW) {
    count++;
    Keyboard.print("Hello from the Leonardo #");
    Keyboard.println(count);
    while (digitalRead(BUTTON) == LOW) delay(10);   // one line per press
    delay(50);
  }
}
`);
  return b.done();
});

proj('leonardo-shortcuts', { title: 'Shortcut keypad', cat: 'Arduino', board: 'arduino_leonardo', topic: 'leonardo-macro-keys',
  desc: 'Three buttons send Ctrl+C, Ctrl+V and Ctrl+Z. Keyboard.press holds keys down together and releaseAll lets go, which is how any shortcut is sent.' }, () => {
  const b = PB('arduino_leonardo');
  b.add('pc', 'usb_pc');
  b.btn('b1', 'D4'); b.btn('b2', 'D5'); b.btn('b3', 'D6');
  b.code(`#include <Keyboard.h>
const int PINS[3] = {4, 5, 6};
const char KEYS[3] = {'c', 'v', 'z'};
bool was[3] = {false, false, false};

void setup() {
  for (int i = 0; i < 3; i++) pinMode(PINS[i], INPUT_PULLUP);
  Keyboard.begin();
}

void loop() {
  for (int i = 0; i < 3; i++) {
    bool down = digitalRead(PINS[i]) == LOW;
    if (down && !was[i]) {
      Keyboard.press(KEY_LEFT_CTRL);    // use KEY_LEFT_GUI for Cmd on a Mac
      Keyboard.press(KEYS[i]);
      delay(20);
      Keyboard.releaseAll();
    }
    was[i] = down;
  }
  delay(10);
}
`);
  return b.done();
});

proj('leonardo-joystick-mouse', { title: 'Joystick mouse', cat: 'Arduino', board: 'arduino_leonardo', topic: 'leonardo-mouse',
  desc: 'A thumb joystick moves the computer\'s pointer and its push switch clicks. The further you push, the faster it moves; a dead zone in the middle stops drift.' }, () => {
  const b = PB('arduino_leonardo');
  b.add('pc', 'usb_pc');
  b.add('joy', 'joystick').ws('mcu:5V>joy:VCC joy:GND>mcu:GND joy:VRX>mcu:A0 joy:VRY>mcu:A1 joy:SW>mcu:D7');
  b.code(`#include <Mouse.h>
const int SW = 7;
bool wasDown = false;

// 0..1023 → -8..8 pixels per step, 0 near the centre
int speed(int raw) {
  int d = raw - 512;
  if (abs(d) < 60) return 0;
  return d * 8 / 512;
}

void setup() {
  pinMode(SW, INPUT_PULLUP);
  Mouse.begin();
}

void loop() {
  int dx = speed(analogRead(A0));
  int dy = speed(analogRead(A1));
  if (dx || dy) Mouse.move(dx, dy, 0);
  bool down = digitalRead(SW) == LOW;
  if (down && !wasDown) Mouse.click(MOUSE_LEFT);
  wasDown = down;
  delay(15);
}
`);
  return b.done();
});
