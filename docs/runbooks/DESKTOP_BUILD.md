# Desktop (Electron) build — Windows

Electron was upgraded from 26 (end-of-life, unpatched Chromium) to **45.5.x**
with electron-builder **26.18.x**. Electron supports only the latest three major
lines; re-check <https://releases.electronjs.org/> every quarter and bump the
major before the current one drops out of support.

## Build the Windows app

On Windows (or Linux/macOS — cross-building the portable `.exe` works without Wine
because signing is off):

```bash
npm ci
npm run electron:build       # portable: release/Bhagwati-Health-Nexus-Portable-<ver>.exe
npm run electron:installer   # NSIS installer: release/Bhagwati-Health-Nexus-Setup-<ver>.exe
```

Verified on the CTO box (Linux x64, Node 24): `electron-builder --win portable --x64`
produced a 125 MB portable exe whose binary reports `Electron/45.5.0`. A Linux
`--linux dir` build (`npm run electron:linux-dir`) was launched under Xvfb: the
bundled server answered `GET / -> 200` and the renderer logged `load finished`.
The Windows exe itself has not been run on Windows yet — do that once on the
hospital PC before the pilot (owner step below).

## What changed in the desktop shell (security hardening)

- `sandbox: true` on the renderer, `contextIsolation` on, `nodeIntegration` off.
- New windows: only `about:blank` and the app's own origin open in-app; external
  `http(s)` links open in the system browser; everything else is denied.
- In-app navigation to any other origin is blocked (`will-navigate`).
- The bundled server is spawned with `shell: true` on Windows only (required for
  `.cmd` launchers since Node's CVE-2024-27980 fix).
- `console-message` uses the Electron 35+ single `details` argument.

## Code signing (OPTIONAL)

The app works unsigned. Without a signature Windows SmartScreen shows
"Windows protected your PC" on first launch — click **More info → Run anyway**.
For a single-hospital pilot that is acceptable; for wider rollout buy a code
signing certificate (OV or EV, from any CA; this is the only paid item and is
not required).

To sign once you have a certificate:

1. In `package.json` → `build.win`, set `"signAndEditExecutable": true`.
2. Provide the certificate through environment variables (never commit it):

   ```powershell
   $env:CSC_LINK = "C:\secure\bhagwati-codesign.pfx"   # or a base64 string / https URL
   $env:CSC_KEY_PASSWORD = "<pfx password>"
   npm run electron:installer
   ```

   EV certificates on a USB token / cloud HSM use `build.win.signtoolOptions`
   (`certificateSubjectName` or `certificateSha1`) instead of `CSC_LINK`.

3. Check: right-click the exe → Properties → Digital Signatures.

## App icon (optional)

electron-builder uses the default Electron icon. To brand it, put a 256×256
`icon.ico` (Windows) and `icon.png` (512×512, Linux) in `build-resources/`
and rebuild; no config change needed.

## Owner steps

1. On the hospital Windows PC: `npm ci && npm run electron:build`, run the
   portable exe, sign in, and confirm the dashboard loads and data persists
   after closing and reopening the app.
2. Decide whether to buy a code-signing certificate (optional, see above).
