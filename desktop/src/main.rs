//! ESPSIM for Windows.
//!
//! This is a thin native shell around the same single-file web app that runs
//! in the browser (`dist/index.html`). The page is shown in the system's
//! WebView2 and everything about the simulator still runs inside that page.
//!
//! What the native side adds is a *real compiler*: it drives `arduino-cli`,
//! the official command-line build of the Arduino IDE, so a sketch can be
//!   1. compiled with the real GCC toolchain for the chosen board (real error
//!      messages with line numbers),
//!   2. run on ESPSIM's simulated AVR chip (Uno and Nano boards run the
//!      compiled machine code itself, not a translation), and
//!   3. uploaded to a physical board on a USB serial port.
//!
//! Privacy: the app sends nothing anywhere by itself. The only network use is
//! when you press "Install" for a board package or library: `arduino-cli`
//! then downloads it from Arduino's (or Espressif's) servers, exactly as the
//! Arduino IDE does. There is no telemetry, no update check and no account.
//!
//! Security notes (the page is trusted, but we still treat its input as data):
//!   * Every command builds an argument list and runs `arduino-cli` directly,
//!     never through a shell, so text from the page cannot inject commands.
//!   * Board IDs (FQBNs), core names, library names and port names are checked
//!     against strict patterns before use.
//!   * Sketches are written only to one fixed folder inside the app's own
//!     local-data directory.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use tauri::{AppHandle, Emitter, Manager};

/// Package index for the ESP32 boards (Espressif's official Arduino core).
/// arduino-cli needs it to know where `esp32:esp32` comes from.
const ESP32_INDEX: &str = "https://espressif.github.io/arduino-esp32/package_esp32_index.json";

/// Board packages the UI may ask to install. Anything else is refused.
const ALLOWED_CORES: &[&str] = &["arduino:avr", "esp32:esp32"];

// ---------------------------------------------------------------------------
// Small validation helpers
// ---------------------------------------------------------------------------

/// A fully-qualified board name looks like `arduino:avr:uno` or
/// `esp32:esp32:esp32c3`, optionally followed by `:option=value,...`.
/// Only letters, digits and `_ - . : = ,` are allowed.
fn valid_fqbn(s: &str) -> bool {
    let parts: Vec<&str> = s.split(':').collect();
    parts.len() >= 3
        && s.len() < 200
        && s.chars().all(|c| c.is_ascii_alphanumeric() || "_-.:=,".contains(c))
}

/// Serial ports: `COM3` on Windows (also allow /dev/tty* for completeness).
fn valid_port(s: &str) -> bool {
    let com = s.len() <= 8
        && s.to_ascii_uppercase().starts_with("COM")
        && s[3..].chars().all(|c| c.is_ascii_digit())
        && s.len() > 3;
    let dev = s.starts_with("/dev/tty") && s.chars().all(|c| c.is_ascii_alphanumeric() || "/._-".contains(c));
    com || dev
}

/// Library names in the Arduino index: letters, digits, spaces and `_ - . @`
/// (the `@` lets the UI pin a version, e.g. `Servo@1.2.1`).
fn valid_lib(s: &str) -> bool {
    !s.is_empty()
        && s.len() < 100
        && !s.starts_with('-') // never let a name look like a command-line flag
        && s.chars().all(|c| c.is_ascii_alphanumeric() || " _-.@".contains(c))
}

// ---------------------------------------------------------------------------
// Finding arduino-cli
// ---------------------------------------------------------------------------

/// Looks for arduino-cli in this order:
///   1. bundled with ESPSIM: `<install dir>\arduino-cli\arduino-cli.exe`
///   2. inside an installed Arduino IDE 2.x
///   3. anywhere on PATH
/// Board packages are shared with the Arduino IDE (both use
/// `%LOCALAPPDATA%\Arduino15`), so cores you already installed there work.
fn find_cli() -> Option<PathBuf> {
    let exe_name = if cfg!(windows) { "arduino-cli.exe" } else { "arduino-cli" };
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let p = dir.join("arduino-cli").join(exe_name);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let p = Path::new(&local)
            .join("Programs/Arduino IDE/resources/app/lib/backend/resources")
            .join(exe_name);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Ok(path) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path) {
            let p = dir.join(exe_name);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

/// Builds a `Command` for arduino-cli with options common to every call:
/// the ESP32 package index, and (on Windows) no flashing console window.
fn cli_command(cli: &Path) -> Command {
    let mut c = Command::new(cli);
    c.arg("--additional-urls").arg(ESP32_INDEX);
    c.arg("--no-color");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        c.creation_flags(CREATE_NO_WINDOW);
    }
    c
}

