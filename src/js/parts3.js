/* =====================================================================
 * ESPSIM — parts batch 3: radios, serial modules, colour screens, boards
 * ---------------------------------------------------------------------
 *   hc05            Bluetooth serial module with a phone app beside it
 *   bt_phone        phone that pairs with an ESP32's built-in Bluetooth
 *   gps_neo6m       GPS module that sends NMEA sentences once a second
 *   lora_sx1278     LoRa radio (Ra-02), packets between boards
 *   nrf24l01        2.4 GHz radio, packets between boards
 *   tft_ili9341     2.8" 240×320 colour TFT (SPI)
 *   tft_st7789      1.3" 240×240 colour TFT (SPI)
 *   esp8266_nodemcu, esp32_s3, arduino_mega   new boards
 * Libraries (LIB_EXT): SoftwareSerial / HardwareSerial / Serial1-3 routed
 * to wired serial modules, BluetoothSerial, TinyGPSPlus, LoRa, RF24,
 * ESP-NOW, Adafruit_ILI9341, Adafruit_ST7789, TFT_eSPI.
 *
 * Radio links: every board's radio object registers in sim.radios. A
 * packet sent by one board is delivered to every other radio of the same
 * kind and setting (frequency + sync word for LoRa, address for nRF24,
 * MAC for ESP-NOW) a few milliseconds later. There is no range limit.
 * ===================================================================== */

['SoftwareSerial', 'HardwareSerial', 'BluetoothSerial', 'TinyGPSPlus', 'RF24', 'esp_now_peer_info_t', 'esp_now_recv_info_t',
  'Adafruit_ILI9341', 'Adafruit_ST7789', 'Adafruit_ST7735', 'TFT_eSPI', 'TFT_eSprite', 'ESP8266WebServer'].forEach(c => CPP_CLASSES.add(c));

/* ---------- phone app drawing shared by the HC-05 and the ESP32 phone ---------- */
// Keys send one character each; "Send" sends the "Message" property.
const PHONE_KEYS = [['1', '1'], ['0', '0'], ['A', 'A'], ['F', '▲'], ['B', '▼'], ['S', '■'], ['L', '◀'], ['R', '▶'], ['send', 'Send']];
function phoneArt(x, y) {
  let s = `<g filter="url(#esShadow)"><rect x="${x}" y="${y}" width="56" height="96" rx="7" fill="#15171b"/></g>` +
    `<rect x="${x}" y="${y}" width="56" height="96" rx="7" fill="url(#esV)" opacity=".5"/><rect x="${x + 3}" y="${y + 8}" width="50" height="38" rx="2" fill="#0c1a24"/>`;
  for (let i = 0; i < 4; i++) s += `<text class="pl${i}" x="${x + 5}" y="${y + 15 + i * 8}" font-size="4.2" fill="#9fe3ff" font-family="ui-monospace,monospace"></text>`;
  PHONE_KEYS.forEach(([, lbl], i) => {
    const kx = x + 4 + (i % 3) * 16.5, ky = y + 50 + Math.floor(i / 3) * 14;
    s += `<rect x="${kx}" y="${ky}" width="15" height="12" rx="2.5" fill="${lbl === 'Send' ? '#2f6fe0' : '#2a2e35'}"/>` + T(kx + 7.5, ky + 8, lbl, { size: lbl.length > 2 ? 3.4 : 4.6, fill: '#fff' });
  });
  return s + `<circle class="link" cx="${x + 28}" cy="${y + 4}" r="1.4" fill="#3a8cff" opacity=".2"/>`;
}
function phoneHit(lx, ly, x, y) {
  const c = Math.floor((lx - x - 4) / 16.5), r = Math.floor((ly - y - 50) / 14);
  if (c < 0 || c > 2 || r < 0 || r > 2) return null;
  return 'p' + (r * 3 + c);
}
function phonePaint(g, vis) {
  const lines = (vis.log || '').split('\n').filter(Boolean).slice(-4);
  for (let i = 0; i < 4; i++) { const t = g.querySelector('.pl' + i); if (t) t.textContent = (lines[i] || '').slice(0, 18); }
  const l = g.querySelector('.link'); if (l) l.setAttribute('opacity', vis.link ? 1 : 0.2);
}
function phoneInput(P, k, v) {
  if (!v || !/^p\d$/.test(k)) return;
  const key = PHONE_KEYS[+k.slice(1)][0];
  const s = key === 'send' ? String(prop(P, 'msg')) + '\n' : key;
  P.st.toBoard = (P.st.toBoard || '') + s;
  P.st.log = ((P.st.log || '') + '\n> ' + s.trim()).slice(-400);
}
function phoneLog(P, s) {
  // text from the board shows on the phone; keep the last few hundred characters
  let log = (P.st.log || '') + '';
  if (!P.st.rxOpen) { log += '\n'; P.st.rxOpen = true; }
  for (const ch of s) { if (ch === '\n') { P.st.rxOpen = false; log += '\n'; } else if (ch !== '\r') log += ch; }
  P.st.log = log.slice(-400);
}

/* =====================================================================
 * HC-05 Bluetooth serial module (wired to the board's RX/TX)
 * ===================================================================== */
defPart({
  type: 'hc05', name: 'Bluetooth module (HC-05)', cat: 'Communication', ref: 'U', interact: 'keys',
  desc: 'Bluetooth serial module, 9600 baud. A phone app is drawn beside it: its keys send characters to the board, and what the board prints shows on the phone. Wire TXD to the board\'s RX pin and RXD to TX. Library: SoftwareSerial (Uno) or Serial2 (ESP32).',
  props: { msg: { label: 'Message the Send key sends', type: 'text', def: 'hello' } },
  pins: () => modulePins(['STATE', 'RXD', 'TXD', 'GND', 'VCC', 'EN']),
  box: () => [-8, -104, 136, 104],
  svg: () => {
    let s = D2.pcb(-6, -60, 62, 56, '#1f5bb5') + A.rect(2, -56, 44, 26, '#1d3f80', { rx: 1 }) + A.qfp(10, -52, 12, 12, 'BC417');
    s += `<path d="M30 -54 h12 v4 h-10 v4 h10 v4 h-10" fill="none" stroke="url(#esGold)" stroke-width="1"/>`;
    s += T(25, -24, 'HC-05', { size: 4, fill: '#fff', weight: 700 }) + `<circle class="led" cx="48" cy="-16" r="1.8" fill="#ff3b30"/>`;
    return s + phoneArt(70, -100) + D2.pins(['STATE', 'RXD', 'TXD', 'GND', 'VCC', 'EN']);
  },
  hitKey: (lx, ly) => phoneHit(lx, ly, 70, -100),
  paint(p, g, vis) { phonePaint(g, vis); g.querySelector('.led').setAttribute('opacity', vis.on ? (vis.link ? 1 : (vis.blink ? 1 : 0.2)) : 0.1); },
  stamp(P, S) { const g = P.n('GND'); S.r(P.n('VCC'), g, 120); S.r(P.n('TXD'), P.n('VCC'), 10000); },
  step(P, sim) {
    const on = powered(sim, P, 'VCC', 'GND', 3);
    P.vis.on = on; P.vis.link = on && !!P.st.opened; P.vis.blink = (sim.t * 4 | 0) % 2; P.vis.log = P.st.log || '';
  },
  input: phoneInput,
  // Serial-module interface used by SoftwareSerial / Serial2 (see LIB_EXT below).
  uart: {
    read(P) { const s = P.st.toBoard || ''; P.st.toBoard = ''; return s; },
    write(P, s) { phoneLog(P, s); },
    open(P) { P.st.opened = true; }
  }
});

