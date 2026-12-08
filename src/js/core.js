/* =====================================================================
 * ESPSIM — circuit solver
 * ---------------------------------------------------------------------
 * How the electrical simulation works, in plain words:
 *
 *  1. Every group of pins that touch each other (through wires, the
 *     breadboard's metal strips, or a part's internal bus) is one "net".
 *  2. Each net becomes one unknown voltage. One net is chosen as ground
 *     (0 V); the rest are solved relative to it.
 *  3. Every part "stamps" its behaviour into a matrix equation G·v = I
 *     (Kirchhoff's current law: current in = current out at every net).
 *       - a resistor adds a conductance (1/R) between two nets
 *       - a battery or a driven GPIO pin is modelled as an ideal voltage
 *         in series with a tiny resistance, converted to its "Norton
 *         equivalent" (a conductance plus a current source). That keeps
 *         the matrix square with only node voltages as unknowns.
 *       - a capacitor, for one time step dt, behaves like a conductance
 *         C/dt plus a current source that remembers the last voltage
 *         (the "backward Euler" method).
 *  4. Diodes, LEDs and MOSFETs are non-linear, so we guess, linearise
 *     around the guess, solve, and repeat until the answer stops moving
 *     (Newton–Raphson iteration).
 *  5. A tiny conductance (gmin) from every net to ground keeps nets that
 *     are connected to nothing from making the maths impossible.
 * ===================================================================== */

const Solver = (() => {
  // Thermal voltage of a silicon junction at room temperature, in volts.
  const VT = 0.025852;
  // Leakage conductance added from every node to ground (siemens).
  const GMIN = 1e-9;
  // Set by device models when the junction limiter had to clamp a step:
  // the iteration is then not converged even if node voltages look still.
  const flags = { limited: false };

  /**
   * Gaussian elimination with partial pivoting.
   * Solves A·x = b in place. A is an array of Float64Array rows.
   * Returns x, or null if the matrix is singular.
   */
  function solveLinear(A, b, n) {
    for (let col = 0; col < n; col++) {
      // Pick the row with the largest value in this column (numerical safety).
      let piv = col, best = Math.abs(A[col][col]);
      for (let r = col + 1; r < n; r++) {
        const v = Math.abs(A[r][col]);
        if (v > best) { best = v; piv = r; }
      }
      if (best < 1e-30) return null;
      if (piv !== col) {
        const t = A[piv]; A[piv] = A[col]; A[col] = t;
        const tb = b[piv]; b[piv] = b[col]; b[col] = tb;
      }
      const rowC = A[col], d = rowC[col];
      for (let r = col + 1; r < n; r++) {
        const row = A[r], f = row[col] / d;
        if (f === 0) continue;
        for (let k = col; k < n; k++) row[k] -= f * rowC[k];
        b[r] -= f * b[col];
      }
    }
    const x = new Float64Array(n);
    for (let r = n - 1; r >= 0; r--) {
      let s = b[r];
      const row = A[r];
      for (let k = r + 1; k < n; k++) s -= row[k] * x[k];
      x[r] = s / row[r];
    }
    return x;
  }

  /**
   * "pnjlim": limits how far a diode's voltage may jump between two Newton
   * iterations. Without it the exponential blows up and the solve diverges.
   */
  function limitJunction(vNew, vOld, nVt, vcrit) {
    if (vNew > vcrit && Math.abs(vNew - vOld) > 2 * nVt) {
      if (vOld > 0) {
        const arg = 1 + (vNew - vOld) / nVt;
        vNew = arg > 0 ? vOld + nVt * Math.log(arg) : vcrit;
      } else {
        vNew = nVt * Math.log(vNew / nVt);
      }
    }
    return vNew;
  }

  /**
   * A Stamper collects one Newton iteration's matrix.
   * Parts call these helpers from their stamp() function.
   * Node index -1 means ground (it is simply skipped).
   */
  class Stamper {
    constructor(n) {
      this.n = n;
      this.A = [];
      for (let i = 0; i < n; i++) this.A.push(new Float64Array(n));
      this.b = new Float64Array(n);
    }
    // Clears the matrix so the same memory is reused every iteration.
    reset() { for (const row of this.A) row.fill(0); this.b.fill(0); }
    // Conductance g between nodes a and b.
    // Index -1 = ground. Index -2 = a pin connected to nothing: no current
    // can flow through it, so anything touching it is skipped.
    g(a, b, g) {
      if (a === -2 || b === -2) return;
      const A = this.A;
      if (a >= 0) A[a][a] += g;
      if (b >= 0) A[b][b] += g;
      if (a >= 0 && b >= 0) { A[a][b] -= g; A[b][a] -= g; }
    }
    // Resistor of R ohms between a and b.
    r(a, b, R) { this.g(a, b, 1 / Math.max(R, 1e-6)); }
    // Current source pushing `i` amps INTO node a, out of node b.
    i(a, b, i) {
      if (a === -2 || b === -2) return;
      if (a >= 0) this.b[a] += i;
      if (b >= 0) this.b[b] -= i;
    }
    // Voltage source: V(a) - V(b) = v, with internal resistance R (Norton form).
    v(a, b, v, R = 0.05) {
      const g = 1 / R;
      this.g(a, b, g);
      this.i(a, b, v * g);
    }
    // Voltage-controlled current source: current gm·(V(cp)-V(cn)) flows into
    // node `a` and out of node `b`.
    vccs(a, b, cp, cn, gm) {
      if (a === -2 || b === -2) return;
      const A = this.A;
      if (a >= 0) { if (cp >= 0) A[a][cp] -= gm; if (cn >= 0) A[a][cn] += gm; }
      if (b >= 0) { if (cp >= 0) A[b][cp] += gm; if (cn >= 0) A[b][cn] -= gm; }
    }
    // Voltage-controlled voltage source with output resistance R:
    //   V(o) - V(r) = gain·(V(cp)-V(cn)) + offset
    // Used for regulators and transformers.
    vcvs(o, r, cp, cn, gain, offset, R = 0.05) {
      const g = 1 / R;
      this.g(o, r, g);
      this.vccs(o, r, cp, cn, g * gain);
      this.i(o, r, g * offset);
    }
  }

  /**
   * Diode model shared by diodes, LEDs and zeners.
   * Is = saturation current, n = ideality, rs = series resistance (ohms),
   * bv = reverse breakdown voltage (0 = none).
   * Returns {i, g}: current at voltage v and its slope di/dv.
   */
  function diodeIV(v, Is, n, bv) {
    const nVt = n * VT;
    // Clamp the exponent so huge forward voltages can't produce Infinity.
    const ex = Math.exp(Math.min(v / nVt, 80));
    let i = Is * (ex - 1);
    let g = Is * ex / nVt + GMIN;
    if (bv > 0 && v < -bv + 1) {
      // Reverse breakdown: a mirror-image exponential starting at -bv.
      // Scaled so the zener conducts ~5 mA exactly at -bv (its rated test current).
      const nb = VT * 1.5;
      const er = Math.exp(Math.min((-v - bv) / nb, 80));
      i -= 5e-3 * er;
      g += 5e-3 * er / nb;
    }
    return { i, g };
  }

  /**
   * Solves one time step.
   *   nNodes   – number of non-ground nets
   *   elements – objects with stamp(S, x, ctx) and optional nonlinear flag
   *   x0       – starting guess (last step's answer)
   * Returns {x, ok, iters}.
   */
  function solveStep(nNodes, elements, x0, ctx) {
    let x = x0 && x0.length === nNodes ? Float64Array.from(x0) : new Float64Array(nNodes);
    if (nNodes === 0) { for (const e of elements) e.stamp(new Stamper(0), x, ctx); return { x, ok: true, iters: 0 }; }
    const nonlinear = elements.some(e => e.nonlinear);
    const maxIter = nonlinear ? 150 : 1;
    // One matrix workspace is kept between calls to avoid garbage.
    if (!ctx.ws || ctx.ws.n !== nNodes) ctx.ws = new Stamper(nNodes);
    const S = ctx.ws;
    let ok = false, it = 0;
    for (it = 0; it < maxIter; it++) {
      S.reset();
      for (let k = 0; k < nNodes; k++) S.A[k][k] += GMIN;
      ctx.iter = it;
      flags.limited = false;
      for (const e of elements) e.stamp(S, x, ctx);
      // Shortcut: if the very first matrix equals last step's final matrix,
      // nothing in the circuit changed, so last step's answer still holds.
      if (it === 0 && ctx.cache && ctx.cache.n === nNodes && sameSystem(S, ctx.cache)) {
        return { x: Float64Array.from(ctx.cache.x), ok: true, iters: 0, cached: true };
      }
      const A = S.A.map(r => r.slice()), b = S.b.slice();
      const nx = solveLinear(A, b, nNodes);
      if (!nx) break;
      let maxDelta = 0;
      for (let k = 0; k < nNodes; k++) {
        const d = Math.abs(nx[k] - x[k]);
        if (d > maxDelta) maxDelta = d;
      }
      x = nx;
      if (!nonlinear || (maxDelta < 1e-6 && it > 0 && !flags.limited)) {
        ok = true;
        ctx.cache = { n: nNodes, A: S.A.map(r => r.slice()), b: S.b.slice(), x: Float64Array.from(x) };
        break;
      }
    }
    if (!nonlinear) ok = true;
    for (let k = 0; k < nNodes; k++) if (!isFinite(x[k])) x[k] = 0;
    return { x, ok, iters: it + 1 };
  }
  function sameSystem(S, c) {
    const n = c.n;
    for (let i = 0; i < n; i++) {
      if (S.b[i] !== c.b[i]) return false;
      const r1 = S.A[i], r2 = c.A[i];
      for (let j = 0; j < n; j++) if (r1[j] !== r2[j]) return false;
    }
    return true;
  }

  return { flags, VT, GMIN, Stamper, solveLinear, solveStep, diodeIV, limitJunction };
})();

/* =====================================================================
 * ESPSIM — parts library: shared helpers
 * ---------------------------------------------------------------------
 * Coordinates: 10 world units = 0.1 inch = one breadboard hole pitch.
 * Every pin of every part sits on that 10-unit grid, so a part dropped
 * on the breadboard lines its legs up with the holes automatically.
 *
 * A part definition ("def") is a plain object:
 *   type, name, cat     – id, display name, catalogue category
 *   desc                – one line for the parts bin
 *   ref                 – reference prefix for schematics/KiCad (R, C, D, U…)
 *   kicad               – {lib, part, fp, pins:{pinName:"1"}} for KiCad export
 *   props               – editable properties {key:{label,type,def,options,unit}}
 *   pins(p)             – list of {n, x, y, label?, gnd?} in local coords
 *   buses(p)            – groups of pin names wired together inside the part
 *   box(p)              – [x, y, w, h] local hit box for selecting/dragging
 *   svg(p)              – static SVG markup (dynamic bits carry class names)
 *   paint(p, g, vis)    – main thread: update dynamic SVG from sim results
 *   stamp(P, S, x, sim) – worker: add the part's electrical behaviour
 *   step(P, sim, dt)    – worker: after each solved step, update state/vis
 *   input(P, k, v)      – worker: user pressed/turned/slid something
 *   controls(p)         – sliders/toggles shown while the simulation runs
 *   interact            – 'press' (hold), 'toggle' (click) or undefined
 *   nonlinear           – true if stamp() depends on the current guess x
 * ===================================================================== */

const PARTS = {};          // registry: type -> def
const LIB_EXT = [];       // functions (api, M, sim, spec) that add libraries to the sketch API
const PART_ORDER = [];     // keeps the catalogue in the order defined

function defPart(def) {
  def.buses = def.buses || (() => []);
  def.props = def.props || {};
  def.ref = def.ref || 'U';
  PARTS[def.type] = def;
  PART_ORDER.push(def.type);
  return def;
}

/* ---------- tiny SVG string helpers (all output is static markup) ---------- */

// Escapes text placed inside SVG so labels can never inject markup.
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const T = (x, y, s, o = {}) =>
  `<text x="${x}" y="${y}" font-size="${o.size || 5}" fill="${o.fill || '#e6e6e6'}" text-anchor="${o.anchor || 'middle'}" ${o.rot ? `transform="rotate(${o.rot} ${x} ${y})"` : ''} font-family="ui-monospace,Menlo,Consolas,monospace" ${o.weight ? `font-weight="${o.weight}"` : ''}>${esc(s)}</text>`;
const R = (x, y, w, h, fill, o = {}) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.rx || 0}" fill="${fill}" ${o.stroke ? `stroke="${o.stroke}" stroke-width="${o.sw || 0.6}"` : ''} ${o.cls ? `class="${o.cls}"` : ''} ${o.op != null ? `opacity="${o.op}"` : ''}/>`;
const C = (x, y, r, fill, o = {}) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" ${o.stroke ? `stroke="${o.stroke}" stroke-width="${o.sw || 0.6}"` : ''} ${o.cls ? `class="${o.cls}"` : ''} ${o.op != null ? `opacity="${o.op}"` : ''}/>`;
const L = (x1, y1, x2, y2, stroke, w = 1, o = {}) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" ${o.cls ? `class="${o.cls}"` : ''}/>`;
// A pin end: a small metal square marking where wires attach.
const PIN = (x, y) => `<rect x="${x - 1.6}" y="${y - 1.6}" width="3.2" height="3.2" fill="#b9bcc2" stroke="#55585e" stroke-width="0.4"/>`;
// A straight metal leg from the body down to the pin end.
const LEG = (x1, y1, x2, y2) => L(x1, y1, x2, y2, '#a9adb3', 1.1);

/* ---------- generic electrical helpers used by many parts ---------- */

// Voltage at node index k in the current Newton guess x (-1 = ground = 0 V).
const vx = (x, k) => (k < 0 ? 0 : x[k] || 0);

/**
 * Stamps one diode junction between anode node a and cathode node k.
 * `m` is the model {Is, n, bv}; `key` names where the last voltage is kept
 * (needed by the junction limiter). Works for diodes, LEDs and zeners.
 */
function stampDiode(P, S, x, a, k, m, key = 'vd') {
  const nVt = m.n * Solver.VT;
  m.vcrit = m.vcrit || nVt * Math.log(nVt / (Math.SQRT2 * m.Is));
  let v = vx(x, a) - vx(x, k);
  const old = P.st[key] == null ? 0 : P.st[key];
  const vl = Solver.limitJunction(v, old, nVt, m.vcrit);
  if (Math.abs(vl - v) > 1e-9) Solver.flags.limited = true;
  v = vl;
  P.st[key] = v;
  const { i, g } = Solver.diodeIV(v, m.Is, m.n, m.bv || 0);
  S.g(a, k, g);
  S.i(k, a, i - g * v);  // equivalent current flows a -> k
}
// Current through that junction once the step has converged.
function diodeCurrent(P, sim, aPin, kPin, m) {
  const v = sim.v(P, aPin) - sim.v(P, kPin);
  return Solver.diodeIV(v, m.Is, m.n, m.bv || 0).i;
}
// Builds a diode model whose forward voltage is `vf` at 10 mA.
function diodeModel(vf, n = 2, bv = 0) {
  const Is = 0.01 / Math.exp(vf / (n * Solver.VT));
  return { Is, n, bv };
}

/**
 * Generic stamp for a non-linear device with several terminals.
 *   nodes[k]  – node index of terminal k
 *   I[k]      – current flowing INTO the device at terminal k (at guess x)
 *   J[k][m]   – dI[k]/dV[m]
 * The device is replaced by its tangent line around the guess.
 */
function stampNL(S, x, nodes, I, J) {
  const n = nodes.length;
  for (let k = 0; k < n; k++) {
    const rk = nodes[k];
    if (rk < 0) continue;
    let rhs = -I[k];
    for (let m = 0; m < n; m++) {
      const cm = nodes[m];
      const jm = J[k][m];
      rhs += jm * vx(x, cm);
      if (cm >= 0) S.A[rk][cm] += jm;
    }
    S.b[rk] += rhs;
  }
}

/**
 * Capacitor using backward Euler: for one step of length dt it acts as a
 * conductance C/dt in parallel with a current source holding the old charge.
 * P.st[key] keeps the voltage across it from the previous time step.
 */
function stampCap(P, S, a, b, Cf, dt, key = 'vc') {
  const g = Cf / dt;
  const vPrev = P.st[key] || 0;
  S.g(a, b, g);
  S.i(a, b, g * vPrev);
}

// Exponential moving average helper for smooth visuals (LED glow etc.).
const ema = (prev, next, dt, tau) => prev + (next - prev) * Math.min(1, dt / tau);

// Logic-level helpers: true when input voltage is above half of supply.
function logicIn(sim, P, pin, vcc = 'VCC', gnd = 'GND') {
  const vg = sim.v(P, gnd), vs = sim.v(P, vcc) - vg;
  return sim.v(P, pin) - vg > vs * 0.5;
}
function powered(sim, P, vcc = 'VCC', gnd = 'GND', min = 2.4) {
  return sim.v(P, vcc) - sim.v(P, gnd) > min;
}
// Drives a logic output: high = follows VCC, low = follows GND, 50 Ω output.
function driveLogic(P, S, x, out, high, vcc = 'VCC', gnd = 'GND', R = 50) {
  const o = P.n(out), g = P.n(gnd), v = P.n(vcc);
  if (high) S.vcvs(o, g, v, g, 1, 0, R);
  else S.v(o, g, 0, R);
}

/* ---------- DIP integrated-circuit drawing ---------- */
/**
 * A DIP chip with `count` pins, 0.3" wide so it straddles the breadboard's
 * centre channel. Pin 1 is bottom-left; numbering runs anticlockwise.
 * names[i] is the name of pin i+1.
 */
function dipPins(names) {
  const half = names.length / 2;
  const out = [];
  for (let i = 0; i < half; i++) out.push({ n: names[i], x: i * 10, y: 30, num: i + 1 });
  for (let i = 0; i < half; i++) out.push({ n: names[half + i], x: (half - 1 - i) * 10, y: 0, num: half + i + 1 });
  return out;
}
function dipSvg(names, title, sub = '') {
  const half = names.length / 2, w = (half - 1) * 10;
  let s = R(-4, 4, w + 8, 22, '#26282d', { rx: 1.2, stroke: '#111' });
  s += `<path d="M -4 12 A 3 3 0 0 1 -4 18" fill="#1a1b1e"/>`;
  s += T(w / 2, 14.5, title, { size: 4.6, fill: '#d8d8d8', weight: 600 });
  if (sub) s += T(w / 2, 20.5, sub, { size: 3.2, fill: '#9a9a9a' });
  for (const p of dipPins(names)) {
    s += LEG(p.x, p.y === 0 ? 4 : 26, p.x, p.y) + PIN(p.x, p.y);
    s += T(p.x, p.y === 0 ? 8 : 24.5, p.n.replace(/_/g, ''), { size: 2.3, fill: '#8f949b' });
  }
  return s;
}

/* ---------- module (breakout board) drawing ---------- */
/**
 * A small PCB with a single header row along its bottom edge (pins at y=0,
 * the body sits above). names = header pin names, left to right.
 */
function modulePins(names, x0 = 0) {
  return names.map((n, i) => ({ n, x: x0 + i * 10, y: 0 }));
}
function moduleSvg(names, w, h, color, title, x0 = 0, extra = '') {
  const left = Math.min(-6, x0 - 6);
  let s = R(left, -h, w, h - 3, color, { rx: 2, stroke: '#0b0b0b' });
  s += extra;
  s += T(left + w / 2, -h + 8, title, { size: 4.8, fill: '#f2f2f2', weight: 600 });
  names.forEach((n, i) => {
    const x = x0 + i * 10;
    s += R(x - 3, -6, 6, 5, '#1d1d1d') + LEG(x, -2, x, 0) + PIN(x, 0);
    s += T(x, -8, n, { size: 2.6, fill: '#e8e8e8' });
  });
  return s;
}

/* ---------- property helpers ---------- */
// Formats a value with engineering prefixes: 4700 -> "4.7k".
function fmtEng(v, unit = '') {
  if (v === 0 || !isFinite(v)) return '0' + unit;
  const a = Math.abs(v);
  const pre = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];
  for (const [m, p] of pre) if (a >= m * 0.9999) return +(v / m).toPrecision(3) + p + unit;
  return v.toExponential(2) + unit;
}
// Parses "4.7k", "220", "10u", "100n" into a number.
function parseEng(s) {
  if (typeof s === 'number') return s;
  const m = String(s).trim().match(/^(-?[\d.]+)\s*([GMkmuµnp]?)/);
  if (!m) return NaN;
  const mult = { G: 1e9, M: 1e6, k: 1e3, '': 1, m: 1e-3, u: 1e-6, 'µ': 1e-6, n: 1e-9, p: 1e-12 }[m[2]];
  return parseFloat(m[1]) * mult;
}
const prop = (p, k) => (p.props && p.props[k] != null ? p.props[k] : PARTS[p.type].props[k].def);
const propNum = (p, k) => parseEng(prop(p, k));

/* =====================================================================
 * ESPSIM — basic parts: breadboards, passives, switches, power sources
 * ===================================================================== */

/* ---------------- Breadboards ----------------
 * Layout (local coords, 10 units per hole):
 *   y=10, 20     top power rails  (+ red, − blue)
 *   y=50..90     rows a–e         (each column of 5 is one strip)
 *   y=120..160   rows f–j         (0.3" channel between e and f)
 *   y=190, 200   bottom power rails
 * Rail holes come in groups of 5 with a gap, like a real board.
 */
function makeBreadboard(type, name, cols) {
  const ROWS = { a: 50, b: 60, c: 70, d: 80, e: 90, f: 120, g: 130, h: 140, i: 150, j: 160 };
  const railCols = [];
  for (let c = 1; c <= cols; c++) if ((c - 1) % 6 !== 5 && c > 1 && c < cols) railCols.push(c);
  const X = c => 10 + c * 10;
  const pinsCache = [];
  for (const [r, y] of Object.entries(ROWS)) for (let c = 1; c <= cols; c++) pinsCache.push({ n: r + c, x: X(c), y, hole: true });
  for (const c of railCols) {
    pinsCache.push({ n: 'TP' + c, x: X(c), y: 10, hole: true }, { n: 'TN' + c, x: X(c), y: 20, hole: true });
    pinsCache.push({ n: 'BP' + c, x: X(c), y: 190, hole: true }, { n: 'BN' + c, x: X(c), y: 200, hole: true });
  }
  const busCache = [];
  for (let c = 1; c <= cols; c++) {
    busCache.push(['a', 'b', 'c', 'd', 'e'].map(r => r + c));
    busCache.push(['f', 'g', 'h', 'i', 'j'].map(r => r + c));
  }
  for (const pre of ['TP', 'TN', 'BP', 'BN']) busCache.push(railCols.map(c => pre + c));
  const W = X(cols) + 20, H = 210;
  defPart({
    type, name, cat: 'Basics', ref: 'BB', breadboard: true,
    desc: `${cols}-column breadboard with power rails`,
    pins: () => pinsCache,
    buses: () => busCache,
    box: () => [0, 0, W, H],
    svg: () => {
      let s = R(0, 0, W, H, '#e4e6e9', { rx: 4, stroke: '#b8bcc2' });
      s += R(4, 104, W - 8, 2, '#c9ccd1'); // centre channel
      s += L(14, 4.5, W - 14, 4.5, '#d33c3c', 0.8) + L(14, 25.5, W - 14, 25.5, '#3c6fd3', 0.8);
      s += L(14, 184.5, W - 14, 184.5, '#d33c3c', 0.8) + L(14, 205.5, W - 14, 205.5, '#3c6fd3', 0.8);
      s += T(8, 12, '+', { size: 6, fill: '#d33c3c' }) + T(8, 22, '−', { size: 6, fill: '#3c6fd3' });
      s += T(8, 192, '+', { size: 6, fill: '#d33c3c' }) + T(8, 202, '−', { size: 6, fill: '#3c6fd3' });
      for (const [r, y] of Object.entries(ROWS)) s += T(6, y + 1.6, r, { size: 4, fill: '#8a8f96' });
      for (let c = 1; c <= cols; c++) if (c === 1 || c % 5 === 0) {
        s += T(X(c), 42, c, { size: 3.6, fill: '#8a8f96' }) + T(X(c), 172, c, { size: 3.6, fill: '#8a8f96' });
      }
      // One <path> for all holes keeps the DOM small (hundreds of holes).
      let d = '';
      for (const p of pinsCache) d += `M${p.x - 1.5} ${p.y - 1.5}h3v3h-3z`;
      s += `<path d="${d}" fill="#3b3f46"/>`;
      return s;
    }
  });
}
makeBreadboard('breadboard', 'Breadboard (full)', 63);
makeBreadboard('breadboard_half', 'Breadboard (half)', 30);
makeBreadboard('breadboard_mini', 'Breadboard (mini)', 17);

/* ---------------- Resistor ---------------- */
const BAND_COLORS = ['#111', '#7a4a20', '#d22', '#f80', '#ee0', '#2a2', '#24c', '#a3c', '#888', '#fff'];
// Four-band colour code for a value in ohms.
function resistorBands(ohms) {
  if (!(ohms > 0)) return [0, 0, 0];
  let exp = Math.floor(Math.log10(ohms)) - 1;
  let sig = Math.round(ohms / Math.pow(10, exp));
  if (sig >= 100) { sig = Math.round(sig / 10); exp++; }
  return [Math.floor(sig / 10), sig % 10, Math.max(0, Math.min(9, exp))];
}
defPart({
  type: 'resistor', name: 'Resistor', cat: 'Basics', ref: 'R',
  desc: 'Limits current. Set its value in ohms.',
  kicad: { lib: 'Device', part: 'R', fp: 'Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal', pins: { A: '1', B: '2' } },
  props: { r: { label: 'Resistance', type: 'eng', def: '220', unit: 'Ω' } },
  pins: () => [{ n: 'A', x: 0, y: 0 }, { n: 'B', x: 40, y: 0 }],
  box: () => [-2, -5, 44, 10],
  svg: p => {
    const b = resistorBands(propNum(p, 'r'));
    let s = LEG(0, 0, 40, 0) + R(9, -3.6, 22, 7.2, '#d8c39a', { rx: 3.2, stroke: '#8f7c5a', sw: 0.4 });
    b.forEach((c, i) => (s += R(12.5 + i * 4, -3.6, 2.2, 7.2, BAND_COLORS[c])));
    s += R(26, -3.6, 1.6, 7.2, '#c9a53a'); // gold tolerance band
    return s + PIN(0, 0) + PIN(40, 0);
  },
  stamp(P, S) { S.r(P.n('A'), P.n('B'), Math.max(propNum(P, 'r'), 1e-3)); },
  step(P, sim) {
    const v = sim.v(P, 'A') - sim.v(P, 'B');
    P.vis.i = v / Math.max(propNum(P, 'r'), 1e-3);
    P.vis.p = v * P.vis.i;
    P.vis.v = v;
  }
});

/* ---------------- Capacitors ---------------- */
defPart({
  type: 'capacitor', name: 'Ceramic capacitor', cat: 'Basics', ref: 'C',
  desc: 'Stores charge. Non-polarised.',
  kicad: { lib: 'Device', part: 'C', fp: 'Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm', pins: { A: '1', B: '2' } },
  props: { c: { label: 'Capacitance', type: 'eng', def: '100n', unit: 'F' } },
  pins: () => [{ n: 'A', x: 0, y: 0 }, { n: 'B', x: 10, y: 0 }],
  box: () => [-4, -16, 18, 18],
  svg: p => LEG(0, 0, 3, -8) + LEG(10, 0, 7, -8) + `<ellipse cx="5" cy="-11" rx="6" ry="4.5" fill="#d8a23a" stroke="#8d6a22" stroke-width="0.5"/>` +
    T(5, -9.8, fmtEng(propNum(p, 'c')), { size: 2.8, fill: '#3b2a08' }) + PIN(0, 0) + PIN(10, 0),
  stamp(P, S, x, sim) { stampCap(P, S, P.n('A'), P.n('B'), propNum(P, 'c'), sim.dt); },
  step(P, sim) { P.st.vc = sim.v(P, 'A') - sim.v(P, 'B'); P.vis.v = P.st.vc; }
});
defPart({
  type: 'electrolytic', name: 'Electrolytic capacitor', cat: 'Basics', ref: 'C',
  desc: 'Large polarised capacitor. Long leg (+) to the higher voltage.',
  kicad: { lib: 'Device', part: 'C_Polarized', fp: 'Capacitor_THT:CP_Radial_D8.0mm_P3.50mm', pins: { P: '1', N: '2' } },
  props: { c: { label: 'Capacitance', type: 'eng', def: '100u', unit: 'F' }, vmax: { label: 'Voltage rating', type: 'eng', def: '25', unit: 'V' } },
  pins: () => [{ n: 'P', x: 0, y: 0, label: '+' }, { n: 'N', x: 10, y: 0, label: '−' }],
  box: () => [-5, -30, 20, 30],
  svg: p => LEG(0, 0, 0, -8) + LEG(10, 0, 10, -8) + R(-4, -28, 18, 20, '#1f3f8a', { rx: 2, stroke: '#0e1f47' }) +
    R(9, -28, 5, 20, '#c8d0de', { rx: 1 }) + T(5, -18, fmtEng(propNum(p, 'c')), { size: 3, fill: '#fff' }) +
    T(-2, -3, '+', { size: 4, fill: '#d33' }) + PIN(0, 0) + PIN(10, 0) + `<g class="burst" opacity="0">${T(5, -32, '✕ reversed', { size: 4, fill: '#ff5d5d' })}</g>`,
  paint(p, g, vis) { g.querySelector('.burst').setAttribute('opacity', vis.rev ? 1 : 0); },
  stamp(P, S, x, sim) { stampCap(P, S, P.n('P'), P.n('N'), propNum(P, 'c'), sim.dt); },
  step(P, sim) {
    P.st.vc = sim.v(P, 'P') - sim.v(P, 'N');
    P.vis.v = P.st.vc;
    if (P.st.vc < -1.5) P.vis.rev = true;   // reverse-biased electrolytic: warn
    if (P.st.vc > propNum(P, 'vmax')) P.vis.over = true;
  }
});

/* ---------------- LEDs ---------------- */
const LED_COLORS = {
  red: { vf: 1.9, c: '#ff3030', dim: '#6d1414' }, green: { vf: 2.1, c: '#30ff55', dim: '#14501f' },
  yellow: { vf: 2.0, c: '#ffe030', dim: '#5f5414' }, orange: { vf: 2.0, c: '#ff9430', dim: '#64391a' },
  blue: { vf: 2.9, c: '#3a8cff', dim: '#152d58' }, white: { vf: 3.0, c: '#ffffff', dim: '#6a6d72' }
};
const LED_MODELS = {};
for (const [k, v] of Object.entries(LED_COLORS)) LED_MODELS[k] = diodeModel(v.vf, 2);

defPart({
  type: 'led', name: 'LED', cat: 'Basics', ref: 'D',
  desc: 'Light-emitting diode. Long leg = anode (+). Needs a resistor.',
  kicad: { lib: 'Device', part: 'LED', fp: 'LED_THT:LED_D5.0mm', pins: { K: '1', A: '2' } },
  props: { color: { label: 'Colour', type: 'select', def: 'red', options: Object.keys(LED_COLORS) } },
  pins: () => [{ n: 'A', x: 0, y: 0, label: 'Anode +' }, { n: 'K', x: 10, y: 0, label: 'Cathode −' }],
  nonlinear: true,
  box: () => [-5, -30, 20, 30],
  svg: p => {
    const col = LED_COLORS[prop(p, 'color')] || LED_COLORS.red;
    return LEG(0, 0, 0, -12) + LEG(10, 0, 10, -10) + L(0, -12, 2, -14, '#a9adb3', 1.1) +
      `<circle class="halo" cx="5" cy="-21" r="13" fill="${col.c}" opacity="0"/>` +
      `<path d="M -1 -12 L -1 -22 A 6 6 0 0 1 11 -22 L 11 -12 Z" fill="${col.dim}" stroke="rgba(0,0,0,.45)" stroke-width="0.5" class="body"/>` +
      R(-2, -13, 14, 2.2, col.dim, { rx: 0.6 }) +
      `<path class="lit" d="M -1 -12 L -1 -22 A 6 6 0 0 1 11 -22 L 11 -12 Z" fill="${col.c}" opacity="0"/>` +
      `<ellipse cx="2.5" cy="-23" rx="1.5" ry="3" fill="#fff" opacity="0.35"/>` +
      `<g class="dead" opacity="0">${T(5, -32, '✕ burnt out', { size: 4, fill: '#ff5d5d' })}</g>` +
      PIN(0, 0) + PIN(10, 0);
  },
  paint(p, g, vis) {
    const b = vis.dead ? 0 : Math.max(0, Math.min(1, (vis.b || 0)));
    g.querySelector('.lit').setAttribute('opacity', b.toFixed(3));
    g.querySelector('.halo').setAttribute('opacity', (b * 0.35).toFixed(3));
    g.querySelector('.dead').setAttribute('opacity', vis.dead ? 1 : 0);
  },
  stamp(P, S, x) {
    if (P.st.dead) return; // a burnt-out LED is an open circuit
    stampDiode(P, S, x, P.n('A'), P.n('K'), LED_MODELS[prop(P, 'color')] || LED_MODELS.red);
  },
  step(P, sim, dt) {
    const i = P.st.dead ? 0 : diodeCurrent(P, sim, 'A', 'K', LED_MODELS[prop(P, 'color')] || LED_MODELS.red);
    // Visible brightness: rises steeply to 10 mA, saturates by ~20 mA.
    P.st.avgI = ema(P.st.avgI || 0, Math.max(0, i), dt, 0.03);
    P.vis.i = P.st.avgI;
    P.vis.b = Math.min(1, Math.pow(P.st.avgI / 0.012, 0.6));
    // Sustained current far above the 20 mA rating destroys the LED.
    if (P.st.avgI > 0.1) { P.st.dead = true; P.vis.dead = true; }
  },
  input(P, k) { if (k === 'repair') { P.st.dead = false; P.vis.dead = false; } }
});

defPart({
  type: 'rgb_led', name: 'RGB LED (common cathode)', cat: 'Basics', ref: 'D',
  desc: 'Three LEDs in one. Longest leg is the shared cathode.',
  kicad: { lib: 'Device', part: 'LED_RGBC', fp: 'LED_THT:LED_D5.0mm-4_RGB', pins: { R: '1', K: '2', G: '3', B: '4' } },
  pins: () => [{ n: 'R', x: 0, y: 0 }, { n: 'K', x: 10, y: 0, label: 'Common −' }, { n: 'G', x: 20, y: 0 }, { n: 'B', x: 30, y: 0 }],
  nonlinear: true,
  box: () => [-4, -32, 38, 32],
  svg: () => {
    let s = '';
    for (const [x, h] of [[0, 12], [10, 8], [20, 12], [30, 12]]) s += LEG(x, 0, x, -h);
    s += `<circle class="halo" cx="15" cy="-22" r="16" fill="#fff" opacity="0"/>`;
    s += `<path d="M 6 -12 L 6 -24 A 9 9 0 0 1 24 -24 L 24 -12 Z" fill="#cfd3d8" opacity="0.9" class="lit" stroke="rgba(0,0,0,.4)" stroke-width="0.5"/>`;
    s += R(4, -13, 22, 2.4, '#b6bbc2', { rx: 0.6 });
    for (const [x, n] of [[0, 'R'], [10, '−'], [20, 'G'], [30, 'B']]) s += T(x, -14, n, { size: 3, fill: '#999' }) + PIN(x, 0);
    return s;
  },
  paint(p, g, vis) {
    const c = [vis.r || 0, vis.g || 0, vis.b || 0].map(v => Math.round(60 + Math.min(1, v) * 195));
    const any = Math.max(vis.r || 0, vis.g || 0, vis.b || 0);
    const col = any > 0.02 ? `rgb(${c[0]},${c[1]},${c[2]})` : '#cfd3d8';
    g.querySelector('.lit').setAttribute('fill', col);
    g.querySelector('.halo').setAttribute('fill', col);
    g.querySelector('.halo').setAttribute('opacity', (Math.min(1, any) * 0.4).toFixed(3));
  },
  stamp(P, S, x) {
    stampDiode(P, S, x, P.n('R'), P.n('K'), LED_MODELS.red, 'vr');
    stampDiode(P, S, x, P.n('G'), P.n('K'), LED_MODELS.green, 'vg');
    stampDiode(P, S, x, P.n('B'), P.n('K'), LED_MODELS.blue, 'vb');
  },
  step(P, sim, dt) {
    for (const [pin, k, m] of [['R', 'r', 'red'], ['G', 'g', 'green'], ['B', 'b', 'blue']]) {
      const i = diodeCurrent(P, sim, pin, 'K', LED_MODELS[m]);
      P.st[k] = ema(P.st[k] || 0, Math.max(0, i), dt, 0.03);
      P.vis[k] = Math.min(1, Math.pow(P.st[k] / 0.012, 0.6));
    }
  }
});

