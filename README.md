# iCode Desktop (reconstructed source)

This folder is a **reconstructed/rebuildable source tree** for the iCode Electron desktop app, rebuilt from an extracted installer `app.asar` bundle. It is not the original authoring workspace; the renderer remains the original compiled bundle (assets unchanged) so the existing UI/UX stays intact.

## What this contains

- `out/main/index.js` — Electron main process (copied from extracted app, then patched).
- `out/preload/index.cjs` — preload bridge (copied, then patched).
- `out/renderer/` — original renderer bundle/assets (`index.html` + `assets/*`) kept intact.
- `out/renderer/overlay.css` / `out/renderer/overlay.js` — new independent auth/billing gate overlay (no React dependency).
- `scripts/repack-asar.sh` — repacks `out/` into `app.asar`.
- `package.json` — package metadata/deps plus electron-builder config for Windows portable zips.

## New in-app auth/billing gate (no website activation)

The desktop app now supports account-based activation using the iCode control backend:

- Sign up / sign in inside the app (no OTP).
- Plan selection: **Free 3 weeks**, **500 RWF/week**, **2000 RWF/month**.
- Paid methods: **MoMo** (phone number + PIN confirmation on phone) or **Card/Bank via NardoPay** checkout link.
- The app polls billing status and unlocks automatically when payment is confirmed.
- Card numbers are **not** collected in the desktop app; NardoPay uses an external checkout page.

### Local session storage

Account session is stored next to the legacy passcode state in the same state directory:

- `account.json` — `{ token, user, entitlement }`
- legacy `passcode.json` is still read/supported for compatibility

State directory (same as original app):
- Windows: `%LOCALAPPDATA%\icode`
- macOS: `~/Library/Application Support/icode`
- Linux: `$XDG_STATE_HOME/icode` or `~/.local/state/icode`

## Environment variables

- `ICODE_CONTROL_URL` — control backend base URL (default: `https://icode-s05p.onrender.com`)
- `ICODE_OPENROUTER_API_KEY` — optional OpenRouter fallback key for the engine (existing behavior)
- `ELECTRON_RENDERER_URL` — dev renderer URL (existing behavior)
- `ICODE_DEBUG_PORT` — remote debugging port (existing behavior)
- `ICODE_USER_DATA` — override Electron userData path (existing behavior)

No secrets/API keys are stored in this repo.

## Build / repackage

This reconstructed tree is already in `out/` form (matching the installed app layout). To rebuild the `app.asar`:

```bash
npm run repack:asar
# or
bash ./scripts/repack-asar.sh
```

This uses `npx asar@3.2.0` to pack `out/` into `app.asar`.

To build Windows portable zips (x64 + arm64) with the original Electron version:

```bash
npx electron-builder@26.18.0 --win zip --x64 --arm64 --publish never
```

For fully offline builds, seed `$ELECTRON_CACHE/SHASUMS256.txt-42.3.3` and the matching
`electron-v42.3.3-win32-{x64,arm64}.zip` archives in the Electron cache.

## Verification checks

```bash
npm run check
```

(Checks main/preload/overlay JS syntax.)

## Notes / limitations

- The renderer UI bundle (`out/renderer/assets/*`) is the original compiled/minified bundle and is intentionally unchanged.
- The new gate is an overlay layered on top of the original renderer; original UI/UX remains underneath.
- Legacy passcode/trial handlers remain in main/preload for admin/compatibility, but account entitlement is preferred when an account session exists.
- Windows release assets are portable zips (not NSIS installers); legacy NSIS `.exe` files cannot be safely patched without the original installer source.
- Linux `.deb`/AppImage and macOS zip assets are produced by replacing the `app.asar` inside the original v0.1.0 release packages.