/// Runs a command to completion, sending every output line to the page as a
/// `tool-log` event (so long downloads and builds show live progress), and
/// returns (success, full combined output).
fn run_streaming(app: &AppHandle, mut cmd: Command) -> Result<(bool, String), String> {
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("Could not start arduino-cli: {e}"))?;
    // stderr is read on its own thread so neither pipe can fill up and stall.
    let mut err = child.stderr.take().expect("stderr piped");
    let err_thread = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = err.read_to_string(&mut s);
        s
    });
    let mut all = String::new();
    if let Some(out) = child.stdout.take() {
        for line in BufReader::new(out).lines().map_while(Result::ok) {
            let _ = app.emit("tool-log", &line);
            all.push_str(&line);
            all.push('\n');
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let err_text = err_thread.join().unwrap_or_default();
    for line in err_text.lines() {
        let _ = app.emit("tool-log", line);
    }
    all.push_str(&err_text);
    Ok((status.success(), all))
}

/// The fixed working folder for builds, inside the app's local-data dir:
/// `%LOCALAPPDATA%\app.espsim.desktop\build`.
fn build_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    Ok(base.join("build"))
}

// ---------------------------------------------------------------------------
// Commands the page can call (through window.__TAURI__.core.invoke)
// ---------------------------------------------------------------------------

#[derive(Serialize)]
struct Status {
    /// Where arduino-cli was found, or None.
    cli: Option<String>,
    /// `arduino-cli version` output.
    version: String,
    /// Installed board packages, e.g. ["arduino:avr", "esp32:esp32"].
    cores: Vec<String>,
}

/// Reports whether the compiler is available and which boards it can build.
#[tauri::command]
async fn toolchain_status() -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(cli) = find_cli() else {
            return Ok(Status { cli: None, version: String::new(), cores: vec![] });
        };
        let version = cli_command(&cli)
            .arg("version")
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .unwrap_or_default();
        // `core list --json` prints {"platforms":[{"id":"arduino:avr",...}]}
        let mut cores = vec![];
        if let Ok(o) = cli_command(&cli).args(["core", "list", "--json"]).output() {
            if let Ok(v) = serde_json::from_slice::<serde_json::Value>(&o.stdout) {
                if let Some(list) = v.get("platforms").and_then(|p| p.as_array()) {
                    for p in list {
                        if let Some(id) = p.get("id").and_then(|s| s.as_str()) {
                            cores.push(id.to_string());
                        }
                    }
                }
            }
        }
        Ok(Status { cli: Some(cli.display().to_string()), version, cores })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Downloads and installs a board package (e.g. "arduino:avr"). This is the
