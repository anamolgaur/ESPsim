/* =====================================================================
 * ESPSIM — Windows app bridge (real compiler and USB upload)
 * ---------------------------------------------------------------------
 * In the Windows app, the native shell exposes a few commands through
 * window.__TAURI__.core.invoke (see desktop/src/main.rs):
 *   toolchain_status, core_install, lib_install, compile, list_ports, upload
 * In a normal browser none of this exists, the Build tab stays hidden and
 * ESPSIM behaves exactly as before.
 *
 * What "Compile" does:
 *   1. Sends the active board's sketch to arduino-cli with the board's FQBN.
 *   2. Shows the real compiler output in the Build tab, and jumps to the
 *      first error line in the editor.
 *   3. For Uno and Nano, keeps the compiled firmware (Intel HEX) on the board
 *      part. Pressing Run then executes that machine code on the emulated
 *      ATmega328P instead of translating the C++ (see avr.js).
 *   4. If a header is missing, offers to install the library that provides it.
 * ===================================================================== */

const DESKTOP = !!(window.__TAURI__ && window.__TAURI__.core);

// ESPSIM board type → Arduino FQBN (core:architecture:board[:options]).
const FQBN = {
  arduino_uno: 'arduino:avr:uno',
  arduino_nano: 'arduino:avr:nano:cpu=atmega328',
  esp32_devkit: 'esp32:esp32:esp32',
  esp32_c3: 'esp32:esp32:esp32c3:CDCOnBoot=cdc',
  esp32_s3: 'esp32:esp32:esp32s3',
  esp32_s2: 'esp32:esp32:esp32s2',
  esp32_c6: 'esp32:esp32:esp32c6',
  esp32_h2: 'esp32:esp32:esp32h2'
};
// The board package each FQBN needs.
const coreOf = fqbn => fqbn.split(':').slice(0, 2).join(':');

// Header file → library name in the Arduino Library Manager, for the
// "install the missing library" offer after a failed build.
const HEADER_LIBS = {
  'LiquidCrystal_I2C.h': 'LiquidCrystal I2C', 'Adafruit_SSD1306.h': 'Adafruit SSD1306', 'Adafruit_GFX.h': 'Adafruit GFX Library',
  'Adafruit_NeoPixel.h': 'Adafruit NeoPixel', 'DHT.h': 'DHT sensor library', 'Adafruit_BMP280.h': 'Adafruit BMP280 Library',
  'Keypad.h': 'Keypad', 'Servo.h': 'Servo', 'ESP32Servo.h': 'ESP32Servo', 'Adafruit_Sensor.h': 'Adafruit Unified Sensor',
  'FastLED.h': 'FastLED', 'DFRobotDFPlayerMini.h': 'DFRobotDFPlayerMini', 'Adafruit_BMP085.h': 'Adafruit BMP085 Library',
  'Adafruit_PCD8544.h': 'Adafruit PCD8544 Nokia 5110 LCD library'
};

const tc = { status: null, busy: false };
const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);

/** Appends text to the Build tab's output, colouring errors and warnings. */
function buildLog(text, cls) {
  const out = $('#buildOut');
  for (const line of String(text).split('\n')) {
    if (!line) continue;
    const span = document.createElement('span');
    span.className = cls || (/\berror\b/i.test(line) ? 'e' : /\bwarning\b/i.test(line) ? 'w' : '');
    span.textContent = line + '\n';
    out.appendChild(span);
  }
  out.scrollTop = out.scrollHeight;
}

async function refreshToolchain() {
  try {
    tc.status = await invoke('toolchain_status');
    const s = tc.status;
    $('#tcState').textContent = !s.cli ? 'Arduino compiler not found.'
      : `arduino-cli ${(/Version:\s*(\S+)/.exec(s.version) || [])[1] || ''}, boards: ${s.cores.length ? s.cores.join(', ') : 'none installed yet'}`;
  } catch (e) { $('#tcState').textContent = 'Could not check the compiler: ' + e; }
}

