/* =====================================================================
 * ESPSIM — workbench UI: state, drawing, editing, running
 * ===================================================================== */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const NS = 'http://www.w3.org/2000/svg';
const GRID = 10;
const WIRE_COLORS = ['#2e9e4f', '#2f74e8', '#e6b422', '#e8743b', '#9c4dcc', '#17a2b8', '#e8e8e8', '#d63c3c', '#222428'];

/* ---------- app state ---------- */
const S = {
  proj: null, sel: new Set(), view: { x: 40, y: 40, k: 1.6 },
  running: false, worker: null, frame: null, wiring: null, drag: null, pan: null,
  undo: [], redo: [], activeBoard: null, wireColor: null, viewMode: 'bread',
  NL: null, netNames: null, clipboard: null, storageOK: true
};

/* ---------- storage (this browser only) ---------- */
const store = {
  get(k) { try { const v = localStorage.getItem('espsim.' + k); return v ? JSON.parse(v) : null; } catch (e) { S.storageOK = false; return null; } },
  set(k, v) { try { localStorage.setItem('espsim.' + k, JSON.stringify(v)); return true; } catch (e) { S.storageOK = false; return false; } },
  del(k) { try { localStorage.removeItem('espsim.' + k); } catch (e) { } }
};
function projIndex() { return store.get('index') || []; }
function saveProject(edited) {
  const p = S.proj; if (!p) return;
  // A course lesson's circuit is only kept once you change it, so walking
  // through a course does not fill My projects with untouched copies.
  if (p.lessonOf && !p.edited && !edited) { $('#saved').textContent = 'Lesson circuit, saved once you change it'; return; }
  if (edited) p.edited = true;
  p.updated = Date.now();
  const ok = store.set('p.' + p.id, p);
  const idx = projIndex().filter(e => e.id !== p.id);
  idx.unshift({ id: p.id, name: p.name, updated: p.updated, board: (p.parts.find(q => PARTS[q.type]?.board) || {}).type || '' });
  store.set('index', idx);
  store.set('last', p.id);
  $('#saved').textContent = ok ? 'Saved in this browser' : 'Not saved: storage unavailable here (use Export → Project file)';
}
let saveTimer = null;
function touch() {
  clearTimeout(saveTimer); saveTimer = setTimeout(() => saveProject(true), 600); $('#saved').textContent = 'Saving…';
  // An open step-by-step guide re-checks the bench after every edit.
  if (S.tut) setTimeout(tutUpdate, 0);
}
const uid = () => Math.random().toString(36).slice(2, 9);
function newProject(name = 'Untitled', data) {
  const p = Object.assign({ id: uid(), name, v: 1, parts: [], wires: [], settings: {}, created: Date.now(), updated: Date.now() }, data || {});
  p.parts.forEach(q => (q.props = q.props || {}));
  return p;
}
function nextId(prefix) {
  let i = 1; const ids = new Set(S.proj.parts.map(p => p.id));
  while (ids.has(prefix + i)) i++;
  return prefix + i;
}

/* ---------- undo / redo ---------- */
const snap = () => JSON.stringify({ parts: S.proj.parts, wires: S.proj.wires });
function checkpoint() { S.undo.push(snap()); if (S.undo.length > 120) S.undo.shift(); S.redo = []; updateToolState(); }
function restore(json) { const d = JSON.parse(json); S.proj.parts = d.parts; S.proj.wires = d.wires; S.sel.clear(); renderAll(); touch(); }
function undo() { if (!S.undo.length || S.running) return; S.redo.push(snap()); restore(S.undo.pop()); }
function redo() { if (!S.redo.length || S.running) return; S.undo.push(snap()); restore(S.redo.pop()); }

/* ---------- coordinates ---------- */
function applyView() { $('#world').setAttribute('transform', `translate(${S.view.x} ${S.view.y}) scale(${S.view.k})`); $('#sch').setAttribute('transform', `translate(${S.view.x} ${S.view.y}) scale(${S.view.k})`); const pat = $('#dots'); pat.setAttribute('patternTransform', `translate(${S.view.x} ${S.view.y}) scale(${S.view.k})`); }
function toWorld(e) { const r = $('#stage').getBoundingClientRect(); return [(e.clientX - r.left - S.view.x) / S.view.k, (e.clientY - r.top - S.view.y) / S.view.k]; }
const snapG = v => Math.round(v / GRID) * GRID;
function partById(id) { return S.proj.parts.find(p => p.id === id); }

/* ---------- netlist cache (rebuilt after edits) ---------- */
function refreshNets() {
  S.NL = buildNetlist(S.proj);
  S.netNames = nameNets(S.proj, S.NL);
  // Flat list of every pin for hit-testing.
  S.pins = [];
  for (const [k, info] of S.NL.pinInfo) S.pins.push({ k, part: info.part, pin: info.pin, x: info.x, y: info.y });
  markCoveredHoles();
}
/* A microcontroller board sitting on a breadboard hides the holes under its
 * body, as on a real bench: you can't push a jumper into a hole that is under
 * the PCB. This marks those holes as covered so nearestPin() skips them.
 * The holes the board's own header pins sit in stay usable (they are part
 * of the connection), and so do holes just outside the board's outline. */
function markCoveredHoles() {
  // World-space outline of each board, from its box() turned by its rotation.
  const outlines = [];
  for (const p of S.proj.parts) {
    const def = PARTS[p.type];
    if (!def || def.cat !== 'Boards') continue;
    const [bx, by, bw, bh] = def.box(p);
    const a = (p.rot || 0) * Math.PI / 2, c = Math.round(Math.cos(a)), sn = Math.round(Math.sin(a));
    const xs = [], ys = [];
    for (const [cx, cy] of [[bx, by], [bx + bw, by], [bx, by + bh], [bx + bw, by + bh]]) {
      xs.push(p.x + cx * c - cy * sn); ys.push(p.y + cx * sn + cy * c);
    }
    outlines.push({ id: p.id, x0: Math.min(...xs) + 1, x1: Math.max(...xs) - 1, y0: Math.min(...ys) + 1, y1: Math.max(...ys) - 1 });
  }
  // Positions of every board pin, so the hole right under a pin stays open.
  const boardPins = new Set(S.pins.filter(q => PARTS[q.part.type].cat === 'Boards').map(q => Math.round(q.x) + ',' + Math.round(q.y)));
  for (const q of S.pins) {
    q.covered = false;
    if (!q.pin.hole || !outlines.length) continue;
    if (boardPins.has(Math.round(q.x) + ',' + Math.round(q.y))) continue;
    q.covered = outlines.some(o => q.x > o.x0 && q.x < o.x1 && q.y > o.y0 && q.y < o.y1);
  }
}
function nearestPin(x, y, r = 5, preferPart = true) {
  let best = null, bd = r * r;
  for (const p of S.pins) {
    if (p.covered) continue; // hidden under a board, can't be wired
    const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    // A part's own leg beats the breadboard hole under it.
    const adj = preferPart && p.pin.hole ? d + 2 : d;
    if (adj <= bd) { bd = adj; best = p; }
  }
  return best;
}

/* ---------- drawing ---------- */
function partSvg(p) {
  const def = PARTS[p.type];
  const [bx, by, bw, bh] = def.box(p);
  return `<g class="part${S.sel.has('p:' + p.id) ? ' sel' : ''}" id="pt-${esc(p.id)}" data-id="${esc(p.id)}" transform="translate(${p.x} ${p.y}) rotate(${(p.rot || 0) * 90})">` +
    def.svg(p) + `<rect class="selbox" x="${bx - 3}" y="${by - 3}" width="${bw + 6}" height="${bh + 6}" rx="3"/></g>`;
}
function renderParts() {
  // Breadboards first so everything sits on top of them.
  const sorted = [...S.proj.parts].sort((a, b) => (PARTS[b.type].breadboard ? 1 : 0) - (PARTS[a.type].breadboard ? 1 : 0));
  $('#gParts').innerHTML = sorted.filter(p => PARTS[p.type]).map(partSvg).join('');
}
function pinPos(ref) {
  const p = partById(ref.p); if (!p) return null;
  const pin = PARTS[p.type].pins(p).find(q => q.n === ref.n); if (!pin) return null;
  return pinWorld(p, pin);
}
function wirePath(w) {
  const a = pinPos(w.a), b = pinPos(w.b);
  if (!a || !b) return null;
  const pts = [a, ...(w.via || []), b];
  return 'M' + pts.map(q => q.join(' ')).join(' L');
}
function wireColorFor(ref) {
  const p = partById(ref.p); if (!p) return WIRE_COLORS[0];
  const pin = PARTS[p.type].pins(p).find(q => q.n === ref.n) || {};
  const n = (pin.label || pin.n || '');
  if (/^(GND|AGND|N|K|IN-|OUT-|BAT-|B-|P-|COM|TN\d+|BN\d+)/.test(n) || pin.gnd) return '#222428';
  if (/^(3V3|5V|VIN|VCC|V\+|VBUS|VSYS|P|IN\+|OUT\+|BAT\+|TP\d+|BP\d+)$/.test(n)) return '#d63c3c';
  return null;
}
function renderWires() {
  let s = '';
  for (const w of S.proj.wires) {
    const d = wirePath(w); if (!d) continue;
    const c = /^#[0-9a-f]{3,8}$/i.test(w.color || '') ? w.color : '#2e9e4f';
    const a = pinPos(w.a), b = pinPos(w.b);
    s += `<g class="wire${S.sel.has('w:' + w.id) ? ' sel' : ''}" data-id="${esc(w.id)}"><path class="hit" d="${d}"/>` +
      `<path class="ln" d="${d}" stroke="rgba(0,0,0,.45)" stroke-width="3.4"/><path class="ln" d="${d}" stroke="${c}" stroke-width="2.2"/>` +
      // a thin light line along the top gives the jumper a round, insulated look
      `<path class="ln" d="${d}" stroke="#fff" stroke-opacity=".28" stroke-width=".6" transform="translate(-.45 -.45)" pointer-events="none"/>` +
      `<circle class="wend" cx="${a[0]}" cy="${a[1]}" r="1.9" fill="url(#esMetal)" stroke="${c}" stroke-width=".8"/><circle class="wend" cx="${b[0]}" cy="${b[1]}" r="1.9" fill="url(#esMetal)" stroke="${c}" stroke-width=".8"/></g>`;
  }
  $('#gWires').innerHTML = s;
}
function renderAll() {
  if (!S.proj) return;
  renderParts(); renderWires(); refreshNets(); applyView();
  $('#empty').style.display = S.proj.parts.length ? 'none' : 'grid';
  $('#pname').value = S.proj.name;
  refreshBoards(); renderInspector(); updateToolState();
  if (S.viewMode === 'sch') renderSchematic();
  if (S.frame) paintFrame(S.frame);
}
function updateToolState() {
  $('#tUndo').disabled = !S.undo.length || S.running; $('#tRedo').disabled = !S.redo.length || S.running;
  const has = S.sel.size > 0 && !S.running;
  $('#tRot').disabled = !has; $('#tDel').disabled = !has; $('#tDup').disabled = !has;
}
function fitView() {
  const ps = S.proj.parts; if (!ps.length) { S.view = { x: 40, y: 40, k: 1.6 }; applyView(); return; }
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of ps) {
    const [bx, by, bw, bh] = PARTS[p.type].box(p);
    for (const [cx, cy] of [[bx, by], [bx + bw, by], [bx, by + bh], [bx + bw, by + bh]]) {
      const [rx, ry] = rotPt(cx, cy, p.rot || 0);
      x0 = Math.min(x0, p.x + rx); y0 = Math.min(y0, p.y + ry); x1 = Math.max(x1, p.x + rx); y1 = Math.max(y1, p.y + ry);
    }
  }
  const r = $('#stage').getBoundingClientRect(), pad = 40;
  const k = Math.max(0.3, Math.min(4, Math.min((r.width - pad * 2) / (x1 - x0 || 1), (r.height - pad * 2 - 40) / (y1 - y0 || 1))));
  S.view = { k, x: (r.width - (x1 - x0) * k) / 2 - x0 * k, y: (r.height - 40 - (y1 - y0) * k) / 2 - y0 * k };
  applyView();
}
function zoomAt(f, cx, cy) {
  const k2 = Math.max(0.25, Math.min(8, S.view.k * f));
  S.view.x = cx - (cx - S.view.x) * (k2 / S.view.k);
  S.view.y = cy - (cy - S.view.y) * (k2 / S.view.k);
  S.view.k = k2; applyView();
}

/* ---------- selection ---------- */
function select(key, add) {
  if (!add) S.sel.clear();
  if (key) { if (add && S.sel.has(key)) S.sel.delete(key); else S.sel.add(key); }
  $$('#gParts .part').forEach(g => g.classList.toggle('sel', S.sel.has('p:' + g.dataset.id)));
  $$('#gWires .wire').forEach(g => g.classList.toggle('sel', S.sel.has('w:' + g.dataset.id)));
  renderInspector(); updateToolState();
  if (key && key.startsWith('p:')) { const p = partById(key.slice(2)); if (p && PARTS[p.type].board) { S.activeBoard = p.id; refreshBoards(); } }
}
function selectedParts() { return [...S.sel].filter(k => k.startsWith('p:')).map(k => partById(k.slice(2))).filter(Boolean); }

/* ---------- editing operations ---------- */
function addPart(type, x, y) {
  if (S.running) return;
  checkpoint();
  const def = PARTS[type];
  const id = nextId(def.ref.toLowerCase().replace(/[^a-z]/g, '') || 'u');
  const props = {};
  for (const [k, v] of Object.entries(def.props)) props[k] = v.def;
  const p = { id, type, x: snapG(x), y: snapG(y), rot: 0, props };
  if (def.board) { p.code = defaultSketch(type); if (!S.activeBoard) S.activeBoard = id; }
  S.proj.parts.push(p);
  renderAll(); select('p:' + id); touch();
}
function defaultSketch(type) {
  const m = PARTS[type].mcu;
  return `void setup() {\n  Serial.begin(${m.family === 'avr' ? 9600 : 115200});\n  pinMode(LED_BUILTIN, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(LED_BUILTIN, HIGH);\n  delay(500);\n  digitalWrite(LED_BUILTIN, LOW);\n  delay(500);\n}\n`;
}
function deleteSelected() {
  if (S.running || !S.sel.size) return;
  checkpoint();
  const pids = new Set(selectedParts().map(p => p.id));
  const wids = new Set([...S.sel].filter(k => k.startsWith('w:')).map(k => k.slice(2)));
  S.proj.parts = S.proj.parts.filter(p => !pids.has(p.id));
  S.proj.wires = S.proj.wires.filter(w => !wids.has(w.id) && !pids.has(w.a.p) && !pids.has(w.b.p));
  if (pids.has(S.activeBoard)) S.activeBoard = null;
  S.sel.clear(); renderAll(); touch();
}
/* Layering: parts are drawn in the order of S.proj.parts, so moving a part
 * to the end of the list puts it on top and to the start puts it underneath.
 * The order is saved with the project. */
function restackSelected(front) {
  if (S.running) return;
  const ids = new Set(selectedParts().map(p => p.id)); if (!ids.size) return;
  checkpoint();
  const sel = S.proj.parts.filter(p => ids.has(p.id)), rest = S.proj.parts.filter(p => !ids.has(p.id));
  S.proj.parts = front ? [...rest, ...sel] : [...sel, ...rest];
  renderAll(); touch();
}
/* Clear all: empties the bench after a confirmation. Undo brings it back. */
function clearAll() {
  if (S.running) stopSim();
  if (!S.proj.parts.length && !S.proj.wires.length) return;
  modal('Clear the bench', `<p>Remove all ${S.proj.parts.length} parts and ${S.proj.wires.length} wires from this project? Undo (Ctrl+Z) brings them back.</p><div class="row"><button class="btn stop" id="clrGo">Clear all</button><button class="btn" data-close>Cancel</button></div>`);
  $('#clrGo').onclick = () => { checkpoint(); S.proj.parts = []; S.proj.wires = []; S.activeBoard = null; S.sel.clear(); closeModals(); renderAll(); touch(); };
}
function rotateSelected() {
  if (S.running) return;
  const ps = selectedParts(); if (!ps.length) return;
  checkpoint();
  for (const p of ps) p.rot = ((p.rot || 0) + 1) % 4;
  renderAll(); touch();
}
function duplicateSelected() {
  if (S.running) return;
  const ps = selectedParts(); if (!ps.length) return;
  checkpoint();
  const map = {}; const newSel = [];
  for (const p of ps) {
    const c = JSON.parse(JSON.stringify(p));
    c.id = nextId(PARTS[p.type].ref.toLowerCase().replace(/[^a-z]/g, '') || 'u'); c.x += 40; c.y += 40;
    map[p.id] = c.id; S.proj.parts.push(c); newSel.push('p:' + c.id);
  }
  for (const w of [...S.proj.wires]) if (map[w.a.p] && map[w.b.p]) S.proj.wires.push({ id: uid(), a: { p: map[w.a.p], n: w.a.n }, b: { p: map[w.b.p], n: w.b.n }, color: w.color, via: (w.via || []).map(([x, y]) => [x + 40, y + 40]) });
  renderAll(); S.sel = new Set(newSel); select(newSel[0], true); select(newSel[0], true); touch();
}
function copySel() { const ps = selectedParts(); if (!ps.length) return; const ids = new Set(ps.map(p => p.id)); S.clipboard = { parts: JSON.parse(JSON.stringify(ps)), wires: JSON.parse(JSON.stringify(S.proj.wires.filter(w => ids.has(w.a.p) && ids.has(w.b.p)))) }; }
function pasteClip() {
  if (!S.clipboard || S.running) return;
  checkpoint();
  const map = {};
  for (const p of S.clipboard.parts) { const c = JSON.parse(JSON.stringify(p)); c.id = nextId(PARTS[p.type].ref.toLowerCase().replace(/[^a-z]/g, '') || 'u'); c.x += 60; c.y += 60; map[p.id] = c.id; S.proj.parts.push(c); }
  for (const w of S.clipboard.wires) S.proj.wires.push({ id: uid(), a: { p: map[w.a.p], n: w.a.n }, b: { p: map[w.b.p], n: w.b.n }, color: w.color });
  S.sel = new Set(Object.values(map).map(i => 'p:' + i)); renderAll(); touch();
}

