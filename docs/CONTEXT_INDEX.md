# CONTEXT_INDEX — read this first, then open only what your task needs

Line counts as of branch `sprint2-m4-m5` (29 Nov 2026). Files marked BIG: grep + line ranges only.

## By task → files

| Task                            | Open these (in order)                                                                                                                                            |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Any task                        | this file, `docs/LAUNCH_BACKLOG.md` (find the item)                                                                                                              |
| Domain words                    | `docs/GLOSSARY.md`                                                                                                                                               |
| Architecture / domain folders   | `docs/architecture/README.md`, ADRs there; UI data calls go through `src/domains/<domain>/api` (pharmacy/ipd/referrals pages live in `src/domains/*/components`) |
| Schema / RLS                    | latest file in `supabase/migrations/`, then grep `src/integrations/supabase/types.ts` (BIG, 1.1k)                                                                |
| Data access / local vs cloud    | grep `src/integrations/supabase/client.ts` (BIG, 2.5k): `getSupabaseConnectionConfig`, `LocalQueryBuilder`, `syncLocalDbToSupabaseCloud`                         |
| Queries                         | `src/lib/queries.ts` (192)                                                                                                                                       |
| Roles / route guard             | `src/lib/roles.ts` (114), `src/lib/route-guards.ts` (28), `src/components/AppShell.tsx` (194)                                                                    |
| Audit                           | `src/lib/audit.ts` (39)                                                                                                                                          |
| Auth / signup / OTP             | `src/routes/auth.tsx` (478), `src/lib/sms-otp.ts` (121), `src/server.ts`                                                                                         |
| Patient account linking (SEC-1) | `docs/runbooks/SEC-1_patient_account_linking.md`, `src/lib/patient-account-link.ts`, `src/lib/mobile.ts`                                                         |
| Role-based RLS (SEC-5)          | `docs/runbooks/SEC-5_role_based_rls.md`, `supabase/migrations/20261130100000_role_based_rls.sql`, `src/lib/roles.ts`                                             |
| Password reset (SEC-2)          | `docs/runbooks/SEC-2_password_reset.md`, `supabase/functions/password-reset/`, `src/lib/password-reset.ts`                                                       |
| Dev server hardening (SEC-4)    | `docs/runbooks/SEC-4_dev_server.md`, `src/lib/dev-local-db-guard.ts`, `vite.config.ts`                                                                           |
| Reception / patients            | `src/routes/enquiry.tsx` (159), `_authenticated/enquiries.tsx` (161), `patients.tsx` (221)                                                                       |
| OPD / prescriptions             | `_authenticated/appointments.tsx` (542)                                                                                                                          |
| Laboratory                      | `_authenticated/laboratory.tsx` (677)                                                                                                                            |
| Billing / receipts              | `_authenticated/billing.tsx` (453), `src/lib/print-documents.ts` (311)                                                                                           |
| Pharmacy                        | `_authenticated/pharmacy.tsx` (BIG, 2.1k)                                                                                                                        |
| IPD wards / beds                | `_authenticated/ipd.tsx` (BIG, 1.1k)                                                                                                                             |
| Referral / discharge summary    | `src/features/referral-summary/*` first; `_authenticated/referrals.tsx` (BIG, 3.8k) by range                                                                     |
| CRM / calls / follow-ups        | `crm.tsx` (263), `calls.tsx` (166), `followups.tsx` (198)                                                                                                        |
| Patient portal                  | `_authenticated/portal.tsx` (592), `src/components/PatientShell.tsx`                                                                                             |
| Admin / backup / sync           | `_authenticated/administration.tsx` (449), `src/lib/local-backup.ts` (148)                                                                                       |
| Electron                        | `electron/main.cjs` (451), `electron/runtime-paths.cjs`, `scripts/prepare-electron-output.mjs`                                                                   |
| Unit tests                      | `src/test/<area>.test.ts` (sprint2-*, supabase-client, runtime-paths)                                                                                            |
| E2E                             | `TEST_READY.md`, then one `e2e/tier*.spec.ts`                                                                                                                    |

## Never read

`node_modules`, lockfiles, `dist*`, `.output`, `.data`, `release*`, `src/routeTree.gen.ts`, `src/components/ui/*`.
Likely dead code (verify before use): `src/pages/*` (not imported by any route).

## Long docs (open only the section you need)

`README.md` (767 lines; mostly an old spec), `docs/SPRINT2_PROJECT.md` (contracts §1–4), `docs/CTO_SDLC_GOVERNANCE.md` (history).
