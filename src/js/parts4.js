/* =====================================================================
 * ESPSIM — parts batch 5: MQTT, Bluetooth Low Energy, e-paper
 * ---------------------------------------------------------------------
 *   mqtt_dash     MQTT dashboard app (a tablet). It subscribes to topics
 *                 on the simulator's own broker, shows incoming messages
 *                 and publishes from three buttons and a slider.
 *   ble_phone     phone running a BLE app. It connects to an advertising
 *                 ESP32, shows notifications and writes key presses.
 *   epaper_154    1.54" 200×200 e-paper module (black/white, or with red)
 *   epaper_213    2.13" 250×122 e-paper module
 *   epaper_290    2.9"  296×128 e-paper module
 *
 * Libraries (LIB_EXT):
 *   PubSubClient, WiFiClient / WiFiClientSecure (stubs for the MQTT client)
 *   ESP32 BLE: BLEDevice, BLEServer, BLEService, BLECharacteristic,
 *              BLEAdvertising, BLE2902, BLEDescriptor, BLEUUID
 *   GxEPD2_BW / GxEPD2_3C with the Adafruit GFX font names
 * MicroPython modules for the same hardware live in micropython-rt.js
 * (umqtt.simple, umqtt.robust, bluetooth, ble_advertising,
 * ble_simple_peripheral); they share the broker and BLE hub below.
 *
 * Nothing here touches the real network or the computer's Bluetooth.
 * The broker and the BLE "air" are objects inside one simulation.
 * ===================================================================== */

['PubSubClient', 'WiFiClientSecure', 'BLEServer', 'BLEService', 'BLECharacteristic', 'BLEAdvertising', 'BLE2902', 'BLEDescriptor', 'BLEUUID',
  'BLEServerCallbacks', 'BLECharacteristicCallbacks', 'BLEAdvertisementData', 'GxEPD2_BW', 'GxEPD2_3C'].forEach(c => CPP_CLASSES.add(c));

/* =====================================================================
 * The simulated MQTT broker (one per simulation)
 * ---------------------------------------------------------------------
 * A client is a plain record { id, M, subs: [filters], inbox: [], up,
 * will }. publish() copies a message into the inbox of every connected
 * client whose subscription matches, stamped 20 ms in the future so it
 * arrives like a message over a local network. Retained messages are
 * kept per topic and sent to new subscribers.
 * ===================================================================== */
function mqttBroker(sim) {
  if (sim.mqtt) return sim.mqtt;
  const b = sim.mqtt = { clients: [], retained: new Map(), count: 0 };
  // MQTT topic filter matching: "+" is one level, "#" is this level and
  // everything below it. Topics that start with "$" are hidden from
  // wildcards at the first level (as on real brokers).
  b.match = (filter, topic) => {
    const f = String(filter).split('/'), t = String(topic).split('/');
    if (t[0].startsWith('$') && (f[0] === '+' || f[0] === '#')) return false;
    for (let i = 0; i < f.length; i++) {
      if (f[i] === '#') return true;
      if (i >= t.length) return false;
      if (f[i] !== '+' && f[i] !== t[i]) return false;
    }
    return f.length === t.length;
  };
  b.publish = (topic, payload, retain) => {
    topic = String(topic); payload = String(payload);
    if (retain) { if (payload === '') b.retained.delete(topic); else b.retained.set(topic, payload); }
    b.count++;
    for (const c of b.clients) if (c.up && c.subs.some(f => b.match(f, topic))) c.inbox.push({ at: sim.t + 0.02, topic, payload, retain: false });
  };
  b.subscribe = (c, filter) => {
    filter = String(filter);
    if (!c.subs.includes(filter)) c.subs.push(filter);
    for (const [t, p] of b.retained) if (b.match(filter, t)) c.inbox.push({ at: sim.t + 0.02, topic: t, payload: p, retain: true });
  };
  b.unsubscribe = (c, filter) => { c.subs = c.subs.filter(f => f !== String(filter)); };
  // A second connection with the same client id takes over: the broker
  // drops the first one (MQTT 3.1.1, section 3.1.4).
  b.connect = c => {
    for (const o of b.clients) if (o !== c && o.up && o.id === c.id && c.id) b.drop(o, false);
    if (!b.clients.includes(c)) b.clients.push(c);
    c.up = true; c.inbox = []; c.subs = [];
  };
  // Ungraceful drops (reset, power off, lost Wi-Fi) publish the last will.
  b.drop = (c, graceful) => {
    if (!c.up) return;
    c.up = false;
    if (!graceful && c.will) b.publish(c.will.topic, c.will.msg, c.will.retain);
    b.clients = b.clients.filter(o => o !== c);
  };
  b.take = c => { const i = c.inbox.findIndex(m => m.at <= sim.t); return i < 0 ? null : c.inbox.splice(i, 1)[0]; };
  return b;
}

/* =====================================================================
 * The simulated BLE "air" (one per simulation)
 * ---------------------------------------------------------------------
 * Each board that starts BLE gets one server record:
 *   { M, name, on, adv, conns, chars: [...], events: {...}, phone }
 * A characteristic record is { uuid, props, value (string of bytes),
 * onWrite(value), srv }. props uses the ESP32 Arduino bit values:
 * READ 1, WRITE 2, NOTIFY 4, BROADCAST 8, INDICATE 16, WRITE_NR 32.
 * The phone part connects to the first server that advertises, reads,
 * writes and receives notifications through these records.
 * ===================================================================== */
