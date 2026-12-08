/* =====================================================================
 * ESPSIM — project library, batch 2
 * ---------------------------------------------------------------------
 * Projects for the parts added in parts2.js: steppers, motor drivers,
 * LED matrix, 4-digit display, motion sensor, real-time clock, 1-Wire
 * thermometer, IR remote, RFID, load cell, encoder and sensor modules.
 * Written for ESPSIM (see projects.js for the builder API).
 * ===================================================================== */

/* ===================== Steppers and motors ===================== */

proj('uno-stepper-knob', { title: 'Stepper follows a knob', cat: 'Robots and motion', board: 'arduino_uno', topic: 'kit-stepper-knob-2-to-5',
  desc: 'A 28BYJ-48 stepper on pins 8 to 11 turns to match a potentiometer, one full turn across the knob\'s range.' }, () => {
  const b = PB('arduino_uno');
  b.add('pot', 'pot', {}, { pos: 0.25 }).ws('mcu:5V>pot:L pot:W>mcu:A0 pot:R>mcu:GND');
  b.add('st', 'stepper_uln2003').ws('mcu:D8>st:IN1 mcu:D9>st:IN2 mcu:D10>st:IN3 mcu:D11>st:IN4 mcu:5V>st:VCC st:GND>mcu:GND');
  b.code(`
#include <Stepper.h>
// Stepper follows a knob.
// The 28BYJ-48 has 2048 full steps per output turn. The Stepper library
// expects the coil pins in the order IN1, IN3, IN2, IN4.
const int STEPS = 2048;
Stepper motor(STEPS, 8, 10, 9, 11);
int position = 0;          // where the motor is now, in steps

void setup() {
  motor.setSpeed(12);      // rpm; the 28BYJ-48 tops out around 15
  Serial.begin(9600);
}

void loop() {
  int target = map(analogRead(A0), 0, 1023, 0, STEPS);
  int diff = target - position;
  if (abs(diff) > 8) {                 // ignore tiny wobbles in the reading
    int move = constrain(diff, -64, 64);  // small moves keep the knob responsive
    motor.step(move);
    position += move;
    Serial.println(position);
  }
}
`);
  return b.done();
});

proj('esp32-stepper-accel', { title: 'Smooth stepper moves', cat: 'Robots and motion', level: 'Intermediate', board: 'esp32_devkit', topic: 'stepper-turntable',
  desc: 'AccelStepper ramps a 28BYJ-48 up to speed and down again, swinging between a quarter turn each way like a turntable.' }, () => {
  const b = PB('esp32_devkit');
  b.add('st', 'stepper_uln2003').ws('mcu:D19>st:IN1 mcu:D18>st:IN2 mcu:D5>st:IN3 mcu:TX2>st:IN4 mcu:VIN>st:VCC st:GND>mcu:GND');
  b.code(`
#include <AccelStepper.h>
// Smooth stepper moves with acceleration.
// HALF4WIRE drives the coils in half steps (4096 per turn) for smoother,
// quieter motion. Pins are given in the order IN1, IN3, IN2, IN4.
AccelStepper stepper(AccelStepper::HALF4WIRE, 19, 5, 18, 17);
const long QUARTER = 1024;   // 4096 half steps / 4

void setup() {
  Serial.begin(115200);
  stepper.setMaxSpeed(800);       // steps per second
  stepper.setAcceleration(400);   // steps per second per second
  stepper.moveTo(QUARTER);
}

void loop() {
  // run() makes at most one step each call, so call it very often
  stepper.run();
  if (stepper.distanceToGo() == 0) {
    Serial.printf("Arrived at %ld, turning back\\n", stepper.currentPosition());
    stepper.moveTo(-stepper.currentPosition());
  }
}
`);
  return b.done();
});

proj('nema-step-dir', { title: 'NEMA 17 with A4988', cat: 'Robots and motion', board: 'arduino_uno', topic: 'tmc2209-speed-knob',
  desc: 'Step and direction pulses drive a NEMA 17 through an A4988. A knob sets the speed and a button reverses direction.' }, () => {
  const b = PB('arduino_uno');
  b.add('pot', 'pot', {}, { pos: 0.5 }).ws('mcu:5V>pot:L pot:W>mcu:A0 pot:R>mcu:GND');
  b.btn('btn', 'D2');
  b.add('drv', 'a4988_stepper').ws('mcu:D8>drv:EN mcu:D3>drv:STEP mcu:D4>drv:DIR mcu:5V>drv:VDD drv:GND>mcu:GND');
  b.code(`
// NEMA 17 with an A4988.
// Every LOW→HIGH edge on STEP moves the motor one step (1.8°, 200 per
// turn); DIR picks the direction; EN must be LOW to energise the coils.
const int EN = 8, STEP = 3, DIR = 4, BUTTON = 2;
bool forward = true;
int lastBtn = HIGH;

void setup() {
  pinMode(EN, OUTPUT); pinMode(STEP, OUTPUT); pinMode(DIR, OUTPUT);
  pinMode(BUTTON, INPUT_PULLUP);
  digitalWrite(EN, LOW);           // enable the driver
}

void loop() {
  int btn = digitalRead(BUTTON);
  if (btn == LOW && lastBtn == HIGH) forward = !forward;
  lastBtn = btn;
  digitalWrite(DIR, forward ? HIGH : LOW);
  // knob → time between steps: 800 µs (fast) to 10 ms (slow)
  int gap = map(analogRead(A0), 0, 1023, 10000, 800);
  digitalWrite(STEP, HIGH);
  delayMicroseconds(5);
  digitalWrite(STEP, LOW);
  delayMicroseconds(gap);
}
`);
  return b.done();
});

proj('l298n-motor', { title: 'DC motor speed and direction', cat: 'Robots and motion', board: 'esp32_devkit', topic: 'motor-reverse',
  desc: 'An L298N drives a DC motor from a 9 V battery. The knob sets speed with PWM and a button flips direction.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pot', 'pot', {}, { pos: 0.7 }).ws('mcu:3V3>pot:L pot:W>mcu:D34 pot:R>mcu:GND');
  b.btn('btn', 'D4');
  b.add('drv', 'l298n').add('bat', 'battery_9v').add('m', 'dc_motor');
  b.ws('mcu:D25>drv:ENA mcu:D26>drv:IN1 mcu:D27>drv:IN2 bat:P>drv:V12 bat:N>drv:GND drv:GND>mcu:GND drv:OUT1>m:A drv:OUT2>m:B');
  b.code(`
// DC motor speed and direction with an L298N.
// IN1/IN2 choose the direction (HIGH/LOW one way, LOW/HIGH the other);
// PWM on ENA sets how much of the battery voltage reaches the motor.
const int ENA = 25, IN1 = 26, IN2 = 27, POT = 34, BUTTON = 4;
bool forward = true;
int lastBtn = HIGH;

void setup() {
  Serial.begin(115200);
  pinMode(IN1, OUTPUT); pinMode(IN2, OUTPUT);
  pinMode(BUTTON, INPUT_PULLUP);
  ledcAttach(ENA, 1000, 8);       // 1 kHz PWM, 0..255
}

void loop() {
  int btn = digitalRead(BUTTON);
  if (btn == LOW && lastBtn == HIGH) forward = !forward;
  lastBtn = btn;
  digitalWrite(IN1, forward ? HIGH : LOW);
  digitalWrite(IN2, forward ? LOW : HIGH);
  int duty = analogRead(POT) / 16;
  ledcWrite(ENA, duty);
  Serial.printf("%s  speed %d%%\\n", forward ? "forward" : "reverse", duty * 100 / 255);
  delay(50);
}
`);
  return b.done();
});