/* ESP32 built-in Bluetooth: a phone with no wires. */
defPart({
  type: 'bt_phone', name: 'Phone (Bluetooth app)', cat: 'Communication', ref: 'X', interact: 'keys',
  desc: 'A phone running a Bluetooth terminal app. It pairs with an ESP32 that calls SerialBT.begin(). Keys send characters; what the ESP32 prints appears on the screen. No wires needed.',
  props: { msg: { label: 'Message the Send key sends', type: 'text', def: 'hello' } },
  pins: () => [],
  box: () => [0, -100, 60, 100],
  svg: () => phoneArt(2, -98),
  hitKey: (lx, ly) => phoneHit(lx, ly, 2, -98),
  paint(p, g, vis) { phonePaint(g, vis); },
  stamp() {},
  step(P) { P.vis.log = P.st.log || ''; P.vis.link = !!P.st.opened; },
  input: phoneInput,
  uart: { read(P) { const s = P.st.toBoard || ''; P.st.toBoard = ''; return s; }, write(P, s) { phoneLog(P, s); }, open(P) { P.st.opened = true; } }
});

/* =====================================================================
 * GPS module (u-blox NEO-6M)
 * ===================================================================== */
const nmeaSum = s => { let c = 0; for (const ch of s) c ^= ch.charCodeAt(0); return c.toString(16).toUpperCase().padStart(2, '0'); };
function nmeaCoord(v, lat) {
  const a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60;
  return (lat ? String(d).padStart(2, '0') : String(d).padStart(3, '0')) + m.toFixed(5).padStart(8, '0') + ',' + (lat ? (v >= 0 ? 'N' : 'S') : (v >= 0 ? 'E' : 'W'));
}
defPart({
  type: 'gps_neo6m', name: 'GPS module (NEO-6M)', cat: 'Communication', ref: 'U',
  desc: 'GPS receiver that sends NMEA sentences at 9600 baud once a second. Set the position, speed and satellites with the sliders; a speed above 0 moves it east. Library: TinyGPSPlus. Wire TX to the board\'s RX.',
  props: { lat: { label: 'Start latitude', type: 'text', def: '51.4779' }, lon: { label: 'Start longitude', type: 'text', def: '-0.0015' } },
  controls: () => [{ key: 'kmh', label: 'Speed (km/h)', min: 0, max: 120, step: 1, def: 0 }, { key: 'sats', label: 'Satellites', min: 0, max: 12, step: 1, def: 8 },
    { key: 'alt', label: 'Altitude (m)', min: 0, max: 3000, step: 5, def: 45 }, { key: 'head', label: 'Heading (°)', min: 0, max: 359, step: 1, def: 90 }],
  pins: () => modulePins(['VCC', 'RX', 'TX', 'GND']),
  box: () => [-10, -76, 56, 76],
  svg: () => {
    let s = D2.pcb(-8, -72, 52, 68, '#1f5bb5');
    s += `<rect x="-2" y="-68" width="40" height="40" rx="2" fill="#c8a24a"/><rect x="2" y="-64" width="32" height="32" rx="1" fill="url(#esGold)"/><rect x="14" y="-52" width="8" height="8" rx="1" fill="#b98b2c"/>`;
    s += A.rect(4, -24, 26, 12, '#d9dde2', { rx: 1 }) + T(17, -16.5, 'NEO-6M', { size: 3.2, fill: '#333' }) + `<circle class="fix" cx="38" cy="-20" r="1.6" fill="#45ff70"/>`;
    return s + D2.pins(['VCC', 'RX', 'TX', 'GND']);
  },
  paint(p, g, vis) { g.querySelector('.fix').setAttribute('opacity', vis.on && vis.fix && vis.blink ? 1 : 0.15); },
  stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 100); },
  step(P, sim) {
    const st = P.st, on = powered(sim, P, 'VCC', 'GND', 2.7);
    if (st.lat == null) { st.lat = parseFloat(prop(P, 'lat')) || 0; st.lon = parseFloat(prop(P, 'lon')) || 0; }
    const kmh = st.kmh ?? 0, head = (st.head ?? 90) * Math.PI / 180;
    // move along the heading: 1° of latitude ≈ 111.32 km
    const km = kmh * sim.dt / 3600;
    st.lat += km * Math.cos(head) / 111.32;
    st.lon += km * Math.sin(head) / (111.32 * Math.max(0.01, Math.cos(st.lat * Math.PI / 180)));
    P.vis.on = on; P.vis.fix = (st.sats ?? 8) >= 3; P.vis.blink = (sim.t * 2 | 0) % 2;
    if (!on) return;
    const sec = Math.floor(sim.t);
    if (sec !== st.lastSec) {
      st.lastSec = sec;
      const d = new Date(Date.now() - (Date.now() % 1000) + sec * 0); d.setTime(Date.now());
      const hh = String(d.getUTCHours()).padStart(2, '0'), mm = String(d.getUTCMinutes()).padStart(2, '0'), ss = String(d.getUTCSeconds()).padStart(2, '0');
      const date = String(d.getUTCDate()).padStart(2, '0') + String(d.getUTCMonth() + 1).padStart(2, '0') + String(d.getUTCFullYear() % 100).padStart(2, '0');
      const fix = P.vis.fix, sats = st.sats ?? 8;
      const knots = (kmh / 1.852).toFixed(2), course = (st.head ?? 90).toFixed(2);
      const rmc = `GPRMC,${hh}${mm}${ss}.00,${fix ? 'A' : 'V'},${fix ? nmeaCoord(st.lat, true) : ','},${fix ? nmeaCoord(st.lon, false) : ','},${knots},${course},${date},,,A`;
      const gga = `GPGGA,${hh}${mm}${ss}.00,${fix ? nmeaCoord(st.lat, true) : ','},${fix ? nmeaCoord(st.lon, false) : ','},${fix ? 1 : 0},${String(sats).padStart(2, '0')},${(1.8 - sats * 0.08).toFixed(2)},${(st.alt ?? 45).toFixed(1)},M,46.9,M,,`;
      st.out = (st.out || '') + `$${rmc}*${nmeaSum(rmc)}\r\n$${gga}*${nmeaSum(gga)}\r\n`;
      if (st.out.length > 2000) st.out = st.out.slice(-1000);
    }
  },
  input(P, k, v) { P.st[k] = +v; },
  uart: { read(P) { const s = P.st.out || ''; P.st.out = ''; return s; }, write() {}, open() {} }
});

/* =====================================================================
 * LoRa SX1278 (Ra-02) and nRF24L01 radios
 * ===================================================================== */
