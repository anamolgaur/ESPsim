/* =====================================================================
 * ESPSIM — real AVR firmware runner (Arduino Uno and Nano)
 * ---------------------------------------------------------------------
 * When the Windows app compiles a sketch with the real Arduino toolchain,
 * it hands back the firmware as Intel HEX. This file runs that machine
 * code on an emulated ATmega328P (the open-source avr8js core, MIT
 * licence) and connects the chip's pins to ESPSIM's circuit solver.
 *
 * It is a drop-in replacement for the `MCU` class (the C++→JS translator)
 * and exposes the same surface the rest of the simulator uses:
 *   pins[gpio] = { mode, level, tone?, servo? }  read by the board's stamp
 *   runUntil(t), afterStep(), setPower(on), reset(), serialIn, i2c
 *
 * How the two worlds meet each time step (dt, usually 0.02–1 ms):
 *   1. Inputs: the solved voltage on every pin's net is turned into a
 *      logic level for the GPIO ports, and into volts for the ADC.
 *   2. The CPU runs dt × 16 MHz clock cycles.
 *   3. Outputs: for each pin we measure the fraction of those cycles it was
 *      driven high (its duty). Slow signals come out exactly; a fast PWM
 *      (analogWrite at 490 Hz) is spread across steps so the pin is fully
 *      high in that fraction of steps, giving LEDs, motors and RC filters
 *      the right average current, as on a real bench.
 *   4. Edge timing gives tone() frequency for buzzers and Servo pulse width
 *      for servos, so those parts react to real firmware too.
 *
 * Limits (stated in the UI): I²C and SPI modules (LCD, OLED…) are driven
 * by library calls in the translator, not by bit-level bus traffic, so
 * they stay blank when running compiled firmware. GPIO, PWM, ADC, Serial,
 * tone, Servo, interrupts, millis()/micros() and EEPROM all work.
 * ===================================================================== */

const AVR_CLOCK = 16e6; // ATmega328P on Uno/Nano runs at 16 MHz

/** Parses Intel HEX text into a flash image (Uint8Array, 32 KB). */
function parseIntelHex(text, size = 0x8000) {
  const flash = new Uint8Array(size);
  let base = 0;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith(':')) continue;
    const bytes = line.slice(1).match(/../g).map(h => parseInt(h, 16));
    const [len, hi, lo, type] = bytes;
    const addr = base + ((hi << 8) | lo);
    if (type === 0) {
      // Data record: copy `len` bytes into flash.
      for (let i = 0; i < len; i++) if (addr + i < size) flash[addr + i] = bytes[4 + i];
    } else if (type === 2) {
      base = ((bytes[4] << 8) | bytes[5]) << 4;   // extended segment address
    } else if (type === 4) {
      base = ((bytes[4] << 8) | bytes[5]) << 16;  // extended linear address
    } else if (type === 1) break;                 // end of file
  }
  return flash;
}

/* Which port bit each Arduino pin number lives on (ATmega328P):
 *   D0–D7  = PORTD bit 0–7
 *   D8–D13 = PORTB bit 0–5
 *   A0–A5  = PORTC bit 0–5   (ESPSIM numbers these 14–19)
 * A6/A7 on the Nano are ADC-only (no port bit). */
const AVR328_PINMAP = (() => {
  const m = new Map();
  for (let i = 0; i < 8; i++) m.set(i, ['D', i]);
  for (let i = 0; i < 6; i++) m.set(8 + i, ['B', i]);
  for (let i = 0; i < 6; i++) m.set(14 + i, ['C', i]);
  return m;
})();

class AvrMCU {
  constructor(sim, B, hex, opts = {}) {
    this.sim = sim; this.B = B; this.spec = B.def.mcu;
    this.out = opts.out;
    this.pins = {};
    this.i2c = Object.assign({}, this.spec.i2c);
    this.running = false;
    this.httpQueue = [];         // the worker may push here; AVR boards ignore it
    this.compiled = true;        // lets the UI say "running compiled firmware"
    this.flash = parseIntelHex(hex);
    this.rxQueue = [];           // bytes typed in the serial monitor
    this.eeprom = opts.eeprom || null;
  }

