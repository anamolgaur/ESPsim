/* =====================================================================
 * ESPSIM — parts batch 6: web requests, USB keyboard/mouse, new boards
 * ---------------------------------------------------------------------
 *   web_api        a test web server "on the internet" that sketches can
 *                  call with HTTPClient / urequests. You set its host name
 *                  and what each path answers; it shows every request.
 *   usb_pc         a computer on the board's USB port. Shows what a
 *                  Leonardo, Pico or ESP32-S3 types as a keyboard and where
 *                  it moves the mouse.
 *   arduino_leonardo, pico_w, wemos_d1_mini      new boards
 *
 * Libraries (LIB_EXT): HTTPClient (ESP32 + ESP8266), ArduinoJson (the
 * common parts), ArduinoOTA (accepted; uploads stay with the simulator),
 * Keyboard and Mouse (USB HID). MicroPython: urequests / requests.
 *
 * Requests never leave the computer. A URL reaches either a web_api part
 * whose host name matches, or another board's web server when the host is
 * that board's id followed by ".local" (for example http://rx.local/temp).
 * Anything else fails the way an unreachable host does (code -1).
 * ===================================================================== */

['HTTPClient', 'JsonDocument', 'StaticJsonDocument', 'DynamicJsonDocument', 'JsonObject', 'JsonArray', 'DeserializationError'].forEach(c => CPP_CLASSES.add(c));

/* =====================================================================
 * Request routing shared by the C++ and Python clients
 * ---------------------------------------------------------------------
 * httpRequest(sim, M, method, url, headers, body) returns a job object
 * { done, res } that is filled in later; the caller waits on it in sim
 * time. res is { code, body, type, headers }.
 * ===================================================================== */
function httpParseUrl(url) {
  const m = /^(?:(https?):\/\/)?([^/:?#]+)(?::(\d+))?([^?#]*)(\?[^#]*)?/i.exec(String(url).trim());
  if (!m) return null;
  return { scheme: (m[1] || 'http').toLowerCase(), host: m[2].toLowerCase(), port: m[3] ? +m[3] : null, path: m[4] || '/', query: m[5] ? m[5].slice(1) : '' };
}
function httpArgs(q) {
  const a = {};
  for (const kv of String(q || '').split('&').filter(Boolean)) { const i = kv.indexOf('='); const k = decodeURIComponent((i < 0 ? kv : kv.slice(0, i)).replace(/\+/g, ' ')); a[k] = i < 0 ? '' : decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' ')); }
  return a;
}
let httpSeq = 0;
function httpRequest(sim, M, method, url, headers, body) {
  const job = { done: false, res: null };
  const finish = (res, delay) => { M.timers.push({ at: sim.t + delay, fn: () => { job.done = true; job.res = res; } }); };
  const u = httpParseUrl(url);
  if (M.wifi.status !== 3 || !u) { finish({ code: -1, body: '' }, 0.01); return job; }
  // 1) a web_api part with this host name
  const api = sim.parts.find(P => P.type === 'web_api' && String(prop(P, 'host')).toLowerCase() === u.host);
  if (api) { finish(webApiAnswer(api, sim, method, u, body), 0.08); return job; }
  // 2) another board's web server: http://<board id>.local/...
  const bm = /^(.+)\.local$/.exec(u.host);
  const B = bm && sim.parts.find(P => P.mcu && String(P.id).toLowerCase() === bm[1]);
  if (B && B.mcu !== M && B.mcu.running && B.mcu.wifi.status === 3) {
    const id = 'b' + (++httpSeq);
    B.mcu.replies = B.mcu.replies || new Map();
    B.mcu.replies.set(id, r => finish({ code: r.code || 500, body: String(r.body ?? ''), type: r.type, headers: r.headers || {} }, 0.01));
    const args = httpArgs(u.query); if (body != null && body !== '') args.plain = String(body);
    B.mcu.httpQueue.push({ id, path: u.path, method, args });
    // a server that never answers: time out after 5 s like the client does
    M.timers.push({ at: sim.t + 5, fn: () => { if (!job.done && B.mcu.replies.has(id)) { B.mcu.replies.delete(id); job.done = true; job.res = { code: -11, body: '' }; } } });
    return job;
  }
  finish({ code: -1, body: '' }, 0.3);
  return job;
}

/* =====================================================================
 * Test web server ("Web API")
 * ===================================================================== */
