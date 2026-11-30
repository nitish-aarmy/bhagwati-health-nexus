# LAUNCH_BACKLOG — single prioritized list (status lives here)

P0 = blocks a real-patient pilot. Effort = rough estimate for 1 dev + AI agent.

| ID | P | Item | Effort | Status |
|---|---|---|---|---|
| SEC-1 | P0 | Patient signup claims any mobile without OTP; `handle_new_user()` links to an existing patient by that mobile (and an all-non-digit mobile matches the oldest patient). Verify phone before linking (Supabase phone OTP or server-side Fast2SMS verify). Draft fix in `supabase/migrations/*_fix_signup_patient_linking.sql`. | 2–3 d | DONE on branch cto-setup — see docs/runbooks/SEC-1_patient_account_linking.md; owner must apply migration + review old links |
| SEC-2 | P0 | Password reset OTP is generated and checked in the browser (local DB) and shown in a toast when SMS fails; no cloud-mode reset. Move to server-side OTP (Supabase Auth phone or an edge function). | 2 d | DONE on branch cto-setup — see docs/runbooks/SEC-2_password_reset.md; owner applies migration, deploys edge function, sets SMS secrets |
| SEC-3 | P0 | Stop tracking `.env` (`git rm --cached .env`); keep `.env.example`. Rotate keys if a non-publishable key was ever committed (check history). | 0.5 d | TODO |
| SEC-4 | P0 | Dev server: `/api/local-db` GET/POST is unauthenticated and `allowedHosts: true` + `localtunnel` dep → anyone with a tunnel URL can read/overwrite the whole DB. Remove tunnel use with real data; bind only to 127.0.0.1; never run real data in dev mode. | 0.5 d | TODO |
| SEC-5 | P0 | RLS is staff-wide (`is_staff` = any non-patient role): telecaller/marketing can read lab results, prescriptions, invoices via the API. Add per-module RLS mirroring `MODULE_ACCESS`. | 3–4 d | DONE on branch cto-setup — see docs/runbooks/SEC-5_role_based_rls.md; owner applies migration + checks staff roles |
| SEC-6 | P1 | Local mode stores passwords in plaintext in localStorage and has a hardcoded admin password fallback. Restrict local mode to demo/offline-dev only or hash + remove fallback. | 1 d | TODO |
| DATA-1 | P0 | Decide source of truth for production: cloud (recommended) vs local. Sync is one-way upsert with no conflict handling. | 1 d decision | TODO |
| DATA-2 | P1 | Pharmacy dispense + invoice + payment are separate client calls (only stock uses optimistic check). Move to one Postgres RPC/transaction. Same for bed allocation (add partial unique index on active bed). | 3 d | TODO |
| DATA-3 | P1 | Audit is client-side and best-effort; add DB triggers for clinical/billing tables. | 2 d | TODO |
| QA-1 | P0 | Gates red: lint 865 errors (854 prettier auto-fix), `tsc --noEmit` 217 errors (strict root config). Fix and keep green. | 2–3 d | TODO |
| QA-2 | P1 | `runtime-paths.test.ts` depends on a prior `npm run build` (fails on clean checkout). | 0.5 d | TODO |
| QA-3 | P1 | M5: E2E tiers 1–4 green + known advisories in TEST_READY.md (lab_orders.status bug, IPD conflict asserts, pharmacy Rx select). | 3–5 d | TODO |
| CI-1 | P0 | No CI. Add `.github/workflows/ci.yml` (vitest, tsc, lint, build; E2E in local mode). | 1 d | TODO |
| DPDP-1 | P1 | Consent notice + privacy policy at signup/registration; purpose limitation; data-principal rights (access, correction, erasure); retention policy; breach runbook (Board report within 72 h). Most DPDP Rules apply from 13 May 2027. | 4–5 d + legal | TODO |
| REL-1 | P1 | Electron 26 is end-of-life; upgrade. Windows build unsigned (`signAndEditExecutable: false`) and ships `src/` inside the package. Add code signing + auto-update. | 3–4 d | TODO |
| REL-2 | P1 | Web deploy target + monitoring (error tracking, uptime), Supabase backups/PITR, region choice for Indian health data. | 2 d | TODO |
| ARCH-1 | P2 | Split god files (`referrals.tsx` 3.8k, `pharmacy.tsx` 2.1k, `client.ts` 1.6k); remove dead `src/pages/*`; single lockfile (bun.lock out of sync — `bun install --frozen-lockfile` fails). | ongoing | TODO |
| FEAT | — | Feature freeze until P0s are DONE, then pilot UAT at one hospital. | — | — |
