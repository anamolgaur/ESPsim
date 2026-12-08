/* =====================================================================
 * ESPSIM — project library, batch 5: MicroPython
 * ---------------------------------------------------------------------
 * The same kind of maker projects, written in MicroPython for the ESP32,
 * the Raspberry Pi Pico and the ESP8266. The code runs on ESPSIM's
 * MicroPython runtime (micropython.js); on a real board each program is
 * saved as main.py. Written for ESPSIM.
 * ===================================================================== */

TEMPLATE_CATS.splice(TEMPLATE_CATS.indexOf('Arduino'), 0, 'MicroPython');
const mpy = (id, meta, build) => proj(id, Object.assign({ cat: 'MicroPython' }, meta), build);

/* ===================== first steps ===================== */

mpy('mpy-blink', { title: 'MicroPython blink', board: 'esp32_devkit', topic: 'micropython-blink',
  desc: 'The first MicroPython program: an LED on GPIO 13 and the board\'s own blue LED blink in turn, and the console counts each blink.' }, () => {
  const b = PB('esp32_devkit');
  b.led('d1', 'D13', 'red');
  b.code(`
# MicroPython blink. On a real board save this file as main.py.
from machine import Pin
import time

led = Pin(13, Pin.OUT)       # external LED on GPIO 13
onboard = Pin(2, Pin.OUT)    # the DevKit's blue LED is on GPIO 2

count = 0
while True:
    led.on()
    onboard.off()
    time.sleep(0.5)
    led.off()
    onboard.on()
    time.sleep(0.5)
    count += 1
    print("blinks:", count)
`);
  return b.done();
});

mpy('mpy-button-irq', { title: 'Button interrupt toggle', board: 'esp32_devkit', topic: 'micropython-button-interrupt',
  desc: 'Each press of the button flips the LED, using a pin interrupt. A short time check ignores the contact bounce.' }, () => {
  const b = PB('esp32_devkit');
  b.btn('btn', 'D4');
  b.led('d1', 'D13', 'green');
  b.code(`
# Button interrupt toggle.
# The button pulls GPIO 4 to ground; the internal pull-up holds it at 1
# otherwise, so a press is a falling edge.
from machine import Pin
import time

led = Pin(13, Pin.OUT)
button = Pin(4, Pin.IN, Pin.PULL_UP)
last = 0          # time of the last accepted press (ms)
presses = 0

def pressed(pin):
    global last, presses
    now = time.ticks_ms()
    if time.ticks_diff(now, last) > 200:    # ignore bounces within 200 ms
        last = now
        presses += 1
        led.value(not led.value())

button.irq(trigger=Pin.IRQ_FALLING, handler=pressed)

shown = 0
while True:
    if presses != shown:
        shown = presses
        print("press", shown, "LED", "on" if led.value() else "off")
    time.sleep_ms(50)
`);
  return b.done();
});

mpy('mpy-pwm-fade', { title: 'LED fade with PWM', board: 'esp32_devkit', topic: 'micropython-pwm-fade',
  desc: 'An LED breathes in and out. PWM switches the pin a thousand times a second and duty_u16 sets how much of each cycle it is on.' }, () => {
  const b = PB('esp32_devkit');
  b.led('d1', 'D13', 'blue');
  b.code(`
# LED fade with PWM.
# duty_u16 runs from 0 (always off) to 65535 (always on).
from machine import Pin, PWM
import time

led = PWM(Pin(13), freq=1000)

while True:
    for d in range(0, 65536, 2048):     # brighter
        led.duty_u16(d)
        time.sleep_ms(30)
    for d in range(65535, -1, -2048):   # dimmer
        led.duty_u16(d)
        time.sleep_ms(30)
`);
  return b.done();
});

mpy('mpy-pot-brightness', { title: 'Knob controls brightness', board: 'esp32_devkit', topic: 'micropython-potentiometer',
  desc: 'A potentiometer on GPIO 34 sets an LED\'s brightness. The console shows the raw reading and the voltage.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pot', 'pot', {}, { pos: 0.4 }).ws('mcu:3V3>pot:L pot:W>mcu:D34 pot:R>mcu:GND');
  b.led('d1', 'D13', 'yellow');
  b.code(`
# Knob controls brightness.
# ATTN_11DB lets the ESP32's ADC read the whole 0-3.3 V range.
# Without it, anything above about 1 V reads as the maximum.
from machine import Pin, ADC, PWM
import time

pot = ADC(Pin(34))
pot.atten(ADC.ATTN_11DB)
led = PWM(Pin(13), freq=1000)

while True:
    raw = pot.read_u16()             # 0..65535
    led.duty_u16(raw)
    volts = pot.read_uv() / 1000000
    print("raw", raw, " volts {:.2f}".format(volts))
    time.sleep(0.3)
`);
  return b.done();
});

mpy('mpy-servo-sweep', { title: 'Servo sweep with PWM', board: 'esp32_devkit', topic: 'micropython-servo',
  desc: 'A servo sweeps from 0° to 180° and back. There is no servo library: a 50 Hz PWM signal whose pulse width sets the angle.' }, () => {
  const b = PB('esp32_devkit');
  b.add('sv', 'servo').ws('mcu:VIN>sv:V+ sv:GND>mcu:GND mcu:D13>sv:SIG');
  b.code(`
# Servo sweep with plain PWM.
# A hobby servo reads a pulse every 20 ms (50 Hz):
# 0.5 ms = 0 degrees, 1.5 ms = 90, 2.5 ms = 180.
from machine import Pin, PWM
import time

servo = PWM(Pin(13), freq=50)

def angle(deg):
    pulse_ns = 500000 + deg * 2000000 // 180
    servo.duty_ns(pulse_ns)

while True:
    for a in range(0, 181, 5):
        angle(a)
        time.sleep_ms(40)
    for a in range(180, -1, -5):
        angle(a)
        time.sleep_ms(40)
`);
  return b.done();
});

