/* =====================================================================
 * ESPSIM MicroPython runtime
 *
 * The JavaScript that micropython.js writes calls into this object ($P)
 * for everything Python does differently from JavaScript: how numbers
 * divide and print, what `in` and `==` mean for lists, how methods are
 * found, how exceptions are raised and caught, and the MicroPython
 * modules that drive the simulated board.
 *
 * One runtime is made per board each time its program starts, so two
 * boards in one project never share Python state.
 * ===================================================================== */

'use strict';

/* ---------------------------------------------------------------------
 * Value types shared by all runtimes
 * ------------------------------------------------------------------- */

// A float whose value happens to be whole (24.0). Plain JS numbers with a
// fraction are floats already; whole JS numbers are ints. valueOf() lets
// Math.*, comparisons and the board libraries use it as a number.
class PyFloat {
  constructor(v) { this.v = v; }
  valueOf() { return this.v; }
  toString() { return pyFloatStr(this.v); }
}

// MicroPython on ESP32, ESP8266 and RP2040 uses single-precision floats
// and prints them with 7 significant digits: 1/3 -> 0.3333333.
function pyFloatStr(v) {
  if (Number.isNaN(v)) return 'nan';
  if (!Number.isFinite(v)) return v > 0 ? 'inf' : '-inf';
  if (v === 0) return Object.is(v, -0) ? '-0.0' : '0.0';
  const ex = Number(v.toExponential(6).split('e')[1]);
  let s;
  if (ex < -4 || ex >= 7) {
    let [m, e] = v.toExponential(6).split('e');
    if (m.includes('.')) m = m.replace(/0+$/, '').replace(/\.$/, '');
    s = m + 'e' + (e[0] === '-' ? '-' : '+') + e.replace(/^[+-]/, '').padStart(2, '0');
  } else {
    s = v.toFixed(Math.max(0, 6 - ex));
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  }
  if (!/[.en]/.test(s)) s += '.0';
  return s;
}

const PY_ND = { nodefault: true };            // "no default" marker in signatures
const PY_DSTAR = { dstar: true };             // marks **d inside a dict display

// dict: a Map keyed so that 1, 1.0 and True find the same entry and
// tuples compare by value, as in Python. Entries keep the original key.
class PyDict {
  constructor() { this.m = new Map(); }
  static K(k) {
    switch (typeof k) {
      case 'string': return 's' + k;
      case 'number': return k;
      case 'boolean': return +k;
    }
    if (k == null) return 'N';
    if (k instanceof PyFloat) return k.v;
    if (Array.isArray(k)) {
      if (!k.$tup) throw new TypeError("unhashable type: 'list'");
      return 't' + k.map(x => typeof x + ':' + String(PyDict.K(x))).join('\u0001');
    }
    if (k instanceof Uint8Array) return 'b' + String.fromCharCode(...k);
    if (k instanceof PyDict) throw new TypeError("unhashable type: 'dict'");
    if (k instanceof PySet && !k.frozen) throw new TypeError("unhashable type: 'set'");
    return k;                                 // objects: by identity
  }
  get(k, d) { const e = this.m.get(PyDict.K(k)); return e === undefined ? d : e[1]; }
  set(k, v) { const K = PyDict.K(k), e = this.m.get(K); if (e) e[1] = v; else this.m.set(K, [k, v]); }
  has(k) { return this.m.has(PyDict.K(k)); }
  del(k) { return this.m.delete(PyDict.K(k)); }
  get size() { return this.m.size; }
  keys() { return [...this.m.values()].map(e => e[0]); }
  values() { return [...this.m.values()].map(e => e[1]); }
  items() { return [...this.m.values()].map(e => pyTup([e[0], e[1]])); }
}
class PySet {
  constructor(items) { this.m = new Map(); if (items) for (const x of items) this.add(x); }
  add(x) { this.m.set(PyDict.K(x), x); }
  has(x) { return this.m.has(PyDict.K(x)); }
  del(x) { return this.m.delete(PyDict.K(x)); }
  get size() { return this.m.size; }
  values() { return [...this.m.values()]; }
  [Symbol.iterator]() { return this.m.values(); }
}
// range(): lazy, so range(1000000) costs nothing until iterated.
class PyRange {
  constructor(a, b, c) { this.start = a; this.stop = b; this.step = c; }
  len() { const n = Math.ceil((this.stop - this.start) / this.step); return Math.max(0, n); }
  at(i) { return this.start + i * this.step; }
  *[Symbol.iterator]() { const n = this.len(); for (let i = 0; i < n; i++) yield this.start + i * this.step; }
}
const pyTup = a => { a.$tup = true; return a; };
const pyIsGen = r => r != null && typeof r === 'object' && typeof r.next === 'function' && r[Symbol.toStringTag] === 'Generator';
// Run a generator to completion right now, ignoring sleeps. Used where
// Python code runs inside a builtin (key= functions, __str__ methods).
function pyDrain(g) { if (!pyIsGen(g)) return g; let r; let n = 0; while (!(r = g.next()).done) { if (++n > 5e6) throw new Error('RuntimeError: callback ran too long'); } return r.value; }

const PY_ERRNO = { 1: 'EPERM', 2: 'ENOENT', 5: 'EIO', 9: 'EBADF', 11: 'EAGAIN', 12: 'ENOMEM', 13: 'EACCES', 17: 'EEXIST', 19: 'ENODEV', 22: 'EINVAL', 95: 'EOPNOTSUPP', 103: 'ECONNABORTED', 104: 'ECONNRESET', 110: 'ETIMEDOUT', 111: 'ECONNREFUSED', 113: 'EHOSTUNREACH', 115: 'EINPROGRESS', 116: 'ETIMEDOUT', 118: 'EHOSTUNREACH' };

/* ---------------------------------------------------------------------
 * makePyRuntime: everything a running program needs.
 * ------------------------------------------------------------------- */
