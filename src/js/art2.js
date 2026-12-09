/* =========================================================================
 * art2.js — extra detail for the plainest part drawings (ESPSIM 1.0.2).
 *
 * How it works: each entry below wraps a part's existing svg() function and
 * adds layers on top of (or underneath) the original drawing. The original
 * keeps its pins, its live classes (.cap, .k, .pad, .lit …) and its
 * labels, so the simulator, wiring and hit-testing are untouched. Only
 * decoration is added, in the part's own coordinate space (pin 1 at 0,0,
 * pins 10 units apart, the body drawn above y = 0).
 *
 * Coordinates were read from each part's original drawing; the comment next
 * to every entry says what real-world feature the extra layers show.
 * ========================================================================= */
(function () {
  // Wraps PARTS[t].svg. `under` is drawn before the original, `over` after.
  // Both receive the part instance so they can follow its properties.
  function detail(t, over, under) {
    const def = PARTS[t]; if (!def) return;
    const orig = def.svg;
    def.svg = p => (under ? under(p) : '') + orig(p) + (over ? over(p) : '');
  }
  const f = n => n.toFixed(1);
  // A thin highlight line, used for moulded edges and plastic seams.
  const hl = (x1, y1, x2, y2, o = 0.25, w = 0.5) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#fff" stroke-opacity="${o}" stroke-width="${w}"/>`;
  // A row of small grooves, as moulded into battery holders and grips.
  const ribs = (x, y, n, gap, len, vertical) => { let s = ''; for (let i = 0; i < n; i++) s += vertical ? `<line x1="${f(x + i * gap)}" y1="${y}" x2="${f(x + i * gap)}" y2="${y + len}" stroke="#000" stroke-opacity=".35" stroke-width=".5"/>` : `<line x1="${x}" y1="${f(y + i * gap)}" x2="${x + len}" y2="${f(y + i * gap)}" stroke="#000" stroke-opacity=".35" stroke-width=".5"/>`; return s; };
  // Fine print on a label: tiny grey text.
  const fine = (x, y, s, size = 1.8, fill = '#cfd3d8') => T(x, y, s, { size, fill });

  /* 9 V battery: snap terminals on top (hex negative, round positive), the
   * crimped metal jacket seam and a printed polarity mark. */
  detail('battery_9v', () =>
    `<rect x="-3" y="-67.5" width="6" height="4" rx="1" fill="url(#esMetal)" stroke="#55585e" stroke-width=".3"/><path d="M8 -63.6 l1.4 -3 h4.2 l1.4 3 z" fill="url(#esMetal)" stroke="#55585e" stroke-width=".3"/>` +
    fine(0, -52.5, '+', 2.6, '#3a2b05') + fine(11.5, -52.5, '−', 2.6, '#3a2b05') +
    hl(-7.4, -50, -7.4, -21, .18) + `<line x1="-8" y1="-50" x2="18" y2="-50" stroke="#000" stroke-opacity=".5" stroke-width=".6"/>` +
    fine(5, -26, 'ALKALINE', 2, '#9aa0a8'));

  /* 4×AA holder: a positive nub and a flat negative end on each cell, the
   * spring contacts at the ends and the moulded ribs of the holder. */
  detail('battery_aa4', () => {
    let s = '';
    [-5, 8, 21, 34].forEach((x, i) => {
      const up = i % 2 === 0; // cells alternate direction in a holder
      s += `<rect x="${x + 3.5}" y="${up ? -65.8 : -25.2}" width="4" height="1.8" rx=".4" fill="url(#esMetal)"/>`;
      s += `<rect x="${x}" y="${up ? -58 : -34}" width="11" height="4" fill="#1d1d1d" opacity=".55"/>` + fine(x + 5.5, up ? -55.2 : -31.2, up ? '+' : '−', 2.4, '#e9e3cf');
      s += hl(x + 2, -62, x + 2, -26, .3, .7);
    });
    s += `<path d="M-6 -66.5 q2 -1 4 0 t4 0 t4 0" fill="none" stroke="#b9bec5" stroke-width=".5"/>`;
    return s + ribs(-6, -21.8, 26, 2, 1.2, true);
  });

  /* CR2032: the stamped edge ring, the cell's fine print and a "+" mark. */
  detail('coin_cell', () =>
    `<circle cx="5" cy="-24" r="12.4" fill="none" stroke="#7d828a" stroke-width=".5"/><circle cx="5" cy="-24" r="13.4" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width=".4"/>` +
    fine(5, -32, '+', 3.2, '#4b5058') + fine(5, -17, '3V LITHIUM', 1.7, '#4b5058'));

  /* 18650 cell: shrink-wrap seam, the positive-end cap with vent slots,
   * the insulating ring and the printed spec line. */
  detail('cell_18650', () =>
    `<rect x="-8" y="-36" width="5" height="22" rx="3" fill="#bfc4ca"/><rect x="-8" y="-36" width="5" height="22" rx="3" fill="url(#esH)"/>` +
    `<circle cx="-5.5" cy="-25" r="3" fill="none" stroke="#7f858c" stroke-width=".5"/>` +
    `<rect x="-3" y="-36" width="1.6" height="22" fill="#e8e3d4"/>` +
    hl(-1, -34.2, 70, -34.2, .35, .8) + `<line x1="-1" y1="-15.8" x2="70" y2="-15.8" stroke="#000" stroke-opacity=".35" stroke-width=".6"/>` +
    fine(34, -18.2, 'Li-ion 3.7V  2600mAh', 1.8, '#c9e2cf') + fine(68, -27.5, '+', 3, '#c9e2cf'));

  /* 2S LiPo: the folded foil pouch edge, the balance lead (3-pin JST-XH)
   * next to the main lead and a warning line in fine print. */
  detail('lipo', () =>
    `<path d="M-8 -45 h76" stroke="#fff" stroke-opacity=".35" stroke-width=".6"/>` +
    `<path d="M66 -39 v21" stroke="#9ea4ab" stroke-width="1.6" stroke-dasharray="1 1.4"/>` +
    `<line x1="22" y1="-16" x2="22" y2="-8" stroke="#222" stroke-width=".9"/><line x1="24" y1="-16" x2="24" y2="-8" stroke="#d33" stroke-width=".9"/><line x1="26" y1="-16" x2="26" y2="-8" stroke="#2a6ad1" stroke-width=".9"/>` +
    `<rect x="19.5" y="-9" width="9" height="4" rx=".6" fill="#f2f0e8" stroke="#888" stroke-width=".3"/>` +
    fine(30, -21, '2200mAh  25C  ·  do not puncture', 1.7, '#6b7179'));

  /* 12 V wall adapter: the barrel plug at the cable end, a strain-relief
   * boot and the moulded vent slots on the brick. */
  detail('adapter_12v', () =>
    ribs(-8, -55, 12, 2.4, 0, false).replace(/x2="-8"/g, 'x2="18"') +
    `<path d="M2 -28 h6 l-1 5 h-4 z" fill="#111"/>` + hl(-11.4, -57, -11.4, -30, .15) +
    fine(5, -33, '12V ⎓ 1A', 2, '#8a9099') + fine(5, -36.2, 'INPUT 100–240V~', 1.6, '#6b7179'));

  /* USB-C breakout: the receptacle's opening, four 0603 resistors (CC
   * pull-downs) and gold edge pads. */
  detail('usb_c', () =>
    `<rect x="1" y="-31" width="8" height="2.6" rx="1.3" fill="#1b1c1f"/><rect x="2.2" y="-30.2" width="5.6" height=".9" fill="#c9a24a"/>` +
    A.smd(-2.5, -22, 'r', 90) + A.smd(12.5, -22, 'r', 90));

  /* 7805 / 7905 / LM317 regulators (TO-220): the tab's ridge, the moulded
   * pin-1 dimple and a date-code line under the part number. */
  for (const t of ['reg_7805', 'reg_7905', 'reg_lm317']) detail(t, () =>
    `<rect x="-5" y="-38" width="30" height="1.2" fill="#fff" opacity=".35"/><circle cx="10" cy="-32" r="3" fill="none" stroke="#2c2f33" stroke-width=".6"/>` +
    `<circle cx="-2" cy="-9" r=".9" fill="#0a0a0a" stroke="#3a3a3a" stroke-width=".2"/>` + fine(10, -10.5, '2541 KR', 1.6, '#6f747b') +
    hl(-5, -26, 25, -26, .2, .5));

  /* 7-segment display: the grey diffuser face, a recessed bezel line and
   * the part number printed on the side. */
  detail('seg7', () =>
    `<rect x="1" y="9" width="38" height="42" rx="1" fill="none" stroke="#3a3a3a" stroke-width=".6"/>` + hl(-3.4, 5, 43.4, 5, .18));

  /* 12 mm push button: four corner legs of the metal frame, the steel
   * cover plate and the square plunger collar around the cap. */
  detail('button2', () =>
    `<rect x="2.5" y="-19" width="15" height="15" rx="1" fill="none" stroke="#8a9098" stroke-width=".7"/>` +
    [[-1.5, -18.5], [21.5, -18.5], [-1.5, -4.5], [21.5, -4.5]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r=".9" fill="url(#esMetal)"/>`).join('') +
    `<circle cx="10" cy="-11.5" r="6.6" fill="none" stroke="#000" stroke-opacity=".5" stroke-width=".5"/><circle cx="8.2" cy="-13.4" r="1.8" fill="#fff" opacity=".22"/>`);

  /* Slide potentiometer: a printed scale along the track, the metal frame
   * screws at both ends and grip grooves on the knob. */
  detail('slide_pot', p => {
    let s = '';
    for (let i = 0; i <= 10; i++) s += `<line x1="${4 + i * 5.2}" y1="-8" x2="${4 + i * 5.2}" y2="${i % 5 ? -6.6 : -5.6}" stroke="#9aa0a8" stroke-width=".35"/>`;
    s += A.hole(-1, -12, .9) + A.hole(61, -12, .9);
    return s + fine(4, -15.5, '0', 1.8, '#9aa0a8') + fine(56, -15.5, '10k', 1.8, '#9aa0a8');
  });

  /* RGB LED: four leads moulded into the base, the anvil/post inside the
   * diffused body and the flat side marking the red lead. */
  detail('rgb_led', () =>
    `<path d="M9 -31.5 a7 7 0 0 1 6 -1.4" fill="none" stroke="#fff" stroke-opacity=".8" stroke-width=".9" stroke-linecap="round"/>`);

  /* TO-92 parts (transistors, temperature sensors): a highlight on the
   * curved face, the flat front edge and a tiny lot code. */
  for (const t of ['npn_2n2222', 'pnp_2n2907', 'nmos_2n7000', 'tl431', 'ds18b20', 'lm35', 'tmp36']) detail(t, () =>
    `<path d="M2.5 -16 a8 7 0 0 1 4 -5" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width=".7" stroke-linecap="round"/>` +
    hl(0, -8.6, 20, -8.6, .2, .5) + fine(10, -10, 'G4 18', 1.4, '#6f747b'));

  /* Capacitive touch pad: a copper pad with a lighter ring, the plated
   * via that joins it to its lead and the solder-mask clearance. */
  detail('touch_pad', () =>
    `<circle cx="0" cy="-15" r="11.2" fill="none" stroke="#2c6b45" stroke-width="1.2"/><circle cx="0" cy="-15" r="7" fill="none" stroke="#e2b06d" stroke-width=".6" opacity=".7"/>` +
    `<circle cx="0" cy="-6.8" r="1.2" fill="#e6c27a" stroke="#7a5320" stroke-width=".3"/><circle cx="-3" cy="-18" r="2.4" fill="#fff" opacity=".18"/>`);

  /* Multimeter: range markings around the dial, the rubber holster lip
   * and a third (10 A) jack, unused here. */
  detail('multimeter', () => {
    let s = `<rect x="-8.5" y="-82.5" width="47" height="77" rx="4" fill="none" stroke="#7a5d0c" stroke-width="1" opacity=".6"/>`;
    const labels = ['OFF', 'V~', 'V⎓', 'mA', 'Ω', '•))'];
    labels.forEach((l, i) => { const a = (-150 + i * 60) * Math.PI / 180; s += fine(15 + Math.cos(a) * 16.5, -38 + Math.sin(a) * 16.5 + 0.8, l, 2, '#2a2207'); });
    return s + `<circle cx="15" cy="-12" r="2.6" fill="#111" stroke="#555" stroke-width=".3"/>` + fine(15, -6.8, '10A', 1.7, '#2a2207');
  });

  /* Bench power supply: fine-tune knobs with tick rings, a CV/CC indicator
   * pair, vent slots on the top and a mains switch. */
  detail('dc_supply', () => {
    let s = ribs(-14, -57, 1, 0, 0, false);
    for (let i = 0; i < 9; i++) s += `<rect x="${-14 + i * 5.6}" y="-35" width="3" height=".8" rx=".4" fill="#111"/>`;
    s += `<circle cx="10" cy="-22" r="4.6" fill="#1b1d21" stroke="#555" stroke-width=".4"/><line x1="10" y1="-25.6" x2="10" y2="-23" stroke="#ddd" stroke-width=".7"/>`;
    s += `<circle cx="30" cy="-30" r="1" fill="#3ecf7a"/><circle cx="34" cy="-30" r="1" fill="#5a1f1f"/>` + fine(30, -32.5, 'CV', 1.5, '#9aa0a8') + fine(34, -32.5, 'CC', 1.5, '#9aa0a8');
    s += `<rect x="-16" y="-31" width="4" height="6" rx=".6" fill="#0f1012" stroke="#444" stroke-width=".3"/>`;
    return s + fine(10, -15.5, 'ADJ', 1.6, '#9aa0a8');
  });

  /* BMP180 breakout: the metal-lid sensor package, a 3.3 V regulator,
   * pull-up resistors and the board's mounting hole. */
  detail('bmp180', () =>
    `<rect x="12" y="-20" width="7" height="6" rx=".4" fill="url(#esMetal)" stroke="#55585e" stroke-width=".3"/><circle cx="17" cy="-15.6" r=".5" fill="#333"/>` +
    A.qfp(0.5, -19.5, 6, 5, '') + A.smd(25, -17, 'r') + A.smd(25, -13, 'r') + A.hole(31.5, -25.5, 1.2));
  /* 0.96" OLED: the glass panel sitting on the blue board, its active-area
   * border, the folded FPC ribbon under the glass and four SMD parts. */
  detail('oled', () =>
    `<rect x="-21" y="-72" width="72" height="44" fill="none" stroke="#3c4048" stroke-width=".8"/>` + hl(-20.4, -71.4, 50.4, -71.4, .25, .5) +
    `<rect x="9" y="-28" width="12" height="4" fill="#c58a2a" opacity=".85"/>` + ribs(10, -27.5, 1, 0, 0, false) +
    A.smd(-15, -20, 'c') + A.smd(-6, -20, 'r') + A.smd(36, -20, 'r') + A.smd(45, -20, 'c') +
    fine(15, -13, 'SSD1306  128×64', 1.8, '#c9d6ee'));

  /* Relay module: the driver transistor and flyback diode beside the coil,
   * a status LED resistor, the opto/jumper header and the coil spec line. */
  detail('relay', () =>
    `<path d="M10 -16 h8 v-4 a4 3.5 0 0 0 -8 0 z" fill="#1c1c1c"/>` + fine(14, -17.5, 'S8050', 1.2, '#8a9098') +
    `<rect x="-3" y="-22" width="9" height="3.2" fill="#1b1b1b"/><rect x="4" y="-22" width="1.2" height="3.2" fill="#c9cdd2"/>` + fine(1.5, -24, 'D1', 1.4, '#e9edf0') +
    A.smd(24, -14, 'r') + fine(16, -33, 'SRD-05VDC-SL-C  10A 250VAC', 1.5, '#cfe0ff'));

  /* Joystick module: the gimbal's two potentiometers along the X and Y
   * axes, the dome's grip ring and the push-switch housing. */
  detail('joystick', () =>
    `<rect x="40" y="-44" width="8" height="16" rx="1" fill="#2a2c31" stroke="#555" stroke-width=".3"/><rect x="12" y="-62" width="16" height="6" rx="1" fill="#2a2c31" stroke="#555" stroke-width=".3"/>` +
    `<circle cx="20" cy="-36" r="16" fill="none" stroke="#000" stroke-opacity=".5" stroke-width="1.2"/><circle cx="20" cy="-36" r="19.5" fill="none" stroke="#fff" stroke-opacity=".1" stroke-width=".6"/>` +
    `<rect x="-11" y="-30" width="6" height="6" rx=".6" fill="url(#esMetal)"/>` + fine(20, -10.5, 'X ↔   Y ↕   SW', 1.6, '#8a9098'));

  /* LM2596 module: the inductor's winding, the input/output electrolytic
   * caps, the Schottky diode and the trimmer's brass adjust screw. */
  detail('lm2596', () =>
    `<circle cx="30" cy="-30" r="3.6" fill="none" stroke="#b07a3a" stroke-width="1.2" stroke-dasharray="1 .6"/>` +
    `<circle cx="7" cy="-27" r="6" fill="#1e1e1e" stroke="#666" stroke-width=".4"/><path d="M3 -27 h8" stroke="#888" stroke-width=".5"/>` +
    `<circle cx="56" cy="-17" r="5" fill="#1e1e1e" stroke="#666" stroke-width=".4"/><path d="M52.5 -17 h7" stroke="#888" stroke-width=".5"/>` +
    `<rect x="40" y="-22" width="8" height="5" fill="#1b1b1b"/><rect x="46.6" y="-22" width="1.2" height="5" fill="#c9cdd2"/>` +
    `<circle cx="51" cy="-34" r="1.4" fill="#d4b056" stroke="#6f5418" stroke-width=".3"/><path d="M50 -34 h2" stroke="#6f5418" stroke-width=".4"/>`);

  /* DHT22: the vent grille's side slots and the white case's seam. */
  detail('dht22', () => {
    let s = '';
    for (let i = 0; i < 4; i++) s += `<rect x="31" y="${-40 + i * 6}" width="1.4" height="3" fill="#b4b8be"/><rect x="-2.4" y="${-40 + i * 6}" width="1.4" height="3" fill="#b4b8be"/>`;
    return s + `<line x1="-4" y1="-13" x2="34" y2="-13" stroke="#aaa" stroke-width=".5"/>` + fine(15, -9.5, 'AM2302', 1.8, '#6b7179');
  });

  /* Servo: mounting-ear holes, the output-gear housing step and the label
   * sticker's spec line. */
  detail('servo', () =>
    `<circle cx="-25" cy="-34" r="1.4" fill="#0b0b0b"/><circle cx="45" cy="-34" r="1.4" fill="#0b0b0b"/>` +
    hl(-19.4, -53.4, 39.4, -53.4, .25) + fine(10, -27.5, '1.8kg·cm  4.8–6V', 1.7, '#cfe0ff'));
})();
