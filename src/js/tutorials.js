/* =====================================================================
 * ESPSIM — step-by-step build guides
 * ---------------------------------------------------------------------
 * Every built-in project gets a guided build, generated from the project
 * itself so the guide can never disagree with the circuit:
 *
 *   1. What you'll build, and the parts list
 *   2. One step per part: what it is, where it goes (named breadboard holes)
 *   3. One step per wire: from which pin/hole to which
 *   4. The sketch, with a plain-English note on each Arduino call it uses
 *   5. Run it, and what you should see
 *
 * While a guide is open, the next part or wire is drawn as a dashed
 * "ghost" on the bench, and each step is checked against what you have
 * actually built (part in place, or the two points electrically connected),
 * then the guide moves on by itself. "Do this step for me" is always there
 * for when you just want to see it done.
 *
 * Nothing here changes the simulator: a guide only reads the template and
 * the bench, and edits the bench through the same functions as the mouse.
 * ===================================================================== */

/* ---------- describing things in words ---------- */

// Breadboard hole names → words: "a12" → "hole a12", "TP5" → "the top + rail".
function holeWords(n) {
  const m = /^(TP|TN|BP|BN)(\d+)$/.exec(n);
  if (m) return { TP: 'the top + rail (red line)', TN: 'the top − rail (blue line)', BP: 'the bottom + rail (red line)', BN: 'the bottom − rail (blue line)' }[m[1]] + `, column ${m[2]}`;
  return `hole <code>${esc(n)}</code>`;
}

// One pin of a placed part, in words a beginner can find on the bench.
function pinWords(proj, ref) {
  const part = proj.parts.find(p => p.id === ref.p);
  if (!part) return esc(ref.n);
  const def = PARTS[part.type];
  if (def.breadboard) return holeWords(ref.n);
  const pin = def.pins(part).find(q => q.n === ref.n) || { n: ref.n };
  const label = pin.label && pin.label !== pin.n ? `${pin.n} (${pin.label})` : pin.n;
  return `the ${esc(def.name)}'s <code>${esc(label)}</code> pin`;
}

// A part's settings as a short phrase: "220 Ω", "red", "5 V".
function propWords(part) {
  const def = PARTS[part.type], out = [];
  for (const [k, spec] of Object.entries(def.props || {})) {
    const v = part.props && part.props[k] != null ? part.props[k] : spec.def;
    if (v == null || v === '' || k === 'power') continue;
    out.push(spec.type === 'eng' ? fmtEng(parseEng(v), spec.unit || '') : String(v));
  }
  return out.join(', ');
}

// Where a part sits: the breadboard holes its pins go into, if any.
function placementWords(proj, part) {
  const def = PARTS[part.type];
  const holes = new Map();
  for (const bb of proj.parts.filter(p => PARTS[p.type].breadboard))
    for (const pin of PARTS[bb.type].pins(bb)) { const [x, y] = pinWorld(bb, pin); holes.set(Math.round(x) + ',' + Math.round(y), pin.n); }
  const legs = [];
  for (const pin of def.pins(part)) {
    const [x, y] = pinWorld(part, pin);
    const h = holes.get(Math.round(x) + ',' + Math.round(y));
    if (h) legs.push(`<code>${esc(pin.n)}</code> into ${holeWords(h)}`);
  }
  if (!legs.length) return 'Put it beside the breadboard, roughly where the dashed outline shows.';
  if (legs.length > 6) return `Push it into the breadboard so its first pin, ${legs[0]}, and the rest follow along that row.`;
  return `Push it into the breadboard: ${legs.join(', ')}.`;
}