  // The worker appends typed text with `mcu.serialIn += text`. A getter that
  // always returns '' turns that into a plain "send this text" call.
  get serialIn() { return ''; }
  set serialIn(text) { for (const ch of String(text)) this.rxQueue.push(ch.charCodeAt(0) & 255); }

  /* ---------- power / reset ---------- */
  setPower(on) {
    if (on) this.reset();
    else { this.running = false; this.pins = {}; this.sim.dirty = true; }
  }

  reset() {
    const A = globalThis.AVR8;
    // Program memory is 16-bit words.
    const prog = new Uint16Array(this.flash.buffer.slice(0));
    const cpu = new A.CPU(prog);
    this.cpu = cpu;
    // Timers drive millis(), delay(), analogWrite() PWM, tone() and Servo.
    this.timers = [new A.AVRTimer(cpu, A.timer0Config), new A.AVRTimer(cpu, A.timer1Config), new A.AVRTimer(cpu, A.timer2Config)];
    this.ports = { B: new A.AVRIOPort(cpu, A.portBConfig), C: new A.AVRIOPort(cpu, A.portCConfig), D: new A.AVRIOPort(cpu, A.portDConfig) };
    this.usart = new A.AVRUSART(cpu, A.usart0Config, AVR_CLOCK);
    this.adc = new A.AVRADC(cpu, A.adcConfig);
    this.adc.avcc = this.spec.vcc;
    // Keep EEPROM contents across resets within one run (like the real chip).
    this.eepromMem = this.eepromMem || new A.EEPROMMemoryBackend(1024);
    this.eepromPeriph = new A.AVREEPROM(cpu, this.eepromMem, A.eepromConfig);

    // Serial.print(): collect bytes and pass text to the serial monitor.
    this.usart.onByteTransmit = b => this.out('serial', String.fromCharCode(b));

    // Edge bookkeeping for every Arduino pin: when it last changed, how long
    // it has been high in the current step, and the last measured period /
    // pulse width (for tone and Servo detection).
    this.edge = new Map();
    for (const g of AVR328_PINMAP.keys()) this.edge.set(g, { lvl: 0, since: 0, hi: 0, rise: -1, period: 0, width: 0, at: -1 });
    for (const [name, port] of Object.entries(this.ports)) {
      port.addListener(() => this.onPortChange(name));
    }

    this.t0 = this.sim.t;          // simulation time at reset
    this.stepStart = 0;            // cpu.cycles at the start of this step
    this.pins = {};
    this.running = true;
    this.out('reset', {});
  }

  /** Called by avr8js whenever a port's output/direction registers change. */
  onPortChange(portName) {
    const now = this.cpu.cycles;
    for (const [g, [pn, bit]] of AVR328_PINMAP) {
      if (pn !== portName) continue;
      const st = this.ports[pn].pinState(bit);
      const lvl = st === 1 /* PinState.High */ ? 1 : 0;
      const e = this.edge.get(g);
      if (lvl === e.lvl) continue;
      if (lvl) {
        // Rising edge: the time since the previous rise is one period.
        if (e.rise >= 0) e.period = now - e.rise;
        e.rise = now;
      } else {
        // Falling edge: accumulate high time and remember the pulse width.
        e.hi += now - Math.max(e.since, this.stepStart);
        if (e.rise >= 0) e.width = now - e.rise;
      }
      e.lvl = lvl; e.since = now; e.at = now;
    }
  }