function makePyRuntime(api, M, sim, spec) {
  const P = { ln: 0, F: null, ND: PY_ND, DSTAR: PY_DSTAR };
  const fam = spec.family === 'rp2040' ? 'rp2' : spec.family;
  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  /* ---------------- numbers ---------------- */
  const F = v => (Number.isInteger(v) ? new PyFloat(v) : v);       // a float result
  const isFl = x => (typeof x === 'number' ? !Number.isInteger(x) : x instanceof PyFloat);
  const isNum = x => typeof x === 'number' || typeof x === 'boolean' || x instanceof PyFloat;
  const isInt = x => (typeof x === 'number' && Number.isInteger(x)) || typeof x === 'boolean';
  const nv = x => (typeof x === 'number' ? x : +x);
  const res = (r, a, b) => (isFl(a) || isFl(b) ? F(r) : r);
  const un = x => (x instanceof PyFloat ? x.v : x);                // for board libraries
  P.F = F; P.un = un;

  /* ---------------- type names, for messages ---------------- */
  function tname(x) {
    if (x == null) return 'NoneType';
    switch (typeof x) {
      case 'boolean': return 'bool';
      case 'number': return Number.isInteger(x) ? 'int' : 'float';
      case 'string': return 'str';
      case 'function': return x.$s ? 'function' : x.$b ? 'builtin_function' : 'type';
    }
    if (x instanceof PyFloat) return 'float';
    if (Array.isArray(x)) return x.$tup ? 'tuple' : 'list';
    if (x instanceof PyDict) return 'dict';
    if (x instanceof PySet) return x.frozen ? 'frozenset' : 'set';
    if (x instanceof Uint8Array) return x.$ba ? 'bytearray' : 'bytes';
    if (x instanceof PyRange) return 'range';
    if (x.$c) return x.$c.$name;
    if (x.$isCls) return 'type';
    if (x.$mod) return 'module';
    return (x.constructor && x.constructor.name) || 'object';
  }

  /* ---------------- classes and exceptions ---------------- */
  const OBJECT = { $isCls: true, $name: 'object', $bases: [], $proto: Object.create(null) };
  OBJECT.$mro = [OBJECT];
  function mkClass(name, bases, ns) {
    const proto = Object.create(bases[0].$proto);
    // Extra bases (multiple inheritance): copy what the first base lacks.
    for (let i = 1; i < bases.length; i++) for (let p = bases[i].$proto; p && p !== OBJECT.$proto; p = Object.getPrototypeOf(p)) for (const k of Object.keys(p)) if (!(k in proto)) proto[k] = p[k];
    for (const k of Object.keys(ns)) if (ns[k] !== undefined) proto[k] = ns[k];
    const C = { $isCls: true, $name: name, $bases: bases, $proto: proto };
    const mro = [C];
    for (const b of bases) for (const c of b.$mro) if (!mro.includes(c)) mro.push(c);
    C.$mro = mro;
    return C;
  }
  const subOf = (C, B) => C === B || (C && C.$mro && C.$mro.includes(B));
  // Python functions: the generator plus its signature.
  P.fn = (gen, sig) => { gen.$s = sig; gen.$name = sig.n; return gen; };
  const pyfn = (name, params, gen, star) => P.fn(gen, { n: name, pn: params, pd: params.map(() => PY_ND), star: !!star, kn: [], kd: [], dstar: false });

  const EXC = {};
  const exc = (name, base) => (EXC[name] = mkClass(name, [base || OBJECT], {}));
  exc('BaseException');
  EXC.BaseException.$proto.__init__ = pyfn('__init__', ['self'], function* (self, args) { self.args = args; return null; }, true);
  exc('Exception', EXC.BaseException); exc('SystemExit', EXC.BaseException); exc('KeyboardInterrupt', EXC.BaseException); exc('GeneratorExit', EXC.BaseException);
  for (const n of ['ArithmeticError', 'LookupError', 'ValueError', 'TypeError', 'AttributeError', 'NameError', 'RuntimeError', 'OSError', 'StopIteration', 'AssertionError', 'ImportError', 'MemoryError', 'EOFError', 'SyntaxError']) exc(n, EXC.Exception);
  exc('ZeroDivisionError', EXC.ArithmeticError); exc('OverflowError', EXC.ArithmeticError);
  exc('KeyError', EXC.LookupError); exc('IndexError', EXC.LookupError);
  exc('NotImplementedError', EXC.RuntimeError); exc('RecursionError', EXC.RuntimeError);
  exc('UnicodeError', EXC.ValueError); exc('TimeoutError', EXC.OSError); exc('UnboundLocalError', EXC.NameError); exc('IndentationError', EXC.SyntaxError);

  const newInst = (C, args) => { const o = Object.create(C.$proto); o.$c = C; o.args = pyTup(args); return o; };
  function excStr(o) {
    const a = o.args || [];
    if (o.$c.$proto.__str__ && o.$c.$proto.__str__.$s) return str(pyDrain($C(o.$c.$proto.__str__, [o], null)));
    if (subOf(o.$c, EXC.OSError) && typeof a[0] === 'number') return a.length > 1 ? `[Errno ${a[0]}] ${str(a[1])}` : `[Errno ${a[0]}] ${PY_ERRNO[a[0]] || ''}`.trim();
    if (subOf(o.$c, EXC.KeyError) && a.length === 1) return repr(a[0]);
    return a.length === 0 ? '' : a.length === 1 ? str(a[0]) : repr(a);
  }
  // A Python exception travels as a JS Error carrying the instance in .py.
  function jsErr(inst) {
    if (inst.$err) return inst.$err;
    const s = excStr(inst);
    const e = new Error(inst.$c.$name + (s ? ': ' + s : ''));
    e.py = inst; e.line = P.ln; inst.$err = e;
    return e;
  }
  // E('ValueError', 'message') -> an Error to throw from the runtime.
  const E = (name, ...args) => jsErr(newInst(EXC[name], args));
  P.E = E;
  P.mkexc = function* (x, args) {
    let inst;
    if (x && x.$isCls) inst = yield* $C(x, args || [], null);
    else inst = x;
    if (!inst || !inst.$c || !subOf(inst.$c, EXC.BaseException)) return E('TypeError', 'exceptions must derive from BaseException');
    if (inst.$err) { inst.$err.line = P.ln; return inst.$err; }
    return jsErr(inst);
  };
  // JS error -> Python exception instance (or null for the simulator's own errors).
  P.exc = e => {
    if (e && e.py) return e.py;
    if (!(e instanceof Error) || e.name === 'SketchError' || e.pySyntax) return null;
    let cls = EXC.RuntimeError, msg = e.message;
    let m;
    if (e instanceof RangeError && /call stack/i.test(msg)) msg = 'maximum recursion depth exceeded';
    else if ((m = /Cannot read propert(?:y|ies) of (?:undefined|null) \(reading '([^']*)'\)/.exec(msg))) { cls = EXC.AttributeError; msg = `'NoneType' object has no attribute '${m[1]}'`; }
    else if ((m = /^unhashable type/.exec(msg))) cls = EXC.TypeError;
    else if (e instanceof TypeError) cls = EXC.TypeError;
    const inst = newInst(cls, [msg]);
    inst.$err = e; e.py = inst; e.message = cls.$name + ': ' + msg; if (!e.line) e.line = P.ln;
    return inst;
  };
  P.matches = (inst, t) => {
    if (Array.isArray(t)) return t.some(x => P.matches(inst, x));
    if (!t || !t.$isCls) throw E('TypeError', 'catching classes that do not inherit from BaseException is not allowed');
    return subOf(inst.$c, t);
  };
  // Uncaught exception: print a MicroPython-style traceback on the serial
  // monitor, then stop the board with the error marked in the editor.
  P.top = function* (e) {
    const inst = P.exc(e);
    if (inst && subOf(inst.$c, EXC.SystemExit)) return;
    const line = e.line || P.ln;
    if (inst) {
      M.out('serial', `Traceback (most recent call last):\r\n  File "main.py", line ${line}, in <module>\r\n${e.message}\r\n`);
    }
    e.line = line;
    throw e;
  };
  // Callbacks (Pin.irq, Timer) run like interrupts: to completion.
  P.cb = (f, args) => function* () {
    try { yield* $C(f, args, null); }
    catch (e) {
      const inst = P.exc(e);
      if (inst) M.out('serial', `Unhandled exception in IRQ callback handler\r\nTraceback (most recent call last):\r\n  File "main.py", line ${e.line || P.ln}\r\n${e.message}\r\n`);
      e.line = e.line || P.ln;
      throw e;
    }
  };
  P.callback = (f, args) => { if (f != null) M.runSync(P.cb(f, args)); };

  P.cls = function* (name, bases, body) {
    for (const b of bases) if (!b || !b.$isCls) throw E('TypeError', `ESPSIM can't subclass '${b && (b.$name || b.name) || tname(b)}' (only Python classes and exceptions)`);
    const ns = yield* body();
    return mkClass(name, bases.length ? bases : [OBJECT], ns);
  };
  P.sup = (cls, self) => ({ $sup: true, cls, self });
  function supLookup(o, n) {
    const mro = o.self.$c ? o.self.$c.$mro : o.self.$mro;
    for (let j = mro.indexOf(o.cls) + 1; j < mro.length; j++) if (hasOwn(mro[j].$proto, n)) return mro[j].$proto[n];
    if (n === '__init__') return pyfn('__init__', ['self'], function* () { return null; }, true);
    throw E('AttributeError', `'super' object has no attribute '${n}'`);
  }

  /* ---------------- calling ---------------- */
  // Match positional and keyword arguments to a Python function's parameters.
  function bind(s, a, kw) {
    const np = s.pn.length;
    if (!kw && !s.star && !s.dstar && s.kn.length === 0 && a.length === np) return a;
    const out = new Array(np).fill(PY_ND);
    const n = Math.min(np, a.length);
    for (let i = 0; i < n; i++) out[i] = a[i];
    let rest = null;
    if (a.length > np) {
      if (!s.star) throw E('TypeError', `function takes ${np} positional arguments but ${a.length} were given`);
      rest = pyTup(a.slice(np));
    } else if (s.star) rest = pyTup([]);
    const kv = s.kn.map(() => PY_ND);
    const extra = s.dstar ? new PyDict() : null;
    if (kw) for (const k of Object.keys(kw)) {
      let j = s.pn.indexOf(k);
      if (j >= 0) { if (out[j] !== PY_ND) throw E('TypeError', `function got multiple values for argument '${k}'`); out[j] = kw[k]; continue; }
      j = s.kn.indexOf(k);
      if (j >= 0) { kv[j] = kw[k]; continue; }
      if (extra) extra.set(k, kw[k]);
      else throw E('TypeError', `unexpected keyword argument '${k}'`);
    }
    for (let j = 0; j < np; j++) if (out[j] === PY_ND) { if (s.pd[j] === PY_ND) throw E('TypeError', `function missing required positional argument '${s.pn[j]}'`); out[j] = s.pd[j]; }
    for (let j = 0; j < kv.length; j++) if (kv[j] === PY_ND) { if (s.kd[j] === PY_ND) throw E('TypeError', `function missing required keyword argument '${s.kn[j]}'`); kv[j] = s.kd[j]; }
    return [...out, ...(s.star ? [rest] : []), ...kv, ...(s.dstar ? [extra] : [])];
  }
  // Arguments for a board-library function: floats unwrapped, keywords
  // placed by the names the function lists in $k.
  function nbind(f, a, kw) {
    const out = a.map(un);
    if (f.$kwany) { out.length = Math.max(out.length, f.$kwany); out.push(kw ? Object.fromEntries(Object.entries(kw).map(([k, v]) => [k, un(v)])) : {}); return out; }
    if (kw) {
      const names = f.$k;
      if (!names) throw E('TypeError', 'function does not take keyword arguments');
      for (const k of Object.keys(kw)) {
        const i = names.indexOf(k);
        if (i < 0) throw E('TypeError', `unexpected keyword argument '${k}'`);
        out[i] = un(kw[k]);
      }
    }
    return out;
  }
  const ret = r => (r === undefined ? null : r);
  function* $C(f, a, kw) {
    if (typeof f === 'function') {
      if (f.$s) return yield* f(...bind(f.$s, a, kw));
      if (f.$b) { const r = f(a, kw); return pyIsGen(r) ? yield* r : r; }
      if (f.$pyc) return new f(...nbind(f, a, kw));
      const r = f(...nbind(f, a, kw));
      return pyIsGen(r) ? ret(yield* r) : ret(r);
    }
    if (f && f.$isCls) {
      const o = Object.create(f.$proto); o.$c = f;
      if (subOf(f, EXC.BaseException)) o.args = pyTup([]);
      const init = f.$proto.__init__;
      if (init) yield* $C(init, [o, ...a], kw);
      return o;
    }
    if (f && f.$bm) return yield* $C(f.f, [f.self, ...a], kw);
    if (f && f.$bn) { const r = f.fn(f.self, a, kw); return pyIsGen(r) ? yield* r : r; }
    if (f && f.$c && f.$c.$proto.__call__) return yield* $C(f.$c.$proto.__call__, [f, ...a], kw);
    if (f && typeof f.__call__ === 'function') return yield* $M(f, '__call__', a, kw);
    throw E('TypeError', `'${tname(f)}' object isn't callable`);
  }
  // obj.name(args): user classes, Python's own types, then board objects.
  function* $M(o, n, a, kw) {
    if (o == null) throw E('AttributeError', `'NoneType' object has no attribute '${n}'`);
    if (typeof o === 'object' && o.$c) {
      const v = o[n];
      if (v === undefined) throw E('AttributeError', `'${o.$c.$name}' object has no attribute '${n}'`);
      if (typeof v === 'function' && v.$s && !hasOwn(o, n)) return yield* v(...bind(v.$s, [o, ...a], kw));
      if (v && v.$sm) return yield* $C(v.f, a, kw);
      if (v && v.$cm) return yield* $C(v.f, [o.$c, ...a], kw);
      if (v && v.$prop) return yield* $C(yield* $C(v.get, [o], null), a, kw);
      return yield* $C(v, a, kw);
    }
    if (o.$isCls) {
      const v = o.$proto[n];
      if (v === undefined) throw E('AttributeError', `type object '${o.$name}' has no attribute '${n}'`);
      if (v && v.$sm) return yield* $C(v.f, a, kw);
      if (v && v.$cm) return yield* $C(v.f, [o, ...a], kw);
      return yield* $C(v, a, kw);
    }
    if (o.$sup) { const v = supLookup(o, n); return yield* $C(v, typeof v === 'function' && v.$s ? [o.self, ...a] : a, kw); }
    const tbl = methodTable(o);
    if (tbl) {
      const f = tbl[n];
      if (!f) throw E('AttributeError', `'${tname(o)}' object has no attribute '${n}'`);
      const r = f(o, a, kw);
      return pyIsGen(r) ? yield* r : r;
    }
    const f = o[n];
    if (f === undefined || n === 'constructor') throw E('AttributeError', `'${tname(o)}' object has no attribute '${n}'`);
    if (typeof f === 'function' && !f.$s && !f.$pyc && !f.$b) {
      const r = f.apply(o, nbind(f, a, kw));
      return pyIsGen(r) ? ret(yield* r) : ret(r);
    }
    return yield* $C(f, a, kw);
  }
  P.$C = $C; P.$M = $M;
  const callS = (f, args) => pyDrain($C(f, args, null));    // run Python code to completion

  /* ---------------- attributes ---------------- */
  P.ga = (o, n) => {
    if (o == null) throw E('AttributeError', `'NoneType' object has no attribute '${n}'`);
    if (typeof o === 'object' && o.$c) {
      const v = o[n];
      if (v === undefined) {
        if (n === '__class__') return o.$c;
        if (n === '__dict__') { const d = new PyDict(); for (const k of Object.keys(o)) if (k[0] !== '$') d.set(k, o[k]); return d; }
        throw E('AttributeError', `'${o.$c.$name}' object has no attribute '${n}'`);
      }
      if (typeof v === 'function' && v.$s && !hasOwn(o, n)) return { $bm: true, self: o, f: v };
      if (v && v.$sm) return v.f;
      if (v && v.$cm) return { $bm: true, self: o.$c, f: v.f };
      if (v && v.$prop) return callS(v.get, [o]);
      return v;
    }
    if (o.$isCls) {
      if (n === '__name__') return o.$name;
      if (n === '__bases__') return pyTup(o.$bases.slice());
      const v = o.$proto[n];
      if (v === undefined) throw E('AttributeError', `type object '${o.$name}' has no attribute '${n}'`);
      if (v && v.$sm) return v.f;
      if (v && v.$cm) return { $bm: true, self: o, f: v.f };
      return v;
    }
    if (o.$sup) { const v = supLookup(o, n); return typeof v === 'function' && v.$s ? { $bm: true, self: o.self, f: v } : v; }
    const tbl = methodTable(o);
    if (tbl) {
      if (tbl[n]) return { $bn: true, self: o, fn: tbl[n] };
      if (o instanceof PyFloat || typeof o === 'number') { if (n === 'real') return o; if (n === 'imag') return 0; }
      throw E('AttributeError', `'${tname(o)}' object has no attribute '${n}'`);
    }
    if (typeof o === 'function' && n === '__name__') return o.$name || o.name;
    const v = o[n];
    if (v === undefined) { if (!(n in o) || n === 'constructor') throw E('AttributeError', `'${tname(o)}' object has no attribute '${n}'`); return null; }
    if (typeof v === 'function' && !v.$s && !v.$pyc && !v.$b && typeof o === 'object') { const b = v.bind(o); b.$k = v.$k; b.$kwany = v.$kwany; b.$name = n; return b; }
    return v;
  };
  P.sa = (o, n, v) => {
    if (o == null) throw E('AttributeError', `'NoneType' object has no attribute '${n}'`);
    if (o.$c) {
      const d = o.$c.$proto[n];
      if (d && d.$prop) { if (!d.set) throw E('AttributeError', `can't set attribute`); callS(d.set, [o, v]); return; }
      o[n] = v; return;
    }
    if (o.$isCls) { o.$proto[n] = v; return; }
    if (typeof o !== 'object' || Array.isArray(o) || o instanceof PyDict) throw E('AttributeError', `'${tname(o)}' object has no attribute '${n}'`);
    o[n] = un(v);
  };
  P.da = (o, n) => { if (o && o.$c && hasOwn(o, n)) delete o[n]; else throw E('AttributeError', `can't delete attribute '${n}'`); };

  /* ---------------- truthiness, equality, ordering ---------------- */
  function $t(x) {
    if (x === true) return true;
    if (x === false || x == null) return false;
    switch (typeof x) { case 'number': return x !== 0; case 'string': return x.length > 0; }
    if (x instanceof PyFloat) return x.v !== 0;
    if (Array.isArray(x) || x instanceof Uint8Array) return x.length > 0;
    if (x instanceof PyDict || x instanceof PySet) return x.size > 0;
    if (x instanceof PyRange) return x.len() > 0;
    if (x.$c) {
      if (x.$c.$proto.__bool__) return !!$t(callS(x.$c.$proto.__bool__, [x]));
      if (x.$c.$proto.__len__) return nv(callS(x.$c.$proto.__len__, [x])) > 0;
    }
    return true;
  }
  P.$t = $t;
  function eq(a, b) {
    if (a === b) return true;
    if (a == null || b == null) return a == null && b == null;
    if (isNum(a) && isNum(b)) return nv(a) === nv(b);
    const ta = typeof a;
    if (ta === 'string' || typeof b === 'string') return false;
    if (Array.isArray(a) && Array.isArray(b)) return !!a.$tup === !!b.$tup && a.length === b.length && a.every((x, i) => eq(x, b[i]));
    if (a instanceof PyDict && b instanceof PyDict) return a.size === b.size && a.keys().every(k => b.has(k) && eq(a.get(k), b.get(k)));
    if (a instanceof PySet && b instanceof PySet) return a.size === b.size && a.values().every(x => b.has(x));
    if (a instanceof Uint8Array && b instanceof Uint8Array) return a.length === b.length && a.every((x, i) => x === b[i]);
    if (a instanceof PyRange && b instanceof PyRange) return a.start === b.start && a.stop === b.stop && a.step === b.step;
    if (a.$c && a.$c.$proto.__eq__) return $t(callS(a.$c.$proto.__eq__, [a, b]));
    return false;
  }
  P.eq = eq;
  P.is = (a, b) => a === b || (a == null && b == null);
  // Returns <0, 0 or >0 like a C comparison (NaN makes every test false).
  function cmp(a, b) {
    if (isNum(a) && isNum(b)) { const x = nv(a), y = nv(b); return x < y ? -1 : x > y ? 1 : x === y ? 0 : NaN; }
    if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
    if (Array.isArray(a) && Array.isArray(b)) {
      for (let i = 0; i < Math.min(a.length, b.length); i++) { if (!eq(a[i], b[i])) return cmp(a[i], b[i]); }
      return a.length - b.length;
    }
    if (a instanceof Uint8Array && b instanceof Uint8Array) return cmp([...a], [...b]);
    if (a && a.$c && a.$c.$proto.__lt__) return $t(callS(a.$c.$proto.__lt__, [a, b])) ? -1 : eq(a, b) ? 0 : 1;
    throw E('TypeError', `unsupported types for comparison: '${tname(a)}', '${tname(b)}'`);
  }
  P.cmp = cmp;

  /* ---------------- arithmetic ---------------- */
  const opErr = (op, a, b) => E('TypeError', `unsupported types for ${op}: '${tname(a)}', '${tname(b)}'`);
  const dunder = (a, b, name) => (a && a.$c && a.$c.$proto[name] ? callS(a.$c.$proto[name], [a, b]) : undefined);
  P.add = (a, b) => {
    if (typeof a === 'number' && typeof b === 'number') { const r = a + b; return Number.isInteger(r) && (!Number.isInteger(a) || !Number.isInteger(b)) ? new PyFloat(r) : r; }
    if (typeof a === 'string') { if (typeof b === 'string') return a + b; throw E('TypeError', `can't convert '${tname(b)}' object to str implicitly`); }
    if (isNum(a) && isNum(b)) return res(nv(a) + nv(b), a, b);
    if (Array.isArray(a) && Array.isArray(b)) { if (!!a.$tup !== !!b.$tup) throw opErr('+', a, b); const r = a.concat(b); if (a.$tup) r.$tup = true; return r; }
    if (a instanceof Uint8Array && b instanceof Uint8Array) { const r = new Uint8Array(a.length + b.length); r.set(a); r.set(b, a.length); if (a.$ba) r.$ba = true; return r; }
    const d = dunder(a, b, '__add__'); if (d !== undefined) return d;
    throw opErr('+', a, b);
  };
  P.iadd = (a, b) => { if (Array.isArray(a) && !a.$tup) { a.push(...arr(b)); return a; } return P.add(a, b); };
  P.sub = (a, b) => {
    if (typeof a === 'number' && typeof b === 'number') { const r = a - b; return Number.isInteger(r) && (!Number.isInteger(a) || !Number.isInteger(b)) ? new PyFloat(r) : r; }
    if (isNum(a) && isNum(b)) return res(nv(a) - nv(b), a, b);
    if (a instanceof PySet && b instanceof PySet) return new PySet(a.values().filter(x => !b.has(x)));
    const d = dunder(a, b, '__sub__'); if (d !== undefined) return d;
    throw opErr('-', a, b);
  };
  const repeat = (s, n) => { n = nv(n); if (!isInt(n)) throw E('TypeError', "can't multiply sequence by non-int"); return n > 0 ? n : 0; };
  P.mul = (a, b) => {
    if (typeof a === 'number' && typeof b === 'number') { const r = a * b; return Number.isInteger(r) && (!Number.isInteger(a) || !Number.isInteger(b)) ? new PyFloat(r) : r; }
    if (isNum(a) && isNum(b)) return res(nv(a) * nv(b), a, b);
    if (typeof a === 'string' && isNum(b)) return a.repeat(repeat(a, b));
    if (typeof b === 'string' && isNum(a)) return b.repeat(repeat(b, a));
    if (Array.isArray(a) && isNum(b)) { const r = []; for (let i = 0; i < repeat(a, b); i++) r.push(...a); if (a.$tup) r.$tup = true; return r; }
    if (Array.isArray(b) && isNum(a)) return P.mul(b, a);
    if (a instanceof Uint8Array && isNum(b)) { const n = repeat(a, b), r = new Uint8Array(a.length * n); for (let i = 0; i < n; i++) r.set(a, i * a.length); return r; }
    const d = dunder(a, b, '__mul__'); if (d !== undefined) return d;
    throw opErr('*', a, b);
  };
  const zchk = y => { if (y === 0) throw E('ZeroDivisionError', 'divide by zero'); };
  P.tdiv = (a, b) => { if (!isNum(a) || !isNum(b)) { const d = dunder(a, b, '__truediv__'); if (d !== undefined) return d; throw opErr('/', a, b); } const y = nv(b); zchk(y); return F(nv(a) / y); };
  P.fdiv = (a, b) => { if (!isNum(a) || !isNum(b)) throw opErr('//', a, b); const y = nv(b); zchk(y); return res(Math.floor(nv(a) / y), a, b); };
  P.mod = (a, b) => {
    if (typeof a === 'string') return pyPercent(a, b);
    if (!isNum(a) || !isNum(b)) throw opErr('%', a, b);
    const x = nv(a), y = nv(b); zchk(y);
    const r = x - y * Math.floor(x / y);
    return res(r, a, b);
  };
  P.pow = (a, b) => {
    if (!isNum(a) || !isNum(b)) throw opErr('**', a, b);
    const x = nv(a), y = nv(b);
    if (x === 0 && y < 0) throw E('ZeroDivisionError', '0.0 to a negative power');
    if (isInt(a) && isInt(b) && y >= 0) return x ** y;
    return F(Math.pow(x, y));
  };
  P.matmul = (a, b) => { throw opErr('@', a, b); };
  const intOnly = (op, a, b) => { if (!isInt(a) || !isInt(b)) throw opErr(op, a, b); };
  const big = (f, a, b) => Number(f(BigInt(nv(a)), BigInt(nv(b))));
  const i32 = x => x >= -2147483648 && x <= 2147483647;
  P.band = (a, b) => { if (a instanceof PySet) return new PySet(a.values().filter(x => b.has(x))); intOnly('&', a, b); return i32(nv(a)) && i32(nv(b)) ? nv(a) & nv(b) : big((x, y) => x & y, a, b); };
  P.bor = (a, b) => { if (a instanceof PySet) return new PySet([...a.values(), ...b.values()]); intOnly('|', a, b); return i32(nv(a)) && i32(nv(b)) ? nv(a) | nv(b) : big((x, y) => x | y, a, b); };
  P.bxor = (a, b) => { if (a instanceof PySet) return new PySet([...a.values().filter(x => !b.has(x)), ...b.values().filter(x => !a.has(x))]); intOnly('^', a, b); return i32(nv(a)) && i32(nv(b)) ? nv(a) ^ nv(b) : big((x, y) => x ^ y, a, b); };
  P.shl = (a, b) => { intOnly('<<', a, b); if (nv(b) < 0) throw E('ValueError', 'negative shift count'); return nv(a) * 2 ** nv(b); };
  P.shr = (a, b) => { intOnly('>>', a, b); if (nv(b) < 0) throw E('ValueError', 'negative shift count'); return Math.floor(nv(a) / 2 ** nv(b)); };
  P.neg = a => { if (typeof a === 'number') return a === 0 ? 0 : -a; if (a instanceof PyFloat) return new PyFloat(-a.v); if (typeof a === 'boolean') return -a; throw E('TypeError', `unsupported type for __neg__: '${tname(a)}'`); };
  P.pos = a => { if (!isNum(a)) throw E('TypeError', `unsupported type for __pos__: '${tname(a)}'`); return typeof a === 'boolean' ? +a : a; };
  P.inv = a => { if (!isInt(a)) throw E('TypeError', `unsupported type for __invert__: '${tname(a)}'`); return -nv(a) - 1; };
  P.int = x => { if (!isInt(x)) throw E('TypeError', `can't convert ${tname(x)} to int`); return nv(x); };

  /* ---------------- containers ---------------- */
  P.tup = pyTup;
  P.mkset = a => new PySet(a);
  P.mkdict = items => {
    const d = new PyDict();
    for (let i = 0; i < items.length; i += 2) {
      if (items[i] === PY_DSTAR) { const src = items[i + 1]; if (!(src instanceof PyDict)) throw E('TypeError', "'**' argument must be a dict"); for (const k of src.keys()) d.set(k, src.get(k)); }
      else d.set(items[i], items[i + 1]);
    }
    return d;
  };
  P.kwobj = d => {
    if (!(d instanceof PyDict)) throw E('TypeError', 'argument after ** must be a dict');
    const o = {};
    for (const k of d.keys()) { if (typeof k !== 'string') throw E('TypeError', 'keywords must be strings'); o[k] = d.get(k); }
    return o;
  };
  P.bytesLit = s => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; };
  // Something Python can loop over -> a JavaScript iterable.
  function it(v) {
    if (Array.isArray(v) || typeof v === 'string' || v instanceof Uint8Array || v instanceof PyRange || v instanceof PySet) return v;
    if (v instanceof PyDict) return v.keys();
    if (v && v.$iter) return v;
    if (v && v.$c && v.$c.$proto.__iter__) {
      const itr = callS(v.$c.$proto.__iter__, [v]);
      const nx = itr && itr.$c && itr.$c.$proto.__next__;
      if (!nx) throw E('TypeError', "iter() returned non-iterator");
      return { [Symbol.iterator]() { return { next() { try { return { value: callS(nx, [itr]), done: false }; } catch (e) { const x = P.exc(e); if (x && subOf(x.$c, EXC.StopIteration)) return { done: true }; throw e; } } }; } };
    }
    if (v && typeof v[Symbol.iterator] === 'function' && typeof v !== 'function') return v;
    throw E('TypeError', `'${tname(v)}' object isn't iterable`);
  }
  const arr = v => (Array.isArray(v) ? v : [...it(v)]);
  P.it = it; P.arr = arr;
  P.unpack = (v, n, star) => {
    const a = arr(v);
    if (star < 0) {
      if (a.length !== n) throw E('ValueError', a.length > n ? `too many values to unpack (expected ${n})` : `need more than ${a.length} values to unpack`);
      return a;
    }
    const after = n - star - 1;
    if (a.length < n - 1) throw E('ValueError', `need more than ${a.length} values to unpack`);
    return [...a.slice(0, star), a.slice(star, a.length - after), ...a.slice(a.length - after)];
  };
  function index(k, len, what) {
    if (!isInt(k)) throw E('TypeError', `${what} indices must be integers, not ${tname(k)}`);
    let i = nv(k); if (i < 0) i += len;
    if (i < 0 || i >= len) throw E('IndexError', `${what} index out of range`);
    return i;
  }
  P.gi = (o, k) => {
    if (Array.isArray(o)) return o[index(k, o.length, o.$tup ? 'tuple' : 'list')];
    if (typeof o === 'string') return o[index(k, o.length, 'string')];
    if (o instanceof PyDict) { const r = o.get(k, PY_ND); if (r === PY_ND) throw E('KeyError', k); return r; }
    if (o instanceof Uint8Array) return o[index(k, o.length, 'bytes')];
    if (o instanceof PyRange) return o.at(index(k, o.len(), 'range'));
    if (o && o.$c && o.$c.$proto.__getitem__) return callS(o.$c.$proto.__getitem__, [o, k]);
    if (o && typeof o.__getitem__ === 'function') return ret(o.__getitem__(un(k)));
    throw E('TypeError', `'${tname(o)}' object isn't subscriptable`);
  };
  P.si = (o, k, v) => {
    if (Array.isArray(o)) { if (o.$tup) throw E('TypeError', "'tuple' object doesn't support item assignment"); o[index(k, o.length, 'list')] = v; return; }
    if (o instanceof PyDict) { o.set(k, v); return; }
    if (o instanceof Uint8Array) { if (!o.$ba) throw E('TypeError', "'bytes' object doesn't support item assignment"); o[index(k, o.length, 'bytearray')] = nv(v) & 255; return; }
    if (o && o.$c && o.$c.$proto.__setitem__) { callS(o.$c.$proto.__setitem__, [o, k, v]); return; }
    if (o && typeof o.__setitem__ === 'function') { o.__setitem__(un(k), v); return; }
    throw E('TypeError', `'${tname(o)}' object doesn't support item assignment`);
  };
  P.di = (o, k) => {
    if (Array.isArray(o) && !o.$tup) { o.splice(index(k, o.length, 'list'), 1); return; }
    if (o instanceof PyDict) { if (!o.del(k)) throw E('KeyError', k); return; }
    throw E('TypeError', `'${tname(o)}' object doesn't support item deletion`);
  };
  // Python slice bounds -> [start, stop, step] for a sequence of length n.
  function sliceIdx(n, lo, hi, st) {
    const step = st == null ? 1 : nv(st);
    if (step === 0) throw E('ValueError', 'slice step cannot be zero');
    const clamp = (v, d, min, max) => { if (v == null) return d; v = nv(v); if (v < 0) v += n; return Math.max(min, Math.min(max, v)); };
    return step > 0 ? [clamp(lo, 0, 0, n), clamp(hi, n, 0, n), step] : [clamp(lo, n - 1, -1, n - 1), clamp(hi, -1, -1, n - 1), step];
  }
  const pick = (n, lo, hi, st) => { const [a, b, s] = sliceIdx(n, lo, hi, st); const out = []; if (s > 0) for (let i = a; i < b; i += s) out.push(i); else for (let i = a; i > b; i += s) out.push(i); return out; };
  P.sl = (o, lo, hi, st) => {
    if (typeof o === 'string') { if (st == null) { const [a, b] = sliceIdx(o.length, lo, hi, null); return o.slice(a, Math.max(a, b)); } return pick(o.length, lo, hi, st).map(i => o[i]).join(''); }
    if (Array.isArray(o)) { const r = st == null ? (() => { const [a, b] = sliceIdx(o.length, lo, hi, null); return o.slice(a, Math.max(a, b)); })() : pick(o.length, lo, hi, st).map(i => o[i]); if (o.$tup) r.$tup = true; return r; }
    if (o instanceof Uint8Array) { const r = Uint8Array.from(pick(o.length, lo, hi, st).map(i => o[i])); if (o.$ba) r.$ba = true; return r; }
    if (o instanceof PyRange) return pick(o.len(), lo, hi, st).map(i => o.at(i));
    throw E('TypeError', `'${tname(o)}' object isn't subscriptable`);
  };
  P.ssl = (o, lo, hi, st, v) => {
    if (!Array.isArray(o) || o.$tup) throw E('TypeError', `'${tname(o)}' object doesn't support slice assignment`);
    const [a, b] = sliceIdx(o.length, lo, hi, null);
    o.splice(a, Math.max(0, b - a), ...arr(v));
  };
  P.slice = (lo, hi, st) => ({ $slice: true, lo, hi, st });
  P.contains = (c, x) => {
    if (typeof c === 'string') { if (typeof x !== 'string') throw E('TypeError', "'in <string>' requires string as left operand"); return c.includes(x); }
    if (Array.isArray(c)) { for (const y of c) if (eq(y, x)) return true; return false; }
    if (c instanceof PyDict || c instanceof PySet) return c.has(x);
    if (c instanceof PyRange) { const v = nv(x); return isInt(x) && (c.step > 0 ? v >= c.start && v < c.stop : v <= c.start && v > c.stop) && (v - c.start) % c.step === 0; }
    if (c instanceof Uint8Array) { if (isNum(x)) return c.includes(nv(x)); const s = String.fromCharCode(...c), t = String.fromCharCode(...x); return s.includes(t); }
    if (c && c.$c && c.$c.$proto.__contains__) return $t(callS(c.$c.$proto.__contains__, [c, x]));
    for (const y of it(c)) if (eq(y, x)) return true;
    return false;
  };

  /* ---------------- str() and repr() ---------------- */
  function strRepr(s) {
    const q = s.includes("'") && !s.includes('"') ? '"' : "'";
    let out = q;
    for (const ch of s) {
      const c = ch.codePointAt(0);
      if (ch === q || ch === '\\') out += '\\' + ch;
      else if (ch === '\n') out += '\\n'; else if (ch === '\r') out += '\\r'; else if (ch === '\t') out += '\\t';
      else if (c < 32 || c === 127) out += '\\x' + c.toString(16).padStart(2, '0');
      else out += ch;
    }
    return out + q;
  }
  function bytesRepr(b) {
    let out = "b'";
    for (const c of b) {
      if (c === 39) out += "\\'"; else if (c === 92) out += '\\\\';
      else if (c === 10) out += '\\n'; else if (c === 13) out += '\\r'; else if (c === 9) out += '\\t';
      else if (c >= 32 && c < 127) out += String.fromCharCode(c);
      else out += '\\x' + c.toString(16).padStart(2, '0');
    }
    return out + "'";
  }
  const addr = o => { if (!o.$addr) o.$addr = (0x3ffb0000 + (++P.nextId) * 16).toString(16); return o.$addr; };
  P.nextId = 0;
  function repr(v) {
    if (v == null) return 'None';
    switch (typeof v) {
      case 'boolean': return v ? 'True' : 'False';
      case 'number': return Number.isInteger(v) ? (Object.is(v, -0) ? '0' : String(v)) : pyFloatStr(v);
      case 'string': return strRepr(v);
      case 'function': return v.$s ? `<function ${v.$name} at 0x${addr(v)}>` : v.$b ? `<function ${v.$name}>` : `<class '${v.$name || v.name}'>`;
    }
    if (v instanceof PyFloat) return pyFloatStr(v.v);
    if (Array.isArray(v)) {
      if (v.$tup) return v.length === 1 ? '(' + repr(v[0]) + ',)' : '(' + v.map(repr).join(', ') + ')';
      return '[' + v.map(repr).join(', ') + ']';
    }
    if (v instanceof PyDict) return '{' + v.keys().map(k => repr(k) + ': ' + repr(v.get(k))).join(', ') + '}';
    if (v instanceof PySet) return v.size ? '{' + v.values().map(repr).join(', ') + '}' : (v.frozen ? 'frozenset()' : 'set()');
    if (v instanceof Uint8Array) return v.$ba ? 'bytearray(' + bytesRepr(v) + ')' : bytesRepr(v);
    if (v instanceof PyRange) return v.step === 1 ? `range(${v.start}, ${v.stop})` : `range(${v.start}, ${v.stop}, ${v.step})`;
    if (v.$c) {
      const r = v.$c.$proto.__repr__;
      if (r && r.$s) return str(callS(r, [v]));
      if (subOf(v.$c, EXC.BaseException)) return v.$c.$name + (v.args && v.args.length === 1 ? '(' + repr(v.args[0]) + ',)' : repr(pyTup((v.args || []).slice())));
      return `<${v.$c.$name} object at ${addr(v)}>`;
    }
    if (v.$isCls) return `<class '${v.$name}'>`;
    if (v.$bm) return `<bound_method>`;
    if (v.$mod) return `<module '${v.$mod}'>`;
    if (typeof v.__repr__ === 'function') return v.__repr__();
    return `<${tname(v)}>`;
  }
  function str(v) {
    if (typeof v === 'string') return v;
    if (v && v.$c) {
      const s = v.$c.$proto.__str__;
      if (s && s.$s) return str(callS(s, [v]));
      if (subOf(v.$c, EXC.BaseException)) return excStr(v);
    }
    return repr(v);
  }
  P.str = str; P.repr = repr;

  /* ---------------- formatting: format(), str.format, f-strings, % ---------------- */
  function groupDigits(s, sep) { const [i, f] = s.split('.'); const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, sep); return f !== undefined ? g + '.' + f : g; }
  function fmtG(v, p, upper, alt) {
    if (!Number.isFinite(v)) return Number.isNaN(v) ? 'nan' : v > 0 ? 'inf' : '-inf';
    p = p === 0 ? 1 : p;
    if (v === 0) return '0';
    const ex = Number(v.toExponential(p - 1).split('e')[1]);
    let s;
    if (ex < -4 || ex >= p) { let [m, e] = v.toExponential(p - 1).split('e'); if (!alt && m.includes('.')) m = m.replace(/0+$/, '').replace(/\.$/, ''); s = m + 'e' + (e[0] === '-' ? '-' : '+') + e.replace(/^[+-]/, '').padStart(2, '0'); }
    else { s = v.toFixed(Math.max(0, p - 1 - ex)); if (!alt && s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, ''); }
    return upper ? s.toUpperCase() : s;
  }
  // The format-spec mini-language: [[fill]align][sign][#][0][width][,][.prec][type]
  function format(v, spec) {
    spec = spec == null ? '' : String(spec);
    if (v && v.$c && v.$c.$proto.__format__) return str(callS(v.$c.$proto.__format__, [v, spec]));
    if (!spec) return str(v);
    const m = /^(?:([\s\S])?([<>=^]))?([+\- ])?(#)?(0)?(\d+)?([,_])?(?:\.(\d+))?([bcdeEfFgGnosxX%])?$/.exec(spec);
    if (!m) throw E('ValueError', 'invalid format specifier');
    let [, fill, align, sign, alt, zero, width, group, prec, type] = m;
    if (zero && !align) { fill = '0'; align = '='; }
    fill = fill || ' ';
    let body, neg = false, prefix = '';
    const numeric = isNum(v);
    if (typeof v === 'string' && type && type !== 's') throw E('ValueError', `unknown format code '${type}' for object of type 'str'`);
    if (!numeric && type && type !== 's') throw E('TypeError', `unsupported format for '${tname(v)}'`);
    if (numeric) {
      let x = nv(v);
      if (!type) type = isFl(v) ? (prec != null ? 'g' : '') : 'd';
      if ('bcdoxXn'.includes(type) && !isInt(v)) throw E('ValueError', `unknown format code '${type}' for object of type 'float'`);
      neg = x < 0 || Object.is(x, -0); x = Math.abs(x);
      switch (type) {
        case 'd': case 'n': body = String(x); break;
        case 'b': body = x.toString(2); if (alt) prefix = '0b'; break;
        case 'o': body = x.toString(8); if (alt) prefix = '0o'; break;
        case 'x': body = x.toString(16); if (alt) prefix = '0x'; break;
        case 'X': body = x.toString(16).toUpperCase(); if (alt) prefix = '0X'; break;
        case 'c': body = String.fromCodePoint(x); break;
        case 'f': case 'F': body = Number.isFinite(x) ? x.toFixed(prec == null ? 6 : +prec) : (Number.isNaN(x) ? 'nan' : 'inf'); break;
        case 'e': case 'E': { let [mm, e] = x.toExponential(prec == null ? 6 : +prec).split('e'); body = mm + 'e' + (e[0] === '-' ? '-' : '+') + e.replace(/^[+-]/, '').padStart(2, '0'); if (type === 'E') body = body.toUpperCase(); break; }
        case 'g': case 'G': body = fmtG(x, prec == null ? 6 : +prec, type === 'G', alt); break;
        case '%': body = (x * 100).toFixed(prec == null ? 6 : +prec) + '%'; break;
        case 's': body = str(v); neg = false; break;
        default: body = isFl(v) ? pyFloatStr(x) : String(x);
      }
      if (group && /^[\d.]+/.test(body)) body = groupDigits(body, group);
      const sg = neg ? '-' : sign === '+' ? '+' : sign === ' ' ? ' ' : '';
      prefix = sg + prefix;
      align = align || '>';
    } else {
      body = str(v);
      if (prec != null) body = body.slice(0, +prec);
      align = align || '<';
    }
    const w = width ? +width : 0;
    const len = [...prefix].length + [...body].length;
    if (len >= w) return prefix + body;
    const pad = w - len;
    switch (align) {
      case '<': return prefix + body + fill.repeat(pad);
      case '^': return fill.repeat(pad >> 1) + prefix + body + fill.repeat(pad - (pad >> 1));
      case '=': return prefix + fill.repeat(pad) + body;
      default: return fill.repeat(pad) + prefix + body;
    }
  }
  P.format = format;
  P.fstr = parts => parts.join('');
  P.fval = (v, conv, spec) => { if (conv === 'r' || conv === 'a') v = repr(v); else if (conv === 's') v = str(v); return spec != null ? format(v, spec) : str(v); };
  // "{} {0} {name} {x[1]} {p.attr:>5}".format(...)
  function strFormat(s, a, kw) {
    let auto = 0;
    return s.replace(/\{\{|\}\}|\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g, (m, field) => {
      if (m === '{{') return '{'; if (m === '}}') return '}';
      const fm = /^([^!:]*)(?:!([rsa]))?(?::([\s\S]*))?$/.exec(field);
      let [, name, conv, spec] = fm;
      const path = name.match(/^[^.[]*/)[0];
      let v;
      if (path === '') v = a[auto++];
      else if (/^\d+$/.test(path)) v = a[+path];
      else { if (!kw || !(path in kw)) throw E('KeyError', path); v = kw[path]; }
      if (v === undefined) throw E('IndexError', 'tuple index out of range');
      for (const step of name.slice(path.length).match(/\.\w+|\[[^\]]*\]/g) || []) v = step[0] === '.' ? P.ga(v, step.slice(1)) : P.gi(v, /^\d+$/.test(step.slice(1, -1)) ? +step.slice(1, -1) : step.slice(1, -1));
      if (spec && spec.includes('{')) spec = strFormat(spec, a.slice(auto), kw);
      return P.fval(v, conv || null, spec != null && spec !== '' ? spec : null);
    });
  }
  // "%d items at %.2f" % (n, price)
  function pyPercent(fmt, args) {
    const list = Array.isArray(args) && args.$tup ? args.slice() : [args];
    const dict = args instanceof PyDict ? args : null;
    let i = 0;
    const out = fmt.replace(/%(\([^)]*\))?([-+ 0#]*)(\*|\d+)?(?:\.(\*|\d+))?([diouxXeEfFgGcrsa%])/g, (m, key, flags, width, prec, type) => {
      if (type === '%') return '%';
      if (width === '*') width = String(list[i++]);
      if (prec === '*') prec = String(list[i++]);
      let v = key ? dict.get(key.slice(1, -1)) : list[i++];
      if (v === undefined) throw E('TypeError', 'format string needs more arguments');
      if (type === 'r' || type === 'a') { v = repr(v); type = 's'; }
      if (type === 's') v = str(v);
      if (type === 'c' && typeof v === 'string') type = 's';
      if ('diu'.includes(type)) { if (!isNum(v)) throw E('TypeError', '%d format: a number is required'); v = Math.trunc(nv(v)); type = 'd'; }
      const align = flags.includes('-') ? '<' : '';
      const z = flags.includes('0') && !align ? '0' : '';
      const sg = flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '';
      return format(v, `${align}${sg}${flags.includes('#') ? '#' : ''}${z}${width || ''}${prec != null ? '.' + prec : ''}${type === 's' ? '' : type}`);
    });
    if (!dict && i < list.length) throw E('TypeError', 'not all arguments converted during string formatting');
    return out;
  }

  /* ---------------- methods of Python's own types ---------------- */
  const kwv = (kw, name, d) => (kw && name in kw ? kw[name] : d);
  const strOf = (x, what) => { if (typeof x !== 'string') throw E('TypeError', `${what} must be str, not ${tname(x)}`); return x; };
  const utf8 = s => new TextEncoder().encode(s);
  const fromUtf8 = b => new TextDecoder().decode(b);
  function split(s, sep, max) {
    max = max == null ? -1 : nv(max);
    if (sep == null) {
      const parts = [];
      let rest = s.replace(/^\s+/, '');
      while (rest.length) {
        if (max >= 0 && parts.length === max) { parts.push(rest.replace(/\s+$/, '')); break; }
        const m = /\s+/.exec(rest);
        if (!m) { parts.push(rest); break; }
        parts.push(rest.slice(0, m.index)); rest = rest.slice(m.index + m[0].length);
      }
      return parts;
    }
    if (sep === '') throw E('ValueError', 'empty separator');
    const all = s.split(sep);
    if (max < 0 || all.length <= max + 1) return all;
    return [...all.slice(0, max), all.slice(max).join(sep)];
  }
  const stripChars = (s, chars, l, r) => {
    if (chars == null) return (l ? s.replace(/^\s+/, '') : s).replace(r ? /\s+$/ : /$^/, '');
    let a = 0, b = s.length;
    if (l) while (a < b && chars.includes(s[a])) a++;
    if (r) while (b > a && chars.includes(s[b - 1])) b--;
    return s.slice(a, b);
  };
  const STR_M = {
    upper: s => s.toUpperCase(), lower: s => s.toLowerCase(),
    capitalize: s => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase(),
    title: s => s.toLowerCase().replace(/(^|[^A-Za-z])([a-z])/g, (m, a, b) => a + b.toUpperCase()),
    swapcase: s => [...s].map(c => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join(''),
    strip: (s, a) => stripChars(s, a[0], true, true), lstrip: (s, a) => stripChars(s, a[0], true, false), rstrip: (s, a) => stripChars(s, a[0], false, true),
    split: (s, a, kw) => split(s, a[0] ?? kwv(kw, 'sep', null), a[1] ?? kwv(kw, 'maxsplit', -1)),
    rsplit: (s, a, kw) => { const sep = a[0] ?? kwv(kw, 'sep', null), max = nv(a[1] ?? kwv(kw, 'maxsplit', -1)); if (max < 0 || sep == null) return split(s, sep, max < 0 ? -1 : max); const all = s.split(sep); return all.length <= max + 1 ? all : [all.slice(0, all.length - max).join(sep), ...all.slice(all.length - max)]; },
    splitlines: (s, a) => { const parts = s.split(/(\r\n|\r|\n)/); const out = []; for (let i = 0; i < parts.length; i += 2) { if (i === parts.length - 1 && parts[i] === '') break; out.push(parts[i] + (a[0] && parts[i + 1] ? parts[i + 1] : '')); } return out; },
    join: (s, a) => arr(a[0]).map((x, i) => { if (typeof x !== 'string') throw E('TypeError', `join expects a list of str (item ${i} is ${tname(x)})`); return x; }).join(s),
    replace: (s, a) => { const [o, n, c] = a; strOf(o, 'replace() argument'); if (c == null || nv(c) < 0) return s.split(o).join(n); let r = s, k = nv(c), out = ''; while (k-- > 0) { const i = r.indexOf(o); if (i < 0) break; out += r.slice(0, i) + n; r = r.slice(i + o.length); } return out + r; },
    find: (s, a) => { const st = a[1] == null ? 0 : sliceIdx(s.length, a[1], null, null)[0], en = a[2] == null ? s.length : sliceIdx(s.length, null, a[2], null)[1]; const i = s.slice(0, en).indexOf(a[0], st); return i; },
    rfind: (s, a) => { const st = a[1] == null ? 0 : nv(a[1]); const i = s.slice(st, a[2] == null ? s.length : nv(a[2])).lastIndexOf(a[0]); return i < 0 ? -1 : i + st; },
    index: (s, a) => { const i = STR_M.find(s, a); if (i < 0) throw E('ValueError', 'substring not found'); return i; },
    rindex: (s, a) => { const i = STR_M.rfind(s, a); if (i < 0) throw E('ValueError', 'substring not found'); return i; },
    count: (s, a) => (a[0] === '' ? s.length + 1 : s.split(a[0]).length - 1),
    startswith: (s, a) => { const t = s.slice(a[1] == null ? 0 : nv(a[1])); return Array.isArray(a[0]) ? a[0].some(p => t.startsWith(p)) : t.startsWith(strOf(a[0], 'startswith arg')); },
    endswith: (s, a) => (Array.isArray(a[0]) ? a[0].some(p => s.endsWith(p)) : s.endsWith(strOf(a[0], 'endswith arg'))),
    isdigit: s => s.length > 0 && /^\d+$/.test(s), isnumeric: s => s.length > 0 && /^\d+$/.test(s), isdecimal: s => s.length > 0 && /^\d+$/.test(s),
    isalpha: s => s.length > 0 && /^[A-Za-zÀ-￿]+$/.test(s), isalnum: s => s.length > 0 && /^[A-Za-z0-9À-￿]+$/.test(s),
    isspace: s => s.length > 0 && /^\s+$/.test(s), isupper: s => /[A-Z]/.test(s) && s === s.toUpperCase(), islower: s => /[a-z]/.test(s) && s === s.toLowerCase(),
    center: (s, a) => { const w = nv(a[0]), f = a[1] || ' '; if (s.length >= w) return s; const pad = w - s.length, l = Math.floor(pad / 2) + (pad & w & 1); return f.repeat(l) + s + f.repeat(pad - l); },
    ljust: (s, a) => s.padEnd(nv(a[0]), a[1] || ' '), rjust: (s, a) => s.padStart(nv(a[0]), a[1] || ' '),
    zfill: (s, a) => { const w = nv(a[0]); const sg = /^[+-]/.test(s) ? s[0] : ''; const b = sg ? s.slice(1) : s; return sg + b.padStart(w - sg.length, '0'); },
    format: (s, a, kw) => strFormat(s, a, kw),
    encode: s => utf8(s),
    partition: (s, a) => { const i = s.indexOf(a[0]); return pyTup(i < 0 ? [s, '', ''] : [s.slice(0, i), a[0], s.slice(i + a[0].length)]); },
    rpartition: (s, a) => { const i = s.lastIndexOf(a[0]); return pyTup(i < 0 ? ['', '', s] : [s.slice(0, i), a[0], s.slice(i + a[0].length)]); }
  };
  // list.sort / sorted: stable, with key= and reverse=
  const sortArr = (a, key, rev) => {
    const keyed = a.map((v, i) => [key == null ? v : callS(key, [v]), i, v]);
    keyed.sort((x, y) => { const c = cmp(x[0], y[0]); return (rev ? -c : c) || x[1] - y[1]; });
    return keyed.map(x => x[2]);
  };
  const LIST_M = {
    append: (l, a) => { l.push(a[0]); return null; },
    extend: (l, a) => { l.push(...arr(a[0])); return null; },
    insert: (l, a) => { let i = nv(a[0]); if (i < 0) i = Math.max(0, l.length + i); l.splice(Math.min(i, l.length), 0, a[1]); return null; },
    pop: (l, a) => { if (!l.length) throw E('IndexError', 'pop from empty list'); const i = a.length ? index(a[0], l.length, 'list') : l.length - 1; return l.splice(i, 1)[0]; },
    remove: (l, a) => { const i = l.findIndex(x => eq(x, a[0])); if (i < 0) throw E('ValueError', 'list.remove(x): x not in list'); l.splice(i, 1); return null; },
    index: (l, a) => { const i = l.findIndex((x, j) => j >= (a[1] == null ? 0 : nv(a[1])) && eq(x, a[0])); if (i < 0) throw E('ValueError', 'object not in sequence'); return i; },
    count: (l, a) => l.filter(x => eq(x, a[0])).length,
    sort: (l, a, kw) => { const r = sortArr(l, kwv(kw, 'key', null), $t(kwv(kw, 'reverse', false))); l.splice(0, l.length, ...r); return null; },
    reverse: l => { l.reverse(); return null; },
    clear: l => { l.length = 0; return null; },
    copy: l => l.slice()
  };
  const TUP_M = { index: LIST_M.index, count: LIST_M.count };
  const DICT_M = {
    get: (d, a) => d.get(a[0], a.length > 1 ? a[1] : null),
    keys: d => d.keys(), values: d => d.values(), items: d => d.items(),
    pop: (d, a) => { const v = d.get(a[0], PY_ND); if (v === PY_ND) { if (a.length > 1) return a[1]; throw E('KeyError', a[0]); } d.del(a[0]); return v; },
    popitem: d => { const k = d.keys().pop(); if (k === undefined) throw E('KeyError', 'popitem(): dictionary is empty'); const v = d.get(k); d.del(k); return pyTup([k, v]); },
    update: (d, a, kw) => { const src = a[0]; if (src instanceof PyDict) for (const k of src.keys()) d.set(k, src.get(k)); else if (src != null) for (const kv of it(src)) { const [k, v] = arr(kv); d.set(k, v); } if (kw) for (const k of Object.keys(kw)) d.set(k, kw[k]); return null; },
    setdefault: (d, a) => { if (!d.has(a[0])) d.set(a[0], a.length > 1 ? a[1] : null); return d.get(a[0]); },
    clear: d => { d.m.clear(); return null; },
    copy: d => { const r = new PyDict(); for (const k of d.keys()) r.set(k, d.get(k)); return r; }
  };
  const SET_M = {
    add: (s, a) => { s.add(a[0]); return null; },
    remove: (s, a) => { if (!s.del(a[0])) throw E('KeyError', a[0]); return null; },
    discard: (s, a) => { s.del(a[0]); return null; },
    pop: s => { const v = s.values()[0]; if (v === undefined) throw E('KeyError', 'pop from an empty set'); s.del(v); return v; },
    clear: s => { s.m.clear(); return null; },
    union: (s, a) => new PySet([...s.values(), ...a.flatMap(x => arr(x))]),
    intersection: (s, a) => new PySet(s.values().filter(x => a.every(o => P.contains(o, x)))),
    difference: (s, a) => new PySet(s.values().filter(x => !a.some(o => P.contains(o, x)))),
    issubset: (s, a) => s.values().every(x => P.contains(a[0], x)),
    issuperset: (s, a) => arr(a[0]).every(x => s.has(x)),
    update: (s, a) => { for (const o of a) for (const x of it(o)) s.add(x); return null; },
    copy: s => new PySet(s.values())
  };
  const bstr = b => String.fromCharCode(...b);
  const BYTES_M = {
    decode: b => fromUtf8(b), hex: b => [...b].map(x => x.toString(16).padStart(2, '0')).join(''),
    find: (b, a) => bstr(b).indexOf(typeof a[0] === 'number' ? String.fromCharCode(a[0]) : bstr(a[0])),
    index: (b, a) => { const i = BYTES_M.find(b, a); if (i < 0) throw E('ValueError', 'subsection not found'); return i; },
    count: (b, a) => bstr(b).split(bstr(a[0])).length - 1,
    startswith: (b, a) => bstr(b).startsWith(bstr(a[0])), endswith: (b, a) => bstr(b).endsWith(bstr(a[0])),
    split: (b, a) => (a[0] == null ? bstr(b).trim().split(/\s+/) : bstr(b).split(bstr(a[0]))).map(P.bytesLit),
    strip: b => P.bytesLit(bstr(b).trim()), rstrip: b => P.bytesLit(bstr(b).replace(/\s+$/, '')), lstrip: b => P.bytesLit(bstr(b).replace(/^\s+/, '')),
    replace: (b, a) => P.bytesLit(bstr(b).split(bstr(a[0])).join(bstr(a[1]))),
    append: (b, a) => { throw E('AttributeError', "bytearray can't grow in ESPSIM; make it the right size first"); }
  };
  const NUM_M = {
    to_bytes: (n, a, kw) => { const len = nv(a[0] ?? 1), order = a[1] ?? kwv(kw, 'byteorder', 'big'); let x = BigInt(nv(n)); const out = new Uint8Array(len); for (let i = 0; i < len; i++) { out[order === 'little' ? i : len - 1 - i] = Number(x & 255n); x >>= 8n; } return out; },
    bit_length: n => (nv(n) === 0 ? 0 : Math.abs(nv(n)).toString(2).length),
    is_integer: n => Number.isInteger(nv(n)),
    conjugate: n => n
  };
  function methodTable(o) {
    switch (typeof o) { case 'string': return STR_M; case 'number': case 'boolean': return NUM_M; }
    if (Array.isArray(o)) return o.$tup ? TUP_M : LIST_M;
    if (o instanceof PyDict) return DICT_M;
    if (o instanceof PySet) return SET_M;
    if (o instanceof Uint8Array) return BYTES_M;
    if (o instanceof PyFloat) return NUM_M;
    return null;
  }

  /* ---------------- builtins ---------------- */
  const B = {};
  const bi = (name, f) => { f.$b = true; f.$name = name; B[name] = f; return f; };
  const one = (a, name) => { if (a.length < 1) throw E('TypeError', `${name}() takes at least 1 argument`); return a[0]; };
  bi('print', (a, kw) => {
    const sep = kwv(kw, 'sep', ' '), end = kwv(kw, 'end', '\n');
    const text = a.map(str).join(sep == null ? ' ' : sep) + (end == null ? '\n' : end);
    M.out('serial', text.replace(/\r?\n/g, '\r\n'));
    return null;
  });
  // input(): waits for a line typed into the Serial Monitor.
  bi('input', function* (a) {
    if (a.length) M.out('serial', str(a[0]));
    while (!/[\r\n]/.test(M.serialIn)) yield ['d', 0.02];
    const i = M.serialIn.search(/[\r\n]/);
    const line = M.serialIn.slice(0, i);
    M.serialIn = M.serialIn.slice(i + 1).replace(/^\n/, '');
    M.out('serial', line + '\r\n');
    return line;
  });
  bi('len', a => {
    const x = one(a, 'len');
    if (typeof x === 'string') return [...x].length;
    if (Array.isArray(x) || x instanceof Uint8Array) return x.length;
    if (x instanceof PyDict || x instanceof PySet) return x.size;
    if (x instanceof PyRange) return x.len();
    if (x && x.$c && x.$c.$proto.__len__) return nv(callS(x.$c.$proto.__len__, [x]));
    if (x && typeof x.__len__ === 'function') return x.__len__();
    throw E('TypeError', `object of type '${tname(x)}' has no len()`);
  });
  bi('abs', a => { const x = one(a, 'abs'); if (!isNum(x)) throw E('TypeError', `unsupported type for __abs__: '${tname(x)}'`); return isFl(x) ? F(Math.abs(nv(x))) : Math.abs(nv(x)); });
  bi('int', (a, kw) => {
    if (!a.length) return 0;
    const x = a[0], base = a[1] ?? kwv(kw, 'base', 10);
    if (typeof x === 'boolean') return +x;
    if (typeof x === 'number' || x instanceof PyFloat) { const v = nv(x); if (Number.isNaN(v)) throw E('ValueError', 'cannot convert float NaN to integer'); if (!Number.isFinite(v)) throw E('OverflowError', "can't convert inf to int"); return Math.trunc(v) || 0; }
    if (typeof x === 'string' || x instanceof Uint8Array) {
      const s = (typeof x === 'string' ? x : bstr(x)).trim().replace(/_/g, '').toLowerCase();
      let b = nv(base), t = s, sg = 1;
      if (t[0] === '-' || t[0] === '+') { if (t[0] === '-') sg = -1; t = t.slice(1); }
      if ((b === 16 || b === 0) && /^0x/.test(t)) { t = t.slice(2); b = 16; } else if ((b === 2 || b === 0) && /^0b/.test(t)) { t = t.slice(2); b = 2; } else if ((b === 8 || b === 0) && /^0o/.test(t)) { t = t.slice(2); b = 8; } else if (b === 0) b = 10;
      const digits = '0123456789abcdefghijklmnopqrstuvwxyz'.slice(0, b);
      if (!t || [...t].some(c => !digits.includes(c))) throw E('ValueError', `invalid syntax for integer with base ${nv(base)}`);
      return sg * parseInt(t, b);
    }
    if (x && x.$c && x.$c.$proto.__int__) return callS(x.$c.$proto.__int__, [x]);
    throw E('TypeError', `can't convert ${tname(x)} to int`);
  });
  bi('float', a => {
    if (!a.length) return F(0);
    const x = a[0];
    if (isNum(x)) return F(nv(x));
    if (typeof x === 'string') {
      const s = x.trim().toLowerCase();
      if (/^[+-]?(inf|infinity)$/.test(s)) return s[0] === '-' ? -Infinity : Infinity;
      if (/^[+-]?nan$/.test(s)) return NaN;
      if (!/^[+-]?(\d[\d_]*\.?\d*|\.\d+)(e[+-]?\d+)?$/.test(s)) throw E('ValueError', `could not convert string to float: ${strRepr(x)}`);
      return F(Number(s.replace(/_/g, '')));
    }
    throw E('TypeError', `can't convert ${tname(x)} to float`);
  });
  bi('str', a => {
    if (!a.length) return '';
    if (a[0] instanceof Uint8Array && a.length > 1) return fromUtf8(a[0]);
    return str(a[0]);
  });
  bi('repr', a => repr(one(a, 'repr')));
  bi('bool', a => (a.length ? $t(a[0]) : false));
  bi('format', a => format(a[0], a[1] ?? ''));
  bi('range', a => {
    for (const x of a) if (!isInt(x)) throw E('TypeError', `can't convert ${tname(x)} to int`);
    const [s, e, st] = a.length === 1 ? [0, nv(a[0]), 1] : [nv(a[0]), nv(a[1]), a.length > 2 ? nv(a[2]) : 1];
    if (st === 0) throw E('ValueError', 'zero step');
    return new PyRange(s, e, st);
  });
  bi('chr', a => String.fromCodePoint(nv(one(a, 'chr'))));
  bi('ord', a => { const s = one(a, 'ord'); if (s instanceof Uint8Array && s.length === 1) return s[0]; if (typeof s !== 'string' || [...s].length !== 1) throw E('TypeError', 'ord() expected a character'); return s.codePointAt(0); });
  const radix = (x, b, p) => { const v = P.int(x); return (v < 0 ? '-' : '') + p + Math.abs(v).toString(b); };
  bi('hex', a => radix(a[0], 16, '0x')); bi('oct', a => radix(a[0], 8, '0o')); bi('bin', a => radix(a[0], 2, '0b'));
  bi('round', a => {
    const x = nv(one(a, 'round'));
    if (a.length < 2 || a[1] == null) { const r = Math.round(x); return Math.abs(x % 1) === 0.5 ? (r % 2 === 0 ? r : r - 1) : r; }  // round half to even
    const n = nv(a[1]), p = 10 ** n;
    const r = Math.round(x * p) / p;
    return isInt(a[0]) ? r : F(r);
  });
  const minmax = (a, kw, sign, name) => {
    const items = a.length === 1 ? arr(a[0]) : a;
    const key = kwv(kw, 'key', null);
    if (!items.length) { if (kw && 'default' in kw) return kw.default; throw E('ValueError', `${name}() arg is an empty sequence`); }
    let best = items[0], bk = key ? callS(key, [best]) : best;
    for (let i = 1; i < items.length; i++) { const k = key ? callS(key, [items[i]]) : items[i]; if (cmp(k, bk) * sign > 0) { best = items[i]; bk = k; } }
    return best;
  };
  bi('min', (a, kw) => minmax(a, kw, -1, 'min')); bi('max', (a, kw) => minmax(a, kw, 1, 'max'));
  bi('sum', (a, kw) => { let s = a[1] ?? kwv(kw, 'start', 0); for (const x of it(a[0])) s = P.add(s, x); return s; });
  bi('sorted', (a, kw) => sortArr(arr(a[0]).slice(), kwv(kw, 'key', null), $t(kwv(kw, 'reverse', false))));
  bi('reversed', a => { const x = one(a, 'reversed'); if (x instanceof PyRange) return [...x].reverse(); if (typeof x === 'string') return [...x].reverse(); if (!Array.isArray(x)) throw E('TypeError', `'${tname(x)}' object isn't reversible`); return x.slice().reverse(); });
  bi('enumerate', (a, kw) => { const s = nv(a[1] ?? kwv(kw, 'start', 0)); return arr(a[0]).map((v, i) => pyTup([i + s, v])); });
  bi('zip', a => { const ls = a.map(arr); const n = ls.length ? Math.min(...ls.map(l => l.length)) : 0; const out = []; for (let i = 0; i < n; i++) out.push(pyTup(ls.map(l => l[i]))); return out; });
  bi('map', a => { const f = a[0], ls = a.slice(1).map(arr); const n = Math.min(...ls.map(l => l.length)); const out = []; for (let i = 0; i < n; i++) out.push(callS(f, ls.map(l => l[i]))); return out; });
  bi('filter', a => arr(a[1]).filter(x => (a[0] == null ? $t(x) : $t(callS(a[0], [x])))));
  bi('any', a => { for (const x of it(a[0])) if ($t(x)) return true; return false; });
  bi('all', a => { for (const x of it(a[0])) if (!$t(x)) return false; return true; });
  bi('list', a => (a.length ? arr(a[0]).slice() : []));
  bi('tuple', a => pyTup(a.length ? arr(a[0]).slice() : []));
  bi('dict', (a, kw) => { const d = new PyDict(); if (a.length) DICT_M.update(d, [a[0]], null); if (kw) for (const k of Object.keys(kw)) d.set(k, kw[k]); return d; });
  bi('set', a => new PySet(a.length ? arr(a[0]) : []));
  bi('frozenset', a => { const s = new PySet(a.length ? arr(a[0]) : []); s.frozen = true; return s; });
  const toBytes = (a, ba) => {
    let r;
    if (!a.length) r = new Uint8Array(0);
    else if (isInt(a[0])) r = new Uint8Array(nv(a[0]));
    else if (typeof a[0] === 'string') r = utf8(a[0]);
    else r = Uint8Array.from(arr(a[0]).map(x => { const v = nv(x); if (v < 0 || v > 255) throw E('ValueError', 'bytes must be in range(0, 256)'); return v; }));
    if (ba) r.$ba = true;
    return r;
  };
  bi('bytes', a => toBytes(a, false)); bi('bytearray', a => toBytes(a, true));
  B.bytes.fromhex = s => P.bytesLit(String(s).replace(/\s+/g, '').match(/../g).map(h => String.fromCharCode(parseInt(h, 16))).join(''));
  B.int.from_bytes = (b, order = 'big', kwSigned) => { let v = 0n; const bs = order === 'little' ? [...b].reverse() : [...b]; for (const x of bs) v = (v << 8n) | BigInt(x); return Number(v); };
  B.int.from_bytes.$k = ['bytes', 'byteorder', 'signed'];
  bi('memoryview', a => a[0]);
  bi('isinstance', a => P.isinst(a[0], a[1]));
  bi('issubclass', a => (Array.isArray(a[1]) ? a[1].some(t => subOf(a[0], t)) : subOf(a[0], a[1])));
  bi('divmod', a => pyTup([P.fdiv(a[0], a[1]), P.mod(a[0], a[1])]));
  bi('pow', a => { if (a.length > 2) { let r = 1n, b = BigInt(nv(a[0])), e = BigInt(nv(a[1])); const m = BigInt(nv(a[2])); b %= m; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return Number(r); } return P.pow(a[0], a[1]); });
  bi('hasattr', a => { try { P.ga(a[0], a[1]); return true; } catch (e) { if (e.py && subOf(e.py.$c, EXC.AttributeError)) return false; throw e; } });
  bi('getattr', a => { try { return P.ga(a[0], a[1]); } catch (e) { if (a.length > 2 && e.py && subOf(e.py.$c, EXC.AttributeError)) return a[2]; throw e; } });
  bi('setattr', a => { P.sa(a[0], a[1], a[2]); return null; });
  bi('delattr', a => { P.da(a[0], a[1]); return null; });
  const ids = new WeakMap(); let idN = 0x3ffb1000;
  bi('id', a => { const x = a[0]; if (x == null || typeof x !== 'object' && typeof x !== 'function') return typeof x === 'number' ? x : 0; if (!ids.has(x)) ids.set(x, (idN += 16)); return ids.get(x); });
  bi('hash', a => { const x = a[0]; if (isNum(x)) return Math.trunc(nv(x)); if (typeof x === 'string') { let h = 5381; for (const c of x) h = ((h * 33) ^ c.codePointAt(0)) | 0; return h; } PyDict.K(x); return B.id([x]); });
  bi('callable', a => { const x = a[0]; return typeof x === 'function' || !!(x && (x.$isCls || x.$bm || x.$bn || (x.$c && x.$c.$proto.__call__))); });
  // iter()/next() over any iterable.
  bi('iter', a => { const src = it(a[0]); const j = src[Symbol.iterator](); return { $iter: true, j, [Symbol.iterator]() { return this.j; } }; });
  bi('next', a => {
    const x = a[0];
    if (!x || !x.$iter) { if (x && x.$c && x.$c.$proto.__next__) return callS(x.$c.$proto.__next__, [x]); throw E('TypeError', `'${tname(x)}' object isn't an iterator`); }
    const r = x.j.next();
    if (r.done) { if (a.length > 1) return a[1]; throw E('StopIteration'); }
    return r.value;
  });
  bi('type', a => {
    const x = a[0];
    if (x == null) return B.NoneType;
    switch (typeof x) { case 'boolean': return B.bool; case 'number': return Number.isInteger(x) ? B.int : B.float; case 'string': return B.str; case 'function': return x.$s ? B.function : B.type; }
    if (x instanceof PyFloat) return B.float;
    if (Array.isArray(x)) return x.$tup ? B.tuple : B.list;
    if (x instanceof PyDict) return B.dict;
    if (x instanceof PySet) return x.frozen ? B.frozenset : B.set;
    if (x instanceof Uint8Array) return x.$ba ? B.bytearray : B.bytes;
    if (x instanceof PyRange) return B.range;
    if (x.$c) return x.$c;
    return x.constructor || B.object;
  });
  for (const n of ['NoneType', 'function']) { const f = () => { throw E('TypeError', `cannot create '${n}' instances`); }; f.$b = true; f.$name = n; B[n] = f; }
  B.type.$name = 'type';
  P.isinst = (x, t) => {
    if (Array.isArray(t)) return t.some(u => P.isinst(x, u));
    if (t === B.int) return isInt(x); if (t === B.float) return isFl(x); if (t === B.bool) return typeof x === 'boolean';
    if (t === B.str) return typeof x === 'string'; if (t === B.list) return Array.isArray(x) && !x.$tup; if (t === B.tuple) return Array.isArray(x) && !!x.$tup;
    if (t === B.dict) return x instanceof PyDict; if (t === B.set) return x instanceof PySet && !x.frozen; if (t === B.frozenset) return x instanceof PySet && !!x.frozen;
    if (t === B.bytes) return x instanceof Uint8Array && !x.$ba; if (t === B.bytearray) return x instanceof Uint8Array && !!x.$ba;
    if (t === B.object) return true;
    if (t === B.function) return typeof x === 'function' && !!x.$s;
    if (t && t.$isCls) return !!(x && x.$c && subOf(x.$c, t));
    if (typeof t === 'function' && t.$pyc) return x instanceof t;
    throw E('TypeError', "isinstance() arg 2 must be a type or tuple of types");
  };
  B.object = OBJECT;
  B.staticmethod = a => ({ $sm: true, f: a[0] });
  B.classmethod = a => ({ $cm: true, f: a[0] });
  // property with .setter support
  const mkProp = (get, set) => {
    const p = { $prop: true, get, set };
    p.setter = (f) => mkProp(get, f);
    p.setter.$name = 'setter';
    return p;
  };
  B.property = a => mkProp(a[0], a[1] || null);
  B.super = () => { throw E('RuntimeError', 'super() needs to be called inside a method'); };
  B.Ellipsis = { __repr__: () => 'Ellipsis' };
  B.NotImplemented = { __repr__: () => 'NotImplemented' };
  B.__name__ = '__main__';
  bi('globals', () => new PyDict()); bi('locals', () => new PyDict()); bi('vars', () => new PyDict());
  bi('dir', a => (a.length && a[0] && typeof a[0] === 'object' ? Object.keys(a[0]).filter(k => k[0] !== '$') : []));
  bi('slice', a => P.slice(...a));
  for (const n of ['exec', 'eval']) bi(n, () => { throw E('NotImplementedError', `${n}() isn't available in ESPSIM`); });
  // open(): a small flash filesystem saved with the project (in the board's NVS store).
  bi('open', (a, kw) => P.fs.open(a[0], a[1] ?? kwv(kw, 'mode', 'r')));
  for (const k of Object.keys(EXC)) B[k] = EXC[k];
  B.IOError = EXC.OSError; B.EnvironmentError = EXC.OSError;
  // Builtins used as values (sorted(key=len), map(str, ...)) keep the call protocol.
  P.B = B;

  /* ---------------- misc helpers used by generated code ---------------- */
  P.undef = name => { throw E('NameError', `name '${name}' isn't defined`); };
  P.enter = function* (o) { if (o && o.$c && o.$c.$proto.__enter__) return yield* $M(o, '__enter__', [], null); if (o && typeof o.__enter__ === 'function') return o.__enter__(); return o; };
  P.exit = function* (o) { if (o && o.$c && o.$c.$proto.__exit__) { yield* $M(o, '__exit__', [null, null, null], null); return; } if (o && typeof o.__exit__ === 'function') o.__exit__(); else if (o && typeof o.close === 'function') o.close(); };
  P.drain = pyDrain;
  P.callS = callS;
  P.tname = tname;

  /* ---------------- modules ---------------- */
  const modCache = {};
  P.imp = name => {
    const key = name.replace(/^u(?=time$|random$|os$|json$|socket$|binascii$|struct$|select$|errno$|collections$|hashlib$|io$|re$|ctypes$|heapq$|zlib$|asyncio$)/, '');
    if (modCache[key]) return modCache[key];
    const factory = PY_MODULES[key];
    if (!factory) {
      // A package like umqtt: an object holding its submodules.
      const subs = Object.keys(PY_MODULES).filter(k => k.startsWith(key + '.'));
      if (subs.length) { const pkg = { $mod: key }; for (const s of subs) pkg[s.slice(key.length + 1)] = P.imp(s); return (modCache[key] = pkg); }
      throw E('ImportError', `no module named '${name}'`);
    }
    const m = factory(ctx);
    if (!m) throw E('ImportError', `no module named '${name}' on ${M.B.def.name}`);
    m.$mod = name;
    return (modCache[key] = m);
  };
  P.from = (m, n, star) => {
    if (m[n] === undefined) { if (star) return undefined; throw E('ImportError', `can't import name ${n}`); }
    return m[n];
  };
  const ctx = { P, api, M, sim, spec, fam, E, F, un, pyTup, PyDict, PySet, str, repr, $t, callS, arr, it, nv, isInt };
  P.ctx = ctx;
  P.fs = pyFs(ctx);
  return P;
}

/* =====================================================================
 * MicroPython modules. Each factory gets the runtime context and returns
 * the module's attributes. Board classes are ordinary JS classes marked
 * $pyc (constructible from Python); $k lists keyword argument names in
 * positional order.
 * ===================================================================== */
const PY_MODULES = {};
const pyKw = (f, names) => { f.$k = names; return f; };
const pyClass = (C, names) => { C.$pyc = true; C.$k = names; C.$name = C.name; return C; };

// --- the board's flash filesystem: files live in the board's NVS store,
// which ESPSIM saves with the project, so they survive restarts.
function pyFs(c) {
  const { M, E } = c;
  const store = () => (M.nvs.__files = M.nvs.__files || { 'boot.py': '# This file is executed on every boot (including wake-boot from deepsleep)\n' });
  const save = () => M.out('nvs', M.nvs);
  return {
    store, save,
    open(name, mode = 'r') {
      name = String(name).replace(/^\/+/, '');
      const files = store();
      const bin = mode.includes('b');
      if (mode.includes('r') && !(name in files)) throw E('OSError', 2);
      if (mode.includes('w')) files[name] = '';
      if (mode.includes('a') && !(name in files)) files[name] = '';
      let pos = 0, closed = false;
      const data = () => files[name];
      const out = x => (bin ? c.P.bytesLit(x) : x);
      const f = {
        read(n) { const d = data(); const r = n == null || n < 0 ? d.slice(pos) : d.slice(pos, pos + n); pos += r.length; return out(r); },
        readline() { const d = data(); let i = d.indexOf('\n', pos); i = i < 0 ? d.length : i + 1; const r = d.slice(pos, i); pos = i; return out(r); },
        readlines() { const r = []; for (;;) { const l = this.readline(); if (!l.length) return r; r.push(l); } },
        write(s) { if (closed) throw E('ValueError', 'I/O operation on closed file'); const t = s instanceof Uint8Array ? String.fromCharCode(...s) : String(s); files[name] = data() + t; save(); return t.length; },
        flush() { save(); }, close() { closed = true; save(); },
        seek(p) { pos = p; return p; }, tell() { return pos; },
        __enter__() { return this; }, __exit__() { this.close(); },
        [Symbol.iterator]() { const self = this; return { next() { const l = self.readline(); return l.length ? { value: l, done: false } : { done: true }; } }; },
        __repr__: () => `<io.TextIOWrapper ${name}>`
      };
      return f;
    }
  };
}

/* ---------------- time / utime ---------------- */
// Seconds since 2000-01-01 (MicroPython's embedded epoch) <-> date parts.
const PY_EPOCH = Date.UTC(2000, 0, 1) / 1000;
function pyLocaltime(secs) {
  const d = new Date((PY_EPOCH + Math.floor(secs)) * 1000);
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  const yday = Math.floor((d.getTime() - start) / 86400000) + 1;
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), (d.getUTCDay() + 6) % 7, yday];
}
const pyMktime = t => Date.UTC(t[0], t[1] - 1, t[2], t[3] || 0, t[4] || 0, t[5] || 0) / 1000 - PY_EPOCH;
// The board's clock: ESP boards start at 2000-01-01 00:00 after reset
// (no battery-backed clock); the Pico's clock starts at 2021-01-01.
function pyClock(c) {
  const { M, fam } = c;
  if (M.pyRtc == null) M.pyRtc = fam === 'rp2' ? pyMktime([2021, 1, 1, 0, 0, 0]) : 0;
  return {
    now: () => M.pyRtc + M.codeT,
    set: secs => { M.pyRtc = secs - M.codeT; }
  };
}
PY_MODULES.time = c => {
  const { M, F, pyTup } = c;
  const clk = pyClock(c);
  const T30 = 0x40000000;
  return {
    *sleep(s) { yield ['d', Math.max(0, +s || 0)]; },
    *sleep_ms(ms) { yield ['d', Math.max(0, +ms || 0) / 1000]; },
    *sleep_us(us) { yield ['d', Math.max(0, +us || 0) / 1e6]; },
    // ticks wrap at 2^30 like MicroPython's; ticks_diff copes with the wrap.
    ticks_ms: () => Math.floor(M.codeT * 1000) % T30,
    ticks_us: () => Math.floor(M.codeT * 1e6) % T30,
    ticks_cpu: () => Math.floor(M.codeT * 1.6e8) % T30,
    ticks_diff: (a, b) => { let d = (a - b) % T30; if (d >= T30 / 2) d -= T30; if (d < -T30 / 2) d += T30; return d; },
    ticks_add: (a, b) => (((a + b) % T30) + T30) % T30,
    time: () => Math.floor(clk.now()),
    time_ns: () => Math.floor(clk.now() * 1e9),
    localtime: s => pyTup(pyLocaltime(s == null ? clk.now() : s)),
    gmtime: s => pyTup(pyLocaltime(s == null ? clk.now() : s)),
    mktime: t => pyMktime(t)
  };
};

