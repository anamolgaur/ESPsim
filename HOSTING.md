# Hosting ESPSIM on Vercel from GitHub

The repository holds the source. Vercel runs `python3 build.py` on every
push, which assembles `dist/index.html`, and publishes `dist/`.
build.py uses only Python's standard library, so there is nothing to install.

1. Create a GitHub repository (private is fine) and push everything in this
   folder to it:
       git init
       git add .
       git commit -m "ESPSIM 1.0"
       git branch -M main
       git remote add origin https://github.com/<you>/espsim.git
       git push -u origin main
2. Go to https://vercel.com/new, import the repository.
3. Framework preset: **Other**. The build command (`python3 build.py`) and
   output directory (`dist`) are already set in vercel.json, so leave those
   fields as they are. Click **Deploy**.
4. From now on, every push to `main` rebuilds and publishes the site; pushes
   to other branches get preview addresses.

To build locally: `python3 build.py`, then open `dist/index.html`.

## Folders
- `src/`: the app (HTML, CSS, JavaScript, fonts). Edit these.
- `build.py`: joins `src/` into one file, `dist/index.html`.
- `desktop/`, `installer/`: the Windows app (Tauri + NSIS). Not used by
  Vercel. Building it also needs the arduino-cli binary in `vendor/`, which
  is kept out of Git because of its size (40 MB).
- `vercel.json`: build settings and security headers.