const BLE_P = { READ: 1, WRITE: 2, NOTIFY: 4, BROADCAST: 8, INDICATE: 16, WRITE_NR: 32 };
function bleHub(sim) { return sim.ble || (sim.ble = { servers: [] }); }
function bleServer(M, sim) {
  const hub = bleHub(sim);
  let s = hub.servers.find(x => x.M === M);
  if (!s) {
    s = { M, name: 'ESP32', on: false, adv: false, conns: 0, chars: [], phone: null,
      // hooks set by the C++ or Python library
      events: { connect: null, disconnect: null } };
    hub.servers.push(s);
  }
  return s;
}
// Board reset / power off: the link drops and the record goes away.
function bleForget(M, sim) {
  const hub = bleHub(sim);
  for (const s of hub.servers.filter(x => x.M === M)) if (s.phone) { s.phone.link = null; phoneLog(s.phone, '\n(link lost)\n'); }
  hub.servers = hub.servers.filter(x => x.M !== M);
}
// Bytes are kept as a JS string with one character per byte.
const bleBytes = v => (v instanceof Uint8Array ? String.fromCharCode(...v) : Array.isArray(v) ? v.map(x => (typeof x === 'number' ? String.fromCharCode(x & 255) : String(x))).join('') : v == null ? '' : String(v));
// What the phone shows for a value: text if it is printable, else hex.
const bleShow = s => (/^[\x20-\x7e\r\n]*$/.test(s) ? s.replace(/[\r\n]+/g, ' ').trim() : [...s].map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join(' '));

/* =====================================================================
 * MQTT dashboard (a tablet app, no wires)
 * ===================================================================== */
const DASH_KEYS = ['ON', 'OFF', 'Send'];
defPart({
  type: 'mqtt_dash', name: 'MQTT dashboard (tablet)', cat: 'Communication', ref: 'X', interact: 'keys',
  desc: 'A tablet running an MQTT dashboard. It connects to ESPSIM\'s built-in broker, shows the messages on the topics it follows and publishes with its buttons and slider. Any broker address in the sketch reaches the same built-in broker; nothing goes to the internet.',
  props: {
    sub: { label: 'Topics it follows', type: 'text', def: '#' },
    topic: { label: 'Topic the buttons publish to', type: 'text', def: 'espsim/led' },
    msg: { label: 'Message the Send button publishes', type: 'text', def: 'hello' },
    slTopic: { label: 'Topic the slider publishes to', type: 'text', def: 'espsim/level' },
    retain: { label: 'Publish retained', type: 'select', def: 'no', options: ['no', 'yes'] }
  },
  controls: () => [{ key: 'level', label: 'Slider value', min: 0, max: 100, step: 1, def: 50 }],
  pins: () => [],
  box: () => [0, -86, 124, 86],
  svg: () => {
    let s = `<g filter="url(#esShadow)"><rect x="2" y="-84" width="120" height="82" rx="6" fill="#15171b"/></g>`;
    s += `<rect x="2" y="-84" width="120" height="82" rx="6" fill="url(#esV)" opacity=".45"/>`;
    s += `<rect x="7" y="-79" width="110" height="54" rx="2" fill="#0b1118"/>`;
    s += `<text x="10" y="-73" font-size="4" fill="#7fa2b8" font-family="ui-monospace,monospace" class="hd">MQTT</text>`;
    for (let i = 0; i < 6; i++) s += `<text class="ml${i}" x="10" y="${-66 + i * 7}" font-size="4" fill="#d6e6f0" font-family="ui-monospace,monospace"></text>`;
    DASH_KEYS.forEach((k, i) => {
      const x = 7 + i * 25;
      s += `<rect x="${x}" y="-21" width="22" height="13" rx="2.5" fill="${k === 'Send' ? '#2f6fe0' : k === 'ON' ? '#2a7a45' : '#3a3e46'}"/>` + T(x + 11, -12.5, k, { size: 4.4, fill: '#fff' });
    });
    // slider track; the knob follows the live control
    s += `<rect x="85" y="-16" width="30" height="3" rx="1.5" fill="#2a2e35"/><circle class="kn" cx="100" cy="-14.5" r="3.2" fill="#9fc3ff"/>`;
    return s + `<circle class="link" cx="62" cy="-81.5" r="1.2" fill="#45ff70" opacity=".2"/>`;
  },
  hitKey(lx, ly) {
    if (ly < -21 || ly > -8) return null;
    const i = Math.floor((lx - 7) / 25);
    return i >= 0 && i < 3 && lx - 7 - i * 25 <= 22 ? 'k' + i : null;
  },
  paint(p, g, vis) {
    const lines = (vis.log || '').split('\n').filter(Boolean).slice(-6);
    for (let i = 0; i < 6; i++) { const t = g.querySelector('.ml' + i); if (t) t.textContent = (lines[i] || '').slice(0, 26); }
    const hd = g.querySelector('.hd'); if (hd) hd.textContent = 'MQTT  ' + (vis.n ? vis.n + ' client' + (vis.n > 1 ? 's' : '') : 'no clients');
    const kn = g.querySelector('.kn'); if (kn) kn.setAttribute('cx', 85 + 30 * (vis.level ?? 50) / 100);
    const l = g.querySelector('.link'); if (l) l.setAttribute('opacity', vis.n ? 1 : 0.2);
  },
  stamp() {},
  input(P, k, v) {
    if (k === 'level') { P.st.level = +v; P.st.out = (P.st.out || []).concat([['sl', +v]]); return; }
    if (!v || !/^k\d$/.test(k)) return;
    const key = DASH_KEYS[+k.slice(1)];
    P.st.out = (P.st.out || []).concat([[key]]);
  },
  step(P, sim) {
    const b = mqttBroker(sim);
    // the dashboard is itself a client of the broker
    if (!P.mq || !b.clients.includes(P.mq)) {
      P.mq = { id: 'dashboard-' + P.id, M: null, subs: [], inbox: [], up: false, will: null };
      b.connect(P.mq);
      for (const f of String(prop(P, 'sub') || '#').split(',').map(x => x.trim()).filter(Boolean)) b.subscribe(P.mq, f);
    }
    const add = s => { P.st.log = ((P.st.log || '') + '\n' + s).slice(-600); };
    const retain = prop(P, 'retain') === 'yes';
    for (const [key, val] of P.st.out || []) {
      if (key === 'sl') { b.publish(prop(P, 'slTopic'), String(val), retain); add('> ' + prop(P, 'slTopic') + ' ' + val); continue; }
      const t = prop(P, 'topic'), m = key === 'Send' ? String(prop(P, 'msg')) : key;
      b.publish(t, m, retain); add('> ' + t + ' ' + m);
    }
    P.st.out = [];
    let m; while ((m = b.take(P.mq))) add(m.topic + ' ' + bleShow(m.payload));
    P.vis.log = P.st.log || ''; P.vis.level = P.st.level ?? 50;
    P.vis.n = b.clients.filter(c => c.up && c !== P.mq && c.M).length;
  }
});