mpy('mpy-buzzer-melody', { title: 'Buzzer melody', board: 'esp32_devkit', topic: 'micropython-buzzer',
  desc: 'A passive buzzer plays a short tune. Each note is a PWM frequency; a duty of zero makes the gap between notes.' }, () => {
  const b = PB('esp32_devkit');
  b.add('bz', 'buzzer', { kind: 'passive' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.btn('btn', 'D4');
  b.code(`
# Buzzer melody: press the button to play it again.
from machine import Pin, PWM
import time

NOTES = {'C4': 262, 'D4': 294, 'E4': 330, 'F4': 349, 'G4': 392, 'A4': 440, 'B4': 494, 'C5': 523}
TUNE = [('C4', 1), ('C4', 1), ('G4', 1), ('G4', 1), ('A4', 1), ('A4', 1), ('G4', 2),
        ('F4', 1), ('F4', 1), ('E4', 1), ('E4', 1), ('D4', 1), ('D4', 1), ('C4', 2)]
BEAT = 250   # ms

buzzer = PWM(Pin(25), freq=440, duty_u16=0)
button = Pin(4, Pin.IN, Pin.PULL_UP)

def play():
    for name, beats in TUNE:
        buzzer.freq(NOTES[name])
        buzzer.duty_u16(32768)          # half on: loudest square wave
        time.sleep_ms(BEAT * beats - 30)
        buzzer.duty_u16(0)              # short gap
        time.sleep_ms(30)

play()
while True:
    if button.value() == 0:
        play()
    time.sleep_ms(20)
`);
  return b.done();
});

mpy('mpy-timer-blink', { title: 'Two timers, two LEDs', board: 'esp32_devkit', topic: 'micropython-timer',
  desc: 'Two hardware timers blink two LEDs at different rates while the main loop keeps printing. Nothing waits on anything else.' }, () => {
  const b = PB('esp32_devkit');
  b.led('d1', 'D13', 'red').led('d2', 'D12', 'green');
  b.code(`
# Two timers, two LEDs.
# Timer callbacks run on their own schedule, like interrupts.
from machine import Pin, Timer
import time

red = Pin(13, Pin.OUT)
green = Pin(12, Pin.OUT)

def flip_red(t):
    red.value(not red.value())

def flip_green(t):
    green.value(not green.value())

Timer(0).init(period=250, mode=Timer.PERIODIC, callback=flip_red)
Timer(1).init(period=700, mode=Timer.PERIODIC, callback=flip_green)

seconds = 0
while True:
    time.sleep(1)
    seconds += 1
    print("main loop still free:", seconds, "s")
`);
  return b.done();
});

mpy('mpy-reaction-timer', { title: 'Reaction timer', board: 'esp32_devkit', topic: 'micropython-reaction-game',
  desc: 'Wait for the LED, then press the button as fast as you can. ticks_ms measures your reaction; the console keeps your best time.' }, () => {
  const b = PB('esp32_devkit');
  b.btn('btn', 'D4');
  b.led('go', 'D13', 'green');
  b.code(`
# Reaction timer.
from machine import Pin
import time, random

led = Pin(13, Pin.OUT)
button = Pin(4, Pin.IN, Pin.PULL_UP)
best = None

def wait_release():
    while button.value() == 0:
        time.sleep_ms(10)

print("Press the button when the LED lights.")
while True:
    led.off()
    time.sleep_ms(random.randint(1500, 4000))
    if button.value() == 0:
        print("Too early! Let go and try again.")
        wait_release()
        continue
    led.on()
    start = time.ticks_ms()
    while button.value() == 1:
        time.sleep_ms(1)
    ms = time.ticks_diff(time.ticks_ms(), start)
    if best is None or ms < best:
        best = ms
    print("Reaction: {} ms   best: {} ms".format(ms, best))
    wait_release()
`);
  return b.done();
});

/* ===================== sensors and displays ===================== */

mpy('mpy-dht-oled', { title: 'DHT22 on an OLED', board: 'esp32_devkit', topic: 'micropython-dht-oled',
  desc: 'Temperature and humidity from a DHT22, shown on an SSD1306 OLED and printed to the console every two seconds.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('dht', 'dht22', {}, { t: 22.4, h: 48 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D4 mcu:3V3>rpu:A rpu:B>dht:DATA'));
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`
# DHT22 on an OLED.
from machine import Pin, SoftI2C
import dht, ssd1306, time

sensor = dht.DHT22(Pin(4))
i2c = SoftI2C(scl=Pin(22), sda=Pin(21))
oled = ssd1306.SSD1306_I2C(128, 64, i2c)

while True:
    try:
        sensor.measure()
        t = sensor.temperature()
        h = sensor.humidity()
    except OSError as e:
        print("sensor error:", e)
        time.sleep(2)
        continue
    oled.fill(0)
    oled.text("Room climate", 16, 0)
    oled.hline(0, 12, 128, 1)
    oled.text("Temp  {:5.1f} C".format(t), 0, 24)
    oled.text("Humid {:5.1f} %".format(h), 0, 40)
    oled.show()
    print("T={:.1f}C  H={:.1f}%".format(t, h))
    time.sleep(2)
`);
  return b.done();
});