/* ---------------- machine ---------------- */
PY_MODULES.machine = c => {
  const { P, api, M, sim, spec, fam, E, F, pyTup } = c;
  const rp2 = fam === 'rp2';
  // Constants differ between ports; programs only compare them.
  const K = rp2
    ? { IN: 0, OUT: 1, OPEN_DRAIN: 2, PULL_UP: 1, PULL_DOWN: 2, IRQ_FALLING: 4, IRQ_RISING: 8 }
    : { IN: 1, OUT: 3, OPEN_DRAIN: 7, PULL_UP: 2, PULL_DOWN: 1, IRQ_FALLING: 2, IRQ_RISING: 1 };
  const pinId = id => {
    if (id && id.g != null && id instanceof Pin) return id.g;
    if (typeof id === 'number') return id;
    if (typeof id === 'string') {
      if (/^LED$/i.test(id)) return spec.led ? spec.led.gpio : 25;
      const m = /^(?:GP|GPIO|P)?(\d+)$/i.exec(id);
      if (m) return +m[1];
      if (spec.consts && spec.consts[id] != null) return spec.consts[id];
    }
    throw E('ValueError', 'invalid pin');
  };
  c.pinId = pinId;

  class Pin {
    constructor(id, mode = -1, pull = -1, value) {
      this.g = pinId(id); this.id = id;
      M.checkPinExists(this.g, 'Pin');
      this._mode = -1; this._pull = -1;
      if (mode !== -1 || pull !== -1 || value != null) this.init(mode, pull, value);
    }
    init(mode = -1, pull = -1, value) {
      if (mode != null && mode !== -1) this._mode = mode;
      if (pull != null && pull !== -1) this._pull = pull;
      if (value != null && this._mode === K.OUT) M.write(this.g, value ? 1 : 0);
      if (this._mode === K.OUT) api.pinMode(this.g, 'OUTPUT');
      else if (this._mode === K.OPEN_DRAIN) api.pinMode(this.g, 'OUTPUT_OPEN_DRAIN');
      else if (this._mode === K.IN || this._pull !== -1) api.pinMode(this.g, this._pull === K.PULL_UP ? 'INPUT_PULLUP' : this._pull === K.PULL_DOWN ? 'INPUT_PULLDOWN' : 'INPUT');
      if (value != null) this.value(value);
      return null;
    }
    value(v) {
      if (v === undefined) return M.readDigital(this.g);
      const p = M.pin(this.g);
      if (p.mode === 'out' || p.mode === 'od') M.write(this.g, c.$t(v) ? 1 : 0);
      return null;
    }
    __call__(v) { return this.value(v); }
    on() { return this.value(1); } off() { return this.value(0); }
    high() { return this.value(1); } low() { return this.value(0); }
    toggle() { return this.value(M.pin(this.g).level ? 0 : 1); }
    mode(m) { if (m === undefined) return this._mode; return this.init(m); }
    pull(p) { if (p === undefined) return this._pull; return this.init(-1, p); }
    // irq(handler=None, trigger=IRQ_FALLING|IRQ_RISING)
    irq(handler = null, trigger = K.IRQ_FALLING | K.IRQ_RISING) {
      if (handler == null) { M.interrupts.delete(this.g); return null; }
      const r = trigger & K.IRQ_RISING, f = trigger & K.IRQ_FALLING;
      const mode = r && f ? 'CHANGE' : r ? 'RISING' : 'FALLING';
      M.interrupts.set(this.g, { fn: P.cb(handler, [this]), mode, last: M.readDigital(this.g, true) });
      return { trigger: () => trigger, flags: () => trigger };
    }
    __repr__() { return `Pin(${rp2 ? 'GPIO' + this.g : this.g}, mode=${this._mode === K.OUT ? 'OUT' : 'IN'})`; }
  }
  Object.assign(Pin, K, { ALT: 3, DRIVE_0: 0, DRIVE_1: 1, DRIVE_2: 2, DRIVE_3: 3, WAKE_LOW: 4, WAKE_HIGH: 5 });
  pyClass(Pin, ['id', 'mode', 'pull', 'value']);
  Pin.prototype.init.$k = ['mode', 'pull', 'value'];
  Pin.prototype.irq.$k = ['handler', 'trigger'];
  c.Pin = Pin;

  // Signal: a Pin that may be active-low.
  class Signal {
    constructor(pin, invert = false) { this.p = pin instanceof Pin ? pin : new Pin(pin, K.OUT); this.inv = !!invert; }
    value(v) { if (v === undefined) return this.p.value() ^ (this.inv ? 1 : 0); return this.p.value((c.$t(v) ? 1 : 0) ^ (this.inv ? 1 : 0)); }
    on() { return this.value(1); } off() { return this.value(0); }
    __call__(v) { return this.value(v); }
  }
  pyClass(Signal, ['pin', 'invert']);

  // PWM: one call sets frequency and duty. At 50 Hz the pulse width
  // drives a servo; at audio frequencies a passive buzzer sounds the
  // frequency; an LED sees the duty either way.
  class PWM {
    constructor(pin, freq, duty, duty_u16, duty_ns) {
      this.g = pin instanceof Pin ? pin.g : pinId(pin);
      this.f = freq || (fam === 'esp8266' ? 1000 : 5000);
      this.d = rp2 ? 0 : 0.5;
      if (duty != null) this.d = duty / 1023; if (duty_u16 != null) this.d = duty_u16 / 65535; if (duty_ns != null) this.d = duty_ns * 1e-9 * this.f;
      this.apply();
    }
    apply() {
      const p = M.pin(this.g), d = Math.max(0, Math.min(1, this.d));
      p.mode = 'out';
      p.servo = Math.abs(this.f - 50) < 5 && d > 0 ? Math.max(0, Math.min(180, (d * 1e6 / this.f - 500) / 2000 * 180)) : (Math.abs(this.f - 50) < 5 ? p.servo : null);
      p.tone = this.f >= 20 && this.f <= 20000 && d > 0 && d < 1 ? this.f : 0;
      if (d <= 0) { p.pwm = null; p.level = 0; } else if (d >= 1) { p.pwm = null; p.level = 1; } else p.pwm = d;
      sim.dirty = true;
    }
    init(freq, duty, duty_u16, duty_ns) { if (freq != null) this.f = freq; if (duty != null) this.d = duty / 1023; if (duty_u16 != null) this.d = duty_u16 / 65535; if (duty_ns != null) this.d = duty_ns * 1e-9 * this.f; this.apply(); return null; }
    freq(f) { if (f === undefined) return Math.round(this.f); if (f < 1 || f > 40e6) throw E('ValueError', 'frequency out of range'); this.f = f; this.apply(); return null; }
    duty(d) { if (d === undefined) return Math.round(this.d * 1023); this.d = Math.max(0, Math.min(1023, d)) / 1023; this.apply(); return null; }
    duty_u16(d) { if (d === undefined) return Math.round(this.d * 65535); this.d = Math.max(0, Math.min(65535, d)) / 65535; this.apply(); return null; }
    duty_ns(ns) { if (ns === undefined) return Math.round(this.d / this.f * 1e9); this.d = ns * 1e-9 * this.f; this.apply(); return null; }
    deinit() { const p = M.pin(this.g); p.pwm = null; p.tone = 0; p.servo = null; M.write(this.g, 0); return null; }
    __repr__() { return `PWM(Pin(${this.g}), freq=${Math.round(this.f)}, duty_u16=${Math.round(this.d * 65535)})`; }
  }
  pyClass(PWM, ['pin', 'freq', 'duty', 'duty_u16', 'duty_ns']);
  PWM.prototype.init.$k = ['freq', 'duty', 'duty_u16', 'duty_ns'];

  // ADC. ESP32 inputs read 0-4095 over a range set by atten(): the
  // default 0 dB range tops out near 1 V, 11 dB reaches about 3.3 V.
  const ATT = [1.0, 1.34, 2.0, 3.3];
  class ADC {
    constructor(pin, atten) {
      if (rp2 && typeof pin === 'number' && pin <= 4) this.g = pin === 4 ? 'temp' : 26 + pin;
      else if (fam === 'esp8266' && pin === 0) this.g = spec.consts && spec.consts.A0 != null ? spec.consts.A0 : 17;
      else this.g = pin instanceof Pin ? pin.g : pinId(pin);
      if (this.g !== 'temp' && spec.adc && !spec.adc.includes(this.g)) throw E('ValueError', 'invalid Pin for ADC');
      this.att = atten != null ? atten : 0; this.bits = 12; this.warned = false;
    }
    volts() {
      if (this.g === 'temp') return 0.706 - (24 - 27) * 0.001721;    // RP2040 sensor near 24 °C
      const v = M.readVolts(this.g);
      return v == null ? Math.random() * 0.05 : Math.max(0, v);
    }
    range() { return fam === 'esp32' ? ATT[this.att] : spec.vcc; }
    frac() {
      const fs = this.range(), v = this.volts();
      if (fam === 'esp32' && v > fs * 1.02 && this.att < 3 && !this.warned) { this.warned = true; M.out('warn', `ADC on GPIO ${this.g} is at its maximum: the input is above ${fs} V. Call adc.atten(ADC.ATTN_11DB) for the 0–3.3 V range.`); }
      return Math.min(1, v / fs);
    }
    read() { return fam === 'esp8266' ? Math.round(this.frac() * 1024) : Math.round(this.frac() * ((1 << this.bits) - 1)); }
    read_u16() { return Math.round(this.frac() * 65535); }
    read_uv() { return Math.round(Math.min(this.volts(), this.range()) * 1e6); }
    atten(a) { this.att = Math.max(0, Math.min(3, a | 0)); return null; }
    width(w) { this.bits = 9 + Math.max(0, Math.min(3, w | 0)); return null; }
    init(atten) { if (atten != null) this.atten(atten); return null; }
  }
  Object.assign(ADC, { ATTN_0DB: 0, ATTN_2_5DB: 1, ATTN_6DB: 2, ATTN_11DB: 3, WIDTH_9BIT: 0, WIDTH_10BIT: 1, WIDTH_11BIT: 2, WIDTH_12BIT: 3, CORE_TEMP: 4 });
  pyClass(ADC, ['pin', 'atten']);
  ADC.prototype.init.$k = ['atten'];

  class DAC {
    constructor(pin) { this.g = pin instanceof Pin ? pin.g : pinId(pin); }
    write(v) { api.dacWrite(this.g, v); return null; }
  }
  pyClass(DAC, ['pin']);

  // I²C: the bus pins are remembered per object and selected before each
  // transfer, so the board's devices on those pins answer.
  const addrOf = Pd => (Pd.def.props && Pd.def.props.addr ? parseInt(prop(Pd, 'addr'), 16) : -1);
  const I2C_DEF = rp2 ? { 0: [9, 8], 1: [7, 6] } : fam === 'esp8266' ? { 0: [5, 4], '-1': [5, 4] } : { 0: [18, 19], 1: [25, 26] };
  class I2C {
    constructor(id = 0, scl, sda, freq = 400000) {
      if (id instanceof Pin || (scl === undefined && sda === undefined && typeof id !== 'number')) { /* SoftI2C(scl, sda) positional */ }
      const d = I2C_DEF[id] || I2C_DEF[0];
      this.scl = scl != null ? pinId(scl) : d[0];
      this.sda = sda != null ? pinId(sda) : d[1];
      this.freq = freq;
    }
    use() { M.i2c = { sda: this.sda, scl: this.scl }; }
    devs() { this.use(); return sim.i2cDevices(M.B); }
    dev(a) { const Pd = this.devs().find(x => addrOf(x) === a); if (!Pd) throw E('OSError', 19); return Pd; }
    scan() { return [...new Set(this.devs().map(addrOf).filter(a => a >= 0))].sort((a, b) => a - b); }
    writeto(a, buf, stop = true) { const Pd = this.dev(a); if (Pd.def.i2cWrite) Pd.def.i2cWrite(Pd, [...buf], sim); return buf.length; }
    readfrom(a, n) { const Pd = this.dev(a); return Uint8Array.from(Pd.def.i2cRead ? Pd.def.i2cRead(Pd, n, sim) : new Array(n).fill(0)); }
    readfrom_into(a, buf) { const r = this.readfrom(a, buf.length); buf.set(r); return null; }
    writeto_mem(a, reg, buf) { const Pd = this.dev(a); if (Pd.def.i2cWrite) Pd.def.i2cWrite(Pd, [reg, ...buf], sim); return null; }
    readfrom_mem(a, reg, n) { const Pd = this.dev(a); if (Pd.def.i2cWrite) Pd.def.i2cWrite(Pd, [reg], sim); return Uint8Array.from(Pd.def.i2cRead ? Pd.def.i2cRead(Pd, n, sim) : new Array(n).fill(0)); }
    readfrom_mem_into(a, reg, buf) { buf.set(this.readfrom_mem(a, reg, buf.length)); return null; }
    init() { return null; } deinit() { return null; }
    __repr__() { return `I2C(scl=${this.scl}, sda=${this.sda}, freq=${this.freq})`; }
  }
  pyClass(I2C, ['id', 'scl', 'sda', 'freq']);
  class SoftI2C extends I2C { constructor(scl, sda, freq = 400000) { super(-1, scl, sda, freq); } }
  pyClass(SoftI2C, ['scl', 'sda', 'freq']);

  class SPI {
    constructor(id = 1, baudrate = 1000000) { this.baud = baudrate; }
    init() { return null; } deinit() { return null; }
    write() { return null; } read(n) { return new Uint8Array(n); } readinto() { return null; } write_readinto() { return null; }
  }
  SPI.$kwany = 2; pyClass(SPI, null); SPI.$kwany = 2;
  Object.assign(SPI, { MSB: 0, LSB: 1 });
  class SoftSPI extends SPI {} pyClass(SoftSPI, null); SoftSPI.$kwany = 0;

  // UART: talks to a module wired to the RX pin (GPS, HC-05), using the
  // same serial streams as the Arduino libraries.
  const UART_RX = rp2 ? { 0: 1, 1: 5 } : fam === 'esp8266' ? { 0: 3 } : { 0: 3, 1: 9, 2: 16 };
  const UART_TX = rp2 ? { 0: 0, 1: 4 } : fam === 'esp8266' ? { 0: 1 } : { 0: 1, 1: 10, 2: 17 };
  class UART {
    constructor(id, baudrate = 115200, bits, parity, stop, tx, rx, timeout) { this.id = id; this.init(baudrate, bits, parity, stop, tx, rx, timeout); }
    init(baudrate = 115200, bits, parity, stop, tx, rx, timeout) {
      this.baud = baudrate;
      this.rx = rx != null ? pinId(rx) : UART_RX[this.id]; this.tx = tx != null ? pinId(tx) : UART_TX[this.id];
      this.s = new api.SoftwareSerial(this.rx, this.tx); this.s.begin(baudrate);
      this.console = !this.s.dev && this.id === 0;
      return null;
    }
    buf() { if (this.console) { const b = M.serialIn; M.serialIn = ''; this.s.inbuf += b; } else this.s.pull(); return this.s.inbuf; }
    take(n) { const b = this.buf(); const r = b.slice(0, n); this.s.inbuf = b.slice(r.length); return P.bytesLit(r); }
    any() { return this.buf().length; }
    read(n) { const b = this.buf(); if (!b.length) return null; return this.take(n == null ? b.length : n); }
    readline() { const b = this.buf(); const i = b.indexOf('\n'); if (i < 0) return null; return this.take(i + 1); }
    readinto(buf, n) { const b = this.buf(); if (!b.length) return null; const r = this.take(Math.min(n || buf.length, buf.length)); buf.set(r); return r.length; }
    write(data) { const s = data instanceof Uint8Array ? String.fromCharCode(...data) : String(data); if (this.console) M.out('serial', s); else this.s.out(s); return s.length; }
    flush() { return null; } deinit() { return null; } sendbreak() { return null; }
    __repr__() { return `UART(${this.id}, baudrate=${this.baud}, tx=${this.tx}, rx=${this.rx})`; }
  }
  pyClass(UART, ['id', 'baudrate', 'bits', 'parity', 'stop', 'tx', 'rx', 'timeout']);
  UART.prototype.init.$k = ['baudrate', 'bits', 'parity', 'stop', 'tx', 'rx', 'timeout'];

  // Timer: callbacks run between program steps, like hardware timer ISRs.
  class Timer {
    constructor(id = -1, mode, period, freq, callback) { this.id = id; this.tok = 0; if (callback) this.init(mode, period, freq, callback); }
    init(mode = 1, period = -1, freq = -1, callback = null) {
      const tok = ++this.tok;
      const per = freq > 0 ? 1 / freq : period > 0 ? period / 1000 : 1;
      let at = M.codeT + per;
      const tick = () => {
        if (this.tok !== tok) return;
        M.runSync(P.cb(callback, [this]));
        if (mode === 1 && this.tok === tok && M.running) { at += per; M.timers.push({ at, fn: tick }); }
      };
      M.timers.push({ at, fn: tick });
      return null;
    }
    deinit() { this.tok++; return null; }
    value() { return 0; }
  }
  Object.assign(Timer, { ONE_SHOT: 0, PERIODIC: 1 });
  pyClass(Timer, ['id', 'mode', 'period', 'freq', 'callback']);
  Timer.prototype.init.$k = ['mode', 'period', 'freq', 'callback'];

  const clk = pyClock(c);
  class RTC {
    constructor() {}
    // (year, month, day, weekday, hours, minutes, seconds, subseconds)
    datetime(t) {
      if (t === undefined) { const l = pyLocaltime(clk.now()); return pyTup([l[0], l[1], l[2], l[6], l[3], l[4], l[5], 0]); }
      clk.set(pyMktime([t[0], t[1], t[2], t[4] || 0, t[5] || 0, t[6] || 0])); return null;
    }
    init(t) { return this.datetime(t); }
    memory() { return new Uint8Array(0); }
  }
  pyClass(RTC, []);

  // Watchdog: if feed() isn't called in time, the board resets.
  class WDT {
    constructor(id = 0, timeout = 5000) {
      this.ms = timeout; this.fed = M.codeT;
      const check = () => {
        if (!M.running) return;
        if (M.codeT - this.fed > this.ms / 1000) { M.out('serial', '\r\nE (watchdog) Task watchdog got triggered. Resetting.\r\n'); M.reset(); return; }
        M.timers.push({ at: this.fed + this.ms / 1000 + 0.001, fn: check });
      };
      M.timers.push({ at: this.fed + this.ms / 1000 + 0.001, fn: check });
    }
    feed() { this.fed = M.codeT; return null; }
  }
  pyClass(WDT, ['id', 'timeout']);

  class TouchPad {
    constructor(pin) { this.g = pin instanceof Pin ? pin.g : pinId(pin); if (spec.touch && spec.touch[this.g] == null) throw E('ValueError', 'Touch pad error'); }
    read() { return api.touchRead(this.g) * 5; }      // MicroPython's raw counts run higher than Arduino's
    config() { return null; }
  }
  pyClass(TouchPad, ['pin']);

  return {
    Pin, Signal, PWM, ADC, DAC, I2C, SoftI2C, SPI, SoftSPI, UART, Timer, RTC, WDT, TouchPad,
    freq: pyKw(f => (f === undefined ? (rp2 ? 125000000 : fam === 'esp8266' ? 80000000 : 160000000) : null), ['hz']),
    reset() { M.out('serial', '\r\n'); M.timers.push({ at: M.codeT, fn: () => M.reset() }); },
    soft_reset() { M.timers.push({ at: M.codeT, fn: () => M.reset() }); },
    reset_cause: () => (M.pyWake === 'deepsleep' ? 4 : 1),
    unique_id: () => Uint8Array.from([0x24, 0xa1, 0x60, 0x00, 0x00, 0x01]),
    // Deep sleep: outputs switch off, then the board restarts from the top.
    *deepsleep(ms = 0) { M.pins = {}; sim.dirty = true; M.out('serial', `\r\n[ESPSIM] deep sleep for ${ms} ms\r\n`); yield ['d', ms > 0 ? ms / 1000 : 1e9]; M.pyWake = 'deepsleep'; M.reset(); yield ['d', 0]; },
    *lightsleep(ms = 0) { yield ['d', ms / 1000]; },
    *idle() { yield ['d', 0.001]; },
    *time_pulse_us(pin, level, timeout = 1000000) {
      const g = pin instanceof Pin ? pin.g : pinId(pin);
      const r = yield* api.pulseIn(g, level, timeout);
      return r === 0 ? -2 : r;
    },
    disable_irq: () => 0, enable_irq: () => null,
    bitstream: () => null,
    PWRON_RESET: 1, HARD_RESET: 2, WDT_RESET: 3, DEEPSLEEP_RESET: 4, SOFT_RESET: 5
  };
};