// What each common Arduino call does, for the code step.
const CALL_NOTES = [
  [/\bpinMode\s*\(/, '<code>pinMode(pin, mode)</code> makes a pin an OUTPUT (it drives a voltage) or an INPUT (it reads one). INPUT_PULLUP adds an internal resistor to 3.3/5 V so an open button reads HIGH.'],
  [/\bdigitalWrite\s*\(/, '<code>digitalWrite(pin, HIGH/LOW)</code> switches an output pin to the supply voltage or to 0 V.'],
  [/\bdigitalRead\s*\(/, '<code>digitalRead(pin)</code> returns HIGH or LOW depending on the voltage on the pin.'],
  [/\banalogRead\s*\(/, '<code>analogRead(pin)</code> measures a voltage and returns a number (0–1023 on Uno/Nano, 0–4095 on ESP32).'],
  [/\banalogWrite\s*\(|\bledcWrite\s*\(/, '<code>analogWrite</code> / <code>ledcWrite</code> make PWM: the pin flicks on and off very fast, and the on-time sets the average power (LED brightness, motor speed).'],
  [/\bdelay\s*\(/, '<code>delay(ms)</code> pauses the sketch for that many milliseconds.'],
  [/\bmillis\s*\(/, '<code>millis()</code> is the time in milliseconds since the board started. Comparing it lets the sketch do things on a schedule without stopping.'],
  [/\bSerial\.begin\s*\(/, '<code>Serial.begin(speed)</code> opens the USB serial link. Open the Serial tab to read what the board prints.'],
  [/\bSerial\.print/, '<code>Serial.print / println</code> send text to the Serial tab.'],
  [/\bmap\s*\(/, '<code>map(x, inLow, inHigh, outLow, outHigh)</code> rescales a number from one range to another.'],
  [/\btone\s*\(/, '<code>tone(pin, frequency)</code> plays a square-wave note on a buzzer.'],
  [/\battachInterrupt\s*\(/, '<code>attachInterrupt</code> runs a function the instant a pin changes, even in the middle of other code.'],
  [/\bServo\b/, '<code>Servo</code> sends the 50 Hz pulses a hobby servo needs; <code>write(angle)</code> sets the angle from 0 to 180°.'],
  [/\bWiFi\.(begin|softAP)\s*\(/, '<code>WiFi.begin</code> joins a network. In ESPSIM this is a simulated network, so nothing goes on the internet.'],
  [/\bserver\.on\s*\(|WebServer\b/, '<code>WebServer</code> answers web requests. Open the Browser tab to visit the board\'s pages.'],
  [/\blcd\.|LiquidCrystal/, 'The <code>lcd</code> object drives the character display over I²C (two wires: SDA and SCL).'],
  [/\bdisplay\.|SSD1306/, 'The <code>display</code> object draws on the 128×64 OLED; nothing appears until <code>display.display()</code> is called.'],
  [/NeoPixel|\bstrip\./, 'The NeoPixel object sets each LED\'s colour; <code>show()</code> sends the colours down the data wire.'],
  [/\bdht\.|DHT\b/, 'The DHT object reads temperature and humidity from the sensor\'s single data wire.'],
  [/\bPreferences\b/, '<code>Preferences</code> saves small values in the ESP32\'s flash so they survive a restart.']
];

// The same for MicroPython programs.
const PY_CALL_NOTES = [
  [/\bPin\s*\(/, '<code>Pin(n, Pin.OUT)</code> makes GPIO n an output; <code>Pin(n, Pin.IN, Pin.PULL_UP)</code> an input with the internal pull-up, so an open button reads 1.'],
  [/\.value\s*\(|\.on\s*\(\)|\.off\s*\(\)/, '<code>pin.value()</code> reads a pin; <code>pin.value(1)</code>, <code>pin.on()</code> and <code>pin.off()</code> set an output.'],
  [/\bsleep(_ms|_us)?\s*\(/, '<code>time.sleep(s)</code>, <code>sleep_ms</code> and <code>sleep_us</code> pause the program.'],
  [/\bticks_ms\s*\(/, '<code>time.ticks_ms()</code> counts milliseconds since start; <code>ticks_diff(now, then)</code> measures time without stopping the program.'],
  [/\bPWM\s*\(/, '<code>PWM(pin, freq=…)</code> switches a pin on and off very fast. <code>duty_u16(0…65535)</code> sets the share of on-time (LED brightness); at 50 Hz the pulse width sets a servo\'s angle.'],
  [/\bADC\s*\(/, '<code>ADC(pin)</code> measures a voltage. <code>read_u16()</code> gives 0–65535 on every port; on ESP32 call <code>atten(ADC.ATTN_11DB)</code> to read the full 0–3.3 V.'],
  [/\bI2C\s*\(|SoftI2C/, '<code>I2C(0, scl=Pin(…), sda=Pin(…))</code> opens the two-wire bus that displays and sensors share; <code>scan()</code> lists the addresses that answer.'],
  [/SSD1306_I2C/, '<code>SSD1306_I2C</code> draws into memory with <code>text</code>, <code>rect</code>, <code>line</code>…; nothing appears until <code>show()</code>.'],
  [/NeoPixel/, '<code>NeoPixel(pin, n)</code> holds a colour for each LED: set <code>np[i] = (r, g, b)</code>, then <code>np.write()</code> sends them down the data wire.'],
  [/\bdht\./, '<code>sensor.measure()</code> reads the DHT; then <code>temperature()</code> and <code>humidity()</code> return the values.'],
  [/\.irq\s*\(/, '<code>pin.irq(handler, trigger)</code> calls <code>handler</code> the moment the pin changes, like an Arduino interrupt.'],
  [/\bTimer\s*\(/, '<code>Timer</code> calls a function on a schedule (<code>period</code> in ms) while the rest of the program keeps running.'],
  [/\bnetwork\.WLAN/, '<code>network.WLAN</code> joins Wi-Fi. In ESPSIM the network is simulated, so nothing goes on the internet.'],
  [/\bsocket\./, 'The <code>socket</code> listens on port 80; each page you open in the Browser tab arrives from <code>accept()</code>.'],
  [/\bprint\s*\(/, '<code>print()</code> writes to the Serial tab (the MicroPython console).'],
  [/\bdef\s+\w+/, '<code>def</code> defines a function; the indented lines under it are its body.']
];

/* ---------- building a guide from a template ---------- */
const tutCache = {};
function tutorialFor(T) {
  if (tutCache[T.id]) return tutCache[T.id];
  const proj = tplProject(T);
  const steps = [];
  const board = proj.parts.find(p => PARTS[p.type].board);

  // 1. Overview with the parts list.
  const counts = new Map();
  for (const p of proj.parts) {
    const key = PARTS[p.type].name + (propWords(p) ? ` (${propWords(p)})` : '');
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  steps.push({
    kind: 'info', title: 'What you will build',
    html: `<p>${esc(T.desc)}</p><p>You will need:</p><ul>${[...counts].map(([k, n]) => `<li>${n > 1 ? n + ' × ' : ''}${esc(k)}</li>`).join('')}</ul><p>${proj.wires.length} wires connect them. Each step below adds one thing; the dashed outline on the bench shows where it goes.</p>`
  });

  // 2. Parts: breadboards first, then the board, then everything else in
  //    the order the template's author placed them.
  const order = [...proj.parts].sort((a, b) => {
    const r = p => (PARTS[p.type].breadboard ? 0 : PARTS[p.type].board ? 1 : 2);
    return r(a) - r(b);
  });
  for (const part of order) {
    const def = PARTS[part.type];
    const pw = propWords(part);
    steps.push({
      kind: 'part', part: part.id, title: `Place the ${def.name}`,
      html: `<p>${def.breadboard ? 'Start with the breadboard. Each numbered column of five holes (a–e, and f–j) is joined inside; the long rails along the top and bottom carry power.' : `Drag a <b>${esc(def.name)}</b> from the parts list on the left${pw ? ` and set it to <b>${esc(pw)}</b> in the Inspector` : ''}.`}</p>${def.breadboard ? '' : `<p>${placementWords(proj, part)}</p>`}`,
      why: def.breadboard ? '' : esc(def.desc || '')
    });
  }

  // 3. Wires.
  proj.wires.forEach((w, i) => {
    steps.push({
      kind: 'wire', wire: i, title: `Wire ${i + 1} of ${proj.wires.length}`,
      html: `<p>Connect ${pinWords(proj, w.a)} to ${pinWords(proj, w.b)}.</p><p class="note">Click the first point, then the second. Click empty space on the way to put a bend in the wire.</p>`
    });
  });

  // 4. Code.
  if (board && board.code) {
    const py = pyIsPython(board.code);
    const notes = (py ? PY_CALL_NOTES : CALL_NOTES).filter(([re]) => re.test(board.code)).map(([, n]) => `<li>${n}</li>`).join('');
    steps.push({
      kind: 'code', part: board.id, title: py ? 'Write the MicroPython program' : 'Write the sketch',
      html: `<p>Open the Code tab and type the ${py ? 'program (on a real board this file is main.py)' : 'sketch'} below (or use the button to put it in). Typing it yourself is the best way to learn it.</p><pre class="mono" style="font-size:12px;line-height:1.5;background:var(--field);border:1px solid var(--rule);border-radius:8px;padding:10px;overflow:auto;max-height:260px">${esc(board.code)}</pre>`,
      why: notes ? `What the main calls do:<ul style="margin:6px 0 0;padding-left:18px">${notes}</ul>` : ''
    });
  }

  // 5. Run.
  steps.push({
    kind: 'run', title: 'Run it',
    html: `<p>Press <b>Run</b> in the top bar.</p><p>What to look for: ${esc(T.desc)}</p><p class="note">While it runs, hover over any wire to read its voltage, and click parts like buttons, switches and pots to change them.</p>`
  });
  steps.push({ kind: 'info', title: 'Done', html: `<p>That is the whole circuit. Try changing one thing (a resistor value, a delay, a pin) and run it again to see what happens.</p>` });

  return (tutCache[T.id] = { T, proj, steps });
}

/* ---------- running a guide ---------- */
// S.tut = { id, i, done:Set, idMap: {templateId: benchId} }
function startTutorial(id) {
  const T = TEMPLATES.find(t => t.id === id); if (!T) return;
  const G = tutorialFor(T);
  if (S.running) stopSim();
  loadProject(newProject('Guide: ' + T.title, { parts: [], wires: [] }));
  S.tut = { id, i: 0, done: new Set(), idMap: {} };
  // Frame the view on where the finished circuit will sit.
  const saved = S.proj; S.proj = G.proj; fitView(); S.proj = saved;
  showTab('learn');
  renderLearn();
  tutUpdate();
}
function stopTutorial() { S.tut = null; drawGhost(null); renderLearn(); }

// Which bench part stands in for a template part: same id, or a part of the
// same type whose pins all land within 4 px of where the template has them
// (so dragging it in by hand counts too).
function benchPartFor(G, tid) {
  const map = S.tut.idMap;
  if (map[tid] && partById(map[tid])) return partById(map[tid]);
  const tp = G.proj.parts.find(p => p.id === tid);
  const want = PARTS[tp.type].pins(tp).map(pin => pinWorld(tp, pin));
  for (const p of S.proj.parts) {
    if (p.type !== tp.type) continue;
    if (Object.values(map).includes(p.id) && map[tid] !== p.id) continue;
    const got = PARTS[p.type].pins(p).map(pin => pinWorld(p, pin));
    if (got.length === want.length && got.every(([x, y], k) => Math.hypot(x - want[k][0], y - want[k][1]) < 4)) { map[tid] = p.id; return p; }
  }
  return null;
}

// Is step k satisfied by what is on the bench right now?
function stepDone(G, k) {
  const st = G.steps[k];
  if (st.kind === 'part') return !!benchPartFor(G, st.part);
  if (st.kind === 'wire') {
    const w = G.proj.wires[st.wire];
    const a = benchPartFor(G, w.a.p), b = benchPartFor(G, w.b.p);
    if (!a || !b) return false;
    const NL = buildNetlist(S.proj);
    const na = NL.netOf.get(pinKey(a.id, w.a.n)), nb = NL.netOf.get(pinKey(b.id, w.b.n));
    return na != null && na === nb;
  }
  if (st.kind === 'code') {
    const tb = G.proj.parts.find(p => p.id === st.part), bb = benchPartFor(G, st.part);
    const norm = s => String(s || '').replace(/\/\/.*$/gm, '').replace(/\s+/g, '');
    return !!bb && norm(bb.code) === norm(tb.code);
  }
  if (st.kind === 'run') return !!S.running;
  return false; // info steps wait for Next
}

// Called after every bench edit and on run/stop: tick off finished steps
// and move on when the current one is done.
function tutUpdate() {
  if (!S.tut) return;
  const T = TEMPLATES.find(t => t.id === S.tut.id), G = tutorialFor(T);
  let moved = false;
  for (let k = 0; k < G.steps.length; k++) if (G.steps[k].kind !== 'info' && stepDone(G, k)) S.tut.done.add(k); else if (G.steps[k].kind !== 'info') S.tut.done.delete(k);
  // Auto-advance past the current step once it is done (not past info steps).
  while (S.tut.i < G.steps.length - 1 && G.steps[S.tut.i].kind !== 'info' && S.tut.done.has(S.tut.i)) { S.tut.i++; moved = true; }
  drawGhost(G);
  if ($('#p-learn').classList.contains('on')) renderLearn();
  if (moved) { const el = $('#learnBody'); if (el) el.scrollTop = 0; }
}

// "Do this step for me": performs the step with the normal edit functions.
function tutDoStep() {
  const T = TEMPLATES.find(t => t.id === S.tut.id), G = tutorialFor(T), st = G.steps[S.tut.i];
  if (st.kind === 'info') { tutNext(); return; }
  if (S.running && st.kind !== 'run') stopSim();
  checkpoint();
  if (st.kind === 'part' && !benchPartFor(G, st.part)) {
    const tp = JSON.parse(JSON.stringify(G.proj.parts.find(p => p.id === st.part)));
    const code = tp.code; delete tp.code; delete tp.firmware;
    if (PARTS[tp.type].board) tp.code = '';
    if (partById(tp.id)) tp.id = nextId(tp.id);
    S.proj.parts.push(tp); S.tut.idMap[st.part] = tp.id; void code;
  } else if (st.kind === 'wire') {
    const w = G.proj.wires[st.wire];
    const a = benchPartFor(G, w.a.p), b = benchPartFor(G, w.b.p);
    if (!a || !b) { setBanner('Place both parts for this wire first.', true, 2500); return; }
    S.proj.wires.push({ id: nextWireId(), a: { p: a.id, n: w.a.n }, b: { p: b.id, n: w.b.n }, color: w.color });
  } else if (st.kind === 'code') {
    const bb = benchPartFor(G, st.part); if (!bb) { setBanner('Place the board first.', true, 2500); return; }
    bb.code = G.proj.parts.find(p => p.id === st.part).code;
    S.activeBoard = bb.id; refreshBoards();
  } else if (st.kind === 'run') { if (!S.running) runSim(); }
  renderAll(); touch();
}
function nextWireId() { let i = S.proj.wires.length + 1; const ids = new Set(S.proj.wires.map(w => w.id)); while (ids.has('w' + i)) i++; return 'w' + i; }
function tutNext() { const G = tutorialFor(TEMPLATES.find(t => t.id === S.tut.id)); if (S.tut.i < G.steps.length - 1) S.tut.i++; tutUpdate(); }
function tutBack() { if (S.tut.i > 0) S.tut.i--; tutUpdate(); }

/* ---------- the dashed "ghost" showing where the next thing goes ---------- */
function drawGhost(G) {
  let g = $('#gGhost');
  if (!g) { g = document.createElementNS(NS, 'g'); g.id = 'gGhost'; g.setAttribute('class', 'ghost'); $('#world').appendChild(g); }
  if (!G || !S.tut) { g.innerHTML = ''; return; }
  const st = G.steps[S.tut.i];
  let s = '';
  if (st.kind === 'part' && !benchPartFor(G, st.part)) {
    const tp = G.proj.parts.find(p => p.id === st.part);
    const [bx, by, bw, bh] = PARTS[tp.type].box(tp);
    s += `<g transform="translate(${tp.x} ${tp.y}) rotate(${(tp.rot || 0) * 90})"><rect class="gbox" x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="3"/></g>`;
    for (const pin of PARTS[tp.type].pins(tp)) { const [x, y] = pinWorld(tp, pin); s += `<circle class="gp" cx="${x}" cy="${y}" r="3"/>`; }
  } else if (st.kind === 'wire') {
    const w = G.proj.wires[st.wire];
    const end = ref => { const bp = benchPartFor(G, ref.p); const part = bp || G.proj.parts.find(p => p.id === ref.p); const pin = PARTS[part.type].pins(part).find(q => q.n === ref.n); return pin ? pinWorld(part, pin) : null; };
    const A = end(w.a), B = end(w.b);
    if (A && B) s += `<path class="gw" d="M${A[0]} ${A[1]}L${B[0]} ${B[1]}"/><circle class="gp" cx="${A[0]}" cy="${A[1]}" r="4"/><circle class="gp" cx="${B[0]}" cy="${B[1]}" r="4"/>`;
  }
  g.innerHTML = s;
}

/* ---------- the guide panel (top of the Learn tab) ---------- */
function tutorialPanel() {
  const T = TEMPLATES.find(t => t.id === S.tut.id), G = tutorialFor(T);
  const k = S.tut.i, st = G.steps[k], done = S.tut.done.has(k);
  const pct = Math.round(100 * S.tut.done.size / Math.max(1, G.steps.filter(x => x.kind !== 'info').length));
  const canDo = st.kind !== 'info' && !done;
  return `<div class="tut-head"><h3>${esc(T.title)}</h3><span class="tut-count">${k + 1} / ${G.steps.length}</span></div>
    <div class="tut-bar" aria-hidden="true"><span style="width:${pct}%"></span></div>
    <div class="tut-step"><h4 style="margin:0 0 8px;font-size:14px">${esc(st.title)}</h4>${st.html}</div>
    ${st.why ? `<div class="tut-why">${st.why}</div>` : ''}
    ${st.kind !== 'info' ? `<div class="tut-state${done ? ' done' : ''}" role="status">${done ? 'Done.' : 'Waiting for this step…'}</div>` : ''}
    <div class="row"><button class="btn sm" id="tutBack" ${k ? '' : 'disabled'}>Back</button>
      ${canDo ? '<button class="btn sm" id="tutDo">Do this step for me</button>' : ''}
      <button class="btn sm${st.kind === 'info' || done ? ' pri' : ''}" id="tutNext" ${k < G.steps.length - 1 ? '' : 'disabled'}>Next step</button>
      <span class="sp"></span><button class="btn sm ghost" id="tutEnd">Close guide</button></div>
    <ol class="tut-list" aria-label="All steps">${G.steps.map((x, j) => `<li data-go="${j}" class="${j === k ? 'on' : ''}${S.tut.done.has(j) ? ' done' : ''}"><b>${S.tut.done.has(j) ? '✓' : j + 1}</b><span>${esc(x.title)}</span></li>`).join('')}</ol>`;
}
function wireTutorialPanel(root) {
  const on = (sel, f) => { const el = root.querySelector(sel); if (el) el.onclick = f; };
  on('#tutBack', tutBack); on('#tutNext', tutNext); on('#tutDo', tutDoStep); on('#tutEnd', stopTutorial);
  root.querySelectorAll('[data-go]').forEach(li => li.onclick = () => { S.tut.i = +li.dataset.go; tutUpdate(); });
}
