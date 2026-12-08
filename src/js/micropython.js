/* =====================================================================
 * ESPSIM MicroPython
 *
 * Runs MicroPython programs (main.py) on the simulated ESP32, ESP8266
 * and Raspberry Pi Pico boards. There is no real Python interpreter in
 * the page. Instead:
 *
 *   1. pyTokenize() splits the source into tokens, including the
 *      INDENT/DEDENT tokens that carry Python's block structure.
 *   2. PyParser turns the tokens into a small syntax tree (plain objects
 *      with a `k` field naming the node kind).
 *   3. pyGen() writes that tree out as JavaScript *generator* functions,
 *      the same model the C++ translator in core.js uses: the board's
 *      scheduler calls next() and the program yields ['d', seconds] when
 *      it sleeps, so time.sleep() never blocks the page.
 *   4. makePyRuntime() (in micropython-rt.js) supplies Python semantics
 *      the JavaScript can't express directly: int/float printing, list
 *      and dict methods, exceptions, kwargs, and the MicroPython modules
 *      (machine, time, neopixel, dht, ssd1306, network, socket, ...).
 *
 * The MCU hook at the bottom of micropython-rt.js picks this path when
 * the code looks like Python (imports, no `void setup()`).
 *
 * Everything that would be a Python value is a JavaScript value:
 *   int      -> number (always a whole number)
 *   float    -> number with a fraction, or PyFloat when the value is whole
 *               (so 24.0 still prints as "24.0", not "24")
 *   str      -> string           bool -> boolean       None -> null
 *   list     -> Array            tuple -> Array marked $tup
 *   dict     -> PyDict (a Map keyed so 1, 1.0 and True match like Python)
 *   bytes    -> Uint8Array
 * ===================================================================== */

'use strict';

/* ---------------------------------------------------------------------
 * Errors raised while reading the program. `line` lets the editor mark
 * the line, the same as C++ compile errors.
 * ------------------------------------------------------------------- */
function pyErr(msg, line) { const e = new Error(msg); e.line = line; e.pySyntax = true; return e; }

const PY_KW = new Set(['False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield']);
// Longest operators first so "**=" wins over "**" and "*".
const PY_OPS = ['**=', '//=', '>>=', '<<=', '...', '->', ':=', '**', '//', '<<', '>>', '<=', '>=', '==', '!=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '@=',
  '+', '-', '*', '/', '%', '@', '&', '|', '^', '~', '<', '>', '(', ')', '[', ']', '{', '}', ',', ':', '.', ';', '='];

/* ---------------------------------------------------------------------
 * Tokenizer
 * Tokens: {t: 'name'|'kw'|'num'|'str'|'fstr'|'op'|'NEWLINE'|'INDENT'|
 *              'DEDENT'|'EOF', v, line}
 * ------------------------------------------------------------------- */