/* ---------- pointer interaction on the bench ---------- */
function setupBench() {
  const st = $('#stage');
  let down = null;
  st.addEventListener('pointerdown', e => {
    if (S.viewMode === 'sch') { S.pan = { sx: e.clientX, sy: e.clientY, vx: S.view.x, vy: S.view.y }; st.setPointerCapture(e.pointerId); return; }
    if (e.button === 1 || (e.button === 0 && S.space)) { S.pan = { sx: e.clientX, sy: e.clientY, vx: S.view.x, vy: S.view.y }; st.classList.add('panning'); st.setPointerCapture(e.pointerId); return; }
    if (e.button !== 0) return;
    const [x, y] = toWorld(e);
    down = { x, y, cx: e.clientX, cy: e.clientY, moved: false, t: e.target };
    st.setPointerCapture(e.pointerId);
    const partEl = e.target.closest && e.target.closest('.part');
    // While running, clicks operate the parts instead of editing them.
    if (S.running) {
      if (partEl) {
        const p = partById(partEl.dataset.id), def = PARTS[p.type];
        select('p:' + p.id);
        const [lx, ly] = rotPt(x - p.x, y - p.y, (4 - (p.rot || 0)) % 4);
        if (def.interact === 'press') { simInput(p.id, 'press', true); down.release = () => simInput(p.id, 'press', false); }
        else if (def.interact === 'toggle') simInput(p.id, 'toggle', true);
        else if (def.interact === 'keys' && def.hitKey) { const k = def.hitKey(lx, ly); if (k) { simInput(p.id, k, true); down.release = () => simInput(p.id, k, false); } }
        else if (def.hitKey) { const k = def.hitKey(lx, ly); if (k) simInput(p.id, k, true); }
        if (S.frame && S.frame.vis[p.id] && S.frame.vis[p.id].dead && p.type === 'led') simInput(p.id, 'repair', true);
        // Parts with a live control (pots, sensors…) and no click action:
        // dragging on the part itself turns the knob / changes the reading.
        const ctl = !def.interact && !def.hitKey && benchControl(p);
        if (ctl) down.knob = { p, c: ctl, v0: liveValue(p, ctl) };
      } else down.pan = { vx: S.view.x, vy: S.view.y };
      return;
    }
    if (S.wiring) return; // handled on pointerup
    const pin = nearestPin(x, y, 4.5 / Math.min(1, S.view.k / 1.6));
    if (pin) { down.pin = pin; return; }
    if (partEl) {
      const id = partEl.dataset.id;
      if (!S.sel.has('p:' + id)) select('p:' + id, e.shiftKey);
      else if (e.shiftKey) { select('p:' + id, true); return; }
      const moving = selectedParts();
      // Dragging a breadboard carries the parts plugged into it.
      const carry = new Set(moving.map(p => p.id));
      for (const p of moving) if (PARTS[p.type].breadboard) for (const q of pluggedInto(p)) carry.add(q.id);
      S.drag = { ids: [...carry], start: [...carry].map(i => { const q = partById(i); return [q.x, q.y]; }), x, y, snapshot: snap() };
      return;
    }
    const wireEl = e.target.closest && e.target.closest('.wire');
    if (wireEl) { select('w:' + wireEl.dataset.id, e.shiftKey); return; }
    if (!e.shiftKey) select(null);
    down.pan = { vx: S.view.x, vy: S.view.y };
  });
  st.addEventListener('pointermove', e => {
    if (S.pan) { S.view.x = S.pan.vx + e.clientX - S.pan.sx; S.view.y = S.pan.vy + e.clientY - S.pan.sy; applyView(); return; }
    const [x, y] = toWorld(e);
    if (down) {
      if (Math.hypot(e.clientX - down.cx, e.clientY - down.cy) > 3) down.moved = true;
      if (down.knob) {
        // right or up = more; 240 screen pixels sweep the whole range
        const { p, c, v0 } = down.knob, span = c.max - c.min;
        const frac = ((e.clientX - down.cx) - (e.clientY - down.cy)) / 240;
        setLive(p, c, v0 + frac * span, e);
        return;
      }
      if (down.pan && down.moved) { S.view.x = down.pan.vx + e.clientX - down.cx; S.view.y = down.pan.vy + e.clientY - down.cy; applyView(); st.classList.add('panning'); return; }
      if (down.pin && down.moved && !S.wiring) startWire(down.pin);
      if (S.drag) {
        const dx = snapG(x - S.drag.x), dy = snapG(y - S.drag.y);
        S.drag.ids.forEach((id, i) => { const p = partById(id); p.x = S.drag.start[i][0] + dx; p.y = S.drag.start[i][1] + dy; const g = $('#pt-' + id); if (g) g.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${(p.rot || 0) * 90})`); });
        renderWires();
        return;
      }
    }
    if (S.wiring) updateRubber(x, y);
    hover(e, x, y);
  });
  st.addEventListener('pointerup', e => {
    st.classList.remove('panning');
    if (S.pan) { S.pan = null; return; }
    const [x, y] = toWorld(e);
    if (down && down.release) down.release();
    if (S.drag) {
      const moved = S.drag.ids.some((id, i) => { const p = partById(id); return p.x !== S.drag.start[i][0] || p.y !== S.drag.start[i][1]; });
      if (moved) { S.undo.push(S.drag.snapshot); S.redo = []; refreshNets(); touch(); updateToolState(); }
      S.drag = null;
    } else if (S.wiring) {
      const pin = nearestPin(x, y, 5);
      if (pin && !(pin.part.id === S.wiring.from.p && pin.pin.n === S.wiring.from.n)) finishWire(pin);
      else if (down && !down.moved) S.wiring.via.push([snapG(x), snapG(y)]);
      else if (down && down.moved && down.pin && !pin) { /* dragged from a pin into space: keep wiring with a bend */ S.wiring.via.push([snapG(x), snapG(y)]); }
    } else if (down && down.pin && !down.moved && !S.running) startWire(down.pin);
    down = null;
  });
  st.addEventListener('wheel', e => {
    e.preventDefault();
    // While running, scrolling over a part with a live control adjusts it.
    if (S.running && !e.ctrlKey) {
      const partEl = e.target.closest && e.target.closest('.part');
      const p = partEl && partById(partEl.dataset.id), c = p && !PARTS[p.type].interact && benchControl(p);
      if (c) { setLive(p, c, liveValue(p, c) - Math.sign(e.deltaY) * (c.max - c.min) / 50, e); return; }
    }
    const r = st.getBoundingClientRect();
    if (e.ctrlKey || !e.shiftKey) zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    else { S.view.x -= e.deltaY; applyView(); }
  }, { passive: false });
  st.addEventListener('pointerleave', () => { $('#tip').style.display = 'none'; clearHover(); });
  st.addEventListener('dblclick', e => {
    if (S.running) return;
    const partEl = e.target.closest && e.target.closest('.part');
    if (partEl) { const p = partById(partEl.dataset.id); if (PARTS[p.type].board) showTab('code'); else showTab('insp'); }
  });
}
// Parts whose every pin sits in one of this breadboard's holes.
function pluggedInto(bb) {
  const holes = new Set(PARTS[bb.type].pins(bb).map(h => { const [x, y] = pinWorld(bb, h); return x + ',' + y; }));
  return S.proj.parts.filter(p => p !== bb && !PARTS[p.type].breadboard && PARTS[p.type].pins(p).length && PARTS[p.type].pins(p).every(pn => holes.has(pinWorld(p, pn).join(','))));
}

/* ---------- wiring ---------- */
function startWire(pin) {
  S.wiring = { from: { p: pin.part.id, n: pin.pin.n }, via: [], x0: pin.x, y0: pin.y };
  $('#gOver').innerHTML = `<path id="rubber" fill="none" stroke="${S.wireColor || '#2e9e4f'}" stroke-width="2.2" stroke-dasharray="4 3" stroke-linecap="round"/>`;
  setBanner('Click another pin to finish the wire. Click empty space to add a bend. Esc cancels.');
}
function updateRubber(x, y) {
  const pts = [[S.wiring.x0, S.wiring.y0], ...S.wiring.via, [x, y]];
  const r = $('#rubber'); if (r) r.setAttribute('d', 'M' + pts.map(p => p.join(' ')).join(' L'));
}
function finishWire(pin) {
  checkpoint();
  const a = S.wiring.from, b = { p: pin.part.id, n: pin.pin.n };
  let color = S.wireColor || wireColorFor(a) || wireColorFor(b);
  if (!color) color = WIRE_COLORS[S.proj.wires.length % 6];
  S.proj.wires.push({ id: uid(), a, b, color, via: S.wiring.via });
  document.body.classList.add('hint-done'); store.set('hintDone', 1);   // first wire: the hint has done its job
  cancelWire(); renderWires(); refreshNets(); touch();
}
function cancelWire() { S.wiring = null; $('#gOver').innerHTML = ''; setBanner(''); }

/* ---------- hover read-outs ---------- */
let hoverKey = null;
function clearHover() { const o = $('#hoverHl'); if (o) o.remove(); hoverKey = null; }
function hover(e, x, y) {
  const tip = $('#tip');
  const pin = nearestPin(x, y, 5);
  if (!pin) { tip.style.display = 'none'; clearHover(); return; }
  const net = S.NL.netOf.get(pin.k);
  const def = PARTS[pin.part.type];
  let txt = def.breadboard ? `Hole ${pin.pin.n}` : `${def.name}: ${pin.pin.label || pin.pin.n}`;
  if (!def.breadboard && pin.pin.gpio != null) txt += ` (GPIO ${pin.pin.gpio})`;
  if (net != null && S.netNames) txt += `, net ${S.netNames[net]}`;
  if (S.running && S.frame && S.frame.nets && net != null) txt += `, ${(+S.frame.nets[net]).toFixed(2)} V`;
  tip.textContent = txt;
  const r = $('#bench').getBoundingClientRect();
  tip.style.left = Math.min(e.clientX - r.left + 14, r.width - 260) + 'px'; tip.style.top = (e.clientY - r.top + 14) + 'px'; tip.style.display = 'block';
  if (hoverKey === pin.k) return;
  clearHover(); hoverKey = pin.k;
  // Highlight every hole and pin electrically joined to this one.
  if (net == null) return;
  const g = document.createElementNS(NS, 'g'); g.id = 'hoverHl'; g.setAttribute('pointer-events', 'none');
  let s = '';
  for (const k of S.NL.nets[net].pins) { const i = S.NL.pinInfo.get(k); s += `<rect x="${i.x - 2.3}" y="${i.y - 2.3}" width="4.6" height="4.6" fill="none" stroke="#2fd17a" stroke-width="1"/>`; }
  g.innerHTML = s; $('#world').appendChild(g);
}

/* ---------- banners ---------- */
let bannerTimer = null;
function setBanner(msg, err, ms) {
  const b = $('#banner');
  b.textContent = msg; b.className = err ? 'err' : ''; b.style.display = msg ? 'block' : 'none';
  clearTimeout(bannerTimer); if (ms) bannerTimer = setTimeout(() => setBanner(''), ms);
}

/* ---------- keyboard ---------- */
function setupKeys() {
  addEventListener('keydown', e => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || document.activeElement.isContentEditable;
    if (e.key === ' ' && !typing) { S.space = true; e.preventDefault(); }
    if (typing) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') { if (S.wiring) cancelWire(); else select(null); closeModals(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); deleteSelected(); }
    else if (e.key === 'r' || e.key === 'R') { if (!mod) rotateSelected(); }
    else if (e.key === ']' && !mod) restackSelected(true);
    else if (e.key === '[' && !mod) restackSelected(false);
    else if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelected(); }
    else if (mod && e.key.toLowerCase() === 'c') { copySel(); }
    else if (mod && e.key.toLowerCase() === 'v') { pasteClip(); }
    else if (e.key === 'f' || e.key === 'F') fitView();
    else if (e.key === '+' || e.key === '=') zoomAt(1.2, $('#stage').clientWidth / 2, $('#stage').clientHeight / 2);
    else if (e.key === '-') zoomAt(1 / 1.2, $('#stage').clientWidth / 2, $('#stage').clientHeight / 2);
  });
  addEventListener('keyup', e => { if (e.key === ' ') S.space = false; });
}

/* ---------- running the simulation ---------- */
let audio = null;
/* ---------- adjusting live controls on the bench ----------
 * The inspector has sliders for every live control; these helpers let the
 * same first control be changed by dragging or scrolling on the part. */
function benchControl(p) {
  const def = PARTS[p.type];
  return def.controls ? def.controls(p).find(c => c.type !== 'hold') || null : null;
}
function liveValue(p, c) { return (p.state && p.state[c.key]) ?? c.def; }
function setLive(p, c, v, e) {
  // clamp to the range and round to the control's step
  v = Math.min(c.max, Math.max(c.min, Math.round(v / c.step) * c.step));
  v = +v.toFixed(6);
  p.state = Object.assign(p.state || {}, { [c.key]: v });
  simInput(p.id, c.key, v);
  const sl = $('#cc-' + c.key), out = $('#cv-' + c.key);
  if (sl) sl.value = v;
  if (out) out.textContent = v;
  const tip = $('#tip');
  if (tip) {
    tip.textContent = `${c.label}: ${v}`; tip.style.display = 'block';
    if (e) { const r = $('#stage').getBoundingClientRect(); tip.style.left = (e.clientX - r.left + 14) + 'px'; tip.style.top = (e.clientY - r.top + 14) + 'px'; }
  }
  touch();
}
function simInput(id, key, value) { if (S.worker) S.worker.postMessage({ type: 'input', id, key, value }); }
function makeWorker() {
  // The worker runs the same core code as this page, from a blob URL.
  const src = document.getElementById('core').textContent + '\n' + document.getElementById('workerSrc').textContent;
  const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
  w.onmessage = e => onWorker(e.data);
  w.onerror = e => { setBanner('Simulator error: ' + e.message, true); stopSim(); };
  return w;
}
function runSim() {
  if (S.running) { stopSim(); return; }
  if (!S.proj.parts.length) { setBanner('Add some parts first.', false, 2500); return; }
  syncEditor();
  if (S.wiring) cancelWire();
  try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) { audio = null; }
  S.worker = S.worker || makeWorker();
  S.running = true; S.frame = null; S.serialBoard = null;
  document.body.classList.add('running'); $('#bench').classList.add('running');
  $('#runBtn').textContent = 'Stop'; $('#runBtn').className = 'btn stop';
  clearCodeError(); setBanner('');
  S.worker.postMessage({ type: 'speed', v: +$('#speed').value });
  // A board compiled earlier whose code has since changed falls back to the
  // translator; say so, so nobody wonders why a compile "didn't take".
  for (const b of boards()) if (b.firmware && b.firmware.hash !== codeHash((b.code || '').trim())) setBanner('The code changed since the last Compile, so it runs through the built-in translator. Compile again to run the compiled firmware.', false, 6000);
  S.worker.postMessage({ type: 'start', project: JSON.parse(JSON.stringify(S.proj)) });
  updateToolState(); renderInspector();
  if (S.tut) tutUpdate();
}
function stopSim() {
  if (S.worker) S.worker.postMessage({ type: 'stop' });
  S.paused = null; $('#dbgBar').style.display = 'none'; $('#dbgVars').style.display = 'none'; paintEditor();
  S.running = false;
  document.body.classList.remove('running'); $('#bench').classList.remove('running');
  $('#runBtn').textContent = 'Run'; $('#runBtn').className = 'btn pri';
  stopSounds();
  // Return every part to its resting look.
  S.frame = null;
  for (const p of S.proj.parts) { const def = PARTS[p.type], g = $('#pt-' + p.id); if (def && def.paint && g) try { def.paint(p, g, {}); } catch (e) { } }
  updateToolState(); renderInspector();
}
function onWorker(m) {
  if (m.type === 'frame') {
    S.frame = m;
    paintFrame(m);
    $('#clock').textContent = m.t.toFixed(3) + ' s' + (m.speed < 0.95 * +$('#speed').value ? ` (${(m.speed * 100 / +$('#speed').value).toFixed(0)}% speed)` : '');
    for (const [b, txt] of Object.entries(m.serial || {})) appendSerial(txt, b);
    if (m.warn && m.warn.length) setBanner(m.warn[0], false, 5000);
    liveInspector();
    lessonTick();
  } else if (m.type === 'error') {
    if (m.board) { const p = partById(m.board); if (p) { S.activeBoard = p.id; refreshBoards(); } }
    showCodeError(m.msg, m.line);
    setBanner((m.compile ? 'Sketch did not compile: ' : 'Sketch stopped: ') + m.msg, true);
    if (m.compile || !m.board) stopSim();
    if (m.compile) showTab('code');
  } else if (m.type === 'break') {
    debugPaused(m.board, m.data.line, m.data.vars);
  } else if (m.type === 'firmware') {
    // The desktop app's compiled machine code is running, not the translator.
    setBanner('Running the compiled firmware on the simulated ATmega328P.', false, 3500);
  } else if (m.type === 'reset') {
    // board (re)started
  } else if (m.type === 'nvs') {
    const p = partById(m.board); if (p) { p.nvs = m.data; touch(); }
  } else if (m.type === 'wifi') {
    S.wifi = m.data;
    $('#wifiState').textContent = `Connected to "${m.data.ssid}" (simulated). Board address: ${m.data.ip}`;
    $('#url').value = `http://${m.data.ip}/`;
  } else if (m.type === 'server') {
    setBanner('The sketch started a web server — open the Browser tab.', false, 4000);
  } else if (m.type === 'http') {
    onHttp(m.data);
  }
}
function paintFrame(m) {
  for (const p of S.proj.parts) {
    const def = PARTS[p.type]; if (!def || !def.paint) continue;
    const vis = m.vis[p.id]; if (!vis) continue;
    const g = $('#pt-' + p.id); if (!g) continue;
    try { def.paint(p, g, vis); } catch (e) { }
  }
  updateSounds(m);
}

/* ---------- sound (buzzers, alarms, relay clicks) ---------- */
const voices = new Map();
function updateSounds(m) {
  if (!audio) return;
  const want = new Map();
  for (const p of S.proj.parts) {
    const v = m.vis[p.id]; if (!v) continue;
    if (v.f > 20 && (p.type === 'buzzer' || p.type === 'cell_checker')) want.set(p.id, { f: Math.min(v.f, 12000), vol: 0.05 * (v.vol ?? 1) });
    if (p.type === 'relay' && v.click && v.click !== voices.get('click' + p.id)) { voices.set('click' + p.id, v.click); click(); }
  }
  for (const [id, o] of voices) if (!id.startsWith('click') && !want.has(id)) { o.osc.stop(); voices.delete(id); }
  for (const [id, w] of want) {
    let o = voices.get(id);
    if (!o) { const osc = audio.createOscillator(), gn = audio.createGain(); osc.type = 'square'; osc.connect(gn); gn.connect(audio.destination); osc.start(); o = { osc, gn }; voices.set(id, o); }
    o.osc.frequency.setTargetAtTime(w.f, audio.currentTime, 0.005);
    o.gn.gain.setTargetAtTime(w.vol, audio.currentTime, 0.01);
  }
}
function click() {
  const len = 0.02, buf = audio.createBuffer(1, audio.sampleRate * len, audio.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) * 0.4;
  const s = audio.createBufferSource(); s.buffer = buf; s.connect(audio.destination); s.start();
}
function stopSounds() { for (const [id, o] of voices) if (o.osc) o.osc.stop(); voices.clear(); }

/* =====================================================================
 * ESPSIM — side panels: parts bin, code editor, serial, inspector, browser
 * ===================================================================== */

/* ---------- tabs & panel resize ---------- */
function showTab(name) {
  $$('#tabs [role=tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === name));
  $$('.pane').forEach(p => p.classList.toggle('on', p.id === 'p-' + name));
  if (name === 'check') runChecks();
  if (name === 'learn') renderLearn();
  document.body.classList.toggle('learning', name === 'learn');   // the Learn panel is wider
  if (name === 'serial') drawPlot();
  try { localStorage.setItem('espsim.tab', name); } catch (e) { }
}
function setupTabs() {
  $$('#tabs [role=tab]').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
  const grip = $('#grip');
  grip.addEventListener('pointerdown', e => {
    grip.setPointerCapture(e.pointerId);
    const mv = ev => { const w = Math.max(300, Math.min(innerWidth * 0.6, innerWidth - ev.clientX)); document.documentElement.style.setProperty('--rw', w + 'px'); };
    grip.addEventListener('pointermove', mv);
    grip.addEventListener('pointerup', () => grip.removeEventListener('pointermove', mv), { once: true });
  });
}

/* ---------- parts bin ---------- */
const CAT_ORDER = ['Boards', 'Basics', 'Inputs', 'Sensors', 'Outputs', 'Semiconductors', 'Logic', 'Power', 'Instruments'];
function miniSvg(type, w = 44, h = 34) {
  const def = PARTS[type], p = { type, props: {}, rot: 0, x: 0, y: 0 };
  for (const [k, v] of Object.entries(def.props)) p.props[k] = v.def;
  const [bx, by, bw, bh] = def.box(p), pad = 4;
  return `<svg viewBox="${bx - pad} ${by - pad} ${bw + pad * 2} ${bh + pad * 2}" width="${w}" height="${h}" aria-hidden="true">${def.svg(p)}</svg>`;
}
const HUES = ['#5aa9ff', '#3ecf7a', '#f2b84b', '#ff7a6b', '#b48cff', '#2dd4bf', '#ff8fc7', '#9bd65a', '#ffa45c', '#7fb2ff'];
function hueOf(name) { let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return HUES[h % HUES.length]; }
function binFolded() { return new Set(store.get('binFolded') || []); }
function renderBin() {
  const q = $('#binSearch').value.trim().toLowerCase();
  let html = '';
  for (const cat of CAT_ORDER) {
    const items = PART_ORDER.filter(t => PARTS[t].cat === cat && (!q || (PARTS[t].name + ' ' + PARTS[t].desc + ' ' + t).toLowerCase().includes(q)));
    if (!items.length) continue;
    // Headings fold: a folded category shows only its heading. Searching
    // opens every category so matches are never hidden. Saved per browser.
    const shut = !q && binFolded().has(cat);
    html += `<button class="cat" data-fold="${esc(cat)}" aria-expanded="${!shut}"><i aria-hidden="true">${shut ? '▸' : '▾'}</i><b class="dot" style="background:${hueOf(cat)}"></b>${cat}<span class="count">${items.length}</span></button>`;
    if (!shut) for (const t of items) html += `<div class="item" draggable="true" data-type="${t}" tabindex="0" role="button" aria-label="Add ${esc(PARTS[t].name)}" title="${esc(PARTS[t].desc || '')}">${miniSvg(t)}<div><b>${esc(PARTS[t].name)}</b><span>${esc(PARTS[t].desc || '')}</span></div></div>`;
  }
  $('#binList').innerHTML = html || '<p class="note" style="padding:10px">No parts match.</p>';
  if ($('#binFold')) $('#binFold').textContent = binFolded().size ? 'Expand all' : 'Collapse all';
}
function setupBin() {
  renderBin();
  $('#binSearch').addEventListener('input', renderBin);
  const list = $('#binList');
  list.addEventListener('dragstart', e => { const it = e.target.closest('.item'); if (it) e.dataTransfer.setData('text/espsim-part', it.dataset.type); });
  const dropAt = (type, cx, cy) => {
    const def = PARTS[type], p = { type, props: {}, rot: 0 };
    const [bx, by, bw, bh] = def.box(p);
    const r = $('#stage').getBoundingClientRect();
    addPart(type, (cx - r.left - S.view.x) / S.view.k - bx - bw / 2, (cy - r.top - S.view.y) / S.view.k - by - bh / 2);
  };
  // Click (or Enter) adds the part in the middle of the view.
  const addCentre = it => { const r = $('#stage').getBoundingClientRect(); dropAt(it.dataset.type, r.left + r.width / 2, r.top + r.height / 2); document.body.classList.remove('binopen'); };
  list.addEventListener('click', e => {
    const f = e.target.closest('[data-fold]');
    if (f) { const set = binFolded(); set.has(f.dataset.fold) ? set.delete(f.dataset.fold) : set.add(f.dataset.fold); store.set('binFolded', [...set]); renderBin(); return; }
    const it = e.target.closest('.item'); if (it) addCentre(it);
  });
  // Collapse all / expand all
  $('#binFold').onclick = () => { const all = CAT_ORDER.filter(c => PART_ORDER.some(t => PARTS[t].cat === c)); store.set('binFolded', binFolded().size >= all.length ? [] : all); renderBin(); };
  list.addEventListener('keydown', e => { if (e.key === 'Enter') { const it = e.target.closest('.item'); if (it) addCentre(it); } });
  const st = $('#stage');
  st.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/espsim-part')) e.preventDefault(); });
  st.addEventListener('drop', e => { const t = e.dataTransfer.getData('text/espsim-part'); if (t) { e.preventDefault(); dropAt(t, e.clientX, e.clientY); } });
  $('#binbtn').addEventListener('click', () => document.body.classList.toggle('binopen'));
}

/* ---------- code editor ---------- */
const KW = /\b(void|if|else|for|while|do|return|break|continue|switch|case|default|true|false|const|static|volatile|new|struct|class|unsigned|signed|sizeof|nullptr|NULL)\b/;
const TY = /\b(int|long|short|float|double|char|byte|bool|boolean|String|word|size_t|u?int(8|16|32|64)_t|Servo|LiquidCrystal_I2C|Adafruit_\w+|DHT|WebServer|Preferences|Keypad)\b/;
// MicroPython keywords and the names of its common modules/classes.
const PY_HL_KW = /^(False|None|True|and|as|assert|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield)$/;
const PY_HL_TY = /^(machine|time|utime|Pin|PWM|ADC|DAC|I2C|SoftI2C|UART|Timer|RTC|WDT|TouchPad|network|socket|neopixel|NeoPixel|dht|DHT11|DHT22|ssd1306|SSD1306_I2C|onewire|ds18x20|DS18X20|math|random|int|float|str|list|dict|tuple|bytes|bytearray|bool|self)$/;
function highlightPy(src) {
  // Python: # comments, '…' "…" '''…''' strings (with prefixes), numbers, calls.
  const re = /(#[^\n]*)|((?:[rRbBfFuU]{1,2})?(?:'''[\s\S]*?'''|"""[\s\S]*?"""|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"))|\b(\d[\w.]*)\b|\b([A-Za-z_]\w*)\b(?=\s*\()|\b([A-Za-z_]\w*)\b|(@\w+)/g;
  let out = '', last = 0, m;
  while ((m = re.exec(src))) {
    out += esc(src.slice(last, m.index));
    const t = esc(m[0]);
    if (m[1]) out += `<span class="c">${t}</span>`;
    else if (m[2]) out += `<span class="s">${t}</span>`;
    else if (m[3]) out += `<span class="n">${t}</span>`;
    else if (m[4]) out += PY_HL_KW.test(m[4]) ? `<span class="k">${t}</span>` : PY_HL_TY.test(m[4]) ? `<span class="ty">${t}</span>` : `<span class="fn">${t}</span>`;
    else if (m[5]) out += PY_HL_KW.test(m[5]) ? `<span class="k">${t}</span>` : PY_HL_TY.test(m[5]) ? `<span class="ty">${t}</span>` : t;
    else out += `<span class="pp">${t}</span>`;
    last = re.lastIndex;
  }
  return out + esc(src.slice(last)) + '\n';
}
function highlight(src) {
  if (pyIsPython(src)) return highlightPy(src);
  // A small single-pass tokenizer; output is escaped before wrapping.
  const re = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(^[ \t]*#[^\n]*)|\b(\d[\w.]*)\b|\b([A-Za-z_]\w*)\b(?=\s*\()|\b([A-Za-z_]\w*)\b/gm;
  let out = '', last = 0, m;
  while ((m = re.exec(src))) {
    out += esc(src.slice(last, m.index));
    const t = esc(m[0]);
    if (m[1]) out += `<span class="c">${t}</span>`;
    else if (m[2]) out += `<span class="s">${t}</span>`;
    else if (m[3]) out += `<span class="pp">${t}</span>`;
    else if (m[4]) out += `<span class="n">${t}</span>`;
    else if (m[5]) out += KW.test(m[5]) ? `<span class="k">${t}</span>` : `<span class="fn">${t}</span>`;
    else if (m[6]) out += KW.test(m[6]) ? `<span class="k">${t}</span>` : TY.test(m[6]) ? `<span class="ty">${t}</span>` : t;
    last = re.lastIndex;
  }
  return out + esc(src.slice(last)) + '\n';
}
let errLine = null;
function paintEditor() {
  const ed = $('#ed'), src = ed.value;
  $('#hl').innerHTML = highlight(src);
  const n = src.split('\n').length;
  let g = '';
  // line classes: error, breakpoint (red dot), the line the sketch is paused on
  const b = activeBoardPart(), bps = new Set((b && b.bps) || []);
  const cur = S.paused && b && S.paused.board === b.id ? S.paused.line : null;
  for (let i = 1; i <= n; i++) {
    const cls = [i === errLine && 'err', bps.has(i) && 'bp', i === cur && 'cur'].filter(Boolean).join(' ');
    g += `<div data-l="${i}"${cls ? ` class="${cls}"` : ''}>${i}</div>`;
  }
  $('#gutter').innerHTML = g;
  // Size the textarea to its content so the outer box scrolls both layers together.
  ed.style.height = Math.max($('#edBox').clientHeight, n * 20 + 24) + 'px';
  ed.style.width = Math.max($('#edBox').clientWidth, $('#hl').scrollWidth) + 'px';
}
function boards() { return S.proj ? S.proj.parts.filter(p => PARTS[p.type] && PARTS[p.type].board) : []; }
function activeBoardPart() { const b = boards(); return b.find(p => p.id === S.activeBoard) || b[0] || null; }
function refreshBoards() {
  const bs = boards();
  const sel = $('#boardSel');
  if (!bs.length) {
    sel.innerHTML = '<option>No board</option>'; sel.disabled = true;
    $('#ed').value = '// Add a microcontroller board (ESP32, Arduino, Pico or STM32)\n// from the parts bin, then write its sketch here.\n';
    $('#ed').readOnly = true; paintEditor(); return;
  }
  const b = activeBoardPart(); S.activeBoard = b.id;
  sel.disabled = false; $('#ed').readOnly = false;
  sel.innerHTML = bs.map(p => `<option value="${esc(p.id)}"${p.id === b.id ? ' selected' : ''}>${esc(p.id)}: ${esc(PARTS[p.type].name)}</option>`).join('');
  const blocksMode = b.mode === 'blocks';
  $('#mText').setAttribute('aria-pressed', !blocksMode); $('#mBlocks').setAttribute('aria-pressed', blocksMode);
  $('#edWrap').style.display = blocksMode ? 'none' : 'flex'; $('#blkWrap').style.display = blocksMode ? 'flex' : 'none';
  if (document.activeElement !== $('#ed') && $('#ed').value !== (b.code || '')) { $('#ed').value = b.code || ''; paintEditor(); }
  if (blocksMode) renderBlocks();
}
function syncEditor() {
  const b = activeBoardPart(); if (!b) return;
  if (b.mode === 'blocks') return;
  if (b.code !== $('#ed').value) { b.code = $('#ed').value; touch(); }
}
function showCodeError(msg, line) {
  errLine = line || null;
  $('#errBar').textContent = (line ? `Line ${line}: ` : '') + msg; $('#errBar').style.display = 'block';
  paintEditor();
  if (line) { const box = $('#edBox'); box.scrollTop = Math.max(0, (line - 5) * 20); }
}
/* Debugging: the worker stops a board at a breakpoint and sends "break";
 * Continue / Step send "resume". Other boards and the circuit keep running. */
function debugPaused(board, line, vars) {
  S.paused = { board, line };
  // the variable watch: every variable the paused statement can see
  $('#dbgVars').innerHTML = vars && vars.length ? vars.map(([k, v]) => `<span><b>${esc(k)}</b> = ${esc(v)}</span>`).join('') : '<span class="note">No variables in scope here.</span>';
  $('#dbgVars').style.display = 'flex';
  const p = partById(board); if (p) { S.activeBoard = p.id; refreshBoards(); }
  showTab('code');
  $('#dbgMsg').textContent = `${board} paused at line ${line}. Serial output and the circuit keep running; this board's sketch waits.`;
  $('#dbgBar').style.display = 'flex';
  paintEditor();
  const box = $('#edBox'); if (line * 20 < box.scrollTop || line * 20 > box.scrollTop + box.clientHeight - 40) box.scrollTop = Math.max(0, (line - 5) * 20);
}
function debugResume(step) {
  if (!S.paused) return;
  const board = S.paused.board;
  S.paused = null; $('#dbgBar').style.display = 'none'; $('#dbgVars').style.display = 'none'; paintEditor();
  if (S.worker) S.worker.postMessage({ type: 'resume', board, step });
}
function clearCodeError() { errLine = null; $('#errBar').style.display = 'none'; paintEditor(); }
function tidy(src) {
  // Re-indents by brace depth (2 spaces); leaves line contents alone.
  let d = 0;
  return src.split('\n').map(l => {
    const t = l.trim();
    if (/^[}\]]/.test(t)) d = Math.max(0, d - 1);
    const out = t ? '  '.repeat(d) + t : '';
    const opens = (t.replace(/"[^"]*"|'[^']*'|\/\/.*$/g, '').match(/[{]/g) || []).length;
    const closes = (t.replace(/"[^"]*"|'[^']*'|\/\/.*$/g, '').match(/[}]/g) || []).length;
    d = Math.max(0, d + opens - closes + (/^[}\]]/.test(t) ? 1 : 0));
    return out;
  }).join('\n');
}
function setupEditor() {
  const ed = $('#ed');
  ed.addEventListener('input', () => { paintEditor(); syncEditor(); if (errLine) { errLine = null; paintEditor(); } });
  ed.addEventListener('keydown', e => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const s = ed.selectionStart, t = ed.selectionEnd;
      ed.setRangeText('  ', s, t, 'end'); ed.dispatchEvent(new Event('input'));
    } else if (e.key === 'Enter') {
      // Keep the indentation of the current line (and add one after "{").
      const s = ed.selectionStart, line = ed.value.slice(0, s).split('\n').pop();
      const ind = /^\s*/.exec(line)[0] + (/\{\s*$/.test(line) ? '  ' : '');
      e.preventDefault(); ed.setRangeText('\n' + ind, s, ed.selectionEnd, 'end'); ed.dispatchEvent(new Event('input'));
    } else if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); saveProject(true); }
  });
  new ResizeObserver(paintEditor).observe($('#edBox'));
  // keep the line numbers lined up with the code when it scrolls
  $('#edBox').addEventListener('scroll', () => { $('#gutter').scrollTop = $('#edBox').scrollTop; });
  // click a line number: set or clear a breakpoint on that line
  $('#gutter').addEventListener('click', e => {
    const d = e.target.closest('[data-l]'); const b = activeBoardPart();
    if (!d || !b || b.mode === 'blocks') return;
    const l = +d.dataset.l, set = new Set(b.bps || []);
    if (set.has(l)) set.delete(l); else set.add(l);
    b.bps = [...set].sort((x, y) => x - y);
    if (!b.bps.length) delete b.bps;
    touch(); paintEditor();
    if (S.running && S.worker) S.worker.postMessage({ type: 'bp', board: b.id, lines: b.bps || [] });
  });
  $('#dbgGo').addEventListener('click', () => debugResume(false));
  $('#dbgStep').addEventListener('click', () => debugResume(true));
  document.addEventListener('keydown', e => {
    if (!S.paused) return;
    if (e.key === 'F8') { e.preventDefault(); debugResume(false); }
    if (e.key === 'F10') { e.preventDefault(); debugResume(true); }
  });
  $('#boardSel').addEventListener('change', e => { syncEditor(); S.activeBoard = e.target.value; refreshBoards(); });
  $('#fmtBtn').addEventListener('click', () => { const b = activeBoardPart(); if (!b || b.mode === 'blocks') return; ed.value = tidy(ed.value); syncEditor(); paintEditor(); });
  $('#libBtn').addEventListener('click', showLibraries);
  $('#mText').addEventListener('click', () => { const b = activeBoardPart(); if (!b) return; b.mode = 'text'; touch(); refreshBoards(); });
  $('#mBlocks').addEventListener('click', () => {
    const b = activeBoardPart(); if (!b) return;
    if (!b.blocks) {
      modal('Switch to blocks', `<p>Blocks write the sketch for you. Your current text sketch for <b>${esc(b.id)}</b> will be replaced by the code the blocks generate.</p><p class="note">Switching back to Text keeps the generated code so you can keep editing it by hand.</p><div class="row"><button class="btn pri" id="goBlocks">Use blocks</button><button class="btn" data-close>Cancel</button></div>`);
      $('#goBlocks').onclick = () => { b.blocks = defaultBlocks(); b.mode = 'blocks'; b.code = blocksToCode(b); touch(); closeModals(); refreshBoards(); };
      return;
    }
    b.mode = 'blocks'; b.code = blocksToCode(b); touch(); refreshBoards();
  });
}
function showLibraries() {
  modal('Supported libraries', `<p class="note">ESPSIM runs Arduino sketches by translating C++ to JavaScript in your browser. These libraries and functions are built in; #include lines are accepted and ignored.</p>
  <table class="plist"><tbody>
  <tr><td><b>Core</b></td><td>pinMode, digitalRead/Write, analogRead/Write, analogReadResolution, millis, micros, delay, delayMicroseconds, pulseIn, tone/noTone, shiftIn/Out, attachInterrupt, map, constrain, random, bit ops, String, Serial (print, println, printf, read, readStringUntil, parseInt…)</td></tr>
  <tr><td><b>ESP32</b></td><td>ledcAttach/ledcWrite (3.x) and ledcSetup/ledcAttachPin (2.x), dacWrite, touchRead, analogReadMilliVolts, Preferences, WiFi (simulated network), WebServer, ESP.restart</td></tr>
  <tr><td><b>Displays</b></td><td>LiquidCrystal_I2C (16×2, 20×4), Adafruit_SSD1306 + GFX (text, lines, rectangles, circles, triangles, bitmaps), Adafruit_PCD8544 (Nokia 5110), Adafruit_NeoPixel, FastLED (colours as numbers: no leds[i].r)</td></tr>
  <tr><td><b>Sensors</b></td><td>DHT (DHT11/DHT22), Adafruit_BMP280, Adafruit_BMP085 (BMP180), HC-SR04 via pulseIn, Keypad</td></tr>
  <tr><td><b>Storage and sound</b></td><td>SD (microSD files: open, print, read, list, remove), DFRobotDFPlayerMini (shows the track; no audio)</td></tr>
  <tr><td><b>Motion</b></td><td>Servo and ESP32Servo</td></tr>
  <tr><td><b>Network</b></td><td>PubSubClient (MQTT, built-in broker), HTTPClient and ArduinoJson (test web server and other boards), ArduinoOTA, ESP32 BLE (server, characteristics, callback classes), ESP-NOW, BluetoothSerial</td></tr>
  <tr><td><b>More</b></td><td>GxEPD2 e-paper, TFT_eSPI / Adafruit TFTs, Keyboard and Mouse (Leonardo, Pico, ESP32-S3), deep sleep, structs. MicroPython programs run on ESP32, ESP8266 and Pico boards. CircuitPython programs (import board, digitalio, analogio, pwmio, neopixel) run on the same boards.</td></tr>
  <tr><td><b>Testing</b></td><td>The Test button runs a scenario saved with the project: wait, press, release, set a control, wait for serial text, and check pin voltages.</td></tr>
  <tr><td><b>Debugging</b></td><td>Click a line number to set a breakpoint (red dot). The board stops there; Step (F10) runs one statement, Continue (F8) runs on. While paused, the bar under it lists every variable the line can see, with its value. C++ sketches run by the translator only: not MicroPython, compiled firmware, or code inside interrupt and web-page callbacks.</td></tr>
  <tr><td><b>Not yet</b></td><td>Pointers, general C++ classes with fields, templates, the real internet, watching variables while paused</td></tr>
  </tbody></table>`);
}

/* ---------- serial monitor & plotter ---------- */
const serial = { text: '', plotData: [], series: new Map(), view: 'mon' };
function appendSerial(txt, board) {
  const tag = boards().length > 1 ? `[${board}] ` : '';
  if (tag && serial.lastBoard !== board) { txt = (serial.text.endsWith('\n') || !serial.text ? '' : '\n') + tag + txt; serial.lastBoard = board; }
  serial.text = (serial.text + txt).slice(-60000);
  const out = $('#serOut');
  out.textContent = serial.text;
  if ($('#autoscroll').checked) out.scrollTop = out.scrollHeight;
  // Feed complete lines to the plotter: "label:value" pairs or bare numbers.
  serial.partial = (serial.partial || '') + txt;
  const lines = serial.partial.split('\n'); serial.partial = lines.pop();
  for (const ln of lines) {
    const vals = {}; let i = 0;
    for (const tok of ln.trim().split(/[\s,\t]+/)) {
      const m = /^([A-Za-z_][\w ]*?)[:=](-?[\d.]+(?:e-?\d+)?)$/.exec(tok);
      if (m) vals[m[1]] = +m[2]; else if (/^-?[\d.]+(?:e-?\d+)?$/.test(tok)) vals['v' + (++i)] = +tok;
    }
    if (Object.keys(vals).length) { serial.plotData.push(vals); if (serial.plotData.length > 400) serial.plotData.shift(); }
  }
  if (serial.view === 'plot') drawPlot();
}
function drawPlot() {
  const c = $('#plotC'); if (!c || serial.view !== 'plot') return;
  const W = c.clientWidth, H = c.clientHeight; if (!W || !H) return;
  c.width = W * devicePixelRatio; c.height = H * devicePixelRatio;
  const g = c.getContext('2d'); g.scale(devicePixelRatio, devicePixelRatio);
  const css = getComputedStyle(document.body);
  g.fillStyle = css.getPropertyValue('--mute'); g.font = '12px system-ui';
  const data = serial.plotData;
  if (!data.length) { g.fillText('Print numbers (e.g. "temp:23.5 hum:40") to plot them.', 14, 24); return; }
  const keys = [...new Set(data.flatMap(d => Object.keys(d)))].slice(0, 6);
  let mn = Infinity, mx = -Infinity;
  for (const d of data) for (const k of keys) if (d[k] != null) { mn = Math.min(mn, d[k]); mx = Math.max(mx, d[k]); }
  if (mn === mx) { mn -= 1; mx += 1; }
  const L = 52, T = 26, Rr = 12, B = 22, pw = W - L - Rr, ph = H - T - B;
  g.strokeStyle = css.getPropertyValue('--line'); g.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = T + ph * i / 4; g.beginPath(); g.moveTo(L, y); g.lineTo(W - Rr, y); g.stroke();
    g.fillText(+(mx - (mx - mn) * i / 4).toPrecision(4) + '', 6, y + 4);
  }
  const cols = ['#2f74e8', '#e8743b', '#2e9e4f', '#9c4dcc', '#d63c3c', '#17a2b8'];
  keys.forEach((k, ki) => {
    g.strokeStyle = cols[ki]; g.lineWidth = 1.6; g.beginPath();
    let started = false;
    data.forEach((d, i) => { if (d[k] == null) return; const x = L + pw * i / Math.max(1, data.length - 1), y = T + ph * (1 - (d[k] - mn) / (mx - mn)); started ? g.lineTo(x, y) : g.moveTo(x, y); started = true; });
    g.stroke();
    g.fillStyle = cols[ki]; g.fillText('■ ' + k, L + ki * 110, 16);
  });
}
let port = null, reader = null;
async function connectReal() {
  if (!('serial' in navigator)) { modal('USB board', '<p>Web Serial is not available in this browser or view. It works in Chrome or Edge on a desktop when ESPSIM is opened in its own tab.</p><p class="note">To put a sketch on a physical board, use Export → Arduino sketch and upload it with the Arduino IDE or arduino-cli (ESPSIM cannot compile firmware in the browser).</p>'); return; }
  try {
    port = await navigator.serial.requestPort();
    await port.open({ baudRate: 115200 });
    appendSerial('\n[Connected to a USB board at 115200 baud]\n', 'usb');
    const dec = new TextDecoderStream(); port.readable.pipeTo(dec.writable); reader = dec.readable.getReader();
    for (;;) { const { value, done } = await reader.read(); if (done) break; appendSerial(value, 'usb'); }
  } catch (e) { setBanner('USB board: ' + e.message, true, 5000); }
}
async function sendSerial() {
  const v = $('#serIn').value + JSON.parse(`"${$('#serEol').value}"`);
  if (port && port.writable) { const w = port.writable.getWriter(); await w.write(new TextEncoder().encode(v)); w.releaseLock(); }
  else if (S.running) S.worker.postMessage({ type: 'serialIn', board: activeBoardPart()?.id, text: v });
  else setBanner('Run the simulation to send data to the board.', false, 2500);
  $('#serIn').value = '';
}
function setupSerial() {
  $('#serClear').addEventListener('click', () => { serial.text = ''; serial.plotData = []; $('#serOut').textContent = ''; drawPlot(); });
  $('#serSend').addEventListener('click', sendSerial);
  $('#serIn').addEventListener('keydown', e => { if (e.key === 'Enter') sendSerial(); });
  const set = v => { serial.view = v; $('#sMon').setAttribute('aria-pressed', v === 'mon'); $('#sPlot').setAttribute('aria-pressed', v === 'plot'); $('#serOut').style.display = v === 'mon' ? 'block' : 'none'; $('#plot').style.display = v === 'plot' ? 'block' : 'none'; drawPlot(); };
  $('#sMon').addEventListener('click', () => set('mon')); $('#sPlot').addEventListener('click', () => set('plot'));
  $('#realBtn').addEventListener('click', connectReal);
  new ResizeObserver(drawPlot).observe($('#plot'));
}

/* ---------- inspector ---------- */
function renderInspector() {
  const body = $('#inspBody'); if (!body || !S.proj) return;
  const keys = [...S.sel];
  if (!keys.length) {
    const nParts = S.proj.parts.length, nW = S.proj.wires.length;
    body.innerHTML = `<h3>Nothing selected</h3><p class="desc">Click a part or wire to see its settings and live readings.</p>
      <div class="read"><div><small>Parts</small><b>${nParts}</b></div><div><small>Wires</small><b>${nW}</b></div><div><small>Nets</small><b>${S.NL ? S.NL.nets.filter(n => n.partPins.length > 1).length : 0}</b></div></div>
      <div class="fld"><label for="dtSel">Time step</label><select id="dtSel"><option value="">Automatic</option><option value="0.001">1 ms</option><option value="0.0001">100 µs</option><option value="0.00002">20 µs</option></select></div>
      <p class="note">Automatic picks a step from the fastest capacitor or clock in the circuit. A smaller step is more accurate but slower.</p>`;
    $('#dtSel').value = S.proj.settings.dt || '';
    $('#dtSel').onchange = e => { S.proj.settings.dt = e.target.value || null; touch(); };
    return;
  }
  if (keys.length > 1) { body.innerHTML = `<h3>${keys.length} items selected</h3><p class="desc">Drag to move them together, R to rotate, Delete to remove.</p>`; return; }
  const k = keys[0];
  if (k.startsWith('w:')) {
    const w = S.proj.wires.find(x => x.id === k.slice(2)); if (!w) return;
    const net = S.NL.netOf.get(pinKey(w.a.p, w.a.n));
    body.innerHTML = `<h3>Wire</h3><p class="desc">From ${esc(w.a.p)}:${esc(w.a.n)} to ${esc(w.b.p)}:${esc(w.b.n)}, net ${esc(S.netNames[net] || '')}</p>
      <div class="fld"><label>Colour</label><div class="row" style="margin:0">${WIRE_COLORS.map(c => `<button class="btn sm" data-wc="${c}" aria-label="Colour ${c}" style="width:28px;padding:0;background:${c}"></button>`).join('')}</div></div>
      <div class="read" id="liveRead"></div>
      <div class="row"><button class="btn sm" id="wStraight">Remove bends</button><button class="btn sm" id="wDel">Delete wire</button></div>`;
    body.querySelectorAll('[data-wc]').forEach(b => b.onclick = () => { checkpoint(); w.color = b.dataset.wc; renderWires(); touch(); });
    $('#wDel').onclick = deleteSelected;
    $('#wStraight').onclick = () => { checkpoint(); w.via = []; renderWires(); touch(); };
    liveInspector();
    return;
  }
  const p = partById(k.slice(2)); if (!p) return;
  const def = PARTS[p.type];
  let h = `<h3>${esc(def.name)} <span class="note mono">${esc(p.id)}</span></h3><p class="desc">${esc(def.desc || '')}</p>`;
  for (const [key, pr] of Object.entries(def.props)) {
    const v = p.props[key] ?? pr.def;
    if (key === 'power' && def.board) {
      h += `<div class="fld"><label for="pp-${key}">Power</label><select id="pp-${key}" data-prop="${key}"><option value="usb"${v === 'usb' ? ' selected' : ''}>USB (5 V from the computer)</option><option value="external"${v === 'external' ? ' selected' : ''}>External (VIN / 5V pin)</option></select></div>`;
      continue;
    }
    h += `<div class="fld"><label for="pp-${key}">${esc(pr.label)}${pr.unit ? ` (${esc(pr.unit)})` : ''}</label>`;
    if (pr.type === 'select') h += `<select id="pp-${key}" data-prop="${key}">${pr.options.map(o => `<option${o == v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    // 'code' props (the custom chip's behaviour) get a multi-line monospaced box
    else if (pr.type === 'code') h += `<textarea class="code" spellcheck="false" style="min-height:180px" id="pp-${key}" data-prop="${key}">${esc(v)}</textarea>`;
    else h += `<input id="pp-${key}" data-prop="${key}" value="${esc(v)}" ${pr.type === 'eng' ? 'inputmode="decimal"' : ''}>`;
    h += '</div>';
  }
  if (def.controls) {
    h += `<p class="note" style="margin-top:14px">${S.running ? 'Live controls' : 'Live controls (active while running)'}</p>`;
    for (const c of def.controls(p)) {
      if (c.type === 'hold') h += `<div class="fld"><label>${esc(c.label)}</label><button class="btn sm" data-hold="${c.key}">Hold to press</button></div>`;
      else h += `<div class="fld"><label for="cc-${c.key}">${esc(c.label)}</label><input type="range" id="cc-${c.key}" data-ctl="${c.key}" min="${c.min}" max="${c.max}" step="${c.step}" value="${(p.state && p.state[c.key]) ?? c.def}"></div><div class="note mono" style="text-align:right;margin-top:-6px" id="cv-${c.key}">${(p.state && p.state[c.key]) ?? c.def}</div>`;
    }
  }
  h += `<div class="read" id="liveRead"></div>`;
  if (def.board) {
    h += `<div class="row"><button class="btn sm" id="toCode">Open sketch</button></div><table class="pins"><thead><tr><th>Pin</th><th>GPIO</th><th>Net</th><th>${S.running ? 'Volts' : ''}</th></tr></thead><tbody id="pinTbl"></tbody></table>`;
  }
  // Keyboard-friendly way to add a wire without pointing at pins.
  const myPins = def.pins(p);
  if (myPins.length && !S.running) {
    const others = S.proj.parts.filter(q => q !== p && PARTS[q.type].pins(q).length);
    h += `<p class="note" style="margin-top:14px">Add a wire from this part</p>
      <div class="fld"><label for="kwFrom">From pin</label><select id="kwFrom">${myPins.slice(0, 400).map(pn => `<option value="${esc(pn.n)}">${esc(pn.label || pn.n)}</option>`).join('')}</select></div>
      <div class="fld"><label for="kwPart">To part</label><select id="kwPart">${others.map(q => `<option value="${esc(q.id)}">${esc(q.id)}: ${esc(PARTS[q.type].name)}</option>`).join('')}</select></div>
      <div class="fld"><label for="kwTo">To pin</label><select id="kwTo"></select></div>
      <div class="row" style="margin-top:0"><button class="btn sm" id="kwAdd"${others.length ? '' : ' disabled'}>Add wire</button></div>`;
  }
  h += `<div class="row"><button class="btn sm" id="iRot">Rotate</button><button class="btn sm" id="iDup">Duplicate</button><button class="btn sm" id="iDel">Delete</button></div>`;
  body.innerHTML = h;
  body.querySelectorAll('[data-prop]').forEach(el => el.addEventListener('change', () => {
    if (S.running) { setBanner('Stop the simulation to change part settings.', false, 2500); el.value = p.props[el.dataset.prop]; return; }
    checkpoint(); p.props[el.dataset.prop] = el.value; renderAll(); select('p:' + p.id); touch();
  }));
  body.querySelectorAll('[data-ctl]').forEach(el => el.addEventListener('input', () => {
    const v = +el.value; $('#cv-' + el.dataset.ctl).textContent = v;
    p.state = Object.assign(p.state || {}, { [el.dataset.ctl]: v }); // starting value for the next run too
    simInput(p.id, el.dataset.ctl, v); touch();
  }));
  body.querySelectorAll('[data-hold]').forEach(el => {
    el.addEventListener('pointerdown', () => simInput(p.id, el.dataset.hold, true));
    el.addEventListener('pointerup', () => simInput(p.id, el.dataset.hold, false));
    el.addEventListener('pointerleave', () => simInput(p.id, el.dataset.hold, false));
  });
  $('#iRot').onclick = rotateSelected; $('#iDup').onclick = duplicateSelected; $('#iDel').onclick = deleteSelected;
  if ($('#kwPart')) {
    const fillTo = () => { const q = partById($('#kwPart').value); $('#kwTo').innerHTML = q ? PARTS[q.type].pins(q).map(pn => `<option value="${esc(pn.n)}">${esc(pn.label || pn.n)}</option>`).join('') : ''; };
    $('#kwPart').onchange = fillTo; fillTo();
    $('#kwAdd').onclick = () => {
      const a = { p: p.id, n: $('#kwFrom').value }, b = { p: $('#kwPart').value, n: $('#kwTo').value };
      if (!b.p || !b.n) return;
      checkpoint();
      S.proj.wires.push({ id: uid(), a, b, color: S.wireColor || wireColorFor(a) || wireColorFor(b) || WIRE_COLORS[S.proj.wires.length % 6], via: [] });
      renderWires(); refreshNets(); touch(); setBanner('Wire added.', false, 1500);
    };
  }
  if ($('#toCode')) $('#toCode').onclick = () => { S.activeBoard = p.id; refreshBoards(); showTab('code'); };
  liveInspector();
}
function liveInspector() {
  const box = $('#liveRead'); if (!box) return;
  const k = [...S.sel][0]; if (!k) return;
  const f = S.frame;
  if (k.startsWith('w:')) {
    const w = S.proj.wires.find(x => x.id === k.slice(2)); if (!w) return;
    const net = S.NL.netOf.get(pinKey(w.a.p, w.a.n));
    box.innerHTML = f ? `<div><small>Voltage</small><b>${(+f.nets[net]).toFixed(3)} V</b></div>` : '';
    return;
  }
  const p = partById(k.slice(2)); if (!p) return;
  const v = f && f.vis[p.id];
  const cells = [];
  if (v) {
    if (v.i != null) cells.push(['Current', fmtEng(Math.abs(v.i), 'A')]);
    if (v.v != null) cells.push(['Voltage', v.v.toFixed(3) + ' V']);
    if (v.p != null) cells.push(['Power', fmtEng(Math.abs(v.p), 'W')]);
    if (v.vout != null) cells.push(['Output', v.vout.toFixed(3) + ' V']);
    if (v.vref != null) cells.push(['REF', v.vref.toFixed(3) + ' V']);
    if (v.f != null) cells.push(['Frequency', fmtEng(v.f, 'Hz')]);
    if (v.a != null && p.type === 'servo') cells.push(['Angle', Math.round(v.a) + '°']);
    if (v.rpm != null) cells.push(['Speed', Math.round(v.rpm) + ' rpm']);
    if (v.dead) cells.push(['State', 'Burnt out: click it to replace']);
    if (v.trip) cells.push(['State', v.trip]);
    if (p.type === 'resistor' && v.p != null) { const rated = 0.25; if (Math.abs(v.p) > rated) cells.push(['Warning', `over ${rated} W rating`]); }
  }
  box.innerHTML = cells.map(([a, b]) => `<div><small>${esc(a)}</small><b>${esc(b)}</b></div>`).join('');
  const tbl = $('#pinTbl');
  if (tbl && S.NL) {
    tbl.innerHTML = PARTS[p.type].pins(p).map(pn => {
      const net = S.NL.netOf.get(pinKey(p.id, pn.n)), used = net != null && S.NL.nets[net].partPins.length > 1;
      return `<tr><td>${esc(pn.label || pn.n)}</td><td>${pn.gpio ?? ''}</td><td>${used ? esc(S.netNames[net]) : '<span class="note">—</span>'}</td><td>${f && used ? (+f.nets[net]).toFixed(2) : ''}</td></tr>`;
    }).join('');
  }
}

/* ---------- simulated browser (ESP32 web servers) ---------- */
let httpId = 0;
function navigate(url) {
  if (!S.running) { $('#brFrame').srcdoc = '<p style="font:14px system-ui;padding:16px;color:#555">Run the simulation first.</p>'; return; }
  let u;
  try { u = new URL(url, 'http://192.168.4.20/'); } catch (e) { return; }
  $('#url').value = u.href;
  const args = {}; u.searchParams.forEach((v, k) => (args[k] = v));
  S.worker.postMessage({ type: 'http', req: { id: ++httpId, path: u.pathname, method: 'GET', args } });
}
function onHttp(r) {
  const f = $('#brFrame');
  if (r.code === 0) { f.srcdoc = `<p style="font:14px system-ui;padding:16px;color:#a00">${esc(r.body)}</p>`; return; }
  if (r.headers && r.headers.Location) { navigate(r.headers.Location); return; }
  const isHtml = /html/.test(r.type || '');
  // The page is shown in a sandbox with scripts disabled; links and forms are
  // intercepted here and sent to the simulated board, never to the internet.
  f.srcdoc = isHtml ? r.body : `<pre style="font:13px ui-monospace,monospace;padding:12px">${esc(r.body)}</pre>`;
  f.onload = () => {
    const d = f.contentDocument; if (!d) return;
    d.addEventListener('click', e => { const a = e.target.closest('a'); if (a && a.getAttribute('href')) { e.preventDefault(); navigate(a.getAttribute('href')); } });
    d.addEventListener('submit', e => { e.preventDefault(); const fd = new FormData(e.target); const q = new URLSearchParams(fd).toString(); navigate((e.target.getAttribute('action') || location.pathname) + '?' + q); });
  };
}
function setupBrowser() {
  $('#go').addEventListener('click', () => navigate($('#url').value));
  $('#url').addEventListener('keydown', e => { if (e.key === 'Enter') navigate($('#url').value); });
}

/* =====================================================================
 * ESPSIM — tools: blocks, schematic, exports, sharing, checker,
 * projects & templates, lessons and practice questions
 * ===================================================================== */

/* ---------- modal helper (the viewer blocks alert/confirm/prompt) ---------- */
function modal(title, html) { $('#mGenT').textContent = title; $('#mGenB').innerHTML = html; $('#mGen').classList.add('on'); }
function closeModals() { $$('.modal').forEach(m => m.classList.remove('on')); }
document.addEventListener('click', e => { if (e.target.closest('[data-close]') || e.target.classList.contains('modal')) closeModals(); });


/* ======================= Test scenarios =======================
 * A scenario is plain text saved with the project (S.proj.test). One step
 * per line; # starts a comment. Times are simulated time, so a test gives
 * the same answer at any speed setting.
 *   wait 500ms | wait 2s            let the simulation run
 *   press btn1 | release btn1       push or let go of a pushbutton
 *   set pot1 pos 0.75               set any live control (as in the inspector)
 *   wait-serial "Ready" 5s          wait until the text appears (fail after 5 s)
 *   expect-serial "OK"              the text has already appeared
 *   expect mcu:D25 high             a pin is above 2 V (low: below 0.8 V)
 *   expect r1:A 3.3V                a pin's voltage, ±0.15 V
 * The runner starts the simulation from scratch, runs every step and lists
 * each result with the simulated time it happened.                         */
const TEST_EXAMPLE = `# Example: press a button and check the LED pin.
wait 500ms
press btn
wait 200ms
expect mcu:D25 high
release btn
wait 200ms
expect mcu:D25 low`;
function parseTest(text) {
  const steps = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim(); if (!line) return;
    const q = /"([^"]*)"/.exec(line), words = line.replace(/"[^"]*"/, '').trim().split(/\s+/);
    const dur = w => { const m = /^([\d.]+)\s*(ms|s)?$/.exec(w || ''); return m ? +m[1] / (m[2] === 'ms' ? 1000 : 1) : null; };
    const st = { line: i + 1, src: line, op: words[0] };
    if (st.op === 'wait') { st.t = dur(words[1]); if (st.t == null) st.bad = 'wait needs a time, like 500ms or 2s'; }
    else if (st.op === 'press' || st.op === 'release') { st.part = words[1]; }
    else if (st.op === 'set') { st.part = words[1]; st.key = words[2]; st.value = isNaN(+words[3]) ? words[3] : +words[3]; }
    else if (st.op === 'wait-serial' || st.op === 'expect-serial') { if (!q) st.bad = 'put the text in "quotes"'; st.text = q && q[1]; st.t = dur(words[1]) ?? 5; }
    else if (st.op === 'expect') { const m = /^(\w+):(\S+)$/.exec(words[1] || ''); if (!m) st.bad = 'name a pin as part:pin, like mcu:D25'; else { st.part = m[1]; st.pin = m[2]; } st.want = (words[2] || '').toLowerCase(); }
    else st.bad = 'unknown step "' + st.op + '"';
    if (st.part && !partById(st.part) && !st.bad) st.bad = 'no part called ' + st.part;
    steps.push(st);
  });
  return steps;
}
async function runTest(text, report) {
  const steps = parseTest(text), out = [];
  const bad = steps.find(s => s.bad);
  if (bad) return report([{ ok: false, line: bad.line, src: bad.src, msg: bad.bad }]);
  if (S.running) stopSim();
  $('#serClear') && $('#serClear').click();
  serial.text = '';
  runSim();
  const simT = () => (S.frame ? S.frame.t : 0);
  const until = (cond, limit) => new Promise(res => {
    const t0 = performance.now();
    const tick = () => { if (!S.running) return res(false); if (cond()) return res(true); if (performance.now() - t0 > limit * 1000 * 4 + 3000) return res(false); requestAnimationFrame(tick); };
    tick();
  });
  await until(() => S.frame, 5);
  for (const st of steps) {
    let ok = true, msg = '';
    if (st.op === 'wait') { const end = simT() + st.t; ok = await until(() => simT() >= end, st.t); if (!ok) msg = 'the simulation stopped'; }
    else if (st.op === 'press' || st.op === 'release') simInput(st.part, 'press', st.op === 'press');
    else if (st.op === 'set') simInput(st.part, st.key, st.value);
    else if (st.op === 'wait-serial') { const end = simT() + st.t; ok = await until(() => serial.text.includes(st.text) || simT() >= end, st.t); ok = ok && serial.text.includes(st.text); if (!ok) msg = `"${st.text}" did not appear within ${st.t} s`; }
    else if (st.op === 'expect-serial') { ok = serial.text.includes(st.text); if (!ok) msg = `"${st.text}" has not appeared`; }
    else if (st.op === 'expect') {
      // read the pin's voltage from the next frame, so the last input has taken effect
      const t1 = simT(); await until(() => simT() > t1, 1);
      const net = S.NL && S.NL.netOf.get(pinKey(st.part, st.pin));
      if (net == null) { ok = false; msg = `${st.part}:${st.pin} is not wired to anything`; }
      else {
        const v = +S.frame.nets[net], want = st.want;
        if (want === 'high') ok = v > 2; else if (want === 'low') ok = v < 0.8;
        else { const w = parseFloat(want); ok = Math.abs(v - w) <= 0.15; }
        msg = `${v.toFixed(2)} V`;
      }
    }
    out.push({ ok, line: st.line, src: st.src, msg, t: simT() });
    report(out);
    if (!ok && (st.op === 'wait' && !S.running)) break;
  }
  stopSim();
  report(out, true);
}
function openTests() {
  const text = S.proj.test || TEST_EXAMPLE;
  modal('Test scenario', `<p class="note">One step per line: <span class="mono">wait 500ms</span>, <span class="mono">press btn</span>, <span class="mono">set pot1 pos 0.5</span>, <span class="mono">wait-serial "Ready" 5s</span>, <span class="mono">expect-serial "OK"</span>, <span class="mono">expect mcu:D25 high</span> (or low, or a voltage such as 3.3V). The test is saved with the project.</p>
<textarea class="code" id="testTxt" spellcheck="false" style="min-height:180px">${esc(text)}</textarea>
<div class="row"><button class="btn pri" id="testGo">Run test</button><span class="note" id="testSum"></span></div><div id="testOut" class="mono" style="font-size:12px;line-height:1.6"></div>`);
  $('#testTxt').addEventListener('change', () => { S.proj.test = $('#testTxt').value; touch(); });
  $('#testGo').onclick = () => {
    S.proj.test = $('#testTxt').value; touch();
    $('#testSum').textContent = 'Running…';
    runTest(S.proj.test, (res, done) => {
      $('#testOut').innerHTML = res.map(r => `<div style="color:${r.ok ? '#2fd17a' : '#ff6b6b'}">${r.ok ? 'pass' : 'FAIL'} &nbsp;line ${r.line} &nbsp;${esc(r.src)}${r.msg ? ' &nbsp;(' + esc(r.msg) + ')' : ''}${r.t != null ? ` &nbsp;<span style="color:#777">at ${r.t.toFixed(3)} s</span>` : ''}</div>`).join('');
      if (done !== undefined || res.some(r => !r.ok && r.t == null)) { const f = res.filter(r => !r.ok).length; $('#testSum').textContent = f ? `${f} of ${res.length} steps failed` : `All ${res.length} steps passed`; }
    });
  };
}