/* =====================================================================
 * Phone with a BLE app (no wires)
 * ===================================================================== */
defPart({
  type: 'ble_phone', name: 'Phone (BLE app)', cat: 'Communication', ref: 'X', interact: 'keys',
  desc: 'A phone running a Bluetooth Low Energy app. It connects to the first ESP32 that advertises, shows notified values, re-reads readable values once a second, and writes each key press to the first writable characteristic. Use the Connected slider to drop and restore the link.',
  props: { msg: { label: 'Text the Send key writes', type: 'text', def: 'hello' } },
  controls: () => [{ key: 'conn', label: 'Connected (0 = off, 1 = on)', min: 0, max: 1, step: 1, def: 1 }],
  pins: () => [],
  box: () => [0, -100, 60, 100],
  svg: () => phoneArt(2, -98),
  hitKey: (lx, ly) => phoneHit(lx, ly, 2, -98),
  paint(p, g, vis) { phonePaint(g, vis); },
  stamp() {},
  input(P, k, v) {
    if (k === 'conn') { P.st.conn = +v; return; }
    if (!v || !/^p\d$/.test(k)) return;
    const key = PHONE_KEYS[+k.slice(1)][0];
    P.st.toBoard = (P.st.toBoard || []).concat([key === 'send' ? String(prop(P, 'msg')) : key]);
  },
  step(P, sim) {
    const hub = bleHub(sim), want = (P.st.conn ?? 1) >= 0.5;
    const log = s => { P.st.log = ((P.st.log || '') + '\n' + s).slice(-400); };
    let s = P.link;
    // link lost when the board resets, stops or switches BLE off
    if (s && (!hub.servers.includes(s) || !s.on || !s.M.running)) { P.link = s = null; log('(link lost)'); }
    if (s && (!want || s.kick)) {
      s.kick = false;
      P.link = null; s.conns = Math.max(0, s.conns - 1); s.phone = null; log('Disconnected');
      if (s.events.disconnect) s.events.disconnect();
      s = null;
    }
    if (!s && want) {
      const t = hub.servers.find(x => x.on && x.adv && x.M.running);
      if (t) {
        // A connection stops advertising, as on the ESP32: sketches that
        // want a second connection start advertising again on disconnect.
        P.link = s = t; t.adv = false; t.conns++; t.phone = P; P.st.reads = {};
        log('Connected ' + t.name);
        if (t.events.connect) t.events.connect();
      }
    }
    if (s) {
      for (const txt of P.st.toBoard || []) {
        const ch = s.chars.find(c => c.props & (BLE_P.WRITE | BLE_P.WRITE_NR));
        if (!ch) { log('(nothing writable)'); break; }
        ch.value = txt; log('> ' + txt);
        if (ch.onWrite) ch.onWrite(txt);
      }
      // poll readable values once a second, like tapping "read" in the app
      if (sim.t - (P.st.readT || 0) >= 1) {
        P.st.readT = sim.t;
        for (const ch of s.chars) if (ch.props & BLE_P.READ && !(ch.props & BLE_P.NOTIFY)) {
          if (ch.onRead) ch.onRead();
          if (P.st.reads[ch.uuid] !== ch.value) { P.st.reads[ch.uuid] = ch.value; if (ch.value !== '') log('R ' + bleShow(ch.value)); }
        }
      }
    }
    P.st.toBoard = [];
    const head = s ? '* ' + s.name : want ? 'Scanning...' : 'Not connected';
    P.vis.log = head + '\n' + (P.st.log || '').split('\n').filter(Boolean).slice(-3).join('\n');
    P.vis.link = !!s;
  }
});
// Called by the libraries when a characteristic notifies or indicates.
function bleNotify(ch) {
  const s = ch.srv, P = s && s.phone;
  if (!P || !s.conns) return false;
  P.st.log = ((P.st.log || '') + '\n< ' + bleShow(ch.value)).slice(-400);
  return true;
}

/* =====================================================================
 * E-paper modules
 * ---------------------------------------------------------------------
 * The panel keeps its picture with the power off. A full refresh flashes
 * black and white for a moment, the way the ink particles are shaken
 * before the new image settles; a partial refresh just changes.
 * The picture is held as RGB565 pixels in paper/ink colours and drawn
 * with the same image code as the colour TFTs. Landscape modules (2.13"
 * and 2.9") are stored in the panel's native portrait order and turned
 * when packed, so rotation 1 in the sketch reads the right way up.
 * ===================================================================== */