function radioArt(kind) {
  if (kind === 'lora') {
    let s = D2.pcb(-6, -58, 82, 54, '#1b5e3b') + `<rect x="8" y="-54" width="44" height="40" rx="1.5" fill="url(#esMetal)" stroke="#7d828a" stroke-width=".4"/>`;
    s += T(30, -38, 'Ra-02', { size: 5, fill: '#3b4047', weight: 700 }) + T(30, -30, 'SX1278 433MHz', { size: 3, fill: '#555b63' });
    s += `<path d="M60 -48 v-26 m0 0 l-3 4 m3 -4 l3 4" stroke="#c9a33a" stroke-width="1.4" fill="none"/><circle cx="60" cy="-48" r="2" fill="url(#esGold)"/>`;
    return s + `<circle class="tx" cx="66" cy="-20" r="1.6" fill="#ff3b30"/><circle class="rx" cx="66" cy="-12" r="1.6" fill="#45ff70"/>`;
  }
  let s = D2.pcb(-6, -46, 82, 42, '#0f1a33') + A.qfp(12, -36, 14, 14, 'nRF24');
  s += `<path d="M44 -42 h28 v6 h-24 v6 h24 v6 h-24 v6 h24" fill="none" stroke="url(#esGold)" stroke-width="1.6"/>`;
  return s + A.crystal(30, -18, 10, 5) + `<circle class="tx" cx="4" cy="-14" r="1.6" fill="#ff3b30"/><circle class="rx" cx="4" cy="-8" r="1.6" fill="#45ff70"/>`;
}
const radioStep = (P, sim, vcc) => {
  P.vis.on = powered(sim, P, vcc, 'GND', 2.6);
  P.st.txT = Math.max(0, (P.st.txT || 0) - sim.dt); P.st.rxT = Math.max(0, (P.st.rxT || 0) - sim.dt);
  P.vis.tx = P.st.txT > 0; P.vis.rx = P.st.rxT > 0;
};
const radioPaint = (g, vis) => { g.querySelector('.tx').setAttribute('opacity', vis.tx ? 1 : 0.15); g.querySelector('.rx').setAttribute('opacity', vis.rx ? 1 : 0.15); };
defPart({
  type: 'lora_sx1278', name: 'LoRa radio (SX1278 Ra-02)', cat: 'Communication', ref: 'U',
  desc: '433 MHz long-range radio on SPI. Two boards with LoRa modules on the same frequency and sync word exchange packets. Library: LoRa (sandeepmistry). Default pins: NSS 10 / 5, RST 9 / 14, DIO0 2.',
  pins: () => modulePins(['GND', '3V3', 'RST', 'DIO0', 'NSS', 'MOSI', 'MISO', 'SCK']),
  box: () => [-8, -76, 86, 76],
  svg: () => radioArt('lora') + D2.pins(['GND', '3.3V', 'RST', 'DIO0', 'NSS', 'MOSI', 'MISO', 'SCK']),
  paint: (p, g, vis) => radioPaint(g, vis),
  stamp(P, S) { S.r(P.n('3V3'), P.n('GND'), 250); },
  step(P, sim) { radioStep(P, sim, '3V3'); }
});
defPart({
  type: 'nrf24l01', name: '2.4 GHz radio (nRF24L01)', cat: 'Communication', ref: 'U',
  desc: '2.4 GHz packet radio on SPI. Boards that open the same pipe address exchange up to 32 bytes per packet. Library: RF24 (radio(CE, CSN)). Power from 3.3 V only.',
  pins: () => modulePins(['GND', 'VCC', 'CE', 'CSN', 'SCK', 'MOSI', 'MISO', 'IRQ']),
  box: () => [-8, -48, 86, 48],
  svg: () => radioArt('nrf') + D2.pins(['GND', 'VCC', 'CE', 'CSN', 'SCK', 'MOSI', 'MISO', 'IRQ']),
  paint: (p, g, vis) => radioPaint(g, vis),
  stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 250); },
  step(P, sim) {
    radioStep(P, sim, 'VCC');
    const v = sim.v(P, 'VCC') - sim.v(P, 'GND');
    P.vis.warn = v > 3.7 ? ['VCC above 3.6 V: the nRF24L01 is a 3.3 V part'] : [];
  }
});

/* =====================================================================
 * Colour TFT screens
 * ===================================================================== */
// The worker packs RGB565 pixels one per UTF-16 character (cheap to post);
// the page turns that into an image.
const _tftCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
function tftToDataURL(str, w, h) {
  const c = _tftCanvas; c.width = w; c.height = h;
  const ctx = c.getContext('2d'), im = ctx.createImageData(w, h), d = im.data;
  for (let i = 0; i < w * h; i++) {
    const v = str.charCodeAt(i) || 0;
    d[i * 4] = ((v >> 11) & 31) * 255 / 31; d[i * 4 + 1] = ((v >> 5) & 63) * 255 / 63; d[i * 4 + 2] = (v & 31) * 255 / 31; d[i * 4 + 3] = 255;
  }
  ctx.putImageData(im, 0, 0);
  return c.toDataURL();
}
function packTft(buf) {
  let s = '';
  for (let i = 0; i < buf.length; i += 4096) s += String.fromCharCode.apply(null, buf.subarray(i, i + 4096));
  return s;
}
function defTft(type, name, w, h, pinNames, desc, look) {
  const sw = look.sw, sh = sw * h / w;      // drawn screen size
  defPart({
    type, name, cat: 'Outputs', ref: 'DS', desc,
    pins: () => modulePins(pinNames),
    box: () => [-10, -(sh + 26), Math.max(sw + 16, pinNames.length * 10 + 6), sh + 26],
    tft: { w, h },
    svg: () => {
      const W = Math.max(sw + 12, pinNames.length * 10 + 2);
      let s = D2.pcb(-8, -(sh + 22), W, sh + 18, look.pcb);
      // mounting holes in the corners, then the glass: a metal frame, the black
      // bezel round the active area, and a faint reflection across the top
      for (const [hx, hy] of [[-5, -(sh + 19)], [W - 11, -(sh + 19)], [-5, -7], [W - 11, -7]]) if (W > 40) s += A.hole(hx, hy, 1.6);
      s += `<rect x="-3" y="${-(sh + 19)}" width="${sw + 6}" height="${sh + 6}" rx="1.8" fill="#8d9299"/>`;
      s += `<rect x="-2" y="${-(sh + 18)}" width="${sw + 4}" height="${sh + 4}" rx="1.5" fill="#050608"/>`;
      // the flex cable folding round the bottom edge of the glass
      s += `<rect x="${sw / 2 - 8}" y="-14" width="16" height="3" fill="#c98b2a" opacity=".85"/>`;
      s += `<image class="scr" x="0" y="${-(sh + 16)}" width="${sw}" height="${sh}" preserveAspectRatio="none" style="image-rendering:pixelated"/>`;
      s += `<path d="M0 ${-(sh + 16)} h${sw} l${-sw * 0.35} ${sh * 0.42} h${-sw * 0.65} z" fill="#fff" opacity=".035" pointer-events="none"/>`;
      return s + D2.pins(pinNames);
    },
    paint(p, g, vis) {
      const img = g.querySelector('.scr');
      if (!vis.on || !vis.px) { img.removeAttribute('href'); img.dataset.v = ''; return; }
      if (img.dataset.v !== String(vis.ver)) { img.dataset.v = String(vis.ver); img.setAttribute('href', tftToDataURL(vis.px, w, h)); }
    },
    stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 60); },
    step(P, sim) {
      const on = powered(sim, P, 'VCC', 'GND', 2.6);
      if (!on && P.st.tft) P.st.tft = null;
      P.vis.on = on && !!P.st.tft;
      const t = P.st.tft;
      // repack at most every 40 ms of sim time, and only when something was drawn
      if (t && t.ver !== t.packed && sim.t - (t.packT || -1) >= 0.04) { t.packed = t.ver; t.packT = sim.t; P.vis.px = packTft(t.buf); P.vis.ver = t.ver; }
    }
  });
}
defTft('tft_ili9341', '2.8" colour TFT (ILI9341)', 240, 320, ['VCC', 'GND', 'CS', 'RESET', 'DC', 'MOSI', 'SCK', 'LED', 'MISO'],
  '240×320 colour screen on SPI. Library: Adafruit_ILI9341 (tft(CS, DC, RST)) or TFT_eSPI.', { sw: 90, pcb: '#b3261e' });
defTft('tft_st7789', '1.3" colour TFT (ST7789)', 240, 240, ['GND', 'VCC', 'SCL', 'SDA', 'RES', 'DC', 'BLK'],
  '240×240 IPS colour screen on SPI (no CS pin). Library: Adafruit_ST7789 (tft(CS=-1, DC, RST), tft.init(240, 240)) or TFT_eSPI.', { sw: 70, pcb: '#1f5bb5' });

/* =====================================================================
 * Boards: NodeMCU ESP8266, ESP32-S3 DevKitC, Arduino Mega 2560
 * ===================================================================== */
