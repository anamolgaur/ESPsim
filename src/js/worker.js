/* =====================================================================
 * ESPSIM — simulation worker
 * ---------------------------------------------------------------------
 * Runs the circuit and the sketches on a background thread so the editor
 * stays smooth. Talks to the page only through postMessage:
 *   page → worker: start, stop, input, serialIn, http, speed, bp, resume
 *   worker → page: frame (~30/s), serial, error, warn, http, wifi, nvs, break
 * The worker has no access to the page, its storage or the network
 * (the page's content-security policy blocks connections).
 * ===================================================================== */

let sim = null, timer = null, speed = 1, lastReal = 0, simTarget = 0, lastFrame = 0;
const outbox = { serial: {}, warn: new Set() };

function post(msg) { self.postMessage(msg); }

function start(project) {
  stop();
  try { sim = new Sim(project); }
  catch (e) { post({ type: 'error', msg: 'Could not build the circuit: ' + e.message }); return; }
  // Attach a sketch to every board that has code.
  for (const P of sim.parts) {
    if (!P.def.board) continue;
    const code = (P.part.code || '').trim();
    if (!code) continue;
    try {
      // Compiled firmware from the desktop app's real compiler wins when it
      // still matches the sketch text (AVR boards only); otherwise the
      // sketch runs through ESPSIM's C++ translator as before.
      const fw = P.part.firmware;
      if (fw && fw.hex && fw.hash === codeHash(code) && P.def.mcu.family === 'avr') {
        P.mcu = new AvrMCU(sim, P, fw.hex, { out: (kind, data) => fromMcu(P.id, kind, data) });
        post({ type: 'firmware', board: P.id });
        continue;
      }
      P.mcu = new MCU(sim, P, P.part.code, {
        nvs: JSON.parse(JSON.stringify(P.part.nvs || {})),
        out: (kind, data) => fromMcu(P.id, kind, data)
      });
      P.mcu.setBreakpoints(P.part.bps || []);
    } catch (e) {
      post({ type: 'error', board: P.id, msg: e.message, line: e.line || null, compile: true });
      sim = null;
      return;
    }
  }
  post({ type: 'started', dt: sim.dt, nodes: sim.nNodes });
  lastReal = performance.now(); simTarget = 0; lastFrame = 0;
  tick();
}

function stop() {
  if (timer) clearTimeout(timer);
  timer = null; sim = null;
}

function fromMcu(board, kind, data) {
  if (kind === 'serial') outbox.serial[board] = (outbox.serial[board] || '') + data;
  else if (kind === 'warn') outbox.warn.add(data);
  else if (kind === 'error') post({ type: 'error', board, msg: data.msg, line: data.line });
  else post({ type: kind, board, data });
}

/* The real-time loop: run as many steps as fit in ~12 ms, aiming to keep
 * simulated time in step with the wall clock (times the speed setting). */
function tick() {
  if (!sim) return;
  const now = performance.now();
  const realDt = Math.min(0.1, (now - lastReal) / 1000);
  lastReal = now;
  simTarget = Math.max(simTarget, sim.t) + realDt * speed;
  const t0 = sim.t, budgetEnd = now + 12;
  try {
    while (sim.t < simTarget && performance.now() < budgetEnd) sim.step();
  } catch (e) {
    post({ type: 'error', msg: 'Simulation error: ' + e.message });
    stop();
    return;
  }
  // If we fell behind, don't try to catch up later (that would freeze the UI).
  const ratio = realDt > 0 ? (sim.t - t0) / (realDt * speed) : 1;
  if (sim.t < simTarget) simTarget = sim.t;
  if (now - lastFrame > 33) {
    lastFrame = now;
    post({
      type: 'frame', t: sim.t, vis: sim.snapshot(), nets: sim.netVoltages(), speed: Math.min(1, ratio) * speed,
      serial: outbox.serial, warn: [...outbox.warn, ...sim.warnings]
    });
    outbox.serial = {}; outbox.warn.clear(); sim.warnings.clear();
  }
  timer = setTimeout(tick, 4);
}

self.onmessage = e => {
  const m = e.data;
  if (m.type === 'start') start(m.project);
  else if (m.type === 'stop') stop();
  else if (m.type === 'speed') speed = m.v;
  else if (!sim) return;
  else if (m.type === 'input') {
    const P = sim.byId.get(m.id);
    if (P && P.def.input) { P.def.input(P, m.key, m.value); sim.dirty = true; sim.ctx.cache = null; }
  } else if (m.type === 'bp') {
    // breakpoints changed in the editor while running
    const P = sim.byId.get(m.board);
    if (P && P.mcu && P.mcu.setBreakpoints) P.mcu.setBreakpoints(m.lines);
  } else if (m.type === 'resume') {
    const P = sim.byId.get(m.board);
    if (P && P.mcu && P.mcu.resume) P.mcu.resume(m.step);
  } else if (m.type === 'serialIn') {
    const P = sim.byId.get(m.board);
    if (P && P.mcu) P.mcu.serialIn += m.text;
  } else if (m.type === 'http') {
    const B = sim.parts.find(P => P.mcu && P.mcu.server) || sim.parts.find(P => P.mcu);
    if (!B) post({ type: 'http', data: { id: m.req.id, code: 0, body: 'No running sketch is serving web pages.' } });
    else B.mcu.httpQueue.push(m.req);
  }
};