/* ---------------- Lamp (filament bulb) ---------------- */
defPart({
  type: 'lamp', name: 'Filament lamp', cat: 'Basics', ref: 'LA',
  desc: 'Incandescent bulb. Glows with power.',
  kicad: { lib: 'Device', part: 'Lamp', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical', pins: { A: '1', B: '2' } },
  props: { v: { label: 'Rated voltage', type: 'eng', def: '12', unit: 'V' }, w: { label: 'Rated power', type: 'eng', def: '3', unit: 'W' } },
  pins: () => [{ n: 'A', x: 0, y: 0 }, { n: 'B', x: 20, y: 0 }],
  box: () => [-8, -40, 36, 40],
  svg: p => LEG(0, 0, 6, -12) + LEG(20, 0, 14, -12) + R(4, -14, 12, 6, '#9aa0a8', { rx: 1 }) +
    `<circle class="halo" cx="10" cy="-26" r="18" fill="#ffd36a" opacity="0"/>` +
    `<circle cx="10" cy="-25" r="11" fill="#e6edf3" opacity="0.6" stroke="#b5bcc4" stroke-width="0.6"/>` +
    `<path class="fil" d="M6 -20 q2 -8 4 0 q2 -8 4 0" fill="none" stroke="#6b5530" stroke-width="0.8"/>` +
    T(10, -10.5, fmtEng(propNum(p, 'v'), 'V'), { size: 3, fill: '#222' }) + PIN(0, 0) + PIN(20, 0),
  paint(p, g, vis) {
    const b = Math.min(1, vis.b || 0);
    g.querySelector('.halo').setAttribute('opacity', (b * 0.55).toFixed(3));
    g.querySelector('.fil').setAttribute('stroke', b > 0.05 ? `rgb(255,${180 + 75 * b | 0},${90 * b | 0})` : '#6b5530');
  },
  stamp(P, S) {
    const v = propNum(P, 'v'), w = propNum(P, 'w');
    S.r(P.n('A'), P.n('B'), (v * v) / w);
  },
  step(P, sim, dt) {
    const v = sim.v(P, 'A') - sim.v(P, 'B'), vr = propNum(P, 'v'), w = propNum(P, 'w');
    const pw = (v * v) / ((vr * vr) / w);
    P.vis.i = v / ((vr * vr) / w);
    P.st.b = ema(P.st.b || 0, Math.pow(Math.min(1.5, pw / w), 1.4), dt, 0.08);
    P.vis.b = P.st.b;
  }
});

/* ---------------- Diodes ---------------- */
function defDiode(type, name, model, desc, kpart, fp, opts = {}) {
  defPart({
    type, name, cat: 'Semiconductors', ref: 'D', desc,
    kicad: { lib: 'Device', part: kpart, fp, pins: { K: '1', A: '2' } },
    props: opts.props || {},
    pins: () => [{ n: 'A', x: 0, y: 0, label: 'Anode' }, { n: 'K', x: 40, y: 0, label: 'Cathode (band)' }],
    nonlinear: true,
    box: () => [-2, -5, 44, 10],
    svg: p => LEG(0, 0, 40, 0) + R(11, -3.5, 18, 7, opts.body || '#1b1b1b', { rx: 1.5 }) + R(24, -3.5, 2.5, 7, '#c9ccd1') +
      T(18, 1.2, opts.label ? opts.label(p) : name.split(' ')[0], { size: 2.6, fill: '#c8c8c8' }) + PIN(0, 0) + PIN(40, 0),
    stamp(P, S, x) { stampDiode(P, S, x, P.n('A'), P.n('K'), opts.model ? opts.model(P) : model); },
    step(P, sim) { P.vis.i = diodeCurrent(P, sim, 'A', 'K', opts.model ? opts.model(P) : model); }
  });
}
defDiode('diode', '1N4007 diode', diodeModel(0.75, 1.8), 'Rectifier diode, 1 A.', 'D', 'Diode_THT:D_DO-41_SOD81_P10.16mm_Horizontal');
defDiode('diode_1n4148', '1N4148 diode', diodeModel(0.7, 1.8), 'Small-signal switching diode.', 'D', 'Diode_THT:D_DO-35_SOD27_P7.62mm_Horizontal', { body: '#c74f2b' });
defDiode('zener', 'Zener diode', null, 'Breaks down in reverse at Vz. 1N4733A = 5.1 V.', 'D_Zener', 'Diode_THT:D_DO-41_SOD81_P10.16mm_Horizontal', {
  props: { vz: { label: 'Zener voltage', type: 'eng', def: '5.1', unit: 'V' } },
  body: '#2d4f8a',
  label: p => fmtEng(propNum(p, 'vz'), 'V'),
  model: P => { const vz = propNum(P, 'vz'); P.st.zm = P.st.zm && P.st.zm.bv === vz ? P.st.zm : Object.assign(diodeModel(0.75, 1.8), { bv: vz }); return P.st.zm; }
});

/* ---------------- Switches & buttons ---------------- */
defPart({
  type: 'button', name: 'Pushbutton', cat: 'Inputs', ref: 'SW', interact: 'press',
  desc: 'Tactile switch. Straddle the centre channel. Click and hold to press.',
  kicad: { lib: 'Switch', part: 'SW_Push', fp: 'Button_Switch_THT:SW_PUSH_6mm', pins: { '1a': '1', '2a': '2', '1b': '3', '2b': '4' } },
  props: { color: { label: 'Cap colour', type: 'select', def: 'red', options: ['red', 'blue', 'green', 'yellow', 'black', 'white'] } },
  pins: () => [{ n: '1a', x: 0, y: 0 }, { n: '2a', x: 20, y: 0 }, { n: '1b', x: 0, y: 30 }, { n: '2b', x: 20, y: 30 }],
  buses: () => [['1a', '1b'], ['2a', '2b']],
  box: () => [-4, -2, 28, 34],
  svg: p => {
    const cap = { red: '#d33', blue: '#2f6fe0', green: '#2a9d4b', yellow: '#e6c22a', black: '#222', white: '#eee' }[prop(p, 'color')];
    return R(-3, 3, 26, 24, '#2b2d31', { rx: 2 }) + LEG(0, 0, 0, 3) + LEG(20, 0, 20, 3) + LEG(0, 27, 0, 30) + LEG(20, 27, 20, 30) +
      `<circle class="cap" cx="10" cy="15" r="8" fill="${cap}" stroke="rgba(0,0,0,.5)" stroke-width="0.6"/>` +
      PIN(0, 0) + PIN(20, 0) + PIN(0, 30) + PIN(20, 30);
  },
  paint(p, g, vis) { g.querySelector('.cap').setAttribute('r', vis.on ? 6.5 : 8); },
  stamp(P, S) { if (P.st.on) S.r(P.n('1a'), P.n('2a'), 0.05); },
  step(P) { P.vis.on = !!P.st.on; },
  input(P, k, v) { if (k === 'press') P.st.on = !!v; }
});
defPart({
  type: 'button2', name: 'Pushbutton (2-pin)', cat: 'Inputs', ref: 'SW', interact: 'press',
  desc: 'Simple two-leg push switch.',
  kicad: { lib: 'Switch', part: 'SW_Push', fp: 'Button_Switch_THT:SW_PUSH_6mm', pins: { A: '1', B: '2' } },
  pins: () => [{ n: 'A', x: 0, y: 0 }, { n: 'B', x: 20, y: 0 }],
  box: () => [-4, -22, 28, 22],
  svg: () => R(-3, -20, 26, 17, '#2b2d31', { rx: 2 }) + LEG(0, 0, 0, -3) + LEG(20, 0, 20, -3) +
    `<circle class="cap" cx="10" cy="-11.5" r="6" fill="#d33" stroke="rgba(0,0,0,.5)" stroke-width="0.6"/>` + PIN(0, 0) + PIN(20, 0),
  paint(p, g, vis) { g.querySelector('.cap').setAttribute('r', vis.on ? 4.8 : 6); },
  stamp(P, S) { if (P.st.on) S.r(P.n('A'), P.n('B'), 0.05); },
  step(P) { P.vis.on = !!P.st.on; },
  input(P, k, v) { if (k === 'press') P.st.on = !!v; }
});
defPart({
  type: 'slide_switch', name: 'Slide switch (SPDT)', cat: 'Inputs', ref: 'SW', interact: 'toggle',
  desc: 'Middle pin connects to the left or right pin. Click to slide.',
  kicad: { lib: 'Switch', part: 'SW_SPDT', fp: 'Button_Switch_THT:SW_Slide_1P2T_CK_OS102011MS2Q', pins: { L: '1', C: '2', R: '3' } },
  pins: () => [{ n: 'L', x: 0, y: 0 }, { n: 'C', x: 10, y: 0, label: 'Common' }, { n: 'R', x: 20, y: 0 }],
  box: () => [-5, -16, 30, 16],
  svg: () => R(-4, -14, 28, 11, '#3a3d43', { rx: 1.5 }) + R(-1, -12, 22, 7, '#1d1f23', { rx: 1 }) +
    `<rect class="knob" x="1" y="-12.5" width="8" height="8" rx="1" fill="#d7dade"/>` +
    LEG(0, 0, 0, -3) + LEG(10, 0, 10, -3) + LEG(20, 0, 20, -3) + PIN(0, 0) + PIN(10, 0) + PIN(20, 0),
  paint(p, g, vis) { g.querySelector('.knob').setAttribute('x', vis.right ? 11 : 1); },
  stamp(P, S) { S.r(P.n('C'), P.n(P.st.right ? 'R' : 'L'), 0.05); },
  step(P) { P.vis.right = !!P.st.right; },
  input(P, k, v) { if (k === 'toggle') P.st.right = !P.st.right; if (k === 'set') P.st.right = !!v; }
});
defPart({
  type: 'dip_switch', name: 'DIP switch (8-way)', cat: 'Inputs', ref: 'SW',
  desc: 'Eight independent switches. Straddle the channel. Click a lever.',
  kicad: { lib: 'Switch', part: 'SW_DIP_x08', fp: 'Button_Switch_THT:SW_DIP_SPSTx08_Slide_9.78x22.5mm_W7.62mm_P2.54mm', pins: {} },
  pins: () => { const a = []; for (let i = 1; i <= 8; i++) { a.push({ n: 'A' + i, x: (i - 1) * 10, y: 30 }, { n: 'B' + i, x: (i - 1) * 10, y: 0 }); } return a; },
  box: () => [-5, -1, 80, 32],
  svg: () => {
    let s = R(-4, 4, 78, 22, '#c2272d', { rx: 1.5 });
    for (let i = 0; i < 8; i++) {
      s += R(i * 10 - 2.5, 8, 5, 14, '#5a1013', { rx: 0.6 }) + `<rect class="lv lv${i}" data-k="sw${i}" x="${i * 10 - 2}" y="16" width="4" height="5" fill="#f2f2f2"/>`;
      s += T(i * 10, 24.6, i + 1, { size: 2.6, fill: '#fff' }) + LEG(i * 10, 0, i * 10, 4) + LEG(i * 10, 26, i * 10, 30) + PIN(i * 10, 0) + PIN(i * 10, 30);
    }
    return s + T(-1, 7, 'ON', { size: 2.6, fill: '#fff', anchor: 'start' });
  },
  hitKey(lx, ly) { if (ly > 6 && ly < 24) { const i = Math.round(lx / 10); if (i >= 0 && i < 8) return 'sw' + i; } return null; },
  paint(p, g, vis) { for (let i = 0; i < 8; i++) g.querySelector('.lv' + i).setAttribute('y', vis['sw' + i] ? 9 : 16); },
  stamp(P, S) { for (let i = 0; i < 8; i++) if (P.st['sw' + i]) S.r(P.n('A' + (i + 1)), P.n('B' + (i + 1)), 0.05); },
  step(P) { for (let i = 0; i < 8; i++) P.vis['sw' + i] = !!P.st['sw' + i]; },
  input(P, k) { if (/^sw\d$/.test(k)) P.st[k] = !P.st[k]; }
});

/* ---------------- Potentiometer, LDR, thermistor ---------------- */
defPart({
  type: 'pot', name: 'Potentiometer', cat: 'Inputs', ref: 'RV',
  desc: 'Variable resistor. Middle pin is the wiper. Drag the knob slider.',
  kicad: { lib: 'Device', part: 'R_Potentiometer', fp: 'Potentiometer_THT:Potentiometer_Bourns_3386P_Vertical', pins: { L: '1', W: '2', R: '3' } },
  props: { r: { label: 'Total resistance', type: 'eng', def: '10k', unit: 'Ω' } },
  controls: () => [{ key: 'pos', label: 'Wiper', min: 0, max: 1, step: 0.001, def: 0.5 }],
  pins: () => [{ n: 'L', x: 0, y: 0 }, { n: 'W', x: 10, y: 0, label: 'Wiper' }, { n: 'R', x: 20, y: 0 }],
  box: () => [-6, -30, 32, 30],
  svg: p => R(-5, -26, 30, 22, '#2b5fb0', { rx: 2 }) + `<circle cx="10" cy="-15" r="8.5" fill="#d8dadf" stroke="#888" stroke-width="0.5"/>` +
    `<line class="ptr" x1="10" y1="-15" x2="10" y2="-22" stroke="#333" stroke-width="1.4" stroke-linecap="round"/>` +
    T(10, -1.8, fmtEng(propNum(p, 'r')), { size: 2.6, fill: '#fff' }) +
    LEG(0, 0, 0, -4) + LEG(10, 0, 10, -4) + LEG(20, 0, 20, -4) + PIN(0, 0) + PIN(10, 0) + PIN(20, 0),
  paint(p, g, vis) {
    const pos = vis.pos != null ? vis.pos : 0.5, a = (-135 + 270 * pos) * Math.PI / 180;
    const l = g.querySelector('.ptr');
    l.setAttribute('x2', (10 + 7 * Math.sin(a)).toFixed(2)); l.setAttribute('y2', (-15 - 7 * Math.cos(a)).toFixed(2));
  },
  stamp(P, S) {
    const r = propNum(P, 'r'), pos = P.st.pos != null ? P.st.pos : 0.5;
    S.r(P.n('L'), P.n('W'), Math.max(r * pos, 0.5));
    S.r(P.n('W'), P.n('R'), Math.max(r * (1 - pos), 0.5));
  },
  step(P) { P.vis.pos = P.st.pos != null ? P.st.pos : 0.5; },
  input(P, k, v) { if (k === 'pos') P.st.pos = +v; }
});
defPart({
  type: 'slide_pot', name: 'Slide potentiometer', cat: 'Inputs', ref: 'RV',
  desc: 'Linear fader, 10 kΩ.',
  kicad: { lib: 'Device', part: 'R_Potentiometer', fp: 'Potentiometer_THT:Potentiometer_Bourns_PTV09A-1_Single_Vertical', pins: { L: '1', W: '2', R: '3' } },
  props: { r: { label: 'Total resistance', type: 'eng', def: '10k', unit: 'Ω' } },
  controls: () => [{ key: 'pos', label: 'Position', min: 0, max: 1, step: 0.001, def: 0.5 }],
  pins: () => [{ n: 'L', x: 0, y: 0 }, { n: 'W', x: 30, y: 0, label: 'Wiper' }, { n: 'R', x: 60, y: 0 }],
  box: () => [-5, -22, 70, 22],
  svg: () => R(-4, -20, 68, 16, '#24262b', { rx: 2 }) + R(4, -13, 52, 2, '#555') + `<rect class="k" x="27" y="-19" width="6" height="14" rx="1" fill="#e3e5e8"/>` +
    LEG(0, 0, 0, -4) + LEG(30, 0, 30, -4) + LEG(60, 0, 60, -4) + PIN(0, 0) + PIN(30, 0) + PIN(60, 0),
  paint(p, g, vis) { g.querySelector('.k').setAttribute('x', (1 + 52 * (vis.pos != null ? vis.pos : 0.5)).toFixed(1)); },
  stamp(P, S) { const r = propNum(P, 'r'), pos = P.st.pos != null ? P.st.pos : 0.5; S.r(P.n('L'), P.n('W'), Math.max(r * pos, 0.5)); S.r(P.n('W'), P.n('R'), Math.max(r * (1 - pos), 0.5)); },
  step(P) { P.vis.pos = P.st.pos != null ? P.st.pos : 0.5; },
  input(P, k, v) { if (k === 'pos') P.st.pos = +v; }
});
defPart({
  type: 'ldr', name: 'Photoresistor (LDR)', cat: 'Sensors', ref: 'R',
  desc: 'Resistance falls as light rises (~1 MΩ dark, ~1 kΩ bright).',
  kicad: { lib: 'Sensor_Optical', part: 'LDR07', fp: 'OptoDevice:R_LDR_5.1x4.3mm_P3.4mm_Vertical', pins: { A: '1', B: '2' } },
  controls: () => [{ key: 'lux', label: 'Light (lux)', min: 0, max: 1000, step: 1, def: 300 }],
  pins: () => [{ n: 'A', x: 0, y: 0 }, { n: 'B', x: 10, y: 0 }],
  box: () => [-5, -22, 20, 22],
  svg: () => LEG(0, 0, 1, -8) + LEG(10, 0, 9, -8) + `<circle cx="5" cy="-14" r="7" fill="#e7d9b5" stroke="#9a8a62" stroke-width="0.5"/>` +
    `<path d="M0 -17 h3 v3 h4 v-3 h3 M0 -11 h3 v-3" fill="none" stroke="#c0392b" stroke-width="0.8"/>` + PIN(0, 0) + PIN(10, 0),
  stamp(P, S) {
    const lux = P.st.lux != null ? P.st.lux : 300;
    // Typical GL5528 curve: R ≈ 10 kΩ at 10 lux, slope γ ≈ 0.7.
    const r = Math.min(1e6, 10e3 * Math.pow(Math.max(lux, 0.01) / 10, -0.7));
    S.r(P.n('A'), P.n('B'), Math.max(r, 200));
  },
  input(P, k, v) { if (k === 'lux') P.st.lux = +v; }
});
defPart({
  type: 'ntc', name: 'Thermistor (NTC 10k)', cat: 'Sensors', ref: 'TH',
  desc: '10 kΩ at 25 °C, β = 3950.',
  kicad: { lib: 'Device', part: 'Thermistor_NTC', fp: 'Resistor_THT:R_Axial_DIN0204_L3.6mm_D1.6mm_P5.08mm_Vertical', pins: { A: '1', B: '2' } },
  controls: () => [{ key: 't', label: 'Temperature (°C)', min: -20, max: 100, step: 0.5, def: 25 }],
  pins: () => [{ n: 'A', x: 0, y: 0 }, { n: 'B', x: 10, y: 0 }],
  box: () => [-4, -16, 18, 16],
  svg: () => LEG(0, 0, 3, -8) + LEG(10, 0, 7, -8) + `<ellipse cx="5" cy="-11" rx="5" ry="4.5" fill="#222"/>` + T(5, -10, 'NTC', { size: 2.4 }) + PIN(0, 0) + PIN(10, 0),
  stamp(P, S) {
    const t = (P.st.t != null ? P.st.t : 25) + 273.15;
    S.r(P.n('A'), P.n('B'), 10e3 * Math.exp(3950 * (1 / t - 1 / 298.15)));
  },
  input(P, k, v) { if (k === 't') P.st.t = +v; }
});
defPart({
  type: 'touch_pad', name: 'Touch pad', cat: 'Inputs', ref: 'TP', interact: 'press',
  desc: 'Copper pad for ESP32 touchRead(). Hold to touch.',
  kicad: { lib: 'Connector', part: 'TestPoint', fp: 'TestPoint:TestPoint_Pad_D4.0mm', pins: { P: '1' } },
  pins: () => [{ n: 'P', x: 0, y: 0 }],
  box: () => [-12, -26, 24, 26],
  svg: () => LEG(0, 0, 0, -6) + `<circle class="pad" cx="0" cy="-15" r="10" fill="#c98a3c" stroke="#7a5320" stroke-width="0.8"/>` + PIN(0, 0),
  paint(p, g, vis) { g.querySelector('.pad').setAttribute('fill', vis.on ? '#f0b563' : '#c98a3c'); },
  // Touching adds your body's capacitance; we model it as ~100 kΩ to ground so it also works on non-touch pins.
  stamp(P, S) { if (P.st.on) S.r(P.n('P'), -1, 1e5); },
  step(P) { P.vis.on = !!P.st.on; },
  input(P, k, v) { if (k === 'press') P.st.on = !!v; }
});

/* ---------------- Power sources ---------------- */
// A source drawn as a body with red (+) and black (−) leads ending on the grid.
function defSource(type, name, desc, o) {
  defPart({
    type, name, cat: 'Power', ref: o.ref || 'BT', desc,
    kicad: o.kicad || { lib: 'Device', part: 'Battery', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical', pins: { P: '1', N: '2' } },
    props: o.props || {},
    controls: o.controls,
    pins: () => [{ n: 'P', x: 0, y: 0, label: '+' }, { n: 'N', x: 10, y: 0, label: '−', gnd: true }],
    box: () => o.box,
    svg: p => L(0, 0, o.lead[0], o.lead[1], '#d33', 1.6) + L(10, 0, o.lead[2], o.lead[3], '#222', 1.6) + o.body(p) + PIN(0, 0) + PIN(10, 0),
    stamp(P, S, x, sim) { if (P.st.off) return; S.v(P.n('P'), P.n('N'), o.v(P, sim), o.r ? o.r(P) : 0.05); },
    step(P, sim) {
      const v = sim.v(P, 'P') - sim.v(P, 'N'), r = o.r ? o.r(P) : 0.05;
      P.vis.i = (o.v(P, sim) - v) / r; P.vis.v = v;
      if (o.step) o.step(P, sim);
    },
    input: o.input,
    interact: o.interact
  });
}
defSource('battery_9v', '9 V battery', 'PP3 battery.', {
  v: () => 9, r: () => 1.5, box: [-10, -66, 40, 66], lead: [0, -20, 10, -20],
  body: () => R(-8, -64, 26, 44, '#2a2a2a', { rx: 2 }) + R(-8, -64, 26, 14, '#c9a33a', { rx: 2 }) + T(5, -36, '9V', { size: 7, weight: 700 })
});
defSource('battery_aa4', 'Battery pack (4×AA)', '6 V from four AA cells.', {
  props: { cells: { label: 'Cells', type: 'select', def: '4', options: ['2', '3', '4', '6'] } },
  v: P => 1.5 * +prop(P, 'cells'), r: P => 0.15 * +prop(P, 'cells'), box: [-10, -70, 60, 70], lead: [0, -20, 10, -20],
  body: p => R(-8, -68, 56, 48, '#222', { rx: 2 }) + [0, 1, 2, 3].map(i => R(-5 + i * 13, -64, 11, 40, '#d1a02c', { rx: 1.5 })).join('') + T(20, -14, `${prop(p, 'cells')}×AA  ${1.5 * prop(p, 'cells')}V`, { size: 4 })
});
defSource('coin_cell', 'Coin cell (CR2032)', '3 V lithium coin cell.', {
  v: () => 3, r: () => 15, box: [-12, -40, 34, 40], lead: [0, -12, 10, -12],
  body: () => `<circle cx="5" cy="-24" r="14" fill="#c8ccd2" stroke="#8b9097"/>` + T(5, -22, 'CR2032', { size: 3.6, fill: '#333' })
});
defSource('cell_18650', '18650 Li-ion cell', '3.7 V nominal (4.2 V full). Set charge in the inspector.', {
  props: { soc: { label: 'Charge %', type: 'eng', def: '80' } },
  v: P => 3.0 + 1.2 * Math.max(0, Math.min(100, propNum(P, 'soc'))) / 100, r: () => 0.05, box: [-10, -40, 90, 40], lead: [0, -14, 10, -14],
  body: p => R(-8, -36, 84, 22, '#2e6b3f', { rx: 4 }) + R(72, -32, 5, 14, '#bbb') + T(34, -22, `18650  ${(3 + 1.2 * propNum(p, 'soc') / 100).toFixed(2)}V`, { size: 4.4 })
});
defSource('lipo', 'LiPo battery pack', '1S–4S lithium-polymer pack (3.7 V per cell).', {
  props: { cells: { label: 'Cells (S)', type: 'select', def: '2', options: ['1', '2', '3', '4'] }, cellv: { label: 'Cell voltage', type: 'eng', def: '3.9', unit: 'V' } },
  v: P => +prop(P, 'cells') * propNum(P, 'cellv'), r: P => 0.02 * +prop(P, 'cells'), box: [-10, -50, 80, 50], lead: [0, -16, 10, -16],
  body: p => R(-8, -48, 76, 32, '#cfd3d8', { rx: 3 }) + R(-8, -48, 76, 9, '#2f5fa0', { rx: 3 }) + T(30, -26, `${prop(p, 'cells')}S LiPo ${(+prop(p, 'cells') * propNum(p, 'cellv')).toFixed(1)}V`, { size: 4.6, fill: '#222' })
});
defSource('dc_supply', 'Bench power supply', 'Adjustable DC supply with on/off switch. Click to toggle output.', {
  ref: 'PS', interact: 'toggle',
  props: { v: { label: 'Voltage', type: 'eng', def: '5', unit: 'V' } },
  v: P => propNum(P, 'v'), r: () => 0.02, box: [-20, -60, 60, 60], lead: [0, -12, 10, -12],
  input(P, k) { if (k === 'toggle') P.st.off = !P.st.off; },
  body: p => R(-18, -58, 56, 46, '#2b2f36', { rx: 3, stroke: '#111' }) + R(-12, -52, 44, 16, '#0b1a10', { rx: 1 }) +
    `<text class="disp" x="10" y="-40" font-size="9" fill="#4dff7c" text-anchor="middle" font-family="ui-monospace,monospace">${propNum(p, 'v').toFixed(2)}V</text>` +
    C(-2, -22, 4, '#d33') + C(22, -22, 4, '#222', { stroke: '#666' }) + T(10, -24, 'OUT', { size: 3.4, fill: '#aaa' })
});
defSource('adapter_12v', '12 V wall adapter', 'DC barrel adapter output.', {
  props: { v: { label: 'Voltage', type: 'select', def: '12', options: ['5', '9', '12', '24'] } },
  v: P => +prop(P, 'v'), r: () => 0.3, box: [-14, -60, 40, 60], lead: [0, -18, 10, -18],
  body: p => R(-12, -58, 34, 30, '#1e1e1e', { rx: 3 }) + T(5, -40, `${prop(p, 'v')}V DC`, { size: 5 })
});
defSource('usb_c', 'USB-C breakout', '5 V from USB (VBUS / GND).', {
  ref: 'J', kicad: { lib: 'Connector', part: 'USB_C_Receptacle_PowerOnly_6P', fp: 'Connector_USB:USB_C_Receptacle_GCT_USB4125-xx-x_6P_TopMnt_Horizontal', pins: { P: 'A9', N: 'A12' } },
  v: () => 5, r: () => 0.1, box: [-8, -34, 26, 34], lead: [0, -4, 10, -4],
  body: () => R(-6, -32, 22, 28, '#1f5a9c', { rx: 2 }) + R(-1, -32, 12, 6, '#c8ccd2', { rx: 2 }) + T(5, -14, 'USB-C', { size: 3.6 }) + T(0, -6, 'V', { size: 3 }) + T(10, -6, 'G', { size: 3 })
});

/* AC source: sine wave, used for transformer / rectifier labs. */
defPart({
  type: 'ac_source', name: 'AC source', cat: 'Power', ref: 'V',
  desc: 'Sine-wave supply. Set RMS voltage and frequency (e.g. 230 V 50 Hz mains).',
  kicad: { lib: 'Simulation_SPICE', part: 'VSIN', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical', pins: { P: '1', N: '2' } },
  props: { vrms: { label: 'Voltage (RMS)', type: 'eng', def: '230', unit: 'V' }, f: { label: 'Frequency', type: 'eng', def: '50', unit: 'Hz' } },
  pins: () => [{ n: 'P', x: 0, y: 0, label: 'L' }, { n: 'N', x: 20, y: 0, label: 'N', gnd: true }],
  box: () => [-12, -46, 44, 46],
  svg: p => L(0, 0, 0, -12, '#8a5a2b', 1.6) + L(20, 0, 20, -12, '#3c6fd3', 1.6) + `<circle cx="10" cy="-28" r="16" fill="#2b2f36" stroke="#111"/>` +
    `<path d="M0 -28 q5 -10 10 0 t10 0" fill="none" stroke="#f5b041" stroke-width="1.4"/>` + T(10, -15, `${fmtEng(propNum(p, 'vrms'), 'V')} ${fmtEng(propNum(p, 'f'), 'Hz')}`, { size: 3.2 }) + PIN(0, 0) + PIN(20, 0),
  stamp(P, S, x, sim) {
    const v = Math.SQRT2 * propNum(P, 'vrms') * Math.sin(2 * Math.PI * propNum(P, 'f') * sim.t);
    S.v(P.n('P'), P.n('N'), v, 0.05);
  },
  step(P, sim) { P.vis.v = sim.v(P, 'P') - sim.v(P, 'N'); }
});

/* Clock / square-wave generator (a basic signal source). */
defPart({
  type: 'clock', name: 'Clock', cat: 'Basics', ref: 'G',
  desc: 'Square-wave generator. OUT swings between GND and the set voltage.',
  kicad: { lib: 'Oscillator', part: 'ACO-xxxMHz', fp: 'Oscillator:Oscillator_DIP-8', pins: { OUT: '8', GND: '4' } },
  props: { f: { label: 'Frequency', type: 'eng', def: '2', unit: 'Hz' }, v: { label: 'High level', type: 'eng', def: '5', unit: 'V' }, duty: { label: 'Duty %', type: 'eng', def: '50' } },
  pins: () => [{ n: 'OUT', x: 0, y: 0 }, { n: 'GND', x: 10, y: 0, gnd: true }],
  box: () => [-8, -30, 26, 30],
  svg: p => R(-6, -28, 22, 24, '#2b2f36', { rx: 2, stroke: '#111' }) + `<path d="M-2 -12 h4 v-8 h4 v8 h4 v-8 h4" fill="none" stroke="#5ad1ff" stroke-width="1"/>` +
    `<circle class="dot" cx="13" cy="-24" r="1.6" fill="#333"/>` + T(5, -6, fmtEng(propNum(p, 'f'), 'Hz'), { size: 3.2 }) +
    LEG(0, -4, 0, 0) + LEG(10, -4, 10, 0) + PIN(0, 0) + PIN(10, 0),
  paint(p, g, vis) { g.querySelector('.dot').setAttribute('fill', vis.hi ? '#5ad1ff' : '#333'); },
  stamp(P, S, x, sim) {
    const f = propNum(P, 'f'), duty = propNum(P, 'duty') / 100;
    const hi = ((sim.t * f) % 1) < duty;
    S.v(P.n('OUT'), P.n('GND'), hi ? propNum(P, 'v') : 0, 10);
  },
  step(P, sim) { P.vis.hi = ((sim.t * propNum(P, 'f')) % 1) < propNum(P, 'duty') / 100; }
});

/* A free text note on the canvas (Tinkercad-style annotation). */
defPart({
  type: 'note', name: 'Note', cat: 'Basics', ref: 'NOTE', noElectrical: true,
  desc: 'A text note for your circuit.',
  props: { text: { label: 'Text', type: 'text', def: 'Note' } },
  pins: () => [],
  box: p => [0, 0, Math.max(40, String(prop(p, 'text')).length * 3.4 + 10), 16],
  svg: p => R(0, 0, Math.max(40, String(prop(p, 'text')).length * 3.4 + 10), 16, '#2b3240', { rx: 2, stroke: '#4a5568' }) +
    T(5, 10.5, prop(p, 'text'), { size: 5.4, anchor: 'start', fill: '#e6e9ee' })
});

/* =====================================================================
 * ESPSIM — microcontroller boards
 * ---------------------------------------------------------------------
 * Each board is drawn lying flat with its USB port on the left and its
 * two header rows running left→right, so it can straddle a breadboard
 * the same way the real board does (each pin lands in its own column).
 *
 * board spec (def.mcu):
 *   family     – 'esp32' | 'avr' | 'rp2040' | 'stm32' (selects quirks)
 *   vcc        – logic voltage (3.3 or 5)
 *   adcBits    – default analogRead() resolution
 *   pwmBits    – default analogWrite() resolution
 *   i2c        – default {sda, scl} GPIO numbers for Wire
 *   led        – {gpio, activeLow, color} built-in LED
 *   inputOnly  – GPIOs that cannot drive outputs (ESP32 34–39)
 *   adc        – GPIOs that have an ADC
 *   dac        – GPIOs with a true DAC (ESP32 25/26)
 *   touch      – GPIO -> touch channel (ESP32)
 *   maxI       – absolute max current per pin (A)
 *   consts     – names the sketch can use (A0, PA5, LED_BUILTIN…)
 * ===================================================================== */

/**
 * Builds the pin list for a board from two rows of labels.
 *   top / bottom – arrays of pin labels, left→right. null = empty slot.
 *   gap          – vertical distance between rows (multiple of 10)
 *   gpioOf(lbl)  – returns the GPIO number for a label, or undefined
 */
function boardPins(top, bottom, gap, gpioOf, xs) {
  const pins = [], seen = {};
  const add = (lbl, x, y) => {
    if (lbl == null) return;
    // Repeated labels (several GND pins) get unique names: GND, GND_2…
    let n = lbl;
    seen[lbl] = (seen[lbl] || 0) + 1;
    if (seen[lbl] > 1) n = lbl + '_' + seen[lbl];
    pins.push({ n, x, y, label: lbl, gpio: gpioOf(lbl), gnd: lbl === 'GND' || lbl === 'AGND' });
  };
  top.forEach((l, i) => add(l, xs ? xs.top[i] : i * 10, 0));
  bottom.forEach((l, i) => add(l, xs ? xs.bottom[i] : i * 10, gap));
  return pins;
}
// All pins sharing a base label (GND, GND_2…) are one bus inside the board.
function boardBuses(pins) {
  const groups = {};
  for (const p of pins) (groups[p.label] = groups[p.label] || []).push(p.n);
  // Pins that are the same GPIO (e.g. the Uno's SDA header pin and A4)
  // are one copper trace on the real board, so join them too.
  const byGpio = {};
  for (const p of pins) if (p.gpio != null) (byGpio[p.gpio] = byGpio[p.gpio] || []).push(p.n);
  return [...Object.values(groups), ...Object.values(byGpio)].filter(g => g.length > 1);
}

/**
 * Generic board stamp: power rails + every GPIO's current mode.
 * P.mcu is the running sketch (see runtime.js); before Run it is absent
 * and every GPIO is a high-impedance input.
 */
function boardStamp(P, S, x, sim) {
  const def = PARTS[P.type], m = def.mcu, gnd = P.n('GND');
  const ext = prop(P, 'power') === 'external';
  def.powerStamp(P, S, x, gnd, ext);
  const vcc = m.vcc;
  // The MCU is only alive if its logic rail is up (checked in step()).
  if (!P.st.alive || !P.mcu) {
    if (m.led) stampBuiltinLed(P, S, x, def, gnd, null);
    return;
  }
  for (const [gpio, node] of P.gpioNodes) {
    const pin = P.mcu.pins[gpio];
    if (!pin) continue;
    if (pin.mode === 'out') {
      S.v(node, gnd, pin.level * vcc, 25);
    } else if (pin.mode === 'dac') {
      S.v(node, gnd, pin.dac, 60);
    } else if (pin.mode === 'od') {
      if (!pin.level) S.v(node, gnd, 0, 25);
    } else if (pin.mode === 'pullup') {
      S.v(node, gnd, vcc, 45e3);
    } else if (pin.mode === 'pulldown') {
      S.r(node, gnd, 45e3);
    }
  }
  if (m.led) stampBuiltinLed(P, S, x, def, gnd, true);
}
// The on-board LED: GPIO → 1 kΩ → LED → GND (or to VCC when active-low).
function stampBuiltinLed(P, S, x, def, gnd, live) {
  const led = def.mcu.led, gn = P.ledNode, k = P.internal('ledk');
  if (gn == null) return;
  if (led.activeLow) {
    stampDiode(P, S, x, P.n(def.mcu.rail3v3 || '3V3'), k, LED_MODELS.blue, 'vled');
    S.r(k, gn, 1000);
  } else {
    S.r(gn, k, 1000);
    stampDiode(P, S, x, k, gnd, LED_MODELS[led.model || 'blue'], 'vled');
  }
}
function boardStep(P, sim, dt) {
  const def = PARTS[P.type], m = def.mcu;
  const vRail = sim.v(P, m.logicRail) - sim.v(P, 'GND');
  const alive = vRail > m.vcc * 0.85;
  if (alive !== P.st.alive) {
    P.st.alive = alive;
    if (P.mcu) P.mcu.setPower(alive);
  }
  P.vis.alive = alive;
  // Built-in LED brightness from its current.
  if (m.led && P.ledNode != null) {
    const k = P.internal('ledk');
    const i = m.led.activeLow
      ? Solver.diodeIV(sim.v(P, m.rail3v3 || '3V3') - sim.nodeV(k), LED_MODELS.blue.Is, LED_MODELS.blue.n, 0).i
      : Solver.diodeIV(sim.nodeV(k) - sim.v(P, 'GND'), LED_MODELS[m.led.model || 'blue'].Is, 2, 0).i;
    P.st.ledI = ema(P.st.ledI || 0, Math.max(0, i), dt, 0.03);
    P.vis.led = Math.min(1, Math.pow(P.st.ledI / 0.002, 0.6));
  }
  // Electrical sanity checks, shown as warnings on the board.
  const warn = [];
  if (P.mcu && alive) {
    for (const [gpio, node] of P.gpioNodes) {
      const pin = P.mcu.pins[gpio], v = sim.nodeV(node) - sim.v(P, 'GND');
      if (pin && pin.mode === 'out') {
        const i = (pin.level * m.vcc - v) / 25;
        if (Math.abs(i) > m.maxI) warn.push(`GPIO${gpio}: ${(Math.abs(i) * 1000).toFixed(0)} mA (max ${m.maxI * 1000} mA)`);
      }
      if (v > m.vcc + 0.5 && !m.fiveTolerant) warn.push(`GPIO${gpio}: ${v.toFixed(1)} V on a ${m.vcc} V pin`);
      if (v < -0.5) warn.push(`GPIO${gpio}: negative voltage ${v.toFixed(1)} V`);
    }
  }
  P.vis.warn = warn.slice(0, 4);
}

/* Power-rail models shared by the boards. */
function powerUSB5(P, S, x, gnd, ext, names) {
  // 5 V boards: USB feeds 5V; external = onboard regulator from VIN (needs ≥ 6.5 V).
  const vin = P.n(names.vin), v5 = P.n(names.v5), v33 = P.n(names.v33);
  if (!ext) {
    S.v(v5, gnd, 5, 0.15);
    S.v(vin, gnd, 4.6, 0.5); // USB through the protection diode reaches VIN
  } else {
    const vVin = vx(x, vin) - vx(x, gnd);
    if (vVin > 6.5) S.v(v5, gnd, 5, 0.15);
  }
  const v5now = vx(x, v5) - vx(x, gnd);
  if (v5now > 4) S.v(v33, gnd, 3.3, 0.5);
}
function powerUSB33(P, S, x, gnd, ext, names) {
  // 3.3 V boards: USB 5 V on VIN/5V, LDO makes 3V3 (≈1.1 V dropout).
  const vin = P.n(names.vin), v33 = P.n(names.v33);
  if (!ext) S.v(vin, gnd, 4.7, 0.3);
  const vVin = vx(x, vin) - vx(x, gnd);
  if (vVin >= 4.4) S.v(v33, gnd, 3.3, 0.08);
  else if (vVin > 1.2) S.vcvs(v33, gnd, vin, gnd, 1, -1.1, 0.3);
}

/** Registers a board from a compact description. */
function defBoard(o) {
  const pins = boardPins(o.top, o.bottom, o.gap, o.gpioOf, o.xs);
  const buses = boardBuses(pins);
  defPart({
    type: o.type, name: o.name, cat: 'Boards', ref: 'U', board: true, mcu: o.mcu,
    desc: o.desc,
    internalNodes: ['ledk'].concat(o.internalGpio ? o.internalGpio.map(g => 'gp' + g) : []),
    kicad: { lib: o.kicadLib || 'MCU_Module', part: o.kicadPart, fp: o.fp, pins: Object.fromEntries(pins.map((p, i) => [p.n, String(i + 1)])) },
    props: { power: { label: 'Power', type: 'select', def: 'usb', options: ['usb', 'external'] } },
    pins: () => pins,
    buses: () => buses,
    box: () => o.box,
    powerStamp: o.powerStamp,
    nonlinear: true,
    svg: p => o.body(p) + pins.map(pn => {
      const below = pn.y > 0;
      return PIN(pn.x, pn.y) + T(pn.x, below ? pn.y - 5 : pn.y + 7, pn.label.replace('GPIO', ''), { size: 2.7, fill: '#e8e8e8', rot: -90 });
    }).join('') + `<g class="warn"></g>`,
    paint(p, g, vis) {
      const led = g.querySelector('.bled');
      if (led) led.setAttribute('opacity', (vis.led || 0).toFixed(3));
      const pw = g.querySelector('.pwr');
      if (pw) pw.setAttribute('opacity', vis.alive ? 1 : 0.1);
      const w = g.querySelector('.warn');
      const txt = (vis.warn || []).join('; ');
      if (w.dataset.t !== txt) {
        w.dataset.t = txt;
        w.innerHTML = txt ? R(o.box[0], o.box[1] - 12, o.box[2], 9, '#5a1d1d', { rx: 2 }) + T(o.box[0] + 3, o.box[1] - 6, '⚠ ' + txt, { size: 4, fill: '#ffd0d0', anchor: 'start' }) : '';
      }
    },
    stamp: boardStamp,
    step: boardStep
  });
}

/* ---------- board body drawings ---------- */
const pcb = (x, y, w, h, c) => R(x, y, w, h, c, { rx: 3, stroke: 'rgba(0,0,0,.6)' });
const usbPort = (x, y, w = 12, h = 10, c = '#c3c7cd') => R(x, y, w, h, c, { rx: 1, stroke: '#7d828a' });
const ledDot = (x, y, color) => C(x, y, 2.4, '#333') + C(x, y, 2.4, color, { cls: 'bled', op: 0 }) + C(x, y, 5, color, { cls: 'bled', op: 0 });
const pwrDot = (x, y) => C(x, y, 1.8, '#ff3b30', { cls: 'pwr', op: 0.1 });

/* ----- ESP32 DevKit V1 (30-pin) ----- */
const ESP32_GPIO = l => {
  const map = { VP: 36, VN: 39, TX0: 1, RX0: 3, TX2: 17, RX2: 16 };
  if (map[l] != null) return map[l];
  const m = /^D(\d+)$/.exec(l);
  return m ? +m[1] : undefined;
};
const ESP32_CONSTS = { LED_BUILTIN: 2, A0: 36, A3: 39, A4: 32, A5: 33, A6: 34, A7: 35, A10: 4, A11: 0, A12: 2, A13: 15, A14: 13, A15: 12, A16: 14, A17: 27, A18: 25, A19: 26, T0: 4, T2: 2, T3: 15, T4: 13, T5: 12, T6: 14, T7: 27, T8: 33, T9: 32, DAC1: 25, DAC2: 26, SDA: 21, SCL: 22, TX: 1, RX: 3, MOSI: 23, MISO: 19, SCK: 18, SS: 5 };
defBoard({
  type: 'esp32_devkit', name: 'ESP32 DevKit V1', desc: 'ESP32-WROOM-32, 30-pin. 3.3 V logic, Wi-Fi.',
  kicadPart: 'ESP32-DevKitC', fp: 'Module:ESP32-DevKitC',
  top: ['D23', 'D22', 'TX0', 'RX0', 'D21', 'D19', 'D18', 'D5', 'TX2', 'RX2', 'D4', 'D2', 'D15', 'GND', '3V3'],
  bottom: ['EN', 'VP', 'VN', 'D34', 'D35', 'D32', 'D33', 'D25', 'D26', 'D27', 'D14', 'D12', 'D13', 'GND', 'VIN'],
  gap: 90, gpioOf: ESP32_GPIO, box: [-62, -6, 216, 102],
  powerStamp: (P, S, x, g, ext) => powerUSB33(P, S, x, g, ext, { vin: 'VIN', v33: '3V3' }),
  body: () => pcb(-62, -6, 216, 102, '#20252c') + usbPort(-66, 38, 14, 14) +
    R(150, 6, 0, 0, 'none') + R(84, 10, 66, 70, '#bfc4ca', { rx: 2, stroke: '#7d828a' }) + R(150, 10, 4, 70, '#1d2733') +
    `<path d="M152 18 h-4 v8 h4 v8 h-4 v8 h4 v8 h-4 v8" fill="none" stroke="#c9a33a" stroke-width="1"/>` +
    T(117, 40, 'ESP32', { size: 9, fill: '#3a3f46', weight: 700 }) + T(117, 52, 'WROOM-32', { size: 4.6, fill: '#4a5059' }) +
    T(10, 46, 'ESPSIM DEVKIT', { size: 4, fill: '#8a95a3' }) + R(-44, 30, 10, 6, '#ddd', { rx: 1 }) + T(-39, 27, 'EN', { size: 2.8, fill: '#ccc' }) +
    R(-44, 56, 10, 6, '#ddd', { rx: 1 }) + T(-39, 68, 'BOOT', { size: 2.8, fill: '#ccc' }) +
    ledDot(-20, 30, '#3a8cff') + T(-20, 25, 'IO2', { size: 2.6, fill: '#aaa' }) + pwrDot(-20, 60),
  internalGpio: [],
  mcu: {
    family: 'esp32', vcc: 3.3, adcBits: 12, pwmBits: 8, logicRail: '3V3', rail3v3: '3V3', maxI: 0.04,
    i2c: { sda: 21, scl: 22 }, led: { gpio: 2, model: 'blue' }, inputOnly: [34, 35, 36, 39],
    adc: [32, 33, 34, 35, 36, 39, 0, 2, 4, 12, 13, 14, 15, 25, 26, 27], adc2: [0, 2, 4, 12, 13, 14, 15, 25, 26, 27], dac: [25, 26],
    touch: { 4: 0, 0: 1, 2: 2, 15: 3, 13: 4, 12: 5, 14: 6, 27: 7, 33: 8, 32: 9 }, strapping: [0, 2, 12, 15], wifi: true,
    consts: ESP32_CONSTS
  }
});

/* ----- ESP32-C3 SuperMini ----- */
defBoard({
  type: 'esp32_c3', name: 'ESP32-C3 SuperMini', desc: 'Tiny RISC-V ESP32 with Wi-Fi/BLE. 3.3 V logic.',
  kicadPart: 'ESP32-C3', fp: 'Module:ESP32-C3-SuperMini',
  top: ['5V', 'GND', '3V3', 'GPIO4', 'GPIO3', 'GPIO2', 'GPIO1', 'GPIO0'],
  bottom: ['GPIO5', 'GPIO6', 'GPIO7', 'GPIO8', 'GPIO9', 'GPIO10', 'GPIO20', 'GPIO21'],
  gap: 60, gpioOf: l => { const m = /^GPIO(\d+)$/.exec(l); return m ? +m[1] : undefined; }, box: [-22, -6, 100, 72],
  powerStamp: (P, S, x, g, ext) => powerUSB33(P, S, x, g, ext, { vin: '5V', v33: '3V3' }),
  body: () => pcb(-22, -6, 100, 72, '#1b1f26') + usbPort(-27, 23, 12, 14) + R(30, 14, 36, 32, '#2c313a', { rx: 2 }) +
    T(48, 33, 'C3', { size: 9, fill: '#7d8794', weight: 700 }) + ledDot(10, 22, '#3a8cff') + pwrDot(10, 42),
  mcu: {
    family: 'esp32', variant: 'c3', vcc: 3.3, adcBits: 12, pwmBits: 8, logicRail: '3V3', rail3v3: '3V3', maxI: 0.04,
    i2c: { sda: 8, scl: 9 }, led: { gpio: 8, activeLow: true }, inputOnly: [], adc: [0, 1, 2, 3, 4], dac: [], touch: {}, wifi: true,
    consts: { LED_BUILTIN: 8, A0: 0, A1: 1, A2: 2, A3: 3, A4: 4, SDA: 8, SCL: 9, TX: 21, RX: 20 }
  }
});

/* ----- Arduino Uno R3 ----- */
const UNO_GPIO = l => { let m = /^D(\d+)$/.exec(l); if (m) return +m[1]; m = /^A(\d)$/.exec(l); if (m) return 14 + +m[1]; if (l === 'SDA') return 18; if (l === 'SCL') return 19; };
const UNO_CONSTS = { LED_BUILTIN: 13, A0: 14, A1: 15, A2: 16, A3: 17, A4: 18, A5: 19, SDA: 18, SCL: 19, MOSI: 11, MISO: 12, SCK: 13, SS: 10 };
defBoard({
  type: 'arduino_uno', name: 'Arduino Uno R3', desc: 'ATmega328P, 5 V logic, 6 analog inputs.',
  kicadLib: 'MCU_Module', kicadPart: 'Arduino_UNO_R3', fp: 'Module:Arduino_UNO_R3',
  top: ['SCL', 'SDA', 'AREF', 'GND', 'D13', 'D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0'],
  bottom: ['IOREF', 'RESET', '3V3', '5V', 'GND', 'GND', 'VIN', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5'],
  xs: { top: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 110, 120, 130, 140, 150, 160, 170, 180], bottom: [30, 40, 50, 60, 70, 80, 90, 110, 120, 130, 140, 150, 160] },
  gap: 190, gpioOf: UNO_GPIO, box: [-70, -8, 270, 206],
  powerStamp: (P, S, x, g, ext) => powerUSB5(P, S, x, g, ext, { vin: 'VIN', v5: '5V', v33: '3V3' }),
  body: () => {
    let s = `<path d="M-70 -8 H192 l8 8 V150 l-8 8 V198 H-70 Z" fill="#0e6f8c" stroke="rgba(0,0,0,.6)" stroke-width="0.6"/>`;
    s += usbPort(-80, 20, 30, 34) + R(-80, 140, 34, 32, '#1b1b1b', { rx: 2 });
    s += R(-4, -5, 98, 10, '#111', { rx: 1 }) + R(106, -5, 78, 10, '#111', { rx: 1 }) + R(26, 185, 68, 10, '#111', { rx: 1 }) + R(106, 185, 58, 10, '#111', { rx: 1 });
    s += R(60, 100, 120, 26, '#202020', { rx: 1.5 }) + T(120, 116, 'ATMEGA328P', { size: 6, fill: '#888' });
    s += T(-10, 80, 'UNO', { size: 16, fill: '#e6f4f8', weight: 700 }) + T(-10, 92, 'ESPSIM', { size: 5, fill: '#bfe6f2' });
    s += ledDot(34, 26, '#ffb52e') + T(34, 34, 'L', { size: 3.6, fill: '#ddd' }) + pwrDot(150, 70) + T(150, 76, 'ON', { size: 3.4, fill: '#ddd' });
    s += T(50, -10, 'DIGITAL (PWM ~ 3 5 6 9 10 11)', { size: 3.6, fill: '#d0eaf2' }) + T(95, 182, 'POWER', { size: 3.6, fill: '#d0eaf2' }) + T(135, 182, 'ANALOG IN', { size: 3.6, fill: '#d0eaf2' });
    return s;
  },
  mcu: {
    family: 'avr', vcc: 5, adcBits: 10, pwmBits: 8, logicRail: '5V', rail3v3: '3V3', maxI: 0.04, fiveTolerant: true,
    i2c: { sda: 18, scl: 19 }, led: { gpio: 13, model: 'orange' }, inputOnly: [], adc: [14, 15, 16, 17, 18, 19], dac: [], pwm: [3, 5, 6, 9, 10, 11],
    consts: UNO_CONSTS
  }
});

/* ----- Arduino Nano ----- */
defBoard({
  type: 'arduino_nano', name: 'Arduino Nano', desc: 'ATmega328P in breadboard size. 5 V logic.',
  kicadLib: 'MCU_Module', kicadPart: 'Arduino_Nano_v3.x', fp: 'Module:Arduino_Nano',
  top: ['D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'GND', 'RST', 'D0', 'D1'],
  bottom: ['D13', '3V3', 'AREF', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', '5V', 'RST', 'GND', 'VIN'],
  gap: 60, gpioOf: l => { if (l === 'A6') return 20; if (l === 'A7') return 21; return UNO_GPIO(l); }, box: [-30, -6, 176, 72],
  powerStamp: (P, S, x, g, ext) => powerUSB5(P, S, x, g, ext, { vin: 'VIN', v5: '5V', v33: '3V3' }),
  body: () => pcb(-30, -6, 176, 72, '#0e6f8c') + usbPort(-36, 22, 16, 16) + R(50, 18, 26, 26, '#202020', { rx: 1 }) + T(63, 33, '328P', { size: 4.6, fill: '#888' }) +
    T(110, 33, 'NANO', { size: 8, fill: '#e6f4f8', weight: 700 }) + ledDot(10, 22, '#ffb52e') + pwrDot(10, 40),
  mcu: { family: 'avr', vcc: 5, adcBits: 10, pwmBits: 8, logicRail: '5V', rail3v3: '3V3', maxI: 0.04, fiveTolerant: true, i2c: { sda: 18, scl: 19 }, led: { gpio: 13, model: 'orange' }, inputOnly: [20, 21], adc: [14, 15, 16, 17, 18, 19, 20, 21], dac: [], pwm: [3, 5, 6, 9, 10, 11], consts: Object.assign({ A6: 20, A7: 21 }, UNO_CONSTS) }
});

/* ----- Raspberry Pi Pico ----- */
defBoard({
  type: 'pico', name: 'Raspberry Pi Pico', desc: 'RP2040, 3.3 V logic, 3 ADC inputs.',
  kicadLib: 'MCU_RaspberryPi_and_Boards', kicadPart: 'Pico', fp: 'MCU_RaspberryPi_and_Boards:RPi_Pico_SMD_TH',
  top: ['VBUS', 'VSYS', 'GND', '3V3_EN', '3V3', 'ADC_VREF', 'GP28', 'AGND', 'GP27', 'GP26', 'RUN', 'GP22', 'GND', 'GP21', 'GP20', 'GP19', 'GP18', 'GND', 'GP17', 'GP16'],
  bottom: ['GP0', 'GP1', 'GND', 'GP2', 'GP3', 'GP4', 'GP5', 'GND', 'GP6', 'GP7', 'GP8', 'GP9', 'GND', 'GP10', 'GP11', 'GP12', 'GP13', 'GND', 'GP14', 'GP15'],
  gap: 70, gpioOf: l => { const m = /^GP(\d+)$/.exec(l); return m ? +m[1] : undefined; }, box: [-22, -6, 216, 82],
  powerStamp: (P, S, x, g, ext) => { S.r(P.n('AGND'), g, 0.01); powerUSB33(P, S, x, g, ext, { vin: 'VSYS', v33: '3V3' }); if (!ext) S.v(P.n('VBUS'), g, 5, 0.2); },
  internalGpio: [25],
  body: () => pcb(-22, -6, 216, 82, '#1f7a3a') + usbPort(-28, 26, 14, 18) + R(80, 20, 34, 34, '#1d1d1d', { rx: 1 }) + T(97, 39, 'RP2040', { size: 4.6, fill: '#999' }) +
    T(150, 40, 'Pico', { size: 10, fill: '#e8f5ec', weight: 700 }) + ledDot(10, 26, '#30ff55') + T(10, 34, 'GP25', { size: 2.6, fill: '#ddd' }),
  mcu: { family: 'rp2040', vcc: 3.3, adcBits: 10, pwmBits: 8, logicRail: '3V3', rail3v3: '3V3', maxI: 0.012, i2c: { sda: 4, scl: 5 }, led: { gpio: 25, model: 'green' }, inputOnly: [], adc: [26, 27, 28], dac: [], consts: { LED_BUILTIN: 25, A0: 26, A1: 27, A2: 28, SDA: 4, SCL: 5 } }
});

/* ----- STM32 Blue Pill ----- */
const STM_GPIO = l => { const m = /^([ABC])(\d+)$/.exec(l); return m ? ({ A: 0, B: 16, C: 32 })[m[1]] + +m[2] : undefined; };
const STM_CONSTS = { LED_BUILTIN: 45 };
for (const [port, base] of [['A', 0], ['B', 16], ['C', 32]]) for (let i = 0; i < 16; i++) STM_CONSTS['P' + port + i] = base + i;
for (let i = 0; i < 8; i++) STM_CONSTS['A' + i] = i;
defBoard({
  type: 'bluepill', name: 'STM32 Blue Pill', desc: 'STM32F103C8, 3.3 V logic (many pins 5 V tolerant).',
  kicadLib: 'MCU_ST_STM32F1', kicadPart: 'STM32F103C8Tx', fp: 'Module:BluePill',
  top: ['B12', 'B13', 'B14', 'B15', 'A8', 'A9', 'A10', 'A11', 'A12', 'A15', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B9', '5V', 'GND', '3V3'],
  bottom: ['VB', 'C13', 'C14', 'C15', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'B0', 'B1', 'B10', 'B11', 'RST', '3V3', 'GND', 'GND'],
  gap: 60, gpioOf: STM_GPIO, box: [-22, -6, 216, 72],
  powerStamp: (P, S, x, g, ext) => powerUSB33(P, S, x, g, ext, { vin: '5V', v33: '3V3' }),
  body: () => pcb(-22, -6, 216, 72, '#1c4e9a') + usbPort(-28, 22, 12, 16) + R(80, 16, 30, 30, '#1d1d1d', { rx: 1 }) + T(95, 33, 'STM32', { size: 4.4, fill: '#999' }) +
    T(150, 34, 'BLUE PILL', { size: 6, fill: '#e3ecfa', weight: 700 }) + ledDot(30, 40, '#30ff55') + T(30, 48, 'PC13', { size: 2.6, fill: '#ddd' }) + pwrDot(30, 22),
  mcu: { family: 'stm32', vcc: 3.3, adcBits: 10, pwmBits: 8, logicRail: '3V3', rail3v3: '3V3', maxI: 0.025, fiveTolerant: false, i2c: { sda: 23, scl: 22 }, led: { gpio: 45, activeLow: true }, inputOnly: [], adc: [0, 1, 2, 3, 4, 5, 6, 7, 16, 17], dac: [], consts: STM_CONSTS }
});

/* =====================================================================
 * ESPSIM — active parts: transistors, regulators, power modules,
 * transformer and logic chips.
 * ===================================================================== */

/**
 * Stamps any non-linear device given a function f(V) → terminal currents.
 * The slopes are found by nudging each terminal voltage by 1 µV
 * (a "numerical Jacobian"), which keeps each device model short.
 */
function stampNLnum(S, x, nodes, f) {
  const V = nodes.map(k => vx(x, k));
  const I0 = f(V);
  const J = nodes.map(() => new Array(nodes.length).fill(0));
  const h = 1e-6;
  for (let m = 0; m < nodes.length; m++) {
    const Vp = V.slice(); Vp[m] += h;
    const I1 = f(Vp);
    for (let k = 0; k < nodes.length; k++) J[k][m] = (I1[k] - I0[k]) / h;
  }
  stampNL(S, x, nodes, I0, J);
}
const softplus = (u, s) => (u / s > 30 ? u : s * Math.log1p(Math.exp(u / s)));

/* ---------------- MOSFETs ---------------- */
// Square-law N-channel MOSFET with a smooth turn-on so Newton converges.
function nmosId(vg, vd, vs, vth, k, lambda = 0.02) {
  let sw = 1;
  if (vd < vs) { const t = vd; vd = vs; vs = t; sw = -1; } // symmetric device
  const vgs = vg - vs, vds = vd - vs;
  const vov = softplus(vgs - vth, 0.03);
  const id = vds < vov ? k * (2 * vov * vds - vds * vds) : k * vov * vov * (1 + lambda * (vds - vov));
  return sw * id;
}
const MOS_BODY = diodeModel(0.7, 1.5);
function defNmos(type, name, desc, vth, k, layout, extra = {}) {
  defPart(Object.assign({
    type, name, cat: 'Semiconductors', ref: 'Q', desc, nonlinear: true,
    kicad: { lib: 'Transistor_FET', part: name.split(' ')[0], fp: 'Package_TO_SOT_THT:TO-92_Inline', pins: { S: '1', G: '2', D: '3' } },
    pins: () => layout.map(([n, x]) => ({ n, x, y: 0, label: { S: 'Source', G: 'Gate', D: 'Drain' }[n] })),
    box: () => [-5, -22, 30, 22],
    svg: () => LEG(0, 0, 3, -8) + LEG(10, 0, 10, -8) + LEG(20, 0, 17, -8) + `<path d="M0 -8 h20 v-6 a10 9 0 0 0 -20 0 z" fill="#1c1c1c"/>` +
      T(10, -11, name.split(' ')[0], { size: 2.7 }) + layout.map(([n, x]) => T(x, -2.5, n, { size: 2.6, fill: '#999' })).join('') + PIN(0, 0) + PIN(10, 0) + PIN(20, 0),
    stamp(P, S, x) {
      const d = P.n('D'), g = P.n('G'), s = P.n('S');
      stampNLnum(S, x, [d, g, s], V => { const i = nmosId(V[1], V[0], V[2], vth, k); return [i, 0, -i]; });
      stampDiode(P, S, x, s, d, MOS_BODY, 'vbody');
      S.r(g, s, 1e9);
    },
    step(P, sim) { P.vis.i = nmosId(sim.v(P, 'G'), sim.v(P, 'D'), sim.v(P, 'S'), vth, k); P.vis.on = P.vis.i > 1e-3; }
  }, extra));
}
defNmos('nmos_2n7000', '2N7000 N-MOSFET', 'Small N-channel MOSFET (Vth ≈ 2.1 V). Pins S-G-D.', 2.1, 0.2, [['S', 0], ['G', 10], ['D', 20]]);

// MOSFET switch modules: SIG / GND header + load terminal (drain).
function defMosModule(type, name, desc, vth, k, color) {
  defPart({
    type, name, cat: 'Outputs', ref: 'Q', desc, nonlinear: true,
    kicad: { lib: 'Connector_Generic', part: 'Conn_01x03', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x03_P2.54mm_Vertical', pins: { SIG: '1', GND: '2', LOAD: '3' } },
    pins: () => modulePins(['SIG', 'GND', 'LOAD']),
    box: () => [-6, -40, 40, 40],
    svg: () => moduleSvg(['SIG', 'GND', 'LOAD'], 40, 40, color, name.split(' ')[0]) + R(4, -30, 14, 12, '#111', { rx: 1 }) + C(26, -24, 2, '#333') + C(26, -24, 2, '#ff3b30', { cls: 'on', op: 0 }) + T(14, -16, 'LOAD=drain', { size: 2.4, fill: '#ddd' }),
    paint(p, g, vis) { g.querySelector('.on').setAttribute('opacity', vis.on ? 1 : 0); },
    stamp(P, S, x) {
      const d = P.n('LOAD'), g = P.n('SIG'), s = P.n('GND');
      stampNLnum(S, x, [d, g, s], V => { const i = nmosId(V[1], V[0], V[2], vth, k); return [i, 0, -i]; });
      S.r(g, s, 1e4); // pull-down resistor on the module's input
    },
    step(P, sim) { P.vis.i = nmosId(sim.v(P, 'SIG'), sim.v(P, 'LOAD'), sim.v(P, 'GND'), vth, k); P.vis.on = sim.v(P, 'SIG') - sim.v(P, 'GND') > 1; }
  });
}
defMosModule('irf520_module', 'IRF520 MOSFET module', 'Needs ~10 V on SIG to switch fully; weak from 3.3–5 V logic.', 3.8, 1.2, '#7a1f2b');
defMosModule('d4184_module', 'D4184 MOSFET module', 'Logic-level MOSFET switch, fully on from 3.3 V.', 1.6, 8, '#1f4f7a');

/* ---------------- NPN transistor (Ebers–Moll) ---------------- */
defPart({
  type: 'npn_2n2222', name: '2N2222 NPN transistor', cat: 'Semiconductors', ref: 'Q', nonlinear: true,
  desc: 'General purpose NPN (β ≈ 150). Pins E-B-C.',
  kicad: { lib: 'Transistor_BJT', part: 'PN2222A', fp: 'Package_TO_SOT_THT:TO-92_Inline', pins: { E: '1', B: '2', C: '3' } },
  pins: () => [{ n: 'E', x: 0, y: 0, label: 'Emitter' }, { n: 'B', x: 10, y: 0, label: 'Base' }, { n: 'C', x: 20, y: 0, label: 'Collector' }],
  box: () => [-5, -22, 30, 22],
  svg: () => LEG(0, 0, 3, -8) + LEG(10, 0, 10, -8) + LEG(20, 0, 17, -8) + `<path d="M0 -8 h20 v-6 a10 9 0 0 0 -20 0 z" fill="#1c1c1c"/>` + T(10, -11, '2N2222', { size: 2.7 }) +
    T(0, -2.5, 'E', { size: 2.6, fill: '#999' }) + T(10, -2.5, 'B', { size: 2.6, fill: '#999' }) + T(20, -2.5, 'C', { size: 2.6, fill: '#999' }) + PIN(0, 0) + PIN(10, 0) + PIN(20, 0),
  stamp(P, S, x) {
    const Is = 1e-14, bf = 150, br = 4, Vt = Solver.VT;
    stampNLnum(S, x, [P.n('C'), P.n('B'), P.n('E')], V => {
      const vbe = Math.min(V[1] - V[2], 0.95), vbc = Math.min(V[1] - V[0], 0.95);
      const ef = Math.exp(vbe / Vt) - 1, er = Math.exp(vbc / Vt) - 1;
      const ic = Is * (ef - er) - (Is / br) * er;
      const ib = (Is / bf) * ef + (Is / br) * er;
      return [ic, ib, -(ic + ib)];
    });
  },
  step(P, sim) { P.vis.on = sim.v(P, 'B') - sim.v(P, 'E') > 0.55; }
});

/* ---------------- Linear regulators ---------------- */
/**
 * Series regulator model: OUT holds `vset` above GND while the input is at
 * least `drop` volts higher; below that OUT follows IN minus the dropout.
 * The current delivered at OUT is drawn from IN so batteries sag honestly.
 */
function stampSeriesReg(P, S, x, inN, gN, outN, vset, drop, refN = gN) {
  const vin = vx(x, inN) - vx(x, gN);
  const sign = vset < 0 ? -1 : 1;
  const vtarget = (vx(x, refN) - vx(x, gN)) + vset;
  const R = 0.05;
  if (sign * vin < 0.8) { S.r(outN, gN, 1e6); return; }
  if (sign * (vin - vtarget) >= drop) S.v(outN, refN, vset, R);
  else S.v(outN, inN, -sign * drop, 0.3);
  // Draw the output current from the input (series pass element).
  const vout = vx(x, outN);
  const iout = sign * (vin - vtarget) >= drop ? ((vx(x, refN) + vset) - vout) / R : ((vx(x, inN) - sign * drop) - vout) / 0.3;
  S.i(gN, inN, Math.max(-5, Math.min(5, iout)) * 0.98);
  S.r(inN, gN, 2e3); // quiescent current
}
function defTO220(type, name, desc, layout, kicadPart, fn, extra = {}) {
  defPart(Object.assign({
    type, name, cat: 'Power', ref: 'U', desc, nonlinear: true,
    kicad: { lib: 'Regulator_Linear', part: kicadPart, fp: 'Package_TO_SOT_THT:TO-220-3_Vertical', pins: Object.fromEntries(layout.map((n, i) => [n, String(i + 1)])) },
    pins: () => layout.map((n, i) => ({ n, x: i * 10, y: 0 })),
    box: () => [-6, -40, 32, 40],
    svg: () => R(-5, -38, 30, 12, '#b9bec5', { rx: 1 }) + C(10, -32, 3, '#555') + R(-5, -26, 30, 20, '#1d1d1d', { rx: 1 }) +
      T(10, -16, name.split(' ')[0], { size: 4 }) + layout.map((n, i) => LEG(i * 10, -6, i * 10, 0) + PIN(i * 10, 0) + T(i * 10, -8.5, n, { size: 2.3, fill: '#bbb' })).join(''),
    stamp: fn,
    step(P, sim) { P.vis.vout = sim.v(P, 'OUT') - sim.v(P, layout.includes('GND') ? 'GND' : 'ADJ'); }
  }, extra));
}
defTO220('reg_7805', '7805 regulator (+5 V)', 'Fixed +5 V linear regulator. Needs ≥ 7 V in.', ['IN', 'GND', 'OUT'], 'L7805',
  (P, S, x) => stampSeriesReg(P, S, x, P.n('IN'), P.n('GND'), P.n('OUT'), 5, 2));
defTO220('reg_7905', '7905 regulator (−5 V)', 'Fixed −5 V regulator. Pins GND-IN-OUT.', ['GND', 'IN', 'OUT'], 'L7905',
  (P, S, x) => stampSeriesReg(P, S, x, P.n('IN'), P.n('GND'), P.n('OUT'), -5, 1.5));
defTO220('reg_lm317', 'LM317 adjustable regulator', 'Vout = 1.25 V × (1 + R2/R1). Pins ADJ-OUT-IN.', ['ADJ', 'OUT', 'IN'], 'LM317_TO-220',
  (P, S, x) => {
    const inN = P.n('IN'), outN = P.n('OUT'), adj = P.n('ADJ');
    // The LM317's pass transistor sits between IN and OUT. It conducts
    // whatever current keeps V(OUT) − V(ADJ) at 1.25 V: a transconductance
    // i = G·(V(ADJ) + 1.25 − V(OUT)) flowing IN → OUT. ADJ draws only 50 µA.
    const G = 50, vin = vx(x, inN), vreg = vx(x, adj) + 1.25;
    if (vin - vreg >= 2) { S.vccs(outN, inN, adj, outN, G); S.i(outN, inN, 1.25 * G); }
    else S.v(outN, inN, -2, 0.3); // dropout: OUT sits 2 V below IN
    S.i(adj, -1, 50e-6);
  });
defPart({
  type: 'ap2112', name: 'AP2112K-3.3 LDO', cat: 'Power', ref: 'U', nonlinear: true,
  desc: '3.3 V low-dropout regulator (0.25 V dropout), on a breakout. EN must be high.',
  kicad: { lib: 'Regulator_Linear', part: 'AP2112K-3.3', fp: 'Package_TO_SOT_SMD:SOT-23-5', pins: { VIN: '1', GND: '2', EN: '3', VOUT: '5' } },
  pins: () => modulePins(['VIN', 'GND', 'EN', 'VOUT']),
  box: () => [-6, -30, 42, 30],
  svg: () => moduleSvg(['VIN', 'GND', 'EN', 'VOUT'], 42, 30, '#3c2b6b', 'AP2112K') + R(10, -18, 10, 6, '#111') + T(15, -13.5, '3.3', { size: 2.6 }),
  stamp(P, S, x) {
    if (vx(x, P.n('EN')) - vx(x, P.n('GND')) < 1.5) { S.r(P.n('VOUT'), P.n('GND'), 1e6); return; }
    stampSeriesReg(P, S, x, P.n('VIN'), P.n('GND'), P.n('VOUT'), 3.3, 0.25);
  }
});
defPart({
  type: 'tl431', name: 'TL431 shunt reference', cat: 'Power', ref: 'U', nonlinear: true,
  desc: 'Regulates REF to 2.495 V by sinking current cathode→anode. Pins REF-A-K.',
  kicad: { lib: 'Reference_Voltage', part: 'TL431LP', fp: 'Package_TO_SOT_THT:TO-92_Inline', pins: { REF: '1', A: '2', K: '3' } },
  pins: () => [{ n: 'REF', x: 0, y: 0 }, { n: 'A', x: 10, y: 0, label: 'Anode' }, { n: 'K', x: 20, y: 0, label: 'Cathode' }],
  box: () => [-5, -22, 30, 22],
  svg: () => LEG(0, 0, 3, -8) + LEG(10, 0, 10, -8) + LEG(20, 0, 17, -8) + `<path d="M0 -8 h20 v-6 a10 9 0 0 0 -20 0 z" fill="#1c1c1c"/>` + T(10, -11, 'TL431', { size: 2.8 }) +
    T(0, -2.5, 'R', { size: 2.6, fill: '#999' }) + T(10, -2.5, 'A', { size: 2.6, fill: '#999' }) + T(20, -2.5, 'K', { size: 2.6, fill: '#999' }) + PIN(0, 0) + PIN(10, 0) + PIN(20, 0),
  stamp(P, S, x) {
    stampNLnum(S, x, [P.n('REF'), P.n('A'), P.n('K')], V => {
      const u = V[0] - V[1] - 2.495, vka = V[2] - V[1];
      const ik = 20 * softplus(u, 0.002) / (1 + Math.exp(-(vka - 1) / 0.05)) + 1e-4 / (1 + Math.exp(-(vka - 1) / 0.05));
      return [2e-6, -ik - 2e-6, ik];
    });
  },
  step(P, sim) { P.vis.vref = sim.v(P, 'REF') - sim.v(P, 'A'); }
});

/* ---------------- Switching modules (behavioural) ---------------- */
// Converts input power to output power at `eff` efficiency, using the
// previous step's output current so the solve stays linear.
function defConverter(type, name, desc, o) {
  defPart({
    type, name, cat: 'Power', ref: 'U', desc, nonlinear: true,
    kicad: { lib: 'Connector_Generic', part: 'Conn_01x04', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', pins: { 'IN+': '1', 'IN-': '2', 'OUT-': '3', 'OUT+': '4' } },
    props: { vout: { label: 'Output voltage', type: 'eng', def: o.vdef, unit: 'V' } },
    pins: () => [{ n: 'IN+', x: 0, y: 0 }, { n: 'IN-', x: 10, y: 0, gnd: true }, { n: 'OUT-', x: 50, y: 0 }, { n: 'OUT+', x: 60, y: 0 }],
    buses: () => [['IN-', 'OUT-']],
    box: () => [-6, -46, 72, 46],
    svg: p => R(-6, -44, 72, 40, o.color, { rx: 2, stroke: '#0b0b0b' }) + R(22, -38, 16, 16, '#222', { rx: 2 }) + `<circle cx="30" cy="-30" r="5" fill="#555"/>` +
      R(44, -38, 10, 8, '#2457c2') + T(30, -10, `${name.split(' ')[0]} → ${fmtEng(propNum(p, 'vout'), 'V')}`, { size: 3.6 }) +
      ['IN+', 'IN-', 'OUT-', 'OUT+'].map((n, i) => { const x = [0, 10, 50, 60][i]; return LEG(x, -4, x, 0) + PIN(x, 0) + T(x, -6, n, { size: 2.5 }); }).join(''),
    stamp(P, S, x) {
      const ip = P.n('IN+'), g = P.n('IN-'), op = P.n('OUT+');
      const vin = vx(x, ip) - vx(x, g), vset = propNum(P, 'vout');
      const mode = o.mode(vin, vset);
      if (mode === 'off') { S.r(op, g, 1e6); }
      else if (mode === 'reg') S.v(op, g, vset, 0.05);
      else S.vcvs(op, g, ip, g, 1, mode.offset, 0.3);
      // Input draws P_out / (V_in · efficiency).
      const pout = Math.max(0, (P.st.iout || 0) * (P.st.vout || 0));
      if (vin > 0.5) S.i(g, ip, Math.min(10, pout / (vin * 0.88)));
    },
    step(P, sim) {
      const vo = sim.v(P, 'OUT+') - sim.v(P, 'IN-'), vin = sim.v(P, 'IN+') - sim.v(P, 'IN-');
      const mode = o.mode(vin, propNum(P, 'vout'));
      const target = mode === 'reg' ? propNum(P, 'vout') : mode === 'off' ? vo : vin + mode.offset;
      P.st.iout = mode === 'off' ? 0 : (target - vo) / (mode === 'reg' ? 0.05 : 0.3);
      P.st.vout = vo; P.vis.vout = vo;
    }
  });
}
defConverter('lm2596', 'LM2596 buck module', 'Step-down converter (set output with the trim pot).', {
  vdef: '5', color: '#1d4f8f', mode: (vin, vs) => (vin < 3 ? 'off' : vin >= vs + 1.5 ? 'reg' : { offset: -1.5 })
});
defConverter('mt3608', 'MT3608 boost module', 'Step-up converter (2–24 V in, up to 28 V out).', {
  vdef: '12', color: '#2c6e2c', mode: (vin, vs) => (vin < 2 ? 'off' : vin < vs ? 'reg' : { offset: -0.4 })
});
defPart({
  type: 'ip5306', name: 'Power bank board (IP5306)', cat: 'Power', ref: 'U', nonlinear: true, interact: 'toggle',
  desc: 'Li-ion to 5 V USB. Shuts off after ~32 s below 45 mA load. Click to press its button.',
  kicad: { lib: 'Connector_Generic', part: 'Conn_01x04', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', pins: { 'BAT+': '1', 'BAT-': '2', 'OUT-': '3', 'OUT+': '4' } },
  props: { timeout: { label: 'Light-load timeout (s)', type: 'eng', def: '32' } },
  pins: () => [{ n: 'BAT+', x: 0, y: 0 }, { n: 'BAT-', x: 10, y: 0, gnd: true }, { n: 'OUT-', x: 50, y: 0 }, { n: 'OUT+', x: 60, y: 0 }],
  buses: () => [['BAT-', 'OUT-']],
  box: () => [-6, -46, 72, 46],
  svg: () => R(-6, -44, 72, 40, '#262a30', { rx: 2 }) + usbPort(48, -42, 16, 10) + R(20, -34, 14, 14, '#111') + T(27, -26, 'IP5306', { size: 2.6 }) +
    [0, 1, 2, 3].map(i => C(4 + i * 6, -14, 1.6, '#333') + C(4 + i * 6, -14, 1.6, '#3a8cff', { cls: 'l' + i, op: 0 })).join('') +
    `<text class="cd" x="44" y="-14" font-size="3.4" fill="#ccc" text-anchor="middle">off</text>` +
    ['BAT+', 'BAT-', 'OUT-', 'OUT+'].map((n, i) => { const x = [0, 10, 50, 60][i]; return LEG(x, -4, x, 0) + PIN(x, 0) + T(x, -6, n, { size: 2.4 }); }).join(''),
  paint(p, g, vis) {
    for (let i = 0; i < 4; i++) g.querySelector('.l' + i).setAttribute('opacity', vis.on ? 1 : 0);
    g.querySelector('.cd').textContent = vis.on ? (vis.left != null ? vis.left.toFixed(0) + 's' : 'ON') : 'off';
  },
  stamp(P, S, x) {
    const ip = P.n('BAT+'), g = P.n('BAT-'), op = P.n('OUT+');
    const vin = vx(x, ip) - vx(x, g);
    if (P.st.on && vin > 2.9) S.v(op, g, 5.1, 0.1); else S.r(op, g, 1e6);
    if (P.st.on && vin > 0.5) S.i(g, ip, Math.min(5, (P.st.pout || 0) / (vin * 0.9) + 0.002));
  },
  step(P, sim, dt) {
    if (P.st.on == null) { P.st.on = true; P.st.lowT = 0; }
    const vo = sim.v(P, 'OUT+') - sim.v(P, 'OUT-');
    const iout = P.st.on ? (5.1 - vo) / 0.1 : 0;
    P.st.pout = Math.max(0, iout * vo);
    if (P.st.on) {
      P.st.lowT = iout < 0.045 ? P.st.lowT + dt : 0;
      if (P.st.lowT > propNum(P, 'timeout')) P.st.on = false;
    }
    P.vis.on = P.st.on; P.vis.left = P.st.on && P.st.lowT > 0 ? propNum(P, 'timeout') - P.st.lowT : null; P.vis.i = iout;
  },
  input(P, k) { if (k === 'toggle') { P.st.on = true; P.st.lowT = 0; } }
});
defPart({
  type: 'dw01a', name: 'Li-ion protection board (DW01A)', cat: 'Power', ref: 'U', nonlinear: true, interact: 'toggle',
  desc: 'Cuts the load on over-current (> 3 A) or deep discharge (< 2.4 V). Click to reset.',
  kicad: { lib: 'Connector_Generic', part: 'Conn_01x04', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', pins: { 'B+': '1', 'B-': '2', 'P-': '3', 'P+': '4' } },
  props: { itrip: { label: 'Trip current', type: 'eng', def: '3', unit: 'A' } },
  pins: () => [{ n: 'B+', x: 0, y: 0 }, { n: 'B-', x: 10, y: 0 }, { n: 'P-', x: 30, y: 0 }, { n: 'P+', x: 40, y: 0 }],
  buses: () => [['B+', 'P+']],
  box: () => [-6, -30, 52, 30],
  svg: () => R(-6, -28, 52, 24, '#2a5a8c', { rx: 2 }) + R(8, -24, 10, 8, '#111') + R(22, -24, 14, 8, '#111') + T(20, -10, 'DW01A', { size: 3.4 }) +
    `<text class="st" x="20" y="-30" font-size="3.6" fill="#ff6b6b" text-anchor="middle"></text>` +
    ['B+', 'B-', 'P-', 'P+'].map((n, i) => { const x = [0, 10, 30, 40][i]; return LEG(x, -4, x, 0) + PIN(x, 0) + T(x, -6, n, { size: 2.6 }); }).join(''),
  paint(p, g, vis) { g.querySelector('.st').textContent = vis.trip ? 'TRIPPED: ' + vis.trip : ''; },
  stamp(P, S) { if (!P.st.trip) S.r(P.n('B-'), P.n('P-'), 0.05); },
  step(P, sim) {
    const i = P.st.trip ? 0 : (sim.v(P, 'P-') - sim.v(P, 'B-')) / 0.05;
    const vcell = sim.v(P, 'B+') - sim.v(P, 'B-');
    if (!P.st.trip && Math.abs(i) > propNum(P, 'itrip')) P.st.trip = 'over-current';
    if (!P.st.trip && vcell < 2.4 && vcell > 0.5) P.st.trip = 'under-voltage';
    P.vis.trip = P.st.trip || ''; P.vis.i = i;
  },
  input(P, k) { if (k === 'toggle') P.st.trip = ''; }
});
defPart({
  type: 'shield_18650', name: '18650 battery shield (2 cells)', cat: 'Power', ref: 'U', interact: 'toggle',
  desc: 'Two parallel 18650 cells with 5 V and 3.3 V outputs. Click its switch.',
  kicad: { lib: 'Connector_Generic', part: 'Conn_01x04', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', pins: { '5V': '1', GND: '2', '3V3': '3', BAT: '4' } },
  props: { soc: { label: 'Charge %', type: 'eng', def: '90' } },
  pins: () => modulePins(['5V', 'GND', '3V3', 'BAT']).map(p => Object.assign(p, { gnd: p.n === 'GND' })),
  box: () => [-6, -70, 120, 70],
  svg: () => moduleSvg(['5V', 'GND', '3V3', 'BAT'], 120, 70, '#1d1f24', '18650 SHIELD', 0,
    R(40, -60, 70, 22, '#2e6b3f', { rx: 4 }) + R(40, -34, 70, 22, '#2e6b3f', { rx: 4 }) + `<rect class="sw" x="4" y="-40" width="10" height="6" fill="#ddd"/>` + T(9, -44, 'ON/OFF', { size: 2.6 })),
  paint(p, g, vis) { g.querySelector('.sw').setAttribute('x', vis.on ? 18 : 4); },
  stamp(P, S) {
    if (P.st.off) return;
    const g = P.n('GND'), vb = 3.0 + 1.2 * propNum(P, 'soc') / 100;
    S.v(P.n('BAT'), g, vb, 0.03); S.v(P.n('5V'), g, 5, 0.25); S.v(P.n('3V3'), g, 3.3, 0.4);
  },
  step(P) { P.vis.on = !P.st.off; },
  input(P, k) { if (k === 'toggle') P.st.off = !P.st.off; }
});

/* ---------------- Transformer ---------------- */
defPart({
  type: 'transformer_ct', name: 'Transformer 230 V → 12-0-12 V', cat: 'Power', ref: 'T',
  desc: 'Centre-tapped step-down transformer. Ratio set by the two voltages.',
  kicad: { lib: 'Device', part: 'Transformer_1P_SS', fp: 'Transformer_THT:Transformer_Breve_TEZ-22x24', pins: { P1: '1', P2: '2', S1: '3', CT: '4', S2: '5' } },
  props: { vp: { label: 'Primary (RMS)', type: 'eng', def: '230', unit: 'V' }, vs: { label: 'Each half (RMS)', type: 'eng', def: '12', unit: 'V' } },
  pins: () => [{ n: 'P1', x: 0, y: 0 }, { n: 'P2', x: 0, y: 40 }, { n: 'S1', x: 60, y: 0 }, { n: 'CT', x: 60, y: 20 }, { n: 'S2', x: 60, y: 40 }],
  box: () => [-4, -8, 68, 56],
  svg: p => R(8, -8, 44, 56, '#3a3d43', { rx: 3 }) + R(14, -4, 32, 48, '#b07b3a', { rx: 2 }) + R(28, -4, 4, 48, '#555') +
    T(30, 52, `${fmtEng(propNum(p, 'vp'), 'V')} : ${fmtEng(propNum(p, 'vs'), 'V')}-0-${fmtEng(propNum(p, 'vs'), 'V')}`, { size: 3.4, fill: '#ddd' }) +
    LEG(0, 0, 14, 0) + LEG(0, 40, 14, 40) + LEG(46, 0, 60, 0) + LEG(46, 20, 60, 20) + LEG(46, 40, 60, 40) +
    ['P1', 'P2', 'S1', 'CT', 'S2'].map(n => { const pp = PARTS.transformer_ct.pins().find(q => q.n === n); return PIN(pp.x, pp.y) + T(pp.x + (pp.x ? 5 : -5), pp.y - 2, n, { size: 2.8, fill: '#bbb' }); }).join(''),
  stamp(P, S) {
    const n = propNum(P, 'vs') / propNum(P, 'vp');
    const p1 = P.n('P1'), p2 = P.n('P2');
    S.r(p1, p2, 2000); // magnetising current
    S.vcvs(P.n('S1'), P.n('CT'), p1, p2, n, 0, 0.4);
    S.vcvs(P.n('CT'), P.n('S2'), p1, p2, n, 0, 0.4);
  }
});

/* ---------------- Logic gates (simple 5-pin modules) ---------------- */
const GATE_FN = {
  and: (a, b) => a && b, or: (a, b) => a || b, xor: (a, b) => a !== b,
  nand: (a, b) => !(a && b), nor: (a, b) => !(a || b), not: a => !a
};
function gatePath(kind) {
  // Drawn symbol, 24 wide × 16 tall, origin top-left.
  if (kind === 'not') return 'M2 0 L18 8 L2 16 Z';
  if (kind === 'and' || kind === 'nand') return 'M2 0 H10 A8 8 0 0 1 10 16 H2 Z';
  if (kind === 'or' || kind === 'nor') return 'M2 0 Q12 0 20 8 Q12 16 2 16 Q7 8 2 0 Z';
  return 'M4 0 Q14 0 21 8 Q14 16 4 16 Q9 8 4 0 Z M1 0 Q6 8 1 16';
}
for (const kind of ['and', 'or', 'xor', 'nand', 'nor', 'not']) {
  const ins = kind === 'not' ? ['A'] : ['A', 'B'];
  const names = ['GND', ...ins, 'Y', 'VCC'];
  defPart({
    type: 'gate_' + kind, name: kind.toUpperCase() + ' gate', cat: 'Logic', ref: 'U',
    desc: `${kind.toUpperCase()} logic gate on a small board. Power VCC/GND (3–5 V).`,
    kicad: { lib: '74xx', part: { and: '74HC08', or: '74HC32', xor: '74HC86', nand: '74HC00', nor: '74HC02', not: '74HC04' }[kind], fp: 'Package_DIP:DIP-14_W7.62mm', pins: {} },
    pins: () => modulePins(names).map(p => Object.assign(p, { gnd: p.n === 'GND' })),
    box: () => [-6, -36, names.length * 10 + 2, 36],
    svg: () => moduleSvg(names, names.length * 10 + 2, 36, '#2b2f37', '') +
      `<g transform="translate(${(names.length * 10 - 30) / 2} -30)"><path d="${gatePath(kind)}" fill="#e9ecf0" stroke="#111" stroke-width="0.6"/>` +
      (kind === 'not' || kind === 'nand' || kind === 'nor' ? `<circle cx="${kind === 'not' ? 20 : 22.5}" cy="8" r="2" fill="#e9ecf0" stroke="#111" stroke-width="0.6"/>` : '') +
      `<circle class="out" cx="28" cy="8" r="2" fill="#333"/></g>` + T((names.length * 10 - 10) / 2, -10, kind.toUpperCase(), { size: 4.4 }),
    paint(p, g, vis) { g.querySelector('.out').setAttribute('fill', vis.y ? '#ff4040' : '#333'); },
    stamp(P, S, x) { if (P.st.pw) driveLogic(P, S, x, 'Y', !!P.st.y); },
    step(P, sim) {
      P.st.pw = powered(sim, P);
      const a = logicIn(sim, P, 'A'), b = kind === 'not' ? false : logicIn(sim, P, 'B');
      P.st.y = P.st.pw && GATE_FN[kind](a, b);
      P.vis.y = P.st.y;
    }
  });
}
defPart({
  type: 'dff', name: 'D flip-flop', cat: 'Logic', ref: 'U',
  desc: 'Copies D to Q on each rising CLK edge.',
  kicad: { lib: '74xx', part: '74HC74', fp: 'Package_DIP:DIP-14_W7.62mm', pins: {} },
  pins: () => modulePins(['GND', 'D', 'CLK', 'Q', 'NQ', 'VCC']).map(p => Object.assign(p, { gnd: p.n === 'GND' })),
  box: () => [-6, -36, 62, 36],
  svg: () => moduleSvg(['GND', 'D', 'CLK', 'Q', 'NQ', 'VCC'], 62, 36, '#2b2f37', 'D FLIP-FLOP') + R(10, -26, 30, 14, '#e9ecf0', { rx: 1 }) + T(17, -17, 'D  Q', { size: 3.6, fill: '#111' }) + C(46, -19, 2, '#333', { cls: 'q' }),
  paint(p, g, vis) { g.querySelector('.q').setAttribute('fill', vis.q ? '#ff4040' : '#333'); },
  stamp(P, S, x) { if (P.st.pw) { driveLogic(P, S, x, 'Q', !!P.st.q); driveLogic(P, S, x, 'NQ', !P.st.q); } },
  step(P, sim) {
    P.st.pw = powered(sim, P);
    const clk = logicIn(sim, P, 'CLK');
    if (clk && !P.st.clk) P.st.q = logicIn(sim, P, 'D');
    P.st.clk = clk; P.vis.q = !!P.st.q && P.st.pw;
  }
});
defPart({
  type: 'mux2', name: '2:1 multiplexer', cat: 'Logic', ref: 'U',
  desc: 'Y = A when S is low, B when S is high.',
  kicad: { lib: '74xx', part: '74HC157', fp: 'Package_DIP:DIP-16_W7.62mm', pins: {} },
  pins: () => modulePins(['GND', 'A', 'B', 'S', 'Y', 'VCC']).map(p => Object.assign(p, { gnd: p.n === 'GND' })),
  box: () => [-6, -36, 62, 36],
  svg: () => moduleSvg(['GND', 'A', 'B', 'S', 'Y', 'VCC'], 62, 36, '#2b2f37', 'MUX 2:1') + `<path d="M14 -28 L34 -22 L34 -14 L14 -8 Z" fill="#e9ecf0"/>` + C(44, -18, 2, '#333', { cls: 'y' }),
  paint(p, g, vis) { g.querySelector('.y').setAttribute('fill', vis.y ? '#ff4040' : '#333'); },
  stamp(P, S, x) { if (P.st.pw) driveLogic(P, S, x, 'Y', !!P.st.y); },
  step(P, sim) { P.st.pw = powered(sim, P); P.st.y = logicIn(sim, P, 'S') ? logicIn(sim, P, 'B') : logicIn(sim, P, 'A'); P.vis.y = P.st.y && P.st.pw; }
});

/* ---------------- DIP logic chips ---------------- */
function defDip(type, name, desc, names, kpart, logic, extra = {}) {
  defPart(Object.assign({
    type, name, cat: extra.cat || 'Logic', ref: 'U', desc,
    kicad: { lib: extra.klib || '74xx', part: kpart, fp: `Package_DIP:DIP-${names.length}_W7.62mm`, pins: Object.fromEntries(names.map((n, i) => [n, String(i + 1)])) },
    pins: () => dipPins(names).map(p => Object.assign(p, { gnd: p.n === 'GND' })),
    box: () => [-5, 2, names.length * 5 + 0, 26],
    svg: () => dipSvg(names, name.split(' ')[0], extra.sub || ''),
    stamp(P, S, x) {
      if (!P.st.pw) return;
      for (const [pin, hi] of Object.entries(P.st.out || {})) if (hi != null) driveLogic(P, S, x, pin, hi, 'VCC', 'GND', extra.rout || 50);
      if (extra.stamp) extra.stamp(P, S, x);
    },
    step(P, sim, dt) {
      P.st.pw = powered(sim, P);
      const inp = pin => logicIn(sim, P, pin);
      const rise = pin => { const v = inp(pin), r = v && !P.st['_' + pin]; P.st['_' + pin] = v; return r; };
      P.st.out = P.st.out || {};
      if (P.st.pw) logic(P, inp, rise, sim, dt);
      P.vis.out = P.st.pw ? P.st.out : {};
    }
  }, extra.def || {}));
}
defDip('ic_74hc74', '74HC74 dual D flip-flop', 'Two D flip-flops with active-low preset/clear.',
  ['1CLR', '1D', '1CLK', '1PRE', '1Q', '1NQ', 'GND', '2NQ', '2Q', '2PRE', '2CLK', '2D', '2CLR', 'VCC'], '74HC74', (P, inp, rise) => {
    for (const u of ['1', '2']) {
      const k = 'q' + u;
      if (rise(u + 'CLK')) P.st[k] = inp(u + 'D');
      if (!inp(u + 'CLR')) P.st[k] = false;
      if (!inp(u + 'PRE')) P.st[k] = true;
      P.st.out[u + 'Q'] = !!P.st[k]; P.st.out[u + 'NQ'] = !P.st[k];
    }
  });
defDip('ic_74hc595', '74HC595 shift register', 'Serial-in, 8-bit parallel-out with output latch.',
  ['QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH', 'GND', 'QH_', 'SRCLR', 'SRCLK', 'RCLK', 'OE', 'SER', 'QA', 'VCC'], '74HC595', (P, inp, rise) => {
    P.st.sr = P.st.sr || 0; P.st.latch = P.st.latch || 0;
    if (!inp('SRCLR')) P.st.sr = 0;
    else if (rise('SRCLK')) P.st.sr = (P.st.sr >> 1) | (inp('SER') ? 0x80 : 0); // SER enters QA, bits move toward QH
    if (rise('RCLK')) P.st.latch = P.st.sr;
    const oe = !inp('OE');
    'ABCDEFGH'.split('').forEach((c, i) => (P.st.out['Q' + c] = oe ? !!((P.st.latch >> (7 - i)) & 1) : null));
    P.st.out.QH_ = !!(P.st.sr & 1);
  });
defDip('ic_74hc165', '74HC165 shift register', 'Parallel-in, serial-out (read 8 switches with 3 pins).',
  ['SHLD', 'CLK', 'E', 'F', 'G', 'H', 'NQH', 'GND', 'QH', 'SER', 'A', 'B', 'C', 'D', 'CLKINH', 'VCC'], '74HC165', (P, inp, rise) => {
    P.st.sr = P.st.sr || 0;
    const clkRise = rise('CLK');
    if (!inp('SHLD')) {
      P.st.sr = 0;
      'ABCDEFGH'.split('').forEach((c, i) => { if (inp(c)) P.st.sr |= 1 << (7 - i); });
    } else if (clkRise && !inp('CLKINH')) P.st.sr = (P.st.sr >> 1) | (inp('SER') ? 0x80 : 0); // A → … → H
    P.st.out.QH = !!(P.st.sr & 1); P.st.out.NQH = !(P.st.sr & 1);
  });
defDip('ic_cd4017', 'CD4017 decade counter', 'Ten outputs light one at a time on each clock.',
  ['Q5', 'Q1', 'Q0', 'Q2', 'Q6', 'Q7', 'Q3', 'GND', 'Q8', 'Q4', 'Q9', 'CO', 'EN', 'CLK', 'RST', 'VCC'], 'CD4017', (P, inp, rise) => {
    P.st.c = P.st.c || 0;
    if (inp('RST')) P.st.c = 0;
    else if (rise('CLK') && !inp('EN')) P.st.c = (P.st.c + 1) % 10;
    for (let i = 0; i < 10; i++) P.st.out['Q' + i] = P.st.c === i;
    P.st.out.CO = P.st.c < 5;
  }, { klib: '4xxx' });
defDip('ic_74hc00', '74HC00 quad NAND', 'Four 2-input NAND gates.',
  ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC'], '74HC00', (P, inp) => {
    for (const u of '1234') P.st.out[u + 'Y'] = !(inp(u + 'A') && inp(u + 'B'));
  });
defDip('ic_74hc08', '74HC08 quad AND', 'Four 2-input AND gates.',
  ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC'], '74HC08', (P, inp) => {
    for (const u of '1234') P.st.out[u + 'Y'] = inp(u + 'A') && inp(u + 'B');
  });

/* ---------------- 555 timer ---------------- */
defDip('ic_555', 'NE555 timer', 'Astable/monostable timer. TRIG < ⅓ VCC sets, THR > ⅔ VCC resets.',
  ['GND', 'TRIG', 'OUT', 'RESET', 'CTRL', 'THR', 'DIS', 'VCC'], 'NE555P', (P, inp, rise, sim) => {
    const g = sim.v(P, 'GND'), vctl = sim.v(P, 'CTRL') - g;
    const trig = sim.v(P, 'TRIG') - g < vctl / 2, thr = sim.v(P, 'THR') - g > vctl;
    if (trig) P.st.q = true; else if (thr) P.st.q = false;
    if (sim.v(P, 'RESET') - g < 0.7) P.st.q = false;
    P.st.out = {};
    P.vis.q = !!P.st.q;
  }, {
    cat: 'Semiconductors', klib: 'Timer', sub: 'TIMER',
    stamp(P, S, x) {
      const g = P.n('GND'), vcc = P.n('VCC'), ctl = P.n('CTRL'), mid = P.internal('div');
      // Internal 5k-5k-5k divider sets the ⅔ and ⅓ thresholds.
      S.r(vcc, ctl, 5000); S.r(ctl, mid, 5000); S.r(mid, g, 5000);
      // Output: about VCC-1.5 V when high (bipolar 555), 0.1 V low.
      if (P.st.q) S.vcvs(P.n('OUT'), g, vcc, g, 1, -1.5, 10); else S.v(P.n('OUT'), g, 0.1, 10);
      if (!P.st.q) S.r(P.n('DIS'), g, 10); // discharge transistor on
    },
    def: { internalNodes: ['div'], keepPins: ['CTRL', 'DIS', 'THR', 'TRIG', 'RESET'] }
  });
// The 555 is powered even if the logic helper thinks VCC is low (4.5–16 V device).

/* =====================================================================
 * ESPSIM — modules: displays, motors, sound, sensors, instruments
 * ---------------------------------------------------------------------
 * Smart modules (LCD, OLED, NeoPixel, DHT, ultrasonic…) talk to the
 * microcontroller through the libraries in runtime.js. The library looks
 * for the module electrically: it must be powered and its data pins must
 * really be wired to the pins the sketch uses. Wrong wiring therefore
 * behaves like real hardware — the module simply doesn't respond.
 * ===================================================================== */

/* ---------------- 7-segment display ---------------- */
const SEG_PATHS = {
  A: 'M4 1 h12 l-2 3 h-8 z', B: 'M17 2 v12 l-3 -2 v-8 z', C: 'M17 16 v12 l-3 -2 v-8 z', D: 'M4 29 h12 l-2 -3 h-8 z',
  E: 'M3 16 v12 l3 -2 v-8 z', F: 'M3 2 v12 l3 -2 v-8 z', G: 'M4 15 l2 -1.5 h8 l2 1.5 l-2 1.5 h-8 z'
};
defPart({
  type: 'seg7', name: '7-segment display', cat: 'Outputs', ref: 'DS', nonlinear: true,
  desc: 'Single digit. Common-cathode or common-anode. Straddle the channel.',
  kicad: { lib: 'Display_Character', part: 'SA52-11EWA', fp: 'Display_7Segment:7SegmentLED_LTS6760_LTS6780', pins: { E: '1', D: '2', COM: '3', C: '4', DP: '5', B: '6', A: '7', COM2: '8', F: '9', G: '10' } },
  props: { common: { label: 'Common', type: 'select', def: 'cathode', options: ['cathode', 'anode'] }, color: { label: 'Colour', type: 'select', def: 'red', options: ['red', 'green', 'blue', 'yellow', 'white'] } },
  pins: () => [{ n: 'G', x: 0, y: 0 }, { n: 'F', x: 10, y: 0 }, { n: 'COM', x: 20, y: 0 }, { n: 'A', x: 30, y: 0 }, { n: 'B', x: 40, y: 0 },
  { n: 'E', x: 0, y: 60 }, { n: 'D', x: 10, y: 60 }, { n: 'COM2', x: 20, y: 60 }, { n: 'C', x: 30, y: 60 }, { n: 'DP', x: 40, y: 60 }],
  buses: () => [['COM', 'COM2']],
  box: () => [-5, -1, 50, 62],
  svg: p => {
    const col = LED_COLORS[prop(p, 'color')] || LED_COLORS.red;
    let s = R(-4, 4, 48, 52, '#1b1b1b', { rx: 2 }) + `<g transform="translate(8 13) scale(1.15)">`;
    for (const [k, d] of Object.entries(SEG_PATHS)) s += `<path class="s${k}" d="${d}" fill="${col.c}" opacity="0.08"/>`;
    s += `<circle class="sDP" cx="20" cy="29" r="1.6" fill="${col.c}" opacity="0.08"/></g>`;
    for (const pn of PARTS.seg7.pins()) s += PIN(pn.x, pn.y) + T(pn.x, pn.y ? 54 : 9, pn.n.replace('2', ''), { size: 2.4, fill: '#888' });
    return s;
  },
  paint(p, g, vis) { for (const k of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'DP']) g.querySelector('.s' + k).setAttribute('opacity', Math.max(0.08, Math.min(1, vis[k] || 0)).toFixed(2)); },
  stamp(P, S, x) {
    const ca = prop(P, 'common') === 'anode', m = LED_MODELS[prop(P, 'color')] || LED_MODELS.red, com = P.n('COM');
    for (const k of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'DP']) ca ? stampDiode(P, S, x, com, P.n(k), m, 'v' + k) : stampDiode(P, S, x, P.n(k), com, m, 'v' + k);
  },
  step(P, sim, dt) {
    const ca = prop(P, 'common') === 'anode', m = LED_MODELS[prop(P, 'color')] || LED_MODELS.red;
    for (const k of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'DP']) {
      const i = ca ? diodeCurrent(P, sim, 'COM', k, m) : diodeCurrent(P, sim, k, 'COM', m);
      P.st['i' + k] = ema(P.st['i' + k] || 0, Math.max(0, i), dt, 0.02);
      P.vis[k] = Math.min(1, Math.pow(P.st['i' + k] / 0.008, 0.6));
    }
  }
});

/* ---------------- Character LCD (I²C backpack) ---------------- */
defPart({
  type: 'lcd_i2c', name: 'LCD 16×2 (I²C)', cat: 'Outputs', ref: 'DS',
  desc: 'HD44780 LCD with PCF8574 backpack. Library: LiquidCrystal_I2C.',
  kicad: { lib: 'Connector_Generic', part: 'Conn_01x04', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', pins: { GND: '1', VCC: '2', SDA: '3', SCL: '4' } },
  props: { addr: { label: 'I²C address', type: 'select', def: '0x27', options: ['0x27', '0x3F'] }, size: { label: 'Size', type: 'select', def: '16x2', options: ['16x2', '20x4'] } },
  pins: () => modulePins(['GND', 'VCC', 'SDA', 'SCL']),
  box: p => { const big = prop(p, 'size') === '20x4'; return [-14, big ? -112 : -82, big ? 196 : 166, big ? 112 : 82]; },
  svg: p => {
    const big = prop(p, 'size') === '20x4', cols = big ? 20 : 16, rows = big ? 4 : 2, w = big ? 196 : 166, h = big ? 112 : 82;
    let s = R(-14, -h, w, h - 4, '#1f6f3a', { rx: 3, stroke: '#0b0b0b' }) + R(-8, -h + 8, w - 12, h - 26, '#111', { rx: 2 });
    s += `<rect class="bl" x="-4" y="${-h + 12}" width="${w - 20}" height="${h - 34}" fill="#9ad14b"/>`;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      s += `<rect x="${-1 + c * 8.8}" y="${-h + 16 + r * 12}" width="7.6" height="10.4" fill="rgba(0,0,0,.06)"/>`;
    }
    s += `<g class="txt"></g>`;
    ['GND', 'VCC', 'SDA', 'SCL'].forEach((n, i) => (s += R(i * 10 - 3, -6, 6, 5, '#1d1d1d') + LEG(i * 10, -2, i * 10, 0) + PIN(i * 10, 0) + T(i * 10, -8, n, { size: 2.6 })));
    return s;
  },
  paint(p, g, vis) {
    const big = prop(p, 'size') === '20x4', h = big ? 112 : 82;
    g.querySelector('.bl').setAttribute('fill', vis.on ? (vis.bl ? '#9ad14b' : '#5f7d33') : '#3c4a2a');
    const key = (vis.lines || []).join('\n') + (vis.on ? 1 : 0);
    const t = g.querySelector('.txt');
    if (t.dataset.k === key) return;
    t.dataset.k = key;
    let s = '';
    (vis.on ? vis.lines || [] : []).forEach((line, r) => {
      for (let c = 0; c < line.length; c++) if (line[c] !== ' ') s += `<text x="${2.8 + c * 8.8}" y="${-h + 24.5 + r * 12}" font-size="9.4" fill="#16240a" text-anchor="middle" font-family="ui-monospace,Menlo,Consolas,monospace">${esc(line[c])}</text>`;
    });
    t.innerHTML = s;
  },
  stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 200); },
  step(P, sim) {
    const on = powered(sim, P, 'VCC', 'GND', 3);
    if (!on) P.st.lcd = null; // losing power wipes the display
    P.vis.on = on;
    P.vis.lines = P.st.lcd ? P.st.lcd.rows.map(r => r.join('')) : [];
    P.vis.bl = P.st.lcd ? P.st.lcd.bl : true;
  }
});

/* ---------------- OLED SSD1306 ---------------- */
defPart({
  type: 'oled', name: 'OLED 128×64 (SSD1306)', cat: 'Outputs', ref: 'DS',
  desc: '0.96" monochrome I²C OLED. Library: Adafruit_SSD1306 + Adafruit_GFX.',
  kicad: { lib: 'Connector_Generic', part: 'Conn_01x04', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', pins: { GND: '1', VCC: '2', SCL: '3', SDA: '4' } },
  props: { addr: { label: 'I²C address', type: 'select', def: '0x3C', options: ['0x3C', '0x3D'] } },
  pins: () => modulePins(['GND', 'VCC', 'SCL', 'SDA'], 0),
  box: () => [-25, -82, 80, 82],
  svg: () => R(-25, -82, 80, 78, '#1d3c7a', { rx: 3 }) + R(-21, -72, 72, 44, '#050505') +
    `<image class="scr" x="-19" y="-70" width="68" height="34" preserveAspectRatio="none" style="image-rendering:pixelated"/>` +
    ['GND', 'VCC', 'SCL', 'SDA'].map((n, i) => R(i * 10 - 3, -6, 6, 5, '#1d1d1d') + LEG(i * 10, -2, i * 10, 0) + PIN(i * 10, 0) + T(i * 10, -9, n, { size: 2.6 })).join(''),
  paint(p, g, vis) {
    const img = g.querySelector('.scr');
    if (!vis.on) { img.removeAttribute('href'); img.dataset.v = ''; return; }
    if (vis.bmp && img.dataset.v !== String(vis.ver)) { img.dataset.v = String(vis.ver); img.setAttribute('href', oledToDataURL(vis.bmp, vis.inv)); }
  },
  stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 160); },
  step(P, sim) {
    const on = powered(sim, P, 'VCC', 'GND', 2.8);
    if (!on && P.st.oled) P.st.oled = null;
    P.vis.on = on && !!P.st.oled;
    if (P.st.oled) { P.vis.ver = P.st.oled.ver; P.vis.bmp = P.st.oled.shown; P.vis.inv = P.st.oled.inv; }
  }
});
// Main-thread helper: turns the 128×64 bit array into a PNG data URL.
const _oledCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
function oledToDataURL(bits, inv) {
  const c = _oledCanvas; c.width = 128; c.height = 64;
  const ctx = c.getContext('2d'), im = ctx.createImageData(128, 64);
  for (let i = 0; i < 128 * 64; i++) {
    const on = (bits.charCodeAt(i >> 3) >> (i & 7)) & 1 ^ (inv ? 1 : 0);
    im.data[i * 4] = on ? 120 : 0; im.data[i * 4 + 1] = on ? 220 : 0; im.data[i * 4 + 2] = on ? 255 : 0; im.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(im, 0, 0);
  return c.toDataURL();
}

/* ---------------- NeoPixel (WS2812B) ---------------- */
// One WS2812B in its 5050 package, centred on (x, y), size z: a white body,
// a round lens (class px<i>, coloured by paint), the three LED dies and the
// controller chip seen through it, and a notch marking pin 1.
function neoPkg(i, x, y, z) {
  const h = z / 2, r = z * 0.38;
  return `<rect x="${(x - h).toFixed(1)}" y="${(y - h).toFixed(1)}" width="${z}" height="${z}" rx="${(z * 0.08).toFixed(2)}" fill="#e9e6df" stroke="#b9b5ab" stroke-width=".3"/>` +
    `<path d="M${(x - h).toFixed(1)} ${(y - h + z * 0.22).toFixed(1)} l${(z * 0.22).toFixed(1)} ${(-z * 0.22).toFixed(1)}" stroke="#9a968c" stroke-width=".4"/>` +
    `<circle class="px${i}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="#2a2d33"/>` +
    `<g opacity=".55" pointer-events="none"><rect x="${(x - r * 0.55).toFixed(1)}" y="${(y - r * 0.45).toFixed(1)}" width="${(r * 0.5).toFixed(2)}" height="${(r * 0.4).toFixed(2)}" fill="#111"/>` +
    [[-0.35, 0.35], [0, 0.35], [0.35, 0.35]].map(([dx, dy]) => `<rect x="${(x + dx * r - r * 0.08).toFixed(2)}" y="${(y + dy * r - r * 0.08).toFixed(2)}" width="${(r * 0.16).toFixed(2)}" height="${(r * 0.16).toFixed(2)}" fill="#d8c48a"/>`).join('') + '</g>';
}
function defNeo(type, name, count, ring) {
  defPart({
    type, name, cat: 'Outputs', ref: 'D',
    desc: `${count} addressable RGB LEDs. Library: Adafruit_NeoPixel. DOUT chains to the next.`,
    kicad: { lib: 'LED', part: 'WS2812B', fp: 'LED_SMD:LED_WS2812B_PLCC4_5.0x5.0mm_P3.2mm', pins: { VCC: '1', DOUT: '2', GND: '3', DIN: '4' } },
    neoCount: count,
    pins: () => modulePins(['GND', 'VCC', 'DIN', 'DOUT']),
    // ring: true = circle, false = strip, 'matrix' = 8 wide grid (8×8 panel)
    box: () => (ring === 'matrix' ? [-6, -160, 156, 160] : ring ? (count > 12 ? [-45, -128, 120, 128] : [-25, -92, 80, 92]) : [-6, -26, count * 18 + 10, 26]),
    svg: () => {
      let s = '';
      if (ring === 'matrix') {
        // 8×8 panel, pixels numbered row by row from the top left (the usual "progressive" wiring)
        s += R(-4, -158, 152, 148, '#111', { rx: 3 });
        for (let i = 0; i < count; i++) s += neoPkg(i, 8 + (i % 8) * 18, -146 + ((i / 8) | 0) * 18, 12);
      } else if (ring) {
        // bigger rings get a bigger board so the pixels keep their spacing
        const R0 = count > 12 ? 58 : 38, c = 15, cy = count > 12 ? -68 : -50, rp = R0 - 6;
        s += `<circle cx="${c}" cy="${cy}" r="${R0}" fill="#111"/><circle cx="${c}" cy="${cy}" r="${R0 - 12}" fill="#1b1e24"/>`;
        for (let i = 0; i < count; i++) { const a = (i / count) * Math.PI * 2 - Math.PI / 2; s += neoPkg(i, c + rp * Math.cos(a), cy + rp * Math.sin(a), 7.2); }
      } else {
        s += R(-6, -24, count * 18 + 10, 18, '#111', { rx: 2 });
        for (let i = 0; i < count; i++) s += neoPkg(i, i * 18 + 4, -15, 12);
      }
      ['GND', 'VCC', 'DIN', 'DOUT'].forEach((n, i) => (s += LEG(i * 10, -5, i * 10, 0) + PIN(i * 10, 0) + T(i * 10, ring ? -8 : -1.5, n, { size: 2.4, fill: '#bbb' })));
      return s;
    },
    paint(p, g, vis) {
      const c = vis.c || [];
      for (let i = 0; i < count; i++) {
        const v = c[i] || 0, r = (v >> 16) & 255, gg = (v >> 8) & 255, b = v & 255;
        const el = g.querySelector('.px' + i);
        el.setAttribute('fill', v ? `rgb(${Math.min(255, 40 + r)},${Math.min(255, 40 + gg)},${Math.min(255, 40 + b)})` : '#2a2d33');
        el.style.filter = v ? `drop-shadow(0 0 3px rgb(${r},${gg},${b}))` : '';
      }
    },
    stamp(P, S) {
      const c = P.st.c || [];
      let sum = 0; for (const v of c) sum += ((v >> 16) & 255) + ((v >> 8) & 255) + (v & 255);
      const i = 0.0006 * count + (sum / 255) * 0.0117; // ≈ 12 mA per fully-lit channel
      S.r(P.n('VCC'), P.n('GND'), 5 / i);
    },
    step(P, sim) {
      const on = powered(sim, P, 'VCC', 'GND', 2.7);
      const d = on ? sim.neoData(P) : null;
      P.st.c = d ? d.slice(0, count) : [];
      P.vis.c = P.st.c;
    }
  });
}
defNeo('neopixel_ring', 'NeoPixel ring (12)', 12, true);
defNeo('neopixel_strip', 'NeoPixel strip (8)', 8, false);
defNeo('neopixel_ring16', 'NeoPixel ring (16)', 16, true);
defNeo('neopixel_ring24', 'NeoPixel ring (24)', 24, true);
defNeo('neopixel_strip30', 'NeoPixel strip (30)', 30, false);
defNeo('neopixel_matrix', 'NeoPixel matrix (8×8)', 64, 'matrix');

/* ---------------- Servo ---------------- */
defPart({
  type: 'servo', name: 'Micro servo (SG90)', cat: 'Outputs', ref: 'M',
  desc: '0–180° hobby servo. Brown GND, red V+, orange signal. Library: Servo / ESP32Servo.',
  kicad: { lib: 'Motor', part: 'Motor_Servo', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x03_P2.54mm_Vertical', pins: { GND: '1', 'V+': '2', SIG: '3' } },
  pins: () => modulePins(['GND', 'V+', 'SIG']),
  box: () => [-30, -80, 80, 80],
  svg: () => L(0, 0, 0, -14, '#6b3b1f', 1.6) + L(10, 0, 10, -14, '#d33', 1.6) + L(20, 0, 20, -14, '#f39c12', 1.6) +
    R(-20, -54, 60, 40, '#2a66c9', { rx: 3 }) + R(-28, -40, 76, 6, '#2a66c9', { rx: 2 }) + C(25, -44, 10, '#ffffff', { op: 0.9 }) +
    `<g class="horn"><path d="M25 -44 m-3.5 0 l2 -24 h3 l2 24 z" fill="#f4f4f4" stroke="#bbb" stroke-width="0.4"/><circle cx="25" cy="-44" r="4.5" fill="#f4f4f4" stroke="#bbb" stroke-width="0.4"/></g>` +
    T(5, -20, 'SG90', { size: 4 }) + `<text class="ang" x="0" y="-60" font-size="4.5" fill="#cfe2ff" text-anchor="middle">0°</text>` + PIN(0, 0) + PIN(10, 0) + PIN(20, 0),
  paint(p, g, vis) {
    g.querySelector('.horn').setAttribute('transform', `rotate(${(vis.a || 0) - 90} 25 -44)`);
    g.querySelector('.ang').textContent = Math.round(vis.a || 0) + '°';
  },
  stamp(P, S) { S.r(P.n('V+'), P.n('GND'), P.st.moving ? 25 : 500); },
  step(P, sim, dt) {
    const on = powered(sim, P, 'V+', 'GND', 3);
    const src = on ? sim.mcuPinOnNet(P, 'SIG') : null;
    let target = P.st.a || 0;
    if (src && src.pin.servo != null) target = src.pin.servo;
    // Real servos move ~60° per 0.1 s.
    const a = P.st.a || 0, maxStep = 600 * dt;
    P.st.moving = Math.abs(target - a) > 0.5;
    P.st.a = a + Math.max(-maxStep, Math.min(maxStep, target - a));
    P.vis.a = P.st.a;
  }
});

/* ---------------- DC motor & robot car ---------------- */
defPart({
  type: 'dc_motor', name: 'DC motor', cat: 'Outputs', ref: 'M',
  desc: 'Hobby motor. Speed and direction follow the voltage. Never drive from a GPIO directly.',
  kicad: { lib: 'Motor', part: 'Motor_DC', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical', pins: { A: '1', B: '2' } },
  props: { r: { label: 'Winding resistance', type: 'eng', def: '10', unit: 'Ω' }, vr: { label: 'Rated voltage', type: 'eng', def: '6', unit: 'V' } },
  pins: () => [{ n: 'A', x: 0, y: 0 }, { n: 'B', x: 20, y: 0 }],
  box: () => [-20, -60, 60, 60],
  svg: () => LEG(0, 0, 4, -12) + LEG(20, 0, 16, -12) + R(-10, -48, 40, 36, '#b9bec5', { rx: 6 }) + R(-4, -52, 28, 6, '#d8a23a', { rx: 1 }) +
    `<g class="rot"><circle cx="10" cy="-30" r="12" fill="#e4e6ea" stroke="#999"/><rect x="8.5" y="-42" width="3" height="24" fill="#555"/></g>` + PIN(0, 0) + PIN(20, 0),
  paint(p, g, vis) { g.querySelector('.rot').setAttribute('transform', `rotate(${(vis.ang || 0) % 360} 10 -30)`); },
  stamp(P, S) { S.r(P.n('A'), P.n('B'), propNum(P, 'r')); },
  step(P, sim, dt) {
    const v = sim.v(P, 'A') - sim.v(P, 'B');
    P.st.spd = ema(P.st.spd || 0, v / propNum(P, 'vr'), dt, 0.15);
    P.st.ang = ((P.st.ang || 0) + P.st.spd * 900 * dt) % 360;
    P.vis.ang = P.st.ang; P.vis.i = v / propNum(P, 'r'); P.vis.rpm = P.st.spd * 9000;
  }
});
defPart({
  type: 'robot_2wd', name: '2WD robot car', cat: 'Outputs', ref: 'M',
  desc: 'Chassis with two geared motors (left/right terminals).',
  kicad: { lib: 'Connector_Generic', part: 'Conn_01x04', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', pins: { 'L+': '1', 'L-': '2', 'R-': '3', 'R+': '4' } },
  pins: () => [{ n: 'L+', x: 0, y: 0 }, { n: 'L-', x: 10, y: 0 }, { n: 'R-', x: 70, y: 0 }, { n: 'R+', x: 80, y: 0 }],
  box: () => [-20, -110, 120, 110],
  svg: () => {
    let s = R(-6, -100, 92, 90, '#c8a050', { rx: 10, op: 0.95 }) + R(10, -80, 60, 40, '#2b2f36', { rx: 3 });
    for (const [x, c] of [[-18, 'l'], [86, 'r']]) s += R(x, -86, 12, 46, '#1b1b1b', { rx: 4 }) + `<g class="${c}">${[0, 1, 2, 3, 4].map(i => R(x, -84 + i * 9, 12, 2, '#555')).join('')}</g>`;
    s += C(40, -20, 5, '#888') + T(40, -58, '2WD', { size: 8, fill: '#e8e8e8', weight: 700 });
    for (const n of ['L+', 'L-', 'R-', 'R+']) { const x = { 'L+': 0, 'L-': 10, 'R-': 70, 'R+': 80 }[n]; s += LEG(x, -10, x, 0) + PIN(x, 0) + T(x, -12, n, { size: 2.6, fill: '#222' }); }
    return s;
  },
  paint(p, g, vis) {
    g.querySelector('.l').setAttribute('transform', `translate(0 ${((vis.la || 0) % 9 + 9) % 9})`);
    g.querySelector('.r').setAttribute('transform', `translate(0 ${((vis.ra || 0) % 9 + 9) % 9})`);
  },
  stamp(P, S) { S.r(P.n('L+'), P.n('L-'), 5); S.r(P.n('R+'), P.n('R-'), 5); },
  step(P, sim, dt) {
    const vl = sim.v(P, 'L+') - sim.v(P, 'L-'), vr = sim.v(P, 'R+') - sim.v(P, 'R-');
    P.st.la = (P.st.la || 0) - vl * 6 * dt * 10; P.st.ra = (P.st.ra || 0) - vr * 6 * dt * 10;
    P.vis.la = P.st.la; P.vis.ra = P.st.ra; P.vis.i = (vl + vr) / 5;
  }
});

/* ---------------- Buzzer ---------------- */
defPart({
  type: 'buzzer', name: 'Piezo buzzer', cat: 'Outputs', ref: 'BZ',
  desc: 'Passive: plays tone() frequencies. Active: beeps on DC.',
  kicad: { lib: 'Device', part: 'Buzzer', fp: 'Buzzer_Beeper:Buzzer_12x9.5RM7.6', pins: { P: '1', N: '2' } },
  props: { kind: { label: 'Type', type: 'select', def: 'passive', options: ['passive', 'active'] } },
  pins: () => [{ n: 'P', x: 0, y: 0, label: '+' }, { n: 'N', x: 20, y: 0, label: '−' }],
  box: () => [-10, -42, 40, 42],
  svg: () => LEG(0, 0, 0, -8) + LEG(20, 0, 20, -8) + C(10, -24, 17, '#1b1b1b') + C(10, -24, 4, '#333') +
    `<g class="waves" opacity="0"><path d="M30 -32 q5 8 0 16 M34 -36 q8 12 0 24" fill="none" stroke="#5ad1ff" stroke-width="1"/></g>` +
    T(0, -8, '+', { size: 4, fill: '#d33' }) + PIN(0, 0) + PIN(20, 0),
  paint(p, g, vis) { g.querySelector('.waves').setAttribute('opacity', vis.f ? 1 : 0); },
  stamp(P, S) { S.r(P.n('P'), P.n('N'), prop(P, 'kind') === 'active' ? 200 : 1000); },
  step(P, sim, dt) {
    const v = sim.v(P, 'P') - sim.v(P, 'N');
    let f = 0;
    if (prop(P, 'kind') === 'active') f = v > 2 ? 2300 : 0;
    else {
      const src = sim.mcuPinOnNet(P, 'P') || sim.mcuPinOnNet(P, 'N');
      if (src && src.pin.tone) f = src.pin.tone;
      else f = sim.edgeFreq(P, v > 1.0, dt); // e.g. driven by a 555
    }
    P.vis.f = f; P.vis.vol = Math.min(1, Math.abs(v) / 5);
  }
});

/* ---------------- Relay module ---------------- */
defPart({
  type: 'relay', name: 'Relay module (1-ch)', cat: 'Outputs', ref: 'K',
  desc: '5 V relay with driver. IN high energises the coil: COM connects to NO.',
  kicad: { lib: 'Relay', part: 'SRD-05VDC-SL-C', fp: 'Relay_THT:Relay_SPDT_SANYOU_SRD_Series_Form_C', pins: { VCC: '1', GND: '2', IN: '3', NO: '4', COM: '5', NC: '6' } },
  props: { trigger: { label: 'Trigger', type: 'select', def: 'high', options: ['high', 'low'] } },
  pins: () => [{ n: 'VCC', x: 0, y: 0 }, { n: 'GND', x: 10, y: 0 }, { n: 'IN', x: 20, y: 0 }, { n: 'NO', x: 0, y: -80 }, { n: 'COM', x: 10, y: -80 }, { n: 'NC', x: 20, y: -80 }],
  box: () => [-8, -80, 50, 80],
  svg: () => R(-8, -76, 48, 72, '#1f5bb5', { rx: 2 }) + R(-4, -60, 40, 30, '#2a6be0', { rx: 1, stroke: '#123' }) + T(16, -44, 'RELAY', { size: 4.4 }) + T(16, -38, '5V', { size: 3.6 }) +
    R(-6, -78, 32, 10, '#2c8a3c', { rx: 1 }) + C(30, -20, 2, '#333') + C(30, -20, 2, '#ff3b30', { cls: 'led', op: 0 }) +
    ['VCC', 'GND', 'IN'].map((n, i) => LEG(i * 10, -4, i * 10, 0) + PIN(i * 10, 0) + T(i * 10, -7, n, { size: 2.6 })).join('') +
    ['NO', 'COM', 'NC'].map((n, i) => PIN(i * 10, -80) + T(i * 10, -71, n, { size: 2.6 })).join(''),
  paint(p, g, vis) { g.querySelector('.led').setAttribute('opacity', vis.on ? 1 : 0); },
  stamp(P, S) {
    S.r(P.n('IN'), P.n('GND'), 4700);
    if (P.st.on) S.r(P.n('VCC'), P.n('GND'), 70);
    S.r(P.n('COM'), P.n(P.st.on ? 'NO' : 'NC'), 0.05);
  },
  step(P, sim) {
    const pw = powered(sim, P, 'VCC', 'GND', 3.5), vin = sim.v(P, 'IN') - sim.v(P, 'GND');
    const want = pw && (prop(P, 'trigger') === 'high' ? vin > 2 : vin < 1.0 && sim.v(P, 'VCC') - vin > 2);
    if (want !== !!P.st.on) { P.st.on = want; P.vis.click = (P.vis.click || 0) + 1; }
    P.vis.on = !!P.st.on;
  }
});

/* ---------------- Sensors ---------------- */
defPart({
  type: 'hcsr04', name: 'Ultrasonic sensor (HC-SR04)', cat: 'Sensors', ref: 'U',
  desc: 'Measures 2–400 cm. Trigger a 10 µs pulse, time ECHO with pulseIn(). Needs 5 V.',
  kicad: { lib: 'Connector_Generic', part: 'Conn_01x04', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', pins: { VCC: '1', TRIG: '2', ECHO: '3', GND: '4' } },
  controls: () => [{ key: 'cm', label: 'Distance (cm)', min: 2, max: 400, step: 1, def: 100 }],
  pins: () => modulePins(['VCC', 'TRIG', 'ECHO', 'GND']),
  box: () => [-25, -48, 80, 48],
  svg: () => R(-25, -46, 80, 42, '#1f5bb5', { rx: 2 }) + C(-6, -26, 14, '#c9ccd1', { stroke: '#777' }) + C(-6, -26, 9, '#3a3d43') + C(36, -26, 14, '#c9ccd1', { stroke: '#777' }) + C(36, -26, 9, '#3a3d43') +
    `<text class="d" x="15" y="-40" font-size="4" fill="#fff" text-anchor="middle">100 cm</text>` +
    ['VCC', 'TRIG', 'ECHO', 'GND'].map((n, i) => LEG(i * 10, -4, i * 10, 0) + PIN(i * 10, 0) + T(i * 10, -6, n, { size: 2.4 })).join(''),
  paint(p, g, vis) { g.querySelector('.d').textContent = (vis.cm != null ? vis.cm : 100) + ' cm'; },
  stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 330); S.v(P.n('ECHO'), P.n('GND'), 0, 1000); },
  step(P) { P.vis.cm = P.st.cm != null ? P.st.cm : 100; },
  input(P, k, v) { if (k === 'cm') P.st.cm = +v; }
});
defPart({
  type: 'dht22', name: 'Temperature & humidity (DHT22)', cat: 'Sensors', ref: 'U',
  desc: 'Digital T/RH sensor on one data pin. Library: DHT. (DHT11 also selectable.)',
  kicad: { lib: 'Sensor', part: 'DHT11', fp: 'Sensor:Aosong_DHT11_5.5x12.0_P2.54mm', pins: { VCC: '1', DATA: '2', NC: '3', GND: '4' } },
  props: { model: { label: 'Model', type: 'select', def: 'DHT22', options: ['DHT22', 'DHT11'] } },
  controls: () => [{ key: 't', label: 'Temperature (°C)', min: -40, max: 80, step: 0.1, def: 24 }, { key: 'h', label: 'Humidity (%)', min: 0, max: 100, step: 0.5, def: 55 }],
  pins: () => modulePins(['VCC', 'DATA', 'NC', 'GND']),
  box: () => [-6, -52, 42, 52],
  svg: p => R(-4, -50, 38, 46, prop(p, 'model') === 'DHT11' ? '#2e7bd6' : '#f2f2f2', { rx: 3, stroke: '#999' }) +
    [0, 1, 2, 3, 4, 5].map(i => R(2, -46 + i * 6, 26, 3, '#c9ccd1')).join('') + `<text class="v" x="15" y="-8" font-size="3.4" fill="#333" text-anchor="middle"></text>` +
    ['VCC', 'DATA', 'NC', 'GND'].map((n, i) => LEG(i * 10, -4, i * 10, 0) + PIN(i * 10, 0) + T(i * 10, 4.5, n, { size: 2.4, fill: '#999' })).join(''),
  paint(p, g, vis) { g.querySelector('.v').textContent = `${(vis.t ?? 24).toFixed(1)}°C ${(vis.h ?? 55).toFixed(0)}%`; },
  stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 3000); },
  step(P) { P.vis.t = P.st.t ?? 24; P.vis.h = P.st.h ?? 55; },
  input(P, k, v) { P.st[k] = +v; }
});
defPart({
  type: 'pir', name: 'Motion sensor (PIR)', cat: 'Sensors', ref: 'U', interact: 'toggle',
  desc: 'HC-SR501. OUT goes high (3.3 V) while motion is seen. Click to wave.',
  kicad: { lib: 'Connector_Generic', part: 'Conn_01x03', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x03_P2.54mm_Vertical', pins: { VCC: '1', OUT: '2', GND: '3' } },
  pins: () => modulePins(['VCC', 'OUT', 'GND']),
  box: () => [-16, -60, 52, 60],
  svg: () => R(-16, -58, 52, 54, '#1c7a3c', { rx: 2 }) + `<circle class="dome" cx="10" cy="-32" r="20" fill="#f1f1ee" stroke="#bbb"/>` +
    `<text class="m" x="10" y="-30" font-size="4" fill="#c0392b" text-anchor="middle"></text>` +
    ['VCC', 'OUT', 'GND'].map((n, i) => LEG(i * 10, -4, i * 10, 0) + PIN(i * 10, 0) + T(i * 10, -6, n, { size: 2.4 })).join(''),
  paint(p, g, vis) { g.querySelector('.m').textContent = vis.on ? 'MOTION' : ''; g.querySelector('.dome').setAttribute('fill', vis.on ? '#ffe9e0' : '#f1f1ee'); },
  stamp(P, S, x, sim) {
    const g = P.n('GND');
    S.r(P.n('VCC'), g, 50000);
    if (P.st.pw) S.v(P.n('OUT'), g, P.st.on ? 3.3 : 0, 200);
  },
  step(P, sim) { P.st.pw = powered(sim, P, 'VCC', 'GND', 4); P.vis.on = !!P.st.on; },
  input(P, k, v) { if (k === 'toggle') P.st.on = !P.st.on; }
});
defPart({
  type: 'bmp280', name: 'Pressure sensor (BMP280)', cat: 'Sensors', ref: 'U',
  desc: 'I²C barometric pressure & temperature (addr 0x76). Library: Adafruit_BMP280.',
  kicad: { lib: 'Sensor_Pressure', part: 'BMP280', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', pins: { VCC: '1', GND: '2', SCL: '3', SDA: '4' } },
  props: { addr: { label: 'I²C address', type: 'select', def: '0x76', options: ['0x76', '0x77'] } },
  controls: () => [{ key: 't', label: 'Temperature (°C)', min: -40, max: 85, step: 0.1, def: 22 }, { key: 'p', label: 'Pressure (hPa)', min: 300, max: 1100, step: 0.5, def: 1013.25 }],
  pins: () => modulePins(['VCC', 'GND', 'SCL', 'SDA']),
  box: () => [-6, -30, 42, 30],
  svg: () => moduleSvg(['VCC', 'GND', 'SCL', 'SDA'], 42, 30, '#5b2c83', 'BMP280') + R(12, -20, 6, 6, '#c9ccd1'),
  stamp(P, S) { S.r(P.n('VCC'), P.n('GND'), 1e4); },
  input(P, k, v) { P.st[k] = +v; }
});
defPart({
  type: 'tcs3200', name: 'Colour sensor (TCS3200)', cat: 'Sensors', ref: 'U',
  desc: 'Light-to-frequency colour sensor. S0/S1 scale, S2/S3 pick the filter.',
  kicad: { lib: 'Connector_Generic', part: 'Conn_01x07', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x07_P2.54mm_Vertical', pins: { S0: '1', S1: '2', S2: '3', S3: '4', OUT: '5', VCC: '6', GND: '7' } },
  controls: () => [{ key: 'r', label: 'Red', min: 0, max: 255, step: 1, def: 200 }, { key: 'g', label: 'Green', min: 0, max: 255, step: 1, def: 80 }, { key: 'b', label: 'Blue', min: 0, max: 255, step: 1, def: 40 }],
  pins: () => modulePins(['S0', 'S1', 'S2', 'S3', 'OUT', 'VCC', 'GND']),
  box: () => [-6, -50, 72, 50],
  svg: () => moduleSvg(['S0', 'S1', 'S2', 'S3', 'OUT', 'VCC', 'GND'], 72, 50, '#1d1f24', 'TCS3200') + `<rect class="sw" x="20" y="-38" width="20" height="16" rx="2" fill="#c84"/>` +
    [0, 1, 2, 3].map(i => C(16 + (i % 2) * 28, -40 + (i >> 1) * 20, 2.5, '#fff', { op: 0.85 })).join(''),
  paint(p, g, vis) { g.querySelector('.sw').setAttribute('fill', `rgb(${vis.r ?? 200},${vis.g ?? 80},${vis.b ?? 40})`); },
  stamp(P, S) {
    const g = P.n('GND');
    S.r(P.n('VCC'), g, 2000);
    if (P.st.pw && P.st.f > 0) S.v(P.n('OUT'), g, P.st.hi ? 5 : 0, 100);
  },
  step(P, sim) {
    P.st.pw = powered(sim, P, 'VCC', 'GND', 2.7);
    const s0 = logicIn(sim, P, 'S0'), s1 = logicIn(sim, P, 'S1'), s2 = logicIn(sim, P, 'S2'), s3 = logicIn(sim, P, 'S3');
    const scale = s0 ? (s1 ? 1 : 0.2) : (s1 ? 0.02 : 0);
    const r = P.st.r ?? 200, gg = P.st.g ?? 80, b = P.st.b ?? 40;
    const chan = !s2 && !s3 ? r : !s2 && s3 ? b : s2 && !s3 ? (r + gg + b) / 3 : gg;
    P.st.f = P.st.pw ? Math.round(600000 * scale * (chan / 255)) : 0;
    P.st.hi = !P.st.hi;
    sim.setNetFreq(P, 'OUT', P.st.f);
    Object.assign(P.vis, { r, g: gg, b, f: P.st.f });
  },
  input(P, k, v) { P.st[k] = +v; }
});
defPart({
  type: 'joystick', name: 'Joystick (2-axis)', cat: 'Inputs', ref: 'U',
  desc: 'Two pots (VRX/VRY) and a push switch (SW to GND).',
  kicad: { lib: 'Connector_Generic', part: 'Conn_01x05', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x05_P2.54mm_Vertical', pins: { GND: '1', VCC: '2', VRX: '3', VRY: '4', SW: '5' } },
  controls: () => [{ key: 'x', label: 'X', min: 0, max: 1, step: 0.001, def: 0.5 }, { key: 'y', label: 'Y', min: 0, max: 1, step: 0.001, def: 0.5 }, { key: 'sw', label: 'Press', type: 'hold' }],
  pins: () => modulePins(['GND', 'VCC', 'VRX', 'VRY', 'SW']),
  box: () => [-14, -66, 68, 66],
  svg: () => R(-14, -64, 68, 60, '#1d1f24', { rx: 3 }) + C(20, -36, 22, '#2e3138') + `<circle class="stick" cx="20" cy="-36" r="11" fill="#111" stroke="#444"/>` +
    ['GND', 'VCC', 'VRX', 'VRY', 'SW'].map((n, i) => LEG(i * 10, -4, i * 10, 0) + PIN(i * 10, 0) + T(i * 10, -6, n, { size: 2.4 })).join(''),
  paint(p, g, vis) {
    const s = g.querySelector('.stick');
    s.setAttribute('cx', 20 + ((vis.x ?? 0.5) - 0.5) * 24); s.setAttribute('cy', -36 + ((vis.y ?? 0.5) - 0.5) * 24);
    s.setAttribute('fill', vis.sw ? '#444' : '#111');
  },
  stamp(P, S) {
    const v = P.n('VCC'), g = P.n('GND'), X = P.st.x ?? 0.5, Y = P.st.y ?? 0.5;
    S.r(v, P.n('VRX'), Math.max(1, 1e4 * (1 - X))); S.r(P.n('VRX'), g, Math.max(1, 1e4 * X));
    S.r(v, P.n('VRY'), Math.max(1, 1e4 * (1 - Y))); S.r(P.n('VRY'), g, Math.max(1, 1e4 * Y));
    if (P.st.sw) S.r(P.n('SW'), g, 0.1);
  },
  step(P) { P.vis.x = P.st.x ?? 0.5; P.vis.y = P.st.y ?? 0.5; P.vis.sw = !!P.st.sw; },
  input(P, k, v) { P.st[k] = k === 'sw' ? !!v : +v; }
});
const KEYPAD_LABELS = ['1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', 'C', '*', '0', '#', 'D'];
defPart({
  type: 'keypad', name: 'Keypad 4×4', cat: 'Inputs', ref: 'SW', interact: 'keys',
  desc: 'Membrane matrix keypad. Library: Keypad. Click and hold keys.',
  kicad: { lib: 'Connector_Generic', part: 'Conn_01x08', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x08_P2.54mm_Vertical', pins: { R1: '1', R2: '2', R3: '3', R4: '4', C1: '5', C2: '6', C3: '7', C4: '8' } },
  pins: () => modulePins(['R1', 'R2', 'R3', 'R4', 'C1', 'C2', 'C3', 'C4']),
  box: () => [-10, -110, 90, 110],
  svg: () => {
    let s = R(-10, -108, 90, 96, '#1e1e1e', { rx: 4 });
    KEYPAD_LABELS.forEach((k, i) => {
      const cx = 1 + (i % 4) * 20, cy = -103 + Math.floor(i / 4) * 22;
      s += `<rect class="k${i}" x="${cx}" y="${cy}" width="16" height="18" rx="2" fill="${/[A-D]/.test(k) ? '#c0392b' : '#3a6fd8'}"/>` + T(cx + 8, cy + 12, k, { size: 7, weight: 700 });
    });
    return s + L(-2, -12, 72, -12, '#333', 3) + ['R1', 'R2', 'R3', 'R4', 'C1', 'C2', 'C3', 'C4'].map((n, i) => LEG(i * 10, -12, i * 10, 0) + PIN(i * 10, 0) + T(i * 10, -14, n, { size: 2.2, fill: '#ccc' })).join('');
  },
  hitKey(lx, ly) {
    const c = Math.floor((lx - 1) / 20), r = Math.floor((ly + 103) / 22);
    if (c >= 0 && c < 4 && r >= 0 && r < 4) return 'k' + (r * 4 + c);
    return null;
  },
  paint(p, g, vis) { for (let i = 0; i < 16; i++) g.querySelector('.k' + i).setAttribute('opacity', vis['k' + i] ? 0.55 : 1); },
  stamp(P, S) { for (let i = 0; i < 16; i++) if (P.st['k' + i]) S.r(P.n('R' + ((i >> 2) + 1)), P.n('C' + ((i & 3) + 1)), 50); },
  step(P) { for (let i = 0; i < 16; i++) P.vis['k' + i] = !!P.st['k' + i]; },
  input(P, k, v) { if (/^k\d+$/.test(k)) P.st[k] = !!v; }
});

/* ---------------- Instruments ---------------- */
defPart({
  type: 'multimeter', name: 'Multimeter', cat: 'Instruments', ref: 'MM', instrument: true,
  desc: 'Measures DC/AC voltage, current (in series) and resistance. Wire COM and V/A.',
  props: { mode: { label: 'Mode', type: 'select', def: 'V', options: ['V', 'VAC', 'A', 'mA', 'Ω'] } },
  pins: () => [{ n: 'COM', x: 0, y: 0 }, { n: 'VA', x: 30, y: 0, label: 'V/Ω/A' }],
  box: () => [-10, -86, 50, 86],
  svg: p => R(-10, -84, 50, 80, '#e6b422', { rx: 5, stroke: '#7a5d0c' }) + R(-4, -78, 38, 18, '#9fb58c', { rx: 1 }) +
    `<text class="disp" x="15" y="-65" font-size="8" fill="#152a12" text-anchor="middle" font-family="ui-monospace,monospace">----</text>` +
    `<circle cx="15" cy="-38" r="12" fill="#2b2b2b"/>` + T(15, -36, prop(p, 'mode'), { size: 6, weight: 700 }) +
    C(0, -12, 3.5, '#111') + C(30, -12, 3.5, '#b11') + T(0, -17, 'COM', { size: 3, fill: '#222' }) + T(30, -17, 'VΩA', { size: 3, fill: '#222' }) +
    L(0, -12, 0, 0, '#111', 1.6) + L(30, -12, 30, 0, '#b11', 1.6) + PIN(0, 0) + PIN(30, 0),
  paint(p, g, vis) { g.querySelector('.disp').textContent = vis.text || '----'; },
  stamp(P, S) {
    const a = P.n('VA'), c = P.n('COM'), mode = prop(P, 'mode');
    if (mode === 'A' || mode === 'mA') S.r(a, c, mode === 'A' ? 0.01 : 1);
    else if (mode === 'Ω') S.i(a, c, 1e-3); // 1 mA test current pushed out of the V/Ω jack
    else S.r(a, c, 1e7);
  },
  step(P, sim, dt) {
    const v = sim.v(P, 'VA') - sim.v(P, 'COM'), mode = prop(P, 'mode');
    let t;
    if (mode === 'V') t = Math.abs(v) < 10 ? v.toFixed(3) + ' V' : v.toFixed(2) + ' V';
    else if (mode === 'VAC') { P.st.ms = ema(P.st.ms || 0, v * v, dt, 0.2); t = Math.sqrt(P.st.ms).toFixed(2) + ' V~'; }
    else if (mode === 'A') t = (v / 0.01).toFixed(3) + ' A';
    else if (mode === 'mA') t = (v / 1 * 1000).toFixed(2) + ' mA';
    else { const r = v / 1e-3; t = r > 4e7 || r < 0 ? 'OL' : fmtEng(r, 'Ω'); }
    P.vis.text = t;
  }
});
defPart({
  type: 'oscilloscope', name: 'Oscilloscope', cat: 'Instruments', ref: 'OS', instrument: true,
  desc: 'Two-channel scope. Set time/div and volts/div in the inspector.',
  props: { tdiv: { label: 'Time / div', type: 'eng', def: '10m', unit: 's' }, vdiv: { label: 'Volts / div', type: 'eng', def: '1', unit: 'V' } },
  pins: () => [{ n: 'CH1', x: 0, y: 0 }, { n: 'CH2', x: 20, y: 0 }, { n: 'GND', x: 40, y: 0 }],
  box: () => [-20, -100, 124, 100],
  svg: p => {
    let s = R(-20, -98, 124, 94, '#2b2f36', { rx: 4, stroke: '#111' }) + R(-14, -92, 100, 72, '#071610', { rx: 1 });
    for (let i = 1; i < 10; i++) s += L(-14 + i * 10, -92, -14 + i * 10, -20, '#163a26', 0.3);
    for (let i = 1; i < 8; i++) s += L(-14, -92 + i * 9, 86, -92 + i * 9, '#163a26', 0.3);
    s += `<polyline class="t1" fill="none" stroke="#f5d33a" stroke-width="0.8"/><polyline class="t2" fill="none" stroke="#5ad1ff" stroke-width="0.8"/>`;
    s += T(96, -80, fmtEng(propNum(p, 'tdiv'), 's'), { size: 3.2, fill: '#ccc' }) + T(96, -72, fmtEng(propNum(p, 'vdiv'), 'V'), { size: 3.2, fill: '#ccc' }) + T(96, -64, '/div', { size: 2.8, fill: '#888' });
    s += `<text class="m1" x="-12" y="-14" font-size="3.2" fill="#f5d33a"></text>`;
    s += [['CH1', 0, '#f5d33a'], ['CH2', 20, '#5ad1ff'], ['GND', 40, '#888']].map(([n, x, c]) => C(x, -10, 3, c) + L(x, -10, x, 0, c, 1.4) + PIN(x, 0) + T(x, -15, n, { size: 2.8, fill: '#ccc' })).join('');
    return s;
  },
  paint(p, g, vis) {
    const vd = propNum(p, 'vdiv');
    for (const [k, cls] of [['a', 't1'], ['b', 't2']]) {
      const d = vis[k] || [];
      g.querySelector('.' + cls).setAttribute('points', d.map((v, i) => `${(-14 + i * 100 / Math.max(1, d.length - 1)).toFixed(1)},${(-56 - Math.max(-4.2, Math.min(4.2, v / vd)) * 9).toFixed(1)}`).join(' '));
    }
    g.querySelector('.m1').textContent = vis.m1 || '';
  },
  stamp(P, S) { S.r(P.n('CH1'), P.n('GND'), 1e6); S.r(P.n('CH2'), P.n('GND'), 1e6); },
  step(P, sim, dt) {
    const span = propNum(P, 'tdiv') * 10, N = 200;
    P.st.buf = P.st.buf || { a: [], b: [], acc: 0 };
    const B = P.st.buf;
    B.acc += dt;
    if (B.acc >= span / N) {
      B.acc = 0;
      B.a.push(sim.v(P, 'CH1') - sim.v(P, 'GND')); B.b.push(sim.v(P, 'CH2') - sim.v(P, 'GND'));
      if (B.a.length > N) { B.a.shift(); B.b.shift(); }
    }
    P.vis.a = B.a; P.vis.b = B.b;
    const mx = Math.max(...B.a, 0), mn = Math.min(...B.a, 0);
    P.vis.m1 = B.a.length ? `CH1 ${mn.toFixed(2)}…${mx.toFixed(2)} V` : '';
  }
});
defPart({
  type: 'freq_counter', name: 'Frequency counter', cat: 'Instruments', ref: 'FC', instrument: true,
  desc: 'Counts rising edges on IN (1 s gate) or reads a module\'s output frequency.',
  pins: () => [{ n: 'IN', x: 0, y: 0 }, { n: 'GND', x: 20, y: 0 }],
  box: () => [-14, -40, 50, 40],
  svg: () => R(-14, -38, 50, 34, '#2b2f36', { rx: 3 }) + R(-10, -34, 42, 14, '#0b1a10') + `<text class="d" x="11" y="-24" font-size="6.4" fill="#4dff7c" text-anchor="middle" font-family="ui-monospace,monospace">0 Hz</text>` +
    LEG(0, -4, 0, 0) + LEG(20, -4, 20, 0) + PIN(0, 0) + PIN(20, 0) + T(0, -8, 'IN', { size: 3 }) + T(20, -8, 'GND', { size: 3 }),
  paint(p, g, vis) { g.querySelector('.d').textContent = fmtEng(vis.f || 0, 'Hz'); },
  stamp(P, S) { S.r(P.n('IN'), P.n('GND'), 1e6); },
  step(P, sim, dt) {
    const meta = sim.netFreqOf(P, 'IN');
    P.vis.f = meta != null ? meta : sim.edgeFreq(P, sim.v(P, 'IN') - sim.v(P, 'GND') > 1.5, dt, 1);
  }
});
defPart({
  type: 'cell_checker', name: 'Cell checker (1S–8S)', cat: 'Instruments', ref: 'U', instrument: true,
  desc: 'Shows pack and per-cell voltage; beeps when a cell drops below the alarm.',
  props: { cells: { label: 'Cells', type: 'select', def: '3', options: ['1', '2', '3', '4', '5', '6', '7', '8'] }, alarm: { label: 'Alarm per cell', type: 'eng', def: '3.3', unit: 'V' } },
  pins: () => [{ n: 'N', x: 0, y: 0, label: '−' }, { n: 'P', x: 20, y: 0, label: '+' }],
  box: () => [-14, -42, 50, 42],
  svg: () => R(-14, -40, 50, 36, '#1b1b1b', { rx: 3 }) + R(-10, -36, 42, 18, '#300') + `<text class="d" x="11" y="-24" font-size="5.6" fill="#ff4d4d" text-anchor="middle" font-family="ui-monospace,monospace">--</text>` +
    `<text class="c" x="11" y="-10" font-size="3.4" fill="#ccc" text-anchor="middle"></text>` + LEG(0, -4, 0, 0) + LEG(20, -4, 20, 0) + PIN(0, 0) + PIN(20, 0),
  paint(p, g, vis) { g.querySelector('.d').textContent = vis.v != null ? vis.v.toFixed(2) + 'V' : '--'; g.querySelector('.c').textContent = vis.cell != null ? `cell ${vis.cell.toFixed(2)}V${vis.beep ? ' ALARM' : ''}` : ''; },
  stamp(P, S) { S.r(P.n('P'), P.n('N'), 5000); },
  step(P, sim, dt) {
    const v = sim.v(P, 'P') - sim.v(P, 'N'), n = +prop(P, 'cells');
    P.vis.v = v; P.vis.cell = v / n;
    P.st.t = (P.st.t || 0) + dt;
    P.vis.beep = v > 1 && v / n < propNum(P, 'alarm');
    P.vis.f = P.vis.beep && (P.st.t % 0.5) < 0.25 ? 2700 : 0;
  }
});

/* =====================================================================
 * ESPSIM — netlist: which pins are electrically the same point
 * ---------------------------------------------------------------------
 * Three things join pins together:
 *   1. a part's internal bus   (breadboard strips, a board's GND pins…)
 *   2. sitting on the same spot (a resistor leg pushed into a hole)
 *   3. a wire between two pins
 * A union-find ("disjoint set") structure merges them efficiently.
 * Used by the simulator, the schematic view, KiCad export and the checker.
 * ===================================================================== */

// Rotates a local pin position by rot × 90° clockwise (SVG y points down).
function rotPt(x, y, rot) {
  switch (((rot % 4) + 4) % 4) {
    case 1: return [-y, x];
    case 2: return [-x, -y];
    case 3: return [y, -x];
    default: return [x, y];
  }
}
// World position of a pin on a placed part.
function pinWorld(part, pin) {
  const [x, y] = rotPt(pin.x, pin.y, part.rot || 0);
  return [part.x + x, part.y + y];
}
const pinKey = (partId, pinName) => partId + '|' + pinName;

function buildNetlist(project) {
  const parent = new Map();
  const find = k => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r);
    // Path compression keeps later look-ups fast.
    while (parent.get(k) !== r) { const n = parent.get(k); parent.set(k, r); k = n; }
    return r;
  };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };

  const pinInfo = new Map();       // key -> {part, pin, x, y}
  const byPos = new Map();         // "x,y" -> [keys]
  for (const part of project.parts) {
    const def = PARTS[part.type];
    if (!def) continue;
    for (const pin of def.pins(part)) {
      const k = pinKey(part.id, pin.n);
      const [x, y] = pinWorld(part, pin);
      parent.set(k, k);
      pinInfo.set(k, { part, pin, x, y });
      const pk = Math.round(x) + ',' + Math.round(y);
      if (!byPos.has(pk)) byPos.set(pk, []);
      byPos.get(pk).push(k);
    }
    for (const bus of def.buses(part)) for (let i = 1; i < bus.length; i++) union(pinKey(part.id, bus[0]), pinKey(part.id, bus[i]));
  }
  // Pins of different parts at the same spot are touching.
  for (const keys of byPos.values()) {
    if (keys.length < 2) continue;
    for (let i = 1; i < keys.length; i++) {
      if (pinInfo.get(keys[i]).part.id !== pinInfo.get(keys[0]).part.id) union(keys[0], keys[i]);
    }
  }
  for (const w of project.wires) {
    const a = pinKey(w.a.p, w.a.n), b = pinKey(w.b.p, w.b.n);
    if (parent.has(a) && parent.has(b)) union(a, b);
  }
  // Collect nets.
  const netIndex = new Map(), nets = [];
  const netOf = new Map();
  for (const k of pinInfo.keys()) {
    const r = find(k);
    if (!netIndex.has(r)) { netIndex.set(r, nets.length); nets.push({ id: nets.length, pins: [] }); }
    const id = netIndex.get(r);
    netOf.set(k, id);
    nets[id].pins.push(k);
  }
  // Count the "real" part pins on each net (breadboard holes don't count).
  for (const n of nets) {
    n.partPins = n.pins.filter(k => !pinInfo.get(k).pin.hole);
  }
  return { nets, netOf, pinInfo, byPos };
}

/**
 * Human-friendly names for nets (GND, 3V3, 5V, GPIO2, N7…), used by the
 * schematic, the KiCad export and hover tooltips.
 */
function nameNets(project, NL) {
  const names = new Array(NL.nets.length).fill(null);
  const prio = l => (l === 'GND' ? 0 : /^(3V3|5V|VIN|VBUS|VSYS)$/.test(l) ? 1 : 2);
  for (const n of NL.nets) {
    let best = null, bp = 9;
    for (const k of n.partPins) {
      const { part, pin } = NL.pinInfo.get(k);
      const def = PARTS[part.type];
      if (!def.board) continue;
      const lbl = pin.label || pin.n;
      const p = prio(lbl);
      const nm = p < 2 ? lbl : pin.gpio != null ? (def.mcu.family === 'avr' && pin.gpio >= 14 ? 'A' + (pin.gpio - 14) : (def.mcu.family === 'stm32' ? 'P' + lbl : 'GPIO' + pin.gpio)) : lbl;
      if (p < bp) { bp = p; best = nm; }
    }
    if (!best) {
      for (const k of n.partPins) {
        const { part, pin } = NL.pinInfo.get(k);
        if (pin.gnd && /GND|N$|-$/.test(pin.n)) { best = 'GND'; break; }
      }
    }
    names[n.id] = best || 'N' + (n.id + 1);
  }
  // Make names unique (two separate "GND" nets become GND and GND_2).
  const seen = {};
  return names.map(nm => { seen[nm] = (seen[nm] || 0) + 1; return seen[nm] > 1 ? nm + '_' + seen[nm] : nm; });
}

/* ESPSIM — original 5×7 bitmap font for the simulated OLED.
 * Each printable ASCII character (32–126) is 7 base-32 digits, one per
 * row (top to bottom); each digit's 5 bits are the row's pixels, MSB on
 * the left. FONT_DEG is a degree sign (also used for char 247). */
const FONT5x7 = "00000004444404aa00000avaava04fke5u4pq248bjcik8lid44000002488842842224804lel40044v4400000648000v0000000066122488gehjlphe4c4444eeh1248vu11e11u26aiv22vgu11he68guhhev124888ehhehheehhf12c06606600660648248g84200v0v008421248eh12404ehnlngeehhvhhhuhhuhhuehggghesihhhisvgguggvvggugggehgnhhfhhhvhhhe44444e72222ichikokihggggggvhrllhhhhhpljhhehhhhheuhhugggehhhliduhhukihfgge11uv444444hhhhhhehhhhha4hhhlllahha4ahhhhha444v1248gve88888eg884221e22222e4ah0000000000v840000000e1fhfggmphhu00egghe11djhhf00ehvge698s8880fhhf1eggmphhh40c444e20622icggikokic44444e00qllhh00mphhh00ehhhe00uhugg00djf1100mpggg00ege1u88s889600hhhjd00hhha400hhlla00ha4ah00hhf1e00v248v244844244444448442448008l200";
const FONT_DEG = "ciic000";
function glyphRows(code) {
  const s = code >= 32 && code <= 126 ? FONT5x7.substr((code - 32) * 7, 7) : (code === 247 || code === 176) ? FONT_DEG : FONT5x7.substr((63 - 32) * 7, 7);
  return [...s].map(c => parseInt(c, 32));
}

/* =====================================================================
 * ESPSIM — Arduino C++ → JavaScript translator
 * ---------------------------------------------------------------------
 * Browsers can't compile C++ without a multi-megabyte toolchain, so
 * ESPSIM translates the subset of C++ that Arduino sketches use into
 * JavaScript *generator functions*. A generator can pause at `yield`,
 * which is how delay() works: the sketch pauses, the circuit keeps
 * simulating, and the sketch resumes when simulated time catches up.
 *
 * What gets translated:
 *   int x = 5;              → let x = __int(5);       (C integer maths)
 *   float a[3] = {1,2,3};   → let a = [1,2,3];
 *   int buf[8];             → let buf = __arr([8], 0);
 *   void blink(int n) {…}   → function* blink(n) {…}
 *   blink(3);               → (yield* blink(3));      (so it can delay)
 *   Servo s;                → let s = new Servo();
 *   LiquidCrystal_I2C lcd(0x27,16,2); → let lcd = new LiquidCrystal_I2C(0x27,16,2);
 *   (int) x                 → __int(x)
 *   while (…) { … }         → while (…) { yield 0; … }   (never freezes)
 *   s.length()              → s.length
 *   #define LED 2           → const LED = 2;
 *
 * Not supported (reported clearly): pointers, structs/classes you
 * define yourself, templates, references, goto.
 * ===================================================================== */

const CPP_TYPES = new Set(['void', 'int', 'long', 'short', 'unsigned', 'signed', 'float', 'double', 'char', 'byte', 'bool', 'boolean',
  'word', 'size_t', 'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t', 'int8_t', 'int16_t', 'int32_t', 'int64_t', 'String', 'auto', 'esp_err_t', 'esp_now_send_status_t', 'wl_status_t', 'CRGB', 'CHSV']);
const CPP_QUALS = new Set(['const', 'static', 'volatile', 'unsigned', 'signed', 'constexpr', 'register', 'extern', 'inline', 'IRAM_ATTR', 'PROGMEM', 'RTC_DATA_ATTR']);
const INT_TYPES = new Set(['int', 'long', 'short', 'unsigned', 'signed', 'char', 'byte', 'word', 'size_t', 'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t', 'int8_t', 'int16_t', 'int32_t', 'int64_t']);
// Library classes a sketch may declare objects of.
const CPP_CLASSES = new Set(['Servo', 'LiquidCrystal_I2C', 'Adafruit_SSD1306', 'Adafruit_NeoPixel', 'DHT', 'WebServer', 'Preferences', 'Keypad',
  'Adafruit_BMP280', 'WiFiServer', 'WiFiClient', 'ESP32Servo', 'HardwareSerial', 'SoftwareSerial']);
// Built-ins that must pause the sketch.
const YIELDING_BUILTINS = new Set(['delay', 'delayMicroseconds', 'pulseIn', 'yield', 'pulseInLong', 'esp_deep_sleep_start', 'esp_light_sleep_start', 'esp_deep_sleep']);
// Library methods that take time on hardware (a stepper moving, a sensor
// conversion). Calls like obj.step(…) become (yield* __may(obj.step(…))):
// __may runs the call to completion when the library returns a generator,
// and passes the value through unchanged otherwise.
const YIELDING_METHODS = new Set(['step', 'runToPosition', 'runToNewPosition', 'requestTemperatures', 'beep', 'nextPage', 'display', 'refresh', 'clearScreen', 'deepSleep', 'GET', 'POST', 'PUT', 'PATCH', 'sendRequest']);

class TranspileError extends Error {
  constructor(msg, line) { super(msg); this.line = line; }
}

/* ---------- tokenizer ---------- */
function tokenize(src) {
  const toks = [];
  let i = 0, line = 1;
  const push = (t, v) => toks.push({ t, v, line });
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { push('nl', c); line++; i++; continue; }
    if (/\s/.test(c)) { let j = i; while (j < src.length && /[ \t\r\f\v]/.test(src[j])) j++; push('ws', src.slice(i, j)); i = j; continue; }
    if (c === '/' && src[i + 1] === '/') { let j = i; while (j < src.length && src[j] !== '\n') j++; push('com', src.slice(i, j)); i = j; continue; }
    if (c === '/' && src[i + 1] === '*') {
      let j = src.indexOf('*/', i + 2); if (j < 0) j = src.length - 2;
      const txt = src.slice(i, j + 2); push('com', txt.replace(/[^\n]/g, ' ')); line += (txt.match(/\n/g) || []).length; i = j + 2; continue;
    }
    if (c === '#' ) {
      // Preprocessor line (may continue with a trailing backslash).
      let j = i; while (j < src.length && !(src[j] === '\n' && src[j - 1] !== '\\')) j++;
      push('pp', src.slice(i, j)); i = j; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1; while (j < src.length && src[j] !== c) { if (src[j] === '\\') j++; if (src[j] === '\n') break; j++; }
      push(c === '"' ? 'str' : 'chr', src.slice(i, j + 1)); i = j + 1; continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1]))) {
      const m = /^(0[xX][0-9a-fA-F']+|0[bB][01']+|(\d[\d']*)?\.?\d*([eE][+-]?\d+)?)([uUlLfF]*)/.exec(src.slice(i));
      let num = m[1].replace(/'/g, '');
      push('num', num); i += m[0].length; continue;
    }
    if (/[A-Za-z_]/.test(c)) { let j = i; while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++; push('id', src.slice(i, j)); i = j; continue; }
    const three = src.substr(i, 3), two = src.substr(i, 2);
    if (['<<=', '>>=', '...'].includes(three)) { push('op', three); i += 3; continue; }
    if (['==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '->', '::'].includes(two)) { push('op', two); i += 2; continue; }
    push('op', c); i++;
  }
  return toks;
}

/* ---------- translator ---------- */
/**
 * Structs. C structs become small JS classes, written in front of the
 * sketch. Each field starts at its C default (0, false, "" or an array),
 * so "struct_message msg;" works like on the chip. Supported forms:
 *   struct Name { int a; float b; char text[32]; };
 *   typedef struct [Name] { … } Alias;
 * The definition is replaced by blank lines so error line numbers stay right.
 */
function extractStructs(src) {
  const classes = [];
  const sizes = { char: 1, byte: 1, bool: 1, boolean: 1, uint8_t: 1, int8_t: 1, int16_t: 2, uint16_t: 2, short: 2, double: 8, int64_t: 8, uint64_t: 8 };
  const re = /\b(typedef\s+)?struct\s+(\w+)?\s*\{([^{}]*)\}\s*([\w\s,]*?)\s*;/g;
  src = src.replace(re, (all, td, name, body, after) => {
    const names = [];
    if (name) names.push(name);
    const aliases = after.split(',').map(x => x.trim()).filter(Boolean);
    let vars = [];
    if (td) names.push(...aliases.filter(a => !names.includes(a))); else vars = aliases;      // "struct P { } p1, p2;" declares variables
    const cls = names[names.length - 1] || ('__S' + classes.length);
    const fields = []; let size = 0;
    for (const decl of body.replace(/\/\/.*$/gm, '').split(';')) {
      const m = /^\s*((?:(?:const|unsigned|signed|volatile)\s+)*)(\w+)\s+(.+)$/.exec(decl.trim()); if (!m) continue;
      const type = m[2];
      for (let one of m[3].split(',')) {
        one = one.trim(); const fm = /^\*?\s*(\w+)((?:\s*\[[^\]]*\])*)\s*(?:=\s*(.+))?$/.exec(one); if (!fm) continue;
        const dims = [...fm[2].matchAll(/\[([^\]]*)\]/g)].map(d => d[1].trim() || '0');
        const isChar = type === 'char';
        let init = type === 'String' || isChar && dims.length ? '""' : type === 'bool' || type === 'boolean' ? 'false'
          : names.includes(type) || /^[A-Z]/.test(type) && !/^(String)$/.test(type) && !CPP_TYPES.has(type) ? `new ${type}()` : '0';
        if (fm[3]) init = fm[3].trim();
        else if (dims.length && !(isChar && dims.length === 1)) init = `__arr([${(isChar ? dims.slice(0, -1) : dims).join(',')}], ${init.startsWith('new') ? `() => ${init}` : init})`;
        fields.push(`this.${fm[1]} = ${init};`);
        const n = dims.reduce((a, d) => a * (parseInt(d, 10) || 1), 1);
        size += (sizes[type] || 4) * n;
      }
    }
    classes.push(`class ${cls} { constructor() { ${fields.join(' ')} } get __size() { return ${size}; } }`);
    for (const extra of names.slice(0, -1)) classes.push(`const ${extra} = ${cls};`);
    for (const n of names) CPP_CLASSES.add(n);
    // keep line count; declare any trailing variables as ordinary objects
    return all.replace(/[^\n]/g, ' ').replace(/^ {0,}/, vars.length ? `${cls} ${vars.join(', ')};` : '');
  });
  return { src, prelude: classes.join(' ') };
}

/**
 * Callback classes. Libraries such as ESP32 BLE take an object whose
 * methods they call later:
 *   class MyCallbacks : public BLEServerCallbacks {
 *     void onConnect(BLEServer* s) { connected = true; }
 *   };
 * The translator has no general C++ classes, so each method becomes an
 * ordinary sketch function named Class__method (translated like any other
 * function), and a small JS class forwards calls to them. Only classes
 * that derive from a base class and contain nothing but methods are
 * handled; fields inside the class still raise the usual error.
 * The class header and closing brace are blanked so line numbers stay right.
 */
function extractCallbackClasses(src) {
  const classes = [];
  const head = /\bclass\s+(\w+)\s*:\s*(?:public\s+)?(\w+)\s*\{/g;
  let m, out = '', last = 0;
  while ((m = head.exec(src))) {
    // find the matching closing brace of the class body
    let d = 0, i = m.index + m[0].length - 1;
    for (; i < src.length; i++) { if (src[i] === '{') d++; else if (src[i] === '}') { d--; if (d === 0) break; } }
    let body = src.slice(m.index + m[0].length, i);
    let end = i + 1; while (end < src.length && /[ \t]/.test(src[end])) end++; if (src[end] === ';') end++;
    const cls = m[1], methods = [];
    // access labels and "virtual"/"override" carry no meaning here
    body = body.replace(/\b(public|private|protected)\s*:/g, s => ' '.repeat(s.length)).replace(/\bvirtual\b/g, '       ').replace(/\)\s*override\b/g, s => ')' + ' '.repeat(s.length - 1));
    // rename methods defined at the top level of the body: "type name(" → "type Class__name("
    let depth = 0, renamed = '';
    for (let k = 0; k < body.length; k++) {
      const ch = body[k];
      if (ch === '{') depth++; else if (ch === '}') depth--;
      if (depth === 0) {
        const mm = /^([A-Za-z_][\w:<>*&\s]*?[\s*&])([A-Za-z_]\w*)(\s*\()/.exec(body.slice(k));
        if (mm && (k === 0 || /[\s;}]/.test(body[k - 1]))) { methods.push(mm[2]); renamed += mm[1] + cls + '__' + mm[2] + mm[3]; k += mm[0].length - 1; continue; }
      }
      renamed += ch;
    }
    if (!methods.length) continue;
    out += src.slice(last, m.index) + ' '.repeat(m[0].length) + renamed + ' '.repeat(end - i);
    last = end;
    classes.push(`class ${cls} { ${methods.map(n => `${n}(...a) { return ${cls}__${n}(...a); }`).join(' ')} }`);
    CPP_CLASSES.add(cls);
  }
  return { src: out + src.slice(last), prelude: classes.join(' ') };
}

function transpile(src) {
  const cb = extractCallbackClasses(src);
  const st = extractStructs(cb.src);
  if (cb.prelude) st.prelude = (st.prelude ? st.prelude + ' ' : '') + cb.prelude;
  src = st.src
    // std::string (ESP32 BLE) behaves like Arduino String here
    .replace(/\bstd::string\b/g, 'String')
    // display.getTextBounds(s, x, y, &x1, &y1, &w, &h) → [x1, y1, w, h] = display.getTextBounds(s, x, y)
    .replace(/(^|[;{}])(\s*)([\w.]+)\.getTextBounds\(([^;]*?),\s*&\s*(\w+)\s*,\s*&\s*(\w+)\s*,\s*&\s*(\w+)\s*,\s*&\s*(\w+)\s*\)\s*;/gm, '$1$2[$5, $6, $7, $8] = $3.getTextBounds($4);')
    // ArduinoJson: StaticJsonDocument<256> doc; → StaticJsonDocument doc;
    .replace(/\b(StaticJsonDocument|DynamicJsonDocument|JsonDocument)\s*<[^<>;]*>/g, '$1')
    // value.as<float>() → value (already the right JS type); value.is<int>() → value != null
    .replace(/\.as\s*<\s*[\w:]+\s*\*?\s*>\s*\(\s*\)/g, '')
    .replace(/\.is\s*<\s*[\w:]+\s*\*?\s*>\s*\(\s*\)/g, ' != null')
    // serializeJson(doc, out); fills out → out = __sj(doc, out); (a stream is printed to and returned)
    .replace(/(^|[;{}])(\s*)serializeJson(Pretty)?\s*\(\s*([\w.\[\]]+)\s*,\s*([\w.\[\]]+)\s*\)\s*;/gm, (a, p, s, pr, d, t) => `${p}${s}${t} = __sj(${d}, ${t}${pr ? ', true' : ''});`)
    // GFX fonts are passed by address: setFont(&FreeSans9pt7b)
    .replace(/\bsetFont\s*\(\s*&\s*/g, 'setFont(')
    // FastLED.addLeds<WS2812B, PIN, GRB>(leds, N)  →  FastLED.addLeds(leds, N, PIN)
    // (the template arguments are the chip, the data pin and the colour order)
    .replace(/FastLED\.addLeds\s*<\s*\w+\s*,\s*(\w+)\s*(?:,\s*\w+\s*)?>\s*\(([^;]*)\)/g, 'FastLED.addLeds($2, $1)')
    // GxEPD2 template declaration:
    //   GxEPD2_BW<GxEPD2_154_D67, GxEPD2_154_D67::HEIGHT> display(GxEPD2_154_D67(CS, DC, RST, BUSY));
    // → GxEPD2_BW display(CS, DC, RST, BUSY, "GxEPD2_154_D67");
    .replace(/\b(GxEPD2_(?:BW|3C|4C|7C))\s*<[^;{}]*?>\s*(\w+)\s*\(\s*(\w+)\s*\(([^;]*)\)\s*\)\s*;/g, '$1 $2($4, "$3");')
    // obj.read(&x, n) fills x on the chip; in JS the call returns the value: x = obj.read(x, n)
    .replace(/(^|[;{}])(\s*)(\w+)\.read\(\s*&\s*([\w.]+)\s*,/gm, '$1$2$4 = $3.read($4,')
    // strcpy(dst, src) / strncpy(dst, src, n) / strcat(dst, src): JS strings can't be filled in place
    .replace(/(^|[;{}])(\s*)strn?cpy\s*\(\s*([\w.\[\]]+)\s*,/gm, '$1$2$3 = __strcpy(')
    .replace(/(^|[;{}])(\s*)strcat\s*\(\s*([\w.\[\]]+)\s*,/gm, '$1$2$3 += __strcpy(')
    // dtostrf(value, width, decimals, buf); fills buf on the chip → buf = dtostrf(value, width, decimals);
    .replace(/(^|[;{}])(\s*)dtostrf\s*\(([^;]*?),\s*([\w.\[\]]+)\s*\)\s*;/gm, '$1$2$4 = dtostrf($3);')
  const toks = tokenize(src);
  const sig = toks.map((t, i) => i).filter(i => !['ws', 'nl', 'com'].includes(toks[i].t));
  const S = sig.map(i => toks[i]);                 // significant tokens only
  const out = [];                                  // output pieces, keyed to S indices
  const warnings = [];
  const userFuncs = new Set();
  const intVars = new Set();
  const isType = v => CPP_TYPES.has(v) || CPP_QUALS.has(v) || CPP_CLASSES.has(v);

  // Pass 1: find user functions (type name '(' … ')' '{' at depth 0)
  // so calls before the definition are also made yieldable.
  {
    let depth = 0;
    for (let k = 0; k < S.length; k++) {
      const t = S[k];
      if (t.v === '{') depth++; else if (t.v === '}') depth--;
      if (depth === 0 && t.t === 'id' && S[k + 1] && S[k + 1].v === '(' && k > 0 && (S[k - 1].t === 'id' && isType(S[k - 1].v) || S[k - 1].v === '*' || S[k - 1].v === '&') && !CPP_CLASSES.has(S[k - 1].v)) {
        userFuncs.add(t.v);
      }
    }
  }

  // Emission helpers. We build an array of strings with the original
  // whitespace re-inserted, so line numbers in errors stay the same.
  const res = new Array(S.length).fill(null).map(() => ({ pre: '', text: '', post: '' }));
  const lineOf = k => (S[k] ? S[k].line : 0);
  let k = 0;
  // Stack of pending "close this bracket when the expression/statement
  // ends" markers: {kind:'expr'|'stmt', parenDepth, braceDepth, text}
  const closers = [];
  let paren = 0, brace = 0;
  let intDecl = null;              // {w, paren} while an int declaration list is open (int a = 1, b = 2;)
  const parenKind = [];           // per open '(' : 'call-yield' | 'loop' | 'plain'
  let pendingLoopBody = false;    // a for/while header just closed
  let doBraceDepths = [];         // brace depths opened by `do {`
  let lastClosedWasDo = false;
  let atStmtStart = true;
  let declWasPrototype = false;
  let forHeaderDepth = -1;        // paren depth of an open `for (` header

  const T = i => (S[i] ? S[i].v : undefined);
  const emit = (i, text) => { res[i].text = text; };

  // Unary-cast closers live in their own list: they close after a token index.
  const unaryClosers = [];
  // Static locals: name -> storage key, valid inside the current function.
  let staticMap = new Map(), currentFn = null;

  // Flushes pending closers at an expression/statement boundary.
  //   ';'  closes expression closers at this bracket level, then ONE
  //        single-statement loop body (unless an `else` follows).
  //   ','  closes expression closers at this level.
  //   ')'  closes expression closers opened inside this bracket.
  function flushClosers(onTok, nextTok) {
    let s = '';
    while (closers.length) {
      const c = closers[closers.length - 1];
      if (c.kind === 'expr') {
        if (c.paren === paren && c.brace === brace && (onTok === ';' || onTok === ',' || onTok === ')' || onTok === '}')) { s += c.text; closers.pop(); continue; }
        break;
      }
      // kind === 'stmt'
      if (onTok === ';' && c.paren === paren && c.brace === brace && nextTok !== 'else') { s += c.text; closers.pop(); }
      break;
    }
    return s;
  }

  // Parses a declaration starting at index i (first qualifier/type token).
  // Returns the index after the declaration's head handling, or -1.
  function tryDeclaration(i) {
    let j = i, types = [];
    while (j < S.length && S[j].t === 'id' && isType(S[j].v)) { types.push(S[j].v); j++; }
    // `struct`/`class` definitions are not supported.
    if (T(i) === 'struct' || T(i) === 'class' || T(i) === 'enum' && T(i + 2) === '{') {
      if (T(i) === 'enum') return -1;
      throw new TranspileError(`"${T(i)}" definitions aren't supported in the simulator yet. Use separate variables or arrays.`, lineOf(i));
    }
    if (T(i) === 'template' || T(i) === 'typedef') throw new TranspileError(`"${T(i)}" isn't supported in the simulator.`, lineOf(i));
    if (!types.length) return -1;
    let isPtr = false;
    while (T(j) === '*' || T(j) === '&') { if (T(j) === '*') isPtr = true; j++; }
    if (S[j] == null || S[j].t !== 'id' || isType(S[j].v)) return -1;
    const isClass = types.some(t => CPP_CLASSES.has(t));
    const isInt = types.some(t => INT_TYPES.has(t)) && !types.includes('float') && !types.includes('double') && !types.includes('char') && !types.some(t => t === 'String');
    const isConst = types.includes('const') || types.includes('constexpr');
    const name = S[j].v;
    // Function definition or prototype at file scope.
    if (T(j + 1) === '(' && !isClass && brace === 0) {
      // find matching ')'
      let d = 0, e = j + 1;
      for (; e < S.length; e++) { if (T(e) === '(') d++; else if (T(e) === ')') { d--; if (d === 0) break; } }
      const params = [];
      let cur = [];
      for (let q = j + 2; q < e; q++) {
        if (T(q) === ',' ) { params.push(cur); cur = []; } else cur.push(q);
      }
      if (cur.length) params.push(cur);
      const names = params.map(p => {
        // Param name = last identifier before '[' or '=' that isn't a type.
        let nm = null;
        for (const q of p) { if (T(q) === '=' || T(q) === '[') break; if (S[q].t === 'id' && !isType(S[q].v)) nm = S[q].v; }
        const eq = p.findIndex(q => T(q) === '=');
        const def = eq >= 0 ? ' = ' + p.slice(eq + 1).map(q => S[q].v).join(' ') : '';
        return nm ? nm + def : null;
      }).filter(Boolean);
      for (let q = i; q <= e; q++) emit(q, '');
      if (T(e + 1) === ';') { emit(e + 1, ''); declWasPrototype = true; return e + 2; }   // prototype: drop
      emit(i, `function* ${name}(${names.join(', ')})`);
      userFuncs.add(name);
      return e + 1;
    }
    // Variable / object declaration(s).
    for (let q = i; q < j; q++) emit(q, '');
    // const char* msg = "…" may point somewhere else later, so only a
    // non-pointer const becomes a JS const.
    emit(j, (isConst && !isClass && !isPtr ? 'const ' : 'let ') + name);
    let p = j + 1;
    // Library object: Servo s;  LiquidCrystal_I2C lcd(0x27, 16, 2);
    if (isClass) {
      const cls = types.find(t => CPP_CLASSES.has(t)) === 'ESP32Servo' ? 'Servo' : types.find(t => CPP_CLASSES.has(t));
      if (T(p) === '(') { intDecl = { cls, paren }; emit(p, ` = new ${cls}(`); parenKind.push('plain'); paren++; return p + 1; }
      if (T(p) === '=') { if (S[p + 1] && CPP_CLASSES.has(S[p + 1].v)) emit(p, ' = new'); else emit(p, ' ='); return p + 1; }
      emit(j, `let ${name} = new ${cls}()`);
      intDecl = { cls, paren };                 // "Servo pan, tilt;" → both objects
      return p;
    }
    // Remember this declaration so later names in "int a[3], b, c = 2;" get the same type.
    intDecl = { w: isInt ? WRAP_TYPES.find(x => types.includes(x)) : null, isInt, paren,
      zero: types.includes('String') ? '""' : types.includes('bool') || types.includes('boolean') ? 'false' : '0', isChar: types.includes('char') };
    // Array dimensions.
    const dims = [];
    while (T(p) === '[') {
      let d = 0, e = p;
      for (; e < S.length; e++) { if (T(e) === '[') d++; else if (T(e) === ']') { d--; if (d === 0) break; } }
      dims.push(S.slice(p + 1, e).map(t => t.v).join(' ') || '0');
      for (let q = p; q <= e; q++) emit(q, '');
      p = e + 1;
    }
    const isCharArr = types.includes('char') && dims.length > 0;
    if (dims.length) {
      if (T(p) === '=' ) {
        emit(p, ' =');
        // {…} initialisers become […]; a "string" for char[] stays a string.
        if (T(p + 1) === '{') {
          let d = 0, e = p + 1;
          for (; e < S.length; e++) {
            if (T(e) === '{') { d++; emit(e, '['); }
            else if (T(e) === '}') { d--; emit(e, ']'); if (d === 0) break; }
            // Values are copied as-is, except Arduino's B01010101 binary
            // constants and number suffixes (10UL, 1.5f), which JS lacks.
            else emit(e, /^B[01]{1,8}$/.test(S[e].v) ? '0b' + S[e].v.slice(1)
              : S[e].t === 'num' ? S[e].v.replace(/^(\d[\d.]*)(UL|ul|L|l|U|u|f|F)$/, '$1') : S[e].v);
          }
          return e + 1;
        }
        return p + 1;
      }
      res[j].text += ` = ${isCharArr ? '""' : `__arr([${dims.join(',')}], ${types.includes('String') ? '""' : types.includes('bool') || types.includes('boolean') ? 'false' : 0})`}`;
      return p;
    }
    if (isInt) intVars.add(name);
    if (T(p) === '=' ) {
      if (isInt && T(p + 1) !== '{') {
        // Fixed-width types wrap like on the chip: int16_t 40000 → -25536.
        const w = WRAP_TYPES.find(x => types.includes(x));
        emit(p, ' = __int(');
        closers.push({ kind: 'expr', paren, brace, text: w ? `, '${w}')` : ')' });
      } else emit(p, ' =');
      return p + 1;
    }
    if (T(p) === '(' && !isClass) {
      // C++ constructor-style init: int x(5); → let x = (5)
      emit(p, ' = (');
      parenKind.push('plain'); paren++;
      return p + 1;
    }
    // Uninitialised: give C's zero value (globals are zeroed in C anyway).
    const zero = types.includes('String') ? '""' : types.includes('bool') || types.includes('boolean') ? 'false' : '0';
    res[j].text += ' = ' + zero;
    return p;
  }

  while (k < S.length) {
    const t = S[k];
    // ---------- preprocessor ----------
    if (t.t === 'pp') {
      const m = /^#\s*define\s+([A-Za-z_]\w*)(\([^)]*\))?\s*(.*)$/s.exec(t.v.replace(/\\\n/g, ' '));
      if (m) {
        const body = m[3].trim();
        if (m[2]) emit(k, `const ${m[1]} = ${m[2]} => (${transpileExpr(body)});`);
        else emit(k, body ? `const ${m[1]} = ${transpileExpr(body)};` : '');
      } else emit(k, ''); // #include, #ifdef … are ignored
      k++; atStmtStart = true; continue;
    }
    // ---------- static locals: keep their value between calls ----------
    if (atStmtStart && brace > 0 && t.v === 'static') {
      let j = k + 1; while (S[j] && S[j].t === 'id' && isType(S[j].v)) j++;
      if (S[j] && S[j].t === 'id' && T(j + 1) !== '(') {
        const key = `${currentFn || 'g'}_${S[j].v}`;
        staticMap.set(S[j].v, `__S.${key}`);
        for (let q = k; q < j; q++) emit(q, '');
        emit(j, `if (!('${key}' in __S)) __S.${key}`);
        if (T(j + 1) !== '=') res[j].text += ' = 0';
        else { emit(j + 1, ' = __int('); closers.push({ kind: 'expr', paren, brace, text: ')' }); k = j + 2; atStmtStart = false; continue; }
        k = j + 1; atStmtStart = false; continue;
      }
    }
    // ---------- declarations at statement start ----------
    if (atStmtStart && t.t === 'id' && (isType(t.v) || t.v === 'struct' || t.v === 'class' || t.v === 'template' || t.v === 'typedef')) {
      declWasPrototype = false;
      const nk = tryDeclaration(k);
      if (nk >= 0 && declWasPrototype) { k = nk; atStmtStart = true; continue; }
      if (nk >= 0) {
        if ((res[k].text || '').startsWith('function*')) { currentFn = /function\* (\w+)/.exec(res[k].text)[1]; staticMap = new Map(); }
        k = nk; atStmtStart = false; continue;
      }
    }
    // `enum Name { A, B };` → constants
    if (atStmtStart && t.v === 'enum') {
      let p = k + 1; if (S[p].t === 'id') p++;
      if (T(p) === '{') {
        let e = p, n = 0; const parts = [];
        for (e = p + 1; T(e) !== '}'; e++) {
          if (S[e].t === 'id') { let val = n; if (T(e + 1) === '=') { val = +T(e + 2); n = val; } parts.push(`${S[e].v} = ${val}`); n++; }
        }
        for (let q = k; q <= e; q++) emit(q, '');
        emit(k, 'const ' + parts.join(', '));
        k = e + 1; continue;
      }
    }
    const wasStmtStart = atStmtStart;
    atStmtStart = false;
    const v = t.v;
    // ---------- casts: (int) x, (float) y ----------
    if (v === '(' && S[k + 1] && S[k + 1].t === 'id' && (CPP_TYPES.has(S[k + 1].v) || CPP_QUALS.has(S[k + 1].v)) && !(S[k - 1] && S[k - 1].t === 'id' && !['return', 'case'].includes(S[k - 1].v))) {
      let e = k + 1; const ts = [];
      while (S[e] && S[e].t === 'id' && (CPP_TYPES.has(S[e].v) || CPP_QUALS.has(S[e].v))) { ts.push(S[e].v); e++; }
      let stars = 0; while (T(e) === '*') { e++; stars++; }
      // Pointer casts like (uint8_t *) &msg change nothing in JS: drop them.
      if (stars && T(e) === ')') { for (let q = k; q <= e; q++) emit(q, ''); k = e + 1; continue; }
      if (T(e) === ')' && S[e + 1] && (S[e + 1].t !== 'op' || ['(', '-', '!', '~'].includes(T(e + 1)))) {
        for (let q = k; q <= e; q++) emit(q, '');
        const fn = ts.some(x => x === 'float' || x === 'double') ? '__float' : ts.includes('String') ? 'String' : ts.includes('char') ? '__char' : ts.includes('bool') || ts.includes('boolean') ? '!!' : '__int';
        if (fn === '!!') emit(k, '!!');
        else { emit(k, fn + '('); unaryClosers.push(endOfUnary(e + 1)); }
        k = e + 1; continue;
      }
    }
    // ---------- lambdas: [](){…} or [&](){…} → function*(){…} ----------
    if (v === '[' && S[k - 1] && ['(', ',', '='].includes(S[k - 1].v)) {
      let e = k + 1; while (S[e] && T(e) !== ']') e++;
      if (T(e + 1) === '(') {
        for (let q = k; q <= e; q++) emit(q, '');
        emit(k, 'function*');
        // strip parameter types inside the lambda's ( )
        let d = 0, q = e + 1;
        for (; q < S.length; q++) { if (T(q) === '(') d++; else if (T(q) === ')') { d--; if (d === 0) break; } else if (S[q].t === 'id' && isType(S[q].v)) emit(q, ''); }
        emit(e + 1, '(');
        for (let z = e + 2; z < q; z++) if (res[z].text === '' && !(S[z].t === 'id' && isType(S[z].v))) emit(z, S[z].v);
        emit(q, ')');
        k = q + 1; continue;
      }
    }
    // ---------- brackets ----------
    if (v === '(') {
      // Call to a user function or a pausing built-in → (yield* f(…))
      const prev = S[k - 1];
      const callee = prev && prev.t === 'id' ? prev.v : null;
      const prevprev = S[k - 2];
      const isMember = prevprev && (prevprev.v === '.' || prevprev.v === '->');
      if (callee && isMember && YIELDING_METHODS.has(callee) && S[k - 3] && S[k - 3].t === 'id' && !(S[k - 4] && (S[k - 4].v === '.' || S[k - 4].v === '->'))) {
        res[k - 3].pre += '(yield* __may(';
        parenKind.push('call-may');
      } else if (callee && !isMember && (userFuncs.has(callee) || YIELDING_BUILTINS.has(callee)) && !(res[k - 1].text || '').startsWith('function*')) {
        res[k - 1].pre += '(yield* ';
        if (callee === 'yield') res[k - 1].text = '__yield';
        parenKind.push('call-yield');
      } else if (callee === 'for' || callee === 'while' || callee === 'if' || callee === 'switch') {
        parenKind.push(callee === 'for' || callee === 'while' ? (lastClosedWasDo && callee === 'while' ? 'dowhile' : 'loop') : 'plain');
      } else parenKind.push('plain');
      paren++;
      emit(k, '(');
      lastClosedWasDo = false;
      if (callee === 'for') { forHeaderDepth = paren; atStmtStart = true; }
      k++; continue;
    }
    if (v === ')') {
      const pre = flushClosers(')');
      if (paren === forHeaderDepth) forHeaderDepth = -1;
      paren--;
      const kind = parenKind.pop();
      emit(k, pre + ')' + (kind === 'call-yield' ? ')' : kind === 'call-may' ? '))' : ''));
      if (kind === 'loop') {
        // Insert a yield at the top of the loop body so a busy loop can
        // never freeze the browser.
        if (T(k + 1) === '{') { res[k + 1].post = ' yield 0;'; }
        else if (T(k + 1) === ';') { emit(k + 1, '{ yield 0; }'); k += 2; atStmtStart = true; continue; }
        else { res[k].text += ' { yield 0;'; closers.push({ kind: 'stmt', paren, brace, text: ' }' }); }
      }
      if (kind === 'loop' || kind === 'plain' && ['if', 'while', 'for', 'switch'].includes(T(matchingOpen(k) - 1))) atStmtStart = true;
      k++; continue;
    }
    if (v === '{') {
      brace++;
      if (T(k - 1) === 'do') { doBraceDepths.push(brace); res[k].post = ' yield 0;'; }
      emit(k, '{'); atStmtStart = true; k++; continue;
    }
    if (v === '}') {
      const pre = flushClosers('}');
      if (doBraceDepths.length && doBraceDepths[doBraceDepths.length - 1] === brace) { doBraceDepths.pop(); lastClosedWasDo = true; } else lastClosedWasDo = false;
      brace--;
      if (brace === 0) { currentFn = null; staticMap = new Map(); }
      emit(k, pre + '}');
      // A single-statement loop body that was itself a { block }.
      let extra = '';
      while (closers.length && closers[closers.length - 1].kind === 'stmt' && closers[closers.length - 1].brace === brace && closers[closers.length - 1].paren === paren && T(k + 1) !== 'else') extra += closers.pop().text;
      res[k].text += extra;
      atStmtStart = true; k++; continue;
    }
    if (v === ';') {
      intDecl = null;
      let pre = flushClosers(';', T(k + 1));
      emit(k, ';');
      res[k].pre = '';
      res[k].text = pre.replace(/ }$/, '') === pre ? pre + ';' : pre.slice(0, -2) + '; }';
      // further enclosing single-statement bodies end here too
      let extra = '';
      while (closers.length && closers[closers.length - 1].kind === 'stmt' && closers[closers.length - 1].paren === paren && closers[closers.length - 1].brace === brace && T(k + 1) !== 'else') extra += closers.pop().text;
      res[k].text += extra;
      atStmtStart = paren === 0 || paren === forHeaderDepth;
      k++; continue;
    }
    // Later declarators in "int a = f(), b = g();" get the same integer conversion.
    // ", name" after a library object: another object of the same class
    if (v === ',' && intDecl && intDecl.cls && paren === intDecl.paren && S[k + 1] && S[k + 1].t === 'id') {
      emit(k, flushClosers(',') + ',');
      if (T(k + 2) === '(') { emit(k + 1, `${S[k + 1].v} = new ${intDecl.cls}`); k += 2; emit(k, '('); parenKind.push('plain'); paren++; k++; continue; }
      emit(k + 1, `${S[k + 1].v} = new ${intDecl.cls}()`); k += 2; continue;
    }
    // ", name[dims]" and ", name" (no value) in a declaration list
    if (v === ',' && intDecl && paren === intDecl.paren && S[k + 1] && S[k + 1].t === 'id' && (T(k + 2) === '[' || T(k + 2) === ',' || T(k + 2) === ';')) {
      emit(k, flushClosers(',') + ','); const nm = S[k + 1].v;
      if (T(k + 2) !== '[') { emit(k + 1, `${nm} = ${intDecl.zero}`); if (intDecl.isInt) intVars.add(nm); k += 2; continue; }
      let q = k + 2; const dims = [];
      while (T(q) === '[') { let e = q, d = 0; for (; e < S.length; e++) { if (T(e) === '[') d++; else if (T(e) === ']') { d--; if (d === 0) break; } } dims.push(S.slice(q + 1, e).map(t => t.v).join(' ') || '0'); for (let z = q; z <= e; z++) emit(z, ''); q = e + 1; }
      if (T(q) === '=') { emit(k + 1, nm); k += 2; continue; }      // initialiser: leave to the normal path
      const str = intDecl.isChar && dims.length === 1;
      emit(k + 1, `${nm} = ${str ? '""' : intDecl.isChar ? `__arr([${dims.slice(0, -1).join(',')}], "")` : `__arr([${dims.join(',')}], ${intDecl.zero})`}`);
      k = q; continue;
    }
    if (v === ',' && intDecl && paren === intDecl.paren && S[k + 1] && S[k + 1].t === 'id' && T(k + 2) === '=' && T(k + 3) !== '=') {
      emit(k, flushClosers(',') + ','); emit(k + 1, S[k + 1].v); if (intDecl.isInt) intVars.add(S[k + 1].v);
      if (!intDecl.isInt) { emit(k + 2, ' ='); k += 3; continue; }
      emit(k + 2, ' = __int(');
      closers.push({ kind: 'expr', paren, brace, text: intDecl.w ? `, '${intDecl.w}')` : ')' });
      k += 3; continue;
    }
    if (v === ',') { emit(k, flushClosers(',') + ','); if (paren === 0 && brace > 0 && closers.length === 0) { /* multiple declarators handled by JS */ } k++; continue; }
    if (v === ':' && (wasStmtStart || /^(default|case)$/.test(T(k - 1)) || S[k - 2] && S[k - 2].v === 'case')) { emit(k, ':'); atStmtStart = true; k++; continue; }
    if (v === 'else' || v === 'do') { emit(k, v); atStmtStart = true; k++; continue; }
    // ---------- operators ----------
    if (v === '->' || v === '::') { emit(k, '.'); k++; continue; }
    if (v === '&' && S[k - 1] && (['(', ',', '=', 'return'].includes(S[k - 1].v) || S[k - 1].v === ')' && res[k - 1].text === '')) { emit(k, ''); k++; continue; } // address-of
    if (['=', '/=', '*=', '+=', '-=', '%=', '>>=', '<<='].includes(v) && S[k - 1] && S[k - 1].t === 'id' && intVars.has(S[k - 1].v) && !staticMap.has(S[k - 1].v) && !(S[k - 2] && S[k - 2].v === '.')) {
      // Integer variables keep C's whole-number behaviour: x = 7 / 2 → 3.
      const name = S[k - 1].v;
      if (v === '=') emit(k, '= __int(');
      else emit(k, `= __int(${name} ${v.slice(0, -1)} (`), closers.push({ kind: 'expr', paren, brace, text: ')' });
      closers.push({ kind: 'expr', paren, brace, text: ')' });
      k++; continue;
    }
    // ---------- identifiers ----------
    if (t.t === 'id') {
      if (v === 'IRAM_ATTR' || v === 'PROGMEM' || v === 'volatile' || v === 'inline') { emit(k, ''); k++; continue; }
      if (v === 'NULL' || v === 'nullptr') { emit(k, 'null'); k++; continue; }
      if (v === 'sizeof') { emit(k, '__sizeof'); k++; continue; }
      if (v === 'goto') throw new TranspileError('goto is not supported.', t.line);
      if (/^B[01]{1,8}$/.test(v)) { emit(k, '0b' + v.slice(1)); k++; continue; }
      if (staticMap.has(v) && T(k - 1) !== '.') { emit(k, staticMap.get(v)); k++; continue; }
      // sprintf(buf, fmt, …) / snprintf(buf, n, fmt, …) → buf = __sprintf(fmt, …)
      if ((v === 'sprintf' || v === 'snprintf') && T(k + 1) === '(' && S[k + 2] && S[k + 2].t === 'id' && T(k + 3) === ',') {
        emit(k, `${S[k + 2].v} = __sprintf`); emit(k + 1, '('); emit(k + 2, ''); emit(k + 3, '');
        let q = k + 4;
        if (v === 'snprintf') { while (S[q] && T(q) !== ',') { emit(q, ''); q++; } emit(q, ''); q++; }
        parenKind.push('plain'); paren++;
        k = q; continue;
      }
      // s.length() → s.length
      if (v === 'length' && T(k - 1) === '.' && T(k + 1) === '(' && T(k + 2) === ')') { emit(k, 'length'); emit(k + 1, ''); emit(k + 2, ''); k += 3; continue; }
      // Arduino String methods that modify the string in place.
      if (['trim', 'toUpperCase', 'toLowerCase', 'replace', 'remove'].includes(v) && T(k - 1) === '.' && S[k - 2] && S[k - 2].t === 'id' && (k - 3 < 0 || [';', '{', '}', ')'].includes(T(k - 3))) && T(k + 1) === '(') {
        const obj = S[k - 2].v;
        res[k - 2].text = `${obj} = ${obj}`;
        emit(k, v === 'replace' ? '__replace' : v === 'remove' ? '__remove' : v);
        k++; continue;
      }
      if (v === 'return' || v === 'case' || v === 'break' || v === 'continue') { emit(k, v); k++; continue; }
      emit(k, v); k++; continue;
    }
    emit(k, v); k++;
  }

  // Index of the '(' matching the ')' at index i.
  function matchingOpen(i) {
    let d = 0;
    for (let q = i; q >= 0; q--) { if (T(q) === ')') d++; else if (T(q) === '(') { d--; if (d === 0) return q; } }
    return 0;
  }

  // Re-assemble with original whitespace/comments between tokens.
  let js = '';
  let si = 0;
  for (let ti = 0; ti < toks.length; ti++) {
    const tk = toks[ti];
    if (tk.t === 'ws' || tk.t === 'nl') { js += tk.v; continue; }
    if (tk.t === 'com') { js += tk.v.startsWith('//') ? tk.v : tk.v; continue; }
    const r = res[si];
    js += r.pre + r.text + r.post;
    // Close unary casts after their operand ends.
    si++;
    for (let c = unaryClosers.length - 1; c >= 0; c--) if (unaryClosers[c] === si - 1) { js += ')'; unaryClosers.splice(c, 1); }
  }
  if (brace !== 0) throw new TranspileError('Unbalanced { } braces — a closing } is missing or extra.', S.length ? S[S.length - 1].line : 1);
  if (paren !== 0) throw new TranspileError('Unbalanced ( ) brackets.', S.length ? S[S.length - 1].line : 1);
  if (st.prelude) js = st.prelude + ' ' + js;
  return { js, userFuncs: [...userFuncs], warnings };

  // End index (in S) of a simple unary operand starting at i: identifiers,
  // numbers, member access, calls and indexing.
  function endOfUnary(i) {
    let e = i;
    if (T(e) === '-' || T(e) === '!' || T(e) === '~') e++;
    if (!S[e]) return i;
    if (T(e) === '(') { let d = 0; for (; e < S.length; e++) { if (T(e) === '(') d++; else if (T(e) === ')') { d--; if (d === 0) break; } } }
    for (;;) {
      if (T(e + 1) === '.' && S[e + 2] && S[e + 2].t === 'id') { e += 2; continue; }
      if (T(e + 1) === '(' || T(e + 1) === '[') {
        const open = T(e + 1), close = open === '(' ? ')' : ']';
        let d = 0, q = e + 1;
        for (; q < S.length; q++) { if (T(q) === open) d++; else if (T(q) === close) { d--; if (d === 0) break; } }
        e = q; continue;
      }
      break;
    }
    return e;
  }
}

// Small expression translator for #define bodies (no statements).
function transpileExpr(src) {
  return src.replace(/\b(\d+)(UL|ul|L|l|U|u|f|F)\b/g, '$1').replace(/\bB([01]{1,8})\b/g, '0b$1').replace(/->|::/g, '.').replace(/\(\s*(?:unsigned\s+)?(?:int|long|byte|uint8_t|uint16_t|uint32_t)\s*\)/g, '__int').replace(/\(\s*(?:float|double)\s*\)/g, '__float');
}

/* =====================================================================
 * ESPSIM — Arduino runtime (runs inside the Web Worker)
 * ---------------------------------------------------------------------
 * One MCU object per board. It compiles the translated sketch, runs it
 * as a generator in simulated time, and implements the Arduino API and
 * common libraries on top of the circuit simulation:
 *   - digitalWrite() changes how the board drives that pin's net
 *   - digitalRead()/analogRead() read the solved voltage on the net
 *   - libraries (LCD, OLED, NeoPixel, DHT…) find their module by wiring
 * Nothing here touches the network: Wi-Fi is a simulated access point and
 * web pages are served to ESPSIM's built-in browser panel only.
 * ===================================================================== */

const HIGH = 1, LOW = 0;
const PIN_MODES = { INPUT: 'in', OUTPUT: 'out', INPUT_PULLUP: 'pullup', INPUT_PULLDOWN: 'pulldown', OUTPUT_OPEN_DRAIN: 'od' };

// Integer conversion used by the translator for C's int maths.
const WRAP_TYPES = ['int8_t', 'int16_t', 'uint8_t', 'uint16_t', 'byte'];
// __int(v[, type]): C integer conversion. With a fixed-width type the
// value also wraps to that width (two's complement for signed types).
function __int(v, w) {
  if (w && typeof v === 'number') {
    v = isFinite(v) ? Math.trunc(v) : 0;
    if (w === 'int8_t') return (v << 24) >> 24;
    if (w === 'int16_t') return (v << 16) >> 16;
    if (w === 'uint16_t') return v & 0xffff;
    return v & 0xff;                       // uint8_t, byte
  }
  if (typeof v === 'number') return isFinite(v) ? Math.trunc(v) : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string' && v.length === 1 && !/[0-9]/.test(v)) return v; // a char stays a char
  if (typeof v === 'string') { const n = parseInt(v, 10); return isNaN(n) ? 0 : n; }
  return v;
}
const __float = v => (typeof v === 'string' ? parseFloat(v) || 0 : +v);
const __char = v => (typeof v === 'number' ? String.fromCharCode(v & 255) : v);
function __arr(dims, fill) {
  const [d, ...rest] = dims;
  return Array.from({ length: Math.max(0, d | 0) }, () => (rest.length ? __arr(rest, fill) : typeof fill === 'function' ? fill() : fill));
}
const __strcpy = (v, n) => (n != null ? String(v).slice(0, Math.max(0, n - 1)) : String(v));
// memcpy(dst, src, n): copies array elements or struct fields in place.
function __memcpy(dst, src, n) {
  if (Array.isArray(dst) && src != null) { const a = typeof src === 'string' ? [...src].map(c => c.charCodeAt(0)) : Array.isArray(src) ? src : []; for (let i = 0; i < Math.min(n ?? a.length, a.length, dst.length); i++) dst[i] = a[i]; }
  else if (dst && typeof dst === 'object' && src && typeof src === 'object') Object.assign(dst, JSON.parse(JSON.stringify(src)));
  return dst;
}
const __sizeof = x => (Array.isArray(x) ? x.length : typeof x === 'string' ? x.length + 1 : x && x.__size ? x.__size : 1);

// Arduino-style String helpers added to JS strings (non-enumerable).
(function addStringMethods() {
  const add = (n, f) => { if (!String.prototype[n]) Object.defineProperty(String.prototype, n, { value: f, configurable: true, writable: true }); };
  add('toInt', function () { const n = parseInt(this, 10); return isNaN(n) ? 0 : n; });
  add('toFloat', function () { const n = parseFloat(this); return isNaN(n) ? 0 : n; });
  add('toDouble', function () { const n = parseFloat(this); return isNaN(n) ? 0 : n; });
  add('c_str', function () { return String(this); });
  add('equals', function (o) { return String(this) === String(o); });
  add('equalsIgnoreCase', function (o) { return String(this).toLowerCase() === String(o).toLowerCase(); });
  add('__replace', function (a, b) { return String(this).split(String(a)).join(String(b)); });
  add('__remove', function (i, n) { const s = String(this); return n == null ? s.slice(0, i) : s.slice(0, i) + s.slice(i + n); });
  add('compareTo', function (o) { return String(this) < o ? -1 : String(this) > o ? 1 : 0; });
  add('setCharAt', function () { return String(this); });
})();

// printf-style formatting (%d %i %u %f %.2f %s %c %x %X %o %e %%).
function __sprintf(fmt, ...args) {
  let i = 0;
  return String(fmt).replace(/%([-+ 0#]*)(\d+)?(?:\.(\d+))?(l{0,2}|h{0,2})([diufFsScxXoeEgG%])/g, (m, flags, w, prec, len, c) => {
    if (c === '%') return '%';
    let a = args[i++], s;
    switch (c) {
      case 'd': case 'i': case 'u': s = String(Math.trunc(+a || 0)); break;
      case 'f': case 'F': s = (+a).toFixed(prec != null ? +prec : 6); break;
      case 'e': case 'E': s = (+a).toExponential(prec != null ? +prec : 6); if (c === 'E') s = s.toUpperCase(); break;
      case 'g': case 'G': s = String(+(+a).toPrecision(prec != null ? +prec : 6)); break;
      case 'x': s = (Math.trunc(+a) >>> 0).toString(16); break;
      case 'X': s = (Math.trunc(+a) >>> 0).toString(16).toUpperCase(); break;
      case 'o': s = (Math.trunc(+a) >>> 0).toString(8); break;
      case 'c': s = typeof a === 'number' ? String.fromCharCode(a) : String(a)[0] || ''; break;
      default: s = String(a);
    }
    if (prec != null && c === 's') s = s.slice(0, +prec);
    if (flags.includes('+') && /[dif]/.test(c) && +a >= 0) s = '+' + s;
    if (w && s.length < +w) s = flags.includes('-') ? s.padEnd(+w) : s.padStart(+w, flags.includes('0') && !/[sc]/.test(c) ? '0' : ' ');
    return s;
  });
}
// How Serial.print / lcd.print turn a value into text.
function fmtPrint(v, f) {
  if (typeof v === 'number') {
    // print(1.5, 2) means "2 decimals"; only whole numbers take a base.
    if (!Number.isInteger(v) && f != null) return isFinite(v) ? v.toFixed(f) : isNaN(v) ? 'nan' : 'inf';
    if (f === 16) return (Math.trunc(v) >>> 0).toString(16).toUpperCase();
    if (f === 2) return (Math.trunc(v) >>> 0).toString(2);
    if (f === 8) return (Math.trunc(v) >>> 0).toString(8);
    if (f != null && f !== 10) return v.toFixed(f);
    if (Number.isInteger(v)) return String(v);
    return isFinite(v) ? v.toFixed(2) : isNaN(v) ? 'nan' : 'inf';
  }
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (v && typeof v === 'object' && v.toString) return v.toString();
  return v == null ? '' : String(v);
}

/* ---------------------------------------------------------------------
 * Breakpoints. The translator keeps every sketch line on the same line
 * number, so a pause check can go in front of each statement:
 *     if (__BP.on && (__BP[12] || __BP.step)) yield ['bp', 12];
 * __BP is an object the page updates while the sketch runs, so turning
 * a breakpoint on or off needs no recompile; when no breakpoint is set,
 * __BP.on is false and the check costs one property read.
 * A check is only added where a statement can start inside a generator
 * function (the sketch's own functions); class bodies, plain callbacks,
 * object/array literals and continuation lines are left alone.
 * ------------------------------------------------------------------- */
function instrumentBreakpoints(js) {
  const lines = js.split('\n');
  const stack = [];                 // 'gen' | 'fn' | 'cls' | 'blk' | 'lit'
  let prevEnd = '{', inStr = null, inCom = false;
  const live = () => { for (let i = stack.length - 1; i >= 0; i--) { if (stack[i] === 'gen') return true; if (stack[i] !== 'blk') return false; } return false; };
  const CONT = /^(else\b|case\b|default\b|catch\b|finally\b|while\s*\(.*\)\s*;|[}\]).,?:+\-*/%&|=<>!])/;
  // Variable watch: remember each declared name with the brace depth it was
  // declared at. A pause point passes a function that reads every name still
  // in scope, so the page can show the values while the sketch is paused.
  const decls = [];
  const DECL = /^(?:let|const|var)\s+([A-Za-z_$][\w$]*)/;
  const watchFn = () => {
    const names = [...new Set(decls.map(d => d.name))].filter(n => !n.startsWith('__'));
    if (!names.length) return '';
    return `, () => ({${names.map(n => `${JSON.stringify(n)}: (() => { try { return ${n}; } catch (e) { return undefined; } })()`).join(', ')}})`;
  };
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li], t = line.trim();
    // a statement can start here
    if (!inStr && !inCom && t && !t.startsWith('//') && live() && /[;{}]$/.test(prevEnd) && !CONT.test(t) && !/^(function|class)\b/.test(t))
      lines[li] = line.replace(/^(\s*)/, `$1if (__BP.on && (__BP[${li + 1}] || __BP.step)) yield ['bp', ${li + 1}${watchFn()}]; `);
    // a declaration on this line becomes visible from the next statement on
    { const dm = DECL.exec(t); if (dm && !inStr && !inCom) { decls.push({ name: dm[1], depth: stack.length });
      // further names in "let a = 1, b = 2;" (simple cases only)
      for (const m2 of t.matchAll(/,\s*([A-Za-z_$][\w$]*)\s*(?==|,|;)/g)) decls.push({ name: m2[1], depth: stack.length }); } }
    // walk the line's characters to follow braces, skipping strings and comments
    let code = '';
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (inCom) { if (c === '*' && line[i + 1] === '/') { inCom = false; i++; } continue; }
      if (inStr) { if (c === '\\') { i++; continue; } if (c === inStr) inStr = null; continue; }
      if (c === '/' && line[i + 1] === '/') break;
      if (c === '/' && line[i + 1] === '*') { inCom = true; i++; continue; }
      if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
      code += c;
      if (c === '{') {
        const before = code.slice(0, -1);
        if (/function\s*\*[^{]*$/.test(before)) stack.push('gen');
        else if (/(function\b[^{]*|=>\s*)$/.test(before)) stack.push('fn');
        else if (/\bclass\b[^{]*$/.test(before)) stack.push('cls');
        else if (stack[stack.length - 1] === 'cls') stack.push('fn');          // a method of a class
        else if (/[=(,:\[]\s*$/.test(before) || /return\s*$/.test(before)) stack.push('lit');   // object literal
        else stack.push('blk');
 } else if (c === '}') { stack.pop(); while (decls.length && decls[decls.length - 1].depth > stack.length) decls.pop(); }
    }
    if (inStr === "'" || inStr === '"') inStr = null;                       // quotes never run past a line
    const end = code.replace(/\s+$/, '');
    if (end) prevEnd = end[end.length - 1];
  }
  return lines.join('\n');
}

/* Turns the variables a pause point can see into short display strings. */
function watchValues(read) {
  let v; try { v = read(); } catch (e) { return null; }
  const show = x => {
    if (x === undefined) return '(not set yet)';
    if (typeof x === 'function') return null;                     // functions are not variables to watch
    if (typeof x === 'number') return Number.isInteger(x) ? String(x) : String(+x.toFixed(4));
    if (typeof x === 'string') return JSON.stringify(x.length > 60 ? x.slice(0, 60) + '…' : x);
    if (typeof x === 'boolean') return x ? 'true' : 'false';
    if (x === null) return 'null';
    if (Array.isArray(x) || ArrayBuffer.isView(x)) { const a = Array.from(x).slice(0, 12).map(y => typeof y === 'object' ? '{…}' : show(y)); return `[${a.join(', ')}${x.length > 12 ? ', … ' + x.length + ' items' : ''}]`; }
    const name = x.constructor && x.constructor.name;
    if (name && name !== 'Object') return name;                  // a library object, such as a Servo
    return '{' + Object.entries(x).slice(0, 6).map(([k, y]) => k + ': ' + (typeof y === 'object' ? '…' : show(y))).join(', ') + '}';
  };
  const out = [];
  for (const [k, x] of Object.entries(v)) { const s = show(x); if (s != null) out.push([k, s]); }
  return out;
}

class SketchError extends Error { constructor(msg, line) { super(msg); this.line = line; } }

class MCU {
  constructor(sim, B, code, opts = {}) {
    this.sim = sim; this.B = B; this.spec = B.def.mcu; this.code = code;
    this.out = opts.out;            // (kind, data) -> post to the UI
    this.nvs = opts.nvs || {};
    this.pins = {};
    this.i2c = Object.assign({}, this.spec.i2c);
    this.running = false;
    this.codeT = 0;                 // the sketch's own clock (s)
    this.wake = 0;                  // when the sketch resumes
    this.timers = [];               // tone() durations etc.
    this.interrupts = new Map();
    this.httpQueue = [];
    this.ledc = { ch: {}, pin: {} };
    this.adcBits = this.spec.adcBits;
    this.pwmBits = this.spec.pwmBits;
    this.wifi = { status: 0, ssid: '', t: 0, mode: 0 };
    this.factory = this.compile(code);
  }

  /* ---------- compile ---------- */
  compile(code) {
    let tr;
    // MicroPython programs (main.py) go through micropython.js instead.
    if (typeof pyIsPython === 'function' && pyIsPython(code)) {
      if (!['esp32', 'esp8266', 'rp2040'].includes(this.spec.family)) throw new SketchError(`MicroPython doesn't run on ${this.B.def.name}. Use an ESP32, ESP8266 or Raspberry Pi Pico board, or write the program in C++.`, 1);
      try { tr = { js: pyTranspile(code), py: true }; }
      catch (e) { throw new SketchError(e.message, e.line || 1); }
    } else {
      try { tr = transpile(code); }
      catch (e) { throw new SketchError(e.message, e.line); }
    }
    if (!tr.py && !this.spec.wifi && /\bWiFi\b|\bWebServer\b/.test(code)) throw new SketchError(`${this.B.def.name} has no Wi-Fi. Use an ESP32 board for WiFi/WebServer.`, (code.split('\n').findIndex(l => /WiFi|WebServer/.test(l)) + 1) || 1);
    const api = this.makeApi();
    const names = Object.keys(api);
    // C++ sketches get breakpoint checks (see instrumentBreakpoints); if that
    // ever produces code the browser rejects, run the sketch without them.
    this.bp = this.bp || { on: false };
    const wrap = js => (tr.py ? '' : '"use strict";\n') + js + '\n;return { setup: typeof setup === "function" ? setup : null, loop: typeof loop === "function" ? loop : null };';
    let fn;
    if (!tr.py) { try { fn = new Function(...names, '__S', '__BP', wrap(instrumentBreakpoints(tr.js))); this.canBreak = true; } catch (e) { fn = null; } }
    if (!fn) {
      this.canBreak = false;
      try { fn = new Function(...names, '__S', '__BP', wrap(tr.js)); }
      catch (e) { throw new SketchError(friendlySyntax(e.message), 1); }
    }
    return () => fn(...names.map(n => api[n]), {}, this.bp);
  }

  /* ---------- debugging ---------- */
  setBreakpoints(lines) { this.bp = this.bp || { on: false }; for (const k of Object.keys(this.bp)) if (/^\d+$/.test(k)) delete this.bp[k]; for (const l of lines || []) this.bp[l] = true; this.bp.on = !!(lines && lines.length) || !!this.paused; }
  // Carry on after a pause. step: stop again at the next statement.
  resume(step) {
    if (!this.paused) return;
    this.paused = false;
    this.bp.step = !!step; if (step) this.bp.on = true;
    // the sketch's clock does not run while paused, as on a halted chip
    this.codeT = this.wake = this.sim.t;
    this.bp.on = this.bp.step || Object.keys(this.bp).some(k => /^\d+$/.test(k));
  }

  /* ---------- power / reset ---------- */
  setPower(on) {
    if (on) this.reset();
    else { this.running = false; this.pins = {}; this.sim.dirty = true; }
  }
  reset() {
    this.paused = false; if (this.bp) this.bp.step = false;
    this.pins = {}; this.timers = []; this.interrupts.clear(); this.ledc = { ch: {}, pin: {} };
    this.codeT = this.sim.t; this.wake = this.sim.t;
    this.wifi = { status: 0, ssid: '', t: 0, mode: 0 };
    this.adcBits = this.spec.adcBits; this.pwmBits = this.spec.pwmBits;
    this.i2c = Object.assign({}, this.spec.i2c);
    let prog;
    try { prog = this.factory(); }
    catch (e) { this.fail(e); return; }
    if (!prog.setup || !prog.loop) { this.fail(new SketchError('A sketch needs both void setup() and void loop().', 1)); return; }
    this.gen = (function* main() { yield* prog.setup(); for (;;) { yield* prog.loop(); yield ['loop']; } })();
    this.running = true;
    this.out('reset', {});
  }
  fail(e) {
    this.running = false;
    const line = e.line || lineFromStack(e.stack);
    this.out('error', { msg: friendlyRuntime(e.message), line });
  }

  /* ---------- the sketch's scheduler ---------- */
  runUntil(t) {
    if (!this.running || this.paused) return;
    this.runTimers(t);
    let guard = 0;
    while (this.running && this.wake <= t) {
      if (this.codeT < this.wake) this.codeT = this.wake;
      let r;
      try { r = this.gen.next(); }
      catch (e) { this.fail(e); return; }
      if (r.done) { this.running = false; return; }
      const y = r.value;
      if (Array.isArray(y)) {
        if (y[0] === 'bp') {
          // stop here until the page says continue or step
          this.bp.step = false; this.paused = true; this.wake = this.codeT;
          this.out('break', { line: y[1], vars: y[2] ? watchValues(y[2]) : null });
          return;
        }
        if (y[0] === 'd') { this.wake = this.codeT + Math.max(0, y[1]); }
        else if (y[0] === 'loop') { this.codeT += 5e-6; this.wake = this.codeT; } // one loop() pass ≈ 5 µs
      } else {
        // `yield 0` inside a loop: count CPU time so busy loops advance time.
        this.codeT += 2e-7; this.wake = this.codeT;
      }
      if (++guard > 400000) { this.wake = t + this.sim.dt; this.out('warn', 'The sketch is very busy (tight loop with no delay).'); break; }
    }
  }
  runTimers(t) {
    for (let i = this.timers.length - 1; i >= 0; i--) if (this.timers[i].at <= t) { const tm = this.timers.splice(i, 1)[0]; tm.fn(); }
  }
  // Runs a callback (ISR, web handler) to completion right now.
  runSync(fn, ...args) {
    try {
      const g = fn(...args);
      if (g && typeof g.next === 'function') { let n = 0; while (!g.next().done && ++n < 1e6); }
    } catch (e) { this.fail(e); }
  }
  // After each time step: software PWM edges, interrupts, Wi-Fi timing.
  afterStep() {
    if (!this.running) return;
    for (const [g, p] of Object.entries(this.pins)) {
      if (p.pwm != null && p.mode === 'out') {
        // Sigma-delta PWM: over many steps the pin is high `duty` of the time,
        // so LEDs, motors and RC filters see the right average.
        p.acc = (p.acc || 0) + p.pwm;
        const lvl = p.acc >= 1 ? 1 : 0;
        if (lvl) p.acc -= 1;
        if (lvl !== p.level) { p.level = lvl; this.sim.dirty = true; }
      }
    }
    if (this.interrupts.size) {
      for (const [g, it] of this.interrupts) {
        const v = this.readDigital(+g, true);
        const prev = it.last;
        it.last = v;
        if (prev == null || v === prev) continue;
        const m = it.mode;
        if (m === 'CHANGE' || (m === 'RISING' && v) || (m === 'FALLING' && !v)) this.runSync(it.fn);
      }
    }
    if (this.wifi.status === 'connecting' && this.sim.t >= this.wifi.t) { this.wifi.status = 3; this.out('wifi', { ssid: this.wifi.ssid, ip: '192.168.4.20' }); }
  }

  /* ---------- pin helpers ---------- */
  pin(g) {
    g = this.gpio(g);
    return this.pins[g] || (this.pins[g] = { mode: 'in', level: 0 });
  }
  gpio(g) {
    if (typeof g === 'string') { const c = this.spec.consts[g] ?? this.spec.consts['P' + g]; if (c != null) return c; const n = parseInt(g.replace(/\D/g, ''), 10); return isNaN(n) ? -1 : n; }
    return g | 0;
  }
  hasPin(g) { return this.B.gpioNodes.has(g); }
  readVolts(g) {
    this.sim.solveNow();
    const node = this.B.gpioNodes.get(g);
    if (node == null || node === -2) return null; // not wired anywhere
    return this.sim.nodeV(node) - this.sim.v(this.B, 'GND');
  }
  readDigital(g, quiet) {
    const p = this.pin(g), v = this.readVolts(g);
    if (v == null) return p.mode === 'pullup' ? 1 : p.mode === 'out' ? p.level : 0;
    return v > this.spec.vcc * 0.5 ? 1 : 0;
  }
  write(g, lvl) {
    const p = this.pin(g);
    if (p.mode !== 'out' && p.mode !== 'od') p.mode = 'out';
    p.pwm = null; p.tone = 0;
    const l = lvl ? 1 : 0;
    if (p.level !== l) {
      p.level = l; this.sim.dirty = true;
      // Time-stamped history so fast pulse trains (stepper drivers) can be replayed.
      (p.hist || (p.hist = [])).push([this.codeT, l]);
      if (p.hist.length > 600) p.hist.splice(0, 300);
    }
  }
  checkPinExists(g, what) {
    if (!this.hasPin(g)) this.out('warn', `${what}: GPIO ${g} doesn't exist on ${this.B.def.name}.`);
  }

  /* ---------- I²C device look-up ---------- */
  findI2C(type, addr) {
    const devs = this.sim.i2cDevices(this.B);
    return devs.find(P => P.type === type && (addr == null || parseInt(prop(P, 'addr'), 16) === addr)) || null;
  }

  /* ---------- the API visible to sketches ---------- */
  makeApi() {
    const M = this, spec = this.spec, sim = this.sim;
    const api = {
      HIGH, LOW, INPUT: 'INPUT', OUTPUT: 'OUTPUT', INPUT_PULLUP: 'INPUT_PULLUP', INPUT_PULLDOWN: 'INPUT_PULLDOWN', OUTPUT_OPEN_DRAIN: 'OUTPUT_OPEN_DRAIN',
      RISING: 'RISING', FALLING: 'FALLING', CHANGE: 'CHANGE', LSBFIRST: 0, MSBFIRST: 1,
      DEC: 10, HEX: 16, OCT: 8, BIN: 2, PI: Math.PI, TWO_PI: Math.PI * 2, HALF_PI: Math.PI / 2, DEG_TO_RAD: Math.PI / 180, RAD_TO_DEG: 180 / Math.PI, EULER: Math.E,
      NO_KEY: '',
      __int, __float, __char, __arr, __sizeof, __sprintf, __strcpy, memcpy: __memcpy,
      F: s => s, PSTR: s => s, String: (v, f) => (v === undefined ? '' : typeof v === 'number' ? fmtPrint(v, f == null ? (Number.isInteger(v) ? 10 : 2) : f) : String(v)),
      pinMode(g, mode) {
        g = M.gpio(g);
        M.checkPinExists(g, 'pinMode');
        if (mode === 'OUTPUT' && (spec.inputOnly || []).includes(g)) M.out('warn', `GPIO ${g} is input-only on ${M.B.def.name}; it can't drive an output.`);
        const p = M.pin(g);
        p.mode = PIN_MODES[mode] || 'in';
        if ((spec.inputOnly || []).includes(g) && p.mode !== 'in') p.mode = 'in';
        p.pwm = null; p.servo = null; p.tone = 0;
        sim.dirty = true;
      },
      digitalWrite(g, v) {
        g = M.gpio(g);
        const p = M.pin(g);
        if (p.mode === 'in' || p.mode === 'pullup') {
          // Arduino quirk: writing HIGH to an input turns on the pull-up.
          p.mode = v ? 'pullup' : 'in'; sim.dirty = true; return;
        }
        if ((spec.inputOnly || []).includes(g)) return;
        M.write(g, v);
      },
      digitalRead(g) { return M.readDigital(M.gpio(g)); },
      analogRead(g) {
        g = M.gpio(g);
        if (spec.adc && !spec.adc.includes(g)) M.out('warn', `analogRead: GPIO ${g} has no ADC on ${M.B.def.name}.`);
        if (spec.adc2 && spec.adc2.includes(g) && M.wifi.status === 3) { M.out('warn', `analogRead(${g}): ADC2 pins don't work while Wi-Fi is on. Use GPIO 32–39.`); return 0; }
        const v = M.readVolts(g);
        const max = (1 << M.adcBits) - 1;
        if (v == null) return Math.floor(Math.random() * 8); // floating input: noise near 0
        return Math.max(0, Math.min(max, Math.round((v / spec.vcc) * max)));
      },
      analogReadMilliVolts(g) { const v = M.readVolts(M.gpio(g)); return v == null ? 0 : Math.round(Math.max(0, Math.min(spec.vcc, v)) * 1000); },
      analogReadResolution(b) { M.adcBits = b | 0; },
      analogWriteResolution(b) { M.pwmBits = b | 0; },
      analogSetAttenuation() {}, analogSetPinAttenuation() {}, analogReference() {},
      analogWrite(g, val) {
        g = M.gpio(g);
        const max = (1 << M.pwmBits) - 1;
        if (spec.pwm && !spec.pwm.includes(g)) { M.write(g, val >= max / 2 ? 1 : 0); M.out('warn', `analogWrite: pin ${g} has no PWM on ${M.B.def.name} (only ${spec.pwm.join(', ')}).`); return; }
        const p = M.pin(g);
        p.mode = 'out'; p.tone = 0;
        const d = Math.max(0, Math.min(1, val / max));
        if (d <= 0) { p.pwm = null; M.write(g, 0); } else if (d >= 1) { p.pwm = null; M.write(g, 1); } else p.pwm = d;
        // usual analogWrite frequencies: ~490 Hz on AVR (980 Hz on pins 5/6), 1 kHz elsewhere
        p.pwmF = spec.family === 'avr' ? (g === 5 || g === 6 ? 980 : 490) : spec.family === 'esp8266' ? 1000 : spec.family === 'rp2040' ? 1000 : 1000;
        sim.dirty = true;
      },
      dacWrite(g, val) {
        g = M.gpio(g);
        if (!(spec.dac || []).includes(g)) { M.out('warn', `dacWrite: GPIO ${g} has no DAC (ESP32: 25, 26).`); return; }
        const p = M.pin(g); p.mode = 'dac'; p.dac = Math.max(0, Math.min(255, val)) / 255 * spec.vcc; sim.dirty = true;
      },
      touchRead(g) {
        g = M.gpio(g);
        if (spec.touch && spec.touch[g] == null) { M.out('warn', `touchRead: GPIO ${g} isn't a touch pin.`); }
        const touched = sim.partsOnNet(M.B.gpioNet.get(g), 'P').some(r => r.P.type === 'touch_pad' && r.P.st.on);
        return touched ? 12 + Math.floor(Math.random() * 4) : 70 + Math.floor(Math.random() * 6);
      },
      // ESP32 LEDC PWM (both the old channel API and the 3.x pin API).
      ledcSetup(ch, freq, res) { M.ledc.ch[ch] = { freq, res, pins: [] }; return freq; },
      ledcAttachPin(g, ch) { g = M.gpio(g); const c = M.ledc.ch[ch] || (M.ledc.ch[ch] = { freq: 5000, res: 8, pins: [] }); c.pins.push(g); M.pin(g).mode = 'out'; },
      ledcAttach(g, freq, res) { g = M.gpio(g); M.ledc.pin[g] = { freq, res }; M.pin(g).mode = 'out'; return true; },
      ledcAttachChannel(g, freq, res, ch) { g = M.gpio(g); M.ledc.pin[g] = { freq, res }; M.pin(g).mode = 'out'; return true; },
      ledcDetach(g) { delete M.ledc.pin[M.gpio(g)]; }, ledcDetachPin(g) { },
      ledcWrite(x, duty) {
        const targets = M.ledc.pin[x] ? [[x, M.ledc.pin[x]]] : M.ledc.ch[x] ? M.ledc.ch[x].pins.map(g => [g, M.ledc.ch[x]]) : [];
        if (!targets.length) M.out('warn', `ledcWrite(${x}): attach the pin first with ledcAttach(pin, freq, bits).`);
        for (const [g, c] of targets) {
          const p = M.pin(g), max = (1 << c.res) - 1, d = Math.max(0, Math.min(1, duty / max));
          p.mode = 'out'; p.tone = 0;
          // 50 Hz PWM is a servo signal: work out the angle from the pulse width.
          if (Math.abs(c.freq - 50) < 5) { const us = d * 20000; p.servo = Math.max(0, Math.min(180, (us - 500) / 2000 * 180)); }
          if (d <= 0) { p.pwm = null; p.level = 0; } else if (d >= 1) { p.pwm = null; p.level = 1; } else p.pwm = d;
          p.pwmF = c.freq;            // remembered for the logic analyzer
          sim.dirty = true;
        }
      },
      ledcWriteTone(x, f) { const gs = M.ledc.pin[x] ? [x] : (M.ledc.ch[x] ? M.ledc.ch[x].pins : []); for (const g of gs) api.tone(g, f); return f; },
      tone(g, f, dur) {
        g = M.gpio(g);
        const p = M.pin(g); p.mode = 'out'; p.tone = f > 0 ? f : 0; p.pwm = f > 0 ? 0.5 : null; sim.dirty = true;
        if (dur) M.timers.push({ at: M.codeT + dur / 1000, fn: () => api.noTone(g) });
      },
      noTone(g) { g = M.gpio(g); const p = M.pin(g); p.tone = 0; p.pwm = null; M.write(g, 0); },
      millis: () => Math.floor(M.codeT * 1000),
      micros: () => Math.floor(M.codeT * 1e6),
      *delay(ms) { yield ['d', Math.max(0, +ms || 0) / 1000]; },
      *delayMicroseconds(us) { yield ['d', Math.max(0, +us || 0) / 1e6]; },
      *__yield() { yield ['d', 0]; },
      *__may(v) { if (v && typeof v.next === 'function' && typeof v[Symbol.iterator] === 'function') return yield* v; return v; },
      *pulseIn(g, state = 1, timeout = 1000000) {
        g = M.gpio(g);
        const net = M.B.gpioNet.get(g);
        // HC-SR04: echo width = distance × 58 µs/cm. The echo may reach the
        // pin through a resistor divider, so look one resistor away too.
        const us = sim.netsNear(net).map(n => sim.partsOnNet(n, 'ECHO').find(r => r.P.type === 'hcsr04')).find(Boolean);
        if (us) {
          const P = us.P;
          const trig = sim.mcuPinsOnNet(sim.netOfPin(P, 'TRIG')).length > 0;
          if (!powered(sim, P, 'VCC', 'GND', 4.5) || !trig) { yield ['d', timeout / 1e6]; return 0; }
          const cm = P.st.cm != null ? P.st.cm : 100;
          const width = cm * 58.3;
          if (width > timeout || cm > 400) { yield ['d', Math.min(timeout, 38000) / 1e6]; return 0; }
          yield ['d', (width + 460) / 1e6];
          return Math.round(width);
        }
        // Modules publishing a frequency (TCS3200): half period.
        const f = sim.netFreq.get(net);
        if (f) { yield ['d', 1 / f]; return Math.round(5e5 / f); }
        // Otherwise measure the real pin: wait for the pulse, then time it.
        const t0 = M.codeT, lim = timeout / 1e6;
        while (M.readDigital(g) === state) { yield ['d', sim.dt]; if (M.codeT - t0 > lim) return 0; }
        while (M.readDigital(g) !== state) { yield ['d', sim.dt]; if (M.codeT - t0 > lim) return 0; }
        const s = M.codeT;
        while (M.readDigital(g) === state) { yield ['d', sim.dt]; if (M.codeT - t0 > lim) return 0; }
        return Math.round((M.codeT - s) * 1e6);
      },
      shiftOut(dp, cp, order, val) {
        for (let i = 0; i < 8; i++) {
          const bit = order === 0 ? (val >> i) & 1 : (val >> (7 - i)) & 1;
          M.write(M.gpio(dp), bit);
          M.write(M.gpio(cp), 1); sim.solveNow(); stepParts(sim);
          M.write(M.gpio(cp), 0); sim.solveNow(); stepParts(sim);
        }
      },
      shiftIn(dp, cp, order) {
        let v = 0;
        for (let i = 0; i < 8; i++) {
          M.write(M.gpio(cp), 1); sim.solveNow(); stepParts(sim);
          const b = M.readDigital(M.gpio(dp));
          v |= order === 0 ? b << i : b << (7 - i);
          M.write(M.gpio(cp), 0); sim.solveNow(); stepParts(sim);
        }
        return v;
      },
      attachInterrupt(n, fn, mode) {
        const g = spec.family === 'avr' ? ({ 0: 2, 1: 3 }[n] ?? n) : M.gpio(n);
        M.interrupts.set(g, { fn, mode, last: M.readDigital(g, true) });
      },
      detachInterrupt(n) { M.interrupts.delete(spec.family === 'avr' ? ({ 0: 2, 1: 3 }[n] ?? n) : M.gpio(n)); },
      digitalPinToInterrupt: g => (spec.family === 'avr' ? ({ 2: 0, 3: 1 }[M.gpio(g)] ?? -1) : M.gpio(g)),
      interrupts() {}, noInterrupts() {},
      map(x, a, b, c, d) { return Math.trunc(((x - a) * (d - c)) / (b - a) + c); },
      constrain: (x, a, b) => (x < a ? a : x > b ? b : x),
      min: Math.min, max: Math.max, abs: Math.abs, sqrt: Math.sqrt, pow: Math.pow, sq: x => x * x, round: Math.round, floor: Math.floor, ceil: Math.ceil,
      sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2, exp: Math.exp, log: Math.log, log10: Math.log10, fabs: Math.abs, fmod: (a, b) => a % b,
      radians: d => d * Math.PI / 180, degrees: r => r * 180 / Math.PI, isnan: isNaN, isinf: x => !isFinite(x) && !isNaN(x),
      random(a, b) { if (b == null) { b = a; a = 0; } return Math.floor(a + Math.random() * (b - a)); },
      randomSeed() {}, esp_random: () => (Math.random() * 4294967296) >>> 0,
      bitRead: (v, b) => (v >> b) & 1, bitSet: (v, b) => v | (1 << b), bitClear: (v, b) => v & ~(1 << b), bitWrite: (v, b, x) => (x ? v | (1 << b) : v & ~(1 << b)), bit: b => 1 << b,
      lowByte: v => v & 255, highByte: v => (v >> 8) & 255, word: (h, l) => (l == null ? h & 0xffff : ((h & 255) << 8) | (l & 255)),
      isDigit: c => /^[0-9]$/.test(c), isAlpha: c => /^[A-Za-z]$/.test(c), isAlphaNumeric: c => /^[A-Za-z0-9]$/.test(c), isSpace: c => /^\s$/.test(c), isUpperCase: c => /^[A-Z]$/.test(c), isLowerCase: c => /^[a-z]$/.test(c),
      toupper: c => String(c).toUpperCase(), tolower: c => String(c).toLowerCase(), atoi: s => parseInt(s, 10) || 0, atof: s => parseFloat(s) || 0,
      dtostrf: (v, w, p) => (+v).toFixed(p).padStart(w),
      temperatureRead: () => 42 + Math.random(),
      ESP: { restart() { M.out('serial', '\n[ESPSIM] ESP.restart()\n'); M.timers.push({ at: M.codeT, fn: () => M.reset() }); }, getFreeHeap: () => 250000, getChipModel: () => 'ESP32 (simulated)', getCpuFreqMHz: () => 240, getEfuseMac: () => 0x24a1600000 },
      esp_restart() { api.ESP.restart(); },
      Serial: null, Serial1: null, Serial2: null, Wire: null, WiFi: null, SPI: { begin() {}, transfer: v => 0 },
      Servo: null, LiquidCrystal_I2C: null, Adafruit_SSD1306: null, Adafruit_NeoPixel: null, DHT: null, Adafruit_BMP280: null, WebServer: null, Preferences: null, Keypad: null,
      makeKeymap: k => k,
      SSD1306_SWITCHCAPVCC: 2, SSD1306_EXTERNALVCC: 1, SSD1306_WHITE: 1, SSD1306_BLACK: 0, SSD1306_INVERSE: 2, WHITE: 1, BLACK: 0, INVERSE: 2,
      NEO_GRB: 0x52, NEO_RGB: 0x06, NEO_GRBW: 0xd2, NEO_KHZ800: 0, NEO_KHZ400: 0x100,
      DHT11: 11, DHT22: 22, DHT21: 21, AM2301: 21,
      WL_CONNECTED: 3, WL_IDLE_STATUS: 0, WL_DISCONNECTED: 6, WL_NO_SSID_AVAIL: 1, WL_CONNECT_FAILED: 4, WIFI_STA: 1, WIFI_AP: 2, WIFI_AP_STA: 3, WIFI_OFF: 0,
      HTTP_GET: 'GET', HTTP_POST: 'POST', HTTP_ANY: 'ANY'
    };
    // Board constants: A0, LED_BUILTIN, PA5, T0…
    for (const [k, v] of Object.entries(spec.consts)) api[k] = v;
    // GPIO numbers as "D5"-style names don't exist in Arduino; leave them out.

    /* ---- Serial ---- */
    const serial = name => ({
      baud: 0, inbuf: '', timeout: 1000,
      begin(b) { this.baud = b; },
      end() {},
      print(v, f) { M.out('serial', fmtPrint(v, f)); return 1; },
      println(v, f) { M.out('serial', (v === undefined ? '' : fmtPrint(v, f)) + '\r\n'); return 1; },
      printf(fmt, ...a) { const s = __sprintf(fmt, ...a); M.out('serial', s); return s.length; },
      write(v) { M.out('serial', typeof v === 'number' ? String.fromCharCode(v) : String(v)); return 1; },
      available() { return M.serialIn.length; },
      availableForWrite: () => 128,
      read() { if (!M.serialIn.length) return -1; const c = M.serialIn[0]; M.serialIn = M.serialIn.slice(1); return c; },
      peek() { return M.serialIn.length ? M.serialIn[0] : -1; },
      readString() { const s = M.serialIn; M.serialIn = ''; return s; },
      readStringUntil(c) { const i = M.serialIn.indexOf(c); if (i < 0) { const s = M.serialIn; M.serialIn = ''; return s; } const s = M.serialIn.slice(0, i); M.serialIn = M.serialIn.slice(i + 1); return s; },
      readBytesUntil(c, buf, n) { return 0; },
      parseInt() { const m = /-?\d+/.exec(M.serialIn); if (!m) { M.serialIn = ''; return 0; } M.serialIn = M.serialIn.slice(m.index + m[0].length); return +m[0]; },
      parseFloat() { const m = /-?\d+(\.\d+)?/.exec(M.serialIn); if (!m) { M.serialIn = ''; return 0; } M.serialIn = M.serialIn.slice(m.index + m[0].length); return +m[0]; },
      setTimeout(t) { this.timeout = t; }, flush() {},
      toString: () => name, valueOf: () => 1
    });
    M.serialIn = '';
    api.Serial = serial('Serial'); api.Serial1 = serial('Serial1'); api.Serial2 = serial('Serial2');

    /* ---- Wire (I²C) ---- */
    api.Wire = {
      addr: 0,
      begin(sda, scl) { if (sda != null && scl != null && spec.family === 'esp32') { M.i2c = { sda: M.gpio(sda), scl: M.gpio(scl) }; } },
      setClock() {}, beginTransmission(a) { this.addr = a; }, write() { return 1; },
      // Returns 0 when a device with that address answers (I²C scanner sketches work).
      endTransmission() {
        const devs = sim.i2cDevices(M.B);
        const addrs = devs.map(P => (P.type === 'lcd_i2c' || P.type === 'oled' || P.type === 'bmp280') ? parseInt(prop(P, 'addr'), 16) : -1);
        return addrs.includes(this.addr) ? 0 : 2;
      },
      requestFrom() { return 0; }, available: () => 0, read: () => 0
    };

    /* ---- Servo ---- */
    api.Servo = class {
      constructor() { this.g = -1; this.a = 90; }
      attach(g, mn = 544, mx = 2400) { this.g = M.gpio(g); this.min = mn; this.max = mx; const p = M.pin(this.g); p.mode = 'out'; p.level = 0; p.pwm = null; p.servo = this.a; sim.dirty = true; return 1; }
      write(a) { if (a > 200) return this.writeMicroseconds(a); this.a = Math.max(0, Math.min(180, a)); if (this.g >= 0) M.pin(this.g).servo = this.a; }
      writeMicroseconds(us) { this.write(((us - this.min) / (this.max - this.min)) * 180); }
      read() { return Math.round(this.a); }
      attached() { return this.g >= 0; }
      detach() { if (this.g >= 0) M.pin(this.g).servo = null; this.g = -1; }
      setPeriodHertz() {}
    };

    /* ---- LiquidCrystal_I2C ---- */
    api.LiquidCrystal_I2C = class {
      constructor(addr, cols = 16, rows = 2) { this.addr = addr; this.cols = cols; this.rows = rows; this.cx = 0; this.cy = 0; }
      dev() {
        const P = M.findI2C('lcd_i2c', this.addr);
        if (!P) return null;
        const big = prop(P, 'size') === '20x4', C = big ? 20 : 16, Rr = big ? 4 : 2;
        if (!P.st.lcd) P.st.lcd = { rows: __arr([Rr, C], ' '), bl: true };
        return P.st.lcd;
      }
      init() { const d = this.dev(); if (d) { for (const r of d.rows) r.fill(' '); } this.cx = this.cy = 0; }
      begin(c, r) { if (c) { this.cols = c; this.rows = r; } this.init(); }
      clear() { const d = this.dev(); if (d) for (const r of d.rows) r.fill(' '); this.cx = this.cy = 0; }
      home() { this.cx = this.cy = 0; }
      setCursor(c, r) { this.cx = c | 0; this.cy = r | 0; }
      backlight() { const d = this.dev(); if (d) d.bl = true; }
      noBacklight() { const d = this.dev(); if (d) d.bl = false; }
      setBacklight(v) { v ? this.backlight() : this.noBacklight(); }
      display() {} noDisplay() {} cursor() {} noCursor() {} blink() {} noBlink() {} createChar() {}
      scrollDisplayLeft() { const d = this.dev(); if (d) for (const r of d.rows) r.push(r.shift()); }
      scrollDisplayRight() { const d = this.dev(); if (d) for (const r of d.rows) r.unshift(r.pop()); }
      write(ch) { return this.print(typeof ch === 'number' ? (ch < 8 ? '█' : String.fromCharCode(ch)) : ch); }
      print(v, f) {
        const s = fmtPrint(v, f), d = this.dev();
        if (!d) return s.length;
        for (const ch of s) {
          if (this.cy < d.rows.length && this.cx < d.rows[0].length && this.cx >= 0) d.rows[this.cy][this.cx] = ch === '\xdf' || ch === '\xb0' ? '°' : ch;
          this.cx++;
        }
        return s.length;
      }
      println(v, f) { return this.print(v, f); }
      printf(fmt, ...a) { return this.print(__sprintf(fmt, ...a)); }
    };

    /* ---- Adafruit_SSD1306 + GFX ---- */
    api.Adafruit_SSD1306 = class {
      constructor(w = 128, h = 64) { this.w = w; this.h = h; this.buf = new Uint8Array(128 * 64); this.cx = 0; this.cy = 0; this.ts = 1; this.fg = 1; this.bg = -1; this.wrap = true; this.addr = 0x3c; }
      begin(vcc, addr = 0x3c) { this.addr = addr; return !!M.findI2C('oled', addr); }
      width() { return this.w; } height() { return this.h; }
      clearDisplay() { this.buf.fill(0); }
      display() {
        const P = M.findI2C('oled', this.addr);
        if (!P) return;
        // Pack bits LSB-first into a binary string (cheap to post to the UI).
        let s = '';
        for (let i = 0; i < 1024; i++) { let b = 0; for (let k = 0; k < 8; k++) b |= this.buf[i * 8 + k] << k; s += String.fromCharCode(b); }
        P.st.oled = P.st.oled || { ver: 0, inv: false };
        P.st.oled.shown = s; P.st.oled.ver++;
      }
      invertDisplay(i) { const P = M.findI2C('oled', this.addr); if (P && P.st.oled) P.st.oled.inv = !!i; }
      dim() {} setRotation() {} cp437() {} setFont() {}
      drawPixel(x, y, c) {
        x |= 0; y |= 0;
        if (x < 0 || y < 0 || x >= 128 || y >= this.h) return;
        const i = y * 128 + x;
        this.buf[i] = c === 2 ? this.buf[i] ^ 1 : c ? 1 : 0;
      }
      drawFastHLine(x, y, w, c) { for (let i = 0; i < w; i++) this.drawPixel(x + i, y, c); }
      drawFastVLine(x, y, h, c) { for (let i = 0; i < h; i++) this.drawPixel(x, y + i, c); }
      drawLine(x0, y0, x1, y1, c) {
        x0 |= 0; y0 |= 0; x1 |= 0; y1 |= 0;
        const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
        let err = dx + dy;
        for (let n = 0; n < 1000; n++) {
          this.drawPixel(x0, y0, c);
          if (x0 === x1 && y0 === y1) break;
          const e2 = 2 * err;
          if (e2 >= dy) { err += dy; x0 += sx; }
          if (e2 <= dx) { err += dx; y0 += sy; }
        }
      }
      drawRect(x, y, w, h, c) { this.drawFastHLine(x, y, w, c); this.drawFastHLine(x, y + h - 1, w, c); this.drawFastVLine(x, y, h, c); this.drawFastVLine(x + w - 1, y, h, c); }
      fillRect(x, y, w, h, c) { for (let j = 0; j < h; j++) this.drawFastHLine(x, y + j, w, c); }
      fillScreen(c) { this.fillRect(0, 0, 128, this.h, c); }
      drawRoundRect(x, y, w, h, r, c) { this.drawRect(x, y, w, h, c); }
      fillRoundRect(x, y, w, h, r, c) { this.fillRect(x, y, w, h, c); }
      drawCircle(x0, y0, r, c) { for (let a = 0; a < 360; a += 2) this.drawPixel(Math.round(x0 + r * Math.cos(a * Math.PI / 180)), Math.round(y0 + r * Math.sin(a * Math.PI / 180)), c); }
      fillCircle(x0, y0, r, c) { for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + r) this.drawPixel(x0 + x, y0 + y, c); }
      drawTriangle(a, b, c2, d, e, f, c) { this.drawLine(a, b, c2, d, c); this.drawLine(c2, d, e, f, c); this.drawLine(e, f, a, b, c); }
      fillTriangle(x0, y0, x1, y1, x2, y2, c) {
        const minY = Math.min(y0, y1, y2), maxY = Math.max(y0, y1, y2);
        for (let y = minY; y <= maxY; y++) {
          const xs = [];
          for (const [ax, ay, bx, by] of [[x0, y0, x1, y1], [x1, y1, x2, y2], [x2, y2, x0, y0]]) if ((y >= Math.min(ay, by)) && (y <= Math.max(ay, by)) && ay !== by) xs.push(ax + (y - ay) * (bx - ax) / (by - ay));
          if (xs.length >= 2) this.drawFastHLine(Math.round(Math.min(...xs)), y, Math.round(Math.max(...xs) - Math.min(...xs)) + 1, c);
        }
      }
      drawBitmap(x, y, bmp, w, h, c) { const bw = (w + 7) >> 3; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if ((bmp[j * bw + (i >> 3)] >> (7 - (i & 7))) & 1) this.drawPixel(x + i, y + j, c); }
      setTextSize(s) { this.ts = Math.max(1, s | 0); }
      setTextColor(fg, bg) { this.fg = fg; this.bg = bg == null ? -1 : bg; }
      setCursor(x, y) { this.cx = x; this.cy = y; }
      setTextWrap(w) { this.wrap = !!w; }
      getCursorX() { return this.cx; } getCursorY() { return this.cy; }
      drawChar(x, y, code, fg, bg, s) {
        const rows = glyphRows(code);
        for (let r = 0; r < 8; r++) for (let c = 0; c < 6; c++) {
          const on = r < 7 && c < 5 && (rows[r] >> (4 - c)) & 1;
          if (on || bg >= 0) this.fillRect(x + c * s, y + r * s, s, s, on ? fg : bg);
        }
      }
      write(ch) {
        const code = typeof ch === 'number' ? ch : String(ch).charCodeAt(0);
        if (code === 10) { this.cx = 0; this.cy += 8 * this.ts; return 1; }
        if (code === 13) return 1;
        if (this.wrap && this.cx + 6 * this.ts > 128) { this.cx = 0; this.cy += 8 * this.ts; }
        this.drawChar(this.cx, this.cy, code, this.fg, this.bg, this.ts);
        this.cx += 6 * this.ts;
        return 1;
      }
      print(v, f) { const s = fmtPrint(v, f); for (const ch of s) this.write(ch.charCodeAt(0) === 0xb0 ? 247 : ch.charCodeAt(0)); return s.length; }
      println(v, f) { this.print(v === undefined ? '' : v, f); this.write(10); return 1; }
      printf(fmt, ...a) { return this.print(__sprintf(fmt, ...a)); }
      getTextBounds(s, x, y) { return [x, y, String(s).length * 6 * this.ts, 8 * this.ts]; }
      startscrollright() {} stopscroll() {}
    };

    /* ---- Adafruit_NeoPixel ---- */
    api.Adafruit_NeoPixel = class {
      constructor(n, g, type) { this.n = n | 0; this.g = M.gpio(g); this.px = new Array(this.n).fill(0); this.br = 255; }
      begin() { const p = M.pin(this.g); p.mode = 'out'; p.level = 0; sim.dirty = true; }
      show() {
        const s = this.br / 255;
        M.pin(this.g).neo = this.px.map(c => (Math.round(((c >> 16) & 255) * s) << 16) | (Math.round(((c >> 8) & 255) * s) << 8) | Math.round((c & 255) * s));
      }
      setPixelColor(i, r, g, b) { if (i < 0 || i >= this.n) return; this.px[i] = g === undefined ? r >>> 0 & 0xffffff : ((r & 255) << 16) | ((g & 255) << 8) | (b & 255); }
      getPixelColor(i) { return this.px[i] || 0; }
      fill(c = 0, first = 0, count) { const end = count ? Math.min(this.n, first + count) : this.n; for (let i = first; i < end; i++) this.px[i] = c; }
      clear() { this.px.fill(0); }
      setBrightness(b) { this.br = Math.max(0, Math.min(255, b)); }
      getBrightness() { return this.br; }
      numPixels() { return this.n; }
      setPin(g) { this.g = M.gpio(g); }
      static Color(r, g, b) { return ((r & 255) << 16) | ((g & 255) << 8) | (b & 255); }
      Color(r, g, b) { return api.Adafruit_NeoPixel.Color(r, g, b); }
      static ColorHSV(h = 0, s = 255, v = 255) {
        h = (h % 65536) / 65536 * 6; const i = Math.floor(h), f = h - i;
        const S = s / 255, V = v / 255, p = V * (1 - S), q = V * (1 - S * f), t = V * (1 - S * (1 - f));
        const [r, g, b] = [[V, t, p], [q, V, p], [p, V, t], [p, q, V], [t, p, V], [V, p, q]][i % 6];
        return api.Adafruit_NeoPixel.Color(Math.round(r * 255), Math.round(g * 255), Math.round(b * 255));
      }
      ColorHSV(h, s, v) { return api.Adafruit_NeoPixel.ColorHSV(h, s, v); }
      static gamma32(c) { return c; } gamma32(c) { return c; }
      static gamma8(c) { return c; }
    };

    /* ---- DHT ---- */
    api.DHT = class {
      constructor(g, type) { this.g = M.gpio(g); this.type = type; }
      begin() {}
      sensor() {
        const r = sim.partsOnNet(M.B.gpioNet.get(this.g), 'DATA').find(x => x.P.type === 'dht22');
        return r && powered(sim, r.P, 'VCC', 'GND', 3) ? r.P : null;
      }
      readTemperature(f = false) {
        const P = this.sensor(); if (!P) return NaN;
        let t = P.st.t ?? 24; if (prop(P, 'model') === 'DHT11') t = Math.round(Math.max(0, Math.min(50, t)));
        return f ? t * 9 / 5 + 32 : t;
      }
      readHumidity() { const P = this.sensor(); if (!P) return NaN; const h = P.st.h ?? 55; return prop(P, 'model') === 'DHT11' ? Math.round(Math.max(20, Math.min(90, h))) : h; }
      computeHeatIndex(t, h, f = true) { const T = f ? t : t * 9 / 5 + 32; const hi = 0.5 * (T + 61 + (T - 68) * 1.2 + h * 0.094); return f ? hi : (hi - 32) * 5 / 9; }
    };

    /* ---- Adafruit_BMP280 ---- */
    api.Adafruit_BMP280 = class {
      begin(addr = 0x77) { this.addr = addr; return !!M.findI2C('bmp280', addr); }
      dev() { return M.findI2C('bmp280', this.addr); }
      readTemperature() { const P = this.dev(); return P ? P.st.t ?? 22 : NaN; }
      readPressure() { const P = this.dev(); return P ? (P.st.p ?? 1013.25) * 100 : NaN; }
      readAltitude(sea = 1013.25) { const p = this.readPressure() / 100; return 44330 * (1 - Math.pow(p / sea, 0.1903)); }
      setSampling() {}
    };

    /* ---- Keypad (scanned electrically, like the real library) ---- */
    api.Keypad = class {
      constructor(map, rows, cols, nr, nc) { this.map = map; this.rows = rows.map(g => M.gpio(g)); this.cols = cols.map(g => M.gpio(g)); this.nr = nr; this.nc = nc; this.last = ''; this.hold = 0; }
      scan() {
        for (const r of this.rows) { const p = M.pin(r); p.mode = 'pullup'; }
        let found = '';
        for (let c = 0; c < this.nc && !found; c++) {
          for (let k = 0; k < this.nc; k++) { const p = M.pin(this.cols[k]); if (k === c) { p.mode = 'out'; p.level = 0; } else p.mode = 'in'; }
          sim.dirty = true;
          for (let r = 0; r < this.nr; r++) if (M.readDigital(this.rows[r]) === 0) { found = String(this.map[r][c]); break; }
        }
        for (const c of this.cols) M.pin(c).mode = 'in';
        sim.dirty = true;
        return found;
      }
      getKey() { const k = this.scan(); const out = k && k !== this.last ? k : ''; this.last = k; return out; }
      getState() { return this.last ? 1 : 0; }
      setDebounceTime() {} setHoldTime() {}
      isPressed(ch) { return this.scan() === ch; }
    };

    /* ---- Preferences (ESP32 NVS), saved with the project ---- */
    api.Preferences = class {
      begin(ns) { this.ns = ns; M.nvs[ns] = M.nvs[ns] || {}; return true; }
      end() {}
      _p(k, v) { M.nvs[this.ns][k] = v; M.out('nvs', M.nvs); return 1; }
      _g(k, d) { const v = (M.nvs[this.ns] || {})[k]; return v === undefined ? d : v; }
      putInt(k, v) { return this._p(k, v | 0); } getInt(k, d = 0) { return this._g(k, d); }
      putUInt(k, v) { return this._p(k, v >>> 0); } getUInt(k, d = 0) { return this._g(k, d); }
      putLong(k, v) { return this._p(k, v); } getLong(k, d = 0) { return this._g(k, d); }
      putULong(k, v) { return this._p(k, v); } getULong(k, d = 0) { return this._g(k, d); }
      putFloat(k, v) { return this._p(k, +v); } getFloat(k, d = 0) { return this._g(k, d); }
      putDouble(k, v) { return this._p(k, +v); } getDouble(k, d = 0) { return this._g(k, d); }
      putBool(k, v) { return this._p(k, !!v); } getBool(k, d = false) { return this._g(k, d); }
      putString(k, v) { return this._p(k, String(v)); } getString(k, d = '') { return this._g(k, d); }
      putUChar(k, v) { return this._p(k, v & 255); } getUChar(k, d = 0) { return this._g(k, d); }
      isKey(k) { return (M.nvs[this.ns] || {})[k] !== undefined; }
      remove(k) { delete M.nvs[this.ns][k]; M.out('nvs', M.nvs); return true; }
      clear() { M.nvs[this.ns] = {}; M.out('nvs', M.nvs); return true; }
    };

    /* ---- Wi-Fi (simulated access point, no real network) ---- */
    const ip = { toString: () => '192.168.4.20', valueOf: () => 0x1404a8c0 };
    api.WiFi = {
      mode(m) { M.wifi.mode = m; return true; },
      begin(ssid, pass) { M.wifi.ssid = String(ssid || ''); M.wifi.status = 'connecting'; M.wifi.t = sim.t + 1.2; return 0; },
      status() { return M.wifi.status === 'connecting' ? 6 : M.wifi.status; },
      isConnected() { return M.wifi.status === 3; },
      disconnect() { M.wifi.status = 6; return true; },
      localIP: () => ip, softAPIP: () => ({ toString: () => '192.168.4.1' }),
      softAP(ssid) { M.wifi.status = 3; M.wifi.ssid = ssid; M.out('wifi', { ssid, ip: '192.168.4.1', ap: true }); return true; },
      SSID: () => M.wifi.ssid, RSSI: () => -52, macAddress: () => '24:A1:60:00:00:01', setHostname() { return true; }, getHostname: () => 'espsim',
      scanNetworks() { return 2; }, scanDelete() {},
      // Two clearly-simulated networks so scan sketches print something.
      _nets: ['ESPSIM-Network', 'ESPSIM-Guest'],
      SSIDList(i) { return this._nets[i] || ''; }, encryptionType: () => 3, setAutoReconnect() {}
    };
    api.WiFi.SSID = i => (i == null ? M.wifi.ssid : api.WiFi._nets[i] || '');
    api.WiFi.RSSI = i => (i == null ? -52 : [-48, -67][i] || -80);

    api.WebServer = class {
      constructor(port = 80) { this.port = port; this.routes = []; this.req = null; this.res = null; this.nf = null; M.server = this; }
      on(path, a, b) { const h = b || a, method = b ? a : 'ANY'; this.routes.push({ path, method, h }); }
      onNotFound(h) { this.nf = h; }
      begin() { M.out('server', { port: this.port }); }
      close() {} stop() {}
      handleClient() {
        while (M.httpQueue.length) {
          const req = M.httpQueue.shift();
          if (M.wifi.status !== 3) { M.out('http', { id: req.id, code: 0, body: 'The board is not connected to Wi-Fi (call WiFi.begin and wait for WL_CONNECTED).' }); continue; }
          this.req = req; this.res = null; this.hdr = {};
          const r = this.routes.find(x => x.path === req.path && (x.method === 'ANY' || x.method === req.method));
          if (r) M.runSync(r.h); else if (this.nf) M.runSync(this.nf); else this.send(404, 'text/plain', 'Not found: ' + req.path);
          M.out('http', Object.assign({ id: req.id }, this.res || { code: 500, type: 'text/plain', body: 'The handler did not call server.send().' }));
        }
      }
      send(code, type = 'text/html', body = '') { this.res = { code, type, body: String(body), headers: this.hdr }; }
      send_P(code, type, body) { this.send(code, type, body); }
      sendHeader(k, v) { this.hdr[k] = v; if (/^location$/i.test(k)) this.redirect = v; }
      arg(n) { return this.req ? (typeof n === 'number' ? Object.values(this.req.args)[n] : this.req.args[n] ?? '') : ''; }
      argName(i) { return Object.keys(this.req.args)[i]; }
      hasArg(n) { return !!this.req && n in this.req.args; }
      args() { return this.req ? Object.keys(this.req.args).length : 0; }
      uri() { return this.req ? this.req.path : ''; }
      method() { return this.req ? this.req.method : 'GET'; }
      client() { return { remoteIP: () => ({ toString: () => '192.168.4.2' }) }; }
    };
    // Libraries added by other files (parts2.js …).
    for (const ext of (typeof LIB_EXT !== 'undefined' ? LIB_EXT : [])) ext(api, M, sim, spec);
    return api;
  }
}

// Lets a library step logic chips mid-sketch (shiftOut needs the 595 to see
// each clock edge even though no simulated time passes between them).
function stepParts(sim) { for (const P of sim.parts) if (P.def.cat === 'Logic' && P.def.step) P.def.step(P, sim, 0); sim.dirty = true; }

function lineFromStack(stack) {
  const m = /<anonymous>:(\d+):(\d+)/.exec(stack || '') || /Function:(\d+):(\d+)/.exec(stack || '');
  return m ? Math.max(1, +m[1] - 3) : null;
}
function friendlyRuntime(msg) {
  let m;
  if ((m = /^(\w+) is not defined/.exec(msg))) return `'${m[1]}' was not declared in this scope (or its library isn't supported in ESPSIM yet).`;
  if ((m = /Cannot read propert(?:y|ies) of (undefined|null) \(reading '(\w+)'\)/.exec(msg))) return `Tried to use .${m[2]} on something that doesn't exist (an array index out of range, or an object that wasn't created).`;
  if ((m = /(\w+(?:\.\w+)*) is not a function/.exec(msg))) return `${m[1]}() isn't available in ESPSIM's ${'Arduino'} library support.`;
  if (/Assignment to constant/.test(msg)) return 'You assigned to a const variable.';
  return msg;
}
function friendlySyntax(msg) {
  if (/Unexpected token/.test(msg)) return 'Syntax error: ' + msg + '. Check for a missing ; or bracket, or C++ features ESPSIM can\'t run (pointers, structs).';
  return msg;
}

/* =====================================================================
 * ESPSIM — simulation engine (runs inside the Web Worker)
 * ---------------------------------------------------------------------
 * Owns the netlist, the per-part state and the clock. Each time step:
 *   1. lets every running sketch execute up to the current time
 *   2. solves the circuit for the next dt
 *   3. lets every part update its state (capacitor charge, flip-flops,
 *      LED brightness, servo angle…) and checks pin interrupts
 * ===================================================================== */

class Sim {
  constructor(project) {
    this.t = 0;
    this.NL = buildNetlist(project);
    this.netFreq = new Map();
    this.ctx = { sim: this };
    this.parts = [];
    this.byId = new Map();
    this.warnings = new Set();

    // ---- create a live record ("P") for every electrical part ----
    for (const part of project.parts) {
      const def = PARTS[part.type];
      if (!def || def.noElectrical || def.breadboard) continue;
      const P = {
        id: part.id, type: part.type, def, props: Object.assign({}, part.props || {}),
        st: Object.assign({}, part.state || {}), vis: {}, nodeOf: {}, internals: {}
      };
      this.parts.push(P);
      this.byId.set(part.id, P);
    }

    // ---- choose ground: a board's GND, else a supply's negative ----
    const nets = this.NL.nets;
    let groundNet = -1;
    const pickGround = test => {
      for (const n of nets) for (const k of n.partPins) { const { part, pin } = this.NL.pinInfo.get(k); if (test(part, pin)) return n.id; }
      return -1;
    };
    groundNet = pickGround((part, pin) => PARTS[part.type].board && pin.label === 'GND');
    if (groundNet < 0) groundNet = pickGround((part, pin) => pin.gnd);
    if (groundNet < 0 && nets.length) groundNet = nets[0].id;
    this.groundNet = groundNet;

    // ---- give each net a matrix row ----
    // A net touched by only one part pin is floating (index -2): it can't
    // carry current, so it is left out of the matrix entirely. Boards keep
    // their power pins as real nodes because they read their own rails.
    this.netNode = new Int32Array(nets.length).fill(-2);
    let n = 0;
    for (const net of nets) {
      if (net.id === groundNet) { this.netNode[net.id] = -1; continue; }
      const live = net.partPins.filter(k => this.byId.has(k.split('|')[0]));
      // Keep pins a part uses internally even when nothing else touches them
      // (a board's power rails, the 555's CTRL divider tap).
      const keep = live.some(k => { const { part, pin } = this.NL.pinInfo.get(k); const d = PARTS[part.type]; return (d.board && pin.gpio == null) || (d.keepPins && d.keepPins.includes(pin.n)); });
      if (live.length >= 2 || keep) this.netNode[net.id] = n++;
    }
    this.nNodes = n;

    // ---- wire each P to its node indices ----
    const sim = this;
    for (const P of this.parts) {
      const part = project.parts.find(q => q.id === P.id);
      P.part = part;
      for (const pin of P.def.pins(part)) {
        const net = this.NL.netOf.get(pinKey(P.id, pin.n));
        P.nodeOf[pin.n] = net == null ? -2 : this.netNode[net];
      }
      P.n = pin => (P.nodeOf[pin] != null ? P.nodeOf[pin] : -2);
      // Extra nodes inside a part (e.g. the 555's divider, a board's LED).
      P.internal = name => {
        if (P.internals[name] == null) P.internals[name] = sim.nNodes++;
        return P.internals[name];
      };
      for (const nm of P.def.internalNodes || []) P.internal(nm);
      if (P.def.board) {
        // Map GPIO numbers to nodes (header pins + any internal-only GPIO).
        P.gpioNodes = new Map();
        P.gpioNet = new Map();
        for (const pin of P.def.pins(part)) if (pin.gpio != null) {
          P.gpioNodes.set(pin.gpio, P.n(pin.n));
          P.gpioNet.set(pin.gpio, this.NL.netOf.get(pinKey(P.id, pin.n)));
        }
        for (const nm of P.def.internalNodes || []) {
          const m = /^gp(\d+)$/.exec(nm);
          if (m) P.gpioNodes.set(+m[1], P.internal(nm));
        }
        const led = P.def.mcu.led;
        P.ledNode = led ? P.gpioNodes.get(led.gpio) : null;
        if (P.ledNode === -2) {
          // LED pin isn't wired anywhere, but the on-board LED still needs it.
          P.ledNode = P.internal('ledpin');
          for (const pin of P.def.pins(part)) if (pin.gpio === led.gpio) P.nodeOf[pin.n] = P.ledNode;
          P.gpioNodes.set(led.gpio, P.ledNode);
        }
      }
    }
    // Board GPIO pins that are floating still need a readable voltage.
    this.x = new Float64Array(this.nNodes);
    this.elements = this.parts.filter(P => P.def.stamp).map(P => ({
      nonlinear: !!P.def.nonlinear,
      stamp: (S, x) => P.def.stamp(P, S, x, sim)
    }));
    // Pick a time step suited to the fastest thing in the circuit.
    this.dt = this.autoDt(project);
  }

  autoDt(project) {
    let dt = 1e-3;
    for (const P of this.parts) {
      const t = P.type;
      if (t === 'capacitor' || t === 'electrolytic') {
        // Resolve an RC through ~1 kΩ with at least five steps.
        const c = propNum(P, 'c');
        dt = Math.min(dt, Math.max(1e-5, c * 1000 / 5));
      }
      if (t === 'ac_source') dt = Math.min(dt, 1 / (propNum(P, 'f') * 50));
      if (t === 'clock') dt = Math.min(dt, Math.max(2e-5, 1 / (propNum(P, 'f') * 20)));
    }
    if (project.settings && project.settings.dt) dt = +project.settings.dt;
    return dt;
  }

  /* ---------- voltage helpers used by parts and the runtime ---------- */
  nodeV(k) { return k < 0 ? 0 : this.x[k] || 0; }
  v(P, pin) { return this.nodeV(P.n(pin)); }

  /* ---------- solving ---------- */
  solve() {
    const r = Solver.solveStep(this.nNodes, this.elements, this.x, this.ctx);
    this.x = r.x;
    // One hard step (e.g. a diode snapping on) is normal; only report
    // repeated failures, which usually mean a short or an impossible loop.
    this.failRun = r.ok ? 0 : (this.failRun || 0) + 1;
    if (this.failRun === 5) this.warnings.add('The circuit is hard to solve near t = ' + this.t.toFixed(3) + ' s. Check for a short circuit or two sources fighting.');
    return r;
  }
  // Called by the runtime before a digitalRead/analogRead after pins changed.
  solveNow() { if (this.dirty) { this.solve(); this.dirty = false; } }

  /** Advances the simulation by one time step. */
  step() {
    const dt = this.dt;
    for (const P of this.parts) if (P.mcu) P.mcu.runUntil(this.t);
    this.t += dt;
    this.solve();
    this.dirty = false;
    for (const P of this.parts) if (P.def.step) P.def.step(P, this, dt);
    for (const P of this.parts) if (P.mcu) P.mcu.afterStep();
  }

  /* ---------- connectivity look-ups for smart modules ---------- */
  netOfPin(P, pin) { return this.NL.netOf.get(pinKey(P.id, pin)); }
  // All MCU GPIOs that share a net with pin `pin` of part P.
  mcuPinsOnNet(net) {
    if (net == null) return [];
    const out = [];
    for (const B of this.parts) if (B.def.board && B.gpioNet) for (const [g, n] of B.gpioNet) if (n === net) out.push({ board: B, gpio: g });
    return out;
  }
  mcuPinOnNet(P, pin) {
    for (const r of this.mcuPinsOnNet(this.netOfPin(P, pin))) if (r.board.mcu && r.board.st.alive) return { board: r.board, gpio: r.gpio, pin: r.board.mcu.pins[r.gpio] || {} };
    return null;
  }
  // Parts with a pin named `pinName` on the given net.
  partsOnNet(net, pinName) {
    const out = [];
    if (net == null) return out;
    for (const k of this.NL.nets[net].partPins) {
      const [id, pn] = k.split('|');
      if (!pinName || pn === pinName) { const P = this.byId.get(id); if (P) out.push({ P, pin: pn }); }
    }
    return out;
  }
  // A net plus the nets one resistor away from it (for signals that pass
  // through a series resistor or a divider).
  netsNear(net) {
    const out = [net];
    if (net == null) return out;
    for (const r of this.partsOnNet(net)) if (r.P.type === 'resistor') for (const pn of ['A', 'B']) { const n2 = this.netOfPin(r.P, pn); if (!out.includes(n2)) out.push(n2); }
    return out;
  }
  // Pixel data reaching a NeoPixel's DIN: straight from an MCU pin, or from
  // the DOUT of the previous NeoPixel in the chain.
  neoData(P, depth = 0) {
    if (depth > 16) return null;
    const src = this.mcuPinOnNet(P, 'DIN');
    if (src && src.pin.neo) return src.pin.neo;
    const prev = this.partsOnNet(this.netOfPin(P, 'DIN'), 'DOUT').find(r => r.P !== P && r.P.def.neoCount);
    if (prev) { const d = this.neoData(prev.P, depth + 1); return d ? d.slice(prev.P.def.neoCount) : null; }
    return null;
  }
  // I²C devices reachable from a board's SDA/SCL pins (powered ones only).
  i2cDevices(B) {
    const m = B.mcu ? B.mcu.i2c : B.def.mcu.i2c;
    const sdaNet = B.gpioNet.get(m.sda), sclNet = B.gpioNet.get(m.scl);
    const found = [];
    for (const r of this.partsOnNet(sdaNet, 'SDA')) {
      const scl = this.netOfPin(r.P, 'SCL');
      if (scl === sclNet && r.P.def.pins(r.P.part).some(p => p.n === 'VCC') && powered(this, r.P, 'VCC', 'GND', 2.5)) found.push(r.P);
    }
    return found;
  }
  // Frequency published by a module on a net (e.g. the TCS3200 output).
  setNetFreq(P, pin, f) { const n = this.netOfPin(P, pin); if (n != null) this.netFreq.set(n, f); }
  netFreqOf(P, pin) { const n = this.netOfPin(P, pin); return n != null && this.netFreq.has(n) ? this.netFreq.get(n) : null; }
  // Counts rising edges over a gate window to estimate a frequency.
  edgeFreq(P, high, dt, gate = 0.25) {
    const e = P.st._ef || (P.st._ef = { last: high, cnt: 0, t: 0, f: 0 });
    if (high && !e.last) e.cnt++;
    e.last = high; e.t += dt;
    if (e.t >= gate) { e.f = e.cnt / e.t; e.cnt = 0; e.t = 0; }
    return e.f;
  }

  /* ---------- what the UI receives every frame ---------- */
  snapshot() {
    const vis = {};
    for (const P of this.parts) vis[P.id] = P.vis;
    return vis;
  }
  // Voltage of every net, for hover read-outs and lesson checks.
  netVoltages() {
    const out = new Float32Array(this.NL.nets.length);
    for (let i = 0; i < out.length; i++) out[i] = this.nodeV(this.netNode[i]);
    return out;
  }
}

