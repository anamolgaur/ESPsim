/* =====================================================================
 * ESPSIM — project library, batch 6: MQTT, Bluetooth Low Energy, e-paper
 * ---------------------------------------------------------------------
 * MQTT projects use ESPSIM's built-in broker: the "MQTT dashboard"
 * tablet plays the part of a phone dashboard app, and several boards can
 * talk through the same broker. On hardware, change the broker address
 * to your own (a Mosquitto server on your network, for example).
 * BLE projects use the "Phone (BLE app)" part as the central.
 * E-paper projects use GxEPD2. Written for ESPSIM.
 * ===================================================================== */

TEMPLATE_CATS.splice(TEMPLATE_CATS.indexOf('Communication') + 1, 0, 'IoT');

// The Wi-Fi and broker lines every C++ MQTT sketch here starts with.
const MQTT_HEAD = `#include <WiFi.h>
#include <PubSubClient.h>
// Wi-Fi and broker. In ESPSIM any broker name reaches the built-in
// broker. On hardware use your own (for example a Mosquitto server on a
// Raspberry Pi at "192.168.1.10").
const char* WIFI_NAME = "ESPSIM-Network";
const char* WIFI_PASS = "password";
const char* BROKER = "broker.local";`;

// Connects (or re-connects) to the broker; returns when connected.
// The client id must be unique on the broker: a second client with the
// same id pushes the first one off.
const MQTT_RECONNECT = (id, subs) => `
void reconnect() {
  while (!mqtt.connected()) {
    Serial.print("Connecting to the broker... ");
    if (mqtt.connect("${id}")) {
      Serial.println("connected");
${subs.map(t => `      mqtt.subscribe("${t}");`).join('\n')}
    } else {
      Serial.print("failed, state ");
      Serial.println(mqtt.state());
      delay(2000);
    }
  }
}`;

const WIFI_SETUP = `  WiFi.begin(WIFI_NAME, WIFI_PASS);
  Serial.print("Wi-Fi");
  while (WiFi.status() != WL_CONNECTED) { delay(250); Serial.print("."); }
  Serial.println(" connected");`;

/* ===================== MQTT (C++) ===================== */

proj('mqtt-led', { title: 'MQTT light switch', cat: 'IoT', board: 'esp32_devkit', topic: 'mqtt-led',
  desc: 'The ESP32 subscribes to espsim/led. The dashboard\'s ON and OFF buttons switch the LED, and the board reports back on espsim/led/state.' }, () => {
  const b = PB('esp32_devkit');
  b.add('dash', 'mqtt_dash', { topic: 'espsim/led', sub: 'espsim/led/state' });
  b.led('d1', 'D26', 'yellow');
  b.code(`${MQTT_HEAD}

WiFiClient net;
PubSubClient mqtt(net);
const int LED = 26;

// Runs inside mqtt.loop() for every message on a subscribed topic.
// payload is raw bytes (not a C string), so build a String from length bytes.
void onMessage(char* topic, byte* payload, unsigned int length) {
  String msg = "";
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];
  Serial.print(topic); Serial.print(" -> "); Serial.println(msg);
  if (msg == "ON") digitalWrite(LED, HIGH);
  if (msg == "OFF") digitalWrite(LED, LOW);
  // retained, so a dashboard that opens later still sees the state
  mqtt.publish("espsim/led/state", digitalRead(LED) ? "on" : "off", true);
}
${MQTT_RECONNECT('espsim-led', ['espsim/led'])}

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
${WIFI_SETUP}
  mqtt.setServer(BROKER, 1883);
  mqtt.setCallback(onMessage);
}

void loop() {
  if (!mqtt.connected()) reconnect();
  mqtt.loop();        // keeps the connection alive and delivers messages
  delay(10);
}
`);
  return b.done();
});