mpy('mpy-neopixel-rainbow', { title: 'NeoPixel rainbow (MicroPython)', board: 'esp32_devkit', topic: 'micropython-neopixel',
  desc: 'A rainbow turns round a 12-LED NeoPixel ring. A small function turns a position on the colour wheel into red, green and blue.' }, () => {
  const b = PB('esp32_devkit');
  b.add('ring', 'neopixel_ring').ws('mcu:VIN>ring:VCC ring:GND>mcu:GND mcu:D23>ring:DIN');
  b.code(`
# NeoPixel rainbow.
from machine import Pin
import neopixel, time

N = 12
np = neopixel.NeoPixel(Pin(23), N)

def wheel(pos):
    # 0..255 -> a colour going red -> green -> blue -> red
    pos %= 256
    if pos < 85:
        return (255 - pos * 3, pos * 3, 0)
    if pos < 170:
        pos -= 85
        return (0, 255 - pos * 3, pos * 3)
    pos -= 170
    return (pos * 3, 0, 255 - pos * 3)

offset = 0
while True:
    for i in range(N):
        r, g, b = wheel(i * 256 // N + offset)
        np[i] = (r // 4, g // 4, b // 4)    # a quarter brightness is plenty
    np.write()
    offset = (offset + 4) % 256
    time.sleep_ms(30)
`);
  return b.done();
});

mpy('mpy-ds18b20', { title: 'DS18B20 thermometer', board: 'esp32_devkit', topic: 'micropython-ds18b20',
  desc: 'Two DS18B20 probes share one wire. The program finds both by their ROM codes and prints each temperature once a second.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('t1', 'ds18b20', {}, { t: 21.5 }).add('t2', 'ds18b20', {}, { t: 4.2 }).add('rpu', 'resistor', { r: '4.7k' }));
  b.ws('mcu:3V3>t1:VDD t1:GND>mcu:GND t1:DQ>mcu:D4 mcu:3V3>t2:VDD t2:GND>mcu:GND t2:DQ>mcu:D4 mcu:3V3>rpu:A rpu:B>mcu:D4');
  b.code(`
# DS18B20 thermometer: several probes on one 1-Wire pin.
from machine import Pin
import onewire, ds18x20, time
import ubinascii

bus = ds18x20.DS18X20(onewire.OneWire(Pin(4)))
roms = bus.scan()
print("found", len(roms), "sensor(s)")
for r in roms:
    print("  ROM", ubinascii.hexlify(r).decode())

while True:
    bus.convert_temp()
    time.sleep_ms(750)            # a 12-bit conversion takes up to 750 ms
    for i, r in enumerate(roms):
        print("probe", i + 1, ":", bus.read_temp(r), "C")
    time.sleep(1)
`);
  return b.done();
});

mpy('mpy-ultrasonic', { title: 'Ultrasonic distance (MicroPython)', board: 'esp32_devkit', topic: 'micropython-ultrasonic',
  desc: 'An HC-SR04 measures distance with time_pulse_us. Three LEDs show near, middle and far, and the console prints centimetres.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('us', 'hcsr04', {}, { cm: 35 }).add('rdiv1', 'resistor', { r: '1k' }).add('rdiv2', 'resistor', { r: '2k' }));
  b.ws('mcu:VIN>us:VCC us:GND>mcu:GND mcu:D5>us:TRIG us:ECHO>rdiv1:A rdiv1:B>mcu:D18 mcu:D18>rdiv2:A rdiv2:B>mcu:GND');
  b.led('near', 'D13', 'red').led('mid', 'D12', 'yellow').led('far', 'D14', 'green');
  b.code(`
# Ultrasonic distance.
# The HC-SR04 runs on 5 V, so its ECHO goes through a 1k/2k divider
# to bring the 5 V pulse down to about 3.3 V for the ESP32.
from machine import Pin, time_pulse_us
import time

trig = Pin(5, Pin.OUT, value=0)
echo = Pin(18, Pin.IN)
leds = [Pin(13, Pin.OUT), Pin(12, Pin.OUT), Pin(14, Pin.OUT)]

def distance_cm():
    trig.off(); time.sleep_us(2)
    trig.on(); time.sleep_us(10)     # a 10 us trigger pulse
    trig.off()
    t = time_pulse_us(echo, 1, 30000)
    if t < 0:
        return None                  # no echo: nothing in range
    return t / 58                    # sound: 58 us per cm, there and back

while True:
    d = distance_cm()
    zone = 3 if d is None else 0 if d < 20 else 1 if d < 60 else 2
    for i, led in enumerate(leds):
        led.value(i == zone)
    print("out of range" if d is None else "{:.1f} cm".format(d))
    time.sleep_ms(200)
`);
  return b.done();
});

mpy('mpy-i2c-scan', { title: 'I²C scanner', board: 'esp32_devkit', topic: 'micropython-i2c-scanner',
  desc: 'Lists every device answering on the I²C bus, in hex, and shows the count on the OLED. Try unplugging a wire and running it again.' }, () => {
  const b = PB('esp32_devkit');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.add('bmp', 'bmp280').ws('mcu:3V3>bmp:VCC bmp:GND>mcu:GND mcu:D22>bmp:SCL mcu:D21>bmp:SDA');
  b.add('imu', 'mpu6050').ws('mcu:3V3>imu:VCC imu:GND>mcu:GND mcu:D22>imu:SCL mcu:D21>imu:SDA');
  b.code(`
# I2C scanner.
from machine import Pin, I2C
import ssd1306, time

i2c = I2C(0, scl=Pin(22), sda=Pin(21), freq=400000)
found = i2c.scan()
print("I2C devices:", [hex(a) for a in found])

NAMES = {0x3C: "SSD1306 OLED", 0x76: "BMP280", 0x77: "BMP280", 0x68: "MPU6050", 0x27: "LCD backpack"}
for a in found:
    print("  0x{:02X}  {}".format(a, NAMES.get(a, "unknown")))

if 0x3C in found:
    oled = ssd1306.SSD1306_I2C(128, 64, i2c)
    oled.fill(0)
    oled.text("I2C scan", 0, 0)
    for row, a in enumerate(found):
        oled.text("0x{:02X} {}".format(a, NAMES.get(a, "?")[:10]), 0, 14 + row * 10)
    oled.show()
`);
  return b.done();
});