proj('two-motor-car', { title: 'Two-motor car driver', cat: 'Robots and motion', level: 'Intermediate', board: 'esp32_devkit', topic: 'robot-car',
  desc: 'Both channels of an L298N drive left and right wheels through a square: forward, turn, forward, turn. Swap in your own moves.' }, () => {
  const b = PB('esp32_devkit');
  b.add('drv', 'l298n').add('bat', 'battery_9v').add('ml', 'dc_motor').add('mr', 'dc_motor');
  b.ws('mcu:D25>drv:ENA mcu:D26>drv:IN1 mcu:D27>drv:IN2 mcu:D14>drv:IN3 mcu:D12>drv:IN4 mcu:D13>drv:ENB');
  b.ws('bat:P>drv:V12 bat:N>drv:GND drv:GND>mcu:GND drv:OUT1>ml:A drv:OUT2>ml:B drv:OUT3>mr:A drv:OUT4>mr:B');
  b.code(`
// Two-motor car driver.
// drive(left, right) takes speeds from -255 (full reverse) to 255.
const int ENA = 25, IN1 = 26, IN2 = 27, IN3 = 14, IN4 = 12, ENB = 13;

void motor(int en, int a, int b, int speed) {
  digitalWrite(a, speed > 0 ? HIGH : LOW);
  digitalWrite(b, speed < 0 ? HIGH : LOW);
  ledcWrite(en, abs(speed));
}

void drive(int left, int right, int ms, const char* what) {
  Serial.println(what);
  motor(ENA, IN1, IN2, left);
  motor(ENB, IN3, IN4, right);
  delay(ms);
}

void setup() {
  Serial.begin(115200);
  int pins[] = {IN1, IN2, IN3, IN4};
  for (int i = 0; i < 4; i++) pinMode(pins[i], OUTPUT);
  ledcAttach(ENA, 1000, 8);
  ledcAttach(ENB, 1000, 8);
}

void loop() {
  drive(200, 200, 1500, "forward");
  drive(180, -180, 600, "spin right");     // wheels opposite = turn on the spot
  drive(0, 0, 400, "stop");
}
`);
  return b.done();
});

/* ===================== LED matrix and 4-digit display ===================== */

proj('matrix-heart', { title: 'Beating heart matrix', cat: 'Displays', board: 'arduino_uno', topic: 'pixel-heart-8x8',
  desc: 'An 8×8 MAX7219 matrix shows a heart that beats: big, small, big, pause. Each frame is eight bytes, one per row.' }, () => {
  const b = PB('arduino_uno');
  b.add('mx', 'max7219_matrix').ws('mcu:5V>mx:VCC mx:GND>mcu:GND mcu:D12>mx:DIN mcu:D10>mx:CS mcu:D11>mx:CLK');
  b.code(`
#include <LedControl.h>
// Beating heart on a MAX7219 matrix.
// Each byte is one row; a 1 bit is a lit LED (bit 7 = left column).
LedControl lc(12, 11, 10, 1);   // DIN, CLK, CS, number of modules

byte big[8]   = {B01100110, B11111111, B11111111, B11111111, B01111110, B00111100, B00011000, B00000000};
byte small[8] = {B00000000, B00100100, B01111110, B01111110, B00111100, B00011000, B00000000, B00000000};

void show(byte* frame) {
  for (int r = 0; r < 8; r++) lc.setRow(0, r, frame[r]);
}

void setup() {
  lc.shutdown(0, false);   // the MAX7219 starts in power-saving mode
  lc.setIntensity(0, 6);
  lc.clearDisplay(0);
}

void loop() {
  show(big);   delay(180);
  show(small); delay(120);
  show(big);   delay(180);
  show(small); delay(700);
}
`);
  return b.done();
});

proj('matrix-scroll', { title: 'Scrolling text sign', cat: 'Displays', level: 'Intermediate', board: 'esp32_devkit', topic: 'max7219-scrolling-text',
  desc: 'Four chained 8×8 matrices scroll a message from the serial monitor across a 32×8 sign, using a small built-in font.' }, () => {
  const b = PB('esp32_devkit');
  b.add('mx', 'max7219_matrix', { count: '4' }).ws('mcu:VIN>mx:VCC mx:GND>mcu:GND mcu:D23>mx:DIN mcu:D5>mx:CS mcu:D18>mx:CLK');
  b.code(`
#include <LedControl.h>
// Scrolling text sign on 4 MAX7219 modules (32×8 pixels).
// Letters come from a 5-column font; each column is a byte (bit 0 = top).
LedControl lc(23, 18, 5, 4);
const int W = 32;
String message = "HELLO ESPSIM  ";

// 5×7 font for space, digits and A-Z (columns, LSB at the top)
const byte FONT[][5] = {
  {0x00,0x00,0x00,0x00,0x00},                                     // space
  {0x3E,0x51,0x49,0x45,0x3E},{0x00,0x42,0x7F,0x40,0x00},{0x42,0x61,0x51,0x49,0x46},{0x21,0x41,0x45,0x4B,0x31},
  {0x18,0x14,0x12,0x7F,0x10},{0x27,0x45,0x45,0x45,0x39},{0x3C,0x4A,0x49,0x49,0x30},{0x01,0x71,0x09,0x05,0x03},
  {0x36,0x49,0x49,0x49,0x36},{0x06,0x49,0x49,0x29,0x1E},                                    // 0-9
  {0x7E,0x11,0x11,0x11,0x7E},{0x7F,0x49,0x49,0x49,0x36},{0x3E,0x41,0x41,0x41,0x22},{0x7F,0x41,0x41,0x22,0x1C},
  {0x7F,0x49,0x49,0x49,0x41},{0x7F,0x09,0x09,0x09,0x01},{0x3E,0x41,0x49,0x49,0x7A},{0x7F,0x08,0x08,0x08,0x7F},
  {0x00,0x41,0x7F,0x41,0x00},{0x20,0x40,0x41,0x3F,0x01},{0x7F,0x08,0x14,0x22,0x41},{0x7F,0x40,0x40,0x40,0x40},
  {0x7F,0x02,0x0C,0x02,0x7F},{0x7F,0x04,0x08,0x10,0x7F},{0x3E,0x41,0x41,0x41,0x3E},{0x7F,0x09,0x09,0x09,0x06},
  {0x3E,0x41,0x51,0x21,0x5E},{0x7F,0x09,0x19,0x29,0x46},{0x46,0x49,0x49,0x49,0x31},{0x01,0x01,0x7F,0x01,0x01},
  {0x3F,0x40,0x40,0x40,0x3F},{0x1F,0x20,0x40,0x20,0x1F},{0x3F,0x40,0x38,0x40,0x3F},{0x63,0x14,0x08,0x14,0x63},
  {0x07,0x08,0x70,0x08,0x07},{0x61,0x51,0x49,0x45,0x43}                                      // A-Z
};

byte cols[600];     // the whole message as columns
int ncols = 0;

int glyph(char c) {
  if (c >= 'a' && c <= 'z') c -= 32;
  if (c >= '0' && c <= '9') return 1 + c - '0';
  if (c >= 'A' && c <= 'Z') return 11 + c - 'A';
  return 0;
}

void build() {
  ncols = 0;
  for (int i = 0; i < message.length() && ncols < 590; i++) {
    int g = glyph(message[i]);
    for (int k = 0; k < 5; k++) cols[ncols++] = FONT[g][k];
    cols[ncols++] = 0;                       // one blank column between letters
  }
}

// Draws 32 columns starting at 'offset' (wrapping round the message).
void draw(int offset) {
  for (int x = 0; x < W; x++) {
    byte c = cols[(offset + x) % ncols];
    int dev = 3 - x / 8;                     // device 3 is the leftmost
    for (int y = 0; y < 8; y++) lc.setLed(dev, y, x % 8, (c >> y) & 1);
  }
}

void setup() {
  Serial.begin(115200);
  for (int d = 0; d < 4; d++) { lc.shutdown(d, false); lc.setIntensity(d, 4); lc.clearDisplay(d); }
  build();
  Serial.println("Type a new message and press Enter");
}

int offset = 0;
void loop() {
  if (Serial.available()) { message = Serial.readStringUntil('\\n') + "  "; build(); offset = 0; }
  draw(offset);
  offset = (offset + 1) % ncols;
  delay(60);
}
`);
  return b.done();
});