proj('mqtt-dht', { title: 'MQTT room sensor', cat: 'IoT', board: 'esp32_devkit', topic: 'mqtt-dht22',
  desc: 'A DHT22 publishes temperature and humidity every five seconds to espsim/room/temperature and espsim/room/humidity. Change the sensor\'s sliders and watch the dashboard.' }, () => {
  const b = PB('esp32_devkit');
  b.add('dash', 'mqtt_dash', { sub: 'espsim/room/#' });
  b.group(() => b.add('dht', 'dht22', {}, { t: 21.5, h: 52 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D4 mcu:3V3>rpu:A rpu:B>dht:DATA'));
  b.code(`${MQTT_HEAD}
#include <DHT.h>

WiFiClient net;
PubSubClient mqtt(net);
DHT dht(4, DHT22);
unsigned long lastSend = 0;
${MQTT_RECONNECT('espsim-room', [])}

void setup() {
  Serial.begin(115200);
  dht.begin();
${WIFI_SETUP}
  mqtt.setServer(BROKER, 1883);
}

void loop() {
  if (!mqtt.connected()) reconnect();
  mqtt.loop();
  // millis() timing keeps loop() free to service the connection
  if (millis() - lastSend >= 5000) {
    lastSend = millis();
    float t = dht.readTemperature();
    float h = dht.readHumidity();
    if (isnan(t) || isnan(h)) { Serial.println("DHT22 read failed"); return; }
    char buf[12];
    dtostrf(t, 1, 1, buf);                    // 21.5 → "21.5"
    mqtt.publish("espsim/room/temperature", buf, true);
    dtostrf(h, 1, 0, buf);
    mqtt.publish("espsim/room/humidity", buf, true);
    Serial.printf("sent %.1f C, %.0f %%\\n", t, h);
  }
  delay(10);
}
`);
  return b.done();
});

proj('mqtt-dimmer', { title: 'MQTT dimmer', cat: 'IoT', board: 'esp32_devkit', topic: 'mqtt-pwm-dimmer',
  desc: 'The dashboard slider publishes 0 to 100 on espsim/level and the ESP32 sets the LED brightness with PWM. ON and OFF jump to full and dark.' }, () => {
  const b = PB('esp32_devkit');
  b.add('dash', 'mqtt_dash', { topic: 'espsim/level', slTopic: 'espsim/level', sub: 'espsim/level' });
  b.led('d1', 'D25', 'white');
  b.code(`${MQTT_HEAD}

WiFiClient net;
PubSubClient mqtt(net);
const int LED = 25;

void onMessage(char* topic, byte* payload, unsigned int length) {
  String msg = "";
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];
  int level;
  if (msg == "ON") level = 100;
  else if (msg == "OFF") level = 0;
  else level = constrain(msg.toInt(), 0, 100);
  // perceived brightness is roughly the square of the duty cycle
  int duty = (int)(255.0 * level * level / 10000.0);
  analogWrite(LED, duty);
  Serial.printf("level %d%% -> duty %d\\n", level, duty);
}
${MQTT_RECONNECT('espsim-dimmer', ['espsim/level'])}

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
${WIFI_SETUP}
  mqtt.setServer(BROKER, 1883);
  mqtt.setCallback(onMessage);
}

void loop() {
  if (!mqtt.connected()) reconnect();
  mqtt.loop();
  delay(5);
}
`);
  return b.done();
});

proj('mqtt-doorbell', { title: 'MQTT doorbell between two boards', cat: 'IoT', board: 'esp32_devkit', topic: 'mqtt-two-boards',
  desc: 'Two ESP32s that never talk directly: the left one publishes "ring" when its button is pressed, the right one subscribes and sounds its buzzer. The dashboard sees every message too.' }, () => {
  const b = DUO('esp32_devkit', 'esp32_devkit');
  b.at('btn', 'button2', 180, 470).ws('tx:D4>btn:A btn:B>tx:GND');
  b.at('bz', 'buzzer', 100 + b.gap + 140, 470, { kind: 'active' }).ws('rx:D25>bz:P bz:N>rx:GND');
  b.at('dash', 'mqtt_dash', 100 + b.gap / 2 + 40, 120, { sub: 'espsim/door/#' });
  b.code('tx', `${MQTT_HEAD}

// Board 1: the bell push at the door.
WiFiClient net;
PubSubClient mqtt(net);
const int BUTTON = 4;
bool wasDown = false;
${MQTT_RECONNECT('espsim-door-button', [])}

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON, INPUT_PULLUP);
${WIFI_SETUP}
  mqtt.setServer(BROKER, 1883);
}

void loop() {
  if (!mqtt.connected()) reconnect();
  mqtt.loop();
  bool down = digitalRead(BUTTON) == LOW;
  if (down && !wasDown) {                    // only on the press, not while held
    mqtt.publish("espsim/door/bell", "ring");
    Serial.println("ring sent");
  }
  wasDown = down;
  delay(20);
}
`);
  b.code('rx', `${MQTT_HEAD}

// Board 2: the chime indoors.
WiFiClient net;
PubSubClient mqtt(net);
const int BUZZER = 25;
unsigned long ringUntil = 0;

void onMessage(char* topic, byte* payload, unsigned int length) {
  String msg = "";
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];
  if (msg == "ring") {
    ringUntil = millis() + 800;
    mqtt.publish("espsim/door/chime", "ringing");
    Serial.println("Someone is at the door");
  }
}
${MQTT_RECONNECT('espsim-door-chime', ['espsim/door/bell'])}

void setup() {
  Serial.begin(115200);
  pinMode(BUZZER, OUTPUT);
${WIFI_SETUP}
  mqtt.setServer(BROKER, 1883);
  mqtt.setCallback(onMessage);
}

void loop() {
  if (!mqtt.connected()) reconnect();
  mqtt.loop();
  // two short tones while ringUntil is in the future
  unsigned long left = ringUntil > millis() ? ringUntil - millis() : 0;
  digitalWrite(BUZZER, left > 500 || (left > 0 && left < 300) ? HIGH : LOW);
  delay(10);
}
`);
  return b.done();
});

proj('mqtt-last-will', { title: 'MQTT online status with last will', cat: 'IoT', level: 'Intermediate', board: 'esp32_devkit', topic: 'mqtt-last-will',
  desc: 'The board publishes "online" (retained) when it connects and leaves a last will of "offline". Stop or reset the board and the broker publishes the will for it.' }, () => {
  const b = PB('esp32_devkit');
  b.add('dash', 'mqtt_dash', { sub: 'espsim/node1/#' });
  b.add('pot', 'pot', {}, { pos: 0.3 }).ws('mcu:3V3>pot:L pot:W>mcu:D34 pot:R>mcu:GND');
  b.code(`${MQTT_HEAD}

WiFiClient net;
PubSubClient mqtt(net);
const char* STATUS = "espsim/node1/status";
unsigned long last = 0;

void reconnect() {
  while (!mqtt.connected()) {
    // connect(id, willTopic, willQoS, willRetain, willMessage):
    // if this board vanishes without disconnecting, the broker publishes
    // "offline" on STATUS for it.
    if (mqtt.connect("espsim-node1", STATUS, 0, true, "offline")) {
      mqtt.publish(STATUS, "online", true);
      Serial.println("online");
    } else {
      delay(2000);
    }
  }
}

void setup() {
  Serial.begin(115200);
${WIFI_SETUP}
  mqtt.setServer(BROKER, 1883);
}

void loop() {
  if (!mqtt.connected()) reconnect();
  mqtt.loop();
  if (millis() - last >= 2000) {
    last = millis();
    int pct = analogRead(34) * 100 / 4095;
    mqtt.publish("espsim/node1/knob", String(pct).c_str());
  }
  delay(10);
}
`);
  return b.done();
});

proj('mqtt-motion', { title: 'MQTT motion alert', cat: 'IoT', board: 'esp32_devkit', topic: 'mqtt-pir',
  desc: 'A PIR sensor publishes "motion" and "clear" on espsim/hall/motion. Send "arm" or "disarm" from the dashboard (set its message) to switch the alerts on and off.' }, () => {
  const b = PB('esp32_devkit');
  b.add('dash', 'mqtt_dash', { topic: 'espsim/hall/mode', msg: 'disarm', sub: 'espsim/hall/#' });
  b.add('pir', 'pir').ws('mcu:VIN>pir:VCC pir:OUT>mcu:D27 pir:GND>mcu:GND');
  b.led('d1', 'D26', 'red');
  b.code(`${MQTT_HEAD}

WiFiClient net;
PubSubClient mqtt(net);
const int PIR = 27, LED = 26;
bool armed = true;
int lastState = LOW;

void onMessage(char* topic, byte* payload, unsigned int length) {
  String msg = "";
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];
  if (msg == "arm" || msg == "ON") armed = true;
  if (msg == "disarm" || msg == "OFF") armed = false;
  mqtt.publish("espsim/hall/armed", armed ? "yes" : "no", true);
}
${MQTT_RECONNECT('espsim-hall', ['espsim/hall/mode'])}

void setup() {
  Serial.begin(115200);
  pinMode(PIR, INPUT);
  pinMode(LED, OUTPUT);
${WIFI_SETUP}
  mqtt.setServer(BROKER, 1883);
  mqtt.setCallback(onMessage);
}

void loop() {
  if (!mqtt.connected()) reconnect();
  mqtt.loop();
  int s = digitalRead(PIR);
  digitalWrite(LED, armed && s);
  if (s != lastState) {                       // publish changes only
    lastState = s;
    if (armed) mqtt.publish("espsim/hall/motion", s ? "motion" : "clear");
    Serial.println(s ? "motion" : "clear");
  }
  delay(20);
}
`);
  return b.done();
});

proj('mqtt-esp8266-relay', { title: 'NodeMCU MQTT relay', cat: 'IoT', board: 'esp8266_nodemcu', topic: 'esp8266-mqtt',
  desc: 'The same MQTT switch on an ESP8266: a relay on D1 follows espsim/socket, with the state reported on espsim/socket/state.' }, () => {
  const b = PB('esp8266_nodemcu');
  b.add('dash', 'mqtt_dash', { topic: 'espsim/socket', sub: 'espsim/socket/state' });
  b.add('rel', 'relay').ws('mcu:VIN>rel:VCC rel:GND>mcu:GND mcu:D1>rel:IN');
  b.code(`#include <ESP8266WiFi.h>
#include <PubSubClient.h>
// The ESP8266 version uses ESP8266WiFi.h; the MQTT code is the same.
const char* WIFI_NAME = "ESPSIM-Network";
const char* WIFI_PASS = "password";
const char* BROKER = "broker.local";

WiFiClient net;
PubSubClient mqtt(net);
const int RELAY = D1;

void onMessage(char* topic, byte* payload, unsigned int length) {
  bool on = length >= 2 && payload[0] == 'O' && payload[1] == 'N';
  digitalWrite(RELAY, on ? HIGH : LOW);
  mqtt.publish("espsim/socket/state", on ? "on" : "off", true);
}
${MQTT_RECONNECT('espsim-socket', ['espsim/socket'])}

void setup() {
  Serial.begin(115200);
  pinMode(RELAY, OUTPUT);
${WIFI_SETUP}
  mqtt.setServer(BROKER, 1883);
  mqtt.setCallback(onMessage);
}

void loop() {
  if (!mqtt.connected()) reconnect();
  mqtt.loop();
  delay(10);
}
`);
  return b.done();
});

/* ===================== MQTT (MicroPython) ===================== */

mpy('mpy-mqtt-led', { title: 'MicroPython MQTT switch', board: 'esp32_devkit', topic: 'micropython-mqtt',
  desc: 'umqtt.simple on the ESP32: the dashboard\'s ON and OFF buttons switch the LED through espsim/led, and the board answers on espsim/led/state.' }, () => {
  const b = PB('esp32_devkit');
  b.add('dash', 'mqtt_dash', { topic: 'espsim/led', sub: 'espsim/led/state' });
  b.led('d1', 'D26', 'green');
  b.code(`
# MQTT switch with umqtt.simple (install it on a real board with
# mpremote mip install umqtt.simple).
import network, time
from machine import Pin
from umqtt.simple import MQTTClient

led = Pin(26, Pin.OUT)

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect("ESPSIM-Network", "password")
while not wlan.isconnected():
    time.sleep_ms(200)
print("Wi-Fi", wlan.ifconfig()[0])

# Topics and messages arrive as bytes, so compare with b"..."
def on_message(topic, msg):
    print(topic.decode(), msg.decode())
    if msg == b"ON":
        led.on()
    elif msg == b"OFF":
        led.off()
    client.publish(b"espsim/led/state", b"on" if led.value() else b"off", retain=True)

client = MQTTClient("espsim-mpy-led", "broker.local")
client.set_callback(on_message)
client.connect()
client.subscribe(b"espsim/led")
print("waiting for messages")

while True:
    client.check_msg()     # handles a waiting message, if there is one
    time.sleep_ms(20)
`);
  return b.done();
});

mpy('mpy-mqtt-sensor', { title: 'MicroPython MQTT sensor', board: 'esp32_devkit', topic: 'micropython-mqtt-publish',
  desc: 'A DHT22 reading published as JSON every five seconds to espsim/greenhouse, with a last will that says the node went offline.' }, () => {
  const b = PB('esp32_devkit');
  b.add('dash', 'mqtt_dash', { sub: 'espsim/greenhouse/#' });
  b.group(() => b.add('dht', 'dht22', {}, { t: 27.5, h: 64 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D4 mcu:3V3>rpu:A rpu:B>dht:DATA'));
  b.code(`
# Greenhouse node: DHT22 → MQTT as JSON.
import network, time, json, dht
from machine import Pin
from umqtt.simple import MQTTClient

sensor = dht.DHT22(Pin(4))
wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect("ESPSIM-Network", "password")
while not wlan.isconnected():
    time.sleep_ms(200)

client = MQTTClient("espsim-greenhouse", "broker.local", keepalive=30)
# If the node disappears, the broker publishes this for it.
client.set_last_will(b"espsim/greenhouse/status", b"offline", retain=True)
client.connect()
client.publish(b"espsim/greenhouse/status", b"online", retain=True)

while True:
    try:
        sensor.measure()
        data = {"t": sensor.temperature(), "h": sensor.humidity()}
        client.publish(b"espsim/greenhouse", json.dumps(data))
        print("sent", data)
    except OSError as e:
        print("sensor error", e)
    time.sleep(5)
`);
  return b.done();
});

/* ===================== Bluetooth Low Energy (C++) ===================== */

const BLE_UUIDS = `// UUIDs: make your own at uuidgenerator.net for a real product.
#define SERVICE_UUID "4fafc201-1fb5-459e-8fcc-c5c9c331914b"
#define CHAR_UUID    "beb5483e-36e1-4688-b7f5-ea07361b26a8"`;

proj('ble-led', { title: 'BLE LED switch', cat: 'Communication', board: 'esp32_devkit', topic: 'ble-led',
  desc: 'The ESP32 advertises as "ESPSIM-LED" with one writable characteristic. Press 1 or 0 in the phone app to switch the LED; callbacks report the connection.' }, () => {
  const b = PB('esp32_devkit');
  b.add('phone', 'ble_phone');
  b.led('d1', 'D26', 'blue');
  b.code(`#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
// BLE LED switch. The phone writes one character to the characteristic.
${BLE_UUIDS}

const int LED = 26;
BLEServer* server = NULL;

// The library calls these methods when things happen.
class ServerEvents : public BLEServerCallbacks {
  void onConnect(BLEServer* s) { Serial.println("Phone connected"); }
  void onDisconnect(BLEServer* s) {
    Serial.println("Phone disconnected");
    s->startAdvertising();          // advertising stops on connect: start it again
  }
};

class LedWrites : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* c) {
    String v = c->getValue();
    if (v == "1") digitalWrite(LED, HIGH);
    if (v == "0") digitalWrite(LED, LOW);
    Serial.print("written: "); Serial.println(v);
  }
};

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  BLEDevice::init("ESPSIM-LED");
  server = BLEDevice::createServer();
  server->setCallbacks(new ServerEvents());
  BLEService* service = server->createService(SERVICE_UUID);
  BLECharacteristic* ch = service->createCharacteristic(CHAR_UUID,
      BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_WRITE);
  ch->setCallbacks(new LedWrites());
  ch->setValue("0");
  service->start();
  BLEAdvertising* adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(SERVICE_UUID);
  BLEDevice::startAdvertising();
  Serial.println("Advertising as ESPSIM-LED");
}

void loop() {
  delay(100);
}
`);
  return b.done();
});

proj('ble-notify-pot', { title: 'BLE knob with notifications', cat: 'Communication', level: 'Intermediate', board: 'esp32_devkit', topic: 'ble-notify',
  desc: 'A potentiometer value sent to the phone by notification twice a second while a phone is connected. Drop the link with the phone\'s slider and the board starts advertising again.' }, () => {
  const b = PB('esp32_devkit');
  b.add('phone', 'ble_phone');
  b.add('pot', 'pot', {}, { pos: 0.6 }).ws('mcu:3V3>pot:L pot:W>mcu:D34 pot:R>mcu:GND');
  b.code(`#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
// Notifications: the board pushes new values; the phone doesn't ask.
${BLE_UUIDS}

BLECharacteristic* knob = NULL;
bool connected = false, wasConnected = false;
int lastPct = -1;

class ServerEvents : public BLEServerCallbacks {
  void onConnect(BLEServer* s) { connected = true; }
  void onDisconnect(BLEServer* s) { connected = false; }
};

void setup() {
  Serial.begin(115200);
  BLEDevice::init("ESPSIM-Knob");
  BLEServer* server = BLEDevice::createServer();
  server->setCallbacks(new ServerEvents());
  BLEService* service = server->createService(SERVICE_UUID);
  knob = service->createCharacteristic(CHAR_UUID,
      BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY);
  knob->addDescriptor(new BLE2902());     // lets the phone switch notifications on
  service->start();
  BLEDevice::getAdvertising()->addServiceUUID(SERVICE_UUID);
  BLEDevice::startAdvertising();
}

void loop() {
  if (connected) {
    int pct = analogRead(34) * 100 / 4095;
    if (pct != lastPct) {                    // only send changes
      lastPct = pct;
      knob->setValue(String(pct) + " %");
      knob->notify();
    }
  }
  // a phone left: wait a moment, then advertise again for the next one
  if (!connected && wasConnected) {
    delay(500);
    BLEDevice::startAdvertising();
    Serial.println("advertising again");
    lastPct = -1;
  }
  if (connected && !wasConnected) Serial.println("phone connected");
  wasConnected = connected;
  delay(500);
}
`);
  return b.done();
});

proj('ble-thermometer', { title: 'BLE thermometer', cat: 'Communication', board: 'esp32_devkit', topic: 'ble-temperature',
  desc: 'A DS18B20 temperature in a read-only characteristic. The phone app reads it once a second, so change the sensor\'s slider and the new value shows up.' }, () => {
  const b = PB('esp32_devkit');
  b.add('phone', 'ble_phone');
  b.group(() => b.add('ds', 'ds18b20', {}, { t: 19.25 }).add('rpu', 'resistor', { r: '4.7k' }).ws('mcu:3V3>ds:VDD ds:GND>mcu:GND ds:DQ>mcu:D4 mcu:3V3>rpu:A rpu:B>ds:DQ'));
  b.code(`#include <BLEDevice.h>
#include <BLEServer.h>
#include <OneWire.h>
#include <DallasTemperature.h>
// Read-only characteristic: the value is updated here, and the phone
// reads it when it wants. (Polling style: no callbacks needed.)
${BLE_UUIDS}

OneWire wire(4);
DallasTemperature sensors(&wire);
BLECharacteristic* temp = NULL;
BLEServer* server = NULL;
int lastCount = 0;

void setup() {
  Serial.begin(115200);
  sensors.begin();
  BLEDevice::init("ESPSIM-Thermo");
  server = BLEDevice::createServer();
  BLEService* service = server->createService(SERVICE_UUID);
  temp = service->createCharacteristic(CHAR_UUID, BLECharacteristic::PROPERTY_READ);
  service->start();
  BLEDevice::startAdvertising();
}

void loop() {
  sensors.requestTemperatures();
  float c = sensors.getTempCByIndex(0);
  char buf[12];
  dtostrf(c, 1, 2, buf);
  temp->setValue(String(buf) + " C");
  // getConnectedCount() tells whether a phone is attached
  int n = server->getConnectedCount();
  if (n != lastCount) {
    Serial.println(n ? "phone connected" : "no phone");
    if (!n) BLEDevice::startAdvertising();
    lastCount = n;
  }
  delay(1000);
}
`);
  return b.done();
});

proj('ble-uart', { title: 'BLE serial bridge', cat: 'Communication', level: 'Intermediate', board: 'esp32_devkit', topic: 'ble-uart',
  desc: 'The Nordic UART service most BLE terminal apps understand: what the phone writes appears on the serial monitor, and what you type into the serial monitor is sent to the phone.' }, () => {
  const b = PB('esp32_devkit');
  b.add('phone', 'ble_phone', { msg: 'hi board' });
  b.code(`#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLE2902.h>
// Nordic UART Service (NUS). RX is written by the phone, TX notifies it.
#define NUS_SERVICE "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
#define NUS_RX      "6e400002-b5a3-f393-e0a9-e50e24dcca9e"
#define NUS_TX      "6e400003-b5a3-f393-e0a9-e50e24dcca9e"

BLECharacteristic* tx = NULL;
bool connected = false;

class Events : public BLEServerCallbacks {
  void onConnect(BLEServer* s) { connected = true; Serial.println("[phone connected]"); }
  void onDisconnect(BLEServer* s) { connected = false; s->startAdvertising(); }
};

class FromPhone : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* c) {
    Serial.print("phone: ");
    Serial.println(c->getValue());
  }
};

void setup() {
  Serial.begin(115200);
  BLEDevice::init("ESPSIM-UART");
  BLEServer* server = BLEDevice::createServer();
  server->setCallbacks(new Events());
  BLEService* nus = server->createService(NUS_SERVICE);
  tx = nus->createCharacteristic(NUS_TX, BLECharacteristic::PROPERTY_NOTIFY);
  tx->addDescriptor(new BLE2902());
  BLECharacteristic* rx = nus->createCharacteristic(NUS_RX, BLECharacteristic::PROPERTY_WRITE);
  rx->setCallbacks(new FromPhone());
  nus->start();
  BLEDevice::getAdvertising()->addServiceUUID(NUS_SERVICE);
  BLEDevice::startAdvertising();
  Serial.println("Type a line here to send it to the phone");
}

void loop() {
  if (Serial.available()) {
    String line = Serial.readStringUntil('\\n');
    line.trim();
    if (line.length() && connected) {
      tx->setValue(line);
      tx->notify();
    } else if (line.length()) Serial.println("(no phone connected)");
  }
  delay(20);
}
`);
  return b.done();
});

/* ===================== Bluetooth Low Energy (MicroPython) ===================== */

mpy('mpy-ble-led', { title: 'MicroPython BLE switch', board: 'esp32_devkit', topic: 'micropython-ble',
  desc: 'ble_simple_peripheral from the MicroPython examples: the phone writes 1 or 0 to switch the LED and the board notifies the new state back.' }, () => {
  const b = PB('esp32_devkit');
  b.add('phone', 'ble_phone');
  b.led('d1', 'D26', 'blue');
  b.code(`
# BLE switch. On a real board copy ble_advertising.py and
# ble_simple_peripheral.py from MicroPython's examples/bluetooth folder.
import bluetooth, time
from machine import Pin
from ble_simple_peripheral import BLESimplePeripheral

led = Pin(26, Pin.OUT)
ble = bluetooth.BLE()
uart = BLESimplePeripheral(ble, name="ESPSIM-mpy")

# Called with the bytes the phone wrote.
def on_rx(data):
    cmd = data.decode().strip()
    print("phone wrote", cmd)
    if cmd == "1":
        led.on()
    elif cmd == "0":
        led.off()
    uart.send("LED " + ("on" if led.value() else "off"))

uart.on_write(on_rx)

was = False
while True:
    now = uart.is_connected()
    if now != was:
        print("connected" if now else "waiting for a phone")
        was = now
    time.sleep_ms(100)
`);
  return b.done();
});

mpy('mpy-ble-notify', { title: 'MicroPython BLE sensor (low level)', board: 'esp32_devkit', topic: 'micropython-ble-irq',
  desc: 'The bluetooth module without helpers: register a service, advertise, handle connect and disconnect in the irq handler, and notify a light reading every second.' }, () => {
  const b = PB('esp32_devkit');
  b.add('phone', 'ble_phone');
  b.group(() => b.add('ldr', 'ldr', {}, { lux: 250 }).add('rfix', 'resistor', { r: '10k' }));
  b.ws('mcu:3V3>ldr:A ldr:B>mcu:D34 mcu:D34>rfix:A rfix:B>mcu:GND');
  b.code(`
# BLE light sensor using bluetooth.BLE directly.
import bluetooth, time
from machine import Pin, ADC
from micropython import const

_IRQ_CENTRAL_CONNECT = const(1)
_IRQ_CENTRAL_DISCONNECT = const(2)

adc = ADC(Pin(34))
adc.atten(ADC.ATTN_11DB)

SERVICE = bluetooth.UUID("181A")            # Environmental Sensing
LIGHT = (bluetooth.UUID("2A77"), bluetooth.FLAG_READ | bluetooth.FLAG_NOTIFY)

ble = bluetooth.BLE()
ble.active(True)
((h_light,),) = ble.gatts_register_services(((SERVICE, (LIGHT,)),))

def advertise():
    name = b"ESPSIM-Light"
    # flags (general discoverable) + complete local name
    payload = bytes([2, 0x01, 0x06, len(name) + 1, 0x09]) + name
    ble.gap_advertise(100000, payload)      # every 100 ms

conns = set()

def on_event(event, data):
    if event == _IRQ_CENTRAL_CONNECT:
        conns.add(data[0])
        print("connected")
    elif event == _IRQ_CENTRAL_DISCONNECT:
        conns.discard(data[0])
        print("disconnected")
        advertise()

ble.irq(on_event)
advertise()

while True:
    level = adc.read() * 100 // 4095
    ble.gatts_write(h_light, str(level))
    for c in conns:
        ble.gatts_notify(c, h_light)
    time.sleep(1)
`);
  return b.done();
});

/* ===================== E-paper (GxEPD2) ===================== */

// Typical ESP32 wiring for a Waveshare-style SPI e-paper module
// (DC on GPIO 17 = TX2, RST on GPIO 16 = RX2 on the DevKit header).
const EPD_WIRES = id => `mcu:3V3>${id}:VCC ${id}:GND>mcu:GND mcu:D23>${id}:DIN mcu:D18>${id}:CLK mcu:D5>${id}:CS mcu:TX2>${id}:DC mcu:RX2>${id}:RST mcu:D4>${id}:BUSY`;

proj('epaper-hello', { title: 'E-paper hello', cat: 'Displays', board: 'esp32_devkit', topic: 'e-paper-gxepd2',
  desc: 'The first e-paper sketch: a framed greeting in two font sizes on a 1.54" panel, drawn with GxEPD2\'s page loop. Stop the simulation and the picture stays.' }, () => {
  const b = PB('esp32_devkit');
  b.add('epd', 'epaper_154').ws(EPD_WIRES('epd'));
  b.code(`#include <GxEPD2_BW.h>
#include <Fonts/FreeMonoBold9pt7b.h>
#include <Fonts/FreeMonoBold18pt7b.h>
// GxEPD2 needs the panel's driver class. 1.54" 200×200: GxEPD2_154_D67.
// Pins: CS 5, DC 17, RST 16, BUSY 4 (SPI: DIN 23, CLK 18).
GxEPD2_BW<GxEPD2_154_D67, GxEPD2_154_D67::HEIGHT> display(GxEPD2_154_D67(5, 17, 16, 4));

void setup() {
  Serial.begin(115200);
  display.init(115200);
  display.setRotation(0);
  display.setTextColor(GxEPD_BLACK);
  // Page loop: the library may draw in several slices to save RAM,
  // so all drawing goes inside do { } while (nextPage()).
  display.setFullWindow();
  display.firstPage();
  do {
    display.fillScreen(GxEPD_WHITE);
    display.drawRect(4, 4, 192, 192, GxEPD_BLACK);
    display.drawRect(6, 6, 188, 188, GxEPD_BLACK);
    display.setFont(&FreeMonoBold18pt7b);
    display.setCursor(30, 80);               // GFX fonts: y is the baseline
    display.print("Hello");
    display.setFont(&FreeMonoBold9pt7b);
    display.setCursor(30, 120);
    display.print("from ESPSIM");
    display.fillCircle(100, 160, 12, GxEPD_BLACK);
  } while (display.nextPage());
  display.hibernate();                        // panel draws no current now
  Serial.println("done; the image stays without power");
}

void loop() {}
`);
  return b.done();
});

proj('epaper-weather', { title: 'E-paper room monitor', cat: 'Displays', level: 'Intermediate', board: 'esp32_devkit', topic: 'e-paper-dht22',
  desc: 'Temperature and humidity on a 2.9" panel. The numbers change with a fast partial refresh every ten seconds, and every tenth update is a full refresh to clear ghosting.' }, () => {
  const b = PB('esp32_devkit');
  b.add('epd', 'epaper_290').ws(EPD_WIRES('epd'));
  b.group(() => b.add('dht', 'dht22', {}, { t: 22.8, h: 47 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D27 mcu:3V3>rpu:A rpu:B>dht:DATA'));
  b.code(`#include <GxEPD2_BW.h>
#include <Fonts/FreeSansBold24pt7b.h>
#include <Fonts/FreeSans9pt7b.h>
#include <DHT.h>
// 2.9" 296×128 panel: GxEPD2_290_T94. Rotation 1 = landscape.
GxEPD2_BW<GxEPD2_290_T94, GxEPD2_290_T94::HEIGHT> display(GxEPD2_290_T94(5, 17, 16, 4));
DHT dht(27, DHT22);
int updates = 0;

// Labels drawn once with a full refresh.
void drawFrame() {
  display.setFullWindow();
  display.firstPage();
  do {
    display.fillScreen(GxEPD_WHITE);
    display.setFont(&FreeSans9pt7b);
    display.setCursor(8, 20);  display.print("Temperature");
    display.setCursor(160, 20); display.print("Humidity");
    display.drawFastVLine(150, 8, 112, GxEPD_BLACK);
  } while (display.nextPage());
}

// Only the number area changes: a partial window refresh.
void drawValues(float t, float h) {
  display.setPartialWindow(0, 30, 296, 90);
  display.firstPage();
  do {
    display.fillRect(0, 30, 296, 90, GxEPD_WHITE);
    display.drawFastVLine(150, 30, 90, GxEPD_BLACK);
    display.setFont(&FreeSansBold24pt7b);
    display.setCursor(8, 90);   display.print(t, 1);
    display.setCursor(160, 90); display.print(h, 0); display.print("%");
  } while (display.nextPage());
}

void setup() {
  Serial.begin(115200);
  dht.begin();
  display.init(115200);
  display.setRotation(1);
  display.setTextColor(GxEPD_BLACK);
  drawFrame();
}

void loop() {
  float t = dht.readTemperature(), h = dht.readHumidity();
  if (!isnan(t)) {
    if (++updates % 10 == 0) drawFrame();    // a full refresh now and then
    drawValues(t, h);
    Serial.printf("%.1f C %.0f %%\\n", t, h);
  }
  delay(10000);
}
`);
  return b.done();
});

proj('epaper-badge', { title: 'E-paper name badge', cat: 'Displays', board: 'esp32_devkit', topic: 'e-paper-badge',
  desc: 'A 2.13" badge drawn once, after which the ESP32 goes into deep sleep. E-paper needs no power to keep the picture, so a badge like this runs for months on a small battery.' }, () => {
  const b = PB('esp32_devkit');
  b.add('epd', 'epaper_213').ws(EPD_WIRES('epd'));
  b.code(`#include <GxEPD2_BW.h>
#include <Fonts/FreeSansBold18pt7b.h>
#include <Fonts/FreeSans9pt7b.h>
// 2.13" 250×122: GxEPD2_213_B74. Change NAME and ROLE to your own.
GxEPD2_BW<GxEPD2_213_B74, GxEPD2_213_B74::HEIGHT> display(GxEPD2_213_B74(5, 17, 16, 4));
const char* NAME = "Your Name";
const char* ROLE = "Maker";

void setup() {
  Serial.begin(115200);
  display.init(115200);
  display.setRotation(1);
  display.setTextColor(GxEPD_BLACK);
  display.setFullWindow();
  display.firstPage();
  do {
    display.fillScreen(GxEPD_WHITE);
    display.fillRect(0, 0, 250, 30, GxEPD_BLACK);      // header bar
    display.setFont(&FreeSans9pt7b);
    display.setTextColor(GxEPD_WHITE);
    display.setCursor(8, 21);
    display.print("HELLO, MY NAME IS");
    display.setTextColor(GxEPD_BLACK);
    display.setFont(&FreeSansBold18pt7b);
    // centre the name: getTextBounds measures the text
    int16_t x1, y1; uint16_t w, h;
    display.getTextBounds(NAME, 0, 0, &x1, &y1, &w, &h);
    display.setCursor((250 - w) / 2, 78);
    display.print(NAME);
    display.setFont(&FreeSans9pt7b);
    display.getTextBounds(ROLE, 0, 0, &x1, &y1, &w, &h);
    display.setCursor((250 - w) / 2, 108);
    display.print(ROLE);
  } while (display.nextPage());
  display.hibernate();
  Serial.println("Badge drawn. Sleeping; the panel keeps the picture.");
  esp_deep_sleep_start();       // no wake-up source: sleeps until reset
}

void loop() {}
`);
  return b.done();
});

proj('epaper-counter', { title: 'E-paper counter with partial refresh', cat: 'Displays', board: 'esp32_devkit', topic: 'e-paper-partial-refresh',
  desc: 'Each button press adds one to a big counter. Only the number\'s box is refreshed, which takes a fraction of a second and does not flash.' }, () => {
  const b = PB('esp32_devkit');
  b.add('epd', 'epaper_154').ws(EPD_WIRES('epd'));
  b.btn('btn', 'D13');
  b.code(`#include <GxEPD2_BW.h>
#include <Fonts/FreeMonoBold24pt7b.h>
#include <Fonts/FreeMonoBold9pt7b.h>
GxEPD2_BW<GxEPD2_154_D67, GxEPD2_154_D67::HEIGHT> display(GxEPD2_154_D67(5, 17, 16, 4));
const int BUTTON = 13;
int count = 0;

void showCount() {
  display.setPartialWindow(20, 70, 160, 70);  // x, y, width, height
  display.firstPage();
  do {
    display.fillRect(20, 70, 160, 70, GxEPD_WHITE);
    display.setFont(&FreeMonoBold24pt7b);
    display.setCursor(40, 120);
    display.print(count);
  } while (display.nextPage());
}

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON, INPUT_PULLUP);
  display.init(115200);
  display.setTextColor(GxEPD_BLACK);
  display.setFullWindow();
  display.firstPage();
  do {
    display.fillScreen(GxEPD_WHITE);
    display.setFont(&FreeMonoBold9pt7b);
    display.setCursor(30, 40);
    display.print("Visitors today");
  } while (display.nextPage());
  showCount();
}

void loop() {
  if (digitalRead(BUTTON) == LOW) {
    count++;
    Serial.println(count);
    showCount();
    while (digitalRead(BUTTON) == LOW) delay(10);   // wait for release
  }
  delay(20);
}
`);
  return b.done();
});

proj('epaper-red-sign', { title: 'Three-colour e-paper sign', cat: 'Displays', board: 'esp32_devkit', topic: 'e-paper-three-colour',
  desc: 'A black, white and red panel used as a meeting room sign. Press the button to switch between free and busy. Three-colour panels refresh slowly (about 12 s here, up to 15 s on hardware).' }, () => {
  const b = PB('esp32_devkit');
  b.add('epd', 'epaper_154', { ink: 'black + red' }).ws(EPD_WIRES('epd'));
  b.btn('btn', 'D13');
  b.code(`#include <GxEPD2_3C.h>
#include <Fonts/FreeSansBold18pt7b.h>
#include <Fonts/FreeSans9pt7b.h>
// Three-colour 1.54" panel: GxEPD2_154_Z90c. No partial refresh on these.
GxEPD2_3C<GxEPD2_154_Z90c, GxEPD2_154_Z90c::HEIGHT> display(GxEPD2_154_Z90c(5, 17, 16, 4));
const int BUTTON = 13;
bool busy = false;

void draw() {
  display.setFullWindow();
  display.firstPage();
  do {
    display.fillScreen(GxEPD_WHITE);
    display.setFont(&FreeSans9pt7b);
    display.setTextColor(GxEPD_BLACK);
    display.setCursor(12, 28);
    display.print("Room 2");
    // the state in a coloured block
    display.fillRect(10, 60, 180, 80, busy ? GxEPD_RED : GxEPD_BLACK);
    display.setFont(&FreeSansBold18pt7b);
    display.setTextColor(GxEPD_WHITE);
    display.setCursor(busy ? 50 : 58, 112);
    display.print(busy ? "BUSY" : "FREE");
    display.setFont(&FreeSans9pt7b);
    display.setTextColor(busy ? GxEPD_RED : GxEPD_BLACK);
    display.setCursor(12, 180);
    display.print(busy ? "Meeting in progress" : "Walk in");
  } while (display.nextPage());
}

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON, INPUT_PULLUP);
  display.init(115200);
  draw();
}

void loop() {
  if (digitalRead(BUTTON) == LOW) {
    busy = !busy;
    Serial.println(busy ? "busy" : "free");
    draw();                                    // waits for the slow refresh
  }
  delay(30);
}
`);
  return b.done();
});