mpy('mpy-mpu6050-raw', { title: 'MPU6050 tilt (raw I²C)', board: 'esp32_devkit', topic: 'micropython-mpu6050',
  desc: 'Reads the MPU6050\'s accelerometer registers directly with readfrom_mem and works out the tilt angles. No driver library needed.' }, () => {
  const b = PB('esp32_devkit');
  b.add('imu', 'mpu6050', {}, { roll: 15, pitch: -10 }).ws('mcu:3V3>imu:VCC imu:GND>mcu:GND mcu:D22>imu:SCL mcu:D21>imu:SDA');
  b.code(`
# MPU6050 tilt from raw registers.
from machine import Pin, I2C
import math, time

ADDR = 0x68
i2c = I2C(0, scl=Pin(22), sda=Pin(21))
i2c.writeto_mem(ADDR, 0x6B, b'\\x00')      # wake up (clear the sleep bit)

def word(hi, lo):
    v = (hi << 8) | lo
    return v - 65536 if v > 32767 else v   # two's complement

while True:
    d = i2c.readfrom_mem(ADDR, 0x3B, 6)     # ACCEL_XOUT_H .. ACCEL_ZOUT_L
    ax = word(d[0], d[1]) / 16384           # in g at the default +-2 g range
    ay = word(d[2], d[3]) / 16384
    az = word(d[4], d[5]) / 16384
    roll = math.degrees(math.atan2(ay, az))
    pitch = math.degrees(math.atan2(-ax, math.sqrt(ay * ay + az * az)))
    print("roll {:6.1f}  pitch {:6.1f}".format(roll, pitch))
    time.sleep_ms(300)
`);
  return b.done();
});

mpy('mpy-lcd-counter', { title: 'I²C LCD people counter', board: 'esp32_devkit', topic: 'micropython-lcd',
  desc: 'Two buttons count people in and out; a 16×2 I²C LCD shows how many are inside and warns when the room is full.' }, () => {
  const b = PB('esp32_devkit');
  b.add('lcd', 'lcd_i2c').ws('mcu:VIN>lcd:VCC lcd:GND>mcu:GND mcu:D21>lcd:SDA mcu:D22>lcd:SCL');
  b.btn('in', 'D4').btn('out', 'D5');
  b.code(`
# I2C LCD people counter. Uses the common i2c_lcd driver API
# (I2cLcd, putstr, move_to), which ESPSIM provides built in.
from machine import Pin, I2C
from i2c_lcd import I2cLcd
import time

LIMIT = 5
i2c = I2C(0, scl=Pin(22), sda=Pin(21))
lcd = I2cLcd(i2c, 0x27, 2, 16)
b_in = Pin(4, Pin.IN, Pin.PULL_UP)
b_out = Pin(5, Pin.IN, Pin.PULL_UP)
inside = 0

def show():
    lcd.clear()
    lcd.putstr("Inside: {}".format(inside))
    lcd.move_to(0, 1)
    lcd.putstr("ROOM FULL" if inside >= LIMIT else "Space for {}".format(LIMIT - inside))

show()
while True:
    if b_in.value() == 0 and inside < LIMIT:
        inside += 1; show(); time.sleep_ms(300)
    if b_out.value() == 0 and inside > 0:
        inside -= 1; show(); time.sleep_ms(300)
    time.sleep_ms(20)
`);
  return b.done();
});

mpy('mpy-ldr-nightlight', { title: 'Light-sensing night light', board: 'esp32_devkit', topic: 'micropython-ldr',
  desc: 'An LDR divider on GPIO 34 tells the ESP32 how bright the room is. The LED fades up smoothly as it gets darker.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('ldr', 'ldr', {}, { lux: 3 }).add('rfix', 'resistor', { r: '10k' }));
  b.ws('mcu:3V3>ldr:A ldr:B>mcu:D34 mcu:D34>rfix:A rfix:B>mcu:GND');
  b.led('lamp', 'D13', 'white');
  b.code(`
# Light-sensing night light.
# Bright light -> low LDR resistance -> high voltage on GPIO 34.
from machine import Pin, ADC, PWM
import time

ldr = ADC(Pin(34), atten=ADC.ATTN_11DB)
lamp = PWM(Pin(13), freq=1000, duty_u16=0)
level = 0.0

while True:
    light = ldr.read_u16() / 65535          # 0 = dark, 1 = bright
    target = max(0.0, min(1.0, (0.6 - light) / 0.5))
    level += (target - level) * 0.2          # ease towards the target
    lamp.duty_u16(int(level * 65535))
    print("light {:3.0f}%  lamp {:3.0f}%".format(light * 100, level * 100))
    time.sleep_ms(200)
`);
  return b.done();
});