const ESP8266_PINS = { D0: 16, D1: 5, D2: 4, D3: 0, D4: 2, D5: 14, D6: 12, D7: 13, D8: 15, RX: 3, TX: 1, A0: 17, SD3: 10, SD2: 9 };
defBoard({
  type: 'esp8266_nodemcu', name: 'NodeMCU ESP8266', desc: 'ESP-12E module, Wi-Fi, 3.3 V logic, one analog input (A0, 0–3.3 V on this board). Pin names D0–D8 as printed.',
  kicadPart: 'NodeMCU', fp: 'Module:NodeMCU',
  top: ['D0', 'D1', 'D2', 'D3', 'D4', '3V3', 'GND', 'D5', 'D6', 'D7', 'D8', 'RX', 'TX', 'GND', '3V3'],
  bottom: ['A0', 'RSV', 'RSV', 'SD3', 'SD2', 'SD1', 'CMD', 'SD0', 'CLK', 'GND', '3V3', 'EN', 'RST', 'GND', 'VIN'],
  gap: 90, gpioOf: l => ESP8266_PINS[l], box: [-62, -6, 216, 102],
  powerStamp: (P, S, x, g, ext) => powerUSB33(P, S, x, g, ext, { vin: 'VIN', v33: '3V3' }),
  body: () => '',
  internalGpio: [],
  mcu: {
    family: 'esp8266', vcc: 3.3, adcBits: 10, pwmBits: 10, logicRail: '3V3', rail3v3: '3V3', maxI: 0.012,
    i2c: { sda: 4, scl: 5 }, led: { gpio: 2, activeLow: true, model: 'blue' }, inputOnly: [17], adc: [17], dac: [], touch: {}, wifi: true,
    consts: { LED_BUILTIN: 2, D0: 16, D1: 5, D2: 4, D3: 0, D4: 2, D5: 14, D6: 12, D7: 13, D8: 15, A0: 17, SDA: 4, SCL: 5, TX: 1, RX: 3 }
  }
});
boardArt('esp8266_nodemcu', () => {
  let s = A.pcb(-62, -6, 216, 102, '#1d1f24', { holes: [[-57, 1], [-57, 89], [149, 1], [149, 89]], holeR: 1.8 });
  s += A.usbMicro(-70, 37, 16, 16);
  s += A.rect(80, 10, 70, 70, '#1b1d21', { rx: 1.5 }) + `<rect x="84" y="14" width="48" height="62" rx="1" fill="url(#esMetal)" stroke="#7d828a" stroke-width=".4"/>`;
  s += `<path d="M137 16 h10 v10 h-7 v8 h7 v8 h-7 v8 h7 v8" fill="none" stroke="url(#esGold)" stroke-width="1.4"/>`;
  s += T(108, 42, 'ESP-12E', { size: 5, fill: '#3b4047', weight: 700 }) + T(108, 50, 'ESP8266MOD', { size: 3.4, fill: '#555b63' });
  s += A.qfp(-24, 32, 16, 16, 'CH340') + A.tact(-42, 22, 'RST') + A.tact(-42, 68, 'FLASH');
  s += A.boardLed(60, 14, '#3a8cff', 'bled', 'D4') + A.boardLed(2, 58, '#ff3b30', 'pwr', '') + A.silk(30, 72, 'NodeMCU V3 · ESPSIM', { size: 3.2 });
  return s;
});

const S3_TOP = ['3V3', '3V3', 'RST', 'GPIO4', 'GPIO5', 'GPIO6', 'GPIO7', 'GPIO15', 'GPIO16', 'GPIO17', 'GPIO18', 'GPIO8', 'GPIO3', 'GPIO46', 'GPIO9', 'GPIO10', 'GPIO11', 'GPIO12', 'GPIO13', 'GPIO14', '5V', 'GND'];
const S3_BOT = ['GND', 'TX', 'RX', 'GPIO1', 'GPIO2', 'GPIO42', 'GPIO41', 'GPIO40', 'GPIO39', 'GPIO38', 'GPIO37', 'GPIO36', 'GPIO35', 'GPIO0', 'GPIO45', 'GPIO48', 'GPIO47', 'GPIO21', 'GPIO20', 'GPIO19', 'GND', 'GND'];
defBoard({
  type: 'esp32_s3', name: 'ESP32-S3 DevKitC', desc: 'Dual-core ESP32-S3 with Wi-Fi and BLE, native USB, 3.3 V logic. RGB LED on GPIO48.',
  kicadPart: 'ESP32-S3-DevKitC', fp: 'Module:ESP32-S3-DevKitC',
  top: S3_TOP, bottom: S3_BOT, gap: 100,
  gpioOf: l => { if (l === 'TX') return 43; if (l === 'RX') return 44; const m = /^GPIO(\d+)$/.exec(l); return m ? +m[1] : undefined; },
  box: [-40, -6, 270, 112],
  powerStamp: (P, S, x, g, ext) => powerUSB33(P, S, x, g, ext, { vin: '5V', v33: '3V3' }),
  body: () => '',
  internalGpio: [],
  mcu: {
    family: 'esp32', variant: 's3', vcc: 3.3, adcBits: 12, pwmBits: 8, logicRail: '3V3', rail3v3: '3V3', maxI: 0.04,
    i2c: { sda: 8, scl: 9 }, led: null, inputOnly: [], adc: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20], dac: [], touch: { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, 11: 11, 12: 12, 13: 13, 14: 14 }, wifi: true,
    consts: { RGB_BUILTIN: 48, LED_BUILTIN: 48, SDA: 8, SCL: 9, TX: 43, RX: 44, MOSI: 11, MISO: 13, SCK: 12, SS: 10, A0: 1, A1: 2, A2: 3, A3: 4, A4: 5, A5: 6 }
  }
});
boardArt('esp32_s3', () => {
  let s = A.pcb(-40, -6, 270, 112, '#1d1f24', { holes: [[-34, 2], [-34, 98], [224, 2], [224, 98]], holeR: 1.8 });
  s += A.usbC(-48, 20, 14, 16) + A.usbC(-48, 66, 14, 16) + A.silk(-26, 30, 'USB', { size: 2.6 }) + A.silk(-26, 76, 'UART', { size: 2.6 });
  s += A.rect(130, 12, 92, 80, '#1b1d21', { rx: 1.5 }) + `<rect x="134" y="16" width="66" height="72" rx="1" fill="url(#esMetal)" stroke="#7d828a" stroke-width=".4"/>`;
  s += `<path d="M206 18 h12 v10 h-9 v8 h9 v8 h-9 v8 h9 v8 h-9 v8 h9" fill="none" stroke="url(#esGold)" stroke-width="1.4"/>`;
  s += T(167, 48, 'ESP32-S3', { size: 6, fill: '#3b4047', weight: 700 }) + T(167, 57, 'WROOM-1', { size: 3.6, fill: '#555b63' });
  s += A.tact(0, 22, 'RST') + A.tact(0, 68, 'BOOT') + A.qfp(50, 34, 18, 18, 'CP2102');
  s += `<circle class="bled" cx="100" cy="44" r="3" fill="#7cf"/>` + A.silk(100, 52, 'RGB 48', { size: 2.6 }) + A.boardLed(100, 70, '#ff3b30', 'pwr', 'PWR');
  return s;
});

// Mega: one long digital header (D0..D53) on top, power and A0..A15 below.
const MEGA_TOP = ['SCL', 'SDA', 'AREF', 'GND', 'D13', 'D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0',
  'D14', 'D15', 'D16', 'D17', 'D18', 'D19', 'D20', 'D21', ...Array.from({ length: 32 }, (_, i) => 'D' + (22 + i))];