/* ======================= Blocks ======================= */
/* A block program is { setup: [...], loop: [...] } where each block is
 * {t: type, ...fields, body?: [...], else?: [...]}. Blocks generate C++
 * that runs through exactly the same simulator as hand-written code. */
const BLOCKS = {
  pinMode: { cat: 'Output', color: '#2f74e8', label: 'set pin mode', fields: [['pin', 'num', '2'], ['mode', 'sel', 'OUTPUT', ['OUTPUT', 'INPUT', 'INPUT_PULLUP']]], gen: b => `pinMode(${b.pin}, ${b.mode});` },
  dwrite: { cat: 'Output', color: '#2f74e8', label: 'set pin', fields: [['pin', 'num', '2'], ['val', 'sel', 'HIGH', ['HIGH', 'LOW']]], gen: b => `digitalWrite(${b.pin}, ${b.val});` },
  awrite: { cat: 'Output', color: '#2f74e8', label: 'set PWM pin', fields: [['pin', 'num', '18'], ['val', 'expr', '128']], gen: b => `analogWrite(${b.pin}, ${b.val});` },
  servo: { cat: 'Output', color: '#2f74e8', label: 'rotate servo on pin', fields: [['pin', 'num', '13'], ['angle', 'expr', '90']], gen: b => `servo${b.pin}.write(${b.angle});`, decl: b => `Servo servo${b.pin};`, init: b => `servo${b.pin}.attach(${b.pin});` },
  neo: { cat: 'Output', color: '#2f74e8', label: 'NeoPixel on pin', fields: [['pin', 'num', '5'], ['i', 'expr', '0'], ['r', 'expr', '255'], ['g', 'expr', '0'], ['b', 'expr', '0']], gen: b => `strip${b.pin}.setPixelColor(${b.i}, ${b.r}, ${b.g}, ${b.b}); strip${b.pin}.show();`, decl: b => `Adafruit_NeoPixel strip${b.pin}(12, ${b.pin}, NEO_GRB + NEO_KHZ800);`, init: b => `strip${b.pin}.begin();` },
  tone: { cat: 'Sound & display', color: '#9c4dcc', label: 'play tone on pin', fields: [['pin', 'num', '25'], ['freq', 'expr', '440'], ['ms', 'expr', '200']], gen: b => `tone(${b.pin}, ${b.freq}, ${b.ms});` },
  notone: { cat: 'Sound & display', color: '#9c4dcc', label: 'stop tone on pin', fields: [['pin', 'num', '25']], gen: b => `noTone(${b.pin});` },
  print: { cat: 'Sound & display', color: '#9c4dcc', label: 'print to serial', fields: [['text', 'expr', '"hello"'], ['nl', 'sel', 'new line', ['new line', 'same line']]], gen: b => `Serial.${b.nl === 'same line' ? 'print' : 'println'}(${b.text});`, init: () => 'Serial.begin(115200);' },
  lcd: { cat: 'Sound & display', color: '#9c4dcc', label: 'LCD print at col/row', fields: [['col', 'num', '0'], ['row', 'num', '0'], ['text', 'expr', '"Hi"']], gen: b => `lcd.setCursor(${b.col}, ${b.row}); lcd.print(${b.text});`, decl: () => 'LiquidCrystal_I2C lcd(0x27, 16, 2);', init: () => 'lcd.init();\n  lcd.backlight();' },
  lcdclear: { cat: 'Sound & display', color: '#9c4dcc', label: 'clear LCD', fields: [], gen: () => 'lcd.clear();', decl: () => 'LiquidCrystal_I2C lcd(0x27, 16, 2);', init: () => 'lcd.init();\n  lcd.backlight();' },
  wait: { cat: 'Control', color: '#e6a100', label: 'wait (ms)', fields: [['ms', 'expr', '1000']], gen: b => `delay(${b.ms});` },
  repeat: { cat: 'Control', color: '#e6a100', label: 'repeat times', fields: [['n', 'expr', '10']], body: true, gen: (b, ind, kids) => `for (int i_${b.id} = 0; i_${b.id} < ${b.n}; i_${b.id}++) {\n${kids}${ind}}` },
  if: { cat: 'Control', color: '#e6a100', label: 'if', fields: [['cond', 'expr', 'digitalRead(15) == LOW']], body: true, elseBody: true, gen: (b, ind, kids, els) => `if (${b.cond}) {\n${kids}${ind}}` + (els.trim() ? ` else {\n${els}${ind}}` : '') },
  while: { cat: 'Control', color: '#e6a100', label: 'while', fields: [['cond', 'expr', 'millis() < 5000']], body: true, gen: (b, ind, kids) => `while (${b.cond}) {\n${kids}${ind}}` },
  set: { cat: 'Variables', color: '#2e9e4f', label: 'set variable', fields: [['v', 'name', 'count'], ['val', 'expr', '0']], gen: b => `${b.v} = ${b.val};`, vars: b => [b.v] },
  change: { cat: 'Variables', color: '#2e9e4f', label: 'change variable by', fields: [['v', 'name', 'count'], ['by', 'expr', '1']], gen: b => `${b.v} += ${b.by};`, vars: b => [b.v] },
  readd: { cat: 'Variables', color: '#2e9e4f', label: 'set variable to digital pin', fields: [['v', 'name', 'button'], ['pin', 'num', '15']], gen: b => `${b.v} = digitalRead(${b.pin});`, vars: b => [b.v] },
  reada: { cat: 'Variables', color: '#2e9e4f', label: 'set variable to analog pin', fields: [['v', 'name', 'level'], ['pin', 'num', '34']], gen: b => `${b.v} = analogRead(${b.pin});`, vars: b => [b.v] },
  comment: { cat: 'Variables', color: '#5d6570', label: 'comment', fields: [['text', 'text', 'note']], gen: b => `// ${String(b.text).replace(/\n/g, ' ')}` }
};
function defaultBlocks() {
  return { setup: [{ t: 'pinMode', id: uid(), pin: 'LED_BUILTIN', mode: 'OUTPUT' }], loop: [{ t: 'dwrite', id: uid(), pin: 'LED_BUILTIN', val: 'HIGH' }, { t: 'wait', id: uid(), ms: '500' }, { t: 'dwrite', id: uid(), pin: 'LED_BUILTIN', val: 'LOW' }, { t: 'wait', id: uid(), ms: '500' }] };
}
function blocksToCode(board) {
  const prog = board.blocks, decls = new Set(), inits = new Set(), vars = new Set();
  const walk = (list, ind) => list.map(b => {
    const d = BLOCKS[b.t]; if (!d) return '';
    if (d.decl) decls.add(d.decl(b)); if (d.init) inits.add(d.init(b)); if (d.vars) d.vars(b).forEach(v => vars.add(v));
    const kids = d.body ? walk(b.body || [], ind + '  ') : '', els = d.elseBody ? walk(b.else || [], ind + '  ') : '';
    return ind + d.gen(b, ind, kids, els) + '\n';
  }).join('');
  const setup = walk(prog.setup, '  '), loop = walk(prog.loop, '  ');
  const head = [...decls].join('\n') + (decls.size ? '\n' : '') + [...vars].filter(v => /^[A-Za-z_]\w*$/.test(v)).map(v => `int ${v} = 0;`).join('\n');
  return `// Generated from blocks — switch to Text to edit by hand.\n${head ? head + '\n\n' : ''}void setup() {\n${[...inits].map(i => '  ' + i + '\n').join('')}${setup}}\n\nvoid loop() {\n${loop}}\n`;
}
let blockTarget = { list: 'loop', id: null, part: 'body' };
function findList(prog, tgt) {
  if (!tgt.id) return prog[tgt.list];
  let found = null;
  const walk = list => { for (const b of list) { if (b.id === tgt.id) { found = tgt.part === 'else' ? (b.else = b.else || []) : (b.body = b.body || []); return; } if (b.body) walk(b.body); if (b.else) walk(b.else); } };
  walk(prog.setup); walk(prog.loop);
  return found || prog.loop;
}
function renderBlocks() {
  const b = activeBoardPart(); if (!b || !b.blocks) return;
  const cats = [...new Set(Object.values(BLOCKS).map(d => d.cat))];
  $('#bpal').innerHTML = cats.map(c => Object.entries(BLOCKS).filter(([, d]) => d.cat === c).map(([k, d]) => `<button data-add="${k}" style="background:${d.color}">${esc(d.label)}</button>`).join('')).join('');
  const fieldHtml = (blk, [name, kind, def, opts]) => {
    const v = blk[name] ?? def;
    if (kind === 'sel') return `<select data-f="${name}" aria-label="${name}">${opts.map(o => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    return `<input data-f="${name}" value="${esc(v)}" aria-label="${name}" size="${Math.max(3, String(v).length)}" class="${kind === 'expr' ? 'mono' : ''}">`;
  };
  const isT = (list, id, part) => blockTarget.list === list && blockTarget.id === id && blockTarget.part === part;
  const renderList = (list, sect) => list.map(blk => {
    const d = BLOCKS[blk.t]; if (!d) return '';
    let h = `<div class="blk" data-id="${blk.id}" style="background:${d.color}"><span>${esc(d.label)}</span>${d.fields.map(f => fieldHtml(blk, f)).join('')}<span class="ctl"><button data-mv="-1" aria-label="Move up">↑</button><button data-mv="1" aria-label="Move down">↓</button><button data-del aria-label="Delete block">✕</button></span>`;
    if (d.body) h += `<div class="bbody${isT(sect, blk.id, 'body') ? ' focus' : ''}" data-tgt="${sect}|${blk.id}|body">${renderList(blk.body || [], sect)}</div>`;
    if (d.elseBody) h += `<span style="flex-basis:100%">else</span><div class="bbody${isT(sect, blk.id, 'else') ? ' focus' : ''}" data-tgt="${sect}|${blk.id}|else">${renderList(blk.else || [], sect)}</div>`;
    return h + '</div>';
  }).join('');
  $('#blocks').innerHTML = ['setup', 'loop'].map(s => `<div class="bsec${isT(s, null, 'body') ? ' focus' : ''}" data-tgt="${s}||body">${s === 'setup' ? 'on start (setup)' : 'forever (loop)'}<span class="note">(click to add blocks here)</span></div><div>${renderList(b.blocks[s], s)}</div>`).join('') +
    `<p class="note">Click a heading or a block's inner area, then a palette block to add it there. Values can be numbers, pin names or any expression, e.g. <span class="mono">analogRead(34) / 16</span>.</p>`;
}
function setupBlocks() {
  $('#bpal').addEventListener('click', e => {
    const k = e.target.dataset.add; if (!k) return;
    const b = activeBoardPart(); const d = BLOCKS[k];
    const blk = { t: k, id: uid() }; for (const [n, , def] of d.fields) blk[n] = def;
    if (d.body) blk.body = []; if (d.elseBody) blk.else = [];
    findList(b.blocks, blockTarget).push(blk);
    b.code = blocksToCode(b); touch(); renderBlocks(); $('#ed').value = b.code;
  });
  $('#blocks').addEventListener('click', e => {
    const b = activeBoardPart(); if (!b) return;
    const tgt = e.target.closest('[data-tgt]');
    const blkEl = e.target.closest('.blk');
    if (e.target.dataset.mv || e.target.hasAttribute('data-del')) {
      const id = blkEl.dataset.id;
      const walk = list => { const i = list.findIndex(x => x.id === id); if (i >= 0) { if (e.target.hasAttribute('data-del')) list.splice(i, 1); else { const j = i + +e.target.dataset.mv; if (j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]]; } return true; } return list.some(x => (x.body && walk(x.body)) || (x.else && walk(x.else))); };
      walk(b.blocks.setup) || walk(b.blocks.loop);
      b.code = blocksToCode(b); touch(); renderBlocks(); return;
    }
    if (tgt && !e.target.matches('input,select')) { const [list, id, part] = tgt.dataset.tgt.split('|'); blockTarget = { list, id: id || null, part }; renderBlocks(); }
  });
  $('#blocks').addEventListener('change', e => {
    const f = e.target.dataset.f; if (!f) return;
    const b = activeBoardPart(), id = e.target.closest('.blk').dataset.id;
    const walk = list => { for (const x of list) { if (x.id === id) { x[f] = e.target.value; return true; } if ((x.body && walk(x.body)) || (x.else && walk(x.else))) return true; } return false; };
    walk(b.blocks.setup) || walk(b.blocks.loop);
    b.code = blocksToCode(b); touch();
  });
}

