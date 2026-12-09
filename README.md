# ESPSIM

A circuit and microcontroller simulator that runs in the browser. Put an ESP32, Arduino, Raspberry Pi Pico or STM32 on a breadboard, wire up parts, write the code and press Run. Nothing to install, and nothing leaves your computer.

**Try it:** [your-site.vercel.app](https://your-site.vercel.app)
**Windows app:** see [Releases](../../releases)

## What you can do

- **Build circuits.** 160 parts: LEDs, buttons, sensors, displays, motors, relays, NeoPixels, radios and logic chips. The circuit is solved electrically, so a missing resistor or a short shows up the way it would on a real bench.
- **Program the board.** Arduino C++, MicroPython or CircuitPython, on 20 boards across the ESP32, AVR, RP2040/RP2350, ESP8266 and STM32 families. Serial monitor and plotter, Wi-Fi, web servers, MQTT and Bluetooth all work, simulated locally.
- **Learn step by step.** A course for each board family starts with the board and its pins, explains digital I/O, PWM, ADC, UART, I²C, SPI, timing and networking, then works through projects from easy to hard with the code explained.
- **Start from a project.** 1,350 ready-made projects, each tagged Easy, Medium or Hard and grouped by board. Any of them can be rebuilt from an empty bench with a guided walkthrough.
- **Debug and test.** Breakpoints with variable watch, a logic analyser and oscilloscope, a circuit checker, and test scenarios that press buttons and check pins automatically.
- **Take it further.** Export the sketch for the Arduino IDE, a KiCad netlist, a parts list or the schematic. The Windows app also compiles and uploads to a real board.

## Run it yourself

The web version is a single file, `index.html`. Open it in a browser, or host it on any static host. To build it from source run `python3 build.py`; [HOSTING.md](HOSTING.md) explains deploying from this repository to Vercel.

## Credits

[avr8js](https://github.com/wokwi/avr8js) (MIT) emulates the ATmega328P. Fonts: DM Sans, Sora and Geist Mono (SIL Open Font License).
