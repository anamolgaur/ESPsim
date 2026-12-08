/* =====================================================================
 * ESPSIM — detailed part artwork
 * ---------------------------------------------------------------------
 * The parts library (core.js) defines how every part BEHAVES. This file
 * only changes how the most common parts LOOK: it replaces their `svg`
 * drawing functions with more detailed ones, at the same size and with
 * the same pin positions, so circuits, saved projects and templates are
 * unaffected.
 *
 * Every class name the live painting code relies on is kept (.lit, .halo,
 * .dead, .cap, .ptr, .burst, .bled, .pwr, .warn, .arm, .scr …), so LEDs
 * still glow, knobs still turn and displays still draw.
 *
 * Shading uses a handful of shared gradients (ART_DEFS) laid OVER flat
 * colours, so one gradient works for a red LED, a blue pot or a green PCB.
 * ART_DEFS is added once to the bench's <defs>; exported SVG images carry
 * their own copy.
 *
 * Scale: 10 units = one 2.54 mm pin pitch, so 1 unit ≈ 0.25 mm. Boards are
 * drawn at their true size relative to the breadboard.
 * ===================================================================== */

const ART_DEFS = `
<linearGradient id="esV" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".30"/><stop offset=".45" stop-color="#fff" stop-opacity=".04"/><stop offset="1" stop-color="#000" stop-opacity=".28"/></linearGradient>
<linearGradient id="esH" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity=".38"/><stop offset=".28" stop-color="#fff" stop-opacity=".30"/><stop offset=".5" stop-color="#fff" stop-opacity=".06"/><stop offset="1" stop-color="#000" stop-opacity=".42"/></linearGradient>
<linearGradient id="esCyl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".32"/><stop offset=".25" stop-color="#fff" stop-opacity=".34"/><stop offset=".55" stop-color="#fff" stop-opacity=".05"/><stop offset="1" stop-color="#000" stop-opacity=".40"/></linearGradient>
<linearGradient id="esMetal" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f6f8"/><stop offset=".35" stop-color="#b9bec5"/><stop offset=".6" stop-color="#e3e6ea"/><stop offset="1" stop-color="#7c828a"/></linearGradient>
<linearGradient id="esMetalH" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8a9098"/><stop offset=".4" stop-color="#eef0f3"/><stop offset="1" stop-color="#9aa0a8"/></linearGradient>
<linearGradient id="esGold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbe9a6"/><stop offset=".5" stop-color="#d4a640"/><stop offset="1" stop-color="#a8792a"/></linearGradient>
<linearGradient id="esChip" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#45484e"/><stop offset=".12" stop-color="#2a2c30"/><stop offset="1" stop-color="#151619"/></linearGradient>
<radialGradient id="esDome" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset=".25" stop-color="#fff" stop-opacity=".18"/><stop offset=".7" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".35"/></radialGradient>
<radialGradient id="esKnob" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".6" stop-color="#fff" stop-opacity=".05"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></radialGradient>
<radialGradient id="esGlow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset=".4" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<pattern id="esMesh" width="2" height="2" patternUnits="userSpaceOnUse"><rect width="2" height="2" fill="#2a2c30"/><circle cx="1" cy="1" r=".55" fill="#0c0d0f"/></pattern>
<pattern id="esFresnel" width="3" height="3" patternUnits="userSpaceOnUse"><rect width="3" height="3" fill="#f1f1ee"/><path d="M0 0H3V3" fill="none" stroke="#cfcfca" stroke-width=".35"/></pattern>
<filter id="esShadow" x="-10%" y="-10%" width="130%" height="140%"><feDropShadow dx="0" dy="1.6" stdDeviation="1.4" flood-color="#000" flood-opacity=".55"/></filter>`;