/* ======================= Schematic ======================= */
/* Auto-drawn from the netlist: each part becomes a symbol at its bench
 * position, and every pin carries a net label (nets with the same label
 * are connected). Ground nets use the ground symbol. */
function schSymbol(p, def) {
  const t = p.type, two = def.pins(p).length === 2;
  const zig = 'M0 0 h8 l2 -4 l4 8 l4 -8 l4 8 l4 -8 l4 8 l2 -4 h8';
  if (t === 'resistor' || t === 'ntc' || t === 'ldr' || t === 'lamp') return { w: 40, pins: { A: [0, 0], B: [40, 0] }, d: `<path d="${zig}" fill="none" stroke="currentColor"/>` + (t === 'lamp' ? '<circle cx="20" cy="0" r="9" fill="none" stroke="currentColor"/>' : '') };
  if (t === 'capacitor' || t === 'electrolytic') return { w: 40, pins: { A: [0, 0], B: [40, 0], P: [0, 0], N: [40, 0] }, d: `<path d="M0 0 h17 M17 -9 v18 M23 -9 v18 M23 0 h17" fill="none" stroke="currentColor"/>${t === 'electrolytic' ? '<text x="10" y="-6" font-size="7">+</text>' : ''}` };
  if (t === 'led' || /^diode|zener/.test(t)) return { w: 40, pins: { A: [0, 0], K: [40, 0] }, d: `<path d="M0 0 h14 M14 -8 v16 l12 -8 z M26 -8 v16 M26 0 h14" fill="none" stroke="currentColor"/>${t === 'led' ? '<path d="M24 -10 l5 -6 M28 -9 l5 -6" stroke="currentColor"/>' : ''}${t === 'zener' ? '<path d="M26 -8 l-3 -3 M26 8 l3 3" stroke="currentColor"/>' : ''}` };
  if (/battery|cell|lipo|supply|adapter|usb_c|coin/.test(t) || t === 'battery_aa4') return { w: 40, pins: { P: [0, 0], N: [40, 0] }, d: `<path d="M0 0 h16 M16 -10 v20 M22 -5 v10 M22 0 h18" fill="none" stroke="currentColor"/><text x="8" y="-12" font-size="7">+</text>` };
  if (t === 'button2') return { w: 40, pins: { A: [0, 0], B: [40, 0] }, d: `<path d="M0 0 h12 M28 0 h12 M12 -6 h16 M20 -6 v-6" fill="none" stroke="currentColor"/><circle cx="12" cy="0" r="1.5"/><circle cx="28" cy="0" r="1.5"/>` };
  return null;
}
function renderSchematic() {
  const NL = S.NL, names = S.netNames, g = $('#sch');
  const els = S.proj.parts.filter(p => !PARTS[p.type].breadboard && !PARTS[p.type].noElectrical);
  let s = '';
  const ink = 'var(--ink)';
  for (const p of els) {
    const def = PARTS[p.type];
    const X = p.x * 1.3, Y = p.y * 1.3;
    const sym = schSymbol(p, def);
    const label = `<text x="0" y="-18" font-size="8" fill="${ink}" font-weight="600">${esc(p.id)}</text><text x="0" y="-9" font-size="6.5" fill="var(--mute)">${esc(schValue(p))}</text>`;
    const pinLabel = (pn, x, y, side) => {
      const net = NL.netOf.get(pinKey(p.id, pn.n)), nn = names[net] || '';
      const used = net != null && NL.nets[net].partPins.length > 1;
      const dx = side === 'l' ? -6 : 6, anchor = side === 'l' ? 'end' : 'start';
      if (!used) return `<text x="${x + dx}" y="${y + 2.5}" font-size="6" fill="var(--mute)" text-anchor="${anchor}">nc</text>`;
      if (/^GND/.test(nn)) return `<path d="M${x} ${y} v6 M${x - 6} ${y + 6} h12 M${x - 4} ${y + 9} h8 M${x - 2} ${y + 12} h4" stroke="${ink}" fill="none"/>`;
      return `<text x="${x + dx}" y="${y + 2.5}" font-size="6.5" fill="#2f74e8" text-anchor="${anchor}" font-family="ui-monospace,monospace">${esc(nn)}</text>`;
    };
    if (sym) {
      s += `<g transform="translate(${X} ${Y})" color="${ink}" stroke-width="1.2">${sym.d}${label}`;
      for (const pn of def.pins(p)) { const at = sym.pins[pn.n]; if (at) s += pinLabel(pn, at[0], at[1], at[0] < 20 ? 'l' : 'r'); }
      s += '</g>';
    } else {
      const pins = def.pins(p), half = Math.ceil(pins.length / 2), h = Math.max(30, half * 12 + 12), w = 70;
      s += `<g transform="translate(${X} ${Y})"><rect x="0" y="0" width="${w}" height="${h}" fill="var(--panel2)" stroke="${ink}" stroke-width="1.2"/><text x="0" y="-12" font-size="8" fill="${ink}" font-weight="600">${esc(p.id)}</text><text x="0" y="-4" font-size="6.5" fill="var(--mute)">${esc(def.name)}</text>`;
      pins.forEach((pn, i) => {
        const left = i < half, y = 12 + (left ? i : i - half) * 12, x = left ? -12 : w + 12;
        s += `<path d="M${left ? 0 : w} ${y} H${x}" stroke="${ink}"/><text x="${left ? 3 : w - 3}" y="${y + 2.5}" font-size="6" fill="${ink}" text-anchor="${left ? 'start' : 'end'}">${esc(pn.label || pn.n)}</text>`;
        s += pinLabel(pn, x, y, left ? 'l' : 'r');
      });
      s += '</g>';
    }
  }
  if (!els.length) s += `<text x="20" y="40" font-size="12" fill="var(--mute)">Add parts to see their schematic.</text>`;
  g.innerHTML = s;
}
function schValue(p) {
  const def = PARTS[p.type], pr = p.props || {};
  if (p.type === 'resistor') return fmtEng(propNum(p, 'r'), 'Ω');
  if (/capacitor|electrolytic/.test(p.type)) return fmtEng(propNum(p, 'c'), 'F');
  if (p.type === 'led') return prop(p, 'color') + ' LED';
  return def.name;
}
function setView(mode) {
  S.viewMode = mode;
  $('#vBread').setAttribute('aria-pressed', mode === 'bread'); $('#vSch').setAttribute('aria-pressed', mode === 'sch');
  $('#world').style.display = mode === 'bread' ? '' : 'none'; $('#sch').style.display = mode === 'sch' ? '' : 'none';
  $('#gridbg').style.display = mode === 'bread' ? '' : 'none';
  $('#tools').style.display = mode === 'bread' ? '' : 'none';
  $('#hint').style.display = mode === 'bread' ? '' : 'none';
  $('#bench').style.background = mode === 'sch' ? 'var(--panel)' : '';
  if (mode === 'sch') { renderSchematic(); fitSch(); }
}
// Frames the schematic drawing in the view.
function fitSch() {
  const g = $('#sch'); let bb;
  try { bb = g.getBBox(); } catch (e) { return; }
  if (!bb.width) return;
  const r = $('#stage').getBoundingClientRect(), pad = 30;
  const k = Math.max(0.3, Math.min(3, Math.min((r.width - pad * 2) / bb.width, (r.height - pad * 2) / bb.height)));
  S.view = { k, x: (r.width - bb.width * k) / 2 - bb.x * k, y: (r.height - bb.height * k) / 2 - bb.y * k };
  applyView();
}