// {value} and {value2} are the live sliders, {unixtime} and {iso} the computer's clock.
function webApiFill(P, s) {
  const now = Date.now();
  return String(s).replace(/\{value\}/g, String(P.st.value ?? 21.5)).replace(/\{value2\}/g, String(P.st.value2 ?? 40))
    .replace(/\{unixtime\}/g, String(Math.floor(now / 1000))).replace(/\{iso\}/g, new Date(now).toISOString());
}
function webApiAnswer(P, sim, method, u, body) {
  const log = s => { P.st.log = ((P.st.log || '') + '\n' + s).slice(-500); };
  let res;
  if (method === 'GET' || method === 'HEAD') {
    const k = [1, 2, 3].find(i => String(prop(P, 'path' + i)) === u.path);
    res = k ? { code: 200, body: webApiFill(P, prop(P, 'body' + k)) } : { code: 404, body: 'Not found' };
  } else {
    // POST/PUT/PATCH/DELETE: the server stores the last body and says what it got
    P.st.last = String(body ?? '');
    res = { code: method === 'POST' ? 201 : 200, body: JSON.stringify({ received: P.st.last.length, path: u.path }) };
    log('  ' + P.st.last.slice(0, 40));
  }
  res.type = /^\s*[{[]/.test(res.body) ? 'application/json' : 'text/plain';
  log(`${method} ${u.path}${u.query ? '?' + u.query : ''} ${res.code}`);
  if (method === 'HEAD') res.body = '';
  return res;
}
defPart({
  type: 'web_api', name: 'Web API (test server)', cat: 'Communication', ref: 'X',
  desc: 'A web server for HTTP practice, reached by its host name. Each path answers with the text you set; {value} and {value2} are replaced by the sliders and {unixtime} / {iso} by the computer\'s clock. POST, PUT and DELETE are accepted and shown. Nothing goes to the internet.',
  props: {
    host: { label: 'Host name', type: 'text', def: 'api.example.com' },
    path1: { label: 'Path 1', type: 'text', def: '/data' }, body1: { label: 'Path 1 answer', type: 'text', def: '{"temperature": {value}, "humidity": {value2}, "unit": "C"}' },
    path2: { label: 'Path 2', type: 'text', def: '/hello' }, body2: { label: 'Path 2 answer', type: 'text', def: 'Hello from the test server' },
    path3: { label: 'Path 3', type: 'text', def: '/time' }, body3: { label: 'Path 3 answer', type: 'text', def: '{"unixtime": {unixtime}, "iso": "{iso}"}' }
  },
  controls: () => [{ key: 'value', label: '{value}', min: -20, max: 50, step: 0.5, def: 21.5 }, { key: 'value2', label: '{value2}', min: 0, max: 100, step: 1, def: 40 }],
  pins: () => [],
  box: () => [0, -70, 120, 70],
  svg: p => {
    let s = `<g filter="url(#esShadow)"><rect x="2" y="-68" width="116" height="66" rx="4" fill="#1a1d22"/></g><rect x="2" y="-68" width="116" height="66" rx="4" fill="url(#esV)" opacity=".45"/>`;
    // a rack server face: two drive bays and status lights, then a log screen
    for (let i = 0; i < 2; i++) s += `<rect x="6" y="${-64 + i * 7}" width="44" height="5" rx="1" fill="#2a2e35"/><circle cx="46" cy="${-61.5 + i * 7}" r="1" fill="#45ff70" class="act" opacity=".2"/>`;
    s += `<text class="hn" x="56" y="-59" font-size="4" fill="#9fb7c9" font-family="ui-monospace,monospace"></text>`;
    s += `<rect x="6" y="-48" width="108" height="42" rx="1.5" fill="#0b1118"/>`;
    for (let i = 0; i < 5; i++) s += `<text class="wl${i}" x="9" y="${-41 + i * 8}" font-size="4" fill="#d6e6f0" font-family="ui-monospace,monospace"></text>`;
    return s;
  },
  paint(p, g, vis) {
    const lines = (vis.log || '').split('\n').filter(Boolean).slice(-5);
    for (let i = 0; i < 5; i++) { const t = g.querySelector('.wl' + i); if (t) t.textContent = (lines[i] || '').slice(0, 27); }
    const hn = g.querySelector('.hn'); if (hn) hn.textContent = String((p.props && p.props.host) || 'api.example.com').slice(0, 16);
    g.querySelectorAll('.act').forEach(a => a.setAttribute('opacity', vis.act ? 1 : 0.2));
  },
  stamp() {},
  input(P, k, v) { P.st[k] = +v; },
  step(P, sim) {
    if (P.st.log !== P.st.seen) { P.st.seen = P.st.log; P.st.actT = sim.t + 0.15; }
    P.vis.log = P.st.log || ''; P.vis.act = sim.t < (P.st.actT || 0);
  }
});

/* =====================================================================
 * Computer on the USB port (keyboard and mouse target)
 * ===================================================================== */
defPart({
  type: 'usb_pc', name: 'Computer (USB keyboard/mouse view)', cat: 'Communication', ref: 'X',
  desc: 'A computer the board is plugged into. When a Leonardo, Pico or ESP32-S3 acts as a USB keyboard or mouse (Keyboard.h / Mouse.h), the typed text appears in its editor and the pointer moves on its screen.',
  pins: () => [],
  box: () => [0, -92, 140, 92],
  svg: () => {
    let s = `<g filter="url(#esShadow)"><rect x="4" y="-90" width="132" height="76" rx="4" fill="#15171b"/></g>`;
    s += `<rect x="9" y="-85" width="122" height="66" rx="1.5" fill="#0d1117"/><rect x="9" y="-85" width="122" height="6" fill="#1f242c"/>`;
    s += `<text x="12" y="-80.6" font-size="3.6" fill="#8b949e" font-family="ui-monospace,monospace">notes.txt</text>`;
    for (let i = 0; i < 6; i++) s += `<text class="kl${i}" x="12" y="${-72 + i * 8}" font-size="4.2" fill="#e6edf3" font-family="ui-monospace,monospace"></text>`;
    s += `<path class="ptr" d="M0 0 L0 6 L1.6 4.6 L2.8 7.2 L3.8 6.8 L2.6 4.3 L4.6 4.2 Z" fill="#fff" stroke="#000" stroke-width=".3" transform="translate(70 -52)"/>`;
    s += `<rect x="58" y="-14" width="24" height="6" fill="#2a2e35"/><rect x="44" y="-8" width="52" height="4" rx="1" fill="#2a2e35"/>`;
    return s + `<text class="ck" x="128" y="-80.6" font-size="3.6" fill="#8b949e" text-anchor="end" font-family="ui-monospace,monospace"></text>`;
  },
  paint(p, g, vis) {
    const lines = String(vis.text || '').split('\n').slice(-6);
    for (let i = 0; i < 6; i++) { const t = g.querySelector('.kl' + i); if (t) t.textContent = (lines[i] || '').slice(-28) + (i === lines.length - 1 && vis.caret ? '|' : ''); }
    const ptr = g.querySelector('.ptr'); if (ptr) ptr.setAttribute('transform', `translate(${9 + (vis.mx ?? 61)} ${-85 + (vis.my ?? 33)})`);
    const ck = g.querySelector('.ck'); if (ck) ck.textContent = vis.clicks ? 'clicks ' + vis.clicks : '';
  },
  stamp() {},
  step(P, sim) {
    P.vis.text = P.st.text || ''; P.vis.caret = (sim.t * 2 | 0) % 2 === 0;
    P.vis.mx = P.st.mx ?? 61; P.vis.my = P.st.my ?? 33; P.vis.clicks = P.st.clicks || 0;
  }
});

/* =====================================================================
 * Boards
 * ===================================================================== */
/* ----- Arduino Leonardo (ATmega32u4, native USB) ----- */
const LEO_GPIO = l => { let m = /^D(\d+)$/.exec(l); if (m) return +m[1]; m = /^A(\d)$/.exec(l); if (m) return 18 + +m[1]; if (l === 'SDA') return 2; if (l === 'SCL') return 3; };
defBoard({
  type: 'arduino_leonardo', name: 'Arduino Leonardo', desc: 'ATmega32u4, 5 V logic, native USB: it can act as a keyboard or mouse (Keyboard.h, Mouse.h). I2C is on D2/D3, Serial1 on D0/D1.',
  kicadLib: 'MCU_Module', kicadPart: 'Arduino_Leonardo', fp: 'Module:Arduino_UNO_R3',
  top: ['SCL', 'SDA', 'AREF', 'GND', 'D13', 'D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0'],
  bottom: ['IOREF', 'RESET', '3V3', '5V', 'GND', 'GND', 'VIN', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5'],
  xs: { top: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 110, 120, 130, 140, 150, 160, 170, 180], bottom: [30, 40, 50, 60, 70, 80, 90, 110, 120, 130, 140, 150, 160] },
  gap: 190, gpioOf: LEO_GPIO, box: [-70, -8, 270, 206],
  powerStamp: (P, S, x, g, ext) => powerUSB5(P, S, x, g, ext, { vin: 'VIN', v5: '5V', v33: '3V3' }),
  body: () => '',
  mcu: {
    family: 'avr', variant: 'leonardo', vcc: 5, adcBits: 10, pwmBits: 8, logicRail: '5V', rail3v3: '3V3', maxI: 0.04, fiveTolerant: true, usbHid: true,
    i2c: { sda: 2, scl: 3 }, led: { gpio: 13, model: 'orange' }, inputOnly: [], adc: [18, 19, 20, 21, 22, 23], dac: [], pwm: [3, 5, 6, 9, 10, 11, 13],
    consts: { LED_BUILTIN: 13, A0: 18, A1: 19, A2: 20, A3: 21, A4: 22, A5: 23, SDA: 2, SCL: 3, MOSI: 16, MISO: 14, SCK: 15, SS: 17 }
  }
});
boardArt('arduino_leonardo', () => {
  const outline = 'M-70 -8 H192 l8 8 V150 l-8 8 V198 H-70 Z';
  let s = `<g filter="url(#esShadow)"><path d="${outline}" fill="#0f7a96"/></g><path d="${outline}" fill="url(#esV)" opacity=".6"/>`;
  s += A.hole(-55, 2) + A.hole(-55, 186) + A.hole(176, 22) + A.hole(176, 180);
  s += A.usbMicro(-80, 26, 18, 16) + `<g>${A.rect(-82, 136, 34, 36, '#191a1c', { rx: 2, shade: 'esH' })}<circle cx="-62" cy="154" r="7" fill="#050505"/></g>`;
  // the 32u4 is a square TQFP, unlike the Uno's long DIP chip
  s += `<g transform="rotate(45 100 112)">${A.rect(84, 96, 32, 32, '#202226', { rx: 1.5, shade: 'esV' })}</g>` + T(100, 114, 'ATMEGA32U4', { size: 4, fill: '#9ca1a8', weight: 600 });
  s += A.crystal(40, 150, 18, 7) + A.tact(150, 40, 'RESET');
  s += A.boardLed(20, 24, '#ffb52e', 'bled', 'L') + A.boardLed(20, 60, '#45ff70', 'pwr', 'ON') + A.boardLed(36, 24, '#ffd23a', '', 'TX') + A.boardLed(36, 40, '#ffd23a', '', 'RX');
  s += T(-10, 84, 'LEONARDO', { size: 12, fill: '#f2fbfd', weight: 800 }) + A.silk(-10, 96, 'ESPSIM', { size: 4 });
  s += A.silk(90, 28, 'DIGITAL (PWM ~ 3 5 6 9 10 11 13)', { size: 3 }) + A.silk(95, 182, 'POWER', { size: 3 }) + A.silk(135, 182, 'ANALOG IN', { size: 3 });
  return s;
});

/* ----- Raspberry Pi Pico W (RP2040 + CYW43439 Wi-Fi/Bluetooth) ----- */
defBoard({
  type: 'pico_w', name: 'Raspberry Pi Pico W', desc: 'RP2040 with Wi-Fi and Bluetooth (CYW43439), 3.3 V logic, 3 ADC inputs. The on-board LED hangs off the radio chip: Pin("LED") in MicroPython, LED_BUILTIN in C++.',
  kicadLib: 'MCU_RaspberryPi_and_Boards', kicadPart: 'PicoW', fp: 'MCU_RaspberryPi_and_Boards:RPi_Pico_SMD_TH',
  top: ['VBUS', 'VSYS', 'GND', '3V3_EN', '3V3', 'ADC_VREF', 'GP28', 'AGND', 'GP27', 'GP26', 'RUN', 'GP22', 'GND', 'GP21', 'GP20', 'GP19', 'GP18', 'GND', 'GP17', 'GP16'],
  bottom: ['GP0', 'GP1', 'GND', 'GP2', 'GP3', 'GP4', 'GP5', 'GND', 'GP6', 'GP7', 'GP8', 'GP9', 'GND', 'GP10', 'GP11', 'GP12', 'GP13', 'GND', 'GP14', 'GP15'],
  gap: 70, gpioOf: l => { const m = /^GP(\d+)$/.exec(l); return m ? +m[1] : undefined; }, box: [-22, -6, 216, 82],
  powerStamp: (P, S, x, g, ext) => { S.r(P.n('AGND'), g, 0.01); powerUSB33(P, S, x, g, ext, { vin: 'VSYS', v33: '3V3' }); if (!ext) S.v(P.n('VBUS'), g, 5, 0.2); },
  internalGpio: [25],
  body: () => '',
  mcu: { family: 'rp2040', variant: 'picow', vcc: 3.3, adcBits: 10, pwmBits: 8, logicRail: '3V3', rail3v3: '3V3', maxI: 0.012, wifi: true, ble: true, usbHid: true,
    i2c: { sda: 4, scl: 5 }, led: { gpio: 25, model: 'green' }, inputOnly: [], adc: [26, 27, 28], dac: [], consts: { LED_BUILTIN: 25, A0: 26, A1: 27, A2: 28, SDA: 4, SCL: 5 } }
});
boardArt('pico_w', () => {
  let s = A.pcb(-22, -6, 216, 82, '#1f7a3a', { holes: [[-16, 4], [-16, 66], [188, 4], [188, 66]], holeR: 1.6 });
  s += A.usbMicro(-30, 26, 14, 18) + A.tact(20, 50, 'BOOTSEL');
  s += A.qfp(60, 22, 28, 28, 'RP2040') + A.rect(98, 26, 16, 10, '#1b1d21', { rx: 1 }) + A.silk(106, 32.5, 'FLASH', { size: 2.4 });
  // radio module under its metal can, with the PCB antenna at the board's end
  s += `<rect x="122" y="18" width="34" height="34" rx="1.5" fill="url(#esMetal)" stroke="#7d828a" stroke-width=".4"/>` + T(139, 37, 'CYW43439', { size: 3.4, fill: '#3b4047', weight: 700 });
  s += `<rect x="164" y="10" width="24" height="52" rx="1" fill="#1a6a33"/><path d="M168 14 h16 v6 h-12 v6 h12 v6 h-12 v6 h12 v6 h-12 v6 h12" fill="none" stroke="url(#esGold)" stroke-width="1.2"/>`;
  s += A.boardLed(8, 26, '#30ff55', 'bled', 'LED') + A.silk(40, 68, 'Pico W · ESPSIM', { size: 3.2 });
  return s;
});

/* ----- Wemos D1 mini (ESP8266) ----- */
const D1_PINS = { D0: 16, D1: 5, D2: 4, D3: 0, D4: 2, D5: 14, D6: 12, D7: 13, D8: 15, RX: 3, TX: 1, A0: 17 };
defBoard({
  type: 'wemos_d1_mini', name: 'Wemos D1 mini', desc: 'Small ESP8266 board with Wi-Fi, 3.3 V logic, one analog input (A0, 0–3.3 V). Same D0–D8 names as the NodeMCU; the blue LED is on D4, active LOW.',
  kicadPart: 'WeMos_D1_mini', fp: 'Module:WEMOS_D1_mini_light',
  top: ['TX', 'RX', 'D1', 'D2', 'D3', 'D4', 'GND', '5V'],
  bottom: ['RST', 'A0', 'D0', 'D5', 'D6', 'D7', 'D8', '3V3'],
  gap: 90, gpioOf: l => D1_PINS[l], box: [-28, -6, 128, 102],
  powerStamp: (P, S, x, g, ext) => powerUSB33(P, S, x, g, ext, { vin: '5V', v33: '3V3' }),
  body: () => '',
  internalGpio: [],
  mcu: {
    family: 'esp8266', variant: 'd1mini', vcc: 3.3, adcBits: 10, pwmBits: 10, logicRail: '3V3', rail3v3: '3V3', maxI: 0.012,
    i2c: { sda: 4, scl: 5 }, led: { gpio: 2, activeLow: true, model: 'blue' }, inputOnly: [17], adc: [17], dac: [], touch: {}, wifi: true,
    consts: { LED_BUILTIN: 2, D0: 16, D1: 5, D2: 4, D3: 0, D4: 2, D5: 14, D6: 12, D7: 13, D8: 15, A0: 17, SDA: 4, SCL: 5, TX: 1, RX: 3 }
  }
});
boardArt('wemos_d1_mini', () => {
  let s = A.pcb(-28, -6, 128, 102, '#1c4e9a', { holes: [], holeR: 1.6 });
  s += A.usbMicro(-36, 38, 14, 18) + A.tact(-18, 70, 'RST');
  // ESP-12F module under its shield can, PCB antenna past the right edge of the can
  s += `<rect x="-4" y="18" width="80" height="48" rx="1.5" fill="url(#esMetal)" stroke="#7d828a" stroke-width=".4"/>` + T(36, 38, 'ESP-12F', { size: 5, fill: '#3b4047', weight: 700 }) + T(36, 46, 'ESP8266EX', { size: 3.2, fill: '#555b63' }) + T(36, 56, 'WEMOS D1 mini', { size: 3.2, fill: '#555b63' });
  s += `<path d="M82 20 h12 v8 h-9 v6 h9 v6 h-9 v6 h9" fill="none" stroke="url(#esGold)" stroke-width="1.2"/>`;
  s += A.boardLed(-16, 22, '#3a8cff', 'bled', 'D4');
  return s;
});

/* =====================================================================
 * Libraries
 * ===================================================================== */
LIB_EXT.push((api, M, sim, spec) => {
  // Replies to requests from other boards go back to them instead of the
  // Browser tab (see httpRequest).
  if (!M.__p5) {
    M.__p5 = true;
    const out = M.out.bind(M);
    M.out = (t, d) => {
      if (t === 'http' && d && M.replies && M.replies.has(d.id)) { const f = M.replies.get(d.id); M.replies.delete(d.id); f(d); return; }
      out(t, d);
    };
  }

  /* ---- HTTPClient (ESP32 HTTPClient.h, ESP8266HTTPClient.h) ---- */
  if (spec.wifi) {
    Object.assign(api, {
      HTTP_CODE_OK: 200, HTTP_CODE_CREATED: 201, HTTP_CODE_NO_CONTENT: 204, HTTP_CODE_MOVED_PERMANENTLY: 301, HTTP_CODE_FOUND: 302, HTTP_CODE_BAD_REQUEST: 400,
      HTTP_CODE_UNAUTHORIZED: 401, HTTP_CODE_FORBIDDEN: 403, HTTP_CODE_NOT_FOUND: 404, HTTP_CODE_INTERNAL_SERVER_ERROR: 500,
      HTTPC_ERROR_CONNECTION_REFUSED: -1, HTTPC_ERROR_SEND_HEADER_FAILED: -2, HTTPC_ERROR_NOT_CONNECTED: -4, HTTPC_ERROR_CONNECTION_LOST: -5, HTTPC_ERROR_READ_TIMEOUT: -11,
      HTTPC_STRICT_FOLLOW_REDIRECTS: 1, HTTPC_FORCE_FOLLOW_REDIRECTS: 2, HTTPC_DISABLE_FOLLOW_REDIRECTS: 0
    });
    const ERR = { '-1': 'connection refused', '-2': 'send header failed', '-3': 'send payload failed', '-4': 'not connected', '-5': 'connection lost', '-6': 'no stream', '-7': 'no HTTP server', '-8': 'too less ram', '-9': 'Transfer-Encoding not supported', '-10': 'Stream write error', '-11': 'read Timeout' };
    api.HTTPClient = class {
      constructor() { this.url = ''; this.hdr = {}; this.res = null; this.timeout = 5000; }
      // begin(url) / begin(client, url) / begin(host, port, path)
      begin(a, b, c) {
        if (typeof a === 'string' && typeof b === 'number') this.url = `http://${a}:${b}${c || '/'}`;
        else this.url = String(typeof a === 'string' ? a : b);
        this.hdr = {}; this.res = null;
        return !!httpParseUrl(this.url);
      }
      addHeader(k, v) { this.hdr[k] = String(v); }
      setAuthorization(u, p) { this.hdr.Authorization = 'Basic ' + (typeof btoa === 'function' ? btoa(p == null ? u : `${u}:${p}`) : ''); }
      setTimeout(ms) { this.timeout = ms; } setConnectTimeout() {} setReuse() {} setFollowRedirects() {} setUserAgent() {} useHTTP10() {}
      collectHeaders() {}
      *sendRequest(method, body = '') {
        if (!this.url) return -1;
        const job = httpRequest(sim, M, String(method).toUpperCase(), this.url, this.hdr, typeof body === 'string' ? body : bleBytes(body));
        const until = sim.t + this.timeout / 1000;
        while (!job.done && sim.t < until) yield ['d', 0.005];
        this.res = job.done ? job.res : { code: -11, body: '' };
        return this.res.code;
      }
      *GET() { return yield* this.sendRequest('GET'); }
      *POST(body) { return yield* this.sendRequest('POST', body); }
      *PUT(body) { return yield* this.sendRequest('PUT', body); }
      *PATCH(body) { return yield* this.sendRequest('PATCH', body); }
      getString() { return this.res ? this.res.body : ''; }
      getSize() { return this.res ? this.res.body.length : -1; }
      getStream() { const s = this.getString(); let i = 0; return { available: () => s.length - i, read: () => (i < s.length ? s.charCodeAt(i++) : -1), readString: () => { const r = s.slice(i); i = s.length; return r; } }; }
      header(n) { return (this.res && this.res.headers && this.res.headers[n]) || ''; }
      hasHeader(n) { return !!this.header(n); }
      connected() { return !!this.res; }
      end() { this.res = null; }
      errorToString(code) { return ERR[String(code)] || ''; }
    };
  }

  /* ---- ArduinoJson (version 6/7, the everyday subset) ----
   * A JsonDocument is a plain JS object: doc["key"] reads and writes
   * members directly. Arrays and objects inside it get size(), add() and
   * containsKey(). .as<T>() is removed by the translator (the value is
   * already the right JS type). */
  const jsonWrap = v => {
    if (v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, 'size')) { if (!Array.isArray(v)) for (const k of Object.keys(v)) v[k] = jsonWrap(v[k]); return v; }
    if (Array.isArray(v)) {
      v.forEach((x, i) => { v[i] = jsonWrap(x); });
      Object.defineProperties(v, { size: { value() { return this.length; }, configurable: true }, add: { value(x) { this.push(x); return true; } },
        createNestedObject: { value() { const o = jsonWrap({}); this.push(o); return o; } }, isNull: { value: () => false } });
    } else if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) v[k] = jsonWrap(v[k]);
      Object.defineProperties(v, { size: { value() { return Object.keys(this).length; }, configurable: true }, containsKey: { value(k) { return k in this; } },
        createNestedObject: { value(k) { return (this[k] = jsonWrap({})); } }, createNestedArray: { value(k) { return (this[k] = jsonWrap([])); } },
        remove: { value(k) { delete this[k]; } }, isNull: { value() { return Object.keys(this).length === 0; } } });
    }
    return v;
  };
  api.JsonDocument = class {
    constructor() { jsonWrap(this); }
    clear() { for (const k of Object.keys(this)) delete this[k]; }
    memoryUsage() { return JSON.stringify(this).length; } capacity() { return 4096; } overflowed() { return false; } shrinkToFit() {}
    to() { return this; }
  };
  api.StaticJsonDocument = api.DynamicJsonDocument = api.JsonDocument;
  api.JsonObject = class { constructor() { return jsonWrap({}); } };
  api.JsonArray = class { constructor() { return jsonWrap([]); } };
  api.DeserializationError = class { constructor(c) { this.c = c; } c_str() { return this.c; } toString() { return this.c; } };
  const jsonText = src => (src == null ? '' : typeof src === 'string' ? src : typeof src.readString === 'function' ? src.readString() : Array.isArray(src) || src instanceof Uint8Array ? bleBytes(Array.from(src)) : String(src));
  // Fills doc and returns null (no error) or an error object, so "if (err)" works.
  api.deserializeJson = (doc, src) => {
    let v;
    const s = jsonText(src);
    if (!s.trim()) return new api.DeserializationError('EmptyInput');
    try { v = JSON.parse(s); } catch (e) { return new api.DeserializationError(/Unexpected end/.test(e.message) ? 'IncompleteInput' : 'InvalidInput'); }
    for (const k of Object.keys(doc)) delete doc[k];
    if (Array.isArray(v)) { v.forEach((x, i) => { doc[i] = x; }); Object.defineProperty(doc, '__arr', { value: true, configurable: true }); }
    else if (v && typeof v === 'object') Object.assign(doc, v);
    jsonWrap(doc);
    return null;
  };
  const jsonOut = doc => (doc && doc.__arr ? Object.keys(doc).map(k => doc[k]) : doc);
  api.measureJson = doc => JSON.stringify(jsonOut(doc)).length;
  // serializeJson(doc, out): out = __sj(doc, out) after translation. A
  // stream (Serial, a client) gets the text printed; a String gets it back.
  api.__sj = (doc, target, pretty) => {
    const s = JSON.stringify(jsonOut(doc), null, pretty ? 2 : 0);
    if (target && typeof target === 'object' && typeof target.print === 'function') { target.print(s); return target; }
    return s;
  };
  api.serializeJson = (doc, target) => { const r = api.__sj(doc, target); return typeof r === 'string' ? r : r; };

  /* ---- ArduinoOTA ----
   * Over-the-air upload needs the Arduino IDE and a real network, so the
   * simulator only accepts the calls and says what would happen. */
  if (spec.wifi) {
    const ota = { host: 'esp-' + String(M.B.id), started: false, cbs: {} };
    api.ArduinoOTA = {
      setHostname(h) { ota.host = String(h); }, getHostname: () => ota.host,
      setPassword() {}, setPasswordHash() {}, setPort() {}, setRebootOnSuccess() {}, setMdnsEnabled() {},
      onStart(f) { ota.cbs.start = f; return this; }, onEnd(f) { ota.cbs.end = f; return this; }, onProgress(f) { ota.cbs.progress = f; return this; }, onError(f) { ota.cbs.error = f; return this; },
      getCommand: () => 0,
      begin() {
        if (M.wifi.status !== 3) { M.out('warn', 'ArduinoOTA.begin() needs Wi-Fi: connect first.'); return; }
        ota.started = true;
        M.out('serial', `\r\n[ESPSIM] OTA ready. On hardware the Arduino IDE now lists the network port "${ota.host} at 192.168.4.20". Uploads in ESPSIM use the Run button instead.\r\n`);
      },
      handle() {}, end() { ota.started = false; }
    };
    Object.assign(api, { OTA_AUTH_ERROR: 0, OTA_BEGIN_ERROR: 1, OTA_CONNECT_ERROR: 2, OTA_RECEIVE_ERROR: 3, OTA_END_ERROR: 4, U_FLASH: 0, U_SPIFFS: 100 });
  }

  /* ---- USB keyboard and mouse (Keyboard.h / Mouse.h) ---- */
  if (spec.usbHid || spec.variant === 's3') {
    const pc = () => sim.parts.find(P => P.type === 'usb_pc') || null;
    let warned = false;
    const host = () => { const P = pc(); if (!P && !warned) { warned = true; M.out('warn', 'Add a "Computer (USB keyboard/mouse view)" part to see what the board types.'); } return P; };
    const K = { KEY_LEFT_CTRL: 0x80, KEY_LEFT_SHIFT: 0x81, KEY_LEFT_ALT: 0x82, KEY_LEFT_GUI: 0x83, KEY_RIGHT_CTRL: 0x84, KEY_RIGHT_SHIFT: 0x85, KEY_RIGHT_ALT: 0x86, KEY_RIGHT_GUI: 0x87,
      KEY_UP_ARROW: 0xda, KEY_DOWN_ARROW: 0xd9, KEY_LEFT_ARROW: 0xd8, KEY_RIGHT_ARROW: 0xd7, KEY_BACKSPACE: 0xb2, KEY_TAB: 0xb3, KEY_RETURN: 0xb0, KEY_ESC: 0xb1,
      KEY_INSERT: 0xd1, KEY_DELETE: 0xd4, KEY_PAGE_UP: 0xd3, KEY_PAGE_DOWN: 0xd6, KEY_HOME: 0xd2, KEY_END: 0xd5, KEY_CAPS_LOCK: 0xc1 };
    for (let i = 1; i <= 12; i++) K['KEY_F' + i] = 0xc1 + i;
    Object.assign(api, K, { MOUSE_LEFT: 1, MOUSE_RIGHT: 2, MOUSE_MIDDLE: 4, MOUSE_ALL: 7 });
    const NAMES = Object.fromEntries(Object.entries(K).map(([n, v]) => [v, n.replace(/^KEY_(LEFT_|RIGHT_)?/, '').replace('_ARROW', '').toLowerCase()]));
    const MODS = new Set([0x80, 0x81, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87]);
    const held = new Set();
    const typeKey = code => {
      const P = host(); if (!P) return 1;
      const add = s => { P.st.text = ((P.st.text || '') + s).slice(-600); };
      if (typeof code === 'string') code = code.charCodeAt(0);
      if (MODS.has(code)) return 1;
      const mods = [...held].filter(m => MODS.has(m) && m !== 0x81 && m !== 0x85);
      const ch = code < 128 ? String.fromCharCode(code) : null;
      // shortcuts (Ctrl/Alt/GUI held) show as [ctrl+c] instead of typing
      if (mods.length) { add('[' + mods.map(m => NAMES[m]).join('+') + '+' + (ch ? ch.toLowerCase() : NAMES[code]) + ']'); return 1; }
      if (code === 0xb0 || code === 10) add('\n');
      else if (code === 13) {}
      else if (code === 0xb2) P.st.text = (P.st.text || '').slice(0, -1);
      else if (code === 0xb3) add('    ');
      else if (ch) add(held.has(0x81) || held.has(0x85) ? ch.toUpperCase() : ch);
      else add('[' + (NAMES[code] || code) + ']');
      return 1;
    };
    api.Keyboard = {
      begin() { host(); }, end() {},
      write(c) { return typeKey(c); },
      press(c) { const code = typeof c === 'string' ? c.charCodeAt(0) : c; held.add(code); if (!MODS.has(code)) typeKey(code); return 1; },
      release(c) { held.delete(typeof c === 'string' ? c.charCodeAt(0) : c); return 1; },
      releaseAll() { held.clear(); },
      print(v, f) { const s = fmtPrint(v, f); for (const ch of s) typeKey(ch.charCodeAt(0)); return s.length; },
      println(v, f) { const n = v === undefined ? 0 : this.print(v, f); typeKey(10); return n + 1; }
    };
    const mouse = { b: 0 };
    api.Mouse = {
      begin() { host(); }, end() {},
      // relative movement in pixels, clipped to the screen (122 × 66 here)
      move(x, y) { const P = host(); if (!P) return; P.st.mx = Math.max(0, Math.min(120, (P.st.mx ?? 61) + x / 4)); P.st.my = Math.max(6, Math.min(62, (P.st.my ?? 33) + y / 4)); },
      click(b = 1) { const P = host(); if (P) P.st.clicks = (P.st.clicks || 0) + 1; void b; },
      press(b = 1) { mouse.b |= b; }, release(b = 1) { mouse.b &= ~b; if (b & 1) this.click(1); },
      isPressed(b = 1) { return !!(mouse.b & b); }
    };
  }
});