/* ---------------- neopixel ---------------- */
PY_MODULES.neopixel = c => {
  const { api, pyTup, E } = c;
  const machine = c.P.imp('machine');
  class NeoPixel {
    constructor(pin, n, bpp = 3, timing = 1) {
      this.g = pin instanceof machine.Pin ? pin.g : c.pinId(pin);
      this.n = n; this.bpp = bpp;
      this.px = Array.from({ length: n }, () => new Array(bpp).fill(0));
      this.np = new api.Adafruit_NeoPixel(n, this.g); this.np.begin();
    }
    idx(i) { if (i < 0) i += this.n; if (i < 0 || i >= this.n) throw E('IndexError', 'index out of range'); return i; }
    __setitem__(i, v) { const a = c.arr(v); if (a.length < 3) throw E('ValueError', 'expected an (r, g, b) tuple'); this.px[this.idx(i)] = a.slice(0, this.bpp).map(x => Math.max(0, Math.min(255, Math.round(+x)))); }
    __getitem__(i) { return pyTup(this.px[this.idx(i)].slice()); }
    __len__() { return this.n; }
    fill(v) { const a = c.arr(v).map(x => Math.round(+x)); for (let i = 0; i < this.n; i++) this.px[i] = a.slice(0, this.bpp); return null; }
    write() { this.px.forEach((p, i) => this.np.setPixelColor(i, p[0], p[1], p[2])); this.np.show(); return null; }
  }
  pyClass(NeoPixel, ['pin', 'n', 'bpp', 'timing']);
  return { NeoPixel };
};