/* ======================= Exports ======================= */
let downloads = null;
if (window.claude && window.claude.use) window.claude.use('downloads').then(d => (downloads = d)).catch(() => { });
const fileName = ext => (S.proj.name || 'espsim').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') + ext;
async function offerFile(name, data, mime, text) {
  // Prefer the viewer's download capability; otherwise show the text with a Copy button.
  if (downloads) {
    try { await downloads.save({ filename: name, data: typeof data === 'string' ? new Blob([data], { type: mime }) : data }); setBanner('Saved ' + name, false, 2500); return; }
    catch (e) { if (e && /declin|cancel/i.test(String(e.message || e))) return; }
  }
  try {
    const url = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type: mime }) : data);
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (e) { }
  if (text != null) {
    modal(name, `<p class="note">If no download started, copy the contents below and save them as <b>${esc(name)}</b>.</p><textarea class="code" readonly id="expTxt">${esc(text)}</textarea><div class="row"><button class="btn pri" id="cpy">Copy</button></div>`);
    $('#cpy').onclick = async () => { try { await navigator.clipboard.writeText(text); setBanner('Copied', false, 1500); } catch (e) { $('#expTxt').select(); } };
  } else if (data instanceof Blob && /image/.test(mime)) {
    const u = URL.createObjectURL(data);
    modal(name, `<p class="note">If no download started, right-click (or long-press) the image to save it.</p><img src="${u}" alt="Exported breadboard" style="max-width:100%;background:#fff;border-radius:6px">`);
  }
}
function refDesignators() {
  const counts = {}, map = {};
  for (const p of S.proj.parts) {
    const def = PARTS[p.type];
    if (def.breadboard || def.noElectrical || def.instrument) continue;
    const pre = def.ref || 'U'; counts[pre] = (counts[pre] || 0) + 1; map[p.id] = pre + counts[pre];
  }
  return map;
}
function kicadNetlist() {
  const refs = refDesignators(), NL = S.NL, names = S.netNames, q = s => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const pinNum = (p, pn, i) => { const k = PARTS[p.type].kicad; return (k && k.pins && k.pins[pn.n]) || String(pn.num || i + 1); };
  let out = `(export (version "E")\n  (design (source ${q(S.proj.name)}) (date ${q(new Date().toLocaleString())}) (tool "ESPSIM"))\n  (components`;
  for (const p of S.proj.parts) {
    const r = refs[p.id]; if (!r) continue;
    const k = PARTS[p.type].kicad || { lib: 'Connector_Generic', part: 'Conn_01x' + String(PARTS[p.type].pins(p).length).padStart(2, '0'), fp: '' };
    out += `\n    (comp (ref ${q(r)}) (value ${q(schValue(p))}) (footprint ${q(k.fp || '')}) (libsource (lib ${q(k.lib)}) (part ${q(k.part)}) (description ${q(PARTS[p.type].name)})) (property (name "ESPSIM id") (value ${q(p.id)})))`;
  }
  out += `)\n  (nets`;
  let code = 1;
  for (const n of NL.nets) {
    const nodes = [];
    for (const kk of n.partPins) {
      const { part, pin } = NL.pinInfo.get(kk); const r = refs[part.id]; if (!r) continue;
      const i = PARTS[part.type].pins(part).findIndex(x => x.n === pin.n);
      nodes.push(`(node (ref ${q(r)}) (pin ${q(pinNum(part, pin, i))}))`);
    }
    if (nodes.length < 1) continue;
    out += `\n    (net (code ${q(code++)}) (name ${q('/' + names[n.id])})\n      ${nodes.join('\n      ')})`;
  }
  return out + '))\n';
}
function bomCsv() {
  const refs = refDesignators(), groups = new Map();
  for (const p of S.proj.parts) {
    const r = refs[p.id]; if (!r) continue;
    const key = p.type + '|' + schValue(p);
    if (!groups.has(key)) groups.set(key, { refs: [], name: PARTS[p.type].name, value: schValue(p), fp: (PARTS[p.type].kicad || {}).fp || '' });
    groups.get(key).refs.push(r);
  }
  const cell = s => `"${String(s).replace(/"/g, '""')}"`;
  return 'Quantity,References,Part,Value,Footprint\n' + [...groups.values()].map(g => [g.refs.length, g.refs.join(' '), g.name, g.value, g.fp].map(cell).join(',')).join('\n') + '\n';
}
function benchSvg(sch) {
  // Standalone SVG of the current view's content, cropped to the parts.
  const src = sch ? $('#sch') : $('#world');
  const bb = src.getBBox(), pad = 20;
  const css = getComputedStyle(document.body);
  let inner = src.innerHTML.replace(/var\(--([\w-]+)\)/g, (m, v) => css.getPropertyValue('--' + v).trim() || '#888');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bb.x - pad} ${bb.y - pad} ${bb.width + pad * 2} ${bb.height + pad * 2}" width="${Math.round((bb.width + pad * 2) * 2)}" height="${Math.round((bb.height + pad * 2) * 2)}"><rect x="${bb.x - pad}" y="${bb.y - pad}" width="${bb.width + pad * 2}" height="${bb.height + pad * 2}" fill="${sch ? '#ffffff' : css.getPropertyValue('--mat').trim()}"/><defs>${ART_DEFS}</defs>${inner}</svg>`;
}
async function svgToPng(svg) {
  const img = new Image(); const u = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = u; });
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d').drawImage(img, 0, 0);
  return await new Promise(res => c.toBlob(res, 'image/png'));
}
async function shareCode() {
  const json = JSON.stringify({ espsim: 1, name: S.proj.name, parts: S.proj.parts, wires: S.proj.wires, settings: S.proj.settings });
  const bytes = new TextEncoder().encode(json);
  let packed = bytes;
  try { packed = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); } catch (e) { }
  let bin = ''; packed.forEach(b => (bin += String.fromCharCode(b)));
  return 'ESPSIM1:' + (packed === bytes ? 'J' : 'Z') + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function readShareCode(code) {
  const m = /ESPSIM1:([JZ])([\w-]+)/.exec(code.trim()); if (!m) throw new Error('That is not an ESPSIM share code.');
  const bin = atob(m[2].replace(/-/g, '+').replace(/_/g, '/')); const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  const raw = m[1] === 'Z' ? new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()) : bytes;
  return JSON.parse(new TextDecoder().decode(raw));
}
function validProject(d) {
  // Only keep known part types and well-formed wires from imported data.
  if (!d || !Array.isArray(d.parts)) throw new Error('No parts found in that project.');
  // Part ids end up in SVG attributes, so only letters, digits, _ and - pass.
  const cleanProps = (type, props) => {
    const out = {}, defs = PARTS[type].props;
    for (const [k, pd] of Object.entries(defs)) {
      let v = props && props[k] != null ? String(props[k]).slice(0, 200) : pd.def;
      if (pd.type === 'select' && !pd.options.includes(v)) v = pd.def;
      if (pd.type === 'eng' && isNaN(parseEng(v))) v = pd.def;
      out[k] = v;
    }
    return out;
  };
  const numState = st => { const o = {}; if (st && typeof st === 'object') for (const [k, v] of Object.entries(st)) if (/^\w{1,12}$/.test(k) && (typeof v === 'number' || typeof v === 'boolean')) o[k] = v; return o; };
  const parts = d.parts.filter(p => p && PARTS[p.type] && /^[\w-]{1,40}$/.test(String(p.id))).map(p => ({ id: String(p.id), type: p.type, x: snapG(+p.x || 0), y: snapG(+p.y || 0), rot: ((+p.rot || 0) % 4 + 4) % 4, props: cleanProps(p.type, p.props), code: typeof p.code === 'string' ? p.code.slice(0, 200000) : undefined, blocks: p.blocks && Array.isArray(p.blocks.setup) && Array.isArray(p.blocks.loop) ? p.blocks : undefined, mode: p.mode === 'blocks' && p.blocks ? 'blocks' : undefined, state: numState(p.state), nvs: p.nvs && typeof p.nvs === 'object' ? JSON.parse(JSON.stringify(p.nvs)) : undefined }));
  const ids = new Set(parts.map(p => p.id));
  const wires = (d.wires || []).filter(w => w && w.a && w.b && ids.has(w.a.p) && ids.has(w.b.p)).map(w => ({ id: String(w.id || uid()), a: { p: w.a.p, n: String(w.a.n) }, b: { p: w.b.p, n: String(w.b.n) }, color: /^#[0-9a-f]{3,8}$/i.test(w.color) ? w.color : '#2e9e4f', via: Array.isArray(w.via) ? w.via.filter(v => Array.isArray(v)).map(v => [+v[0] || 0, +v[1] || 0]) : [] }));
  return { name: String(d.name || 'Imported').slice(0, 80), parts, wires, settings: d.settings || {} };
}
async function doExport(kind) {
  $('#expMenu').classList.remove('open');
  syncEditor();
  if (kind === 'project') { const j = JSON.stringify({ espsim: 1, name: S.proj.name, parts: S.proj.parts, wires: S.proj.wires, settings: S.proj.settings }, null, 1); return offerFile(fileName('.espsim'), j, 'application/json', j); }
  if (kind === 'ino') {
    const b = activeBoardPart(); if (!b) { setBanner('There is no board with a sketch.', false, 2500); return; }
    // MicroPython programs export as main.py (copy it to the board with Thonny or mpremote).
    // CircuitPython programs (they import board) are saved as code.py on the CIRCUITPY drive.
    if (pyIsPython(b.code || '') && /^\s*import\s+board\b/m.test(b.code)) { const h = `# ${S.proj.name}: CircuitPython program for ${PARTS[b.type].name}\n# Exported from ESPSIM. Save it on the CIRCUITPY drive as code.py.\n\n`; return offerFile(fileName('.py'), h + b.code, 'text/plain', h + b.code); }
    if (pyIsPython(b.code || '')) { const h = `# ${S.proj.name}: MicroPython program for ${PARTS[b.type].name}\n# Exported from ESPSIM. Save it on the board as main.py.\n\n`; return offerFile(fileName('.py'), h + b.code, 'text/plain', h + b.code); }
    const head = `// ${S.proj.name} — sketch for ${PARTS[b.type].name}\n// Exported from ESPSIM. Board: ${PARTS[b.type].name}\n\n`;
    return offerFile(fileName('.ino'), head + b.code, 'text/plain', head + b.code);
  }
  if (kind === 'kicad') { const t = kicadNetlist(); return offerFile(fileName('.net'), t, 'text/plain', t); }
  if (kind === 'bom') { const t = bomCsv(); return offerFile(fileName('_bom.csv'), t, 'text/csv', t); }
  if (kind === 'svg' || kind === 'png' || kind === 'sch') {
    const wasSch = S.viewMode === 'sch';
    if (kind === 'sch' && !wasSch) { setView('sch'); }
    const svg = benchSvg(kind === 'sch');
    if (kind === 'sch' && !wasSch) setView('bread');
    if (kind === 'png') { try { const png = await svgToPng(svg); return offerFile(fileName('.png'), png, 'image/png'); } catch (e) { setBanner('PNG export failed: ' + e.message, true, 4000); return; } }
    return offerFile(fileName(kind === 'sch' ? '_schematic.svg' : '.svg'), svg, 'image/svg+xml', svg);
  }
  if (kind === 'share') {
    const code = await shareCode();
    modal('Share this project', `<p>Anyone with ESPSIM can open this code from <b>Projects → Open</b>. It holds the whole circuit and sketch; nothing is uploaded anywhere.</p><textarea class="code" readonly id="shTxt" style="min-height:120px">${esc(code)}</textarea><div class="row"><button class="btn pri" id="shCpy">Copy code</button><span class="note">${code.length.toLocaleString()} characters</span></div>`);
    $('#shCpy').onclick = async () => { try { await navigator.clipboard.writeText(code); setBanner('Share code copied', false, 2000); } catch (e) { $('#shTxt').select(); } };
  }
}

/* ======================= Circuit checker ======================= */
/* Rule-based checks that run on this device (no AI service). */
function runChecks() {
  const out = [], NL = S.NL, names = S.netNames;
  const add = (lvl, msg, id) => out.push({ lvl, msg, id });
  const netOf = (p, n) => NL.netOf.get(pinKey(p.id, n));
  const partsOn = net => net == null ? [] : NL.nets[net].partPins.map(k => { const i = NL.pinInfo.get(k); return { p: i.part, pin: i.pin }; });
  const isSupplyNet = net => partsOn(net).some(({ p, pin }) => (PARTS[p.type].board && /^(3V3|5V|VIN|VBUS|VSYS)$/.test(pin.label)) || (PARTS[p.type].cat === 'Power' && pin.n === 'P'));
  const isGnd = net => /^GND/.test(names[net] || '');
  const isGpio = net => partsOn(net).some(({ p, pin }) => PARTS[p.type].board && pin.gpio != null);
  const limiting = new Set(['resistor', 'pot', 'slide_pot', 'ldr', 'ntc', 'lamp']);
  if (!S.proj.parts.length) add('info', 'The bench is empty.');
  for (const p of S.proj.parts) {
    const def = PARTS[p.type];
    if (def.breadboard || def.noElectrical) continue;
    const pins = def.pins(p);
    const nets = pins.map(pn => netOf(p, pn.n));
    const connected = nets.filter(n => n != null && NL.nets[n].partPins.length > 1).length;
    if (!def.board && pins.length && connected === 0) add('warn', `${p.id} (${def.name}) isn't connected to anything.`, p.id);
    // Supply shorted straight to ground.
    if (def.cat === 'Power' && pins.some(x => x.n === 'P') && pins.some(x => x.n === 'N') && netOf(p, 'P') === netOf(p, 'N')) add('bad', `${p.id}: its + and − are wired together (short circuit).`, p.id);
    if (def.board) {
      for (const rail of ['3V3', '5V', 'VIN']) { const pr = pins.find(x => x.label === rail); if (pr && isGnd(netOf(p, pr.n))) add('bad', `${p.id}: ${rail} is wired to GND (short circuit).`, p.id); }
      if (prop(p, 'power') === 'external') { const vin = pins.find(x => /^(VIN|VSYS|5V)$/.test(x.label)); if (vin && NL.nets[netOf(p, vin.n)].partPins.length < 2) add('warn', `${p.id} is set to external power but nothing feeds its VIN/5V pin.`, p.id); }
      if (def.mcu.family === 'esp32' && /WiFi\.begin/.test(p.code || '')) for (const m of (p.code || '').matchAll(/analogRead\(\s*(\d+)\s*\)/g)) if ((def.mcu.adc2 || []).includes(+m[1])) add('warn', `${p.id}: analogRead(${m[1]}) uses ADC2, which stops working while Wi-Fi is on. Use GPIO 32–39.`, p.id);
      for (const m of (p.code || '').matchAll(/pinMode\(\s*(\d+)\s*,\s*OUTPUT/g)) if ((def.mcu.inputOnly || []).includes(+m[1])) add('bad', `${p.id}: GPIO ${m[1]} is input-only and can't be an OUTPUT.`, p.id);
      if (def.mcu.strapping) for (const g of def.mcu.strapping) { const pin = pins.find(x => x.gpio === g); if (pin && partsOn(netOf(p, pin.n)).some(o => o.p.type === 'button' || o.p.type === 'button2') && g === 12) add('warn', `${p.id}: GPIO 12 is a boot-strapping pin; a button pulling it high at reset can stop the ESP32 booting.`, p.id); }
    }
    // LED without a current-limiting part in its path.
    if (p.type === 'led' || p.type === 'rgb_led') {
      const ends = p.type === 'led' ? [netOf(p, 'A'), netOf(p, 'K')] : ['R', 'G', 'B', 'K'].map(n => netOf(p, n));
      const hasLimit = ends.some(n => partsOn(n).some(o => limiting.has(o.p.type)));
      const driven = ends.some(n => isSupplyNet(n) || isGpio(n));
      if (driven && !hasLimit) add('bad', `${p.id}: LED has no series resistor. It will draw too much current (and can damage the pin).`, p.id);
    }
    if (p.type === 'electrolytic' && S.frame && S.frame.vis[p.id] && S.frame.vis[p.id].rev) add('bad', `${p.id}: electrolytic capacitor is reverse-biased (+ leg on the lower voltage).`, p.id);
    // Motors, relays and lamps on a bare GPIO.
    if (['dc_motor', 'robot_2wd', 'lamp'].includes(p.type) && pins.some(pn => isGpio(netOf(p, pn.n)))) add('bad', `${p.id}: a ${def.name.toLowerCase()} needs more current than a GPIO can give. Use a transistor, MOSFET module or motor driver.`, p.id);
    // 5 V sensor outputs into 3.3 V microcontrollers.
    if (p.type === 'hcsr04') {
      const echo = netOf(p, 'ECHO');
      for (const { p: b, pin } of partsOn(echo)) if (PARTS[b.type].board && PARTS[b.type].mcu.vcc < 5 && !PARTS[b.type].mcu.fiveTolerant) add('warn', `${p.id}: ECHO outputs 5 V straight into ${b.id} GPIO ${pin.gpio} (3.3 V). Add a 1k/2k divider.`, p.id);
      if (partsOn(netOf(p, 'VCC')).some(({ p: b, pin }) => PARTS[b.type].board && pin.label === '3V3')) add('warn', `${p.id}: HC-SR04 needs 5 V; on 3.3 V it won't measure.`, p.id);
    }
    // Floating logic inputs.
    if (def.cat === 'Logic') for (const pn of pins) {
      if (/^(Y|Q|NQ|QH_|NQH|QH|CO|Q\d|Q[A-H]|\dQ|\dNQ|\dY|VCC|GND)$/.test(pn.n)) continue;
      const n = netOf(p, pn.n);
      if (n == null || NL.nets[n].partPins.length < 2) add('warn', `${p.id}: input ${pn.n} is floating. Tie it high or low.`, p.id);
    }
    if ((def.cat === 'Logic' || p.type === 'ic_555') && pins.some(x => x.n === 'VCC')) {
      if (NL.nets[netOf(p, 'VCC')].partPins.length < 2 || NL.nets[netOf(p, 'GND')].partPins.length < 2) add('bad', `${p.id}: VCC and GND must both be connected.`, p.id);
    }
    if (pins.some(x => x.n === 'VCC') && !def.board && def.cat !== 'Logic') {
      const n = netOf(p, 'VCC');
      if (n != null && NL.nets[n].partPins.length < 2) add('warn', `${p.id}: VCC isn't connected, so the module has no power.`, p.id);
    }
  }
  if (S.frame) for (const p of S.proj.parts) { const v = S.frame.vis[p.id]; if (v && v.warn && v.warn.length) v.warn.forEach(w => add('bad', `${p.id}: ${w}`, p.id)); if (v && v.dead) add('bad', `${p.id}: LED burnt out from too much current.`, p.id); }
  const sym = { bad: '!', warn: '!', ok: '✓', info: 'i' };
  if (!out.some(o => o.lvl === 'bad' || o.lvl === 'warn')) out.push({ lvl: 'ok', msg: 'No problems found by the rule checks.' });
  $('#checkBody').innerHTML = `<p class="note">These checks run on this device against common wiring mistakes. They are rules, not a guarantee the circuit is safe to build.</p>` +
    out.map(o => `<div class="chk ${o.lvl}"><i aria-hidden="true">${sym[o.lvl]}</i><div>${esc(o.msg)}${o.id ? ` <button data-sel="${esc(o.id)}">show</button>` : ''}</div></div>`).join('');
  $$('#checkBody [data-sel]').forEach(b => b.onclick = () => { select('p:' + b.dataset.sel); showTab('insp'); });
  return out;
}

/* ======================= Projects & templates ======================= */
function tplPreview(proj) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, s = '';
  const parts = [...proj.parts].sort((a, b) => (PARTS[b.type].breadboard ? 1 : 0) - (PARTS[a.type].breadboard ? 1 : 0));
  for (const p of parts) {
    const def = PARTS[p.type]; if (!def) continue;
    const [bx, by, bw, bh] = def.box(p);
    for (const [cx, cy] of [[bx, by], [bx + bw, by + bh]]) { const [rx, ry] = rotPt(cx, cy, p.rot || 0); x0 = Math.min(x0, p.x + rx); y0 = Math.min(y0, p.y + ry); x1 = Math.max(x1, p.x + rx); y1 = Math.max(y1, p.y + ry); }
    s += `<g transform="translate(${p.x} ${p.y}) rotate(${(p.rot || 0) * 90})">${def.svg(p)}</g>`;
  }
  const saved = S.proj; S.proj = proj;
  for (const w of proj.wires) { const d = wirePath(w); if (d) s += `<path d="${d}" fill="none" stroke="${w.color || wireColorFor(w.a) || '#2e9e4f'}" stroke-width="2.2" stroke-linecap="round"/>`; }
  S.proj = saved;
  return `<svg viewBox="${x0 - 10} ${y0 - 10} ${x1 - x0 + 20} ${y1 - y0 + 20}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${s}</svg>`;
}
const tplCache = {};
function tplProject(t) {
  if (!tplCache[t.id]) {
    const d = t.build(), saved = S.proj;
    S.proj = d; // wireColorFor looks parts up in S.proj
    d.wires.forEach((w, i) => (w.color = w.color || wireColorFor(w.a) || wireColorFor(w.b) || WIRE_COLORS[i % 6]));
    S.proj = saved; tplCache[t.id] = d;
  }
  return JSON.parse(JSON.stringify(tplCache[t.id]));
}
let projView = 'mine', tplFilter = 'All', tplSearch = '', tplSel = null, tplGroup = 'topic', tplLevel = 'All';
function openProjects(view) {
  projView = view || projView;
  $$('#mProj [data-pv]').forEach(b => b.setAttribute('aria-pressed', b.dataset.pv === projView));
  const B = $('#mProjB');
  B.className = 'body';
  if (projView === 'mine') {
    const idx = projIndex();
    B.innerHTML = (S.storageOK ? '' : '<p class="note">This view has no browser storage, so projects are not kept between visits. Use Export → Project file to keep your work.</p>') +
      (idx.length ? `<table class="plist"><tbody>${idx.map(e => `<tr><td><b>${esc(e.name)}</b><div class="note">${e.board ? esc(PARTS[e.board]?.name || e.board) + ', ' : ''}edited ${new Date(e.updated).toLocaleString()}</div></td><td><button class="btn sm" data-open="${e.id}">Open</button> <button class="btn sm" data-dup="${e.id}">Duplicate</button> <button class="btn sm" data-rm="${e.id}">Delete</button></td></tr>`).join('')}</tbody></table>` : '<p>No saved projects yet. Start from a template or a blank bench.</p>') +
      `<p class="note">Projects are saved in this browser only, without limit, and never leave your device. Clearing site data removes them, so export the ones you want to keep.</p>`;
  } else if (projView === 'tpl') {
    // Three columns: categories | matching projects | the selected project.
    // (A list with a detail pane reads faster than a wall of cards, and
    // leaves room for the step-by-step guide button.)
    B.className = 'body split';
    // Group by topic or by microcontroller family, and filter by level.
    const byBoard = tplGroup === 'board';
    const groupOf = t => byBoard ? familyOf(t.board).name : t.cat;
    const cats = ['All', ...(byBoard ? FAMILIES.map(f => f.name) : TEMPLATE_CATS)];
    if (!cats.includes(tplFilter)) tplFilter = 'All';
    const match = t => (!tplSearch || (t.title + ' ' + t.desc + ' ' + t.cat + ' ' + (t.board ? PARTS[t.board].name : '')).toLowerCase().includes(tplSearch)) && (tplLevel === 'All' || difficultyOf(t).level === tplLevel);
    const count = c => TEMPLATES.filter(t => (c === 'All' || groupOf(t) === c) && match(t)).length;
    const list = TEMPLATES.filter(t => (tplFilter === 'All' || groupOf(t) === tplFilter) && match(t))
      .sort((a, b) => byBoard || tplLevel !== 'All' ? difficultyOf(a).score - difficultyOf(b).score : 0);
    if (!list.some(t => t.id === tplSel)) tplSel = list.length ? list[0].id : null;
    const T = TEMPLATES.find(t => t.id === tplSel);
    const steps = T ? tutorialFor(T).steps.length : 0;
    const lv = t => difficultyOf(t).level;
    B.innerHTML = `<nav class="lib-cats" aria-label="Categories"><div class="seg" style="margin:0 2px 10px;display:flex" role="group" aria-label="Group projects by"><button data-grp="topic" aria-pressed="${!byBoard}">Topic</button><button data-grp="board" aria-pressed="${byBoard}">Board</button></div>${cats.map(c => `<button data-cat="${esc(c)}" aria-pressed="${c === tplFilter}" style="--hue:${c === 'All' ? 'var(--ink)' : hueOf(c)}"><b class="dot"></b>${esc(c)}<span>${count(c)}</span></button>`).join('')}</nav>
      <div class="lib-list"><div class="lib-search"><input type="search" id="tplQ" placeholder="Search ${TEMPLATES.length} projects" aria-label="Search projects" value="${esc(tplSearch)}"><div class="lvls" role="group" aria-label="Level">${['All', ...LEVELS].map(l => `<button data-lvl="${l}" aria-pressed="${l === tplLevel}" class="lv-${l.toLowerCase()}">${l}</button>`).join('')}</div></div>
        <div role="listbox" aria-label="Projects">${list.map(t => `<button class="lib-row" role="option" data-pick="${t.id}" aria-selected="${t.id === tplSel}"><b>${esc(t.title)}</b><small>${esc(t.board ? PARTS[t.board].name : 'No microcontroller')}</small><em class="lv-${lv(t).toLowerCase()}">${lv(t)}</em></button>`).join('') || '<p class="note" style="padding:14px">Nothing matches that search.</p>'}</div>
        <div class="lib-foot">Every circuit and sketch here was written for ESPSIM.</div></div>
      <div class="lib-detail">${T ? `${tplPreview(tplProject(T))}<h3>${esc(T.title)}</h3><p class="desc">${esc(T.desc)}</p>
        <dl><dt>Board</dt><dd>${esc(T.board ? PARTS[T.board].name : 'None, circuit only')}</dd><dt>Level</dt><dd>${lv(T)}${difficultyOf(T).features.length ? '. Uses ' + esc(difficultyOf(T).features.join(', ')) : ''}</dd><dt>Topic</dt><dd>${esc(T.cat)}</dd><dt>Guide</dt><dd>${steps} steps</dd></dl>
        <div class="row"><button class="btn pri" data-tpl="${T.id}">Open project</button><button class="btn" data-tut="${T.id}">Build it step by step</button></div>
        <p class="note" style="margin-top:14px">The step-by-step guide starts from an empty bench and walks you through placing each part, every wire and the code, checking each step as you go.</p>` : ''}</div>`;
    $('#tplQ').oninput = e => { tplSearch = e.target.value.toLowerCase(); const pos = e.target.selectionStart; openProjects('tpl'); const q = $('#tplQ'); q.focus(); q.setSelectionRange(pos, pos); };
    const sel = B.querySelector('.lib-row[aria-selected=true]'); if (sel) sel.scrollIntoView({ block: 'nearest' });
  } else if (projView === 'new') {
    const boardsList = PART_ORDER.filter(t => PARTS[t].board);
    B.innerHTML = `<h3>Start a blank project</h3><p class="desc">Pick the board to put on the bench. A breadboard comes with it.</p><div class="boards-list">${boardsList.map(t => `<button data-newb="${t}">${miniSvg(t, 110, 60)}<div><b>${esc(PARTS[t].name)}</b><span>${esc(PARTS[t].desc)}</span></div></button>`).join('')}<button data-newb=""><svg viewBox="0 0 100 60"><rect x="10" y="14" width="80" height="32" rx="3" fill="#d9d9d9"/></svg><div><b>Breadboard only</b><span>Circuits without a microcontroller</span></div></button></div>`;
  } else {
    B.innerHTML = `<h3>Open a share code</h3><p class="desc">Paste a code that starts with ESPSIM1:</p><textarea class="code" id="impCode" style="min-height:90px"></textarea><div class="row"><button class="btn pri" id="impGo">Open code</button></div>
      <h3 style="margin-top:18px">Open a project file</h3><p class="desc">Choose an .espsim file exported from ESPSIM.</p><input type="file" id="impFile" accept=".espsim,.json,application/json">
      <p class="note" style="margin-top:12px">Opened projects can contain sketches; they run inside the simulator's sandbox only when you press Run.</p>`;
    $('#impGo').onclick = async () => { try { loadProject(newProject(undefined, validProject(await readShareCode($('#impCode').value)))); closeModals(); } catch (e) { setBanner(e.message, true, 4000); } };
    $('#impFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { loadProject(newProject(undefined, validProject(JSON.parse(await f.text())))); closeModals(); } catch (err) { setBanner('Could not open that file: ' + err.message, true, 4000); } };
  }
  $('#mProj').classList.add('on');
}
function showAbout() {
  const desk = !!(window.__TAURI__ && window.__TAURI__.core);
  modal('About ESPSIM', `<p><b>ESPSIM ${esc(window.ESPSIM_VERSION || '')}</b> is a circuit and microcontroller simulator.</p>
  <p class="desc">Everything runs on this device. There are no accounts or tracking, and projects stay in this browser unless you export them.</p>
  <h3>Open-source parts</h3><p class="desc">avr8js (MIT) emulates the ATmega328P. ${desk ? 'arduino-cli (GPL-3.0, source at github.com/arduino/arduino-cli) compiles and uploads sketches. ' : ''}DM Sans, Sora and Geist Mono are under the SIL Open Font License. Licence texts are in the install folder.</p>`);
}
function setupProjects() {
  $('#projBtn').onclick = () => openProjects();
  $('#emptyTpl').onclick = () => openProjects('tpl');
  $$('#mProj [data-pv]').forEach(b => b.onclick = () => openProjects(b.dataset.pv));
  $('#aboutBtn').onclick = showAbout;
  $('#mProjB').addEventListener('click', e => {
    const t = e.target.closest('[data-tpl],[data-tut],[data-pick],[data-open],[data-dup],[data-rm],[data-newb],[data-cat],[data-grp],[data-lvl]'); if (!t) return;
    if (t.dataset.grp) { tplGroup = t.dataset.grp; tplFilter = 'All'; openProjects('tpl'); return; }
    if (t.dataset.lvl) { tplLevel = t.dataset.lvl; openProjects('tpl'); return; }
    if (t.dataset.pick) { tplSel = t.dataset.pick; openProjects('tpl'); return; }
    if (t.dataset.tut) { closeModals(); startTutorial(t.dataset.tut); return; }
    if (t.dataset.cat) { tplFilter = t.dataset.cat; openProjects('tpl'); return; }
    if (t.dataset.tpl) { const T = TEMPLATES.find(x => x.id === t.dataset.tpl); const d = tplProject(T); loadProject(newProject(T.title, d)); closeModals(); return; }
    if (t.dataset.open) { const p = store.get('p.' + t.dataset.open); if (p) { loadProject(p); closeModals(); } return; }
    if (t.dataset.dup) { const p = store.get('p.' + t.dataset.dup); if (p) { const c = newProject(p.name + ' (copy)', { parts: p.parts, wires: p.wires, settings: p.settings }); loadProject(c); saveProject(); openProjects('mine'); } return; }
    if (t.dataset.rm) {
      const id = t.dataset.rm, e2 = projIndex().find(x => x.id === id);
      modal('Delete project', `<p>Delete <b>${esc(e2 ? e2.name : id)}</b> from this browser? This can't be undone.</p><div class="row"><button class="btn stop" id="rmGo">Delete</button><button class="btn" data-close>Cancel</button></div>`);
      $('#rmGo').onclick = () => { store.del('p.' + id); store.set('index', projIndex().filter(x => x.id !== id)); $('#mGen').classList.remove('on'); if (S.proj.id === id) loadProject(newProject()); openProjects('mine'); };
      return;
    }
    if (t.dataset.newb !== undefined) {
      const p = newProject('Untitled');
      if (t.dataset.newb) { p.parts.push({ id: 'u1', type: t.dataset.newb, x: 100, y: 260, rot: 0, props: { power: 'usb' }, code: defaultSketch(t.dataset.newb) }); }
      p.parts.unshift({ id: 'bb', type: 'breadboard', x: 0, y: 0, rot: 0, props: {} });
      loadProject(p); closeModals();
    }
  });
}
function loadProject(p) {
  if (S.running) stopSim();
  setBanner('');
  S.proj = p; S.sel.clear(); S.undo = []; S.redo = []; S.activeBoard = null; S.frame = null;
  S.tut = null; drawGhost(null); // opening any project closes a running guide
  serial.text = ''; serial.plotData = []; $('#serOut').textContent = '';
  renderAll(); fitView(); saveProject(); renderLearn();
}

/* ======================= Learn: lessons & practice ======================= */
/* Lessons pair a template with goals checked live against the simulation. */
const LESSONS = [
  { id: 'ohm', title: 'Ohm\'s law', tpl: 'lab-ohm', text: 'Current through a resistor is I = V / R.', goals: [
    ['Run the simulation', f => !!f],
    ['Set the supply so 10 mA flows through the 1 kΩ resistor', f => near(visOf(f, 'r1', 'i'), 0.010, 0.0005)],
    ['Then change the resistor so 2 mA flows at 10 V', f => near(visOf(f, 'r1', 'i'), 0.002, 0.0002) && near(visOf(f, 'r1', 'v'), 10, 0.2)]] },
  { id: 'led', title: 'Choosing an LED resistor', tpl: 'lab-led-resistor', text: 'R = (Vsupply − Vforward) / I. A red LED drops about 1.9 V.', goals: [
    ['Run it and read the LED current on the ammeter', f => !!f],
    ['Pick a resistor that gives 9–11 mA', f => between(visOf(f, 'd1', 'i'), 0.009, 0.011)]] },
  { id: 'div', title: 'Voltage divider', tpl: 'lab-divider', text: 'Vout = Vin × R2 / (R1 + R2).', goals: [
    ['Run it: 9 V × 4.7k / 14.7k ≈ 2.88 V', f => near(visOf(f, 'r2', 'v'), 2.877, 0.05)],
    ['Make the divider output 4.5 V', f => near(visOf(f, 'r2', 'v'), 4.5, 0.08)]] },
  { id: 'rc', title: 'RC time constant', tpl: 'lab-rc', text: 'After one τ = RC the capacitor reaches 63 % of the step. Here τ = 47 ms.', goals: [
    ['Run it and watch CH1 on the scope', f => !!f],
    ['Change R or C so the capacitor fully charges (above 4.9 V) each half cycle', f => (visOf(f, 'c1', 'v') ?? 0) > 4.9]] },
  { id: 'pullup', title: 'Buttons and pull-ups', tpl: 'esp32-button', text: 'INPUT_PULLUP holds the pin high; pressing the button pulls it to GND.', goals: [
    ['Run the sketch', f => !!f],
    ['Press the button (hold it) and see the LED light', f => (visOf(f, 'd1', 'b') ?? 0) > 0.3]] },
  { id: 'pwm', title: 'PWM brightness', tpl: 'esp32-pot', text: 'PWM switches a pin on and off fast; the average sets the brightness.', goals: [
    ['Run it', f => !!f],
    ['Turn the pot so the LED is very dim (under 1 mA)', f => between(visOf(f, 'd1', 'i'), 0.00001, 0.001)],
    ['Now make it bright (over 4 mA)', f => (visOf(f, 'd1', 'i') ?? 0) > 0.004]] },
  { id: 'gates', title: 'Logic gate truth tables', tpl: 'gate-lab', text: 'AND is 1 only when both inputs are 1; XOR when they differ.', goals: [
    ['Light the XOR LED', f => (visOf(f, 'd1', 'b') ?? 0) > 0.3],
    ['Light the AND LED', f => (visOf(f, 'd0', 'b') ?? 0) > 0.3]] },
  { id: '555', title: '555 astable frequency', tpl: '555-tone', text: 'f = 1.44 / ((R1 + 2·R2)·C).', goals: [
    ['Run it and read the tone frequency on the buzzer', f => (visOf(f, 'bz', 'f') ?? 0) > 100],
    ['Change R2 so the tone is between 300 and 400 Hz', f => between(visOf(f, 'bz', 'f'), 300, 400)]] }
];
const visOf = (f, id, k) => (f && f.vis[id] ? f.vis[id][k] : null);
const near = (v, t, tol) => v != null && Math.abs(v - t) <= tol;
const between = (v, a, b) => v != null && v >= a && v <= b;
let activeLesson = null; const lessonDone = {};
/* ======================= Learn panel =======================
 * One flow: pick a board, then work through its course lesson by lesson
 * in this panel while the circuit for each lesson sits on the bench beside
 * it. Opening a lesson loads its circuit straight away, so reading and
 * running are one step. Back/Next walk the course; the outline jumps.
 * Progress (lessons finished) is kept in this browser.
 * The older tools (step-by-step guides, lab lessons, exam practice) are
 * under "Practice" at the end of the panel.                               */
let courseNav = false, courseFam = store.get('courseFam') || 'esp32', courseIdx = store.get('courseIdx') || 0, learnView = 'course', outlineOpen = false;
function courseDone() { return store.get('courseDone') || {}; }
function courseSteps(C) {
  // the course as one ordered list of lessons
  const steps = [{ k: 'board', title: 'The board and its pins', part: 'Start' }];
  for (const c of C.chapters) steps.push({ k: c.id, title: c.title, part: 'Concepts', tpl: c.project });
  for (const L of LEVELS) for (const t of C.ladder[L]) steps.push({ k: 'p:' + t.id, title: t.title, part: L + ' projects', tpl: t });
  return steps;
}
function loadLessonCircuit(T) {
  if (!T || (S.proj && S.proj.lessonOf === T.id)) return;
  if (S.running) stopSim();
  const p = newProject(T.title, tplProject(T)); p.lessonOf = T.id;
  loadProject(p);
}
function renderLearn() {
  const L = $('#learnBody'); if (!L) return;
  if (S.tut) { L.innerHTML = tutorialPanel(); wireTutorialPanel(L); return; }
  if (learnView === 'practice') return renderPractice(L);
  const C = courseFor(courseFam), steps = courseSteps(C), done = courseDone();
  courseIdx = Math.max(0, Math.min(steps.length - 1, courseIdx));
  const st = steps[courseIdx], key = k => courseFam + ':' + k;
  const nDone = steps.filter(x => done[key(x.k)]).length;
  let body = '';
  if (st.k === 'board') {
    const F = C.facts;
    body = `<p>${esc(F.desc)}</p>
      <dl class="facts"><dt>Chip</dt><dd>${esc(F.chip)}</dd><dt>Logic</dt><dd>${F.vcc} V${F.five ? ', inputs tolerate 5 V' : F.vcc < 5 ? ', keep 5 V signals off the pins' : ''}</dd>
      <dt>Analog in</dt><dd>${F.adcBits}-bit, 0 to ${2 ** F.adcBits - 1}</dd><dt>PWM</dt><dd>0 to ${2 ** F.pwmBits - 1}</dd>
      ${F.i2c ? `<dt>I²C</dt><dd>SDA ${F.i2c.sda}, SCL ${F.i2c.scl}</dd>` : ''}${F.led ? `<dt>LED</dt><dd>GPIO ${F.led.gpio}</dd>` : ''}<dt>Per pin</dt><dd>about ${Math.round(F.maxI * 1000)} mA</dd></dl>
      <table class="pintab"><thead><tr><th>Pin</th><th>No.</th><th>Also</th></tr></thead><tbody>${F.rows.filter(r => r.gpio != null || r.roles.length).map(r => `<tr><td>${esc(r.pin)}</td><td>${r.gpio ?? ''}</td><td>${esc(r.roles.join(', '))}</td></tr>`).join('')}</tbody></table>`;
  } else if (st.k.startsWith('p:')) {
    const T = st.tpl, D = difficultyOf(T), d = tplProject(T), board = d.parts.find(p => PARTS[p.type].board);
    body = `<p>${esc(T.desc)}</p>${D.features.length ? `<p class="note">Uses ${esc(D.features.join(', '))}.</p>` : ''}
      <h5>What the code does</h5><ol class="explain">${explainCode(board ? board.code || '' : '').map(x => `<li>${esc(x)}</li>`).join('')}</ol>
      <p class="note">The code is in the Code tab, with comments on the project's own logic. Press Run to try it.</p>`;
  } else {
    const c = C.chapters.find(x => x.id === st.k);
    body = c.text.split('\n').map(p => `<p>${p}</p>`).join('') + (st.tpl ? `<p class="note">On the bench: ${esc(st.tpl.title)}. Press Run, then change things and watch what happens.</p>` : '');
  }
  const outline = outlineOpen ? `<ol class="outline">${steps.map((x, i) => `${i === 0 || steps[i - 1].part !== x.part ? `<li class="h">${esc(x.part)}</li>` : ''}<li><button data-go="${i}" aria-current="${i === courseIdx}"><i>${done[key(x.k)] ? '✓' : ''}</i>${esc(x.title)}</button></li>`).join('')}</ol>` : '';
  L.innerHTML = `<div class="course" style="--hue:${hueOf(courseFam + 'x')}">
    <div class="c-top"><select id="cFam" aria-label="Board">${FAMILIES.filter(f => f.main).map(f => `<option value="${f.id}"${f.id === courseFam ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
      <button class="btn sm" id="cOutline" aria-expanded="${outlineOpen}">${outlineOpen ? 'Hide lessons' : 'All lessons'}</button></div>
    <div class="c-prog" title="${nDone} of ${steps.length} lessons done"><span style="width:${(nDone / steps.length * 100).toFixed(1)}%"></span></div>
    ${outline}
    <article class="c-lesson"><div class="c-kick">Lesson ${courseIdx + 1} of ${steps.length}, ${esc(st.part.toLowerCase())}</div><h4>${esc(st.title)}</h4>${body}</article>
    <div class="c-nav"><button class="btn" id="cPrev"${courseIdx ? '' : ' disabled'}>Back</button>
      ${st.tpl ? `<button class="btn" id="cGuide" title="Build this circuit yourself, one part and one wire at a time">Build it yourself</button>` : ''}
      <button class="btn pri" id="cNext">${courseIdx < steps.length - 1 ? 'Next' : 'Finish'}</button></div>
    <button class="linkbtn" id="toPractice">Practice: guides, lab lessons and exam questions</button></div>`;
  // Moving through the course loads each lesson's circuit. Just opening the
  // panel does not, so a project you are working on is never swapped out
  // without a click; a button offers it instead.
  if (st.tpl && courseNav) loadLessonCircuit(st.tpl);
  courseNav = false;
  if (st.tpl && S.proj.lessonOf !== st.tpl.id) L.querySelector('.c-lesson').insertAdjacentHTML('beforeend', `<button class="btn sm" id="cLoad">Put this lesson's circuit on the bench</button>`);
  if ($('#cLoad')) $('#cLoad').onclick = () => { loadLessonCircuit(st.tpl); renderLearn(); };
  const go = i => { courseNav = true; courseIdx = i; store.set('courseIdx', i); outlineOpen = false; renderLearn(); $('#learnBody').scrollTop = 0; };
  $('#cFam').onchange = e => { courseFam = e.target.value; store.set('courseFam', courseFam); go(0); };
  $('#cOutline').onclick = () => { outlineOpen = !outlineOpen; renderLearn(); };
  L.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(+b.dataset.go));
  $('#cPrev').onclick = () => go(courseIdx - 1);
  $('#cNext').onclick = () => { const d = courseDone(); d[key(st.k)] = true; store.set('courseDone', d); go(Math.min(steps.length - 1, courseIdx + 1)); };
  if ($('#cGuide')) $('#cGuide').onclick = () => startTutorial(st.tpl.id);
  $('#toPractice').onclick = () => { learnView = 'practice'; renderLearn(); };
}
function renderPractice(L) {
  let h = `<button class="linkbtn" id="toCourse">Back to the course</button>
    <div class="sect">Step-by-step guides</div><p class="desc">Build any of the ${TEMPLATES.length} projects from an empty bench, one part and one wire at a time.</p>
    <select id="tutPick" aria-label="Choose a project to build" style="width:100%">${TEMPLATE_CATS.map(c => `<optgroup label="${esc(c)}">${TEMPLATES.filter(t => t.cat === c).map(t => `<option value="${t.id}">${esc(t.title)}</option>`).join('')}</optgroup>`).join('')}</select>
    <div class="row"><button class="btn sm pri" id="tutGo">Start the guide</button></div>`;
  h += '<div class="sect" style="margin-top:22px">Lab lessons</div><p class="desc">Each lesson opens a circuit; goals tick off as the live simulation meets them.</p>';
  for (const l of LESSONS) {
    const on = activeLesson === l.id;
    h += `<div class="lesson"><h4>${esc(l.title)}</h4><div class="note">${esc(l.text)}</div>`;
    if (on) h += l.goals.map((g, i) => `<div class="goal${lessonDone[l.id + i] ? ' done' : ''}"><i>${lessonDone[l.id + i] ? '✓' : '○'}</i><span>${esc(g[0])}</span></div>`).join('');
    h += `<div class="row"><button class="btn sm" data-les="${l.id}">${on ? 'Restart lesson' : 'Start lesson'}</button></div></div>`;
  }
  h += `<div class="sect" style="margin-top:22px">Exam practice</div><p class="desc">Fresh numbers every time. Work it out, then pick an answer.</p><div id="quiz"></div><div class="row"><button class="btn sm" id="newQ">New question</button></div>`;
  L.innerHTML = h;
  $('#toCourse').onclick = () => { learnView = 'course'; renderLearn(); };
  L.querySelectorAll('[data-les]').forEach(b => b.onclick = () => {
    const l = LESSONS.find(x => x.id === b.dataset.les); activeLesson = l.id;
    l.goals.forEach((g, i) => delete lessonDone[l.id + i]);
    const T = TEMPLATES.find(t => t.id === l.tpl); loadProject(newProject('Lesson: ' + l.title, tplProject(T))); showTab('learn');
  });
  $('#newQ').onclick = newQuestion;
  $('#tutGo').onclick = () => startTutorial($('#tutPick').value);
  if (!$('#quiz').innerHTML) newQuestion();
}
function lessonTick() {
  if (!activeLesson) return;
  const l = LESSONS.find(x => x.id === activeLesson); let changed = false;
  l.goals.forEach((g, i) => { if (!lessonDone[l.id + i]) { let ok = false; try { ok = g[1](S.frame); } catch (e) { } if (ok) { lessonDone[l.id + i] = true; changed = true; } } });
  if (changed && $('#p-learn').classList.contains('on')) renderLearn();
}
// Practice question generators: each returns {q, answer, unit, why}.
const rnd = (a, b, step = 1) => Math.round((a + Math.random() * (b - a)) / step) * step;
const E12 = [100, 120, 150, 180, 220, 270, 330, 390, 470, 560, 680, 820, 1000, 1200, 1500, 2200, 3300, 4700, 6800, 10000];
const pick = a => a[Math.floor(Math.random() * a.length)];
const QUESTIONS = [
  () => { const V = pick([3.3, 5, 9, 12]), R = pick(E12); return { q: `A ${V} V supply is connected across a ${fmtEng(R, 'Ω')} resistor. What current flows?`, ans: V / R, unit: 'A', why: `I = V / R = ${V} / ${R} = ${fmtEng(V / R, 'A')}` }; },
  () => { const V = pick([5, 9, 12]), R1 = pick(E12), R2 = pick(E12); return { q: `Vin = ${V} V, R1 = ${fmtEng(R1, 'Ω')} (top), R2 = ${fmtEng(R2, 'Ω')} (bottom). What is Vout?`, ans: V * R2 / (R1 + R2), unit: 'V', why: `Vout = Vin·R2/(R1+R2) = ${V}·${R2}/${R1 + R2}` }; },
  () => { const Vs = pick([3.3, 5, 9]), Vf = pick([1.9, 2.1, 3.0].filter(v => v < Vs - 0.5)), I = pick([0.005, 0.01, 0.015, 0.02]); return { q: `An LED (Vf = ${Vf} V) should run at ${I * 1000} mA from ${Vs} V. What resistor?`, ans: (Vs - Vf) / I, unit: 'Ω', why: `R = (Vs − Vf)/I = (${Vs} − ${Vf}) / ${I}` }; },
  () => { const R = pick(E12) * 10, C = pick([1e-6, 4.7e-6, 10e-6, 100e-6]); return { q: `What is the time constant of ${fmtEng(R, 'Ω')} and ${fmtEng(C, 'F')}?`, ans: R * C, unit: 's', why: `τ = R·C = ${R} × ${C}` }; },
  () => { const bits = pick([10, 12]), vref = bits === 10 ? 5 : 3.3, v = rnd(0.2, vref - 0.2, 0.01); const max = (1 << bits) - 1; return { q: `A ${bits}-bit ADC with a ${vref} V reference reads a ${v} V input. What value does analogRead() return (nearest)?`, ans: Math.round(v / vref * max), unit: '', why: `${v} / ${vref} × ${max}` }; },
  () => { const V = pick([3.3, 5]), d = pick([10, 25, 50, 75, 90]); return { q: `A ${V} V PWM pin runs at ${d} % duty. What average voltage does an RC filter produce?`, ans: V * d / 100, unit: 'V', why: `Vavg = V × duty = ${V} × ${d / 100}` }; },
  () => { const R1 = pick(E12), R2 = pick(E12); return { q: `${fmtEng(R1, 'Ω')} and ${fmtEng(R2, 'Ω')} are in parallel. What is the total resistance?`, ans: R1 * R2 / (R1 + R2), unit: 'Ω', why: `R = R1·R2/(R1+R2)` }; },
  () => { const R1 = pick([1000, 4700, 10000]), R2 = pick([10000, 22000, 47000, 68000]), C = pick([1e-6, 10e-6, 100e-9]); return { q: `A 555 astable has R1 = ${fmtEng(R1, 'Ω')}, R2 = ${fmtEng(R2, 'Ω')}, C = ${fmtEng(C, 'F')}. What is its frequency?`, ans: 1.44 / ((R1 + 2 * R2) * C), unit: 'Hz', why: `f = 1.44 / ((R1 + 2R2)·C)` }; },
  () => { const V = pick([5, 9, 12]), I = pick([0.02, 0.1, 0.25, 0.5]); return { q: `A load draws ${fmtEng(I, 'A')} from ${V} V. How much power does it use?`, ans: V * I, unit: 'W', why: `P = V·I = ${V} × ${I}` }; },
  () => { const r = pick([240]), R2 = pick([470, 680, 1000, 1500, 2200]); return { q: `An LM317 has R1 = 240 Ω and R2 = ${fmtEng(R2, 'Ω')}. What is Vout? (ignore I_ADJ)`, ans: 1.25 * (1 + R2 / r), unit: 'V', why: `Vout = 1.25 × (1 + R2/R1)` }; }
];
function newQuestion() {
  const Q = pick(QUESTIONS)();
  const fmt = v => (Q.unit ? fmtEng(v, Q.unit) : String(Math.round(v)));
  const wrongs = new Set();
  while (wrongs.size < 3) { const f = pick([0.5, 0.1, 2, 10, 1.5, 0.67, 3]); const w = fmt(Q.ans * f); if (w !== fmt(Q.ans)) wrongs.add(w); }
  const opts = [...wrongs, fmt(Q.ans)].sort(() => Math.random() - 0.5);
  $('#quiz').innerHTML = `<div class="q"><div>${esc(Q.q)}</div><div class="opts">${opts.map(o => `<button data-o="${esc(o)}">${esc(o)}</button>`).join('')}</div><div class="note" id="qWhy" style="margin-top:8px"></div></div>`;
  $$('#quiz [data-o]').forEach(b => b.onclick = () => {
    const right = b.dataset.o === fmt(Q.ans);
    $$('#quiz [data-o]').forEach(x => { if (x.dataset.o === fmt(Q.ans)) x.classList.add('right'); });
    if (!right) b.classList.add('wrong');
    $('#qWhy').textContent = (right ? 'Correct. ' : 'Not quite. ') + Q.why + ' = ' + fmt(Q.ans);
  });
}

/* ======================= start-up ======================= */
function init() {
  setupTabs(); setupBin(); setupBench(); setupKeys(); setupEditor(); setupSerial(); setupBrowser(); setupBlocks(); setupProjects();
  $('#colors').innerHTML = `<button aria-label="Automatic colour" title="Automatic colour" aria-pressed="true" data-c="" style="background:conic-gradient(#d63c3c,#e6b422,#2e9e4f,#2f74e8,#d63c3c)"></button>` + WIRE_COLORS.slice(0, 7).map(c => `<button aria-label="Wire colour ${c}" aria-pressed="false" data-c="${c}" style="background:${c}"></button>`).join('');
  $('#colors').addEventListener('click', e => {
    const c = e.target.dataset.c; if (c === undefined) return;
    S.wireColor = c || null; $$('#colors button').forEach(b => b.setAttribute('aria-pressed', b === e.target));
    const ws = [...S.sel].filter(k => k.startsWith('w:')); if (ws.length && c) { checkpoint(); ws.forEach(k => { const w = S.proj.wires.find(x => x.id === k.slice(2)); if (w) w.color = c; }); renderWires(); touch(); }
  });
  $('#tUndo').onclick = undo; $('#tRedo').onclick = redo; $('#tRot').onclick = rotateSelected; $('#tDel').onclick = deleteSelected; $('#tDup').onclick = duplicateSelected;
  $('#tFront').onclick = () => restackSelected(true); $('#tBack').onclick = () => restackSelected(false); $('#tClear').onclick = clearAll;
  $('#tFit').onclick = fitView;
  $('#tZin').onclick = () => zoomAt(1.25, $('#stage').clientWidth / 2, $('#stage').clientHeight / 2);
  $('#tZout').onclick = () => zoomAt(0.8, $('#stage').clientWidth / 2, $('#stage').clientHeight / 2);
  $('#runBtn').onclick = runSim;
  $('#testBtn').onclick = openTests;
  $('#courseBtn').onclick = () => { showTab('learn'); learnView = 'course'; renderLearn(); };
  $('#speed').onchange = e => { if (S.worker) S.worker.postMessage({ type: 'speed', v: +e.target.value }); };
  $('#pname').addEventListener('change', e => { S.proj.name = e.target.value.trim() || 'Untitled'; touch(); });
  $('#vBread').onclick = () => setView('bread'); $('#vSch').onclick = () => setView('sch');
  $('#checkBtn').onclick = () => showTab('check');
  $('#expBtn').onclick = e => { e.stopPropagation(); $('#expMenu').classList.toggle('open'); };
  document.addEventListener('click', e => { if (!e.target.closest('#expMenu')) $('#expMenu').classList.remove('open'); });
  $$('#expMenu [data-exp]').forEach(b => b.onclick = () => doExport(b.dataset.exp));
  // Open the last project, or the ESP32 starter on first visit.
  const last = store.get('last'); const p = last && store.get('p.' + last);
  if (p) loadProject(p);
  else { const T = TEMPLATES.find(t => t.id === 'esp32-led'); loadProject(newProject('My first ESP32 circuit', tplProject(T))); }
  let tab = 'code'; try { tab = localStorage.getItem('espsim.tab') || 'code'; } catch (e) { }
  showTab(tab);
  if (!S.storageOK) $('#saved').textContent = 'Storage unavailable here: use Export → Project file to keep work';
  addEventListener('resize', () => { if (S.viewMode === 'sch') renderSchematic(); else { clearTimeout(S.fitT); S.fitT = setTimeout(fitView, 150); } });
  // The how-to hint goes away after the first wire or a minute on the bench.
  if (store.get('hintDone')) document.body.classList.add('hint-done');
  else setTimeout(() => { document.body.classList.add('hint-done'); store.set('hintDone', 1); }, 60000);
}
init();
// Handle for debugging from the browser console.
window.ESPSIM = { state: S, parts: PARTS, startTutorial, templates: TEMPLATES, loadProject, newProject, runTest };