proj('tilt-ball-matrix', { title: 'Tilt ball maze', cat: 'Games', level: 'Intermediate', board: 'esp32_devkit', topic: 'tilt-maze',
  desc: 'Tilt the MPU6050 and a dot rolls around an 8×8 matrix. Reach the blinking target to score; the target then moves.' }, () => {
  const b = PB('esp32_devkit');
  b.add('imu', 'mpu6050').ws('mcu:3V3>imu:VCC imu:GND>mcu:GND mcu:D22>imu:SCL mcu:D21>imu:SDA');
  b.add('mx', 'max7219_matrix').ws('mcu:VIN>mx:VCC mx:GND>mcu:GND mcu:D23>mx:DIN mcu:D5>mx:CS mcu:D18>mx:CLK');
  b.code(`
#include <Adafruit_MPU6050.h>
#include <LedControl.h>
// Tilt ball maze. Acceleration along X/Y (in m/s², ±9.8 when fully
// tilted) is used as the ball's acceleration, with a little friction.
Adafruit_MPU6050 mpu;
LedControl lc(23, 18, 5, 1);
float x = 3.5, y = 3.5, vx = 0, vy = 0;
int tx = 6, ty = 1, score = 0;

void setup() {
  Serial.begin(115200);
  if (!mpu.begin()) Serial.println("MPU6050 not found");
  lc.shutdown(0, false); lc.setIntensity(0, 5);
  randomSeed(analogRead(36));
}

void loop() {
  sensors_event_t a, g, t;
  mpu.getEvent(&a, &g, &t);
  vx = (vx + a.acceleration.x * 0.01) * 0.95;   // tilt pushes, friction slows
  vy = (vy + a.acceleration.y * 0.01) * 0.95;
  x = constrain(x + vx, 0, 7);
  y = constrain(y + vy, 0, 7);
  if ((int)x == tx && (int)y == ty) {           // reached the target
    score++;
    Serial.printf("Score: %d\\n", score);
    tx = random(8); ty = random(8);
  }
  lc.clearDisplay(0);
  lc.setLed(0, (int)y, (int)x, true);
  if ((millis() / 200) % 2) lc.setLed(0, ty, tx, true);  // blinking target
  delay(30);
}
`);
  return b.done();
});

proj('tm1637-counter', { title: '4-digit button counter', cat: 'Displays', board: 'arduino_uno', topic: 'tm1650-counter',
  desc: 'A TM1637 display counts button presses up to 9999; a second button resets. Uses only two data wires.' }, () => {
  const b = PB('arduino_uno');
  b.add('disp', 'tm1637').ws('mcu:D2>disp:CLK mcu:D3>disp:DIO mcu:5V>disp:VCC disp:GND>mcu:GND');
  b.btn('bUp', 'D4').btn('bReset', 'D5');
  b.code(`
#include <TM1637Display.h>
// 4-digit button counter.
TM1637Display display(2, 3);   // CLK, DIO
const int B_UP = 4, B_RESET = 5;
int count = 0, lastUp = HIGH;

void setup() {
  pinMode(B_UP, INPUT_PULLUP);
  pinMode(B_RESET, INPUT_PULLUP);
  display.setBrightness(5);
  display.showNumberDec(0);
}

void loop() {
  int up = digitalRead(B_UP);
  if (up == LOW && lastUp == HIGH) { count = (count + 1) % 10000; display.showNumberDec(count); }
  lastUp = up;
  if (digitalRead(B_RESET) == LOW) { count = 0; display.showNumberDec(0); }
  delay(20);
}
`);
  return b.done();
});

proj('rtc-desk-clock', { title: 'Desk clock', cat: 'Displays', board: 'esp32_devkit', topic: 'desk-clock',
  desc: 'A DS3231 keeps the time and a TM1637 shows hours and minutes with a blinking colon. Starts at your computer\'s time.' }, () => {
  const b = PB('esp32_devkit');
  b.add('rtc', 'ds3231').ws('mcu:3V3>rtc:VCC rtc:GND>mcu:GND mcu:D21>rtc:SDA mcu:D22>rtc:SCL');
  b.add('disp', 'tm1637').ws('mcu:D18>disp:CLK mcu:D19>disp:DIO mcu:3V3>disp:VCC disp:GND>mcu:GND');
  b.code(`
#include <RTClib.h>
#include <TM1637Display.h>
// Desk clock: hh:mm with the colon blinking once a second.
RTC_DS3231 rtc;
TM1637Display display(18, 19);

void setup() {
  Serial.begin(115200);
  if (!rtc.begin()) Serial.println("RTC not found");
  if (rtc.lostPower()) rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));  // set once after a battery change
  display.setBrightness(4);
}

void loop() {
  DateTime now = rtc.now();
  int hhmm = now.hour() * 100 + now.minute();
  bool colon = now.second() % 2 == 0;
  display.showNumberDecEx(hhmm, colon ? 0x40 : 0, true);   // true = keep leading zeros
  delay(200);
}
`);
  return b.done();
});

