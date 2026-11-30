# SEC-4 — Dev server: local DB endpoint and host allowlist

**Files:** `vite.config.ts`, `src/lib/dev-local-db-guard.ts`, test `src/test/dev-local-db-guard.test.ts`

## What changed

- `/api/local-db` (dev server only; reads/overwrites `.data/bhagwati-hospital-db.json`, the whole offline hospital DB) now answers only when **all** hold:
  - TCP peer is loopback (127.0.0.1 / ::1);
  - `Host` is `localhost`, `127.0.0.1` or `[::1]` — blocks tunnels (localtunnel/localhost.run forward from loopback but keep their public Host) and DNS rebinding;
  - `Origin`, if sent, is a loopback origin;
  - header `x-bhn-local-db: 1` is present (other websites can't send it without a CORS preflight, which is never approved).
    Otherwise: `403`. POST bodies are capped at 50 MB and must be a DB-shaped JSON object.
- `server.allowedHosts: true` removed. Vite's default (localhost + IPs) applies. For a UI-only demo through a tunnel, set `BHN_DEV_ALLOWED_HOSTS=your-tunnel-host` — `/api/local-db` still refuses it, so the demo cannot read or overwrite data.
- The app and the e2e helpers send the header automatically.

## Rules for the team

- Never run `npm run dev` with real patient data, and never expose it through a tunnel. Production = the built Electron app or the cloud build with Supabase.
- `localtunnel` is still in devDependencies; remove it if nobody needs tunnel demos.