mpy('mpy-pir-alarm', { title: 'Motion alarm', board: 'esp32_devkit', topic: 'micropython-pir',
  desc: 'A PIR sensor triggers a beeping buzzer and a flashing LED. The button arms and disarms the alarm.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pir', 'pir').ws('mcu:VIN>pir:VCC pir:OUT>mcu:D27 pir:GND>mcu:GND');
  b.add('bz', 'buzzer', { kind: 'active' }).ws('mcu:D25>bz:P bz:N>mcu:GND');
  b.led('red', 'D13', 'red');
  b.btn('arm', 'D4');
  b.code(`
# Motion alarm.
from machine import Pin
import time

pir = Pin(27, Pin.IN)
buzzer = Pin(25, Pin.OUT, value=0)
led = Pin(13, Pin.OUT, value=0)
button = Pin(4, Pin.IN, Pin.PULL_UP)
armed = True
print("Alarm armed. Press the button to disarm.")

while True:
    if button.value() == 0:
        armed = not armed
        print("armed" if armed else "disarmed")
        buzzer.off(); led.off()
        while button.value() == 0:
            time.sleep_ms(10)
    if armed and pir.value():
        print("Motion!")
        for i in range(6):
            buzzer.value(i % 2 == 0)
            led.value(i % 2 == 0)
            time.sleep_ms(150)
    time.sleep_ms(50)
`);
  return b.done();
});

mpy('mpy-joystick', { title: 'Joystick directions', board: 'esp32_devkit', topic: 'micropython-joystick',
  desc: 'Reads a two-axis joystick on two ADC pins and prints UP, DOWN, LEFT, RIGHT or CENTRE, with the stick\'s button as FIRE.' }, () => {
  const b = PB('esp32_devkit');
  b.add('js', 'joystick').ws('mcu:3V3>js:VCC js:GND>mcu:GND js:VRX>mcu:D34 js:VRY>mcu:D35 js:SW>mcu:D4');
  b.code(`
# Joystick directions.
from machine import Pin, ADC
import time

x = ADC(Pin(34), atten=ADC.ATTN_11DB)
y = ADC(Pin(35), atten=ADC.ATTN_11DB)
sw = Pin(4, Pin.IN, Pin.PULL_UP)
last = None

def direction():
    dx = x.read_u16() - 32768        # about -32768..32767, 0 at rest
    dy = y.read_u16() - 32768
    if abs(dx) < 8000 and abs(dy) < 8000:
        return "CENTRE"
    if abs(dx) > abs(dy):
        return "RIGHT" if dx > 0 else "LEFT"
    return "DOWN" if dy > 0 else "UP"

while True:
    d = direction() + (" + FIRE" if sw.value() == 0 else "")
    if d != last:
        print(d)
        last = d
    time.sleep_ms(50)
`);
  return b.done();
});

mpy('mpy-touch-lamp', { title: 'Touch lamp with a relay', board: 'esp32_devkit', topic: 'micropython-touch',
  desc: 'Touch the pad on GPIO 4 to switch a relay on and off. The ESP32 measures the pad\'s capacitance; a finger makes the reading drop.' }, () => {
  const b = PB('esp32_devkit');
  b.add('pad', 'touch_pad').ws('mcu:D4>pad:P');
  b.add('rel', 'relay').ws('mcu:VIN>rel:VCC rel:GND>mcu:GND mcu:D26>rel:IN');
  b.code(`
# Touch lamp with a relay.
from machine import Pin, TouchPad
import time

touch = TouchPad(Pin(4))
relay = Pin(26, Pin.OUT, value=0)
base = touch.read()            # the untouched reading
print("baseline", base)
was_touched = False

while True:
    touched = touch.read() < base * 0.6
    if touched and not was_touched:
        relay.value(not relay.value())
        print("lamp", "ON" if relay.value() else "OFF")
    was_touched = touched
    time.sleep_ms(50)
`);
  return b.done();
});

/* ===================== Wi-Fi ===================== */

mpy('mpy-web-led', { title: 'Web LED switch (sockets)', board: 'esp32_devkit', topic: 'micropython-web-server',
  desc: 'The ESP32 joins Wi-Fi and serves a page with ON and OFF links using a plain socket server. Open the Browser tab to use it.' }, () => {
  const b = PB('esp32_devkit');
  b.led('d1', 'D13', 'red');
  b.code(`
# Web LED switch with a socket server.
# ESPSIM's network is simulated: open the Browser tab to visit the board.
import network, socket, time
from machine import Pin

led = Pin(13, Pin.OUT)

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect("ESPSIM-Network", "password")
while not wlan.isconnected():
    print("connecting...")
    time.sleep(0.5)
print("connected, address", wlan.ifconfig()[0])

def page():
    state = "ON" if led.value() else "OFF"
    return """<!DOCTYPE html><html><head><title>ESP32 LED</title></head>
<body style="font-family:sans-serif;text-align:center">
<h1>LED is {}</h1>
<p><a href="/?led=on">Turn ON</a> | <a href="/?led=off">Turn OFF</a></p>
</body></html>""".format(state)

s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("", 80))
s.listen(5)

while True:
    conn, addr = s.accept()
    request = conn.recv(1024).decode()
    first = request.split("\\r\\n")[0]          # e.g. GET /?led=on HTTP/1.1
    print(addr[0], first)
    if "led=on" in first:
        led.on()
    elif "led=off" in first:
        led.off()
    conn.send("HTTP/1.1 200 OK\\r\\nContent-Type: text/html\\r\\nConnection: close\\r\\n\\r\\n")
    conn.sendall(page())
    conn.close()
`);
  return b.done();
});