proj('rtc-alarm-clock', { title: 'Alarm clock with LCD', cat: 'Home and safety', level: 'Intermediate', board: 'esp32_devkit', topic: 'alarm-clock',
  desc: 'An LCD shows the date and time from a DS3231. Set the alarm a minute ahead with the button; at that minute the buzzer sounds until you press it again.' }, () => {
  const b = PB('esp32_devkit');
  b.add('rtc', 'ds3231').ws('mcu:3V3>rtc:VCC rtc:GND>mcu:GND mcu:D21>rtc:SDA mcu:D22>rtc:SCL');
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.btn('btn', 'D4');
  b.add('bz', 'buzzer', { kind: 'active' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
#include <RTClib.h>
#include <LiquidCrystal_I2C.h>
// Alarm clock. One button: when quiet it sets the alarm to the next
// minute (handy for testing); while ringing it stops the alarm.
RTC_DS3231 rtc;
LiquidCrystal_I2C lcd(0x27, 16, 2);
const int BUTTON = 4, BEEP = 25;
int alarmH = -1, alarmM = -1;
bool ringing = false;
int lastBtn = HIGH;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(BEEP, OUTPUT);
  rtc.begin();
  lcd.init(); lcd.backlight();
}

void loop() {
  DateTime now = rtc.now();
  char line[17];
  sprintf(line, "%02d/%02d %02d:%02d:%02d", now.day(), now.month(), now.hour(), now.minute(), now.second());
  lcd.setCursor(0, 0); lcd.print(line);
  lcd.setCursor(0, 1);
  if (alarmH < 0) lcd.print("Alarm off       ");
  else { sprintf(line, "Alarm %02d:%02d %s", alarmH, alarmM, ringing ? "!!" : "  "); lcd.print(line); }

  int btn = digitalRead(BUTTON);
  if (btn == LOW && lastBtn == HIGH) {
    if (ringing) { ringing = false; alarmH = -1; }
    else { DateTime next = DateTime(now.unixtime() + 60); alarmH = next.hour(); alarmM = next.minute(); }
  }
  lastBtn = btn;
  if (alarmH == now.hour() && alarmM == now.minute() && now.second() == 0) ringing = true;
  digitalWrite(BEEP, ringing && (millis() / 250) % 2);
  delay(50);
}
`);
  return b.done();
});

proj('binary-clock', { title: 'Binary clock', cat: 'Displays', board: 'esp32_devkit', topic: 'binary-clock',
  desc: 'Hours, minutes and seconds from a DS3231 shown in binary on an 8×8 matrix: one column per digit, bits from the bottom.' }, () => {
  const b = PB('esp32_devkit');
  b.add('rtc', 'ds3231').ws('mcu:3V3>rtc:VCC rtc:GND>mcu:GND mcu:D21>rtc:SDA mcu:D22>rtc:SCL');
  b.add('mx', 'max7219_matrix').ws('mcu:VIN>mx:VCC mx:GND>mcu:GND mcu:D23>mx:DIN mcu:D5>mx:CS mcu:D18>mx:CLK');
  b.code(`
#include <RTClib.h>
#include <LedControl.h>
// Binary clock (BCD): six columns for H H M M S S, each digit written in
// binary with the 1s bit on the bottom row.
RTC_DS3231 rtc;
LedControl lc(23, 18, 5, 1);

void column(int col, int digit) {
  for (int bit = 0; bit < 4; bit++) lc.setLed(0, 7 - bit, col, (digit >> bit) & 1);
}

void setup() {
  rtc.begin();
  lc.shutdown(0, false); lc.setIntensity(0, 4); lc.clearDisplay(0);
}

void loop() {
  DateTime t = rtc.now();
  int d[6] = {t.hour() / 10, t.hour() % 10, t.minute() / 10, t.minute() % 10, t.second() / 10, t.second() % 10};
  int cols[6] = {0, 1, 3, 4, 6, 7};          // gaps between the pairs
  for (int i = 0; i < 6; i++) column(cols[i], d[i]);
  delay(200);
}
`);
  return b.done();
});

/* ===================== Motion sensing ===================== */

proj('mpu-tilt-meter', { title: 'Tilt meter', cat: 'Sensors', board: 'esp32_devkit', topic: 'tilt-meter',
  desc: 'Roll and pitch angles from an MPU6050\'s accelerometer, shown on an OLED with a bubble level. Change the tilt with the sliders.' }, () => {
  const b = PB('esp32_devkit');
  b.add('imu', 'mpu6050', {}, { roll: 12, pitch: -8 }).ws('mcu:3V3>imu:VCC imu:GND>mcu:GND mcu:D22>imu:SCL mcu:D21>imu:SDA');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`
#include <Adafruit_MPU6050.h>
#include <Adafruit_SSD1306.h>
// Tilt meter. With the sensor still, the accelerometer only feels
// gravity, so the angles follow from its direction:
//   roll  = atan2(ay, az)        pitch = atan2(-ax, sqrt(ay² + az²))
Adafruit_MPU6050 mpu;
Adafruit_SSD1306 display(128, 64, &Wire, -1);

void setup() {
  Serial.begin(115200);
  mpu.begin();
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.setTextColor(SSD1306_WHITE);
}

void loop() {
  sensors_event_t a, g, t;
  mpu.getEvent(&a, &g, &t);
  float ax = a.acceleration.x, ay = a.acceleration.y, az = a.acceleration.z;
  float roll = atan2(ay, az) * RAD_TO_DEG;
  float pitch = atan2(-ax, sqrt(ay * ay + az * az)) * RAD_TO_DEG;

  display.clearDisplay();
  display.setCursor(0, 0);
  display.printf("Roll  %6.1f\\nPitch %6.1f", roll, pitch);
  // bubble level: circle in a box, bubble moves opposite to the tilt
  display.drawRect(80, 16, 46, 46, SSD1306_WHITE);
  display.fillCircle(103 - pitch / 2, 39 - roll / 2, 3, SSD1306_WHITE);
  display.display();
  Serial.printf("roll:%.1f pitch:%.1f\\n", roll, pitch);
  delay(100);
}
`);
  return b.done();
});

proj('mpu-raw-wire', { title: 'MPU6050 raw registers', cat: 'Sensors', level: 'Intermediate', board: 'arduino_uno', topic: 'kit-mpu6050-raw',
  desc: 'Reads the MPU6050 with plain Wire calls, no library: wake it, then read 14 bytes from register 0x3B and combine them into 16-bit values.' }, () => {
  const b = PB('arduino_uno');
  b.add('imu', 'mpu6050', {}, { roll: 20 }).ws('mcu:5V>imu:VCC imu:GND>mcu:GND mcu:SCL>imu:SCL mcu:SDA>imu:SDA');
  b.code(`
#include <Wire.h>
// MPU6050 raw registers.
// Register 0x6B = power management (write 0 to wake the chip).
// Registers 0x3B..0x48 = accel X/Y/Z, temperature, gyro X/Y/Z, each a
// signed 16-bit value sent high byte first.
const int MPU = 0x68;

int16_t read16() {
  int16_t hi = Wire.read();
  int16_t lo = Wire.read();
  return (hi << 8) | lo;
}

void setup() {
  Serial.begin(9600);
  Wire.begin();
  Wire.beginTransmission(MPU);
  Wire.write(0x6B);
  Wire.write(0);
  Wire.endTransmission();
}

void loop() {
  Wire.beginTransmission(MPU);
  Wire.write(0x3B);                 // start at ACCEL_XOUT_H
  Wire.endTransmission();
  Wire.requestFrom(MPU, 14);
  int16_t ax = read16(), ay = read16(), az = read16();
  int16_t temp = read16();
  int16_t gx = read16(), gy = read16(), gz = read16();
  // ±2 g range: 16384 counts per g. Temperature: raw/340 + 36.53.
  Serial.print("ax "); Serial.print(ax / 16384.0, 2);
  Serial.print(" ay "); Serial.print(ay / 16384.0, 2);
  Serial.print(" az "); Serial.print(az / 16384.0, 2);
  Serial.print("  T "); Serial.println(temp / 340.0 + 36.53, 1);
  delay(300);
}
`);
  return b.done();
});

proj('servo-stabilizer', { title: 'Servo levelling platform', cat: 'Robots and motion', level: 'Intermediate', board: 'esp32_devkit', topic: 'servo-stabilizer',
  desc: 'An MPU6050 measures roll and a servo turns the opposite way to keep a platform level, like a one-axis camera gimbal.' }, () => {
  const b = PB('esp32_devkit');
  b.add('imu', 'mpu6050', {}, { roll: 25 }).ws('mcu:3V3>imu:VCC imu:GND>mcu:GND mcu:D22>imu:SCL mcu:D21>imu:SDA');
  b.add('sv', 'servo').ws('mcu:VIN>sv:V+ sv:GND>mcu:GND mcu:D13>sv:SIG');
  b.code(`
#include <Adafruit_MPU6050.h>
#include <ESP32Servo.h>
// Servo levelling platform: servo angle = 90° minus the measured roll.
Adafruit_MPU6050 mpu;
Servo servo;
float smooth = 0;

void setup() {
  Serial.begin(115200);
  mpu.begin();
  servo.attach(13);
}

void loop() {
  sensors_event_t a, g, t;
  mpu.getEvent(&a, &g, &t);
  float roll = atan2(a.acceleration.y, a.acceleration.z) * RAD_TO_DEG;
  smooth = smooth * 0.7 + roll * 0.3;          // calm the motion
  servo.write(constrain(90 - smooth, 0, 180));
  Serial.printf("roll %.1f -> servo %.0f\\n", smooth, constrain(90 - smooth, 0, 180));
  delay(20);
}
`);
  return b.done();
});

/* ===================== Temperature ===================== */

proj('ds18b20-two', { title: 'Two-probe thermometer', cat: 'Sensors', board: 'esp32_devkit', topic: 'onewire-thermometers',
  desc: 'Two DS18B20 probes share one data pin with a single 4.7 kΩ pull-up. The serial monitor lists both and the difference between them.' }, () => {
  const b = PB('esp32_devkit');
  b.add('t1', 'ds18b20', {}, { t: 21.5 }).add('t2', 'ds18b20', {}, { t: 27 }).add('rpu', 'resistor', { r: '4.7k' });
  b.ws('mcu:3V3>t1:VDD t1:GND>mcu:GND mcu:3V3>t2:VDD t2:GND>mcu:GND t1:DQ>mcu:D4 t2:DQ>mcu:D4 mcu:3V3>rpu:A rpu:B>mcu:D4');
  b.code(`
#include <OneWire.h>
#include <DallasTemperature.h>
// Two-probe thermometer on one 1-Wire bus.
OneWire bus(4);
DallasTemperature sensors(&bus);

void setup() {
  Serial.begin(115200);
  sensors.begin();
  Serial.printf("Found %d sensors\\n", sensors.getDeviceCount());
}

void loop() {
  sensors.requestTemperatures();          // all sensors convert at once (~750 ms)
  float a = sensors.getTempCByIndex(0);
  float b = sensors.getTempCByIndex(1);
  if (a == DEVICE_DISCONNECTED_C || b == DEVICE_DISCONNECTED_C) {
    Serial.println("Sensor missing: check the 4.7k pull-up");
  } else {
    Serial.printf("Inside %.2f C  Outside %.2f C  Difference %.2f C\\n", a, b, b - a);
  }
  delay(1000);
}
`);
  return b.done();
});

proj('aquarium-heater', { title: 'Aquarium heater controller', cat: 'Home and safety', board: 'esp32_devkit', topic: 'aquarium-heater-thermostat',
  desc: 'A waterproof DS18B20 probe and a relay keep water at 25 °C ± 0.5. A TM1637 shows the temperature with one decimal place.' }, () => {
  const b = PB('esp32_devkit');
  b.add('probe', 'ds18b20', {}, { t: 24.2 }).add('rpu', 'resistor', { r: '4.7k' });
  b.ws('mcu:3V3>probe:VDD probe:GND>mcu:GND probe:DQ>mcu:D4 mcu:3V3>rpu:A rpu:B>mcu:D4');
  b.add('rel', 'relay').ws('mcu:VIN>rel:VCC rel:GND>mcu:GND mcu:D26>rel:IN');
  b.add('disp', 'tm1637').ws('mcu:D18>disp:CLK mcu:D19>disp:DIO mcu:3V3>disp:VCC disp:GND>mcu:GND');
  b.code(`
#include <OneWire.h>
#include <DallasTemperature.h>
#include <TM1637Display.h>
// Aquarium heater controller with a 1 °C band (24.5 on, 25.5 off).
OneWire bus(4);
DallasTemperature probe(&bus);
TM1637Display display(18, 19);
const int RELAY = 26;
const float SET = 25.0, BAND = 0.5;
bool heating = false;

void setup() {
  Serial.begin(115200);
  pinMode(RELAY, OUTPUT);
  probe.begin();
  display.setBrightness(4);
}

void loop() {
  probe.requestTemperatures();
  float t = probe.getTempCByIndex(0);
  if (t == DEVICE_DISCONNECTED_C) {          // fail safe: no reading = heater off
    heating = false;
    Serial.println("Probe lost!");
  } else {
    if (t < SET - BAND) heating = true;
    if (t > SET + BAND) heating = false;
    display.showNumberDecEx((int)(t * 10), 0x20, false, 3, 0);   // 24.2 → "242" with a dot
    Serial.printf("%.2f C  heater %s\\n", t, heating ? "ON" : "off");
  }
  digitalWrite(RELAY, heating);
  delay(1000);
}
`);
  return b.done();
});

proj('lm35-fan', { title: 'LM35 fan speed', cat: 'Sensors', board: 'arduino_uno', topic: 'kit-lm35-a0',
  desc: 'An LM35 on A0 gives 10 mV per °C. Above 25 °C an LED (standing in for a fan) brightens with the temperature.' }, () => {
  const b = PB('arduino_uno');
  b.add('lm', 'lm35', {}, { t: 29 }).ws('mcu:5V>lm:VCC lm:OUT>mcu:A0 lm:GND>mcu:GND');
  b.led('d1', 'D9', 'blue');
  b.code(`
// LM35 fan speed. 10-bit ADC on 5 V: each count is 5000/1024 ≈ 4.9 mV,
// so °C = counts × 0.488.
void setup() {
  Serial.begin(9600);
}

void loop() {
  float c = analogRead(A0) * 500.0 / 1024.0;
  int duty = constrain(map((int)c, 25, 40, 0, 255), 0, 255);   // 25 °C off, 40 °C full
  analogWrite(9, duty);
  Serial.print(c, 1); Serial.print(" C  fan "); Serial.println(duty);
  delay(500);
}
`);
  return b.done();
});

proj('tmp36-fahrenheit', { title: 'TMP36 °C and °F', cat: 'Sensors', board: 'esp32_devkit', topic: 'lm34-fahrenheit',
  desc: 'A TMP36 reads temperature through its 0.5 V offset; both Celsius and Fahrenheit appear on the LCD.' }, () => {
  const b = PB('esp32_devkit');
  b.add('tmp', 'tmp36', {}, { t: 21 }).ws('mcu:3V3>tmp:VCC tmp:OUT>mcu:D34 tmp:GND>mcu:GND');
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.code(`
#include <LiquidCrystal_I2C.h>
// TMP36: Vout = 0.5 V + 10 mV per °C. analogReadMilliVolts gives a
// calibrated reading on the ESP32.
LiquidCrystal_I2C lcd(0x27, 16, 2);

void setup() {
  lcd.init(); lcd.backlight();
}

void loop() {
  float mv = analogReadMilliVolts(34);
  float c = (mv - 500.0) / 10.0;
  float f = c * 9.0 / 5.0 + 32.0;
  lcd.setCursor(0, 0); lcd.print("Celsius    "); lcd.print(c, 1);
  lcd.setCursor(0, 1); lcd.print("Fahrenheit "); lcd.print(f, 1);
  delay(500);
}
`);
  return b.done();
});

/* ===================== IR remote ===================== */

proj('ir-decoder', { title: 'IR remote decoder', cat: 'Inputs', board: 'esp32_devkit', topic: 'ir-decoder',
  desc: 'Click any key on the remote and the serial monitor prints its NEC command code, ready to use in your own projects.' }, () => {
  const b = PB('esp32_devkit');
  b.add('ir', 'ir_receiver').ws('mcu:D15>ir:OUT ir:GND>mcu:GND mcu:3V3>ir:VCC');
  b.code(`
#include <IRremote.hpp>
// IR remote decoder (IRremote 4.x).
// The NEC protocol sends an address and an 8-bit command per key.
const int IR_PIN = 15;

void setup() {
  Serial.begin(115200);
  IrReceiver.begin(IR_PIN, ENABLE_LED_FEEDBACK);
  Serial.println("Press keys on the remote");
}

void loop() {
  if (IrReceiver.decode()) {
    Serial.print("Command 0x");
    Serial.println(IrReceiver.decodedIRData.command, HEX);
    IrReceiver.printIRResultShort(&Serial);
    IrReceiver.resume();            // ready for the next key
  }
}
`);
  return b.done();
});

proj('ir-rgb-lamp', { title: 'Remote-controlled RGB lamp', cat: 'Home and safety', board: 'esp32_devkit', topic: 'kit-ir-remote-rgb',
  desc: 'Keys 1, 2 and 3 pick red, green or blue, + and - change brightness and the play key switches the lamp on and off.' }, () => {
  const b = PB('esp32_devkit');
  b.add('ir', 'ir_receiver').ws('mcu:D15>ir:OUT ir:GND>mcu:GND mcu:3V3>ir:VCC');
  b.group(() => b.add('rr', 'resistor', { r: '220' }).add('rg', 'resistor', { r: '220' }).add('rb', 'resistor', { r: '220' }).add('rgb', 'rgb_led'));
  b.ws('mcu:D25>rr:A rr:B>rgb:R mcu:D26>rg:A rg:B>rgb:G mcu:D27>rb:A rb:B>rgb:B rgb:K>mcu:GND');
  b.code(`
#include <IRremote.hpp>
// Remote-controlled RGB lamp. Command codes are from the common 21-key
// NEC remote: 1 = 0x0C, 2 = 0x18, 3 = 0x5E, + = 0x15, - = 0x07, play = 0x43.
const int R = 25, G = 26, B = 27;
int color = 0;           // 0 red, 1 green, 2 blue
int level = 150;         // brightness 0..255
bool on = true;

void apply() {
  int v = on ? level : 0;
  ledcWrite(R, color == 0 ? v : 0);
  ledcWrite(G, color == 1 ? v : 0);
  ledcWrite(B, color == 2 ? v : 0);
}

void setup() {
  Serial.begin(115200);
  ledcAttach(R, 5000, 8); ledcAttach(G, 5000, 8); ledcAttach(B, 5000, 8);
  IrReceiver.begin(15);
  apply();
}

void loop() {
  if (!IrReceiver.decode()) return;
  switch (IrReceiver.decodedIRData.command) {
    case 0x0C: color = 0; break;
    case 0x18: color = 1; break;
    case 0x5E: color = 2; break;
    case 0x15: level = min(255, level + 35); break;
    case 0x07: level = max(10, level - 35); break;
    case 0x43: on = !on; break;
  }
  Serial.printf("color %d level %d %s\\n", color, level, on ? "on" : "off");
  apply();
  IrReceiver.resume();
}
`);
  return b.done();
});

proj('ir-relays', { title: 'IR-controlled relays', cat: 'Home and safety', board: 'arduino_uno', topic: 'ir-remote-relays',
  desc: 'Keys 1 and 2 on the remote toggle two relays, using the older IRremote 2.x style that many tutorials still show.' }, () => {
  const b = PB('arduino_uno');
  b.add('ir', 'ir_receiver').ws('mcu:D11>ir:OUT ir:GND>mcu:GND mcu:5V>ir:VCC');
  b.add('r1', 'relay').add('r2', 'relay').ws('mcu:5V>r1:VCC r1:GND>mcu:GND mcu:D7>r1:IN mcu:5V>r2:VCC r2:GND>mcu:GND mcu:D8>r2:IN');
  b.code(`
#include <IRremote.h>
// IR-controlled relays, IRremote 2.x API.
// Older versions report the whole 32-bit NEC frame: key 1 = 0xFF30CF,
// key 2 = 0xFF18E7 on the common remote.
IRrecv irrecv(11);
decode_results results;
bool relay1 = false, relay2 = false;

void setup() {
  Serial.begin(9600);
  pinMode(7, OUTPUT);
  pinMode(8, OUTPUT);
  irrecv.enableIRIn();
}

void loop() {
  if (irrecv.decode(&results)) {
    Serial.println(results.value, HEX);
    if (results.value == 0xFF30CF) relay1 = !relay1;
    if (results.value == 0xFF18E7) relay2 = !relay2;
    digitalWrite(7, relay1);
    digitalWrite(8, relay2);
    irrecv.resume();
  }
}
`);
  return b.done();
});

/* ===================== RFID ===================== */

proj('rfid-door', { title: 'RFID door lock', cat: 'Home and safety', level: 'Intermediate', board: 'esp32_devkit', topic: 'rfid-door',
  desc: 'Only the white card opens the servo lock; the blue fob is refused. Click a tag to hold it on the reader. Change the allowed UID in the sketch.' }, () => {
  const b = PB('esp32_devkit');
  b.add('rf', 'rc522').ws('mcu:D5>rf:SDA mcu:D18>rf:SCK mcu:D23>rf:MOSI mcu:D19>rf:MISO rf:GND>mcu:GND mcu:D22>rf:RST mcu:3V3>rf:3V3');
  b.add('sv', 'servo').ws('mcu:VIN>sv:V+ sv:GND>mcu:GND mcu:D13>sv:SIG');
  b.led('dg', 'D26', 'green').led('dr', 'D27', 'red');
  b.code(`
#include <SPI.h>
#include <MFRC522.h>
#include <ESP32Servo.h>
// RFID door lock. A tag's UID is a few bytes; we compare it to the one
// allowed UID. Default ESP32 SPI pins: SCK 18, MISO 19, MOSI 23.
MFRC522 rfid(5, 22);           // SS (SDA), RST
Servo lock;
const byte ALLOWED[4] = {0xDE, 0xAD, 0xBE, 0xEF};
const int GREEN = 26, RED = 27;

bool allowed() {
  if (rfid.uid.size != 4) return false;
  for (int i = 0; i < 4; i++) if (rfid.uid.uidByte[i] != ALLOWED[i]) return false;
  return true;
}

void setup() {
  Serial.begin(115200);
  SPI.begin();
  rfid.PCD_Init();
  lock.attach(13);
  lock.write(0);
  pinMode(GREEN, OUTPUT); pinMode(RED, OUTPUT);
  Serial.println("Hold a tag on the reader");
}

void loop() {
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;
  Serial.print("UID:");
  for (int i = 0; i < rfid.uid.size; i++) Serial.printf(" %02X", rfid.uid.uidByte[i]);
  Serial.println();
  if (allowed()) {
    Serial.println("Access granted");
    digitalWrite(GREEN, HIGH); lock.write(90);
    delay(3000);
    lock.write(0); digitalWrite(GREEN, LOW);
  } else {
    Serial.println("Access denied");
    for (int i = 0; i < 3; i++) { digitalWrite(RED, HIGH); delay(150); digitalWrite(RED, LOW); delay(150); }
  }
  rfid.PICC_HaltA();
}
`);
  return b.done();
});

proj('rfid-attendance', { title: 'RFID attendance board', cat: 'Displays', board: 'esp32_devkit', topic: 'rfid-attendance',
  desc: 'Each known tag has a name. Tapping it toggles that person in or out, and the LCD shows who arrived last and how many are in.' }, () => {
  const b = PB('esp32_devkit');
  b.add('rf', 'rc522').ws('mcu:D5>rf:SDA mcu:D18>rf:SCK mcu:D23>rf:MOSI mcu:D19>rf:MISO rf:GND>mcu:GND mcu:D4>rf:RST mcu:3V3>rf:3V3');
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.code(`
#include <SPI.h>
#include <MFRC522.h>
#include <LiquidCrystal_I2C.h>
// RFID attendance board. Known tags are matched by their first UID byte
// here to keep the table short; use all bytes in a real system.
MFRC522 rfid(5, 4);
LiquidCrystal_I2C lcd(0x27, 16, 2);
const byte IDS[2] = {0xDE, 0x4A};
const char* NAMES[2] = {"Asha", "Ben"};
bool present[2] = {false, false};

void setup() {
  SPI.begin();
  rfid.PCD_Init();
  lcd.init(); lcd.backlight();
  lcd.print("Tap your tag");
}

void loop() {
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;
  int who = -1;
  for (int i = 0; i < 2; i++) if (rfid.uid.uidByte[0] == IDS[i]) who = i;
  lcd.clear();
  if (who < 0) {
    lcd.print("Unknown tag");
  } else {
    present[who] = !present[who];
    lcd.print(NAMES[who]);
    lcd.print(present[who] ? " in" : " out");
    int n = 0;
    for (int i = 0; i < 2; i++) if (present[i]) n++;
    lcd.setCursor(0, 1); lcd.print("Present: "); lcd.print(n);
  }
  rfid.PICC_HaltA();
}
`);
  return b.done();
});

/* ===================== Weighing ===================== */

proj('kitchen-scale', { title: 'Kitchen scale', cat: 'Sensors', board: 'esp32_devkit', topic: 'kitchen-scale',
  desc: 'A load cell and HX711 weigh up to 5 kg. The button tares (zeroes) the scale and the OLED shows grams in large digits.' }, () => {
  const b = PB('esp32_devkit');
  b.add('lc', 'hx711_loadcell', {}, { g: 250 }).ws('lc:GND>mcu:GND mcu:RX2>lc:DT mcu:D4>lc:SCK mcu:3V3>lc:VCC');
  b.btn('btn', 'D15');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`
#include <HX711.h>
#include <Adafruit_SSD1306.h>
// Kitchen scale. CALIBRATION converts raw counts to grams: put a known
// weight on, read get_value(), divide by the weight in grams.
HX711 scale;
Adafruit_SSD1306 display(128, 64, &Wire, -1);
const float CALIBRATION = 420.0;
const int TARE_BTN = 15;

void setup() {
  pinMode(TARE_BTN, INPUT_PULLUP);
  scale.begin(16, 4);            // DT, SCK
  scale.set_scale(CALIBRATION);
  scale.tare();                  // whatever is on it now reads as zero
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  display.setTextColor(SSD1306_WHITE);
}

void loop() {
  if (digitalRead(TARE_BTN) == LOW) scale.tare();
  float grams = scale.get_units(5);          // average of 5 readings
  if (abs(grams) < 0.5) grams = 0;           // hide tiny noise around zero
  display.clearDisplay();
  display.setTextSize(3);
  display.setCursor(0, 20);
  display.print(grams, 0);
  display.setTextSize(1);
  display.print(" g");
  display.display();
  delay(200);
}
`);
  return b.done();
});

/* ===================== Encoder ===================== */

proj('encoder-menu', { title: 'Rotary encoder menu', cat: 'Inputs', level: 'Intermediate', board: 'esp32_devkit', topic: 'rotary-encoder',
  desc: 'Turn the KY-040 to move through a menu on the LCD and press it to choose. Click the left or right side of the knob to turn it.' }, () => {
  const b = PB('esp32_devkit');
  b.add('enc', 'rotary_encoder').ws('enc:GND>mcu:GND mcu:3V3>enc:+ enc:SW>mcu:D4 enc:DT>mcu:D18 enc:CLK>mcu:D19');
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.code(`
#include <LiquidCrystal_I2C.h>
// Rotary encoder menu.
// On each falling edge of CLK, DT tells the direction: DT HIGH means the
// knob turned clockwise, LOW means counter-clockwise.
const int CLK = 19, DT = 18, SW = 4;
LiquidCrystal_I2C lcd(0x27, 16, 2);
const char* ITEMS[] = {"Brightness", "Volume", "Timer", "Language", "About"};
const int N = 5;
int sel = 0, lastClk = HIGH, lastSw = HIGH;

void draw() {
  lcd.clear();
  lcd.print("> "); lcd.print(ITEMS[sel]);
  lcd.setCursor(2, 1); lcd.print(ITEMS[(sel + 1) % N]);
}

void setup() {
  Serial.begin(115200);
  pinMode(CLK, INPUT); pinMode(DT, INPUT); pinMode(SW, INPUT_PULLUP);
  lcd.init(); lcd.backlight();
  draw();
}

void loop() {
  int clk = digitalRead(CLK);
  if (clk == LOW && lastClk == HIGH) {
    sel = (digitalRead(DT) == HIGH) ? (sel + 1) % N : (sel + N - 1) % N;
    draw();
  }
  lastClk = clk;
  int sw = digitalRead(SW);
  if (sw == LOW && lastSw == HIGH) { Serial.printf("Chose: %s\\n", ITEMS[sel]); lcd.setCursor(15, 0); lcd.print("*"); }
  lastSw = sw;
  delay(1);
}
`);
  return b.done();
});

/* ===================== Sensor modules ===================== */

proj('plant-waterer', { title: 'Automatic plant waterer', cat: 'Home and safety', board: 'esp32_devkit', topic: 'plant-waterer',
  desc: 'When the soil moisture reading drops below 35 % a relay runs a pump for three seconds, then waits for the water to soak in.' }, () => {
  const b = PB('esp32_devkit');
  b.add('soil', 'soil_moisture', {}, { m: 25 }).ws('mcu:3V3>soil:VCC soil:GND>mcu:GND soil:AO>mcu:D34');
  b.add('rel', 'relay').ws('mcu:VIN>rel:VCC rel:GND>mcu:GND mcu:D26>rel:IN');
  b.add('pump', 'dc_motor').add('bat', 'battery_aa4').ws('bat:P>rel:COM rel:NO>pump:A pump:B>bat:N');
  b.code(`
// Automatic plant waterer.
// The probe reads HIGH when dry and lower when wet, so we turn the
// reading into a 0–100 % moisture value with DRY/WET calibration points.
const int SOIL = 34, PUMP = 26;
const int DRY = 3900, WET = 1100;     // raw readings in air and in water

void setup() {
  Serial.begin(115200);
  pinMode(PUMP, OUTPUT);
}

void loop() {
  int raw = analogRead(SOIL);
  int moisture = constrain(map(raw, DRY, WET, 0, 100), 0, 100);
  Serial.printf("moisture %d%%\\n", moisture);
  if (moisture < 35) {
    Serial.println("Watering...");
    digitalWrite(PUMP, HIGH);
    delay(3000);
    digitalWrite(PUMP, LOW);
    delay(5000);                      // let the water spread before measuring again
  }
  delay(1000);
}
`);
  return b.done();
});

proj('gas-leak-alarm', { title: 'Gas leak alarm', cat: 'Home and safety', board: 'esp32_devkit', topic: 'gas-leak-detector',
  desc: 'An MQ-2 sensor warms up for 20 seconds, then sounds a buzzer and flashes red when gas rises above the alarm level.' }, () => {
  const b = PB('esp32_devkit');
  b.add('gas', 'gas_mq2', {}, { ppm: 300 }).ws('mcu:3V3>gas:VCC gas:GND>mcu:GND gas:AO>mcu:D34 gas:DO>mcu:D35');
  b.led('dg', 'D18', 'green').led('dr', 'D19', 'red');
  b.add('bz', 'buzzer', { kind: 'active' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
// Gas leak alarm.
// MQ sensors need their heater to warm up before readings settle. The
// analog output rises with gas; the board's DO pin also goes LOW above
// its own threshold (set by the blue trimmer on a physical module).
const int AO = 34, DO_PIN = 35, GREEN = 18, RED = 19, BEEP = 25;
const int ALARM = 2600;                   // ADC level for the alarm

void setup() {
  Serial.begin(115200);
  pinMode(GREEN, OUTPUT); pinMode(RED, OUTPUT); pinMode(BEEP, OUTPUT);
  pinMode(DO_PIN, INPUT);
  Serial.println("Warming up...");
  for (int i = 20; i > 0; i--) { digitalWrite(GREEN, i % 2); delay(1000); }
  Serial.println("Ready");
}

void loop() {
  int level = analogRead(AO);
  bool danger = level > ALARM || digitalRead(DO_PIN) == LOW;
  digitalWrite(GREEN, !danger);
  digitalWrite(RED, danger && (millis() / 200) % 2);
  digitalWrite(BEEP, danger);
  Serial.printf("gas %d %s\\n", level, danger ? "ALARM" : "ok");
  delay(200);
}
`);
  return b.done();
});