function pyTokenize(src) {
  src = src.replace(/\r\n?/g, '\n');
  const toks = [], indents = [0];
  const n = src.length;
  let i = 0, line = 1, depth = 0, lineStart = true;
  const push = (t, v, extra) => toks.push(Object.assign({ t, v, line }, extra));

  while (i < n) {
    if (lineStart) {
      // Measure the indent of a new logical line. Blank lines and
      // comment-only lines don't change the indentation.
      let col = 0, j = i;
      while (j < n && (src[j] === ' ' || src[j] === '\t' || src[j] === '\f')) { col = src[j] === '\t' ? col + 8 - (col % 8) : col + 1; j++; }
      if (j >= n) { i = j; break; }
      if (src[j] === '\n' || src[j] === '#') {
        while (j < n && src[j] !== '\n') j++;
        i = j + 1; line++; continue;
      }
      i = j; lineStart = false;
      if (depth === 0) {
        const top = indents[indents.length - 1];
        if (col > top) { indents.push(col); push('INDENT', ''); }
        else if (col < top) {
          while (col < indents[indents.length - 1]) { indents.pop(); push('DEDENT', ''); }
          if (col !== indents[indents.length - 1]) throw pyErr('IndentationError: unindent does not match any outer indentation level', line);
        }
      }
    }
    const c = src[i];
    if (c === '\n') { if (depth === 0) { push('NEWLINE', ''); lineStart = true; } i++; line++; continue; }
    if (c === ' ' || c === '\t' || c === '\f') { i++; continue; }
    if (c === '#') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '\\' && src[i + 1] === '\n') { i += 2; line++; continue; }

    // Strings, with optional r/b/f/u prefixes.
    const sm = /^([rRbBfFuU]{0,2})('''|"""|'|")/.exec(src.slice(i, i + 5));
    if (sm && (!sm[1] || !/[A-Za-z0-9_]/.test(src[i - 1] || ''))) {
      const pre = sm[1].toLowerCase(), q = sm[2], startLine = line;
      if (/[^rbfu]/.test(pre) || (pre.includes('b') && pre.includes('f'))) throw pyErr('SyntaxError: invalid string prefix', line);
      const raw = pre.includes('r');
      let j = i + sm[0].length, body = '';
      for (;;) {
        if (j >= n) throw pyErr('SyntaxError: unterminated string', startLine);
        if (src.startsWith(q, j)) { j += q.length; break; }
        const ch = src[j];
        if (ch === '\n') { if (q.length === 1) throw pyErr('SyntaxError: unterminated string', startLine); line++; }
        if (ch === '\\' && j + 1 < n) {
          if (src[j + 1] === '\n') line++;
          body += ch + src[j + 1]; j += 2; continue;
        }
        body += ch; j++;
      }
      i = j;
      if (pre.includes('f')) push('fstr', body, { raw });
      else push('str', raw ? body : pyUnescape(body, pre.includes('b'), startLine), { bytes: pre.includes('b') });
      continue;
    }

    // Numbers: 0x1F, 0b1010, 0o17, 1_000, 3.14, 1e-3, .5
    const nm = /^(?:0[xX][0-9a-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)/.exec(src.slice(i, i + 64));
    if (nm && (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1] || '')))) {
      const s = nm[0].replace(/_/g, '');
      let v, isFloat = false;
      if (/^0[xX]/.test(s)) v = parseInt(s.slice(2), 16);
      else if (/^0[oO]/.test(s)) v = parseInt(s.slice(2), 8);
      else if (/^0[bB]/.test(s)) v = parseInt(s.slice(2), 2);
      else { v = Number(s); isFloat = /[.eE]/.test(s); }
      i += nm[0].length;
      if (/[jJ]/.test(src[i] || '')) throw pyErr('SyntaxError: complex numbers are not supported', line);
      push('num', v, { f: isFloat });
      continue;
    }

    // Names and keywords (Unicode letters are allowed, like Python 3).
    const idm = /^[A-Za-z_À-￿][\wÀ-￿]*/.exec(src.slice(i, i + 256));
    if (idm) { const w = idm[0]; push(PY_KW.has(w) ? 'kw' : 'name', w); i += w.length; continue; }

    const op = PY_OPS.find(o => src.startsWith(o, i));
    if (op) {
      if (op === '(' || op === '[' || op === '{') depth++;
      else if (op === ')' || op === ']' || op === '}') depth = Math.max(0, depth - 1);
      push('op', op); i += op.length; continue;
    }
    throw pyErr(`SyntaxError: invalid character '${c}'`, line);
  }
  if (toks.length && toks[toks.length - 1].t !== 'NEWLINE' && toks[toks.length - 1].t !== 'DEDENT') push('NEWLINE', '');
  while (indents.length > 1) { indents.pop(); push('DEDENT', ''); }
  push('EOF', '');
  return toks;
}

// Backslash escapes inside a normal (non-raw) string literal.
function pyUnescape(s, bytes, line) {
  return s.replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|[0-7]{1,3}|N\{[^}]*\}|\n|.)/g, (m, e) => {
    switch (e[0]) {
      case 'n': return '\n'; case 't': return '\t'; case 'r': return '\r'; case '\\': return '\\';
      case "'": return "'"; case '"': return '"'; case 'a': return '\x07'; case 'b': return '\b';
      case 'f': return '\f'; case 'v': return '\v'; case '\n': return '';
      case 'x': return String.fromCharCode(parseInt(e.slice(1), 16));
      case 'u': case 'U': if (bytes) return m; return String.fromCodePoint(parseInt(e.slice(1), 16));
      case 'N': throw pyErr('SyntaxError: \\N{...} escapes are not supported', line);
      default:
        if (/[0-7]/.test(e[0])) return String.fromCharCode(parseInt(e, 8));
        return m;     // unknown escapes stay as written, like Python
    }
  });
}

/* ---------------------------------------------------------------------
 * Parser: a recursive-descent parser over Python 3's grammar, covering
 * what MicroPython programs use (no async, no generators, no match).
 * ------------------------------------------------------------------- */
class PyParser {
  constructor(toks) { this.t = toks; this.i = 0; }
  peek(o = 0) { return this.t[Math.min(this.i + o, this.t.length - 1)]; }
  at(v, o = 0) { const t = this.peek(o); return (t.t === 'op' || t.t === 'kw') && t.v === v; }
  atT(type) { return this.peek().t === type; }
  next() { return this.t[this.i++]; }
  eat(v) { if (this.at(v)) { this.i++; return true; } return false; }
  expect(v, what) {
    if (!this.at(v)) this.err(what || `expected '${v}'`);
    return this.next();
  }
  err(msg, tok) {
    const t = tok || this.peek();
    const near = t.t === 'NEWLINE' ? 'end of line' : t.t === 'EOF' ? 'end of file' : t.t === 'INDENT' ? 'an unexpected indent' : `'${t.v}'`;
    throw pyErr(`SyntaxError: ${msg} (near ${near})`, t.line);
  }
  name() { const t = this.peek(); if (t.t !== 'name') this.err('expected a name'); this.i++; return t.v; }

  /* ---- statements ---- */
  file() {
    const body = [];
    while (!this.atT('EOF')) {
      if (this.atT('NEWLINE')) { this.i++; continue; }
      if (this.atT('INDENT')) throw pyErr('IndentationError: unexpected indent', this.peek().line);
      body.push(...this.stmt());
    }
    return body;
  }
  // A suite after ':' is either an indented block or statements on the same line.
  block() {
    this.expect(':');
    if (this.atT('NEWLINE')) {
      this.next();
      if (!this.atT('INDENT')) throw pyErr('IndentationError: expected an indented block', this.peek().line);
      this.next();
      const body = [];
      while (!this.atT('DEDENT') && !this.atT('EOF')) {
        if (this.atT('NEWLINE')) { this.i++; continue; }
        body.push(...this.stmt());
      }
      this.eat('DEDENT'); if (this.atT('DEDENT')) this.next();
      return body;
    }
    return this.simpleStmts();
  }
  stmt() {
    const t = this.peek();
    if (t.t === 'kw') {
      switch (t.v) {
        case 'if': return [this.ifStmt()];
        case 'while': return [this.whileStmt()];
        case 'for': return [this.forStmt()];
        case 'def': return [this.defStmt([])];
        case 'class': return [this.classStmt([])];
        case 'try': return [this.tryStmt()];
        case 'with': return [this.withStmt()];
        case 'async': throw pyErr('SyntaxError: async/await (uasyncio) is not supported in ESPSIM yet', t.line);
      }
    }
    if (t.t === 'op' && t.v === '@') {
      const decos = [];
      while (this.eat('@')) { decos.push(this.test()); if (!this.atT('NEWLINE')) this.err('expected a new line after the decorator'); this.next(); }
      if (this.at('def')) return [this.defStmt(decos)];
      if (this.at('class')) return [this.classStmt(decos)];
      this.err('expected def or class after a decorator');
    }
    return this.simpleStmts();
  }
  simpleStmts() {
    const out = [this.simple()];
    while (this.eat(';')) { if (this.atT('NEWLINE') || this.atT('EOF')) break; out.push(this.simple()); }
    if (this.atT('NEWLINE')) this.next();
    else if (!this.atT('EOF') && !this.atT('DEDENT')) this.err('invalid syntax');
    return out;
  }
  simple() {
    const t = this.peek(), line = t.line;
    const S = (o) => Object.assign(o, { line });
    if (t.t === 'kw') {
      switch (t.v) {
        case 'pass': this.next(); return S({ k: 'Pass' });
        case 'break': this.next(); return S({ k: 'Break' });
        case 'continue': this.next(); return S({ k: 'Continue' });
        case 'return': this.next(); return S({ k: 'Return', v: this.endOfSimple() ? null : this.testList() });
        case 'raise': {
          this.next();
          if (this.endOfSimple()) return S({ k: 'Raise', e: null });
          const e = this.test(); if (this.eat('from')) this.test();
          return S({ k: 'Raise', e });
        }
        case 'global': case 'nonlocal': {
          this.next(); const names = [this.name()];
          while (this.eat(',')) names.push(this.name());
          return S({ k: t.v === 'global' ? 'Global' : 'Nonlocal', names });
        }
        case 'import': {
          this.next(); const names = [];
          do { let n = this.name(); while (this.eat('.')) n += '.' + this.name(); names.push({ name: n, as: this.eat('as') ? this.name() : null }); } while (this.eat(','));
          return S({ k: 'Import', names });
        }
        case 'from': {
          this.next();
          let mod = ''; while (this.at('.')) { this.next(); mod += '.'; }
          if (!this.at('import')) { mod += this.name(); while (this.eat('.')) mod += '.' + this.name(); }
          this.expect('import');
          if (this.eat('*')) return S({ k: 'From', mod, names: '*' });
          const paren = this.eat('(');
          const names = [];
          do { if (paren && this.at(')')) break; names.push({ name: this.name(), as: this.eat('as') ? this.name() : null }); } while (this.eat(','));
          if (paren) this.expect(')');
          return S({ k: 'From', mod, names });
        }
        case 'del': { this.next(); const ts = this.exprList(); return S({ k: 'Del', ts: ts.k === 'Tuple' && !ts.paren ? ts.elts : [ts] }); }
        case 'assert': { this.next(); const test = this.test(); return S({ k: 'Assert', test, msg: this.eat(',') ? this.test() : null }); }
        case 'yield': throw pyErr('SyntaxError: generators (yield) are not supported in ESPSIM yet', line);
      }
    }
    const e = this.testListStar();
    if (this.at('=')) {
      const parts = [e];
      while (this.eat('=')) parts.push(this.testListStar());
      const v = parts.pop();
      parts.forEach(p => this.checkTarget(p));
      return S({ k: 'Assign', targets: parts, v });
    }
    const aug = this.peek();
    if (aug.t === 'op' && /^(\+|-|\*|\/|\/\/|%|\*\*|>>|<<|&|\^|\||@)=$/.test(aug.v)) {
      this.next(); this.checkTarget(e, true);
      return S({ k: 'Aug', t: e, op: aug.v.slice(0, -1), v: this.testList() });
    }
    if (this.at(':')) {      // annotated assignment: x: int = 5
      this.next(); this.test(); this.checkTarget(e);
      if (this.eat('=')) return S({ k: 'Assign', targets: [e], v: this.testList() });
      return S({ k: 'Pass' });
    }
    return S({ k: 'Expr', e });
  }
  endOfSimple() { return this.atT('NEWLINE') || this.atT('EOF') || this.at(';') || this.atT('DEDENT'); }
  checkTarget(e, single) {
    const ok = e.k === 'Name' || e.k === 'Attr' || e.k === 'Sub' || (!single && (e.k === 'Tuple' || e.k === 'List') && e.elts.every(x => (x.k === 'Starred' ? (this.checkTarget(x.e), true) : (this.checkTarget(x), true))));
    if (!ok) throw pyErr(`SyntaxError: can't assign to ${e.k === 'Call' ? 'a function call' : e.k === 'Num' || e.k === 'Str' ? 'a literal' : 'this expression'}`, this.peek().line);
  }
  ifStmt() {
    const line = this.next().line;
    const test = this.namedTest(), body = this.block();
    let orelse = [];
    if (this.at('elif')) orelse = [this.ifStmt()];
    else if (this.eat('else')) orelse = this.block();
    return { k: 'If', test, body, orelse, line };
  }
  whileStmt() {
    const line = this.next().line;
    const test = this.namedTest(), body = this.block();
    return { k: 'While', test, body, orelse: this.eat('else') ? this.block() : [], line };
  }
  forStmt() {
    const line = this.next().line;
    const t = this.exprList(); this.checkTarget(t);
    this.expect('in');
    const iter = this.testList(), body = this.block();
    return { k: 'For', t, iter, body, orelse: this.eat('else') ? this.block() : [], line };
  }
  params(close) {
    // def f(a, b=1, *args, c, d=2, **kw)   and   lambda a, b=1: ...
    const ps = []; let seenStar = false;
    while (!this.at(close)) {
      if (this.eat('**')) { ps.push({ name: this.name(), kind: 'dstar' }); if (this.at(':') && close === ')') { this.next(); this.test(); } }
      else if (this.eat('*')) {
        seenStar = true;
        if (this.at(',') || this.at(close)) ps.push({ kind: 'bare' });
        else { ps.push({ name: this.name(), kind: 'star' }); if (this.at(':') && close === ')') { this.next(); this.test(); } }
      } else if (this.eat('/')) { /* positional-only marker: nothing to do */ }
      else {
        const name = this.name();
        if (close === ')' && this.eat(':')) this.test();     // annotation
        const def = this.eat('=') ? this.test() : null;
        ps.push({ name, def, kind: seenStar ? 'kwonly' : 'pos' });
      }
      if (!this.eat(',')) break;
    }
    return ps;
  }
  defStmt(decos) {
    const line = this.next().line;
    const name = this.name();
    this.expect('(');
    const params = this.params(')');
    this.expect(')');
    if (this.eat('->')) this.test();
    const body = this.block();
    return { k: 'Def', name, params, body, decos, line };
  }
  classStmt(decos) {
    const line = this.next().line;
    const name = this.name();
    let bases = [];
    if (this.eat('(')) {
      while (!this.at(')')) { if (this.peek().t === 'name' && this.at('=', 1)) { this.next(); this.next(); this.test(); } else bases.push(this.test()); if (!this.eat(',')) break; }
      this.expect(')');
    }
    return { k: 'Class', name, bases, body: this.block(), decos, line };
  }
  tryStmt() {
    const line = this.next().line;
    const body = this.block(), handlers = [];
    while (this.at('except')) {
      const hl = this.next().line;
      let type = null, as = null;
      if (!this.at(':')) { type = this.test(); if (this.eat('as')) as = this.name(); else if (this.eat(',')) as = this.name(); }
      handlers.push({ type, as, body: this.block(), line: hl });
    }
    const orelse = this.eat('else') ? this.block() : [];
    const fin = this.eat('finally') ? this.block() : null;
    if (!handlers.length && !fin) this.err("expected 'except' or 'finally'");
    return { k: 'Try', body, handlers, orelse, fin, line };
  }
  withStmt() {
    const line = this.next().line;
    const items = [];
    do { const e = this.test(); let as = null; if (this.eat('as')) { as = this.expr(); this.checkTarget(as); } items.push({ e, as }); } while (this.eat(','));
    return { k: 'With', items, body: this.block(), line };
  }

  /* ---- expressions ---- */
  // a, b, *c  (a bare comma list becomes a tuple)
  testListStar() {
    const first = this.at('*') ? this.starred() : this.test();
    if (!this.at(',')) return first;
    const elts = [first];
    while (this.eat(',')) { if (this.endOfList()) break; elts.push(this.at('*') ? this.starred() : this.test()); }
    return { k: 'Tuple', elts };
  }
  testList() { return this.testListStar(); }
  exprList() {
    const first = this.at('*') ? this.starred() : this.expr();
    if (!this.at(',')) return first;
    const elts = [first];
    while (this.eat(',')) { if (this.endOfList() || this.at('in')) break; elts.push(this.at('*') ? this.starred() : this.expr()); }
    return { k: 'Tuple', elts };
  }
  endOfList() { return this.atT('NEWLINE') || this.atT('EOF') || this.at('=') || this.at(')') || this.at(']') || this.at('}') || this.at(':') || this.at(';') || /^[-+*/%&|^@<>]+=$|^\/\/=$|^\*\*=$/.test(this.peek().v || '') && this.peek().t === 'op'; }
  starred() { this.expect('*'); return { k: 'Starred', e: this.expr() }; }
  namedTest() {
    if (this.peek().t === 'name' && this.at(':=', 1)) { const target = { k: 'Name', id: this.next().v }; this.next(); return { k: 'Named', target, v: this.test() }; }
    return this.test();
  }
  test() {
    if (this.at('lambda')) return this.lambda();
    const e = this.orTest();
    if (this.at('if')) {
      this.next();
      const test = this.orTest(); this.expect('else', "expected 'else' in the conditional expression");
      return { k: 'IfExp', test, body: e, orelse: this.test() };
    }
    return e;
  }
  testNoCond() { return this.at('lambda') ? this.lambda() : this.orTest(); }
  lambda() {
    this.next();
    const params = this.params(':');
    this.expect(':');
    return { k: 'Lambda', params, body: this.test() };
  }
  orTest() {
    let e = this.andTest();
    if (this.at('or')) { const vals = [e]; while (this.eat('or')) vals.push(this.andTest()); e = { k: 'BoolOp', op: 'or', vals }; }
    return e;
  }
  andTest() {
    let e = this.notTest();
    if (this.at('and')) { const vals = [e]; while (this.eat('and')) vals.push(this.notTest()); e = { k: 'BoolOp', op: 'and', vals }; }
    return e;
  }
  notTest() { if (this.eat('not')) return { k: 'Unary', op: 'not', e: this.notTest() }; return this.comparison(); }
  comparison() {
    const l = this.expr(); const ops = [], rs = [];
    for (;;) {
      const t = this.peek(); let op = null;
      if (t.t === 'op' && ['<', '>', '==', '>=', '<=', '!='].includes(t.v)) { op = t.v; this.next(); }
      else if (this.at('in')) { op = 'in'; this.next(); }
      else if (this.at('not') && this.at('in', 1)) { op = 'not in'; this.next(); this.next(); }
      else if (this.at('is')) { this.next(); op = this.eat('not') ? 'is not' : 'is'; }
      if (!op) break;
      ops.push(op); rs.push(this.expr());
    }
    return ops.length ? { k: 'Compare', l, ops, rs } : l;
  }
  binLevel(sub, ops) {
    let e = sub();
    for (;;) { const t = this.peek(); if (t.t === 'op' && ops.includes(t.v)) { this.next(); e = { k: 'BinOp', op: t.v, l: e, r: sub() }; } else return e; }
  }
  expr() { return this.binLevel(() => this.xorExpr(), ['|']); }
  xorExpr() { return this.binLevel(() => this.andExpr(), ['^']); }
  andExpr() { return this.binLevel(() => this.shiftExpr(), ['&']); }
  shiftExpr() { return this.binLevel(() => this.arith(), ['<<', '>>']); }
  arith() { return this.binLevel(() => this.term(), ['+', '-']); }
  term() { return this.binLevel(() => this.factor(), ['*', '/', '//', '%', '@']); }
  factor() {
    const t = this.peek();
    if (t.t === 'op' && (t.v === '-' || t.v === '+' || t.v === '~')) {
      this.next(); const e = this.factor();
      // Fold "-5" into a literal so it costs nothing at run time.
      if (t.v === '-' && e.k === 'Num') return { k: 'Num', v: -e.v, f: e.f };
      if (t.v === '+' && e.k === 'Num') return e;
      return { k: 'Unary', op: t.v, e };
    }
    return this.power();
  }
  power() {
    const e = this.atomExpr();
    if (this.eat('**')) return { k: 'BinOp', op: '**', l: e, r: this.factor() };
    return e;
  }
  atomExpr() {
    if (this.at('await')) throw pyErr('SyntaxError: async/await (uasyncio) is not supported in ESPSIM yet', this.peek().line);
    let e = this.atom();
    for (;;) {
      if (this.at('(')) { this.next(); e = { k: 'Call', f: e, args: this.callArgs() }; this.expect(')'); }
      else if (this.at('[')) { this.next(); e = { k: 'Sub', o: e, idx: this.subscripts() }; this.expect(']'); }
      else if (this.at('.')) { this.next(); const t = this.peek(); if (t.t !== 'name' && t.t !== 'kw') this.err('expected an attribute name'); this.next(); e = { k: 'Attr', o: e, n: t.v }; }
      else return e;
    }
  }
  callArgs() {
    const args = [];
    while (!this.at(')')) {
      if (this.eat('**')) args.push({ k: 'dstar', e: this.test() });
      else if (this.eat('*')) args.push({ k: 'star', e: this.test() });
      else if (this.peek().t === 'name' && this.at('=', 1)) { const name = this.next().v; this.next(); args.push({ k: 'kw', name, e: this.test() }); }
      else {
        const e = this.namedTest();
        if (this.at('for')) { args.push({ k: 'pos', e: this.compTail('list', e) }); break; }   // f(x for x in y)
        args.push({ k: 'pos', e });
      }
      if (!this.eat(',')) break;
    }
    return args;
  }
  subscripts() {
    const one = () => {
      let lo = null, hi = null, st = null;
      if (!this.at(':')) { lo = this.test(); if (!this.at(':')) return lo; }
      this.next();
      if (!this.at(']') && !this.at(':') && !this.at(',')) hi = this.test();
      if (this.eat(':') && !this.at(']') && !this.at(',')) st = this.test();
      return { k: 'Slice', lo, hi, st };
    };
    const first = one();
    if (!this.at(',')) return first;
    const elts = [first];
    while (this.eat(',')) { if (this.at(']')) break; elts.push(one()); }
    return { k: 'Tuple', elts };
  }
  compTail(kind, elt, key) {
    const gens = [];
    while (this.at('for')) {
      this.next();
      const target = this.exprList(); this.checkTarget(target);
      this.expect('in');
      const iter = this.orTest(), ifs = [];
      while (this.at('if')) { this.next(); ifs.push(this.testNoCond()); }
      gens.push({ target, iter, ifs });
    }
    return { k: 'Comp', kind, elt, key, gens };
  }
  atom() {
    const t = this.peek();
    switch (t.t) {
      case 'name': this.next(); return { k: 'Name', id: t.v, line: t.line };
      case 'num': this.next(); return { k: 'Num', v: t.v, f: t.f };
      case 'str': case 'fstr': {
        // Adjacent literals join: "abc" "def" -> "abcdef"
        const parts = []; let bytes = null;
        while (this.atT('str') || this.atT('fstr')) {
          const s = this.next();
          if (bytes === null) bytes = !!s.bytes; else if (bytes !== !!s.bytes) this.err('cannot mix bytes and str literals', s);
          if (s.t === 'fstr') parts.push(...this.fstring(s)); else parts.push(s.v);
        }
        if (parts.every(p => typeof p === 'string')) return { k: bytes ? 'Bytes' : 'Str', v: parts.join('') };
        return { k: 'FStr', parts };
      }
      case 'kw':
        if (t.v === 'None' || t.v === 'True' || t.v === 'False') { this.next(); return { k: 'Const', v: t.v }; }
        break;
      case 'op':
        if (t.v === '...') { this.next(); return { k: 'Const', v: 'Ellipsis' }; }
        if (t.v === '(') {
          this.next();
          if (this.eat(')')) return { k: 'Tuple', elts: [], paren: true };
          const first = this.at('*') ? this.starred() : this.namedTest();
          if (this.at('for')) { const c = this.compTail('list', first); this.expect(')'); return c; }
          if (this.at(')')) { this.next(); return first.k === 'Tuple' ? Object.assign({}, first, { paren: true }) : first; }
          const elts = [first];
          while (this.eat(',')) { if (this.at(')')) break; elts.push(this.at('*') ? this.starred() : this.test()); }
          this.expect(')');
          return { k: 'Tuple', elts, paren: true };
        }
        if (t.v === '[') {
          this.next();
          if (this.eat(']')) return { k: 'List', elts: [] };
          const first = this.at('*') ? this.starred() : this.namedTest();
          if (this.at('for')) { const c = this.compTail('list', first); this.expect(']'); return c; }
          const elts = [first];
          while (this.eat(',')) { if (this.at(']')) break; elts.push(this.at('*') ? this.starred() : this.test()); }
          this.expect(']');
          return { k: 'List', elts };
        }
        if (t.v === '{') {
          this.next();
          if (this.eat('}')) return { k: 'Dict', keys: [], vals: [] };
          if (this.eat('**')) {
            const keys = [null], vals = [this.expr()];
            while (this.eat(',')) { if (this.at('}')) break; if (this.eat('**')) { keys.push(null); vals.push(this.expr()); } else { keys.push(this.test()); this.expect(':'); vals.push(this.test()); } }
            this.expect('}'); return { k: 'Dict', keys, vals };
          }
          const first = this.at('*') ? this.starred() : this.test();
          if (this.eat(':')) {
            const v = this.test();
            if (this.at('for')) { const c = this.compTail('dict', v, first); this.expect('}'); return c; }
            const keys = [first], vals = [v];
            while (this.eat(',')) { if (this.at('}')) break; if (this.eat('**')) { keys.push(null); vals.push(this.expr()); } else { keys.push(this.test()); this.expect(':'); vals.push(this.test()); } }
            this.expect('}');
            return { k: 'Dict', keys, vals };
          }
          if (this.at('for')) { const c = this.compTail('set', first); this.expect('}'); return c; }
          const elts = [first];
          while (this.eat(',')) { if (this.at('}')) break; elts.push(this.at('*') ? this.starred() : this.test()); }
          this.expect('}');
          return { k: 'Set', elts };
        }
    }
    this.err('invalid syntax');
  }
  // f"T = {t:.1f} C" -> ['T = ', {e, conv, spec}, ' C']
  fstring(tok) {
    const s = tok.v, out = [];
    let i = 0, lit = '';
    const flush = () => { if (lit) out.push(tok.raw ? lit : pyUnescape(lit, false, tok.line)); lit = ''; };
    while (i < s.length) {
      const c = s[i];
      if (c === '{' && s[i + 1] === '{') { lit += '{'; i += 2; continue; }
      if (c === '}' && s[i + 1] === '}') { lit += '}'; i += 2; continue; }
      if (c === '}') throw pyErr("SyntaxError: f-string: single '}' is not allowed", tok.line);
      if (c !== '{') { lit += c; i++; continue; }
      flush();
      // Find the end of the expression: the first top-level ! : or }
      let j = i + 1, depth = 0, q = null;
      for (; j < s.length; j++) {
        const d = s[j];
        if (q) { if (d === q) q = null; continue; }
        if (d === '"' || d === "'") { q = d; continue; }
        if ('([{'.includes(d)) depth++;
        else if (')]'.includes(d) || (d === '}' && depth > 0)) depth--;
        else if (depth === 0 && (d === '}' || d === ':' || (d === '!' && s[j + 1] !== '='))) break;
      }
      let exprSrc = s.slice(i + 1, j);
      let selfDoc = false;
      if (/=\s*$/.test(exprSrc) && !/[=!<>]=\s*$/.test(exprSrc)) { selfDoc = true; }
      if (selfDoc) { lit = exprSrc; flush(); exprSrc = exprSrc.replace(/=\s*$/, ''); }
      let conv = null, spec = null;
      if (s[j] === '!') { conv = s[j + 1]; j += 2; }
      if (s[j] === ':') {
        // The format spec may hold nested {fields}.
        let k = j + 1, d = 0, specStr = '';
        for (; k < s.length; k++) { if (s[k] === '{') d++; else if (s[k] === '}') { if (d === 0) break; d--; } specStr += s[k]; }
        spec = /\{/.test(specStr) ? this.fstring({ v: specStr, raw: tok.raw, line: tok.line }) : [specStr];
        j = k;
      }
      if (s[j] !== '}') throw pyErr("SyntaxError: f-string: expecting '}'", tok.line);
      const sub = new PyParser(pyTokenize('(' + exprSrc + ')').map(x => Object.assign(x, { line: tok.line })));
      const e = sub.test();
      if (selfDoc && !conv && !spec) conv = 'r';
      out.push({ e, conv, spec });
      i = j + 1;
    }
    flush();
    return out;
  }
}

/* ---------------------------------------------------------------------
 * Code generator
 *
 * Every Python function becomes `function*`. Calls go through $C (call
 * any callable) and $M (call a method) from the runtime; both are
 * generators, so a call can sleep inside. Names follow Python scoping:
 * each function's assigned names are declared with `let` at its top,
 * except names marked `global`/`nonlocal`.
 * ------------------------------------------------------------------- */
const JS_RESERVED = new Set(['case', 'catch', 'const', 'debugger', 'default', 'delete', 'do', 'enum', 'export', 'extends', 'function', 'instanceof', 'new', 'null', 'switch', 'this', 'throw', 'typeof', 'var', 'void', 'let', 'static', 'implements', 'interface', 'package', 'private', 'protected', 'public', 'arguments', 'eval', 'undefined', 'NaN', 'Infinity', 'super', 'true', 'false', 'await', 'yield', 'setup', 'loop', 'Object', 'Array', 'Math', 'String', 'Number', 'Symbol', 'JSON', 'Map', 'Set', 'Error', 'Date', 'Uint8Array', 'Reflect']);
const jsName = n => (JS_RESERVED.has(n) ? n + '$' : n);
// Builtins called directly, without the generator call protocol. When one
// of them has to run Python code (a key= function, a __str__ method) it
// runs it to completion on the spot, the way an ISR would.
const PY_SYNC_BUILTINS = new Set(['len', 'abs', 'int', 'float', 'bool', 'range', 'chr', 'ord', 'hex', 'oct', 'bin', 'round', 'isinstance', 'issubclass', 'divmod', 'pow', 'hasattr', 'getattr', 'setattr', 'delattr', 'id', 'hash', 'callable', 'bytes', 'bytearray', 'iter', 'next', 'type', 'tuple', 'list', 'dict', 'set', 'frozenset', 'enumerate', 'zip', 'reversed', 'any', 'all',
  'print', 'str', 'repr', 'format', 'min', 'max', 'sum', 'sorted', 'map', 'filter', 'open', 'dir', 'vars', 'globals', 'locals', 'memoryview', 'slice']);
const PY_BUILTIN_NAMES = new Set([...PY_SYNC_BUILTINS, 'input', 'super', 'object', 'open', 'globals', 'locals', 'exec', 'eval', 'vars', 'dir', 'staticmethod', 'classmethod', 'property', 'NotImplemented', 'Ellipsis', '__name__', 'memoryview', 'slice',
  'BaseException', 'Exception', 'ArithmeticError', 'ZeroDivisionError', 'ValueError', 'TypeError', 'KeyError', 'IndexError', 'LookupError', 'AttributeError', 'NameError', 'RuntimeError', 'NotImplementedError', 'OSError', 'StopIteration', 'AssertionError', 'ImportError', 'MemoryError', 'OverflowError', 'KeyboardInterrupt', 'SystemExit', 'UnicodeError', 'EOFError', 'GeneratorExit', 'RecursionError', 'TimeoutError', 'UnboundLocalError', 'IndentationError', 'SyntaxError']);

// Names a block binds (assignment targets, defs, imports, loop variables).
function pyBoundNames(stmts, out = new Set(), decl = { global: new Set(), nonlocal: new Set() }) {
  const tgt = t => {
    if (!t) return;
    if (t.k === 'Name') out.add(t.id);
    else if (t.k === 'Tuple' || t.k === 'List') t.elts.forEach(tgt);
    else if (t.k === 'Starred') tgt(t.e);
  };
  // Walrus targets inside expressions bind in the enclosing function.
  const walk = e => {
    if (!e || typeof e !== 'object') return;
    if (e.k === 'Named') out.add(e.target.id);
    if (e.k === 'Lambda' || e.k === 'Comp') { if (e.k === 'Comp') e.gens.forEach(g => walk(g.iter)); return; }
    for (const v of Object.values(e)) if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') walk(v);
  };
  for (const s of stmts) {
    switch (s.k) {
      case 'Assign': s.targets.forEach(tgt); walk(s.v); break;
      case 'Aug': tgt(s.t); walk(s.v); break;
      case 'For': tgt(s.t); walk(s.iter); pyBoundNames(s.body, out, decl); pyBoundNames(s.orelse, out, decl); break;
      case 'While': walk(s.test); pyBoundNames(s.body, out, decl); pyBoundNames(s.orelse, out, decl); break;
      case 'If': walk(s.test); pyBoundNames(s.body, out, decl); pyBoundNames(s.orelse, out, decl); break;
      case 'With': s.items.forEach(it => tgt(it.as)); pyBoundNames(s.body, out, decl); break;
      case 'Try':
        pyBoundNames(s.body, out, decl); pyBoundNames(s.orelse, out, decl); if (s.fin) pyBoundNames(s.fin, out, decl);
        for (const h of s.handlers) { if (h.as) out.add(h.as); pyBoundNames(h.body, out, decl); }
        break;
      case 'Def': case 'Class': out.add(s.name); break;
      case 'Import': for (const n of s.names) out.add(n.as || n.name.split('.')[0]); break;
      case 'From': if (s.names === '*') (PY_STAR[s.mod.replace(/^u(?=time|random|os|json|socket|binascii)/, '')] || []).forEach(n => out.add(n)); else for (const n of s.names) out.add(n.as || n.name); break;
      case 'Global': s.names.forEach(n => decl.global.add(n)); break;
      case 'Nonlocal': s.names.forEach(n => decl.nonlocal.add(n)); break;
      case 'Expr': walk(s.e); break;
      case 'Return': walk(s.v); break;
    }
  }
  return out;
}
// Names a `from X import *` can bring in (the runtime modules' exports).
const PY_STAR = {
  machine: ['Pin', 'PWM', 'ADC', 'DAC', 'I2C', 'SoftI2C', 'SPI', 'SoftSPI', 'UART', 'Timer', 'RTC', 'WDT', 'TouchPad', 'Signal', 'freq', 'reset', 'soft_reset', 'unique_id', 'reset_cause', 'deepsleep', 'lightsleep', 'idle', 'time_pulse_us', 'disable_irq', 'enable_irq', 'bitstream'],
  time: ['sleep', 'sleep_ms', 'sleep_us', 'ticks_ms', 'ticks_us', 'ticks_cpu', 'ticks_diff', 'ticks_add', 'time', 'time_ns', 'localtime', 'gmtime', 'mktime'],
  math: ['pi', 'e', 'tau', 'inf', 'nan', 'sqrt', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'exp', 'log', 'log10', 'log2', 'pow', 'fabs', 'floor', 'ceil', 'trunc', 'radians', 'degrees', 'isnan', 'isinf', 'isfinite', 'copysign', 'fmod', 'hypot', 'modf', 'gcd', 'sinh', 'cosh', 'tanh'],
  random: ['random', 'randint', 'randrange', 'uniform', 'choice', 'getrandbits', 'seed', 'shuffle'],
  neopixel: ['NeoPixel'], dht: ['DHT11', 'DHT22'], ssd1306: ['SSD1306_I2C', 'SSD1306_SPI'], network: ['WLAN', 'STA_IF', 'AP_IF'],
  hcsr04: ['HCSR04'], i2c_lcd: ['I2cLcd'], onewire: ['OneWire'], ds18x20: ['DS18X20']
};

class PyScope {
  constructor(kind, parent, locals, decl) {
    this.kind = kind; this.parent = parent; this.locals = locals || new Set();
    this.global = decl ? decl.global : new Set(); this.nonlocal = decl ? decl.nonlocal : new Set();
    this.tmp = 0; this.tmps = [];
    this.cls = null;            // for methods: {var, self}
  }
  temp() { const n = '$' + (++this.tmp); this.tmps.push(n); return n; }
}

function pyGen(ast, opts = {}) {
  let loopStack = [];         // {label, hasElse}
  let excStack = [];          // JS names of the exception being handled (for bare `raise`)
  let labelN = 0, clsN = 0;
  let scope = null;
  const moduleScope = () => { let s = scope; while (s.parent) s = s.parent; return s; };

  // Python name -> JS expression, following LEGB rules.
  function nameRef(id, store) {
    if (scope.global.has(id)) return jsName(id);
    for (let s = scope; s; s = s.parent) {
      if (s !== scope && s.kind === 'class') continue;      // class bodies aren't visible from methods
      if (s.locals.has(id)) return s.kind === 'class' ? '$c_' + id : jsName(id);
    }
    if (store) return jsName(id);
    if (PY_BUILTIN_NAMES.has(id)) return '$B.' + id;
    return `$P.undef(${JSON.stringify(id)})`;
  }

  /* ---- expressions ---- */
  function ex(e) {
    switch (e.k) {
      case 'Name': return nameRef(e.id);
      case 'Num':
        if (e.f) return Number.isInteger(e.v) ? `$P.F(${e.v})` : (Number.isFinite(e.v) ? String(e.v) : 'Infinity');
        return e.v < 0 ? `(${e.v})` : String(e.v);
      case 'Str': return JSON.stringify(e.v);
      case 'Bytes': return `$P.bytesLit(${JSON.stringify(e.v)})`;
      case 'FStr': return `$P.fstr([${e.parts.map(fpart).join(', ')}])`;
      case 'Const': return { None: 'null', True: 'true', False: 'false', Ellipsis: '$B.Ellipsis' }[e.v];
      case 'Tuple': return `$P.tup([${e.elts.map(spreadElt).join(', ')}])`;
      case 'List': return `[${e.elts.map(spreadElt).join(', ')}]`;
      case 'Set': return `$P.mkset([${e.elts.map(spreadElt).join(', ')}])`;
      case 'Dict': {
        const items = e.keys.map((k, i) => (k === null ? `$P.DSTAR, ${ex(e.vals[i])}` : `${ex(k)}, ${ex(e.vals[i])}`));
        return `$P.mkdict([${items.join(', ')}])`;
      }
      case 'Starred': throw pyErr("SyntaxError: can't use starred expression here", opts.line);
      case 'Attr': return `$P.ga(${ex(e.o)}, ${JSON.stringify(e.n)})`;
      case 'Sub':
        if (e.idx.k === 'Slice') return `$P.sl(${ex(e.o)}, ${e.idx.lo ? ex(e.idx.lo) : 'null'}, ${e.idx.hi ? ex(e.idx.hi) : 'null'}, ${e.idx.st ? ex(e.idx.st) : 'null'})`;
        return `$P.gi(${ex(e.o)}, ${ex(e.idx)})`;
      case 'Slice': return `$P.slice(${e.lo ? ex(e.lo) : 'null'}, ${e.hi ? ex(e.hi) : 'null'}, ${e.st ? ex(e.st) : 'null'})`;
      case 'Call': return call(e);
      case 'BinOp': return binop(e.op, ex(e.l), ex(e.r));
      case 'Unary':
        if (e.op === 'not') return `!${cond(e.e)}`;
        if (e.op === '-') return `$P.neg(${ex(e.e)})`;
        if (e.op === '+') return `$P.pos(${ex(e.e)})`;
        return `$P.inv(${ex(e.e)})`;
      case 'BoolOp': {
        // Python's and/or return one of the operands, not a boolean.
        let code = ex(e.vals[e.vals.length - 1]);
        for (let i = e.vals.length - 2; i >= 0; i--) {
          const t = scope.temp();
          code = e.op === 'and' ? `($t(${t} = ${ex(e.vals[i])}) ? ${code} : ${t})` : `($t(${t} = ${ex(e.vals[i])}) ? ${t} : ${code})`;
        }
        return code;
      }
      case 'Compare': return compare(e);
      case 'IfExp': return `(${cond(e.test)} ? ${ex(e.body)} : ${ex(e.orelse)})`;
      case 'Named': return `(${nameRef(e.target.id, true)} = ${ex(e.v)})`;
      case 'Lambda': return func('<lambda>', e.params, [{ k: 'Return', v: e.body, line: opts.curLine }], true);
      case 'Comp': return comp(e);
    }
    throw pyErr('SyntaxError: unsupported expression ' + e.k, opts.curLine);
  }
  const spreadElt = x => (x.k === 'Starred' ? `...$P.arr(${ex(x.e)})` : ex(x));
  function fpart(p) {
    if (typeof p === 'string') return JSON.stringify(p);
    const spec = p.spec ? `$P.fstr([${p.spec.map(fpart).join(', ')}])` : 'null';
    return `$P.fval(${ex(p.e)}, ${JSON.stringify(p.conv)}, ${spec})`;
  }
  // Boolean-context expression: skips the truthiness helper when the
  // expression is already a JS boolean.
  function cond(e) {
    if (e.k === 'Compare') return compare(e);
    if (e.k === 'Const' && e.v === 'True') return 'true';
    if (e.k === 'Const' && (e.v === 'False' || e.v === 'None')) return 'false';
    if (e.k === 'Unary' && e.op === 'not') return `!${cond(e.e)}`;
    if (e.k === 'BoolOp') return '(' + e.vals.map(cond).join(e.op === 'and' ? ' && ' : ' || ') + ')';
    return `$t(${ex(e)})`;
  }
  function cmp1(op, a, b, rNode) {
    switch (op) {
      case '==': return `$P.eq(${a}, ${b})`;
      case '!=': return `!$P.eq(${a}, ${b})`;
      case '<': case '>': case '<=': case '>=': return `$P.cmp(${a}, ${b}) ${op} 0`;
      case 'in': return `$P.contains(${b}, ${a})`;
      case 'not in': return `!$P.contains(${b}, ${a})`;
      case 'is': return rNode && rNode.k === 'Const' && rNode.v === 'None' ? `(${a} == null)` : `$P.is(${a}, ${b})`;
      case 'is not': return rNode && rNode.k === 'Const' && rNode.v === 'None' ? `(${a} != null)` : `!$P.is(${a}, ${b})`;
    }
  }
  function compare(e) {
    if (e.ops.length === 1) return '(' + cmp1(e.ops[0], ex(e.l), ex(e.rs[0]), e.rs[0]) + ')';
    // a < b < c: evaluate b once.
    const parts = []; let left = ex(e.l);
    for (let i = 0; i < e.ops.length; i++) {
      let right = ex(e.rs[i]);
      if (i < e.ops.length - 1) { const t = scope.temp(); parts.push(cmp1(e.ops[i], left, `(${t} = ${right})`, e.rs[i])); left = t; }
      else parts.push(cmp1(e.ops[i], left, right, e.rs[i]));
    }
    return '(' + parts.join(' && ') + ')';
  }
  const BIN = { '+': 'add', '-': 'sub', '*': 'mul', '/': 'tdiv', '//': 'fdiv', '%': 'mod', '**': 'pow', '<<': 'shl', '>>': 'shr', '&': 'band', '|': 'bor', '^': 'bxor', '@': 'matmul' };
  const binop = (op, a, b) => `$P.${BIN[op]}(${a}, ${b})`;

  function argList(args) {
    const pos = [], kws = [];
    for (const a of args) {
      if (a.k === 'pos') pos.push(ex(a.e));
      else if (a.k === 'star') pos.push(`...$P.arr(${ex(a.e)})`);
      else if (a.k === 'kw') kws.push(`${JSON.stringify(a.name)}: ${ex(a.e)}`);
      else kws.push(`...$P.kwobj(${ex(a.e)})`);
    }
    return { pos: `[${pos.join(', ')}]`, kw: kws.length ? `{${kws.join(', ')}}` : 'null' };
  }
  function call(e) {
    const { pos, kw } = argList(e.args);
    const f = e.f;
    if (f.k === 'Name') {
      const ref = nameRef(f.id);
      if (ref === '$B.super') {
        // super() inside a method: the class and `self` are known here.
        let s = scope; while (s && !s.cls) s = s.parent;
        if (!s) throw pyErr('RuntimeError: super() can only be used inside a method', opts.curLine);
        return `$P.sup(${s.cls.var}, ${jsName(s.cls.self)})`;
      }
      if (ref.startsWith('$B.') && PY_SYNC_BUILTINS.has(f.id)) return `$B.${f.id}(${pos}, ${kw})`;
      return `(yield* $C(${ref}, ${pos}, ${kw}))`;
    }
    if (f.k === 'Attr') return `(yield* $M(${ex(f.o)}, ${JSON.stringify(f.n)}, ${pos}, ${kw}))`;
    return `(yield* $C(${ex(f)}, ${pos}, ${kw}))`;
  }

  // List/set/dict comprehensions run in their own generator, so the
  // loop variable stays local, as in Python 3.
  function comp(e) {
    const outer = scope;
    const locals = new Set();
    const tgt = t => { if (t.k === 'Name') locals.add(t.id); else if (t.elts) t.elts.forEach(x => tgt(x.k === 'Starred' ? x.e : x)); };
    e.gens.forEach(g => tgt(g.target));
    // The first iterable is evaluated in the enclosing scope.
    const firstIter = ex(e.gens[0].iter);
    scope = new PyScope('comp', outer, locals);
    let body;
    if (e.kind === 'dict') body = `$P.si($r, ${ex(e.key)}, ${ex(e.elt)});`;
    else if (e.kind === 'set') body = `$r.add(${ex(e.elt)});`;
    else body = `$r.push(${ex(e.elt)});`;
    for (let i = e.gens.length - 1; i >= 0; i--) {
      const g = e.gens[i];
      if (g.ifs.length) body = `if (${g.ifs.map(cond).join(' && ')}) { ${body} }`;
      const v = scope.temp();
      body = `for (const ${v} of $P.it(${i === 0 ? '$it0' : ex(g.iter)})) { ${assign(g.target, v)} ${body} }`;
    }
    const decl = [...locals].map(jsName).concat(scope.tmps.filter(t => !body.includes(`const ${t} `)));
    const init = e.kind === 'dict' ? '$P.mkdict([])' : e.kind === 'set' ? '$P.mkset([])' : '[]';
    scope = outer;
    return `(yield* (function* ($it0) { ${decl.length ? 'let ' + decl.join(', ') + ';' : ''} const $r = ${init}; ${body} return $r; })(${firstIter}))`;
  }

  /* ---- assignment ---- */
  function assign(t, v) {
    switch (t.k) {
      case 'Name': return `${nameRef(t.id, true)} = ${v};`;
      case 'Attr': return `$P.sa(${ex(t.o)}, ${JSON.stringify(t.n)}, ${v});`;
      case 'Sub':
        if (t.idx.k === 'Slice') return `$P.ssl(${ex(t.o)}, ${t.idx.lo ? ex(t.idx.lo) : 'null'}, ${t.idx.hi ? ex(t.idx.hi) : 'null'}, ${t.idx.st ? ex(t.idx.st) : 'null'}, ${v});`;
        return `$P.si(${ex(t.o)}, ${ex(t.idx)}, ${v});`;
      case 'Tuple': case 'List': {
        const star = t.elts.findIndex(x => x.k === 'Starred');
        const tmp = scope.temp();
        let code = `${tmp} = $P.unpack(${v}, ${t.elts.length}, ${star});`;
        t.elts.forEach((x, i) => { code += ' ' + assign(x.k === 'Starred' ? x.e : x, `${tmp}[${i}]`); });
        return code;
      }
    }
    throw pyErr("SyntaxError: can't assign to this expression", opts.curLine);
  }

  /* ---- functions and classes ---- */
  // Builds `$P.fn(name, function* (...) {...}, signature)`.
  function func(name, params, body, isLambda, clsInfo) {
    const outer = scope;
    const decl = { global: new Set(), nonlocal: new Set() };
    const locals = pyBoundNames(body, new Set(), decl);
    for (const p of params) if (p.name) locals.add(p.name);
    for (const g of decl.global) locals.delete(g);
    for (const g of decl.nonlocal) locals.delete(g);
    // Names declared global are module variables, even if only assigned here.
    for (const g of decl.global) moduleScope().locals.add(g);
    // Default values are evaluated once, when the def runs.
    const pn = params.filter(p => p.kind === 'pos'), kn = params.filter(p => p.kind === 'kwonly');
    const star = params.find(p => p.kind === 'star'), dstar = params.find(p => p.kind === 'dstar');
    const pd = pn.map(p => (p.def ? ex(p.def) : '$P.ND'));
    const kd = kn.map(p => (p.def ? ex(p.def) : '$P.ND'));
    const sig = `{n: ${JSON.stringify(name)}, pn: ${JSON.stringify(pn.map(p => p.name))}, pd: [${pd.join(', ')}], star: ${!!star}, kn: ${JSON.stringify(kn.map(p => p.name))}, kd: [${kd.join(', ')}], dstar: ${!!dstar}}`;
    const jsParams = [...pn.map(p => jsName(p.name)), ...(star ? [jsName(star.name)] : []), ...kn.map(p => jsName(p.name)), ...(dstar ? [jsName(dstar.name)] : [])];

    scope = new PyScope('func', outer, locals, decl);
    if (clsInfo && pn.length) scope.cls = { var: clsInfo, self: pn[0].name };
    const savedLoops = loopStack; loopStack = [];
    const code = stmts(body, '  ');
    loopStack = savedLoops;
    const lets = [...locals].filter(n => !params.some(p => p.name === n)).map(jsName).concat(scope.tmps);
    scope = outer;
    return `$P.fn(function* (${jsParams.join(', ')}) {\n${lets.length ? '  let ' + lets.join(', ') + ';\n' : ''}${code}  return null;\n}, ${sig})`;
  }

  function classDef(s, ind) {
    const outer = scope;
    const clsVar = '$cls' + (++clsN);
    const locals = pyBoundNames(s.body, new Set(), { global: new Set(), nonlocal: new Set() });
    scope = new PyScope('class', outer, locals);
    scope.clsVar = clsVar;
    const body = stmts(s.body, ind + '  ');
    const names = [...locals];
    const lets = names.map(n => '$c_' + n).concat(scope.tmps);
    scope = outer;
    moduleScope().hoist = (moduleScope().hoist || []).concat(clsVar);
    const bases = s.bases.map(ex).join(', ');
    let code = `${ind}${clsVar} = yield* $P.cls(${JSON.stringify(s.name)}, [${bases}], function* () {\n${lets.length ? ind + '  let ' + lets.join(', ') + ';\n' : ''}${body}${ind}  return {${names.map(n => `${JSON.stringify(n)}: $c_${n}`).join(', ')}};\n${ind}});\n`;
    let val = clsVar;
    for (const d of s.decos.slice().reverse()) val = `(yield* $C(${ex(d)}, [${val}], null))`;
    code += `${ind}${nameRef(s.name, true)} = ${val};\n`;
    return code;
  }

  /* ---- statements ---- */
  function stmts(list, ind) { let out = ''; for (const s of list) out += stmt(s, ind); return out; }
  function stmt(s, ind) {
    opts.curLine = s.line;
    const L = `${ind}$P.ln = ${s.line};\n`;
    switch (s.k) {
      case 'Pass': return '';
      case 'Expr':
        if (s.e.k === 'Str' || s.e.k === 'Const' || s.e.k === 'Num') return '';      // docstrings
        return `${L}${ind}${ex(s.e)};\n`;
      case 'Assign': {
        if (s.targets.length === 1 && s.targets[0].k === 'Name') return `${L}${ind}${assign(s.targets[0], ex(s.v))}\n`;
        const t = scope.temp();
        return `${L}${ind}${t} = ${ex(s.v)};\n` + s.targets.map(x => `${ind}${assign(x, t)}\n`).join('');
      }
      case 'Aug': {
        const fn = s.op === '+' ? 'iadd' : BIN[s.op];
        if (s.t.k === 'Name') { const r = nameRef(s.t.id, true); return `${L}${ind}${r} = $P.${fn}(${nameRef(s.t.id)}, ${ex(s.v)});\n`; }
        if (s.t.k === 'Attr') { const o = scope.temp(); return `${L}${ind}${o} = ${ex(s.t.o)}; $P.sa(${o}, ${JSON.stringify(s.t.n)}, $P.${fn}($P.ga(${o}, ${JSON.stringify(s.t.n)}), ${ex(s.v)}));\n`; }
        const o = scope.temp(), k = scope.temp();
        return `${L}${ind}${o} = ${ex(s.t.o)}; ${k} = ${ex(s.t.idx)}; $P.si(${o}, ${k}, $P.${fn}($P.gi(${o}, ${k}), ${ex(s.v)}));\n`;
      }
      case 'If': {
        let code = `${L}${ind}if (${cond(s.test)}) {\n${stmts(s.body, ind + '  ')}${ind}}`;
        if (s.orelse.length) code += ` else {\n${stmts(s.orelse, ind + '  ')}${ind}}`;
        return code + '\n';
      }
      case 'While': {
        const lab = s.orelse.length ? '$L' + (++labelN) : null;
        loopStack.push({ lab });
        // `yield 0` lets the scheduler count CPU time in busy loops.
        const head = s.test.k === 'Const' && s.test.v === 'True' ? 'true' : cond(s.test);
        let code = `${ind}while (${head}) {\n${ind}  $P.ln = ${s.line}; yield 0;\n${stmts(s.body, ind + '  ')}${ind}}\n`;
        loopStack.pop();
        if (lab) code = `${ind}${lab}: {\n${code}${stmts(s.orelse, ind + '  ')}${ind}}\n`;
        return L + code;
      }
      case 'For': {
        const lab = s.orelse.length ? '$L' + (++labelN) : null;
        loopStack.push({ lab });
        let head;
        const it = s.iter;
        // for i in range(...) with literal step: a plain counting loop.
        const isRange = it.k === 'Call' && it.f.k === 'Name' && it.f.id === 'range' && nameRef('range') === '$B.range' && it.args.length >= 1 && it.args.length <= 3 && it.args.every(a => a.k === 'pos') && (it.args.length < 3 || it.args[2].e.k === 'Num') && s.t.k === 'Name';
        if (isRange) {
          const a = it.args.map(x => ex(x.e));
          const start = a.length > 1 ? `$P.int(${a[0]})` : '0', stop = `$P.int(${a.length > 1 ? a[1] : a[0]})`;
          const step = a.length > 2 ? it.args[2].e.v : 1;
          if (step === 0) throw pyErr('ValueError: range() arg 3 must not be zero', s.line);
          const i = scope.temp(), e = scope.temp();
          head = `for (${i} = ${start}, ${e} = ${stop}; ${i} ${step > 0 ? '<' : '>'} ${e}; ${i} += ${step}) {\n${ind}  ${nameRef(s.t.id, true)} = ${i};`;
        } else {
          const v = scope.temp();
          head = `for (${v} of $P.it(${ex(it)})) {\n${ind}  ${assign(s.t, v)}`;
        }
        let code = `${ind}${head} yield 0;\n${stmts(s.body, ind + '  ')}${ind}}\n`;
        loopStack.pop();
        if (lab) code = `${ind}${lab}: {\n${code}${stmts(s.orelse, ind + '  ')}${ind}}\n`;
        return L + code;
      }
      case 'Break': {
        const lp = loopStack[loopStack.length - 1];
        if (!lp) throw pyErr("SyntaxError: 'break' outside loop", s.line);
        return lp.lab ? `${ind}break ${lp.lab};\n` : `${ind}break;\n`;
      }
      case 'Continue':
        if (!loopStack.length) throw pyErr("SyntaxError: 'continue' not properly in loop", s.line);
        return `${ind}continue;\n`;
      case 'Return':
        if (scope.kind !== 'func') throw pyErr("SyntaxError: 'return' outside function", s.line);
        return `${L}${ind}return ${s.v ? ex(s.v) : 'null'};\n`;
      case 'Def': {
        const clsVar = scope.kind === 'class' ? scope.clsVar : null;
        let val = func(s.name, s.params, s.body, false, clsVar);
        for (const d of s.decos.slice().reverse()) {
          const dn = d.k === 'Name' ? nameRef(d.id) : null;
          if (dn === '$B.staticmethod' || dn === '$B.classmethod' || dn === '$B.property') val = `${dn}([${val}])`;
          else val = `(yield* $C(${ex(d)}, [${val}], null))`;
        }
        if (/\.setter$|\.deleter$/.test(s.decos.map(d => (d.k === 'Attr' ? '.' + d.n : '')).join(''))) { /* handled by the property object */ }
        return `${L}${ind}${nameRef(s.name, true)} = ${val};\n`;
      }
      case 'Class': return L + classDef(s, ind);
      case 'Import': return L + s.names.map(n => {
        if (n.as || !n.name.includes('.')) return `${ind}${nameRef(n.as || n.name, true)} = $P.imp(${JSON.stringify(n.name)});\n`;
        return `${ind}${nameRef(n.name.split('.')[0], true)} = $P.imp(${JSON.stringify(n.name.split('.')[0])}); $P.imp(${JSON.stringify(n.name)});\n`;
      }).join('');
      case 'From': {
        if (s.mod === '__future__') return '';
        const m = scope.temp();
        if (s.names === '*') {
          const key = s.mod.replace(/^u(?=time|random|os|json|socket|binascii)/, '');
          if (!PY_STAR[key]) throw pyErr(`SyntaxError: 'from ${s.mod} import *' isn't supported here. Use 'import ${s.mod}' or name what you import.`, s.line);
          return `${L}${ind}${m} = $P.imp(${JSON.stringify(s.mod)});\n` + PY_STAR[key].map(n => `${ind}${nameRef(n, true)} = $P.from(${m}, ${JSON.stringify(n)}, true);\n`).join('');
        }
        return `${L}${ind}${m} = $P.imp(${JSON.stringify(s.mod)});\n` + s.names.map(n => `${ind}${nameRef(n.as || n.name, true)} = $P.from(${m}, ${JSON.stringify(n.name)});\n`).join('');
      }
      case 'Global': case 'Nonlocal': return '';
      case 'Del': return L + s.ts.map(t => {
        if (t.k === 'Name') return `${ind}${nameRef(t.id, true)} = undefined;\n`;
        if (t.k === 'Sub') return `${ind}$P.di(${ex(t.o)}, ${ex(t.idx)});\n`;
        if (t.k === 'Attr') return `${ind}$P.da(${ex(t.o)}, ${JSON.stringify(t.n)});\n`;
        return '';
      }).join('');
      case 'Assert':
        return `${L}${ind}if (!${cond(s.test)}) throw (yield* $P.mkexc($B.AssertionError, [${s.msg ? ex(s.msg) : ''}]));\n`;
      case 'Raise':
        if (!s.e) {
          if (!excStack.length) return `${L}${ind}throw (yield* $P.mkexc($B.RuntimeError, ["No active exception to reraise"]));\n`;
          return `${L}${ind}throw ${excStack[excStack.length - 1]};\n`;
        }
        return `${L}${ind}throw (yield* $P.mkexc(${ex(s.e)}, null));\n`;
      case 'Try': {
        const ev = '$e' + (++labelN), ok = scope.temp();
        let code = `${L}${ind}${ok} = false;\n${ind}try {\n`;
        let inner = `${ind}  try {\n${stmts(s.body, ind + '    ')}${ind}    ${ok} = true;\n${ind}  }`;
        if (s.handlers.length) {
          const pv = scope.temp();
          inner += ` catch (${ev}) {\n${ind}    ${pv} = $P.exc(${ev});\n`;
          excStack.push(ev);
          s.handlers.forEach((h, i) => {
            const test = h.type ? `$P.matches(${pv}, ${ex(h.type)})` : `${pv} !== null`;
            inner += `${ind}    ${i ? 'else ' : ''}if (${test}) {\n`;
            if (h.as) inner += `${ind}      ${nameRef(h.as, true)} = ${pv};\n`;
            inner += stmts(h.body, ind + '      ') + `${ind}    }\n`;
          });
          excStack.pop();
          inner += `${ind}    else throw ${ev};\n${ind}  }\n`;
        } else inner += '\n';
        code += inner;
        if (s.orelse.length) code += `${ind}  if (${ok}) {\n${stmts(s.orelse, ind + '    ')}${ind}  }\n`;
        code += `${ind}}`;
        code += s.fin ? ` finally {\n${stmts(s.fin, ind + '  ')}${ind}}\n` : ' finally {}\n';
        return code;
      }
      case 'With': {
        let code = L, close = '';
        for (const it of s.items) {
          const o = scope.temp();
          code += `${ind}${o} = ${ex(it.e)};\n`;
          code += it.as ? `${ind}${assign(it.as, `(yield* $P.enter(${o}))`)}\n` : `${ind}yield* $P.enter(${o});\n`;
          close = `${ind}yield* $P.exit(${o});\n` + close;
        }
        return `${code}${ind}try {\n${stmts(s.body, ind + '  ')}${ind}} finally {\n${close}${ind}}\n`;
      }
    }
    throw pyErr('SyntaxError: unsupported statement', s.line);
  }

  /* ---- the module ---- */
  const decl = { global: new Set(), nonlocal: new Set() };
  const locals = pyBoundNames(ast, new Set(), decl);
  scope = new PyScope('module', null, locals, { global: new Set(), nonlocal: new Set() });
  const body = stmts(ast, '    ');
  const lets = [...scope.locals].filter(n => n !== '__name__').map(jsName).concat(scope.tmps, scope.hoist || []);
  return `function* $main() {\n  let ${['__name__'].concat(lets).join(', ')};\n  __name__ = "__main__";\n  try {\n${body}  } catch ($top) { yield* $P.top($top); }\n}\n`;
}

/* ---------------------------------------------------------------------
 * Is this source MicroPython? C++ sketches have setup()/loop() or
 * #include; Python ones import modules or use Python-only syntax.
 * ------------------------------------------------------------------- */
function pyIsPython(code) {
  if (/\bvoid\s+(setup|loop)\s*\(|^\s*#\s*(include|define)\b/m.test(code)) return false;
  return /^\s*(import\s+\w|from\s+[\w.]+\s+import\b|def\s+\w+\s*\(.*\)\s*:|while\s+True\s*:|print\s*\()/m.test(code);
}

// Translate a whole program. Returns the JavaScript body for MCU.compile.
function pyTranspile(src) {
  const toks = pyTokenize(src);
  const ast = new PyParser(toks).file();
  const main = pyGen(ast, {});
  return '"use strict";\nconst $P = __pyrt(); const { $C, $M, $t } = $P; const $B = $P.B;\n' + main +
    'function* setup() { yield* $main(); }\nfunction* loop() { yield ["d", 1]; }\n';
}