mpy('mpy-web-weather', { title: 'Web weather page', board: 'esp32_devkit', topic: 'micropython-web-dht',
  desc: 'A DHT22\'s readings on a web page served by the ESP32. Each visit takes a fresh measurement. Open the Browser tab.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('dht', 'dht22', {}, { t: 26.3, h: 61 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D4 mcu:3V3>rpu:A rpu:B>dht:DATA'));
  b.code(`
# Web weather page.
import network, socket, time, dht
from machine import Pin

sensor = dht.DHT22(Pin(4))
wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect("ESPSIM-Network", "password")
while not wlan.isconnected():
    time.sleep(0.5)
print("open http://{}/ in the Browser tab".format(wlan.ifconfig()[0]))

srv = socket.socket()
srv.bind(socket.getaddrinfo("0.0.0.0", 80)[0][-1])
srv.listen(2)

while True:
    conn, addr = srv.accept()
    conn.recv(1024)
    try:
        sensor.measure()
        body = "<h1>{:.1f} &deg;C</h1><p>Humidity {:.0f}%</p>".format(sensor.temperature(), sensor.humidity())
    except OSError:
        body = "<h1>Sensor not answering</h1>"
    conn.send("HTTP/1.1 200 OK\\r\\nContent-Type: text/html\\r\\n\\r\\n")
    conn.send("<html><body style='font-family:sans-serif'>" + body + "<p><a href='/'>Refresh</a></p></body></html>")
    conn.close()
`);
  return b.done();
});

mpy('mpy-access-point', { title: 'Access point page', board: 'esp32_devkit', topic: 'micropython-access-point',
  desc: 'The ESP32 makes its own Wi-Fi network and serves a counter page at 192.168.4.1. Every visit adds one.' }, () => {
  const b = PB('esp32_devkit');
  b.led('d1', 'D13', 'green');
  b.code(`
# Access point page: the board is the Wi-Fi network.
import network, socket
from machine import Pin

ap = network.WLAN(network.AP_IF)
ap.config(essid="ESP32-Counter", password="12345678")
ap.active(True)
print("network ESP32-Counter, address", ap.ifconfig()[0])

led = Pin(13, Pin.OUT)
visits = 0
s = socket.socket()
s.bind(("", 80))
s.listen(1)
while True:
    c, a = s.accept()
    c.recv(512)
    visits += 1
    led.value(visits % 2)
    c.send("HTTP/1.1 200 OK\\r\\n\\r\\n<h1>Visit number {}</h1>".format(visits))
    c.close()
`);
  return b.done();
});

mpy('mpy-ntp-clock', { title: 'Internet-time OLED clock', board: 'esp32_devkit', topic: 'micropython-ntp-clock',
  desc: 'After joining Wi-Fi, ntptime sets the ESP32\'s clock and the OLED shows the time and date. ESPSIM takes the time from your computer.' }, () => {
  const b = PB('esp32_devkit');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`
# Internet-time OLED clock.
import network, ntptime, time, ssd1306
from machine import Pin, SoftI2C

UTC_OFFSET = 0 * 3600        # change for your time zone, e.g. 5.5 * 3600

oled = ssd1306.SSD1306_I2C(128, 64, SoftI2C(scl=Pin(22), sda=Pin(21)))
print("clock before NTP:", time.localtime()[:6])

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect("ESPSIM-Network", "password")
while not wlan.isconnected():
    time.sleep(0.5)
ntptime.settime()            # sets the clock to UTC
print("clock after NTP: ", time.localtime()[:6])

DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
while True:
    y, mo, d, h, mi, s, wd, yd = time.localtime(time.time() + int(UTC_OFFSET))
    oled.fill(0)
    oled.text("{:02d}:{:02d}:{:02d}".format(h, mi, s), 32, 20)
    oled.text("{} {:02d}/{:02d}/{}".format(DAYS[wd], d, mo, y), 8, 40)
    oled.show()
    time.sleep(1)
`);
  return b.done();
});

/* ===================== files, input, deep sleep ===================== */

mpy('mpy-data-logger', { title: 'Temperature data logger', board: 'esp32_devkit', topic: 'micropython-data-logger',
  desc: 'Writes a DHT22 reading to log.csv in the board\'s flash every few seconds, then reads the file back. The file is kept with the project.' }, () => {
  const b = PB('esp32_devkit');
  b.group(() => b.add('dht', 'dht22', {}, { t: 19.8, h: 55 }).add('rpu', 'resistor', { r: '10k' }).ws('mcu:3V3>dht:VCC dht:GND>mcu:GND dht:DATA>mcu:D4 mcu:3V3>rpu:A rpu:B>dht:DATA'));
  b.code(`
# Temperature data logger: appends to log.csv on the flash.
import dht, os, time
from machine import Pin

sensor = dht.DHT22(Pin(4))
print("files on the board:", os.listdir())

for n in range(5):
    sensor.measure()
    line = "{},{:.1f},{:.1f}\\n".format(time.ticks_ms() // 1000, sensor.temperature(), sensor.humidity())
    with open("log.csv", "a") as f:
        f.write(line)
    print("logged", line.strip())
    time.sleep(3)

print("--- log.csv now holds ---")
with open("log.csv") as f:
    for row in f:
        print(row.strip())
`);
  return b.done();
});

mpy('mpy-serial-calculator', { title: 'Console calculator', board: 'esp32_devkit', topic: 'micropython-input',
  desc: 'Type two numbers and an operator into the Serial tab. input() waits for each line, like Python on a computer.' }, () => {
  const b = PB('esp32_devkit');
  b.code(`
# Console calculator: type into the Serial tab and press Enter.
OPS = {"+": lambda a, b: a + b, "-": lambda a, b: a - b,
       "*": lambda a, b: a * b, "/": lambda a, b: a / b}

print("Tiny calculator. Example: 12 * 3.5")
while True:
    line = input("> ")
    parts = line.split()
    if len(parts) != 3 or parts[1] not in OPS:
        print("Please type: number operator number")
        continue
    try:
        a, op, b = float(parts[0]), parts[1], float(parts[2])
        print("=", OPS[op](a, b))
    except ValueError:
        print("Those aren't numbers.")
    except ZeroDivisionError:
        print("Can't divide by zero.")
`);
  return b.done();
});