/** The Boards and libraries dialog: install packages on request. */
function toolchainDialog() {
  const s = tc.status || { cores: [] };
  const row = (id, name, size) => `<tr><td><b>${name}</b><div class="note">${id}, about ${size} to download</div></td><td>${s.cores.includes(id) ? '<span class="note">Installed</span>' : `<button class="btn sm" data-core="${id}">Install</button>`}</td></tr>`;
  modal('Boards and libraries', `<p class="desc">The compiler needs a board package for each family of boards. Packages are shared with the Arduino IDE, so anything you installed there already counts.</p>
    <table class="plist"><tbody>${row('arduino:avr', 'Arduino Uno and Nano', '60 MB')}${row('esp32:esp32', 'ESP32 and ESP32-C3', '450 MB')}</tbody></table>
    <h3 style="margin-top:18px">Install a library</h3><p class="desc">Type its name as it appears in the Arduino Library Manager.</p>
    <div class="row" style="margin-top:0"><input id="libName" type="text" placeholder="e.g. LiquidCrystal I2C" style="flex:1;height:32px;border:1px solid var(--rule);border-radius:8px;background:var(--field);padding:0 10px"><button class="btn sm" id="libGo">Install</button></div>
    <p class="note" style="margin-top:14px">Installing downloads from Arduino's servers (and Espressif's, for ESP32), the same way the Arduino IDE does. ESPSIM sends nothing else anywhere.</p>`);
  $$('#mGenB [data-core]').forEach(b => b.onclick = () => { closeModals(); installCore(b.dataset.core); });
  $('#libGo').onclick = () => { const n = $('#libName').value.trim(); if (n) { closeModals(); installLib(n); } };
}

async function installCore(core) {
  if (tc.busy) return; tc.busy = true; showTab('build');
  buildLog(`Installing ${core}. This can take a few minutes the first time…`, 'ok');
  try { await invoke('core_install', { core }); buildLog(`${core} installed.`, 'ok'); }
  catch (e) { buildLog('Install failed:\n' + e, 'e'); }
  tc.busy = false; refreshToolchain();
}
async function installLib(name) {
  if (tc.busy) return; tc.busy = true; showTab('build');
  buildLog(`Installing the "${name}" library…`, 'ok');
  try { await invoke('lib_install', { name }); buildLog(`"${name}" installed. Compile again.`, 'ok'); }
  catch (e) { buildLog('Library install failed:\n' + e, 'e'); }
  tc.busy = false;
}