const MEGA_BOT = ['IOREF', 'RESET', '3V3', '5V', 'GND', 'GND', 'VIN', ...Array.from({ length: 16 }, (_, i) => 'A' + i)];
const MEGA_GPIO = l => { let m = /^D(\d+)$/.exec(l); if (m) return +m[1]; m = /^A(\d+)$/.exec(l); if (m) return 54 + +m[1]; if (l === 'SDA') return 20; if (l === 'SCL') return 21; };
defBoard({
  type: 'arduino_mega', name: 'Arduino Mega 2560', desc: 'ATmega2560: 54 digital pins (15 PWM), 16 analog inputs, 4 hardware serial ports. 5 V logic.',
  kicadLib: 'MCU_Module', kicadPart: 'Arduino_Mega2560', fp: 'Module:Arduino_Mega2560',
  top: MEGA_TOP, bottom: MEGA_BOT,
  xs: { top: MEGA_TOP.map((_, i) => i * 10 + (i >= 10 ? 10 : 0) + (i >= 18 ? 10 : 0) + (i >= 26 ? 10 : 0)), bottom: MEGA_BOT.map((_, i) => 30 + i * 10 + (i >= 7 ? 10 : 0) + (i >= 15 ? 10 : 0)) },
  gap: 190, gpioOf: MEGA_GPIO, box: [-70, -8, 690, 206],
  powerStamp: (P, S, x, g, ext) => powerUSB5(P, S, x, g, ext, { vin: 'VIN', v5: '5V', v33: '3V3' }),
  body: () => '',
  mcu: {
    family: 'avr', variant: 'mega', vcc: 5, adcBits: 10, pwmBits: 8, logicRail: '5V', rail3v3: '3V3', maxI: 0.04, fiveTolerant: true,
    i2c: { sda: 20, scl: 21 }, led: { gpio: 13, model: 'orange' }, inputOnly: [], adc: Array.from({ length: 16 }, (_, i) => 54 + i), dac: [],
    pwm: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 44, 45, 46],
    consts: Object.assign({ LED_BUILTIN: 13, SDA: 20, SCL: 21, MOSI: 51, MISO: 50, SCK: 52, SS: 53 }, Object.fromEntries(Array.from({ length: 16 }, (_, i) => ['A' + i, 54 + i])))
  }
});
boardArt('arduino_mega', () => {
  const outline = 'M-70 -8 H612 l8 8 V198 H-70 Z';
  let s = `<g filter="url(#esShadow)"><path d="${outline}" fill="#0f7a96"/></g><path d="${outline}" fill="url(#esV)" opacity=".6"/>`;
  s += A.hole(-55, 2) + A.hole(-55, 186) + A.hole(600, 22) + A.hole(600, 180);
  s += A.usbB(-82, 18, 36, 36) + `<g>${A.rect(-82, 136, 34, 36, '#191a1c', { rx: 2, shade: 'esH' })}<circle cx="-62" cy="154" r="7" fill="#050505"/></g>`;
  s += `<g transform="rotate(45 260 110)">${A.rect(232, 82, 56, 56, '#202226', { rx: 2, shade: 'esV' })}</g>` + T(260, 113, 'ATMEGA2560', { size: 5.4, fill: '#9ca1a8', weight: 600 });
  s += A.qfp(-28, 22, 18, 18, '16U2') + A.crystal(200, 150, 18, 7) + A.tact(-30, 80, 'RESET');
  s += A.boardLed(40, 24, '#ffb52e', 'bled', 'L') + A.boardLed(166, 70, '#45ff70', 'pwr', 'ON');
  s += T(420, 90, 'MEGA', { size: 26, fill: '#f2fbfd', weight: 800 }) + A.silk(420, 104, '2560 · ESPSIM', { size: 4 });
  s += A.silk(120, 12, 'PWM / COMMUNICATION', { size: 3 }) + A.silk(450, 12, 'DIGITAL', { size: 3 }) + A.silk(250, 182, 'ANALOG IN', { size: 3 });
  return s;
});

/* =====================================================================
 * Libraries
 * ===================================================================== */