/* ---------- small drawing helpers (all return SVG strings) ---------- */
const A = {
  // A shape filled with a flat colour, then shaded with an overlay gradient.
  rect(x, y, w, h, fill, o = {}) {
    const rx = o.rx || 0, st = o.stroke ? ` stroke="${o.stroke}" stroke-width="${o.sw || 0.5}"` : '';
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"${st}${o.cls ? ` class="${o.cls}"` : ''}/>` +
      (o.shade === false ? '' : `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="url(#${o.shade || 'esV'})" pointer-events="none"/>`);
  },
  // A gold, plated, through-hole pad where a wire attaches.
  pad: (x, y) => `<rect x="${x - 1.9}" y="${y - 1.9}" width="3.8" height="3.8" rx=".5" fill="url(#esGold)" stroke="#6f5418" stroke-width=".3"/><circle cx="${x}" cy="${y}" r=".8" fill="#2a1d05"/>`,
  // A tinned component leg (solid colours: gradients vanish on 0-width lines).
  leg: (x1, y1, x2, y2, w = 1.2) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#8d939b" stroke-width="${w}" stroke-linecap="round"/><line x1="${x1 - 0.25}" y1="${y1}" x2="${x2 - 0.25}" y2="${y2}" stroke="#e7eaee" stroke-width="${w * 0.35}" stroke-linecap="round"/>`,
  // A black plastic pin header around a row of pins.
  header(x1, x2, y, h = 6) {
    let s = `<rect x="${x1 - 5}" y="${y - h / 2}" width="${x2 - x1 + 10}" height="${h}" rx=".8" fill="#16171a" stroke="#000" stroke-width=".3"/>`;
    for (let x = x1; x <= x2 + 0.1; x += 10) s += `<rect x="${x - 1.6}" y="${y - 1.6}" width="3.2" height="3.2" fill="url(#esGold)"/><rect x="${x - 0.7}" y="${y - 0.7}" width="1.4" height="1.4" fill="#3b2c0b"/>`;
    return s;
  },
  // Plated mounting hole.
  hole: (x, y, r = 3.2) => `<circle cx="${x}" cy="${y}" r="${r + 1.4}" fill="url(#esGold)" opacity=".85"/><circle cx="${x}" cy="${y}" r="${r}" fill="#050505"/>`,
  // An SMD resistor/capacitor/LED footprint seen from above.
  smd(x, y, kind = 'r', rot = 0) {
    const body = kind === 'r' ? '#141414' : kind === 'c' ? '#b38a5c' : '#e8e8e8';
    return `<g transform="translate(${x} ${y}) rotate(${rot})"><rect x="-3" y="-1.6" width="6" height="3.2" fill="${body}"/><rect x="-3.4" y="-1.6" width="1.4" height="3.2" fill="url(#esMetal)"/><rect x="2" y="-1.6" width="1.4" height="3.2" fill="url(#esMetal)"/></g>`;
  },
  // A small IC in a QFN/QFP package with pads on every side.
  qfp(x, y, w, h, label, sub = '') {
    let s = '';
    for (let i = 3; i < w - 2; i += 2.2) s += `<rect x="${x + i - 0.5}" y="${y - 1.6}" width="1" height="1.8" fill="url(#esMetal)"/><rect x="${x + i - 0.5}" y="${y + h - 0.2}" width="1" height="1.8" fill="url(#esMetal)"/>`;
    for (let i = 3; i < h - 2; i += 2.2) s += `<rect x="${x - 1.6}" y="${y + i - 0.5}" width="1.8" height="1" fill="url(#esMetal)"/><rect x="${x + w - 0.2}" y="${y + i - 0.5}" width="1.8" height="1" fill="url(#esMetal)"/>`;
    s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx=".8" fill="url(#esChip)"/><circle cx="${x + 2.6}" cy="${y + 2.6}" r=".9" fill="#0a0a0a" stroke="#555" stroke-width=".2"/>`;
    s += T(x + w / 2, y + h / 2 + (sub ? -0.6 : 1.2), label, { size: Math.min(4.6, w / 6), fill: '#9da2aa', weight: 600 });
    if (sub) s += T(x + w / 2, y + h / 2 + 4, sub, { size: Math.min(3, w / 9), fill: '#6f747b' });
    return s;
  },
  // A tiny tactile switch (reset / boot buttons on boards).
  tact(x, y, label) {
    return `<rect x="${x - 4}" y="${y - 4}" width="8" height="8" rx=".8" fill="url(#esMetal)" stroke="#555" stroke-width=".3"/><circle cx="${x}" cy="${y}" r="2.4" fill="#2a2a2a"/><circle cx="${x}" cy="${y}" r="2.4" fill="url(#esKnob)"/>` +
      (label ? T(x, y + 8.2, label, { size: 2.6, fill: '#e9edf0' }) : '');
  },
  // USB connectors.
  usbMicro: (x, y, w = 12, h = 10) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.4" fill="url(#esMetalH)" stroke="#5f656d" stroke-width=".4"/><rect x="${x + 1.2}" y="${y + h * 0.3}" width="${w * 0.55}" height="${h * 0.4}" rx=".6" fill="#202226"/>`,
  usbC: (x, y, w = 12, h = 12) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(w, h) * 0.4}" fill="url(#esMetalH)" stroke="#5f656d" stroke-width=".4"/><rect x="${x + 1.5}" y="${y + h * 0.3}" width="${w * 0.6}" height="${h * 0.4}" rx="${h * 0.2}" fill="#16171a"/>`,
  usbB: (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.4" fill="url(#esMetal)" stroke="#5f656d" stroke-width=".5"/><rect x="${x + 2}" y="${y + 3}" width="${w - 4}" height="${h - 6}" rx="1" fill="#0f1012"/><rect x="${x + 4}" y="${y + h * 0.35}" width="${w - 10}" height="${h * 0.3}" fill="#e9e9e9"/>`,
  // A crystal oscillator (HC-49 can) seen from above.
  crystal: (x, y, w = 18, h = 7) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="url(#esMetal)" stroke="#6a7078" stroke-width=".4"/><rect x="${x + 2}" y="${y + 1.4}" width="${w - 4}" height="${h - 2.8}" rx="${h / 2 - 1.4}" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width=".4"/>`,
  // An on-board indicator LED (0603) that can glow; class .bled / .pwr kept.
  boardLed(x, y, color, cls, lbl) {
    return `<rect x="${x - 1.8}" y="${y - 1.1}" width="3.6" height="2.2" fill="#f2efe6"/><circle class="${cls}" cx="${x}" cy="${y}" r="2.2" fill="${color}" opacity="${cls === 'pwr' ? 0.1 : 0}"/>` +
      `<circle class="${cls}" cx="${x}" cy="${y}" r="6" fill="${color}" opacity="0" style="mix-blend-mode:screen"/>` + (lbl ? T(x, y - 3.6, lbl, { size: 2.4, fill: '#e9edf0' }) : '');
  },
  silk: (x, y, s, o = {}) => T(x, y, s, Object.assign({ size: 2.6, fill: '#f0f3f5' }, o)),
  // A whole PCB: colour, solder-mask sheen, edge highlight and corner holes.
  pcbDetail(x, y, w, h) {
    let seed = (w * 73 + h * 151) | 0;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    let s = '<g opacity=".55">';
    // traces: short right-angled runs near the edges, where module boards route them
    for (let i = 0; i < Math.min(10, (w * h) / 500); i++) {
      // keep every trace and its via inside the board, 4 units from the edge
      const cl = (v, a, b) => Math.max(a, Math.min(b, v));
      const tx = x + 4 + rnd() * (w - 8), ty = y + 6 + rnd() * (h - 12);
      const lx = cl(tx + (rnd() - 0.5) * w * 0.4, x + 4, x + w - 4) - tx, ly = cl(ty + (rnd() - 0.5) * h * 0.3, y + 6, y + h - 6) - ty;
      s += `<path d="M${tx.toFixed(1)} ${ty.toFixed(1)} h${lx.toFixed(1)} l${(Math.sign(ly) * 2).toFixed(1)} ${(Math.sign(ly) * 2).toFixed(1)} v${(ly - Math.sign(ly) * 2).toFixed(1)}" fill="none" stroke="#000" stroke-opacity=".22" stroke-width=".7"/>`;
      s += `<circle cx="${(tx + lx + Math.sign(ly) * 2).toFixed(1)}" cy="${(ty + ly).toFixed(1)}" r=".75" fill="#c9a24a" stroke="#000" stroke-opacity=".35" stroke-width=".25"/>`;
    }
    s += '</g>';
    // two or three passives along the top edge
    for (let i = 0; i < 3; i++) {
      const px = x + 6 + rnd() * (w - 14), py = y + 3 + rnd() * 4, cap = rnd() > 0.5;
      s += `<rect x="${(px - 0.6).toFixed(1)}" y="${py.toFixed(1)}" width="4.2" height="2" fill="#c9cdd2"/><rect x="${(px + 0.4).toFixed(1)}" y="${py.toFixed(1)}" width="2.2" height="2" fill="${cap ? '#9a7b55' : '#1b1b1b'}"/>`;
    }
    return s;
  },
  pcb(x, y, w, h, color, o = {}) {
    let s = `<g filter="url(#esShadow)"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.rx ?? 3}" fill="${color}"/></g>`;
    s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.rx ?? 3}" fill="url(#esV)" opacity=".7"/>`;
    s += `<rect x="${x + 0.6}" y="${y + 0.6}" width="${w - 1.2}" height="${h - 1.2}" rx="${(o.rx ?? 3) - 0.4}" fill="none" stroke="#fff" stroke-opacity=".14" stroke-width=".6"/>`;
    if (o.traces) s += o.traces;
    // Fine detail, the same on every redraw: copper traces seen through the
    // solder mask, vias and a few 0603 resistors/capacitors. The pattern is
    // seeded from the board's size so each module looks a little different.
    if (o.detail !== false && w > 30 && h > 20) s += A.pcbDetail(x, y, w, h);
    if (o.holes) for (const [hx, hy] of o.holes) s += A.hole(hx, hy, o.holeR || 2.6);
    return s;
  }
};

/* Groups a board's pins into header strips (runs of pins 10 units apart). */
function headerRuns(pins, y) {
  const xs = pins.filter(p => p.y === y).map(p => p.x).sort((a, b) => a - b);
  const runs = []; let start = null, prev = null;
  for (const x of xs) {
    if (start == null) start = x;
    else if (x - prev > 10.5) { runs.push([start, prev]); start = x; }
    prev = x;
  }
  if (start != null) runs.push([start, prev]);
  return runs;
}

/* Board artwork: body + headers + silkscreen pin labels + live overlays. */
function boardArt(type, body) {
  const def = PARTS[type]; if (!def) return;
  const pins = def.pins({ type, props: {}, rot: 0 });
  const ys = [...new Set(pins.map(p => p.y))];
  def.svg = p => {
    let s = body(p);
    for (const y of ys) for (const [a, b] of headerRuns(pins, y)) s += A.header(a, b, y);
    const top = Math.min(...ys);
    for (const pn of pins) {
      const below = pn.y !== top;
      s += T(pn.x, below ? pn.y - 6 : pn.y + 8, pn.label.replace('GPIO', ''), { size: 2.6, fill: '#f4f6f8', rot: -90 });
    }
    return s + '<g class="warn"></g>';
  };
}

/* ======================= boards ======================= */

boardArt('arduino_uno', () => {
  // The Uno's outline with its angled right edge, in teal solder mask.
  const outline = 'M-70 -8 H192 l8 8 V150 l-8 8 V198 H-70 Z';
  let s = `<g filter="url(#esShadow)"><path d="${outline}" fill="#0f7a96"/></g><path d="${outline}" fill="url(#esV)" opacity=".6"/>`;
  s += `<path d="${outline}" fill="none" stroke="#fff" stroke-opacity=".15" stroke-width=".7"/>`;
  // copper traces under the mask (subtle)
  s += `<path d="M-20 60 H40 V120 H120 M10 40 H70 V20 M150 120 V160 M60 150 H140" fill="none" stroke="#18a3c7" stroke-opacity=".35" stroke-width="1.2"/>`;
  s += A.hole(-55, 2) + A.hole(-55, 186) + A.hole(186, 22) + A.hole(186, 150);
  s += A.usbB(-82, 18, 36, 36) + `<g>${A.rect(-82, 136, 34, 36, '#191a1c', { rx: 2, shade: 'esH' })}<circle cx="-62" cy="154" r="7" fill="#050505"/><circle cx="-62" cy="154" r="2.2" fill="url(#esMetal)"/></g>`;
  // ATmega328P in its DIP-28 socket
  s += `<rect x="38" y="118" width="142" height="40" rx="2" fill="#0d0e10"/>`;
  for (let i = 0; i < 14; i++) s += `<rect x="${45 + i * 10}" y="116" width="3" height="4" fill="url(#esMetal)"/><rect x="${45 + i * 10}" y="156" width="3" height="4" fill="url(#esMetal)"/>`;
  s += A.rect(40, 121, 138, 34, '#202226', { rx: 1.5, shade: 'esV' }) + `<path d="M40 133 a5 5 0 0 1 0 10" fill="#0d0e10"/>`;
  s += T(109, 141, 'ATMEGA328P', { size: 7, fill: '#9ca1a8', weight: 600 }) + T(109, 149, '-PU', { size: 3.4, fill: '#7a7f86' });
  // USB-serial chip, crystal, regulators, caps
  s += A.qfp(-28, 22, 18, 18, '16U2') + A.crystal(-4, 96, 20, 7) + A.crystal(150, 90, 16, 6);
  s += A.rect(-38, 128, 16, 12, '#1b1c1f', { rx: 1 }) + `<rect x="-36" y="140" width="12" height="3" fill="url(#esMetal)"/>`;
  s += `<circle cx="-15" cy="160" r="6" fill="#222"/><circle cx="-15" cy="160" r="6" fill="url(#esDome)"/><circle cx="2" cy="160" r="6" fill="#222"/><circle cx="2" cy="160" r="6" fill="url(#esDome)"/>`;
  for (const [x, y] of [[20, 60], [26, 60], [70, 100], [100, 100], [130, 60], [-10, 80], [12, 80]]) s += A.smd(x, y, x % 2 ? 'c' : 'r', 90);
  // reset button, ICSP headers
  s += A.tact(-30, 8, 'RESET');
  s += A.header(178, 188, 82) + A.header(178, 188, 92) + A.header(178, 188, 102) + A.silk(183, 76, 'ICSP', { size: 2.4 });
  // on-board LEDs (L follows pin 13, ON is the power LED)
  s += A.boardLed(40, 24, '#ffb52e', 'bled', 'L') + A.boardLed(40, 36, '#ffb52e', '', 'TX') + A.boardLed(48, 36, '#ffb52e', '', 'RX') + A.boardLed(166, 70, '#45ff70', 'pwr', 'ON');
  s += T(100, 64, 'UNO', { size: 22, fill: '#f2fbfd', weight: 800 }) + A.silk(100, 76, 'ESPSIM R3', { size: 4 });
  s += A.silk(48, 12, 'DIGITAL (PWM ~)', { size: 3 }) + A.silk(62, 182, 'POWER', { size: 3 }) + A.silk(135, 182, 'ANALOG IN', { size: 3 });
  return s;
});

boardArt('arduino_nano', () => {
  let s = A.pcb(-30, -6, 176, 72, '#0f7a96', { holes: [[-25, -1], [-25, 61], [141, -1], [141, 61]], holeR: 1.6 });
  s += A.usbMicro(-38, 22, 16, 16) + A.qfp(48, 18, 26, 26, '328P', 'AU') + A.crystal(84, 24, 16, 6);
  s += A.tact(110, 30, 'RST') + A.qfp(14, 20, 12, 12, 'CH340');
  for (const [x, y] of [[34, 14], [34, 48], [92, 44], [100, 44], [128, 16], [128, 48]]) s += A.smd(x, y, x > 95 ? 'c' : 'r');
  s += A.boardLed(4, 16, '#ffb52e', 'bled', 'L') + A.boardLed(4, 46, '#45ff70', 'pwr', 'PWR');
  s += T(128, 33, 'NANO', { size: 7, fill: '#f2fbfd', weight: 800, rot: -90 });
  return s;
});

boardArt('esp32_devkit', () => {
  let s = A.pcb(-62, -6, 216, 102, '#1f242b', { holes: [[-57, 1], [-57, 89], [149, 1], [149, 89]], holeR: 1.8 });
  s += A.usbMicro(-70, 37, 16, 16);
  // WROOM-32 module: metal RF shield + PCB antenna with its meander trace
  s += A.rect(80, 8, 70, 74, '#1b1d21', { rx: 1.5 }) + `<rect x="83" y="12" width="52" height="66" rx="1" fill="url(#esMetal)" stroke="#7d828a" stroke-width=".4"/>`;
  s += `<path d="M139 14 h9 v8 h-6 v8 h6 v8 h-6 v8 h6 v8 h-6 v8 h6 v6" fill="none" stroke="url(#esGold)" stroke-width="1.4"/>`;
  s += T(109, 38, 'ESP32-WROOM-32', { size: 4.2, fill: '#3b4047', weight: 700 }) + T(109, 46, 'Wi-Fi + BT', { size: 3.2, fill: '#555b63' }) + `<rect x="98" y="52" width="22" height="14" rx="1" fill="none" stroke="#6c727a" stroke-width=".5"/>` + T(109, 61, 'CE', { size: 6, fill: '#5d636b', weight: 700 });
  s += A.qfp(-24, 32, 14, 14, 'CP2102') + A.rect(10, 60, 14, 10, '#1b1c1f', { rx: 1 }) + `<rect x="12" y="70" width="10" height="2.4" fill="url(#esMetal)"/>`;
  s += A.tact(-42, 22, 'EN') + A.tact(-42, 68, 'BOOT');
  for (const [x, y] of [[0, 22], [6, 22], [40, 30], [40, 60], [56, 46], [64, 46]]) s += A.smd(x, y, x > 50 ? 'c' : 'r', 90);
  s += A.boardLed(2, 40, '#3a8cff', 'bled', 'IO2') + A.boardLed(2, 58, '#ff3b30', 'pwr', 'PWR');
  s += A.silk(46, 72, 'ESPSIM DEVKIT V1', { size: 3.4 });
  return s;
});

boardArt('esp32_c3', () => {
  let s = A.pcb(-22, -6, 100, 72, '#16191f', { rx: 4 });
  s += A.usbC(-28, 22, 14, 16) + A.qfp(26, 16, 20, 20, 'ESP32', 'C3') + A.crystal(52, 20, 12, 5);
  s += `<path d="M62 44 h10 v-6 h-8 v-6 h8 v-6 h-8" fill="none" stroke="url(#esGold)" stroke-width="1.2"/>`;
  s += A.tact(2, 22, '') + A.tact(2, 40, '');
  s += A.silk(8, 23, 'RST', { size: 2.6, anchor: 'start' }) + A.silk(8, 41, 'BOOT', { size: 2.6, anchor: 'start' });
  s += A.boardLed(56, 46, '#3a8cff', 'bled', '8') + A.boardLed(44, 46, '#ff3b30', 'pwr', '');
  return s;
});

boardArt('pico', () => {
  let s = A.pcb(-22, -6, 216, 82, '#1e7d3c', { holes: [[-16, 6], [-16, 58], [186, 6], [186, 58]], holeR: 1.8 });
  s += A.usbMicro(-30, 26, 16, 18) + A.tact(20, 52, 'BOOTSEL') + A.qfp(78, 18, 36, 36, 'RP2040', 'B2') + A.crystal(124, 22, 14, 6);
  s += A.rect(42, 22, 22, 14, '#18191c', { rx: 1 }) + T(53, 31, 'W25Q16', { size: 3.2, fill: '#8e939a' });
  for (const [x, y] of [[66, 46], [70, 46], [124, 40], [130, 40], [140, 50]]) s += A.smd(x, y, 'c', 90);
  s += A.boardLed(10, 26, '#30ff55', 'bled', 'GP25');
  s += T(160, 40, 'Pico', { size: 11, fill: '#eef9f1', weight: 700 }) + A.silk(160, 50, 'RP2040', { size: 3.4 });
  // castellated edge pads
  for (let i = 0; i < 20; i++) s += `<rect x="${i * 10 - 1.5}" y="-6" width="3" height="1.6" fill="url(#esGold)"/><rect x="${i * 10 - 1.5}" y="74.4" width="3" height="1.6" fill="url(#esGold)"/>`;
  return s;
});

boardArt('bluepill', () => {
  let s = A.pcb(-22, -6, 216, 72, '#1d50a3', { holes: [] });
  s += A.usbMicro(-30, 22, 14, 16) + A.qfp(76, 14, 34, 34, 'STM32', 'F103C8T6') + A.crystal(122, 20, 16, 6) + A.crystal(122, 40, 10, 4);
  s += A.tact(30, 30, 'RESET');
  s += `<rect x="146" y="20" width="18" height="22" rx="1" fill="#16171a"/>` + A.header(150, 160, 26, 5).replace(/esGold/g, 'esGold') + A.silk(155, 48, 'BOOT0/1', { size: 2.6 });
  s += A.boardLed(56, 40, '#30ff55', 'bled', 'PC13') + A.boardLed(56, 22, '#ff3b30', 'pwr', 'PWR');
  s += A.silk(180, 33, 'BLUE PILL', { size: 4, rot: -90 });
  return s;
});

/* ======================= passive parts ======================= */

if (PARTS.resistor) PARTS.resistor.svg = p => {
  const b = resistorBands(propNum(p, 'r'));
  // Beige "dog-bone" body: wider end caps, slimmer middle, glossy lacquer.
  let s = A.leg(0, 0, 10, 0) + A.leg(30, 0, 40, 0);
  const body = 'M10 -3.4 q0 -1 1.4 -1 h3 q1.2 0 1.6 .8 h8 q.4 -.8 1.6 -.8 h3 q1.4 0 1.4 1 v6.8 q0 1 -1.4 1 h-3 q-1.2 0 -1.6 -.8 h-8 q-.4 .8 -1.6 .8 h-3 q-1.4 0 -1.4 -1 z';
  s += `<path d="${body}" fill="#dcc79c"/>`;
  b.forEach((c, i) => (s += `<rect x="${13 + i * 4.2}" y="-4.3" width="2.1" height="8.6" fill="${BAND_COLORS[c]}"/>`));
  s += `<rect x="27" y="-4.3" width="1.6" height="8.6" fill="url(#esGold)"/>`;
  s += `<path d="${body}" fill="url(#esCyl)"/>`;
  return s + PIN(0, 0) + PIN(40, 0);
};

if (PARTS.led) PARTS.led.svg = p => {
  const col = LED_COLORS[prop(p, 'color')] || LED_COLORS.red;
  // 5 mm LED: anode leg longer with a kink, flat rim on the cathode side.
  return A.leg(0, 0, 0, -12) + A.leg(10, 0, 10, -10) + `<path d="M0 -12 l1.6 -2" stroke="#9aa0a7" stroke-width="1.1"/>` +
    `<circle class="halo" cx="5" cy="-21" r="15" fill="${col.c}" opacity="0"/>` +
    `<path d="M -1.2 -11.5 L -1.2 -22 A 6.2 6.2 0 0 1 11.2 -22 L 11.2 -11.5 Z" fill="${col.dim}" class="body"/>` +
    `<path class="lit" d="M -1.2 -11.5 L -1.2 -22 A 6.2 6.2 0 0 1 11.2 -22 L 11.2 -11.5 Z" fill="${col.c}" opacity="0"/>` +
    `<path d="M -1.2 -11.5 L -1.2 -22 A 6.2 6.2 0 0 1 11.2 -22 L 11.2 -11.5 Z" fill="url(#esH)"/>` +
    // the die and anvil visible through the epoxy
    `<path d="M3.2 -12 v-6 h-1.6 M7 -12 v-4.5 l-2.2 -1.6 h-1.4" fill="none" stroke="#000" stroke-opacity=".35" stroke-width=".7"/>` +
    `<path d="M-2.2 -13.6 h13.4 v2.6 h-12.2 q-1.2 0 -1.2 -1.2 z" fill="${col.dim}"/><path d="M-2.2 -13.6 h13.4 v2.6 h-12.2 q-1.2 0 -1.2 -1.2 z" fill="url(#esV)"/>` +
    `<ellipse cx="2.4" cy="-22.5" rx="1.4" ry="3.6" fill="#fff" opacity=".45"/>` +
    `<g class="dead" opacity="0">${T(5, -32, '✕ burnt out', { size: 4, fill: '#ff5d5d' })}</g>` +
    PIN(0, 0) + PIN(10, 0);
};

if (PARTS.capacitor) PARTS.capacitor.svg = p => A.leg(0, 0, 3, -8) + A.leg(10, 0, 7, -8) +
  `<ellipse cx="5" cy="-11.5" rx="6.4" ry="5" fill="#d9a13a"/><ellipse cx="5" cy="-11.5" rx="6.4" ry="5" fill="url(#esDome)"/>` +
  T(5, -10.4, fmtEng(propNum(p, 'c')), { size: 2.7, fill: '#3b2a08', weight: 600 }) + PIN(0, 0) + PIN(10, 0);

if (PARTS.electrolytic) PARTS.electrolytic.svg = p => A.leg(0, 0, 0, -8) + A.leg(10, 0, 10, -8) +
  // aluminium can in a printed sleeve, with the minus stripe and a vent cross on top
  A.rect(-4, -29, 18, 21, '#1e3f8f', { rx: 2.2, shade: 'esH' }) +
  `<rect x="8.6" y="-29" width="5.4" height="21" fill="#c9d1df"/><rect x="8.6" y="-29" width="5.4" height="21" fill="url(#esH)"/>` +
  T(11.3, -21, '−', { size: 4, fill: '#1e3f8f', weight: 700 }) + T(11.3, -13, '−', { size: 4, fill: '#1e3f8f', weight: 700 }) +
  `<rect x="-4" y="-30.5" width="18" height="3" rx="1.4" fill="url(#esMetal)"/>` +
  T(3, -17, fmtEng(propNum(p, 'c')), { size: 3, fill: '#fff', weight: 600, rot: -90 }) +
  T(-2, -3, '+', { size: 4, fill: '#ff6b6b' }) + PIN(0, 0) + PIN(10, 0) + `<g class="burst" opacity="0">${T(5, -34, '✕ reversed', { size: 4, fill: '#ff5d5d' })}</g>`;

for (const t of ['diode', 'diode_1n4148', 'zener']) if (PARTS[t]) {
  const orig = PARTS[t].svg;
  PARTS[t].svg = p => {
    // Keep the original colours and label, then add a cylindrical sheen over the body.
    const s = orig(p);
    const m = /<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)"[^>]*>/.exec(s);
    return m ? s.replace(/(<rect x="[\d.-]+" y="[\d.-]+" width="[\d.]+" height="[\d.]+"[^>]*>)/, `$1<rect x="${m[1]}" y="${m[2]}" width="${m[3]}" height="${m[4]}" rx="1.2" fill="url(#esCyl)"/>`) : s;
  };
}

