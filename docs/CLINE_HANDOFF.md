# Cline Handoff — Bhagwati Smart Hospital ERP (Sprint 2)

Two prompts are below:

- **Prompt A:** the main handoff. Paste it as the first message in a new Cline chat.
- **Prompt B:** the original `/teamwork` prompt, kept for reference.

---

## Prompt A — Cline Handoff (paste this)

```text
You are taking over development of the Bhagwati Smart Hospital ERP. Act as the senior developer. Work in small, verifiable steps.

PROJECT
- Path: /Users/rajnish/Desktop/Work/bhagwati-health-nexus
- Stack: React 19 + TanStack Start/Router (file routes in src/routes/_authenticated/, ssr:false on auth routes) + TanStack Query v5 + Tailwind v4 (neomorphic .neo / .neo-sm / .neo-inset) + Vite + Electron.
- Persistence: src/integrations/supabase/client.ts exports one `supabase` proxy. It routes to Supabase Cloud or to a local DB (localStorage "bhagwati.local.db.v1", mirrored to /api/local-db -> .data/bhagwati-hospital-db.json). syncLocalDbToSupabaseCloud() upserts local -> cloud.
- RBAC: 16 roles in src/lib/roles.ts (MODULE_ACCESS, canAccess). Routes are guarded with beforeLoad: guardModuleAccess(module). The sidebar is NAV_ITEMS in src/components/AppShell.tsx.
- Audit: every clinical mutation calls recordAudit() (src/lib/audit.ts).
- Dev server: npm run dev -> http://127.0.0.1:4173/

READ FIRST (only these, then the files your task needs):
1. docs/SPRINT2_PROJECT.md   (architecture, milestones, interface contracts: the source of truth)
2. docs/CTO_SDLC_GOVERNANCE.md (backlog, roles, sprint plan)
3. AGENTS.md (Lovable sync rules)
4. TEST_READY.md (E2E harness)
Do not read node_modules, lockfiles, dist-electron, .data, or build output.

CURRENT STATUS (Sprint 2)
- M1 DB schema, cloud sync & RBAC spine: DONE
- M2 /ipd Ward & Bed Board (US-201): DONE
- M3 /pharmacy Inventory, expiry & dispensing + Chitra Bill sync (US-202): DONE
- E2E Playwright suite, Tiers 1-4 (e2e/): DONE
- M4 /referrals <-> referral_summaries DB sync + IPD handoff receiver: IN PROGRESS  <-- START HERE
- M5 final gates (100% E2E pass, lint, typecheck, build, then Tier 5 hardening): PLANNED

YOUR TASKS, IN ORDER
1. Safety first. The working tree has about 45 uncommitted changes on `main`, and the repo is connected to Lovable. Before you edit anything, create a feature branch (`git checkout -b sprint2-m4-m5`) and commit the current work there. Never force-push, rebase, amend, or squash pushed commits, and never push to main.
2. Finish M4 using the contract in SPRINT2_PROJECT.md §3:
   - /referrals has validateSearch with ReferralSearchParams { patientId, admissionId, mode, admittedAt, dischargedAt, doctorName, ward, bedNumber }.
   - It pre-fills the ReferralDraft without overwriting a customised saved draft.
   - Save, load, and the queue use supabase.from("referral_summaries") with upsert onConflict "summary_id". Keep the useReferralDraft and queue exports.
   - Check src/features/referral-summary/handoff.ts and src/test/sprint2-referrals.test.ts. Extend them; don't duplicate them.
3. M5 Phase 1, gates. All of these must pass:
   - npx vitest run
   - npx tsc --noEmit
   - npm run lint
   - npm run build
   - npx playwright test   (with the dev server running on :4173)
   Fix failures at the root cause. Do not delete or weaken tests to get them to pass.
4. M5 Phase 2: add white-box tests for edge cases:
   - bed double-booking
   - dispensing an expired batch or more than the available stock
   - invoice and payment math
   - RBAC denial for every role on /ipd and /pharmacy
   - upsert dedup and cloud sync

RULES
- Plan first: list the files you will change, then edit. One milestone per chat.
- Make additive changes only. Keep the interface contracts in SPRINT2_PROJECT.md stable.
- Strict TypeScript. No `any` without a comment explaining why.
- Every new route needs a RBAC guard, a NAV_ITEMS entry if it should appear in the sidebar, and audit logging.
- Never commit secrets or .env files. Only .env.example is allowed.
- Do not deploy, merge to main, or run electron:build/installer unless asked.
- After each milestone, update the Status column in docs/SPRINT2_PROJECT.md and report: files changed, commands run, pass/fail counts.

DEFINITION OF DONE
M4 and M5 are marked DONE in SPRINT2_PROJECT.md, all five gate commands are green, and everything is committed on the feature branch, ready for review.
```

---

## Prompt B — Original `/teamwork` prompt (reference)

This prompt was used to launch the multi-agent "Sprint 2 Hospital ERP Team" run. That run stopped when the account hit its usage quota.

```text
start working

Earlier conversation context (quoted):
> Project path: `/Users/rajnish/Desktop/Work/bhagwati-health-nexus` (running dev server on `http://127.0.0.1:4173/`, governance & backlog in `/Users/rajnish/Desktop/Work/bhagwati-health-nexus/docs/CTO_SDLC_GOVERNANCE.md`).
>
> "Foundation & Sprint 0 (Completed & Verified — 34/34 Tests Passing):
> - Hybrid Supabase Cloud + Server-Persisted Disk Database (`/api/local-db` -> `.data/bhagwati-hospital-db.json`) + AES-GCM encrypted backups.
> - Enquiries & Reception: Public `/enquiry`, staff `/enquiries` with 1-click Register UHID, `/patients` registry, and `/appointments` token queue.
> - Pathology Nexus + Chitra Bill Flow v1: 19 clinical pathology parameter worksheets in `src/routes/_authenticated/laboratory.tsx` with auto-abnormal detection, formatted A4 Pathology Report printing, and automatic linked invoice creation."
>
> "Sprint 1 is complete, verified, and live at http://127.0.0.1:4173/ (35/35 automated tests across 4 test suites passing):
> - US-101: Doctor OPD Consultation, Prescription Builder & Printable Rx (`src/routes/_authenticated/appointments.tsx`)
> - US-102: Chitra Bill Flow Multi-Item Builder & Printable Money Receipt (`src/routes/_authenticated/billing.tsx` & `src/lib/print-documents.ts`)
> - US-103: Patient Self-Service Portal Report & Receipt Printing (`src/routes/_authenticated/portal.tsx`)"
>
> "Next on our roadmap in `docs/CTO_SDLC_GOVERNANCE.md` is Sprint 2:
> - US-201: Staff IPD Ward & Bed Allocation Board (admit IPD requests from patient portal, assign Ward (`General / Private / ICU`) & Bed Number, track inpatient status, nursing/attending doctor notes, and hand off to Discharge Summary).
> - US-202: Pharmacy & Medicine Expiry Inventory Module (`/pharmacy` route with stock levels, batch expiry alerts, prescription-linked dispensing, and Chitra Bill invoice sync) + cloud/database sync for `referral_summaries`."
```