LIB_EXT.push((api, M, sim, spec) => {
  /* ---- serial streams to a wired module (HC-05, GPS) or the BT phone ---- */
  // A stream object behaves like Serial. Bytes from the module are pulled
  // on demand from its def.uart.read(), and print() goes to def.uart.write().
  const stream = (findDev, fallback) => {
    const s = {
      dev: null, inbuf: '', baud: 0, timeout: 1000,
      pull() { if (this.dev) this.inbuf += this.dev.def.uart.read(this.dev); },
      out(str) { if (this.dev) this.dev.def.uart.write(this.dev, String(str)); else if (fallback) fallback(String(str)); },
      begin(baud, ...rest) { this.baud = baud; this.dev = findDev(...rest); if (this.dev) this.dev.def.uart.open(this.dev); return true; },
      end() {}, listen() { return true; }, isListening() { return true; },
      available() { this.pull(); return this.inbuf.length; },
      // like Serial.read() in ESPSIM, a character comes back as a 1-letter string
      read() { this.pull(); if (!this.inbuf.length) return -1; const c = this.inbuf[0]; this.inbuf = this.inbuf.slice(1); return c; },
      peek() { this.pull(); return this.inbuf.length ? this.inbuf[0] : -1; },
      readString() { this.pull(); const r = this.inbuf; this.inbuf = ''; return r; },
      readStringUntil(c) { this.pull(); const ch = typeof c === 'number' ? String.fromCharCode(c) : c; const i = this.inbuf.indexOf(ch); if (i < 0) { const r = this.inbuf; this.inbuf = ''; return r; } const r = this.inbuf.slice(0, i); this.inbuf = this.inbuf.slice(i + 1); return r; },
      parseInt() { this.pull(); const m = /-?\d+/.exec(this.inbuf); if (!m) { this.inbuf = ''; return 0; } this.inbuf = this.inbuf.slice(m.index + m[0].length); return +m[0]; },
      parseFloat() { this.pull(); const m = /-?\d+(\.\d+)?/.exec(this.inbuf); if (!m) { this.inbuf = ''; return 0; } this.inbuf = this.inbuf.slice(m.index + m[0].length); return +m[0]; },
      print(v, f) { this.out(fmtPrint(v, f)); return 1; },
      println(v, f) { this.out((v === undefined ? '' : fmtPrint(v, f)) + '\r\n'); return 1; },
      printf(fmt, ...a) { const r = __sprintf(fmt, ...a); this.out(r); return r.length; },
      write(v) { this.out(typeof v === 'number' ? String.fromCharCode(v) : String(v)); return 1; },
      setTimeout(t) { this.timeout = t; }, flush() {},
      hasClient() { return !!this.dev; }, connected() { return !!this.dev; },
      valueOf: () => 1
    };
    return s;
  };
  // module whose TX/TXD pin is on the board pin `rx`
  const uartOn = rx => {
    if (rx == null || rx < 0) return null;
    const net = M.B.gpioNet.get(M.gpio(rx)); if (net == null) return null;
    for (const name of ['TXD', 'TX']) { const r = sim.partsOnNet(net, name).find(x => x.P.def.uart); if (r) return r.P; }
    return null;
  };
  api.SoftwareSerial = class { constructor(rx, tx) { return Object.assign(stream(() => uartOn(rx)), { rxPin: rx, txPin: tx }); } };
  // Hardware ports: ESP32 Serial1/2 take (baud, config, rx, tx); Mega has fixed pins.
  const hwPins = spec.variant === 'mega' ? { 1: 19, 2: 17, 3: 15 } : spec.variant === 'leonardo' ? { 1: 0 } : spec.family === 'rp2040' ? { 1: 1, 2: 9 } : spec.family === 'esp8266' ? {} : { 1: 9, 2: 16 };
  const hw = (n, orig) => {
    const s = stream((cfg, rx) => uartOn(rx ?? hwPins[n]), orig ? str => orig.print(str) : null);
    // without a module the port keeps its old behaviour (text to the serial monitor)
    const avail = s.available.bind(s), read = s.read.bind(s);
    s.available = () => (s.dev ? avail() : orig ? orig.available() : 0);
    s.read = () => (s.dev ? read() : orig ? orig.read() : -1);
    return s;
  };
  api.HardwareSerial = class { constructor(n) { return hw(n, api.Serial); } };
  api.Serial1 = hw(1, api.Serial1); api.Serial2 = hw(2, api.Serial2); api.Serial3 = hw(3, null);
  api.SERIAL_8N1 = 0x800001c; api.SERIAL_8N2 = 0x800003c; api.SERIAL_7E1 = 0x8000016;

  /* ---- BluetoothSerial (ESP32) ---- */
  api.BluetoothSerial = class {
    constructor() {
      return Object.assign(stream(() => sim.parts.find(P => P.type === 'bt_phone') || null), {
        begin(name) { this.name = name; this.dev = sim.parts.find(P => P.type === 'bt_phone') || null; if (this.dev) this.dev.def.uart.open(this.dev); return true; },
        isReady: () => true, register_callback() {}
      });
    }
  };

  /* ---- TinyGPSPlus: NMEA parser ---- */
  api.TinyGPSPlus = class {
    constructor() {
      this.line = ''; this.chars = 0; this.passed = 0; this.failed = 0;
      const upd = () => ({ valid: false, updated: false, t: 0, isValid() { return this.valid; }, isUpdated() { const u = this.updated; this.updated = false; return u; }, age: () => 0 });
      this.location = Object.assign(upd(), { la: 0, lo: 0, lat() { this.updated = false; return this.la; }, lng() { this.updated = false; return this.lo; } });
      this.date = Object.assign(upd(), { d: 0, m: 0, y: 2000, day() { return this.d; }, month() { return this.m; }, year() { return this.y; }, value() { return this.d * 10000 + this.m * 100 + this.y % 100; } });
      this.time = Object.assign(upd(), { h: 0, mi: 0, s: 0, hour() { return this.h; }, minute() { return this.mi; }, second() { return this.s; }, centisecond: () => 0, value() { return this.h * 1e6 + this.mi * 1e4 + this.s * 100; } });
      this.speed = Object.assign(upd(), { kn: 0, knots() { return this.kn; }, kmph() { return this.kn * 1.852; }, mph() { return this.kn * 1.15078; }, mps() { return this.kn * 0.514444; } });
      this.course = Object.assign(upd(), { c: 0, deg() { return this.c; } });
      this.altitude = Object.assign(upd(), { a: 0, meters() { return this.a; }, feet() { return this.a * 3.28084; }, kilometers() { return this.a / 1000; } });
      this.satellites = Object.assign(upd(), { n: 0, value() { return this.n; } });
      this.hdop = Object.assign(upd(), { h: 0, value() { return Math.round(this.h * 100); }, hdop() { return this.h; } });
    }
    encode(c) {
      const ch = typeof c === 'number' ? String.fromCharCode(c) : String(c);
      this.chars++;
      if (ch === '$') { this.line = '$'; return false; }
      if (ch !== '\n') { this.line += ch; return false; }
      const ln = this.line.trim(); this.line = '';
      const m = /^\$([^*]+)\*([0-9A-F]{2})$/.exec(ln);
      if (!m || nmeaSum(m[1]) !== m[2]) { this.failed++; return false; }
      this.passed++;
      const f = m[1].split(','), now = sim.t;
      const coord = (v, h, lat) => { if (!v) return null; const d = Math.floor(parseFloat(v) / 100), mm = parseFloat(v) - d * 100; const r = d + mm / 60; return (h === 'S' || h === 'W') ? -r : r; };
      const setTime = v => { if (v && v.length >= 6) Object.assign(this.time, { h: +v.slice(0, 2), mi: +v.slice(2, 4), s: +v.slice(4, 6), valid: true, updated: true }); };
      if (/RMC$/.test(f[0])) {
        setTime(f[1]);
        if (f[2] === 'A') {
          Object.assign(this.location, { la: coord(f[3], f[4], true), lo: coord(f[5], f[6], false), valid: true, updated: true, t: now });
          Object.assign(this.speed, { kn: parseFloat(f[7]) || 0, valid: true, updated: true });
          Object.assign(this.course, { c: parseFloat(f[8]) || 0, valid: true, updated: true });
        } else this.location.valid = false;
        if (f[9]) Object.assign(this.date, { d: +f[9].slice(0, 2), m: +f[9].slice(2, 4), y: 2000 + +f[9].slice(4, 6), valid: true, updated: true });
      } else if (/GGA$/.test(f[0])) {
        setTime(f[1]);
        Object.assign(this.satellites, { n: +f[7] || 0, valid: true, updated: true });
        Object.assign(this.hdop, { h: parseFloat(f[8]) || 0, valid: true, updated: true });
        if (+f[6] > 0) {
          Object.assign(this.location, { la: coord(f[2], f[3], true), lo: coord(f[4], f[5], false), valid: true, updated: true, t: now });
          Object.assign(this.altitude, { a: parseFloat(f[9]) || 0, valid: true, updated: true });
        }
      }
      return true;
    }
    charsProcessed() { return this.chars; } passedChecksum() { return this.passed; } failedChecksum() { return this.failed; } sentencesWithFix() { return this.passed; }
    // Great-circle distance in metres (haversine) and initial course in degrees.
    static distanceBetween(la1, lo1, la2, lo2) {
      const r = Math.PI / 180, dLa = (la2 - la1) * r, dLo = (lo2 - lo1) * r;
      const a = Math.sin(dLa / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dLo / 2) ** 2;
      return 6372795 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }
    static courseTo(la1, lo1, la2, lo2) {
      const r = Math.PI / 180, dLo = (lo2 - lo1) * r;
      const y = Math.sin(dLo) * Math.cos(la2 * r), x = Math.cos(la1 * r) * Math.sin(la2 * r) - Math.sin(la1 * r) * Math.cos(la2 * r) * Math.cos(dLo);
      return (Math.atan2(y, x) / r + 360) % 360;
    }
    static cardinal(c) { return ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(c / 22.5) % 16]; }
  };

  /* ---- shared radio "air" ---- */
  const radios = sim.radios || (sim.radios = []);
  const deliver = (to, pkt, delay = 0.004) => { to.queue.push(Object.assign({ at: sim.t + delay }, pkt)); if (to.P) to.P.st.rxT = 0.08; };
  const copy = v => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);

  /* ---- LoRa (sandeepmistry/arduino-LoRa) ---- */
  const loraSS = spec.family === 'avr' ? 10 : spec.family === 'esp8266' ? 15 : 5;
  const lora = { kind: 'lora', M, P: null, freq: 0, sync: 0x12, queue: [], cur: null, tx: '', rssi: -60, onRx: null, ss: loraSS };
  radios.push(lora);
  api.LoRa = {
    setPins(ss, rst, dio0) { lora.ss = ss; },
    setSPI() {}, setSPIFrequency() {},
    begin(freq) {
      const P = partOnGpio(M, sim, lora.ss, 'lora_sx1278', 'NSS');
      if (!P || !powered(sim, P, '3V3', 'GND', 2.6)) return 0;
      lora.P = P; lora.freq = Math.round(freq); return 1;
    },
    end() { lora.P = null; },
    setSyncWord(w) { lora.sync = w & 255; }, setSpreadingFactor() {}, setSignalBandwidth() {}, setCodingRate4() {}, setTxPower() {}, enableCrc() {}, disableCrc() {}, setPreambleLength() {}, setGain() {},
    idle() {}, sleep() {}, receive() {}, onReceive(cb) { lora.onRx = cb; }, onTxDone() {},
    beginPacket() { lora.tx = ''; return 1; },
    print(v, f) { lora.tx += fmtPrint(v, f); return 1; }, println(v, f) { lora.tx += (v === undefined ? '' : fmtPrint(v, f)) + '\r\n'; return 1; },
    write(v, n) { lora.tx += typeof v === 'number' ? String.fromCharCode(v) : String(v).slice(0, n ?? undefined); return 1; },
    printf(fmt, ...a) { lora.tx += __sprintf(fmt, ...a); return 1; },
    endPacket() {
      if (!lora.P) return 0;
      lora.P.st.txT = 0.06;
      for (const r of radios) if (r !== lora && r.kind === 'lora' && r.P && r.freq === lora.freq && r.sync === lora.sync) deliver(r, { data: lora.tx, rssi: -40 - Math.round(Math.random() * 50) });
      return 1;
    },
    parsePacket() {
      const i = lora.queue.findIndex(q => q.at <= sim.t);
      if (i < 0) return 0;
      lora.cur = lora.queue.splice(i, 1)[0]; lora.cur.pos = 0;
      return lora.cur.data.length;
    },
    available() { return lora.cur ? lora.cur.data.length - lora.cur.pos : 0; },
    read() { if (!lora.cur || lora.cur.pos >= lora.cur.data.length) return -1; return lora.cur.data[lora.cur.pos++]; },
    peek() { return lora.cur && lora.cur.pos < lora.cur.data.length ? lora.cur.data[lora.cur.pos] : -1; },
    readString() { if (!lora.cur) return ''; const s = lora.cur.data.slice(lora.cur.pos); lora.cur.pos = lora.cur.data.length; return s; },
    readStringUntil(c) { const s = this.readString(); const i = s.indexOf(c); return i < 0 ? s : s.slice(0, i); },
    packetRssi() { return lora.cur ? lora.cur.rssi : -120; }, packetSnr() { return lora.cur ? 9.5 : 0; }, packetFrequencyError: () => 0, rssi: () => -110
  };
  // onReceive callbacks fire from the time step, like the DIO0 interrupt.
  const loraPoll = () => {
    if (lora.onRx && lora.queue.some(q => q.at <= sim.t)) { const n = api.LoRa.parsePacket(); if (n) M.runSync(lora.onRx, n); }
  };

  /* ---- RF24 (nRF24L01) ---- */
  api.RF24 = class {
    constructor(ce, csn) { this.r = { kind: 'nrf', M, P: null, queue: [], listening: false, write: null, read: [], ch: 76, csn }; radios.push(this.r); }
    begin() {
      const P = partOnGpio(M, sim, this.r.csn, 'nrf24l01', 'CSN');
      if (!P || !powered(sim, P, 'VCC', 'GND', 1.9)) return false;
      this.r.P = P; return true;
    }
    isChipConnected() { return !!this.r.P; }
    openWritingPipe(addr) { this.r.write = String(addr); }
    openReadingPipe(n, addr) { this.r.read[n] = String(addr); }
    startListening() { this.r.listening = true; } stopListening() { this.r.listening = false; }
    setPALevel() {} setDataRate() {} setChannel(c) { this.r.ch = c; } setRetries() {} setAutoAck() {} enableDynamicPayloads() {} setPayloadSize() {} printDetails() {} powerUp() {} powerDown() {} flush_rx() { this.r.queue = []; }
    write(data) {
      if (!this.r.P) return false;
      this.r.P.st.txT = 0.06;
      let got = false;
      for (const o of radios) if (o !== this.r && o.kind === 'nrf' && o.P && o.listening && o.ch === this.r.ch && o.read.includes(this.r.write)) { deliver(o, { data: copy(data) }, 0.001); got = true; }
      return got;
    }
    available() { return this.r.queue.some(q => q.at <= sim.t); }
    read(into) { const i = this.r.queue.findIndex(q => q.at <= sim.t); if (i < 0) return into; const d = this.r.queue.splice(i, 1)[0].data; if (into && typeof into === 'object' && d && typeof d === 'object' && !Array.isArray(into)) return Object.assign(into, d); return d; }
  };
  Object.assign(api, { RF24_PA_MIN: 0, RF24_PA_LOW: 1, RF24_PA_HIGH: 2, RF24_PA_MAX: 3, RF24_250KBPS: 2, RF24_1MBPS: 0, RF24_2MBPS: 1 });

  /* ---- ESP-NOW ---- */
  const mac = (() => { const h = [...String(M.B.id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7); return [0x24, 0x6f, 0x28, (h >> 16) & 255, (h >> 8) & 255, h & 255]; })();
  const macStr = a => a.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(':');
  const now = { kind: 'espnow', M, P: null, queue: [], on: false, recv: null, sent: null, mac };
  radios.push(now);
  if (spec.wifi) {
    const oldMac = api.WiFi.macAddress;
    api.WiFi.macAddress = a => (Array.isArray(a) ? (mac.forEach((b, i) => (a[i] = b)), a) : macStr(mac));
    void oldMac;
    api.esp_now_peer_info_t = class { constructor() { this.peer_addr = [0, 0, 0, 0, 0, 0]; this.channel = 0; this.encrypt = false; this.ifidx = 0; } };
    api.esp_now_recv_info_t = class { constructor() { this.src_addr = [0, 0, 0, 0, 0, 0]; } };
    Object.assign(api, {
      ESP_OK: 0, ESP_FAIL: -1, ESP_NOW_SEND_SUCCESS: 0, ESP_NOW_SEND_FAIL: 1, WIFI_IF_STA: 0, WIFI_IF_AP: 1, ESP_IF_WIFI_STA: 0,
      esp_now_init() { now.on = true; return 0; }, esp_now_deinit() { now.on = false; return 0; },
      esp_now_register_recv_cb(f) { now.recv = f; return 0; }, esp_now_register_send_cb(f) { now.sent = f; return 0; },
      esp_now_unregister_recv_cb() { now.recv = null; return 0; },
      esp_now_add_peer() { return 0; }, esp_now_del_peer() { return 0; }, esp_now_is_peer_exist: () => true,
      esp_now_recv_cb_t: f => f, esp_now_send_cb_t: f => f,
      esp_now_send(to, data, len) {
        if (!now.on) return -1;
        const all = !to || to.every(b => b === 0xff);
        let ok = false;
        for (const o of radios) if (o !== now && o.kind === 'espnow' && o.on && (all || to.every((b, i) => b === o.mac[i]))) {
          ok = true;
          const pkt = copy(data), from = mac.slice();
          o.M.timers.push({ at: sim.t + 0.002, fn: () => { if (o.recv) o.M.runSync(o.recv, Object.assign(from, { src_addr: from }), pkt, len); } });
        }
        if (now.sent) M.timers.push({ at: sim.t + 0.003, fn: () => M.runSync(now.sent, to, all || ok ? 0 : 1) });
        return 0;
      },
      esp_wifi_set_channel() { return 0; }, esp_wifi_get_mac(ifx, a) { mac.forEach((b, i) => (a[i] = b)); return 0; }
    });
  }

  /* ---- colour TFT libraries (Adafruit_GFX-style API on an RGB565 buffer) ---- */
  const tftPart = (types, cs) => {
    if (cs != null && cs >= 0) for (const t of types) { const P = partOnGpio(M, sim, cs, t, 'CS'); if (P) return P; }
    return sim.parts.find(P => types.includes(P.type) && powered(sim, P, 'VCC', 'GND', 2.6)) || null;
  };
  const Base = api.Adafruit_SSD1306;
  class Tft extends Base {
    constructor(types, cs) { super(); this.types = types; this.cs = cs; this.P = null; this.rot = 0; this.fg = 0xffff; this.bg = -1; this.datum = 0; }
    attach() {
      this.P = tftPart(this.types, this.cs);
      if (!this.P) return false;
      const { w, h } = this.P.def.tft;
      this.pw = w; this.ph = h; this.setRotation(this.rot);
      this.P.st.tft = this.P.st.tft || { buf: new Uint16Array(w * h), ver: 1 };
      this.buf16 = this.P.st.tft.buf;
      return true;
    }
    begin() { return this.attach(); } init() { return this.attach(); } initR() { return this.attach(); }
    setRotation(r) { this.rot = r & 3; if (this.pw) { this.w = this.rot & 1 ? this.ph : this.pw; this.h = this.rot & 1 ? this.pw : this.ph; } }
    width() { return this.w; } height() { return this.h; }
    drawPixel(x, y, c) {
      if (!this.buf16) return;
      x |= 0; y |= 0;
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
      let px = x, py = y;
      if (this.rot === 1) { px = this.pw - 1 - y; py = x; } else if (this.rot === 2) { px = this.pw - 1 - x; py = this.ph - 1 - y; } else if (this.rot === 3) { px = y; py = this.ph - 1 - x; }
      this.buf16[py * this.pw + px] = c & 0xffff;
      this.P.st.tft.ver++;
    }
    fillRect(x, y, w, h, c) { x |= 0; y |= 0; for (let j = Math.max(0, y); j < Math.min(this.h, y + h); j++) for (let i = Math.max(0, x); i < Math.min(this.w, x + w); i++) this.drawPixel(i, j, c); }
    fillScreen(c) { this.fillRect(0, 0, this.w, this.h, c); }
    clearDisplay() { this.fillScreen(0); } display() {}
    invertDisplay() {}
    color565(r, g, b) { return ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3); }
    setTextColor(fg, bg) { this.fg = fg; this.bg = bg == null ? -1 : bg; }
    write(ch) {
      const code = typeof ch === 'number' ? ch : String(ch).charCodeAt(0);
      if (code === 10) { this.cx = 0; this.cy += 8 * this.ts; return 1; }
      if (code === 13) return 1;
      if (this.wrap && this.cx + 6 * this.ts > this.w) { this.cx = 0; this.cy += 8 * this.ts; }
      this.drawChar(this.cx, this.cy, code, this.fg, this.bg, this.ts);
      this.cx += 6 * this.ts;
      return 1;
    }
    drawRGBBitmap(x, y, bmp, w, h) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.drawPixel(x + i, y + j, bmp[j * w + i]); }
    drawRoundRect(x, y, w, h, r, c) { this.drawRect(x, y, w, h, c); }
    fillRoundRect(x, y, w, h, r, c) {
      r = Math.min(r, w / 2, h / 2) | 0;
      this.fillRect(x + r, y, w - 2 * r, h, c);
      for (let j = 0; j < h; j++) for (const [sx, cx] of [[x, x + r], [x + w - r, x + w - r - 1]]) for (let i = 0; i < r; i++) {
        const px = sx + i, dy = j < r ? r - j - 0.5 : j >= h - r ? j - (h - r) + 0.5 : 0, dx = Math.abs(px + 0.5 - (cx + (sx === x ? 0 : 1)));
        if (dx * dx + dy * dy <= r * r) this.drawPixel(px, y + j, c);
      }
    }
    // TFT_eSPI extras: text datum, drawString with a font number
    setTextDatum(d) { this.datum = d; } setTextFont(f) { this.font = f; this.ts = { 1: 1, 2: 2, 4: 3, 6: 5, 7: 5, 8: 8 }[f] || 1; }
    setFreeFont() {} loadFont() {} unloadFont() {}
    textWidth(s, f) { const sz = f ? ({ 1: 1, 2: 2, 4: 3, 6: 5, 7: 5, 8: 8 }[f] || 1) : this.ts; return String(s).length * 6 * sz; }
    fontHeight(f) { const sz = f ? ({ 1: 1, 2: 2, 4: 3, 6: 5, 7: 5, 8: 8 }[f] || 1) : this.ts; return 8 * sz; }
    drawString(s, x, y, f) {
      const old = this.ts; if (f) this.setTextFont(f);
      s = fmtPrint(s); const w = s.length * 6 * this.ts, h = 8 * this.ts;
      const col = this.datum % 3, row = Math.floor(this.datum / 3);   // TL=0 TC=1 TR=2 ML=3 MC=4 MR=5 BL=6 BC=7 BR=8
      this.cx = x - (col === 1 ? w / 2 : col === 2 ? w : 0); this.cy = y - (row === 1 ? h / 2 : row === 2 ? h : 0);
      const wrap = this.wrap; this.wrap = false; this.print(s); this.wrap = wrap;
      if (f) this.ts = old;
      return w;
    }
    drawCentreString(s, x, y, f) { const d = this.datum; this.datum = 1; const r = this.drawString(s, x, y, f); this.datum = d; return r; }
    drawRightString(s, x, y, f) { const d = this.datum; this.datum = 2; const r = this.drawString(s, x, y, f); this.datum = d; return r; }
    drawNumber(n, x, y, f) { return this.drawString(String(Math.trunc(n)), x, y, f); }
    drawFloat(v, dp, x, y, f) { return this.drawString(Number(v).toFixed(dp), x, y, f); }
    drawCircleHelper() {} startWrite() {} endWrite() {} setSwapBytes() {}
  }
  api.Adafruit_ILI9341 = class extends Tft { constructor(cs = -1) { super(['tft_ili9341', 'tft_ili9341_touch'], cs); } };
  api.Adafruit_ST7789 = class extends Tft { constructor(cs = -1) { super(['tft_st7789'], cs); } };
  api.Adafruit_ST7735 = class extends Tft { constructor(cs = -1) { super(['tft_st7789'], cs); } };
  api.TFT_eSPI = class extends Tft { constructor() { super(['tft_ili9341', 'tft_ili9341_touch', 'tft_st7789'], -1); } };
  // 16-bit colour names used by the libraries
  const C = { BLACK: 0x0000, WHITE: 0xffff, RED: 0xf800, GREEN: 0x07e0, BLUE: 0x001f, CYAN: 0x07ff, MAGENTA: 0xf81f, YELLOW: 0xffe0, ORANGE: 0xfd20,
    NAVY: 0x000f, DARKGREEN: 0x03e0, DARKGREY: 0x7bef, LIGHTGREY: 0xc618, PURPLE: 0x780f, PINK: 0xfe19, MAROON: 0x7800, OLIVE: 0x7be0, GREENYELLOW: 0xafe5, DARKCYAN: 0x03ef, GOLD: 0xfea0, SILVER: 0xc618, SKYBLUE: 0x867d, VIOLET: 0x915c, BROWN: 0x9a60 };
  for (const [k, v] of Object.entries(C)) { api['ILI9341_' + k] = v; api['ST77XX_' + k] = v; api['TFT_' + k] = v; }
  Object.assign(api, { TL_DATUM: 0, TC_DATUM: 1, TR_DATUM: 2, ML_DATUM: 3, MC_DATUM: 4, MR_DATUM: 5, BL_DATUM: 6, BC_DATUM: 7, BR_DATUM: 8, CC_DATUM: 4, INITR_BLACKTAB: 0, INITR_144GREENTAB: 1 });

  /* ---- ESP8266 names for the same Wi-Fi classes ---- */
  if (spec.wifi) { api.ESP8266WebServer = api.WebServer; api.ESP8266WiFi = api.WiFi; }
  api.analogWriteRange = r => { M.pwmBits = Math.max(1, Math.round(Math.log2(r + 1))); };

  // per-step hook for radios with callbacks
  const prevAfter = M.afterStep.bind(M);
  M.afterStep = function () { prevAfter(); if (this.running) loraPoll(); };
});