/* ======================= inputs ======================= */

if (PARTS.button) PARTS.button.svg = p => {
  const cap = { red: '#d93a3a', blue: '#2f6fe0', green: '#2a9d4b', yellow: '#e6c22a', black: '#26282b', white: '#eeeeee' }[prop(p, 'color')] || '#d93a3a';
  // 12 mm tactile switch: black base, steel frame with corner tabs, round cap.
  return A.leg(0, 0, 0, 3) + A.leg(20, 0, 20, 3) + A.leg(0, 27, 0, 30) + A.leg(20, 27, 20, 30) +
    `<g filter="url(#esShadow)"><rect x="-3" y="3" width="26" height="24" rx="1.5" fill="#1d1e21"/></g>` +
    `<rect x="-1" y="5" width="22" height="20" rx="1" fill="url(#esMetal)" stroke="#5f656d" stroke-width=".4"/>` +
    [[1.5, 7.5], [18.5, 7.5], [1.5, 22.5], [18.5, 22.5]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1" fill="#6a7078"/>`).join('') +
    `<circle cx="10" cy="15" r="9" fill="#111"/>` +
    `<circle class="cap" cx="10" cy="15" r="8" fill="${cap}"/><circle cx="10" cy="15" r="8" fill="url(#esKnob)" pointer-events="none"/>` +
    PIN(0, 0) + PIN(20, 0) + PIN(0, 30) + PIN(20, 30);
};

if (PARTS.pot) PARTS.pot.svg = p =>
  // Trimmer-style potentiometer: blue body, knurled white knob with a pointer.
  A.leg(0, 0, 0, -4) + A.leg(10, 0, 10, -4) + A.leg(20, 0, 20, -4) +
  `<g filter="url(#esShadow)"><rect x="-5" y="-27" width="30" height="23" rx="2.5" fill="#2459b0"/></g><rect x="-5" y="-27" width="30" height="23" rx="2.5" fill="url(#esV)"/>` +
  `<circle cx="10" cy="-15.5" r="9.4" fill="#cfd3d8"/>` +
  Array.from({ length: 24 }, (_, i) => { const a = i * Math.PI / 12; return `<line x1="${10 + 8.4 * Math.cos(a)}" y1="${-15.5 + 8.4 * Math.sin(a)}" x2="${10 + 9.4 * Math.cos(a)}" y2="${-15.5 + 9.4 * Math.sin(a)}" stroke="#9aa0a7" stroke-width=".7"/>`; }).join('') +
  `<circle cx="10" cy="-15.5" r="7.6" fill="#eceef1"/><circle cx="10" cy="-15.5" r="7.6" fill="url(#esKnob)"/>` +
  `<line class="ptr" x1="10" y1="-15" x2="10" y2="-22" stroke="#2b2b2b" stroke-width="1.6" stroke-linecap="round"/>` +
  T(10, -1.9, fmtEng(propNum(p, 'r')), { size: 2.6, fill: '#eaf0fb', weight: 600 }) + PIN(0, 0) + PIN(10, 0) + PIN(20, 0);

if (PARTS.ldr) {
  PARTS.ldr.svg = p => A.leg(0, 0, 3, -8) + A.leg(10, 0, 7, -8) +
    `<circle cx="5" cy="-14" r="7" fill="#d9c79b"/>` +
    // the zig-zag cadmium-sulphide track
    `<path d="M0.5 -17.5 h8 v1.5 h-8 v1.5 h8 v1.5 h-8 v1.5 h8 v1.5 h-8" fill="none" stroke="#b5452c" stroke-width=".9"/>` +
    `<circle cx="5" cy="-14" r="7" fill="url(#esDome)"/>` + `<circle cx="5" cy="-14" r="7" fill="none" stroke="#8c7a52" stroke-width=".5"/>` + PIN(0, 0) + PIN(10, 0);
}

/* ======================= modules ======================= */

/* Replaces moduleSvg's flat board for every module part that uses it, by
 * post-processing: a soft shadow, sheen and gold header pins. */
function polishModule(type) {
  const def = PARTS[type]; if (!def || def.__polished) return;
  const orig = def.svg; def.__polished = true;
  def.svg = p => {
    let s = orig(p);
    // header pin squares → gold, pin legs → tinned
    s = s.replace(/fill="#b9bcc2" stroke="#55585e"/g, 'fill="url(#esGold)" stroke="#6f5418"');
    // first big rect is the PCB: give it a shadow + sheen overlay
    const m = /<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)"([^>]*)\/>/.exec(s);
    if (m) {
      const [all, x, y, w, h] = m;
      s = s.replace(all, `<g filter="url(#esShadow)">${all}</g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="url(#esV)" opacity=".75"/>` + A.hole(+x + 4, +y + 4, 1.4) + A.hole(+x + +w - 4, +y + 4, 1.4));
    }
    return s;
  };
}