  /* ---------- the main loop: called before each circuit step ---------- */
  runUntil(t) {
    if (!this.running) return;
    const cpu = this.cpu, A = globalThis.AVR8;
    const target = Math.floor((t - this.t0) * AVR_CLOCK);
    if (target <= cpu.cycles) return;

    // 1. Inputs from the circuit.
    this.sim.solveNow();
    const vcc = this.spec.vcc;
    const gnd = this.sim.v(this.B, 'GND');
    for (const [g, node] of this.B.gpioNodes) {
      const v = this.sim.nodeV(node) - gnd;
      const map = AVR328_PINMAP.get(g);
      if (map) this.ports[map[0]].setPin(map[1], v > vcc * 0.5);
      if (g >= 14 && g <= 21) this.adc.channelValues[g - 14] = Math.max(0, Math.min(vcc, v));
    }
    // One received serial byte per step is plenty for typed text.
    if (this.rxQueue.length && !this.usart.rxBusy) {
      if (this.usart.writeByte(this.rxQueue[0])) this.rxQueue.shift();
    }

    // 2. Run the CPU. avrInstruction executes one instruction; cpu.tick()
    //    services timers and interrupts. The guard stops a corrupt image
    //    from hanging the worker.
    this.stepStart = cpu.cycles;
    for (const e of this.edge.values()) { e.hi = 0; if (e.since < this.stepStart) e.since = this.stepStart; }
    let guard = 0;
    try {
      while (cpu.cycles < target && guard++ < 5e6) { A.avrInstruction(cpu); cpu.tick(); }
    } catch (err) {
      this.running = false;
      this.out('error', { msg: 'The compiled firmware crashed: ' + err.message, line: null });
      return;
    }

    // 3. Outputs back to the circuit.
    const span = Math.max(1, cpu.cycles - this.stepStart);
    let changed = false;
    for (const [g, [pn, bit]] of AVR328_PINMAP) {
      const port = this.ports[pn];
      const st = port.pinState(bit); // 0 Low, 1 High, 2 Input, 3 InputPullUp
      const e = this.edge.get(g);
      let p = this.pins[g];
      if (st === 2 || st === 3) {
        const mode = st === 3 ? 'pullup' : 'in';
        if (!p || p.mode !== mode) { this.pins[g] = { mode, level: 0 }; changed = true; }
        continue;
      }
      // High time this step = accumulated pulses + the current high stretch.
      const hi = e.hi + (e.lvl ? cpu.cycles - Math.max(e.since, this.stepStart) : 0);
      const duty = Math.min(1, Math.max(0, hi / span));
      if (!p || p.mode !== 'out') { p = this.pins[g] = { mode: 'out', level: 0, acc: 0 }; changed = true; }
      // The circuit sees full 0 V / 5 V levels, never an in-between voltage
      // (an LED behind a resistor would not light at an "average" 1.25 V).
      // A fast PWM's duty is spread over steps with sigma-delta: the pin is
      // high in `duty` of the steps, so average current comes out right.
      p.acc += duty;
      const level = p.acc >= 0.5 ? 1 : 0;
      if (level) p.acc -= 1;
      if (level !== p.level) { p.level = level; changed = true; }

      // 4. Waveform features, valid only if the pin toggled recently (50 ms).
      const fresh = e.at >= 0 && cpu.cycles - e.at < AVR_CLOCK * 0.05 && e.period > 0;
      const periodS = e.period / AVR_CLOCK, widthS = e.width / AVR_CLOCK;
      // Servo: ~50 Hz with 0.4–2.6 ms pulses. Servo.h maps 544–2400 µs to 0–180°.
      p.servo = fresh && periodS > 0.012 && periodS < 0.03 && widthS > 0.0004 && widthS < 0.0026
        ? Math.max(0, Math.min(180, (widthS - 0.000544) / (0.0024 - 0.000544) * 180)) : null;
      // tone(): a square wave in the audible range.
      const f = fresh ? 1 / periodS : 0;
      p.tone = f >= 20 && f <= 20000 && p.servo == null ? f : 0;
    }
    if (changed) this.sim.dirty = true;
  }

  // The translator MCU does per-step work here; for real firmware the CPU
  // already handled PWM, interrupts and timing inside runUntil().
  afterStep() { }
}

/** Short fingerprint of a sketch's text (FNV-1a). Used to tell whether the
 *  firmware compiled earlier still matches the code in the editor. */
function codeHash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16);
}