/// one step that uses the network, and only when the user presses Install.
#[tauri::command]
async fn core_install(app: AppHandle, core: String) -> Result<String, String> {
    if !ALLOWED_CORES.contains(&core.as_str()) {
        return Err(format!("Unknown board package: {core}"));
    }
    let cli = find_cli().ok_or("arduino-cli was not found")?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut idx = cli_command(&cli);
        idx.args(["core", "update-index"]);
        run_streaming(&app, idx)?;
        let mut c = cli_command(&cli);
        c.args(["core", "install", &core]);
        let (ok, log) = run_streaming(&app, c)?;
        if ok { Ok(log) } else { Err(log) }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Installs an Arduino library by its index name (e.g. "LiquidCrystal I2C").
#[tauri::command]
async fn lib_install(app: AppHandle, name: String) -> Result<String, String> {
    if !valid_lib(&name) {
        return Err("That library name has characters that are not allowed.".into());
    }
    let cli = find_cli().ok_or("arduino-cli was not found")?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut idx = cli_command(&cli);
        idx.args(["lib", "update-index"]);
        run_streaming(&app, idx)?;
        let mut c = cli_command(&cli);
        c.args(["lib", "install"]).arg(&name);
        let (ok, log) = run_streaming(&app, c)?;
        if ok { Ok(log) } else { Err(log) }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
struct CompileResult {
    ok: bool,
    /// Full compiler output (warnings, errors, memory use).
    log: String,
    /// Intel HEX text of the firmware for AVR boards, so the simulator can
    /// run the real machine code. None for other boards or on failure.
    hex: Option<String>,
}

/// Compiles a sketch for a board with the real toolchain.
#[tauri::command]
async fn compile(app: AppHandle, code: String, fqbn: String) -> Result<CompileResult, String> {
    if !valid_fqbn(&fqbn) {
        return Err(format!("Not a valid board id: {fqbn}"));
    }
    if code.len() > 2_000_000 {
        return Err("The sketch is too large.".into());
    }
    let cli = find_cli().ok_or("arduino-cli was not found")?;
    let dir = build_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        // arduino-cli requires the .ino to sit in a folder of the same name.
        let sketch = dir.join("sketch");
        let out = dir.join("out");
        let _ = std::fs::remove_dir_all(&out);
        std::fs::create_dir_all(&sketch).map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
        std::fs::write(sketch.join("sketch.ino"), code).map_err(|e| e.to_string())?;

        let mut c = cli_command(&cli);
        c.args(["compile", "--fqbn", &fqbn, "--warnings", "default", "--output-dir"])
            .arg(&out)
            .arg(&sketch);
        let (ok, log) = run_streaming(&app, c)?;
        let hex = if ok && fqbn.starts_with("arduino:avr:") {
            std::fs::read_to_string(out.join("sketch.ino.hex")).ok()
        } else {
            None
        };
        Ok(CompileResult { ok, log, hex })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Lists boards plugged in over USB: `arduino-cli board list --json`.
#[tauri::command]
async fn list_ports() -> Result<serde_json::Value, String> {
    let cli = find_cli().ok_or("arduino-cli was not found")?;
    tauri::async_runtime::spawn_blocking(move || {
        let o = cli_command(&cli)
            .args(["board", "list", "--json"])
            .output()
            .map_err(|e| e.to_string())?;
        serde_json::from_slice(&o.stdout).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Uploads the most recent successful build to a physical board.
#[tauri::command]
async fn upload(app: AppHandle, fqbn: String, port: String) -> Result<String, String> {
    if !valid_fqbn(&fqbn) {
        return Err(format!("Not a valid board id: {fqbn}"));
    }
    if !valid_port(&port) {
        return Err(format!("Not a valid serial port: {port}"));
    }
    let cli = find_cli().ok_or("arduino-cli was not found")?;
    let dir = build_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut c = cli_command(&cli);
        c.args(["upload", "--fqbn", &fqbn, "--port", &port, "--input-dir"])
            .arg(dir.join("out"))
            .arg(dir.join("sketch"));
        let (ok, log) = run_streaming(&app, c)?;
        if ok { Ok(log) } else { Err(log) }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            toolchain_status,
            core_install,
            lib_install,
            compile,
            list_ports,
            upload
        ])
        .run(tauri::generate_context!())
        .expect("ESPSIM could not start");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validators() {
        assert!(valid_fqbn("arduino:avr:uno"));
        assert!(valid_fqbn("esp32:esp32:esp32c3:CDCOnBoot=cdc"));
        assert!(!valid_fqbn("arduino:avr"));
        assert!(!valid_fqbn("a:b:c & calc"));
        assert!(valid_port("COM3"));
        assert!(!valid_port("COM3 && x"));
        assert!(!valid_port("COM"));
        assert!(valid_lib("LiquidCrystal I2C"));
        assert!(!valid_lib("--config-file x"));
        assert!(!valid_lib("a;b"));
    }
}