/* ---------------- dht ---------------- */
PY_MODULES.dht = c => {
  const { api, E, F, M } = c;
  const machine = c.P.imp('machine');
  const make = model => {
    class D {
      constructor(pin) { this.g = pin instanceof machine.Pin ? pin.g : c.pinId(pin); this.d = new api.DHT(this.g, model); this.t = null; this.h = null; }
      // measure() takes a few ms on the wire; no answer -> ETIMEDOUT, as on a board.
      *measure() {
        yield ['d', 0.005];
        const Pd = this.d.sensor();
        if (!Pd) throw E('OSError', 110);
        const t = Pd.st.t ?? 24, h = Pd.st.h ?? 55;
        if (model === 11) { this.t = Math.round(Math.max(0, Math.min(50, t))); this.h = Math.round(Math.max(20, Math.min(90, h))); }
        else { this.t = F(Math.round(t * 10) / 10); this.h = F(Math.round(h * 10) / 10); }
        return null;
      }
      temperature() { if (this.t == null) throw E('OSError', 'call measure() first'); return this.t; }
      humidity() { if (this.h == null) throw E('OSError', 'call measure() first'); return this.h; }
    }
    Object.defineProperty(D, 'name', { value: 'DHT' + model });
    return pyClass(D, ['pin']);
  };
  return { DHT11: make(11), DHT22: make(22), DHTBase: null };
};