proj('clap-switch', { title: 'Clap switch', cat: 'Sound', board: 'esp32_devkit', topic: 'clap-switch',
  desc: 'Two loud sounds within a second toggle a lamp. Push the sound level above 75 dB twice to clap.' }, () => {
  const b = PB('esp32_devkit');
  b.add('mic', 'sound_sensor', {}, { db: 40 }).ws('mic:AO>mcu:D34 mic:GND>mcu:GND mcu:3V3>mic:VCC mic:DO>mcu:D35');
  b.led('d1', 'D18', 'yellow');
  b.code(`
// Clap switch. The sound module's DO pin goes LOW on a loud sound.
// We count claps: two within a second toggles the lamp.
const int MIC = 35, LAMP = 18;
bool lamp = false;
int claps = 0;
unsigned long firstClap = 0, lastEdge = 0;
int last = HIGH;

void setup() {
  Serial.begin(115200);
  pinMode(MIC, INPUT);
  pinMode(LAMP, OUTPUT);
}

void loop() {
  int s = digitalRead(MIC);
  if (s == LOW && last == HIGH && millis() - lastEdge > 120) {   // new clap (ignore echoes)
    lastEdge = millis();
    if (claps == 0) firstClap = millis();
    claps++;
    Serial.printf("clap %d\\n", claps);
  }
  last = s;
  if (claps >= 2) {
    lamp = !lamp;
    digitalWrite(LAMP, lamp);
    Serial.println(lamp ? "Lamp on" : "Lamp off");
    claps = 0;
  }
  if (claps == 1 && millis() - firstClap > 1000) claps = 0;       // too slow, start over
  delay(2);
}
`);
  return b.done();
});