const EPD_INK = { 0: (29 << 11) | (58 << 5) | 28, 1: (4 << 11) | (8 << 5) | 4, 2: (22 << 11) | (8 << 5) | 4 };   // paper, black, red
const EPD_PINS = ['VCC', 'GND', 'DIN', 'CLK', 'CS', 'DC', 'RST', 'BUSY'];
function defEpd(type, name, w, h, look) {
  const land = h > w * 1.4;                       // tall native panel shown sideways
  const iw = land ? h : w, ih = land ? w : h;    // image size as shown
  const sw = look.sw, sh = sw * ih / iw;
  const W = Math.max(sw + 18, 80);
  defPart({
    type, name, cat: 'Outputs', ref: 'DS',
    desc: `${w}×${h} e-paper panel on SPI. It keeps its picture without power, and a full refresh takes about 2 s (black/white) with a flash; partial refreshes are quicker. Library: GxEPD2 (GxEPD2_BW, or GxEPD2_3C with the red ink option). Wire BUSY too.`,
    props: { ink: { label: 'Ink', type: 'select', def: 'black', options: ['black', 'black + red'] } },
    epd: { w, h, land },
    pins: () => modulePins(EPD_PINS),
    box: () => [-10, -(sh + 26), W + 2, sh + 26],
    svg: () => {
      let s = D2.pcb(-8, -(sh + 22), W, sh + 18, '#1b1c1f');
      const x0 = (W - 16 - sw) / 2;
      s += `<rect x="${x0 - 3}" y="${-(sh + 19)}" width="${sw + 6}" height="${sh + 6}" rx="1" fill="#2b2d31"/>`;
      s += `<rect x="${x0}" y="${-(sh + 16)}" width="${sw}" height="${sh}" fill="#e8e8e0"/>`;
      s += `<image class="scr" x="${x0}" y="${-(sh + 16)}" width="${sw}" height="${sh}" preserveAspectRatio="none" style="image-rendering:pixelated"/>`;
      s += `<rect class="fl" x="${x0}" y="${-(sh + 16)}" width="${sw}" height="${sh}" fill="#111" opacity="0"/>`;
      // the flex cable that bonds the glass to the board, folded over the top edge
      s += `<rect x="${x0 + sw / 2 - 10}" y="${-(sh + 22)}" width="20" height="3" fill="#c9852b" opacity=".85"/>`;
      return s + D2.pins(EPD_PINS);
    },
    paint(p, g, vis) {
      const img = g.querySelector('.scr'), fl = g.querySelector('.fl');
      if (vis.px && img.dataset.v !== String(vis.ver)) { img.dataset.v = String(vis.ver); img.setAttribute('href', tftToDataURL(vis.px, iw, ih)); }
      if (!vis.px && img.dataset.v) { img.removeAttribute('href'); img.dataset.v = ''; }
      fl.setAttribute('opacity', vis.flash ? 0.92 : 0);
      fl.setAttribute('fill', vis.flash === 2 ? '#f4f4ee' : '#111');
    },
    stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 2000); },
    step(P, sim) {
      const e = P.st.epd;
      P.vis.flash = 0;
      if (!e) return;
      if (e.pending) {
        const k = (sim.t - e.t0) / e.dur;
        // full refresh: four flashes in the first 60 %, then the new image
        if (e.full && k < 0.6) P.vis.flash = (Math.floor(k * 8) % 2) + 1;
        if (k >= (e.full ? 0.6 : 0.5)) { e.buf = e.pending; e.pending = null; e.ver++; }
      }
      if (e.ver !== e.packed) {
        e.packed = e.ver;
        // pack one RGB565 value per character, turning landscape panels
        let s = '';
        if (!land) for (let i = 0; i < e.buf.length; i += 4096) s += String.fromCharCode.apply(null, e.buf.subarray(i, i + 4096));
        else {
          const row = new Uint16Array(iw);
          for (let y = 0; y < ih; y++) {
            // shown (x, y) = native (u = w-1-y, v = x): a quarter turn anticlockwise
            for (let x = 0; x < iw; x++) row[x] = e.buf[x * w + (w - 1 - y)];
            s += String.fromCharCode.apply(null, row);
          }
        }
        P.vis.px = s; P.vis.ver = e.ver;
      }
    }
  });
}
// Drawn close to the real active area (1.54" is about 28 mm across = 110 units).
defEpd('epaper_154', '1.54" e-paper (200×200)', 200, 200, { sw: 100 });
defEpd('epaper_213', '2.13" e-paper (250×122)', 122, 250, { sw: 130 });
defEpd('epaper_290', '2.9" e-paper (296×128)', 128, 296, { sw: 160 });
const EPD_TYPES = ['epaper_154', 'epaper_213', 'epaper_290'];

/* =====================================================================
 * Libraries
 * ===================================================================== */