mpy('mpy-deep-sleep', { title: 'Deep sleep boot counter', board: 'esp32_devkit', topic: 'micropython-deep-sleep',
  desc: 'Wakes, blinks, saves a boot count to a file and goes back to deep sleep for three seconds. Each wake starts main.py from the top.' }, () => {
  const b = PB('esp32_devkit');
  b.led('d1', 'D13', 'yellow');
  b.code(`
# Deep sleep boot counter.
# Deep sleep switches nearly everything off; waking restarts the
# program from the top, so the count is kept in a file.
import machine, time
from machine import Pin

try:
    with open("boots.txt") as f:
        boots = int(f.read())
except OSError:
    boots = 0
boots += 1
with open("boots.txt", "w") as f:
    f.write(str(boots))

woke = "deep sleep" if machine.reset_cause() == machine.DEEPSLEEP_RESET else "power on"
print("boot", boots, "- woke from", woke)

led = Pin(13, Pin.OUT)
for i in range(boots):          # blink the boot count
    led.on(); time.sleep_ms(150)
    led.off(); time.sleep_ms(150)

print("sleeping for 3 s")
machine.deepsleep(3000)
`);
  return b.done();
});

mpy('mpy-gps-oled', { title: 'GPS position on an OLED', board: 'esp32_devkit', topic: 'micropython-gps',
  desc: 'Reads NMEA sentences from a NEO-6M on UART2, picks the $GPRMC line apart with split(",") and shows latitude, longitude and speed.' }, () => {
  const b = PB('esp32_devkit');
  b.add('gps', 'gps_neo6m', {}, { kmh: 18, sats: 7 }).ws('mcu:3V3>gps:VCC gps:GND>mcu:GND gps:TX>mcu:RX2 mcu:TX2>gps:RX');
  b.add('oled', 'oled').ws('mcu:3V3>oled:VCC oled:GND>mcu:GND mcu:D22>oled:SCL mcu:D21>oled:SDA');
  b.code(`
# GPS position on an OLED, parsing NMEA by hand.
from machine import Pin, UART, SoftI2C
import ssd1306, time

gps = UART(2, baudrate=9600, tx=17, rx=16)
oled = ssd1306.SSD1306_I2C(128, 64, SoftI2C(scl=Pin(22), sda=Pin(21)))

def to_degrees(raw, hemi):
    # NMEA gives ddmm.mmmm (or dddmm.mmmm); convert to decimal degrees
    if not raw:
        return None
    dot = raw.index(".")
    deg = float(raw[:dot - 2]) + float(raw[dot - 2:]) / 60
    return -deg if hemi in ("S", "W") else deg

while True:
    line = gps.readline()
    if not line:
        time.sleep_ms(100)
        continue
    text = line.decode().strip()
    if not text.startswith("$GPRMC"):
        continue
    f = text.split(",")
    oled.fill(0)
    if f[2] != "A":                    # A = valid fix, V = searching
        oled.text("Searching...", 0, 28)
    else:
        lat, lon = to_degrees(f[3], f[4]), to_degrees(f[5], f[6])
        kmh = float(f[7] or 0) * 1.852  # knots -> km/h
        oled.text("Lat {:.5f}".format(lat), 0, 8)
        oled.text("Lon {:.5f}".format(lon), 0, 24)
        oled.text("{:.1f} km/h".format(kmh), 0, 44)
        print(lat, lon, round(kmh, 1))
    oled.show()
`);
  return b.done();
});

/* ===================== Raspberry Pi Pico ===================== */

mpy('mpy-pico-traffic', { title: 'Pico traffic light (MicroPython)', board: 'pico', topic: 'pico-micropython-traffic',
  desc: 'Red, amber and green on GP15, GP14 and GP13 with a pedestrian button on GP16 that asks for a crossing.' }, () => {
  const b = PB('pico');
  b.led('dr', 'GP15', 'red').led('dy', 'GP14', 'yellow').led('dg', 'GP13', 'green');
  b.btn('walk', 'GP16');
  b.code(`
# Pico traffic light with a crossing button.
from machine import Pin
import time

red, amber, green = Pin(15, Pin.OUT), Pin(14, Pin.OUT), Pin(13, Pin.OUT)
button = Pin(16, Pin.IN, Pin.PULL_UP)
waiting = False

def on_press(pin):
    global waiting
    waiting = True

button.irq(trigger=Pin.IRQ_FALLING, handler=on_press)

def lights(r, a, g):
    red.value(r); amber.value(a); green.value(g)

while True:
    lights(0, 0, 1)                       # green: wait up to 5 s or a press
    for _ in range(50):
        if waiting:
            break
        time.sleep_ms(100)
    lights(0, 1, 0); time.sleep(1)        # amber
    lights(1, 0, 0)                       # red: people cross
    print("crossing" if waiting else "red")
    waiting = False
    time.sleep(3)
    lights(1, 1, 0); time.sleep(1)        # red + amber
`);
  return b.done();
});