proj('flame-alarm', { title: 'Flame alarm', cat: 'Home and safety', board: 'arduino_uno', topic: 'flame-alarm',
  desc: 'A flame sensor and a buzzer: the closer the flame, the faster the beeps. Raise the flame slider to test it.' }, () => {
  const b = PB('arduino_uno');
  b.add('fl', 'flame_sensor', {}, { f: 0 }).ws('fl:AO>mcu:A0 fl:GND>mcu:GND mcu:5V>fl:VCC fl:DO>mcu:D2');
  b.add('bz', 'buzzer', { kind: 'active' }).ws('mcu:D8>bz:P bz:N>mcu:GND');
  b.code(`
// Flame alarm. The flame sensor's analog output drops as IR from a
// flame increases, so a lower reading means a closer fire.
void setup() {
  Serial.begin(9600);
  pinMode(8, OUTPUT);
}

void loop() {
  int v = analogRead(A0);              // ~970 with no flame
  Serial.println(v);
  if (v < 700) {
    int gap = map(v, 100, 700, 50, 600);   // closer = shorter gaps
    digitalWrite(8, HIGH); delay(80);
    digitalWrite(8, LOW);  delay(gap);
  } else {
    delay(100);
  }
}
`);
  return b.done();
});

proj('water-tank', { title: 'Water tank level', cat: 'Sensors', board: 'esp32_devkit', topic: 'water-tank-level',
  desc: 'A water level sensor drives a five-LED gauge and switches a fill pump relay on when low and off when nearly full.' }, () => {
  const b = PB('esp32_devkit');
  b.add('wl', 'water_level', {}, { mm: 12 }).ws('wl:S>mcu:D34 mcu:3V3>wl:VCC wl:GND>mcu:GND');
  ['D13', 'D12', 'D14', 'D27', 'D26'].forEach((p, i) => b.led('d' + i, p, i < 1 ? 'red' : 'blue'));
  b.add('rel', 'relay').ws('mcu:VIN>rel:VCC rel:GND>mcu:GND mcu:D25>rel:IN');
  b.code(`
// Water tank level with automatic fill.
// Pump turns on below 20 % and off above 80 %: the gap between the two
// stops it switching on and off with every ripple.
const int SENSOR = 34, PUMP = 25;
const int LEDS[] = {13, 12, 14, 27, 26};
const int FULL = 3500;           // reading at the top of the sensor
bool pump = false;

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 5; i++) pinMode(LEDS[i], OUTPUT);
  pinMode(PUMP, OUTPUT);
}

void loop() {
  int pct = constrain(map(analogRead(SENSOR), 0, FULL, 0, 100), 0, 100);
  for (int i = 0; i < 5; i++) digitalWrite(LEDS[i], pct > i * 20);
  if (pct < 20) pump = true;
  if (pct > 80) pump = false;
  digitalWrite(PUMP, pump);
  Serial.printf("level %d%%  pump %s\\n", pct, pump ? "on" : "off");
  delay(300);
}
`);
  return b.done();
});