/** Compile the active board's sketch. Returns true on success. */
async function compileSketch() {
  if (tc.busy) return false;
  syncEditor();
  const B = activeBoardPart();
  if (!B) { setBanner('Put a board on the bench first.', true, 3000); return false; }
  // MicroPython isn't compiled: it runs in the simulator, and on a real
  // board it is copied over as main.py by a MicroPython tool.
  if (pyIsPython(B.code || '')) { setBanner('This is a MicroPython program. It runs here in the simulator; to put it on a real board, export it (Export > Program code) and copy it as main.py with Thonny or mpremote.', false, 8000); return false; }
  const fqbn = FQBN[B.type];
  if (!fqbn) { setBanner(`${PARTS[B.type].name} can't be compiled here yet: the Windows app compiles for Uno, Nano, ESP32 and ESP32-C3. It still runs in the simulator.`, true, 6000); return false; }
  await refreshToolchain();
  if (!tc.status || !tc.status.cli) { showTab('build'); buildLog('The Arduino compiler (arduino-cli) was not found. Reinstall ESPSIM, or install the Arduino IDE 2.', 'e'); return false; }
  if (!tc.status.cores.includes(coreOf(fqbn))) {
    showTab('build');
    buildLog(`The ${coreOf(fqbn)} board package is not installed. Open "Boards and libraries" to install it.`, 'e');
    toolchainDialog();
    return false;
  }
  tc.busy = true; showTab('build'); $('#buildOut').textContent = '';
  buildLog(`Compiling for ${PARTS[B.type].name} (${fqbn})…`, 'ok');
  const code = (B.code || '').trim();
  let r;
  try { r = await invoke('compile', { code, fqbn }); }
  catch (e) { buildLog(String(e), 'e'); tc.busy = false; return false; }
  tc.busy = false;
  if (!r.ok) {
    // First "sketch.ino:LINE:COL: error: message" → highlight it in the editor.
    const m = /sketch\.ino:(\d+):(?:\d+:)?\s*(?:fatal )?error:\s*(.+)/.exec(r.log);
    if (m) { showCodeError(m[2], +m[1]); }
    const miss = /fatal error:\s*([\w.]+\.h): No such file/.exec(r.log);
    buildLog('Build failed.', 'e');
    if (miss && HEADER_LIBS[miss[1]]) {
      const lib = HEADER_LIBS[miss[1]];
      buildLog(`${miss[1]} comes from the "${lib}" library.`, 'w');
      modal('Missing library', `<p>The sketch includes <code>${esc(miss[1])}</code>, which comes from the <b>${esc(lib)}</b> library. Install it now?</p><div class="row"><button class="btn pri" id="libYes">Install ${esc(lib)}</button><button class="btn" data-close>Not now</button></div>`);
      $('#libYes').onclick = () => { closeModals(); installLib(lib); };
    }
    return false;
  }
  clearCodeError();
  if (r.hex) {
    // Keep the firmware with the board so Run can execute the real machine code.
    B.firmware = { hex: r.hex, hash: codeHash(code), fqbn, at: Date.now() };
    touch();
    buildLog('Compiled. Press Run to run this firmware on the simulated ATmega328P.', 'ok');
  } else {
    buildLog('Compiled. You can upload it to a board from here. (The simulator runs ESP32 sketches through its own C++ runtime.)', 'ok');
  }
  return true;
}

async function refreshPorts() {
  const sel = $('#portSel');
  try {
    const r = await invoke('list_ports');
    const list = (r && (r.detected_ports || r.ports || r)) || [];
    const ports = (Array.isArray(list) ? list : []).map(d => d.port || d).filter(p => p && p.address);
    sel.innerHTML = ports.length ? ports.map(p => `<option value="${esc(p.address)}">${esc(p.address)}${p.label && p.label !== p.address ? ' (' + esc(p.label) + ')' : ''}</option>`).join('') : '<option value="">No board plugged in</option>';
  } catch (e) { sel.innerHTML = '<option value="">Could not list ports</option>'; }
}

async function uploadSketch() {
  const B = activeBoardPart(); if (!B) return;
  const port = $('#portSel').value;
  if (!port) { buildLog('Plug a board in over USB and press Refresh.', 'e'); return; }
  if (!(await compileSketch())) return;
  tc.busy = true;
  buildLog(`Uploading to ${port}…`, 'ok');
  try { await invoke('upload', { fqbn: FQBN[B.type], port }); buildLog('Upload finished. The board is running your sketch.', 'ok'); }
  catch (e) { buildLog('Upload failed:\n' + e, 'e'); }
  tc.busy = false;
}

function setupDesktop() {
  if (!DESKTOP) {
    // Plain browser: no Build tab. Don't reopen it if it was the last tab.
    if ($('#p-build').classList.contains('on')) showTab('code');
    return;
  }
  document.documentElement.classList.add('desktop');
  $('#buildTab').hidden = false; $('#compileBtn').hidden = false;
  $('#compileBtn').onclick = compileSketch; $('#bCompile').onclick = compileSketch;
  $('#bUpload').onclick = uploadSketch; $('#portRefresh').onclick = refreshPorts;
  $('#tcBtn').onclick = async () => { await refreshToolchain(); toolchainDialog(); };
  addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); compileSketch(); } });
  // Live compiler / installer output, line by line.
  window.__TAURI__.event.listen('tool-log', ev => buildLog(ev.payload));
  refreshToolchain(); refreshPorts();
}
setupDesktop();