/* ---------------- framebuf + ssd1306 ---------------- */
// A 1-bit frame buffer with the framebuf drawing methods. MicroPython's
// built-in font is 8x8; the glyphs here are ESPSIM's 5x7 set in 8x8 cells.
function pyFrameBuffer(w, h) {
  return class FrameBufferBase {
    constructor(buf, width = w, height = h) { this.w = width; this.h = height; this.pix = new Uint8Array(this.w * this.h); }
    _px(x, y, c) { x = Math.floor(x); y = Math.floor(y); if (x < 0 || y < 0 || x >= this.w || y >= this.h) return; this.pix[y * this.w + x] = c ? 1 : 0; }
    fill(c) { this.pix.fill(c ? 1 : 0); return null; }
    pixel(x, y, c) { if (c === undefined) return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.pix[y * this.w + x] : 0; this._px(x, y, c); return null; }
    hline(x, y, l, c) { for (let i = 0; i < l; i++) this._px(x + i, y, c); return null; }
    vline(x, y, l, c) { for (let i = 0; i < l; i++) this._px(x, y + i, c); return null; }
    line(x0, y0, x1, y1, c) {
      x0 |= 0; y0 |= 0; x1 |= 0; y1 |= 0;
      const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
      let err = dx + dy;
      for (let n = 0; n < 2000; n++) { this._px(x0, y0, c); if (x0 === x1 && y0 === y1) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; } }
      return null;
    }
    rect(x, y, w2, h2, c, f = false) { if (f) return this.fill_rect(x, y, w2, h2, c); this.hline(x, y, w2, c); this.hline(x, y + h2 - 1, w2, c); this.vline(x, y, h2, c); this.vline(x + w2 - 1, y, h2, c); return null; }
    fill_rect(x, y, w2, h2, c) { for (let j = 0; j < h2; j++) this.hline(x, y + j, w2, c); return null; }
    ellipse(x, y, xr, yr, c, f = false) {
      for (let j = -yr; j <= yr; j++) for (let i = -xr; i <= xr; i++) {
        const d = (i * i) / Math.max(1, xr * xr) + (j * j) / Math.max(1, yr * yr);
        if (f ? d <= 1 : d <= 1 && d > 1 - 2.2 / Math.max(xr, yr, 1)) this._px(x + i, y + j, c);
      }
      return null;
    }
    text(s, x, y, c = 1) {
      s = String(s);
      for (let k = 0; k < s.length; k++) {
        const rows = glyphRows(s.charCodeAt(k) === 0xb0 ? 247 : s.charCodeAt(k));
        for (let r = 0; r < 7; r++) for (let col = 0; col < 5; col++) if ((rows[r] >> (4 - col)) & 1) this._px(x + k * 8 + col + 1, y + r, c);
      }
      return null;
    }
    scroll(dx, dy) {
      const old = this.pix.slice();
      for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) { const sx = x - dx, sy = y - dy; if (sx >= 0 && sy >= 0 && sx < this.w && sy < this.h) this.pix[y * this.w + x] = old[sy * this.w + sx]; }
      return null;
    }
    blit(fb, x, y, key = -1) {
      for (let j = 0; j < fb.h; j++) for (let i = 0; i < fb.w; i++) { const v = fb.pix[j * fb.w + i]; if (v !== key) this._px(x + i, y + j, v); }
      return null;
    }
  };
}
PY_MODULES.framebuf = c => {
  const Base = pyFrameBuffer(0, 0);
  // FrameBuffer(buffer, w, h, format): loads the bits from the bytearray.
  class FrameBuffer extends Base {
    constructor(buf, w, h, format = 0) {
      super(buf, w, h);
      if (buf && buf.length) {
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          let bit = 0;
          if (format === 0) bit = (buf[(y >> 3) * w + x] >> (y & 7)) & 1;                // MONO_VLSB
          else if (format === 3 || format === 4) { const bw = (w + 7) >> 3; const b = buf[y * bw + (x >> 3)]; bit = format === 3 ? (b >> (7 - (x & 7))) & 1 : (b >> (x & 7)) & 1; } // MONO_HLSB / HMSB
          this.pix[y * w + x] = bit;
        }
      }
    }
  }
  pyClass(FrameBuffer, ['buffer', 'width', 'height', 'format']);
  return { FrameBuffer, MONO_VLSB: 0, MONO_HLSB: 3, MONO_HMSB: 4, RGB565: 1, GS2_HMSB: 5, GS4_HMSB: 2, GS8: 6 };
};
PY_MODULES.ssd1306 = c => {
  const { api, E, M } = c;
  const Base = pyFrameBuffer(128, 64);
  class SSD1306 extends Base {
    show() {
      const o = this.o;
      o.buf.fill(0);
      for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) if (this.pix[y * this.w + x]) o.buf[y * 128 + x] = 1;
      if (this.i2c) this.i2c.use();
      o.display();
      return null;
    }
    invert(i) { this.o.invertDisplay(i); return null; }
    contrast(v) { return null; } rotate(r) { return null; }
    poweroff() { this.saved = this.pix.slice(); this.pix.fill(0); this.show(); this.pix = this.saved; return null; }
    poweron() { this.show(); return null; }
  }
  // SSD1306_I2C(width, height, i2c, addr=0x3c): the constructor talks to
  // the display, so a missing or mis-wired screen raises ENODEV here.
  class SSD1306_I2C extends SSD1306 {
    constructor(width, height, i2c, addr = 0x3c, external_vcc = false) {
      super(null, width, height);
      this.i2c = i2c; this.addr = addr;
      this.o = new api.Adafruit_SSD1306(width, height);
      if (i2c && i2c.use) i2c.use();
      if (!this.o.begin(2, addr)) throw E('OSError', 19);
      this.show();
    }
  }
  pyClass(SSD1306_I2C, ['width', 'height', 'i2c', 'addr', 'external_vcc']);
  class SSD1306_SPI extends SSD1306 {
    constructor(width, height, spi, dc, res, cs) { super(null, width, height); this.o = new api.Adafruit_SSD1306(width, height); this.o.begin(2, 0x3c); }
  }
  pyClass(SSD1306_SPI, ['width', 'height', 'spi', 'dc', 'res', 'cs']);
  return { SSD1306_I2C, SSD1306_SPI };
};