if (PARTS.hcsr04) PARTS.hcsr04.svg = p => {
  // Two ultrasonic transducers with steel rims and mesh fronts, crystal between.
  let s = A.pcb(-16, -42, 62, 40, '#1d5fb8', { rx: 2, holes: [[-12, -38], [42, -38]], holeR: 1.4 });
  for (const cx of [2, 28]) s += `<circle cx="${cx}" cy="-22" r="11.5" fill="url(#esMetal)" stroke="#6a7078" stroke-width=".5"/><circle cx="${cx}" cy="-22" r="9" fill="url(#esMesh)"/><circle cx="${cx}" cy="-22" r="9" fill="url(#esDome)" opacity=".5"/>`;
  s += A.crystal(9, -38, 12, 5) + A.silk(2, -6.5, 'T', { size: 3 }) + A.silk(28, -6.5, 'R', { size: 3 }) + A.silk(15, -31, 'HC-SR04', { size: 2.8 });
  ['VCC', 'TRIG', 'ECHO', 'GND'].forEach((n, i) => { s += A.leg(i * 10, -3, i * 10, 0) + T(i * 10, -4.5, n, { size: 2.2, fill: '#fff' }); });
  s += `<g class="beam"></g>`;
  return s + PIN(0, 0) + PIN(10, 0) + PIN(20, 0) + PIN(30, 0);
};

