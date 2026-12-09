#!/usr/bin/env python3
"""
ESPSIM build script.

Assembles the single-file app `dist/index.html` from the pieces in `src/`:

  src/css/app.css        the whole stylesheet (Vault AMOLED design tokens)
  src/fonts/*.woff2      DM Sans, Sora and Geist Mono (SIL OFL), embedded as
                         base64 so the app never fetches a font from the web
  src/body.html          the static page skeleton (top bar, panels, dialogs)
  src/js/core.js         parts library, circuit solver, sketch translator and
                         Arduino runtime. Shared by the page and the worker.
  src/js/worker.js       the simulation loop that runs inside a Web Worker
  src/js/avr8js.bundle.js  avr8js (MIT) ATmega328P emulator, bundled by esbuild
  src/js/avr.js          real AVR (Uno/Nano/Mega) CPU core used when
                         a sketch was compiled by the desktop app's compiler
  src/js/templates.js    built-in example projects
  src/js/tutorials.js    step-by-step build guides generated from templates
  src/js/ui.js           the workbench interface
  src/js/desktop.js      bridge to the Windows app (compiler, USB upload);
                         does nothing when the page runs in a plain browser

Why one file? The same HTML is published as a private web page and loaded by
the Windows app. A single self-contained file has no external requests, so
the content-security policy can block every other server outright.
"""
import base64
import pathlib
import sys

ROOT = pathlib.Path(__file__).parent
SRC = ROOT / "src"
DIST = ROOT / "dist"


def read(rel: str) -> str:
    """Read a source file as UTF-8 text; a missing optional file reads as ''."""
    p = SRC / rel
    return p.read_text(encoding="utf-8") if p.exists() else ""


def font_faces() -> str:
    """Build @font-face rules with the variable fonts inlined as data: URLs."""
    fonts = [
        ("DM Sans", "dm-sans-latin-wght-normal.woff2", "100 1000"),
        ("Sora", "sora-latin-wght-normal.woff2", "100 800"),
        ("Geist Mono", "geist-mono-latin-wght-normal.woff2", "100 900"),
    ]
    out = []
    for family, file, weights in fonts:
        data = base64.b64encode((SRC / "fonts" / file).read_bytes()).decode()
        out.append(
            "@font-face{font-family:'%s';font-style:normal;font-display:swap;"
            "font-weight:%s;src:url(data:font/woff2;base64,%s) format('woff2')}"
            % (family, weights, data)
        )
    return "\n".join(out)


# The content-security policy: only this page's own origin, inline code and
# blob: workers. connect-src 'self' means a sketch's simulated Wi-Fi can never
# reach the real internet, and no analytics or trackers can load.
CSP = (
    "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; "
    "worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost; "
    "frame-src 'self' about: blob: data:; media-src 'self' blob: data:"
)


def build() -> pathlib.Path:
    version = read("VERSION").strip() or "dev"
    html = f"""<!DOCTYPE html>
<html lang="en" data-theme="amoled">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<!-- ESPSIM {version}. Everything runs on this device. Requests to any other
     server are blocked by the policy below: no analytics, no tracking. -->
<meta http-equiv="Content-Security-Policy" content="{CSP}">
<title>ESPSIM</title>
<style>
{font_faces()}
{read('css/app.css')}
</style>
</head>
<body>
{read('body.html')}
<script id="core">
{read('js/core.js')}
{read('js/avr8js.bundle.js')}
{read('js/avr.js')}
{read('js/art.js')}
{read('js/parts2.js')}
{read('js/parts3.js')}
{read('js/parts4.js')}
{read('js/parts5.js')}
{read('js/parts6.js')}
{read('js/parts7.js')}
{read('js/parts8.js')}
{read('js/parts9.js')}
{read('js/art2.js')}
{read('js/micropython.js')}
{read('js/micropython-rt.js')}
</script>
<script type="text/plain" id="workerSrc">
{read('js/worker.js')}
</script>
<script>
window.ESPSIM_VERSION = {version!r};
{{
{read('js/templates.js')}
{read('js/projects.js')}
{read('js/projects2.js')}
{read('js/projects3.js')}
{read('js/projects4.js')}
{read('js/projects5.js')}
{read('js/projects6.js')}
{read('js/projects7.js')}
{read('js/projects8.js')}
{read('js/projects9.js')}
{read('js/projects10.js')}
{read('js/projects11.js')}
{read('js/projects12.js')}
{read('js/projects13.js')}
{read('js/courses.js')}
{read('js/tutorials.js')}
{read('js/ui.js')}
{read('js/desktop.js')}
}}
</script>
</body>
</html>
"""
    DIST.mkdir(exist_ok=True)
    out = DIST / "index.html"
    out.write_text(html, encoding="utf-8")
    return out


if __name__ == "__main__":
    p = build()
    print(f"wrote {p} ({p.stat().st_size // 1024} KB)", file=sys.stderr)
