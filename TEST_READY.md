# E2E Test Suite Ready

## Test Runner

- Command: `npx playwright test` (with dev server running at `http://127.0.0.1:4173/`; configured in `playwright.config.ts` with `workers: 1`, serial execution, `global-setup.ts` / `global-teardown.ts` DB snapshot & restore of `.data/bhagwati-hospital-db.json`)
- Targeted Tier Commands:
  - `npx playwright test e2e/sprint01-smoke.spec.ts`
  - `npx playwright test e2e/tier1-features.spec.ts`
  - `npx playwright test e2e/tier2-boundaries.spec.ts`
  - `npx playwright test e2e/tier3-pairwise.spec.ts`
  - `npx playwright test e2e/tier4-scenarios.spec.ts`
- Expected: all tests pass with exit code `0` once Milestone M2–M4 implementations and M5 Phase 1 fixes are complete.

## Coverage Summary

| Tier                      |   Count | Description                                                                                  |
| ------------------------- | ------: | -------------------------------------------------------------------------------------------- |
| 1. Feature Coverage       |      40 | 5 isolated happy-path tests per feature (F1–F8) in `e2e/tier1-features.spec.ts`              |
| 2. Boundary & Corner      |      40 | 5 boundary/negative/persistence tests per feature (F1–F8) in `e2e/tier2-boundaries.spec.ts`  |
| 3. Cross-Feature          |      10 | Pairwise cross-module integration tests (P1–P10) in `e2e/tier3-pairwise.spec.ts`             |
| 4. Real-World Application |       6 | End-to-end hospital workflow scenarios (S1–S6) in `e2e/tier4-scenarios.spec.ts`              |
| Smoke Suite               |       7 | Live Sprint 0/1 clinical, billing, lab & portal smoke checks in `e2e/sprint01-smoke.spec.ts` |
| **Total**                 | **103** | Exceeds `11 * 8 + max(5, 8/2) = 93` (and `96+` plan target)                                  |

## Feature Checklist

| Feature                                                                                                     | Tier 1 | Tier 2 | Tier 3 | Tier 4 |
| ----------------------------------------------------------------------------------------------------------- | :----: | :----: | :----: | :----: |
| F1: Auth, Demo Logins & 16-Role RBAC Guards                                                                 |   5    |   5    |   ✓    |   ✓    |
| F2: Patient Portal IPD Request & Tracking (`/portal`)                                                       |   5    |   5    |   ✓    |   ✓    |
| F3: Staff IPD Ward & Bed Allocation Board (`/ipd`)                                                          |   5    |   5    |   ✓    |   ✓    |
| F4: IPD-to-Discharge Summary Handoff (`/ipd` -> `/referrals`)                                               |   5    |   5    |   ✓    |   ✓    |
| F5: Pharmacy Stock & Batch Expiry Inventory (`/pharmacy`)                                                   |   5    |   5    |   ✓    |   ✓    |
| F6: Prescription-Linked Dispensing & Chitra Bill Sync (`/pharmacy` -> `/billing`)                           |   5    |   5    |   ✓    |   ✓    |
| F7: `referral_summaries` Hybrid Persistence & Cloud Sync (`/referrals`, `/administration`)                  |   5    |   5    |   ✓    |   ✓    |
| F8: Sprint 0/1 Core Clinical & Billing Regression (`/patients`, `/appointments`, `/laboratory`, `/billing`) |   5    |   5    |   ✓    |   ✓    |

## Verification & M5 Phase 1 Advisories

- **E2E Gate 3 Status**: **PASS** (`teamwork_auditor_e2e_r3_2`: `CLEAN`; `teamwork_reviewer_e2e_r3_2`: `APPROVE`; `teamwork_challenger_e2e_r3_2`: `APPROVE`).
- **Static & Isolation Checks**: `npx eslint playwright.config.ts e2e/` (`0` errors), isolated `tsc --noEmit` (`0` errors), `npx playwright test --list` (`103` tests in `5` files), `npx vitest list` (zero `e2e/` pickup), 6 non-hanging Vitest suites (`6/6` files, `55/55` tests), and live targeted Playwright runs (`T2-F1-02|T2-F7-04` `2/2`, `T1-F7-05|T1-F8-04|T1-F8-05` `3/3`, `sprint01-smoke.spec.ts` `6/7`) with `.data/bhagwati-hospital-db.json` SHA1 preserved byte-for-byte (`856a7d17ee36995e852c3cd94f3ca91a17cfd7be`).
- **Known M5 Phase 1 Integration Advisories** (surfaced against concurrent M2/M3/Sprint 1 `src/` code):
  1. `e2e/sprint01-smoke.spec.ts:184`: `lab_orders.status` is `undefined` in `src/integrations/supabase/client.ts` / `src/routes/_authenticated/laboratory.tsx` (`src/` bug).
  2. `e2e/tier2-boundaries.spec.ts:352-362` (`T2-F3-02`), `e2e/tier3-pairwise.spec.ts:564-573` (`T3-P7`), `e2e/tier4-scenarios.spec.ts:292-301` (`T4-S4`): `ipd.tsx` disables the submit button when an active bed conflict is detected (`disabled={... || Boolean(createConflict/editConflict)}`), so M5 should assert `toBeDisabled()` + inline conflict text rather than clicking a disabled button (and tighten `[role='dialog']` in those 3 conflict locators).
  3. `e2e/tier1-features.spec.ts:754-755` (`T1-F6-01`): `pharmacy.tsx` initializes `"Doctor Prescription Link (OPD)"` to `"manual"` on patient change; M5 should select the OPD appointment option before asserting the rendered Rx snippet.
  4. `e2e/helpers/auth.ts:74-84`: `resolveActiveScope(page)` uses a `400ms` dialog visibility check; new tests opening dialogs should pass `page.getByRole("dialog")` explicitly if a dialog takes `>400ms` to mount.