/* ---------------- onewire + ds18x20 ---------------- */
PY_MODULES.onewire = c => {
  const { api, P } = c;
  const machine = P.imp('machine');
  class OneWire {
    constructor(pin) { this.g = pin instanceof machine.Pin ? pin.g : c.pinId(pin); this.ow = new api.OneWire(this.g); this.dt = new api.DallasTemperature(this.ow); }
    // Sensors that answer: wired to the pin, powered, with the pull-up.
    bus() { return this.dt.bus(); }
    rom(Pd) { let h = 0; for (const ch of String(Pd.id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return Uint8Array.from([0x28, h & 255, (h >> 8) & 255, (h >> 16) & 255, (h >> 24) & 255, 0x01, 0x00, (h * 7) & 255]); }
    scan() { return this.bus().map(Pd => this.rom(Pd)); }
    reset() { return this.bus().length > 0; }
  }
  pyClass(OneWire, ['pin']);
  class OneWireError extends Error {}
  return { OneWire, OneWireError };
};
PY_MODULES.ds18x20 = c => {
  const { E, F, M } = c;
  class DS18X20 {
    constructor(ow) { this.ow = ow; this.res = 12; this.conv = -1; }
    scan() { return this.ow.scan(); }
    convert_temp() { this.conv = M.codeT; return null; }
    // Before the first conversion the sensor reports its power-on value, 85 °C.
    read_temp(rom) {
      const list = this.ow.bus();
      const Pd = list.find(x => this.ow.rom(x).every((b, i) => b === rom[i]));
      if (!Pd) throw E('Exception', 'CRC error');
      if (this.conv < 0) return F(85);
      const q = 1 / (1 << (this.res - 8));
      return F(Math.round((Pd.st.t ?? 22) / q) * q);
    }
    resolution(bits) { if (bits === undefined) return this.res; this.res = Math.max(9, Math.min(12, bits)); return null; }
  }
  pyClass(DS18X20, ['onewire']);
  return { DS18X20 };
};

/* ---------------- network + socket (simulated Wi-Fi) ---------------- */
PY_MODULES.network = c => {
  if (!c.spec.wifi) return null;
  const { api, M, E, pyTup, P } = c;
  class WLAN {
    constructor(iface = 0) { this.i = iface; this.act = false; this.essid = c.fam === 'esp8266' ? 'MicroPython-' + '0a1b2c' : 'ESP_0A1B2C'; this.pw = ''; }
    active(a) { if (a === undefined) return this.act; this.act = c.$t(a); if (this.i === 1 && this.act) api.WiFi.softAP(this.essid); return null; }
    connect(ssid, key) {
      if (!this.act) throw E('OSError', 'Wifi Not Started');
      if (ssid == null) throw E('OSError', 'Wifi Invalid Argument');
      api.WiFi.begin(ssid, key); return null;
    }
    disconnect() { api.WiFi.disconnect(); return null; }
    isconnected() { return this.act && M.wifi.status === 3; }
    status(p) {
      if (p === 'rssi') return -52;
      const s = M.wifi.status;
      return s === 3 ? 1010 : s === 'connecting' ? 1001 : 1000;
    }
    ifconfig(cfg) {
      if (cfg !== undefined) return null;
      if (this.i === 1) return pyTup(['192.168.4.1', '255.255.255.0', '192.168.4.1', '0.0.0.0']);
      return M.wifi.status === 3 ? pyTup(['192.168.4.20', '255.255.255.0', '192.168.4.1', '192.168.4.1']) : pyTup(['0.0.0.0', '0.0.0.0', '0.0.0.0', '0.0.0.0']);
    }
    // config('mac') / config(essid='name', password='...')
    config(key, kw) {
      if (key != null) {
        switch (key) {
          case 'mac': return Uint8Array.from([0x24, 0xa1, 0x60, 0x0a, 0x1b, 0x2c]);
          case 'essid': case 'ssid': return this.i === 1 ? this.essid : M.wifi.ssid;
          case 'hostname': case 'dhcp_hostname': return 'espsim';
          case 'channel': return 6;
          case 'txpower': return 20;
        }
        throw E('ValueError', 'unknown config param');
      }
      if (kw.essid != null || kw.ssid != null) this.essid = kw.essid ?? kw.ssid;
      if (kw.password != null) this.pw = kw.password;
      if (this.i === 1 && this.act) api.WiFi.softAP(this.essid);
      return null;
    }
    scan() { return api.WiFi._nets.map((n, i) => pyTup([P.bytesLit(n), Uint8Array.from([0x5c, 0x62, 0x8b, 0x10, 0x20, i]), 6 + i * 5, [-48, -67][i], 3, false])); }
    __repr__() { return `<WLAN ${this.i ? 'AP' : 'STA'}>`; }
  }
  WLAN.prototype.config.$kwany = 1;
  pyClass(WLAN, ['interface_id']);
  Object.assign(WLAN, { IF_STA: 0, IF_AP: 1, PM_NONE: 0, PM_PERFORMANCE: 1, PM_POWERSAVE: 2 });
  return {
    WLAN, STA_IF: 0, AP_IF: 1,
    STAT_IDLE: 1000, STAT_CONNECTING: 1001, STAT_GOT_IP: 1010, STAT_WRONG_PASSWORD: 202, STAT_NO_AP_FOUND: 201, STAT_CONNECT_FAIL: 203,
    AUTH_OPEN: 0, AUTH_WEP: 1, AUTH_WPA_PSK: 2, AUTH_WPA2_PSK: 3, AUTH_WPA_WPA2_PSK: 4,
    hostname: n => (n === undefined ? 'espsim' : null),
    country: n => (n === undefined ? 'XX' : null)
  };
};
// socket: a listening socket receives the pages opened in ESPSIM's
// Browser tab. Nothing reaches the real network.
PY_MODULES.socket = c => {
  if (!c.spec.wifi) return null;
  const { M, E, P, pyTup } = c;
  const toStr = d => (d instanceof Uint8Array ? String.fromCharCode(...d) : String(d));
  const enc = s => encodeURIComponent(s).replace(/%20/g, '+');
  // One browser request, seen as a TCP connection.
  class Conn {
    constructor(req) {
      this.req = req; this.out = ''; this.closed = false; this.pos = 0;
      const q = Object.entries(req.args || {}).map(([k, v]) => enc(k) + '=' + enc(v)).join('&');
      const isGet = (req.method || 'GET') === 'GET';
      let t = `${req.method || 'GET'} ${req.path}${isGet && q ? '?' + q : ''} HTTP/1.1\r\nHost: 192.168.4.20\r\nUser-Agent: ESPSIM-Browser\r\nAccept: text/html\r\nConnection: close\r\n`;
      if (!isGet) t += `Content-Type: application/x-www-form-urlencoded\r\nContent-Length: ${q.length}\r\n`;
      this.raw = t + '\r\n' + (isGet ? '' : q);
    }
    recv(n = 1024) { const r = this.raw.slice(this.pos, this.pos + n); this.pos += r.length; return P.bytesLit(r); }
    readline() { let i = this.raw.indexOf('\n', this.pos); i = i < 0 ? this.raw.length : i + 1; const r = this.raw.slice(this.pos, i); this.pos = i; return P.bytesLit(r); }
    send(d) { const s = toStr(d); this.out += s; return s.length; }
    sendall(d) { this.send(d); return null; }
    write(d) { return this.send(d); }
    makefile() { return this; }
    settimeout() { return null; } setblocking() { return null; } setsockopt() { return null; }
    // close() hands the reply to the Browser tab: a full HTTP response
    // ("HTTP/1.1 200 OK", headers, blank line, body) or just a body.
    close() {
      if (this.closed) return null;
      this.closed = true;
      let code = 200, type = 'text/html', body = this.out;
      const headers = {};
      const m = /^HTTP\/1\.[01]\s+(\d+)[^\n]*\n/.exec(this.out);
      if (m) {
        code = +m[1];
        const split = this.out.search(/\r?\n\r?\n/);
        const head = split < 0 ? this.out : this.out.slice(0, split);
        body = split < 0 ? '' : this.out.slice(split).replace(/^\r?\n\r?\n/, '');
        for (const line of head.split(/\r?\n/).slice(1)) { const i = line.indexOf(':'); if (i > 0) headers[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
        const ct = Object.keys(headers).find(k => /^content-type$/i.test(k));
        type = ct ? headers[ct] : 'text/html';
        const loc = Object.keys(headers).find(k => /^location$/i.test(k));
        if (loc) headers.Location = headers[loc];
      }
      M.out('http', { id: this.req.id, code, type, body, headers });
      return null;
    }
    __enter__() { return this; } __exit__() { this.close(); }
  }
  class Sock {
    constructor(af = 2, type = 1, proto = 0) { this.timeout = null; this.block = true; this.listening = false; }
    setsockopt() { return null; }
    bind(addr) { this.port = c.arr(addr)[1]; return null; }
    listen(n) { this.listening = true; M.server = this; M.out('server', { port: this.port || 80 }); return null; }
    settimeout(t) { this.timeout = t; this.block = t !== 0; return null; }
    setblocking(b) { this.block = !!b; this.timeout = b ? null : 0; return null; }
    *accept() {
      if (!this.listening) throw E('OSError', 22);
      const t0 = M.codeT;
      for (;;) {
        while (M.httpQueue.length) {
          const req = M.httpQueue.shift();
          if (M.wifi.status !== 3) { M.out('http', { id: req.id, code: 0, body: 'The board is not connected to Wi-Fi (connect with network.WLAN first).' }); continue; }
          return pyTup([new Conn(req), pyTup(['192.168.4.2', 50000 + (req.id % 10000)])]);
        }
        if (this.timeout === 0) throw E('OSError', 11);
        if (this.timeout != null && M.codeT - t0 >= this.timeout) throw E('OSError', 116);
        yield ['d', 0.01];
      }
    }
    connect(addr) { throw E('OSError', 113); }
    close() { if (M.server === this) M.server = null; return null; }
    fileno() { return 3; }
    __enter__() { return this; } __exit__() { this.close(); }
  }
  pyClass(Sock, ['af', 'type', 'proto']);
  Object.defineProperty(Sock, 'name', { value: 'socket' });
  return {
    socket: Sock, AF_INET: 2, AF_INET6: 10, SOCK_STREAM: 1, SOCK_DGRAM: 2, SOCK_RAW: 3, SOL_SOCKET: 1, SO_REUSEADDR: 4, IPPROTO_TCP: 6, IPPROTO_UDP: 17,
    getaddrinfo: (host, port) => [pyTup([2, 1, 0, '', pyTup([host === '' ? '0.0.0.0' : String(host), port])])]
  };
};

/* ---------------- ntptime: sets the board clock from the computer's ---------------- */
/* ---------------- urequests / requests ----------------
 * HTTP client for the same simulated network as C++ HTTPClient
 * (httpRequest in parts5.js): web_api test servers and other boards'
 * web servers (http://<board id>.local/...). */
PY_MODULES.urequests = c => {
  if (!c.spec.wifi) return null;
  const { M, E, P, sim, PyDict } = c;
  const s = v => (v instanceof Uint8Array ? String.fromCharCode(...v) : v == null ? '' : String(v));
  class Response {
    constructor(r) { this.status_code = r.code; this.reason = P.bytesLit(r.code === 200 ? 'OK' : r.code === 201 ? 'Created' : r.code === 404 ? 'Not Found' : ''); this.text = r.body; this.content = P.bytesLit(r.body); }
    json() { return P.imp('json').loads(this.text); }
    close() { return null; }
    __repr__() { return `<Response [${this.status_code}]>`; }
  }
  // request(method, url, data=None, json=None, headers={}, timeout=None)
  const request = function* (method, url, data = null, json = null, headers = null, timeout = null) {
    let body = data == null ? '' : s(data);
    if (json != null) body = P.imp('json').dumps(json);
    const job = httpRequest(sim, M, String(method).toUpperCase(), s(url), {}, body);
    const until = sim.t + (timeout == null ? 10 : +timeout);
    while (!job.done && sim.t < until) yield ['d', 0.005];
    if (!job.done) throw E('OSError', 116);
    // a host that can't be reached raises like a failed getaddrinfo/connect
    if (job.res.code < 0) throw E('OSError', job.res.code === -11 ? 116 : -2);
    return new Response(job.res);
  };
  const K = ['method', 'url', 'data', 'json', 'headers', 'timeout'];
  const m = n => pyKw(function* (url, data = null, json = null, headers = null, timeout = null) { return yield* request(n, url, data, json, headers, timeout); }, K.slice(1));
  return { request: pyKw(request, K), get: m('GET'), post: m('POST'), put: m('PUT'), patch: m('PATCH'), delete: m('DELETE'), head: m('HEAD'), Response };
};
PY_MODULES.requests = PY_MODULES.urequests;

PY_MODULES.ntptime = c => {
  if (!c.spec.wifi) return null;
  const { M, E } = c;
  const clk = pyClock(c);
  const now = () => Date.now() / 1000 - PY_EPOCH;
  return {
    host: 'pool.ntp.org', timeout: 1,
    time() { if (M.wifi.status !== 3) throw E('OSError', -202); return Math.floor(now()); },
    settime() { if (M.wifi.status !== 3) throw E('OSError', -202); clk.set(now()); return null; }
  };
};

/* ---------------- random, math, gc, sys, os, micropython ---------------- */
PY_MODULES.random = c => {
  const { E, F, P } = c;
  let seed = null;
  const rnd = () => Math.random();
  return {
    random: () => F(rnd()),
    getrandbits: n => Math.floor(rnd() * 2 ** Math.min(32, n)),
    randint: (a, b) => { if (b < a) throw E('ValueError', 'empty range for randint'); return a + Math.floor(rnd() * (b - a + 1)); },
    randrange: (a, b, s = 1) => { if (b === undefined) { b = a; a = 0; } const n = Math.ceil((b - a) / s); if (n <= 0) throw E('ValueError', 'empty range for randrange'); return a + s * Math.floor(rnd() * n); },
    uniform: (a, b) => F(a + rnd() * (b - a)),
    choice: s => { const a = c.arr(s); if (!a.length) throw E('IndexError', 'empty sequence'); return a[Math.floor(rnd() * a.length)]; },
    shuffle: l => { for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return null; },
    seed: s => { seed = s; return null; }
  };
};
PY_MODULES.math = c => {
  const { F, E } = c;
  const f1 = fn => x => { const r = fn(x); if (Number.isNaN(r) && !Number.isNaN(x)) throw E('ValueError', 'math domain error'); return F(r); };
  return {
    pi: Math.PI, e: Math.E, tau: 2 * Math.PI, inf: Infinity, nan: NaN,
    sqrt: f1(Math.sqrt), sin: f1(Math.sin), cos: f1(Math.cos), tan: f1(Math.tan), asin: f1(Math.asin), acos: f1(Math.acos), atan: f1(Math.atan),
    sinh: f1(Math.sinh), cosh: f1(Math.cosh), tanh: f1(Math.tanh), exp: f1(Math.exp), expm1: f1(Math.expm1), log10: f1(Math.log10), log2: f1(Math.log2),
    atan2: (y, x) => F(Math.atan2(y, x)), hypot: (...a) => F(Math.hypot(...a)), pow: (a, b) => F(Math.pow(a, b)),
    log: (x, b) => { if (x <= 0) throw E('ValueError', 'math domain error'); return F(b === undefined ? Math.log(x) : Math.log(x) / Math.log(b)); },
    fabs: x => F(Math.abs(x)), floor: x => Math.floor(x), ceil: x => Math.ceil(x), trunc: x => Math.trunc(x),
    radians: x => F(x * Math.PI / 180), degrees: x => F(x * 180 / Math.PI),
    isnan: x => Number.isNaN(+x), isinf: x => Math.abs(x) === Infinity, isfinite: x => Number.isFinite(+x),
    copysign: (a, b) => F(Math.sign(b) * Math.abs(a) || (Object.is(b, -0) ? -Math.abs(a) : Math.abs(a))),
    fmod: (a, b) => F(a % b), modf: x => c.pyTup([F(x % 1), F(Math.trunc(x))]),
    gcd: (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; },
    frexp: x => { if (x === 0) return c.pyTup([F(0), 0]); const e = Math.floor(Math.log2(Math.abs(x))) + 1; return c.pyTup([F(x / 2 ** e), e]); },
    ldexp: (x, i) => F(x * 2 ** i), factorial: n => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; }
  };
};
PY_MODULES.gc = () => ({ collect: () => null, enable: () => null, disable: () => null, mem_free: () => 112000 + Math.floor(Math.random() * 4000), mem_alloc: () => 9800, threshold: () => -1, isenabled: () => true });
PY_MODULES.micropython = c => ({
  const: x => x, opt_level: () => 0, alloc_emergency_exception_buf: () => null, heap_lock: () => 0, heap_unlock: () => 0, kbd_intr: () => null,
  mem_info: () => { c.M.out('serial', 'stack: 736 out of 15360\r\nGC: total: 121088, used: 9800, free: 111288\r\n'); return null; },
  qstr_info: () => null, stack_use: () => 736,
  native: f => f, viper: f => f, asm_thumb: () => { throw c.E('NotImplementedError', 'inline assembler is not available in ESPSIM'); },
  schedule: (f, arg) => { c.M.timers.push({ at: c.M.codeT, fn: () => c.P.callback(f, [arg]) }); return null; }
});
PY_MODULES.sys = c => {
  const { M, E, pyTup, P } = c;
  return {
    *exit(code) { throw E('SystemExit', code ?? 0); },
    platform: c.fam === 'rp2' ? 'rp2' : c.fam,
    version: '3.4.0; MicroPython v1.24.1 (ESPSIM)',
    version_info: pyTup([3, 4, 0]),
    implementation: { name: 'micropython', version: pyTup([1, 24, 1, '']), _machine: M.B.def.name, __repr__: () => "(name='micropython', version=(1, 24, 1, ''))" },
    maxsize: 2147483647, byteorder: 'little', argv: [], path: ['', '.frozen', '/lib'], modules: new PyDict(),
    stdout: { write: s => { M.out('serial', String(s).replace(/\r?\n/g, '\r\n')); return String(s).length; } },
    stdin: { read: () => '', readline: () => '' },
    print_exception: e => { M.out('serial', `Traceback (most recent call last):\r\n  File "main.py", line ${(e && e.$err && e.$err.line) || P.ln}\r\n${e && e.$err ? e.$err.message : P.str(e)}\r\n`); return null; }
  };
};
PY_MODULES.os = c => {
  const { P, pyTup, E } = c;
  const files = () => P.fs.store();
  const uname = { sysname: c.fam, nodename: c.fam, release: '1.24.1', version: 'v1.24.1 on ESPSIM', machine: c.M.B.def.name };
  uname.__repr__ = () => `(sysname='${uname.sysname}', nodename='${uname.nodename}', release='1.24.1', version='v1.24.1 on ESPSIM', machine='${uname.machine}')`;
  return {
    listdir: () => Object.keys(files()).sort(),
    remove: n => { if (!(n in files())) throw E('OSError', 2); delete files()[n]; P.fs.save(); return null; },
    rename: (a, b) => { const f = files(); if (!(a in f)) throw E('OSError', 2); f[b] = f[a]; delete f[a]; P.fs.save(); return null; },
    stat: n => { const f = files(); if (!(n in f)) throw E('OSError', 2); return pyTup([32768, 0, 0, 0, 0, 0, f[n].length, 0, 0, 0]); },
    mkdir: () => null, rmdir: () => null, chdir: () => null, getcwd: () => '/',
    uname: () => uname, urandom: n => Uint8Array.from({ length: n }, () => Math.floor(Math.random() * 256)),
    statvfs: () => pyTup([4096, 4096, 512, 480, 480, 0, 0, 0, 0, 255]),
    sep: '/'
  };
};
PY_MODULES.json = c => {
  const { P, E, F } = c;
  const dump = v => {
    if (v == null) return 'null';
    if (v === true) return 'true'; if (v === false) return 'false';
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : P.repr(v);
    if (v instanceof PyFloat) return P.repr(v);
    if (typeof v === 'string') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(dump).join(', ') + ']';
    if (v instanceof PyDict) return '{' + v.keys().map(k => JSON.stringify(String(k)) + ': ' + dump(v.get(k))).join(', ') + '}';
    throw E('TypeError', `can't serialize ${P.tname(v)}`);
  };
  const load = x => {
    if (Array.isArray(x)) return x.map(load);
    if (x && typeof x === 'object') { const d = new PyDict(); for (const k of Object.keys(x)) d.set(k, load(x[k])); return d; }
    return x;
  };
  return {
    dumps: v => dump(v),
    loads: s => { try { return load(JSON.parse(s instanceof Uint8Array ? new TextDecoder().decode(s) : String(s))); } catch (e) { throw E('ValueError', 'syntax error in JSON'); } },
    dump: (v, f) => { f.write(dump(v)); return null; },
    load: f => load(JSON.parse(String(f.read())))
  };
};
PY_MODULES.binascii = c => ({
  hexlify: (b, sep) => c.P.bytesLit([...b].map(x => x.toString(16).padStart(2, '0')).join(sep == null ? '' : (sep instanceof Uint8Array ? String.fromCharCode(...sep) : String(sep)))),
  unhexlify: s => { const t = s instanceof Uint8Array ? String.fromCharCode(...s) : String(s); return Uint8Array.from(t.match(/../g) || [], h => parseInt(h, 16)); },
  b2a_base64: b => c.P.bytesLit(btoa(String.fromCharCode(...b)) + '\n'),
  a2b_base64: s => c.P.bytesLit(atob(s instanceof Uint8Array ? String.fromCharCode(...s) : String(s)))
});
PY_MODULES.esp = c => ({ osdebug: () => null, flash_size: () => 4194304, flash_id: () => 0x1640ef, check_fw: () => true, sleep_type: () => 0, LOG_NONE: 0, LOG_ERROR: 1, LOG_INFO: 3 });
PY_MODULES.esp32 = c => (c.fam !== 'esp32' ? null : {
  // The chip's own temperature sensor, in °F, as the old API returned it.
  raw_temperature: () => Math.round(118 + Math.random() * 4),
  mcu_temperature: () => Math.round(47 + Math.random() * 3),
  wake_on_touch: () => null, wake_on_ext0: () => null, wake_on_ext1: () => null, WAKEUP_ALL_LOW: 0, WAKEUP_ANY_HIGH: 1,
  NVS: c.api.Preferences ? class { constructor(ns) { this.p = new c.api.Preferences(); this.p.begin(ns); } set_i32(k, v) { this.p.putInt(k, v); return null; } get_i32(k) { if (!this.p.isKey(k)) throw c.E('OSError', 2); return this.p.getInt(k); } set_blob(k, v) { this.p.putString(k, String.fromCharCode(...v)); return null; } get_blob(k, buf) { const s = this.p.getString(k, ''); for (let i = 0; i < s.length && i < buf.length; i++) buf[i] = s.charCodeAt(i); return s.length; } erase_key(k) { this.p.remove(k); return null; } commit() { return null; } } : null
});
PY_MODULES.rp2 = c => (c.fam !== 'rp2' ? null : { bootsel_button: () => 0, country: () => null });

/* ---------------- community driver APIs (ESPSIM's own implementations) ---------------- */
// hcsr04: HCSR04(trigger_pin, echo_pin, echo_timeout_us)
PY_MODULES.hcsr04 = c => {
  const { api, M, E, F, P } = c;
  class HCSR04 {
    constructor(trigger_pin, echo_pin, echo_timeout_us = 500000) {
      this.t = c.pinId(trigger_pin); this.e = c.pinId(echo_pin); this.to = echo_timeout_us;
      api.pinMode(this.t, 'OUTPUT'); api.pinMode(this.e, 'INPUT'); M.write(this.t, 0);
    }
    *pulse() {
      M.write(this.t, 0); yield ['d', 5e-6]; M.write(this.t, 1); yield ['d', 10e-6]; M.write(this.t, 0);
      const us = yield* api.pulseIn(this.e, 1, this.to);
      if (!us) throw E('OSError', 'Out of range');
      return us;
    }
    *distance_cm() { return F((yield* this.pulse()) / 2 / 29.1); }
    *distance_mm() { return Math.floor((yield* this.pulse()) * 100 / 582); }
  }
  pyClass(HCSR04, ['trigger_pin', 'echo_pin', 'echo_timeout_us']);
  return { HCSR04 };
};
// i2c_lcd / lcd_api: I2cLcd(i2c, addr, num_lines, num_columns)
PY_MODULES.i2c_lcd = c => {
  const { api, E } = c;
  class I2cLcd {
    constructor(i2c, i2c_addr, num_lines = 2, num_columns = 16) {
      this.i2c = i2c; this.addr = i2c_addr; this.rows = num_lines; this.cols = num_columns; this.x = 0; this.y = 0;
      i2c.use();
      this.l = new api.LiquidCrystal_I2C(i2c_addr, num_columns, num_lines);
      if (!this.l.dev()) throw E('OSError', 19);
      this.l.init(); this.l.backlight();
    }
    clear() { this.i2c.use(); this.l.clear(); this.x = this.y = 0; return null; }
    move_to(x, y) { this.x = x; this.y = y; return null; }
    putchar(ch) {
      if (ch === '\n') { this.x = 0; this.y = (this.y + 1) % this.rows; return null; }
      if (this.x >= this.cols) { this.x = 0; this.y = (this.y + 1) % this.rows; }
      this.i2c.use(); this.l.setCursor(this.x, this.y); this.l.print(ch); this.x++;
      return null;
    }
    putstr(s) { for (const ch of String(s)) this.putchar(ch); return null; }
    backlight_on() { this.l.backlight(); return null; } backlight_off() { this.l.noBacklight(); return null; }
    display_on() { this.l.backlight(); return null; } display_off() { this.l.noBacklight(); return null; }
    show_cursor() { return null; } hide_cursor() { return null; } blink_cursor_on() { return null; } blink_cursor_off() { return null; }
    custom_char(loc, map) { this.l.createChar(loc, map); return null; }
  }
  pyClass(I2cLcd, ['i2c', 'i2c_addr', 'num_lines', 'num_columns']);
  return { I2cLcd };
};
PY_MODULES.machine_i2c_lcd = PY_MODULES.i2c_lcd;
PY_MODULES.lcd_api = () => ({ LcdApi: null });

/* ---------------- umqtt.simple / umqtt.robust (MQTT) ----------------
 * MQTTClient talks to the simulator's own broker (mqttBroker in
 * parts4.js), whatever server name the program gives. Topics and
 * messages reach the callback as bytes, as on the board. */
PY_MODULES['umqtt.simple'] = c => {
  if (!c.spec.wifi) return null;
  const { M, E, P, sim } = c;
  const s = v => (v instanceof Uint8Array ? String.fromCharCode(...v) : v == null ? '' : String(v));
  class MQTTException extends Error {}
  class MQTTClient {
    constructor(client_id, server, port = 0, user = null, password = null, keepalive = 0, ssl = false, ssl_params = null) {
      this.client_id = client_id; this.server = server; this.port = port || (c.$t(ssl) ? 8883 : 1883);
      this.cb = null; this.lw = null;
      this.r = { id: s(client_id), M, subs: [], inbox: [], up: false, will: null };
    }
    set_callback(f) { this.cb = f; return null; }
    set_last_will(topic, msg, retain = false, qos = 0) { this.lw = { topic: s(topic), msg: s(msg), retain: c.$t(retain) }; return null; }
    // Without Wi-Fi the TCP connection fails: OSError EHOSTUNREACH.
    connect(clean_session = true) {
      if (M.wifi.status !== 3) throw E('OSError', 113);
      this.r.will = this.lw;
      mqttBroker(sim).connect(this.r);
      return false;
    }
    alive() {
      if (this.r.up && M.wifi.status !== 3) mqttBroker(sim).drop(this.r, false);
      if (this.r.up && !mqttBroker(sim).clients.includes(this.r)) this.r.up = false;
      if (!this.r.up) throw E('OSError', 104);       // ECONNRESET, as when the socket breaks
    }
    disconnect() { mqttBroker(sim).drop(this.r, true); return null; }
    ping() { this.alive(); return null; }
    publish(topic, msg, retain = false, qos = 0) { this.alive(); mqttBroker(sim).publish(s(topic), s(msg), c.$t(retain)); return null; }
    subscribe(topic, qos = 0) {
      if (this.cb == null) throw E('AssertionError', 'Subscribe callback is not set');
      this.alive(); mqttBroker(sim).subscribe(this.r, s(topic)); return null;
    }
    // check_msg(): handle one waiting message, if any, then return.
    *check_msg() {
      this.alive();
      const m = mqttBroker(sim).take(this.r);
      if (m && this.cb != null) yield* P.$C(this.cb, [P.bytesLit(m.topic), P.bytesLit(m.payload)], null);
      return null;
    }
    // wait_msg(): block until a message arrives and handle it.
    *wait_msg() {
      for (;;) {
        this.alive();
        const m = mqttBroker(sim).take(this.r);
        if (m) { if (this.cb != null) yield* P.$C(this.cb, [P.bytesLit(m.topic), P.bytesLit(m.payload)], null); return null; }
        yield ['d', 0.005];
      }
    }
  }
  pyClass(MQTTClient, ['client_id', 'server', 'port', 'user', 'password', 'keepalive', 'ssl', 'ssl_params']);
  MQTTClient.prototype.publish.$k = ['topic', 'msg', 'retain', 'qos'];
  MQTTClient.prototype.set_last_will.$k = ['topic', 'msg', 'retain', 'qos'];
  MQTTClient.prototype.subscribe.$k = ['topic', 'qos'];
  MQTTClient.prototype.connect.$k = ['clean_session'];
  return { MQTTClient, MQTTException };
};
// umqtt.robust: the same client, but a lost connection is re-made on the
// next call instead of raising (it retries while Wi-Fi is up).
PY_MODULES['umqtt.robust'] = c => {
  const base = c.P.imp('umqtt.simple');
  if (!base) return null;
  class MQTTClient extends base.MQTTClient {
    reconnect() { for (;;) { try { return this.connect(false); } catch (e) { if (c.M.wifi.status !== 3) throw e; } } }
    alive() { try { super.alive(); } catch (e) { const subs = this.r.subs.slice(); this.reconnect(); for (const f of subs) mqttBroker(c.sim).subscribe(this.r, f); } }
    log() { return null; }
  }
  pyClass(MQTTClient, base.MQTTClient.$k);
  return { MQTTClient, MQTTException: base.MQTTException };
};

/* ---------------- bluetooth (low-level BLE) ----------------
 * The parts of MicroPython's bluetooth.BLE that a peripheral uses:
 * active, config, irq, gap_advertise, gatts_register_services,
 * gatts_read / gatts_write / gatts_notify / gatts_indicate and
 * gap_disconnect. Events reach the irq handler like on the board:
 *   _IRQ_CENTRAL_CONNECT = 1, _IRQ_CENTRAL_DISCONNECT = 2, _IRQ_GATTS_WRITE = 3
 * The central is the "Phone (BLE app)" part. */
function pyBleFlags(f) {
  let p = 0;
  if (f & 0x0002) p |= BLE_P.READ;
  if (f & 0x0008) p |= BLE_P.WRITE;
  if (f & 0x0004) p |= BLE_P.WRITE_NR;
  if (f & 0x0010) p |= BLE_P.NOTIFY;
  if (f & 0x0020) p |= BLE_P.INDICATE;
  return p;
}
// Name from advertising data: AD structures [len, type, data…]; 0x09 / 0x08 are names.
function pyAdvName(b) {
  if (!b) return null;
  for (let i = 0; i + 1 < b.length;) {
    const len = b[i]; if (!len) break;
    if (b[i + 1] === 0x09 || b[i + 1] === 0x08) return String.fromCharCode(...b.subarray(i + 2, i + 1 + len));
    i += len + 1;
  }
  return null;
}
PY_MODULES.bluetooth = c => {
  if (!((c.spec.family === 'esp32' && c.spec.ble !== false) || c.spec.ble === true)) return null;
  const { M, E, P, sim, pyTup } = c;
  class UUID {
    constructor(v) { this.v = typeof v === 'number' ? v.toString(16).padStart(4, '0') : v instanceof Uint8Array ? [...v].reverse().map(x => x.toString(16).padStart(2, '0')).join('') : String(v).toLowerCase(); }
    __repr__() { return `UUID(${/^[0-9a-f]{4}$/.test(this.v) ? '0x' + this.v : `'${this.v}'`})`; }
    __str__() { return this.__repr__(); }
    __eq__(o) { return o instanceof UUID && o.v === this.v; }
  }
  pyClass(UUID, ['value']);
  let ble = null;
  class BLE {
    constructor() {
      if (ble) return ble;                  // BLE() is a singleton on the board
      this.on = false; this.handler = null; this.handles = new Map(); this.next = 1;
      ble = this;
    }
    srv() { return bleServer(M, sim); }
    event(ev, data) { if (this.handler != null) P.callback(this.handler, [ev, pyTup(data)]); }
    active(a) {
      if (a === undefined) return this.on;
      this.on = c.$t(a); const s = this.srv(); s.on = this.on; if (!this.on) s.adv = false;
      s.events.connect = () => this.event(1, [1, 0, Uint8Array.from([0x5a, 0x11, 0x22, 0x33, 0x44, 0x55])]);
      s.events.disconnect = () => this.event(2, [1, 0, Uint8Array.from([0x5a, 0x11, 0x22, 0x33, 0x44, 0x55])]);
      return null;
    }
    config(key, kw) {
      if (key != null) {
        if (key === 'mac') return pyTup([0, Uint8Array.from([0x24, 0xa1, 0x60, 0x0a, 0x1b, 0x2e])]);
        if (key === 'gap_name') return P.bytesLit(this.srv().name);
        if (key === 'mtu') return 23;
        if (key === 'rxbuf') return 256;
        throw E('ValueError', 'unknown config param');
      }
      if (kw.gap_name != null) this.srv().name = kw.gap_name instanceof Uint8Array ? String.fromCharCode(...kw.gap_name) : String(kw.gap_name);
      return null;
    }
    irq(handler) { this.handler = handler; return null; }
    // gap_advertise(interval_us, adv_data=None, resp_data=None, connectable=True); interval None stops
    gap_advertise(interval_us, adv_data = null, resp_data = null, connectable = true) {
      if (!this.on) throw E('OSError', 'not active');
      const s = this.srv();
      if (interval_us == null) { s.adv = false; return null; }
      const n = pyAdvName(adv_data) || pyAdvName(resp_data);
      if (n) s.name = n;
      s.adv = c.$t(connectable);
      return null;
    }
    // ((service_uuid, ((char_uuid, flags), …)), …) → ((handle, …), …)
    gatts_register_services(services) {
      if (!this.on) throw E('OSError', 'not active');
      const s = this.srv(); s.chars = []; this.handles.clear();
      const out = [];
      for (const svc of services) {
        const hs = [];
        for (const ch of svc[1]) {
          const h = this.next++;
          const r = { uuid: ch[0].v || String(ch[0]), props: pyBleFlags(ch[1]), value: '', srv: s, onRead: null, handle: h };
          r.onWrite = () => this.event(3, [1, h]);
          s.chars.push(r); this.handles.set(h, r); hs.push(h);
        }
        out.push(pyTup(hs));
      }
      return pyTup(out);
    }
    ch(h) { const r = this.handles.get(h); if (!r) throw E('OSError', 2); return r; }
    gatts_read(h) { return P.bytesLit(this.ch(h).value); }
    gatts_write(h, data, send_update = false) { const r = this.ch(h); r.value = bleBytes(data); if (c.$t(send_update)) bleNotify(r); return null; }
    gatts_notify(conn, h, data = null) { const r = this.ch(h); if (data != null) r.value = bleBytes(data); return bleNotify(r); }
    gatts_indicate(conn, h, data = null) { return this.gatts_notify(conn, h, data); }
    gatts_set_buffer() { return null; }
    gap_disconnect() { this.srv().kick = true; return true; }
  }
  BLE.prototype.config.$kwany = 1;
  BLE.prototype.gap_advertise.$k = ['interval_us', 'adv_data', 'resp_data', 'connectable'];
  pyClass(BLE, []);
  return { BLE, UUID, FLAG_READ: 0x0002, FLAG_WRITE_NO_RESPONSE: 0x0004, FLAG_WRITE: 0x0008, FLAG_NOTIFY: 0x0010, FLAG_INDICATE: 0x0020 };
};
// ble_advertising: the helper file from MicroPython's BLE examples.
PY_MODULES.ble_advertising = c => {
  const { P } = c;
  // advertising_payload(limited_disc=False, br_edr=False, name=None, services=None, appearance=0)
  const advertising_payload = pyKw((limited_disc = false, br_edr = false, name = null, services = null, appearance = 0) => {
    const out = [];
    const add = (type, bytes) => { out.push(bytes.length + 1, type, ...bytes); };
    add(0x01, [(c.$t(limited_disc) ? 0x01 : 0x02) + (c.$t(br_edr) ? 0x18 : 0x04)]);
    if (name != null) add(0x09, [...String(name)].map(ch => ch.charCodeAt(0) & 255));
    for (const u of services || []) {
      const v = u.v || String(u);
      if (/^[0-9a-f]{4}$/.test(v)) add(0x03, [parseInt(v.slice(2), 16), parseInt(v.slice(0, 2), 16)]);
      else add(0x07, v.replace(/-/g, '').match(/../g).reverse().map(x => parseInt(x, 16)));
    }
    if (appearance) add(0x19, [appearance & 255, appearance >> 8]);
    return P.bytesLit(String.fromCharCode(...out));
  }, ['limited_disc', 'br_edr', 'name', 'services', 'appearance']);
  return { advertising_payload, decode_name: b => pyAdvName(b) || '', decode_services: () => [] };
};
// ble_simple_peripheral: the Nordic UART-style peripheral from the same
// examples. BLESimplePeripheral(ble, name="mpy-uart"); on_write(cb) gets
// the written bytes; send(data) notifies the phone; is_connected().
PY_MODULES.ble_simple_peripheral = c => {
  const bt = c.P.imp('bluetooth');
  if (!bt) return null;
  const { P, pyTup } = c;
  const UART = '6e400001-b5a3-f393-e0a9-e50e24dcca9e', TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e', RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
  class BLESimplePeripheral {
    constructor(ble, name = 'mpy-uart') {
      this.ble = ble; this.conns = 0; this.cb = null;
      ble.active(true);
      ble.handler = null;
      const h = ble.gatts_register_services(pyTup([pyTup([new bt.UUID(UART), pyTup([pyTup([new bt.UUID(TX), 0x0002 | 0x0010]), pyTup([new bt.UUID(RX), 0x0008 | 0x0004])])])]));
      this.tx = h[0][0]; this.rx = h[0][1];
      const s = ble.srv();
      s.events.connect = () => { this.conns++; };
      s.events.disconnect = () => { this.conns = Math.max(0, this.conns - 1); this.adv(); };
      ble.handles.get(this.rx).onWrite = () => { if (this.cb != null) P.callback(this.cb, [ble.gatts_read(this.rx)]); };
      s.name = String(name);
      this.adv();
    }
    adv() { const s = this.ble.srv(); if (s.on) s.adv = true; }
    is_connected() { return this.conns > 0; }
    send(data) { if (this.conns) this.ble.gatts_notify(0, this.tx, data); return null; }
    on_write(cb) { this.cb = cb; return null; }
  }
  pyClass(BLESimplePeripheral, ['ble', 'name']);
  return { BLESimplePeripheral };
};

/* ---------------------------------------------------------------------
 * Hook the runtime into every board's sketch API (created lazily: C++
 * sketches never pay for it).
 * ------------------------------------------------------------------- */
LIB_EXT.push((api, M, sim, spec) => {
  api.__pyrt = () => makePyRuntime(api, M, sim, spec);
});

/* =====================================================================
 * CircuitPython (2.11)
 * ---------------------------------------------------------------------
 * CircuitPython is Adafruit's Python for microcontrollers. It shares the
 * language with MicroPython but names the hardware differently:
 *     import board, digitalio, analogio, pwmio, time, neopixel
 *     led = digitalio.DigitalInOut(board.LED)
 *     led.direction = digitalio.Direction.OUTPUT
 *     led.value = True
 * These modules are thin layers over ESPSIM's MicroPython machine module,
 * so pins, PWM, the ADC and NeoPixels behave exactly as they do there.
 * Values follow CircuitPython: AnalogIn.value and duty_cycle are 0-65535.
 * ===================================================================== */
// A board pin: board.GP15, board.IO2, board.D13, board.A0, board.LED …
class CpPin { constructor(g, name) { this.g = g; this.name = name; } __repr__() { return 'board.' + this.name; } }
PY_MODULES.board = c => {
  c.cp = true;                                    // tells neopixel to use the CircuitPython API
  const { spec } = c, B = {};
  const add = (name, g) => { if (g != null && B[name] === undefined) B[name] = new CpPin(g, name); };
  for (let g = 0; g <= 48; g++) { add('GP' + g, g); add('IO' + g, g); add('D' + g, g); }
  const consts = spec.consts || {};
  for (const [k, v] of Object.entries(consts)) if (typeof v === 'number' && /^(A\d+|SDA|SCL|MOSI|MISO|SCK|SS|TX|RX)$/.test(k)) add(k, v);
  if (c.fam === 'rp2') { add('A0', 26); add('A1', 27); add('A2', 28); }
  add('LED', spec.led ? spec.led.gpio : 25);
  return B;
};
const cpGpio = (c, p) => { if (p instanceof CpPin) return p.g; if (typeof p === 'number') return p; throw c.E('TypeError', 'expected a board pin, such as board.GP15'); };
PY_MODULES.digitalio = c => {
  const machine = c.P.imp('machine');
  const Direction = { INPUT: 'in', OUTPUT: 'out' }, Pull = { UP: 'up', DOWN: 'down' };
  class DigitalInOut {
    constructor(pin) { this.pin = new machine.Pin(cpGpio(c, pin), machine.Pin.IN); this._dir = 'in'; this._pull = null; }
    get direction() { return this._dir; }
    set direction(d) { this._dir = d; this.pin.init(d === 'out' ? machine.Pin.OUT : machine.Pin.IN, this._pull === 'up' ? machine.Pin.PULL_UP : this._pull === 'down' ? machine.Pin.PULL_DOWN : -1); }
    get pull() { return this._pull; }
    set pull(p) { this._pull = p; this.direction = this._dir; }
    get value() { return !!this.pin.value(); }
    set value(v) { this.pin.value(c.$t(v) ? 1 : 0); }
    switch_to_output(value = false) { this.direction = 'out'; this.value = value; return null; }
    switch_to_input(pull = null) { this._pull = pull; this.direction = 'in'; return null; }
    deinit() { return null; } __enter__() { return this; } __exit__() { return null; }
  }
  pyClass(DigitalInOut, ['pin']);
  DigitalInOut.prototype.switch_to_output.$k = ['value'];
  DigitalInOut.prototype.switch_to_input.$k = ['pull'];
  return { DigitalInOut, Direction, Pull };
};
PY_MODULES.analogio = c => {
  const machine = c.P.imp('machine');
  class AnalogIn {
    constructor(pin) { this.adc = new machine.ADC(new machine.Pin(cpGpio(c, pin))); if (this.adc.atten) try { this.adc.atten(3); } catch (e) { } }
    get value() { return this.adc.read_u16(); }                          // 0-65535 on every board
    get reference_voltage() { return 3.3; }
    deinit() { return null; } __enter__() { return this; } __exit__() { return null; }
  }
  pyClass(AnalogIn, ['pin']);
  return { AnalogIn };
};
PY_MODULES.pwmio = c => {
  const machine = c.P.imp('machine');
  class PWMOut {
    constructor(pin, duty_cycle = 0, frequency = 500, variable_frequency = false) {
      this.p = new machine.PWM(new machine.Pin(cpGpio(c, pin), machine.Pin.OUT), frequency, null, duty_cycle);
    }
    get duty_cycle() { return this.p.duty_u16(); }
    set duty_cycle(d) { this.p.duty_u16(Math.round(+d)); }
    get frequency() { return this.p.freq(); }
    set frequency(f) { this.p.freq(+f); }
    deinit() { return this.p.deinit(); } __enter__() { return this; } __exit__() { return null; }
  }
  pyClass(PWMOut, ['pin', 'duty_cycle', 'frequency', 'variable_frequency']);
  return { PWMOut };
};
// CircuitPython's neopixel: brightness, auto_write and show()
(() => {
  const mpNeo = PY_MODULES.neopixel;
  PY_MODULES.neopixel = c => {
    if (!c.cp) return mpNeo(c);
    const { api, pyTup, E } = c;
    class NeoPixel {
      constructor(pin, n, bpp = 3, brightness = 1.0, auto_write = true, pixel_order = null) {
        this.n = n; this.brightness = brightness; this.auto_write = c.$t(auto_write);
        this.px = Array.from({ length: n }, () => [0, 0, 0]);
        this.np = new api.Adafruit_NeoPixel(n, cpGpio(c, pin)); this.np.begin();
      }
      idx(i) { if (i < 0) i += this.n; if (i < 0 || i >= this.n) throw E('IndexError', 'index out of range'); return i; }
      // a colour is (r, g, b) or a 0xRRGGBB number
      col(v) { if (typeof v === 'number') return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; const a = c.arr(v); return a.slice(0, 3).map(x => Math.max(0, Math.min(255, Math.round(+x)))); }
      __setitem__(i, v) { this.px[this.idx(i)] = this.col(v); if (this.auto_write) this.show(); }
      __getitem__(i) { return pyTup(this.px[this.idx(i)].slice()); }
      __len__() { return this.n; }
      fill(v) { const a = this.col(v); for (let i = 0; i < this.n; i++) this.px[i] = a.slice(); if (this.auto_write) this.show(); return null; }
      show() { const b = Math.max(0, Math.min(1, +this.brightness)); this.px.forEach((p, i) => this.np.setPixelColor(i, Math.round(p[0] * b), Math.round(p[1] * b), Math.round(p[2] * b))); this.np.show(); return null; }
      deinit() { this.fill(0); return null; }
    }
    pyClass(NeoPixel, ['pin', 'n', 'bpp', 'brightness', 'auto_write', 'pixel_order']);
    return { NeoPixel };
  };
})();
// time.monotonic(): CircuitPython's clock in seconds, as a float
(() => {
  const mpTime = PY_MODULES.time;
  PY_MODULES.time = c => Object.assign(mpTime(c), { monotonic: () => c.M.codeT, monotonic_ns: () => Math.floor(c.M.codeT * 1e9) });
})();