for (const t of ['lcd_i2c', 'oled', 'bmp280', 'tcs3200', 'relay', 'pir', 'dht22', 'joystick', 'irf520_module', 'd4184_module', 'lm2596', 'mt3608', 'ip5306', 'dw01a', 'shield_18650', 'keypad', 'neopixel_strip', 'neopixel_strip30', 'neopixel_matrix', 'dc_motor', 'robot_2wd', 'servo'])
  polishModule(t);

/* DIP chips (555, 74HC…, CD4017): shade the black body for every chip that
 * was drawn by dipSvg. */
for (const t of PART_ORDER) {
  const def = PARTS[t];
  if (!def || def.__polished || !/^ic_/.test(t)) continue;
  const orig = def.svg; def.__polished = true;
  def.svg = p => orig(p).replace(/<rect x="(-4)" y="4" width="([\d.]+)" height="22"([^>]*)\/>/, (all, x, w) => `<g filter="url(#esShadow)">${all}</g><rect x="${x}" y="4" width="${w}" height="22" rx="1.2" fill="url(#esChip)"/><circle cx="0" cy="22" r="1" fill="#0b0b0b" stroke="#444" stroke-width=".2"/>`);
}

/* Breadboards: soft shadow and a slight sheen so the bench reads as layered. */
for (const t of ['breadboard', 'breadboard_half', 'breadboard_mini']) if (PARTS[t]) {
  const orig = PARTS[t].svg;
  PARTS[t].svg = p => {
    const [x, y, w, h] = PARTS[t].box(p);
    return `<g filter="url(#esShadow)"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="#e4e6e9"/></g>` + orig(p) +
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="url(#esV)" opacity=".35" pointer-events="none"/>`;
  };
}

/* Adds the shared gradients to the bench's <defs> once the page exists.
 * (This file also runs inside the simulation worker, which has no page.) */
function artInstallDefs() {
  const defs = document.querySelector('#stage defs') || document.querySelector('svg defs');
  if (defs && !defs.querySelector('#esV')) defs.insertAdjacentHTML('beforeend', ART_DEFS);
}
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', artInstallDefs);
  else artInstallDefs();
}

/* Buzzer: 12 mm sealed can with a sound port and the usual peel-off sticker. */
if (PARTS.buzzer) {
  const orig = PARTS.buzzer.svg;
  PARTS.buzzer.svg = p => {
    // keep everything the original adds after its body (labels, the live
    // sound-wave group) but draw a proper can first
    const tail = orig(p).replace(/^[\s\S]*?<circle[^>]*r="4"[^>]*\/>/, '');
    return A.leg(0, 0, 0, -8) + A.leg(20, 0, 20, -8) +
      `<g filter="url(#esShadow)"><circle cx="10" cy="-24" r="17" fill="#141416"/></g>` +
      `<circle cx="10" cy="-24" r="17" fill="url(#esKnob)" opacity=".6"/><circle cx="10" cy="-24" r="13.5" fill="none" stroke="#000" stroke-opacity=".5" stroke-width=".8"/>` +
      `<circle cx="10" cy="-24" r="4" fill="#050505" stroke="#333" stroke-width=".5"/>` + tail;
  };
}

/* PIR: the white dome is a Fresnel lens; give it its faceted texture. */
if (PARTS.pir) {
  const orig = PARTS.pir.svg;
  PARTS.pir.svg = p => orig(p).replace(/(<circle class="dome"[^>]*\/>)/, '$1<circle cx="10" cy="-32" r="20" fill="url(#esFresnel)" opacity=".55" pointer-events="none"/><circle cx="10" cy="-32" r="20" fill="url(#esDome)" pointer-events="none"/>');
}

/* ---------------------------------------------------------------------
 * Generic finish for every other part
 * ---------------------------------------------------------------------
 * Parts without a hand-drawn replacement above still get depth: each large
 * rectangle gets a soft top-light sheen, each large circle a domed
 * highlight, the outermost body casts a shadow, and wire pins become
 * plated metal. The overlay goes straight after its shape, so labels and
 * displays drawn later stay crisp on top, and overlays ignore the mouse.
 * ------------------------------------------------------------------- */
function attrs(tag) {
  const o = {};
  tag.replace(/([\w-]+)="([^"]*)"/g, (m, k, v) => { o[k] = v; });
  return o;
}
function finishSvg(s) {
  let first = true;
  s = s.replace(/<(rect|circle|ellipse)\b[^>]*\/>/g, tag => {
    const a = attrs(tag);
    if (a.class || /url\(|none/.test(a.fill || '') || a.opacity === '0') return tag;
    if (tag.startsWith('<rect')) {
      const w = +a.width, h = +a.height;
      if (!(w * h >= 120 && w > 6 && h > 6)) return tag;
      const ov = `<rect x="${a.x}" y="${a.y}" width="${w}" height="${h}" rx="${a.rx || 0}" fill="url(#esV)" pointer-events="none"/>`;
      if (first) { first = false; return `<g filter="url(#esShadow)">${tag}</g>${ov}`; }
      return tag + ov;
    }
    const r = +(a.r || Math.min(+a.rx, +a.ry));
    if (!(r >= 5 && r <= 16)) return tag;   // big rings/dials look odd domed
    const ov = tag.startsWith('<circle')
      ? `<circle cx="${a.cx}" cy="${a.cy}" r="${a.r}" fill="url(#esDome)" pointer-events="none"/>`
      : `<ellipse cx="${a.cx}" cy="${a.cy}" rx="${a.rx}" ry="${a.ry}" fill="url(#esDome)" pointer-events="none"/>`;
    return tag + ov;
  });
  // wire pins: flat grey squares → plated metal
  return s.replace(/fill="#b9bcc2" stroke="#55585e"/g, 'fill="url(#esMetal)" stroke="#55585e"');
}
const HAND_DRAWN = ['resistor', 'led', 'capacitor', 'electrolytic', 'diode', 'diode_1n4148', 'zener', 'button', 'pot', 'ldr', 'hcsr04', 'buzzer'];
for (const t of PART_ORDER) {
  const def = PARTS[t];
  if (!def || HAND_DRAWN.includes(t) || def.__polished || def.board || def.breadboard || def.wire) continue;
  const orig = def.svg; def.__polished = true;
  if (typeof orig === 'function') def.svg = p => finishSvg(orig(p));
}