proj('rain-window', { title: 'Rain-closing window', cat: 'Home and safety', board: 'esp32_devkit', topic: 'rain-detector',
  desc: 'When the rain sensor gets wet a servo closes the window; it opens again after the plate has been dry for ten seconds.' }, () => {
  const b = PB('esp32_devkit');
  b.add('rain', 'rain_sensor').ws('mcu:3V3>rain:VCC rain:GND>mcu:GND rain:DO>mcu:D4 rain:AO>mcu:D34');
  b.add('sv', 'servo').ws('mcu:VIN>sv:V+ sv:GND>mcu:GND mcu:D13>sv:SIG');
  b.code(`
#include <ESP32Servo.h>
// Rain-closing window. DO is LOW while the plate is wet.
const int RAIN = 4, OPEN = 90, CLOSED = 0;
Servo window;
unsigned long dryFor = 0, lastCheck = 0;
bool open = true;

void setup() {
  Serial.begin(115200);
  pinMode(RAIN, INPUT);
  window.attach(13);
  window.write(OPEN);
}

void loop() {
  bool wet = digitalRead(RAIN) == LOW;
  unsigned long now = millis();
  if (wet) {
    dryFor = 0;
    if (open) { window.write(CLOSED); open = false; Serial.println("Rain! Closing"); }
  } else {
    dryFor += now - lastCheck;
    if (!open && dryFor > 10000) { window.write(OPEN); open = true; Serial.println("Dry again, opening"); }
  }
  lastCheck = now;
  delay(100);
}
`);
  return b.done();
});