LIB_EXT.push((api, M, sim, spec) => {
  // Reset and power-off drop this board's MQTT sessions and BLE link.
  if (!M.__p4) {
    M.__p4 = true;
    const forget = () => {
      const b = sim.mqtt; if (b) for (const c of b.clients.filter(x => x.M === M)) b.drop(c, false);
      if (sim.ble) bleForget(M, sim);
    };
    const r = M.reset.bind(M), p = M.setPower.bind(M);
    M.reset = function () { forget(); r(); };
    M.setPower = function (on) { if (!on) forget(); p(on); };
  }

  /* ---- C string helpers some MQTT sketches use ---- */
  if (!api.strcmp) api.strcmp = (a, b) => { a = String(a); b = String(b); return a < b ? -1 : a > b ? 1 : 0; };
  if (!api.strncmp) api.strncmp = (a, b, n) => api.strcmp(String(a).slice(0, n), String(b).slice(0, n));
  if (!api.strlen) api.strlen = a => String(a).length;

  /* ---- deep sleep (ESP32 esp_sleep API, ESP8266 ESP.deepSleep) ----
   * Sleep switches every pin off, waits for the wake-up source, then
   * restarts the sketch from setup(), as the chip does. A timer wake-up
   * waits its time; ext0 waits for the pin level; with no source it
   * sleeps until you press reset. RTC_DATA_ATTR is accepted, but those
   * variables start again from their initial value here. */
  if (spec.wifi) {
    const sl = { us: 0, ext0: null };
    const sleep = function* (us) {
      M.pins = {}; sim.dirty = true;
      M.out('serial', `\r\n[ESPSIM] deep sleep${us ? ' for ' + Math.round(us / 1000) + ' ms' : sl.ext0 ? ' until GPIO ' + sl.ext0.pin + ' is ' + sl.ext0.level : ' (no wake-up source: press reset)'}\r\n`);
      if (us) { yield ['d', us / 1e6]; M.wakeCause = 4; }
      else if (sl.ext0) { while (M.readDigital(M.gpio(sl.ext0.pin), true) !== (sl.ext0.level ? 1 : 0)) yield ['d', 0.01]; M.wakeCause = 2; }
      else for (;;) yield ['d', 3600];
      M.reset(); yield ['d', 0];
    };
    Object.assign(api, {
      ESP_SLEEP_WAKEUP_UNDEFINED: 0, ESP_SLEEP_WAKEUP_EXT0: 2, ESP_SLEEP_WAKEUP_EXT1: 3, ESP_SLEEP_WAKEUP_TIMER: 4, ESP_SLEEP_WAKEUP_TOUCHPAD: 5,
      esp_sleep_enable_timer_wakeup(us) { sl.us = Number(us); return 0; },
      esp_sleep_enable_ext0_wakeup(pin, level) { sl.ext0 = { pin, level }; return 0; },
      esp_sleep_disable_wakeup_source() { sl.us = 0; sl.ext0 = null; return 0; },
      esp_sleep_get_wakeup_cause: () => M.wakeCause || 0,
      *esp_deep_sleep_start() { yield* sleep(sl.us); },
      *esp_light_sleep_start() { yield ['d', sl.us / 1e6]; },
      esp_deep_sleep: function* (us) { yield* sleep(us); }
    });
    if (api.ESP) api.ESP.deepSleep = function* (us) { yield* sleep(us); };
  }

  /* ---- MQTT: PubSubClient (knolleary) ---- */
  if (spec.wifi) {
    // A TCP client the MQTT library sits on. ESPSIM has no general TCP,
    // so on its own it never connects.
    const Tcp = class {
      connect() { return 0; } connected() { return 0; } stop() {} available() { return 0; } read() { return -1; }
      print() { return 0; } println() { return 0; } write() { return 0; } flush() {}
      setInsecure() {} setCACert() {} setCertificate() {} setPrivateKey() {} setTimeout() {}
    };
    if (!api.WiFiClient) api.WiFiClient = Tcp;
    api.WiFiClientSecure = Tcp;
    // payload as byte* : an array of byte values. String((char*)payload)
    // reads it as text, stopping at a 0 written after the last byte.
    const payloadArr = s => {
      const a = Array.from(s, ch => ch.charCodeAt(0) & 255);
      Object.defineProperty(a, 'toString', { value() { let r = ''; for (const v of this) { if (v === 0 || v === '\0') break; r += typeof v === 'number' ? String.fromCharCode(v) : v; } return r; } });
      return a;
    };
    const text = (v, n) => {
      let s = Array.isArray(v) || v instanceof Uint8Array ? bleBytes(Array.from(v)) : typeof v === 'number' ? String(v) : String(v ?? '');
      return n != null && typeof n === 'number' ? s.slice(0, n) : s;
    };
    Object.assign(api, { MQTT_CONNECTION_TIMEOUT: -4, MQTT_CONNECTION_LOST: -3, MQTT_CONNECT_FAILED: -2, MQTT_DISCONNECTED: -1, MQTT_CONNECTED: 0,
      MQTT_CONNECT_BAD_PROTOCOL: 1, MQTT_CONNECT_BAD_CLIENT_ID: 2, MQTT_CONNECT_UNAVAILABLE: 3, MQTT_CONNECT_BAD_CREDENTIALS: 4, MQTT_CONNECT_UNAUTHORIZED: 5, MQTT_MAX_PACKET_SIZE: 256 });
    api.PubSubClient = class {
      // PubSubClient(client) or PubSubClient(server, port, callback, client)
      constructor(a, b, c) {
        this.host = ''; this.port = 1883; this.cb = null; this.buf = 256; this.st = -1;
        this.c = { id: '', M, subs: [], inbox: [], up: false, will: null };
        if (typeof a === 'string') { this.host = a; this.port = b || 1883; if (typeof c === 'function') this.cb = c; }
      }
      setServer(h, p = 1883) { this.host = String(h); this.port = p; return this; }
      setCallback(f) { this.cb = f; return this; }
      setClient() { return this; } setStream() { return this; }
      setKeepAlive() { return this; } setSocketTimeout() { return this; }
      setBufferSize(n) { this.buf = n; return true; } getBufferSize() { return this.buf; }
      // connect(id) / (id, user, pass) / (id, willTopic, willQos, willRetain, willMsg)
      // / (id, user, pass, willTopic, willQos, willRetain, willMsg[, clean])
      connect(id, ...r) {
        let will = null;
        if (r.length === 4 && typeof r[1] === 'number') will = { topic: r[0], retain: !!r[2], msg: text(r[3]) };
        else if (r.length >= 6) will = { topic: r[2], retain: !!r[4], msg: text(r[5]) };
        if (M.wifi.status !== 3 || !this.host) { this.st = -2; return false; }
        const b = mqttBroker(sim);
        this.c.id = String(id); this.c.will = will && will.topic ? { topic: String(will.topic), msg: will.msg, retain: will.retain } : null;
        b.connect(this.c); this.st = 0;
        return true;
      }
      // Lost Wi-Fi also loses the broker (and sends the last will).
      connected() {
        if (this.c.up && M.wifi.status !== 3) { mqttBroker(sim).drop(this.c, false); this.st = -3; }
        if (this.c.up && !mqttBroker(sim).clients.includes(this.c)) { this.c.up = false; this.st = -3; }
        return this.c.up;
      }
      state() { this.connected(); return this.st; }
      disconnect() { mqttBroker(sim).drop(this.c, true); this.st = -1; }
      // publish(topic, payload[, retained]) / (topic, bytes, length[, retained])
      publish(topic, payload, a, b) {
        if (!this.connected()) return false;
        const len = typeof a === 'number' && typeof a !== 'boolean' && (Array.isArray(payload) || payload instanceof Uint8Array) ? a : null;
        const retain = typeof a === 'boolean' ? a : typeof b === 'boolean' ? b : false;
        const msg = text(payload, len);
        // the real library refuses packets bigger than its buffer
        if (msg.length + String(topic).length + 7 > this.buf) { M.out('warn', `MQTT publish to "${topic}" is larger than the ${this.buf}-byte buffer, so PubSubClient drops it. Call client.setBufferSize(…) to raise it.`); return false; }
        mqttBroker(sim).publish(topic, msg, retain);
        return true;
      }
      publish_P(t, p, a, b) { return this.publish(t, p, a, b); }
      beginPublish() { this._bp = ''; return true; } endPublish() { return this.publish(this._bpt || '', this._bp || '') ? 1 : 0; }
      subscribe(t) { if (!this.connected()) return false; mqttBroker(sim).subscribe(this.c, t); return true; }
      unsubscribe(t) { if (!this.connected()) return false; mqttBroker(sim).unsubscribe(this.c, t); return true; }
      // One incoming message per call, like the library reading one packet.
      loop() {
        if (!this.connected()) return false;
        const m = mqttBroker(sim).take(this.c);
        if (m && this.cb) M.runSync(this.cb, m.topic, payloadArr(m.payload), m.payload.length);
        return true;
      }
    };
  }

  /* ---- ESP32 BLE (the Arduino-ESP32 "BLE" library) ---- */
  if ((spec.family === 'esp32' && spec.ble !== false) || spec.ble === true) {   // the ESP32-S2 has no Bluetooth
    const srv = () => bleServer(M, sim);
    const uuidStr = u => String(u && u.uuid != null ? u.uuid : u).toLowerCase();
    api.BLEUUID = class { constructor(u) { this.uuid = typeof u === 'number' ? u.toString(16).padStart(4, '0') : String(u); } toString() { return this.uuid; } equals(o) { return uuidStr(o) === this.uuid.toLowerCase(); } };
    api.BLEDescriptor = class { constructor(u) { this.uuid = uuidStr(u); this.v = ''; } setValue(v) { this.v = bleBytes(v); } getValue() { return this.v; } };
    api.BLE2902 = class extends api.BLEDescriptor { constructor() { super('2902'); this.n = false; } setNotifications(b) { this.n = !!b; } getNotifications() { return this.n; } setIndications() {} };
    api.BLECharacteristic = class {
      constructor(uuid, props = BLE_P.READ) {
        this.r = { uuid: uuidStr(uuid), props, value: '', srv: null, onWrite: null, onRead: null };
        this.cbs = null; this.desc = [];
      }
      getUUID() { return new api.BLEUUID(this.r.uuid); }
      // setValue(String) / (number) / (bytes, length)
      setValue(v, len) { this.r.value = typeof v === 'number' && len == null ? String(v) : bleBytes(len != null && typeof v !== 'number' ? Array.from(v).slice(0, len) : v); }
      getValue() { return this.r.value; }
      getData() { return Array.from(this.r.value, c => c.charCodeAt(0)); }
      getLength() { return this.r.value.length; }
      notify() { bleNotify(this.r); } indicate() { bleNotify(this.r); }
      addDescriptor(d) { this.desc.push(d); }
      getDescriptorByUUID(u) { return this.desc.find(d => d.uuid === uuidStr(u)) || null; }
      // onWrite(characteristic) / onRead(characteristic) from a callbacks object
      setCallbacks(cbs) {
        this.cbs = cbs;
        this.r.onWrite = cbs && cbs.onWrite ? () => M.runSync(cbs.onWrite.bind(cbs), this) : null;
        this.r.onRead = cbs && cbs.onRead ? () => M.runSync(cbs.onRead.bind(cbs), this) : null;
      }
      setReadProperty(b) { this.r.props = b ? this.r.props | 1 : this.r.props & ~1; }
      setWriteProperty(b) { this.r.props = b ? this.r.props | 2 : this.r.props & ~2; }
      setNotifyProperty(b) { this.r.props = b ? this.r.props | 4 : this.r.props & ~4; }
    };
    Object.assign(api.BLECharacteristic, { PROPERTY_READ: 1, PROPERTY_WRITE: 2, PROPERTY_NOTIFY: 4, PROPERTY_BROADCAST: 8, PROPERTY_INDICATE: 16, PROPERTY_WRITE_NR: 32 });
    api.BLEService = class {
      constructor(uuid) { this.uuid = uuidStr(uuid); this.chars = []; this.started = false; }
      createCharacteristic(uuid, props) {
        const c = new api.BLECharacteristic(uuid, props);
        c.r.srv = srv(); this.chars.push(c);
        return c;
      }
      addCharacteristic(c) { c.r.srv = srv(); this.chars.push(c); }
      // start() makes the characteristics visible to a phone
      start() { this.started = true; const s = srv(); for (const c of this.chars) if (!s.chars.includes(c.r)) s.chars.push(c.r); }
      stop() { this.started = false; const s = srv(); s.chars = s.chars.filter(r => !this.chars.some(c => c.r === r)); }
      getUUID() { return new api.BLEUUID(this.uuid); }
      getCharacteristic(u) { return this.chars.find(c => c.r.uuid === uuidStr(u)) || null; }
    };
    api.BLEAdvertising = class {
      constructor() { this.uuids = []; }
      addServiceUUID(u) { this.uuids.push(uuidStr(u)); }
      setScanResponse() {} setMinPreferred() {} setMaxPreferred() {} setAppearance() {} setMinInterval() {} setMaxInterval() {}
      setAdvertisementData() {} setScanResponseData() {}
      start() { const s = srv(); if (s.on) s.adv = true; return true; }
      stop() { srv().adv = false; return true; }
    };
    api.BLEAdvertisementData = class { setName() {} setFlags() {} setCompleteServices() {} setManufacturerData() {} };
    const adv = new api.BLEAdvertising();
    api.BLEServer = class {
      constructor() { this.cbs = null; this.services = []; }
      createService(uuid) { const s = new api.BLEService(uuid); this.services.push(s); return s; }
      getServiceByUUID(u) { return this.services.find(s => s.uuid === uuidStr(u)) || null; }
      setCallbacks(cbs) {
        this.cbs = cbs; const s = srv();
        s.events.connect = cbs && cbs.onConnect ? () => M.runSync(cbs.onConnect.bind(cbs), this) : null;
        s.events.disconnect = cbs && cbs.onDisconnect ? () => M.runSync(cbs.onDisconnect.bind(cbs), this) : null;
      }
      getConnectedCount() { return srv().conns; }
      getAdvertising() { return adv; }
      startAdvertising() { adv.start(); }
      // the phone notices on its next step and then reconnects if advertising restarts
      disconnect() { srv().kick = true; }
      getConnId() { return 0; }
    };
    let server = null;
    api.BLEDevice = {
      init(name) { const s = srv(); s.name = String(name || 'ESP32'); s.on = true; },
      deinit() { const s = srv(); s.on = false; s.adv = false; },
      createServer() { return server || (server = new api.BLEServer()); },
      getAdvertising() { return adv; },
      startAdvertising() { adv.start(); },
      stopAdvertising() { adv.stop(); },
      setPower() {}, setMTU() { return 0; }, getMTU: () => 23,
      getAddress: () => ({ toString: () => '24:a1:60:0a:1b:2e' }),
      getInitialized: () => srv().on
    };
    Object.assign(api, { ESP_PWR_LVL_P9: 7, ESP_PWR_LVL_N12: 0, ESP_BLE_PWR_TYPE_DEFAULT: 0 });
  }

  /* ---- GxEPD2 (ZinggJM) for the e-paper modules ---- */
  const Base = api.Adafruit_SSD1306;
  class Epd extends Base {
    constructor(cs, dc, rst, busy, panel, three) {
      super(); this.csPin = cs; this.busyPin = busy; this.panel = String(panel || ''); this.three = !!three;
      this.P = null; this.rot = 0; this.fg = 0; this.gfx = 0; this.win = null; this.first = true;
      this.epd2 = { WIDTH: 200, HEIGHT: 200, panel: this.panel };
    }
    attach() {
      let P = null;
      if (this.csPin != null && this.csPin >= 0) for (const t of EPD_TYPES) { P = partOnGpio(M, sim, this.csPin, t, 'CS'); if (P) break; }
      if (!P) P = sim.parts.find(Q => EPD_TYPES.includes(Q.type)) || null;
      this.P = P;
      if (!P) { M.out('warn', 'GxEPD2: no e-paper module found. Wire its CS pin to the pin given in the display declaration.'); return; }
      if (!powered(sim, P, 'VCC', 'GND', 2.3)) M.out('warn', 'GxEPD2: the e-paper module has no power (VCC to 3.3 V, GND to GND).');
      if (this.busyPin != null && this.busyPin >= 0 && partOnGpio(M, sim, this.busyPin, P.type, 'BUSY') !== P) M.out('warn', `GxEPD2: BUSY isn't wired to GPIO ${this.busyPin}. On hardware the library then waits for its timeout ("Busy Timeout!") on every refresh.`);
      const { w, h } = P.def.epd;
      this.pw = w; this.ph = h; this.epd2.WIDTH = w; this.epd2.HEIGHT = h;
      this.three = this.three || prop(P, 'ink') === 'black + red';
      this.buf = new Uint8Array(w * h);        // 0 white, 1 black, 2 red (the library's buffer starts white)
      P.st.epd = P.st.epd || { buf: new Uint16Array(w * h).fill(EPD_INK[0]), ver: 1, pending: null };
      this.setRotation(this.rot);
    }
    init() { this.attach(); this.first = true; }
    setRotation(r) { this.rot = r & 3; const w = this.pw || 200, h = this.ph || 200; this.w = this.rot & 1 ? h : w; this.h = this.rot & 1 ? w : h; }
    getRotation() { return this.rot; }
    width() { return this.w; } height() { return this.h; }
    ink(c) {
      if (c === 0xffff || c === 0xc618) return 0;               // white, light grey
      if (this.three && (c === 0xf800 || c === 0xffe0 || c === 0xfd20)) return 2;   // red / yellow / orange ink
      return 1;
    }
    drawPixel(x, y, c) {
      if (!this.buf) return;
      x = Math.floor(x); y = Math.floor(y);
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
      let px = x, py = y;
      if (this.rot === 1) { px = this.pw - 1 - y; py = x; } else if (this.rot === 2) { px = this.pw - 1 - x; py = this.ph - 1 - y; } else if (this.rot === 3) { px = y; py = this.ph - 1 - x; }
      this.buf[py * this.pw + px] = this.ink(c);
    }
    fillRect(x, y, w, h, c) { for (let j = Math.max(0, Math.floor(y)); j < Math.min(this.h, y + h); j++) for (let i = Math.max(0, Math.floor(x)); i < Math.min(this.w, x + w); i++) this.drawPixel(i, j, c); }
    fillScreen(c) { this.fillRect(0, 0, this.w, this.h, c); }
    *clearScreen() { this.fillScreen(0xffff); yield* this.push(true); }
    // GFX fonts: the cursor is on the text baseline, not the top-left.
    setFont(f) { this.gfx = f && f.gfx ? f.gfx : 0; }
    setTextColor(fg, bg) { this.fg = fg; this.bg = bg == null ? -1 : bg; }
    write(ch) {
      const code = typeof ch === 'number' ? ch : String(ch).charCodeAt(0);
      const s = this.gfx || this.ts, lineH = this.gfx ? 10 * s : 8 * s;
      if (code === 10) { this.cx = 0; this.cy += lineH; return 1; }
      if (code === 13) return 1;
      if (this.wrap && this.cx + 6 * s > this.w) { this.cx = 0; this.cy += lineH; }
      this.drawChar(this.cx, this.gfx ? this.cy - 7 * s : this.cy, code, this.fg, this.gfx ? -1 : this.bg, s);
      this.cx += 6 * s;
      return 1;
    }
    getTextBounds(str, x, y) {
      const n = String(str).length;
      return this.gfx ? [x, y - 7 * this.gfx, Math.max(0, n * 6 * this.gfx - this.gfx), 7 * this.gfx] : [x, y, n * 6 * this.ts, 8 * this.ts];
    }
    setFullWindow() { this.win = null; }
    setPartialWindow(x, y, w, h) { this.win = { x, y, w, h }; }
    firstPage() { this.fillScreen(0xffff); }
    // Sends the buffer to the panel and waits for the refresh, like the
    // library does by watching BUSY.
    *nextPage() { yield* this.push(!this.win); return false; }
    *display(partial) { yield* this.push(!partial); }
    *refresh(a) { yield* this.push(a === false || a === undefined ? true : typeof a === 'boolean' ? !a : false); }
    *push(full) {
      if (!this.P || !this.buf) return;
      const e = this.P.st.epd;
      if (this.first) full = true;     // the first update after init is always a full refresh
      this.first = false;
      // Partial windows only replace their rectangle (in rotated coordinates).
      const next = e.pending ? e.pending.slice() : e.buf.slice();
      for (let py = 0; py < this.ph; py++) for (let px = 0; px < this.pw; px++) {
        if (this.win && !full) {
          // map native back to rotated coordinates to test the window
          let x = px, y = py;
          if (this.rot === 1) { x = py; y = this.pw - 1 - px; } else if (this.rot === 2) { x = this.pw - 1 - px; y = this.ph - 1 - py; } else if (this.rot === 3) { x = this.ph - 1 - py; y = px; }
          const w = this.win; if (x < w.x || y < w.y || x >= w.x + w.w || y >= w.y + w.h) continue;
        }
        next[py * this.pw + px] = EPD_INK[this.buf[py * this.pw + px]];
      }
      const dur = full ? (this.three ? 12 : 2) : 0.4;
      Object.assign(e, { pending: next, t0: sim.t, dur, full });
      yield ['d', dur];
    }
    hibernate() {} powerOff() {} epd2_init() {}
    drawImage() {} writeImage() {}
  }
  api.GxEPD2_BW = class extends Epd { constructor(cs, dc, rst, busy, panel) { super(cs, dc, rst, busy, panel, false); } };
  api.GxEPD2_3C = class extends Epd { constructor(cs, dc, rst, busy, panel) { super(cs, dc, rst, busy, panel, true); } };
  Object.assign(api, { GxEPD_BLACK: 0x0000, GxEPD_WHITE: 0xffff, GxEPD_RED: 0xf800, GxEPD_YELLOW: 0xffe0, GxEPD_COLORED: 0xf800, GxEPD_DARKGREY: 0x7bef, GxEPD_LIGHTGREY: 0xc618, GxEPD_ORANGE: 0xfd20, GxEPD_GREEN: 0x07e0, GxEPD_BLUE: 0x001f });
  // Adafruit GFX font names. They are drawn with ESPSIM's 5×7 font,
  // scaled to roughly the same height; the cursor sits on the baseline.
  for (const fam of ['FreeMono', 'FreeMonoBold', 'FreeMonoOblique', 'FreeMonoBoldOblique', 'FreeSans', 'FreeSansBold', 'FreeSansOblique', 'FreeSansBoldOblique', 'FreeSerif', 'FreeSerifBold', 'FreeSerifItalic', 'FreeSerifBoldItalic'])
    for (const [pt, s] of [[9, 2], [12, 2], [18, 3], [24, 4]]) api[`${fam}${pt}pt7b`] = { gfx: s, name: `${fam}${pt}pt7b` };
});