mpy('mpy-pico-pot-servo', { title: 'Pico knob and servo (MicroPython)', board: 'pico', topic: 'pico-micropython-servo',
  desc: 'A potentiometer on GP26 turns a servo on GP16. read_u16 gives 0–65535 and duty_ns sets the servo pulse.' }, () => {
  const b = PB('pico');
  b.add('pot', 'pot', {}, { pos: 0.3 }).ws('mcu:3V3>pot:L pot:W>mcu:GP26 pot:R>mcu:GND');
  b.add('sv', 'servo').ws('mcu:VBUS>sv:V+ sv:GND>mcu:GND mcu:GP16>sv:SIG');
  b.code(`
# Pico knob and servo.
from machine import Pin, ADC, PWM
import time

knob = ADC(26)                 # ADC0 is GP26
servo = PWM(Pin(16))
servo.freq(50)

while True:
    raw = knob.read_u16()
    angle = raw * 180 // 65535
    servo.duty_ns(500000 + angle * 2000000 // 180)
    print("knob", raw, "->", angle, "degrees")
    time.sleep_ms(100)
`);
  return b.done();
});

mpy('mpy-pico-temp', { title: 'Pico on-chip thermometer', board: 'pico', topic: 'pico-temperature-sensor',
  desc: 'The RP2040 has a temperature sensor on ADC channel 4. The program converts its voltage to °C and blinks the onboard LED each reading.' }, () => {
  const b = PB('pico');
  b.code(`
# Pico on-chip thermometer.
# Datasheet formula: T = 27 - (V - 0.706) / 0.001721
from machine import ADC, Pin
import time

sensor = ADC(4)
led = Pin("LED", Pin.OUT)
CONV = 3.3 / 65535

while True:
    volts = sensor.read_u16() * CONV
    temp = 27 - (volts - 0.706) / 0.001721
    print("chip temperature: {:.1f} C".format(temp))
    led.toggle()
    time.sleep(1)
`);
  return b.done();
});

mpy('mpy-pico-neopixel', { title: 'Pico NeoPixel chaser', board: 'pico', topic: 'pico-neopixel',
  desc: 'A comet of light runs along an 8-LED strip on GP0, leaving a fading tail. The button changes its colour.' }, () => {
  const b = PB('pico');
  b.add('strip', 'neopixel_strip').ws('mcu:VBUS>strip:VCC strip:GND>mcu:GND mcu:GP0>strip:DIN');
  b.btn('btn', 'GP15');
  b.code(`
# Pico NeoPixel chaser.
from machine import Pin
import neopixel, time

N = 8
np = neopixel.NeoPixel(Pin(0), N)
button = Pin(15, Pin.IN, Pin.PULL_UP)
COLOURS = [(255, 40, 0), (0, 120, 255), (120, 255, 0), (200, 0, 255)]
c = 0
pos = 0

while True:
    if button.value() == 0:
        c = (c + 1) % len(COLOURS)
        time.sleep_ms(200)
    for i in range(N):                      # fade every LED a little
        r, g, b = np[i]
        np[i] = (r * 6 // 10, g * 6 // 10, b * 6 // 10)
    np[pos] = COLOURS[c]                     # the head of the comet
    np.write()
    pos = (pos + 1) % N
    time.sleep_ms(80)
`);
  return b.done();
});

/* ===================== ESP8266 ===================== */

mpy('mpy-esp8266-blink', { title: 'NodeMCU blink (MicroPython)', board: 'esp8266_nodemcu', topic: 'esp8266-micropython-blink',
  desc: 'MicroPython on the ESP8266: the module\'s blue LED (GPIO 2, active low) and an LED on D5 (GPIO 14) blink in turn.' }, () => {
  const b = PB('esp8266_nodemcu');
  b.led('d1', 'D5', 'red');
  b.code(`
# NodeMCU blink. MicroPython uses GPIO numbers: D4 = GPIO 2, D5 = GPIO 14.
from machine import Pin
import time

onboard = Pin(2, Pin.OUT)     # active low: 0 = on
led = Pin(14, Pin.OUT)

while True:
    onboard.value(0); led.value(0)
    time.sleep(0.5)
    onboard.value(1); led.value(1)
    time.sleep(0.5)
`);
  return b.done();
});

mpy('mpy-esp8266-web-relay', { title: 'NodeMCU web relay', board: 'esp8266_nodemcu', topic: 'esp8266-micropython-web',
  desc: 'A relay on D1 switched from a web page served by the ESP8266. The page shows the relay\'s state and the board\'s uptime.' }, () => {
  const b = PB('esp8266_nodemcu');
  b.add('rel', 'relay').ws('mcu:VIN>rel:VCC rel:GND>mcu:GND mcu:D1>rel:IN');
  b.code(`
# NodeMCU web relay. D1 is GPIO 5.
import network, socket, time
from machine import Pin

relay = Pin(5, Pin.OUT, value=0)
sta = network.WLAN(network.STA_IF)
sta.active(True)
sta.connect("ESPSIM-Network", "password")
while not sta.isconnected():
    time.sleep(0.5)
print("ready at", sta.ifconfig()[0])

s = socket.socket()
s.bind(("", 80))
s.listen(1)
while True:
    cl, addr = s.accept()
    req = str(cl.recv(1024))
    if "/on" in req:
        relay.on()
    if "/off" in req:
        relay.off()
    up = time.ticks_ms() // 1000
    html = "<h2>Relay is {}</h2><p><a href='/on'>ON</a> <a href='/off'>OFF</a></p><p>Up {} s</p>".format(
        "ON" if relay.value() else "OFF", up)
    cl.send("HTTP/1.0 200 OK\\r\\nContent-type: text/html\\r\\n\\r\\n" + html)
    cl.close()
`);
  return b.done();
});