proj('object-counter', { title: 'Conveyor object counter', cat: 'Sensors', board: 'arduino_uno', topic: 'object-counter',
  desc: 'An IR obstacle sensor counts items passing on a conveyor and a TM1637 shows the total. Move the slider under 10 cm and back to pass one item.' }, () => {
  const b = PB('arduino_uno');
  b.add('ir', 'ir_obstacle', {}, { cm: 30 }).ws('mcu:5V>ir:VCC ir:GND>mcu:GND ir:OUT>mcu:D2');
  b.add('disp', 'tm1637').ws('mcu:D3>disp:CLK mcu:D4>disp:DIO mcu:5V>disp:VCC disp:GND>mcu:GND');
  b.code(`
#include <TM1637Display.h>
// Conveyor object counter. OUT is LOW while an object is in front of the
// sensor; counting on the HIGH→LOW change counts each object once.
TM1637Display display(3, 4);
int count = 0, last = HIGH;

void setup() {
  pinMode(2, INPUT);
  display.setBrightness(5);
  display.showNumberDec(0);
}

void loop() {
  int s = digitalRead(2);
  if (s == LOW && last == HIGH) display.showNumberDec(++count);
  last = s;
  delay(5);
}
`);
  return b.done();
});

proj('tilt-alarm', { title: 'Tilt alarm', cat: 'Home and safety', board: 'esp32_devkit', topic: 'ky020-tilt-alarm',
  desc: 'A ball tilt switch guards something that should stay upright. Tip it past 45° and a buzzer sounds until it is set straight again.' }, () => {
  const b = PB('esp32_devkit');
  b.add('tilt', 'tilt_switch').ws('mcu:D4>tilt:A tilt:B>mcu:GND');
  b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.code(`
// Tilt alarm. Upright = ball closes the switch = pin reads LOW.
const int TILT = 4, BUZZER = 25;

void setup() {
  Serial.begin(115200);
  pinMode(TILT, INPUT_PULLUP);
}

void loop() {
  if (digitalRead(TILT) == HIGH) {           // contact open: tipped over
    tone(BUZZER, 2000); delay(150);
    tone(BUZZER, 1500); delay(150);
  } else {
    noTone(BUZZER);
    delay(50);
  }
}
`);
  return b.done();
});

proj('reed-door-log', { title: 'Door open timer', cat: 'Home and safety', board: 'esp32_devkit', topic: 'door-sensor',
  desc: 'A reed switch and magnet detect the door. The ESP32 logs each opening and warns if the door is left open for more than 30 seconds.' }, () => {
  const b = PB('esp32_devkit');
  b.add('reed', 'reed_switch', {}, { mm: 5 }).ws('mcu:D4>reed:A reed:B>mcu:GND');
  b.led('d1', 'D18', 'red');
  b.code(`
// Door open timer. The magnet on the door holds the reed switch closed
// (LOW); when the door opens the pull-up makes the pin read HIGH.
const int REED = 4, WARN = 18;
bool wasOpen = false;
unsigned long openedAt = 0;
int openings = 0;

void setup() {
  Serial.begin(115200);
  pinMode(REED, INPUT_PULLUP);
  pinMode(WARN, OUTPUT);
}

void loop() {
  bool open = digitalRead(REED) == HIGH;
  if (open && !wasOpen) { openedAt = millis(); openings++; Serial.printf("Door opened (#%d)\\n", openings); }
  if (!open && wasOpen) Serial.printf("Door closed after %lu s\\n", (millis() - openedAt) / 1000);
  wasOpen = open;
  bool tooLong = open && millis() - openedAt > 30000;
  digitalWrite(WARN, tooLong && (millis() / 300) % 2);
  delay(50);
}
`);
  return b.done();
});

proj('quake-detector', { title: 'Shake detector', cat: 'Sensors', board: 'esp32_devkit', topic: 'vibration-alarm',
  desc: 'A vibration switch counts contact bounces per second as a rough shake strength, plotted in the serial plotter and shown on a bar of LEDs.' }, () => {
  const b = PB('esp32_devkit');
  b.add('vib', 'vibration_switch').ws('mcu:D4>vib:A vib:B>mcu:GND');
  ['D13', 'D12', 'D14', 'D27'].forEach((p, i) => b.led('d' + i, p, i < 2 ? 'yellow' : 'red'));
  b.code(`
// Shake detector. Each bounce of the spring contact is one edge; edges
// per 200 ms window give a rough intensity.
const int VIB = 4;
const int LEDS[] = {13, 12, 14, 27};
int edges = 0, last = HIGH;
unsigned long windowStart = 0;

void setup() {
  Serial.begin(115200);
  pinMode(VIB, INPUT_PULLUP);
  for (int i = 0; i < 4; i++) pinMode(LEDS[i], OUTPUT);
}

void loop() {
  int s = digitalRead(VIB);
  if (s != last) edges++;
  last = s;
  if (millis() - windowStart >= 200) {
    int level = min(4, edges / 4);
    for (int i = 0; i < 4; i++) digitalWrite(LEDS[i], i < level);
    Serial.printf("shake:%d\\n", edges);
    edges = 0;
    windowStart = millis();
  }
  delay(1);
}
`);
  return b.done();
});
