# Project: Bhagwati Smart Hospital ERP — Sprint 2

## Architecture

- **Stack**: React 19 + TanStack Start / TanStack Router (file-based under `src/routes/_authenticated/`, `ssr: false` on auth-gated routes) + TanStack Query v5 + Tailwind CSS v4 (OKLCH neomorphic tokens `.neo`/`.neo-sm`/`.neo-inset`) + Vite + Electron.
- **Hybrid Persistence Spine (`src/integrations/supabase/client.ts`)**:
  - Single `supabase` ES Proxy routing either to `@supabase/supabase-js` (Cloud mode) or `localSupabaseImpl` (`localStorage["bhagwati.local.db.v1"]` mirrored to Vite dev server `/api/local-db` -> `.data/bhagwati-hospital-db.json`).
  - `syncLocalDbToSupabaseCloud()` upserts local table records into Supabase Cloud.
  - All clinical mutations record append-only `audit_logs` via `recordAudit()` (`src/lib/audit.ts`).
- **RBAC (`src/lib/roles.ts`, `src/lib/route-guards.ts`, `src/components/AppShell.tsx`)**:
  - 16 roles (`APP_ROLES`); `MODULE_ACCESS` + `canAccess(module, roles)` gate both sidebar `NAV_ITEMS` and route `beforeLoad: guardModuleAccess(module)`.
- **Module Boundaries**:
  - **M1 (DB, Sync & RBAC Spine)**: SQL schema migrations, `types.ts`, `client.ts`, `queries.ts`, `roles.ts`, `AppShell.tsx`.
  - **M2 (IPD Ward & Bed Board — US-201)**: `/ipd` route + `/portal` IPD tracking enhancements, connecting patient-portal `ipd_admissions` requests through ward/bed assignment, status lifecycle, nursing/doctor notes, and handoff to `/referrals`.
  - **M3 (Pharmacy & Expiry Inventory — US-202)**: `/pharmacy` route for batch stock management, expiry alerts, prescription-linked dispensing (linked to `appointments.prescription`), and Chitra Bill `invoices` + `payment_transactions` synchronization.
  - **M4 (Referrals & Discharge Summary Sync — R3 + Handoff Receiver)**: `/referrals` integration with `supabase.from("referral_summaries")` and `validateSearch` pre-fill from IPD handoff.
  - **E2E Track**: Independent opaque-box Playwright E2E test suite (Tiers 1–4) against live `http://127.0.0.1:4173/`.
  - **M5 (Final Milestone)**: Phase 1 (100% E2E Tiers 1–4 pass + regression/lint/typecheck/build gates) -> Phase 2 (Tier 5 white-box adversarial coverage hardening).

## Feature Inventory

Every Survey feature assigned a milestone (none unassigned).

| #   | Feature                                           | Description                                                                                                                                                                                                                                                 | Milestone | Source                                  |
| --- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | --------------------------------------- |
| 1   | Sprint 2 SQL Schema                               | Extend `ipd_admissions` (`nursing_notes`, `doctor_notes`); add `pharmacy_inventory` and `pharmacy_dispenses` tables with RLS (`is_staff`), grants, indexes, triggers                                                                                        | M1        | Spec Miner §1.2, §1.4                   |
| 2   | Supabase Types & LocalDb Engine                   | Update `types.ts` and `client.ts` (`LocalDb["tables"]`, `seedDatabase`, `normalizeDb`, `tableDefaults`, `attachPatientRefs`)                                                                                                                                | M1        | Explorer §1.3                           |
| 3   | Upsert Conflict & Cloud Sync (`R3`)               | Support `onConflict: "summary_id"` (and unique keys) in `LocalQueryBuilder.executeUpsert`; include `referral_summaries`, `pharmacy_inventory`, `pharmacy_dispenses` in `syncLocalDbToSupabaseCloud()`                                                       | M1        | Spec Miner §1.3, Explorer §1.3          |
| 4   | Queries, RBAC & Navigation                        | Add `ipdAdmissionsQuery`, `pharmacyInventoryQuery`, `pharmacyDispensesQuery`, `referralSummariesQuery`; add `"ipd"` and `"pharmacy"` to `ModuleKey`, `MODULE_ACCESS`, and `NAV_ITEMS`                                                                       | M1        | Explorer §1.2                           |
| 5   | Staff IPD Ward & Bed Allocation (`/ipd`)          | Admit patient-portal `requested` IPD admissions or create direct admissions; assign Ward (`General`, `Private`, `ICU`) and Bed Number with active-bed conflict check                                                                                        | M2        | ORIGINAL_REQUEST R1, Spec Miner §1.4    |
| 6   | IPD Status, Notes & Portal Tracking               | Track `ipd_admission_status` (`requested` -> `admitted` -> `under_treatment` -> `discharge_planned` -> `discharged` / `cancelled`), save `attending_doctor`, `nursing_notes`, `doctor_notes`, `discharged_at`, audit logs, and show bed/doctor in `/portal` | M2        | ORIGINAL_REQUEST R1, Explorer §1.4      |
| 7   | IPD-to-Discharge Summary Handoff                  | One-click handoff from `/ipd` navigating to `/referrals` with patient & admission search params                                                                                                                                                             | M2 / M4   | ORIGINAL_REQUEST R1, Explorer §1.4      |
| 8   | Pharmacy Batch Stock CRUD (`/pharmacy`)           | Create/update medicines with batch numbers, stock quantity, expiry date, unit price/MRP, reorder threshold, category/manufacturer                                                                                                                           | M3        | ORIGINAL_REQUEST R2, Spec Miner §1.4    |
| 9   | Pharmacy Expiry Alerts                            | Flag expired batches (`expiry_date < today`) and expiring-soon batches (within 30 days) with clear UI badges/filters                                                                                                                                        | M3        | ORIGINAL_REQUEST R2, Spec Miner §1.4    |
| 10  | Prescription-Linked Dispensing                    | Link dispensing to patient & doctor prescription (`appointments.prescription` or manual Rx), decrement batch stock atomically, guard against expired/insufficient stock                                                                                     | M3        | ORIGINAL_REQUEST R2, Explorer §1.4      |
| 11  | Chitra Bill Invoice Synchronization               | Create/sync `invoices` row (`items: InvoiceLineItem[]`, `subtotal`, `discount`, `total`, `paid_amount`, `status`) + `payment_transactions` if paid, link `invoice_id`/`invoice_number` to dispense, support receipt print                                   | M3        | ORIGINAL_REQUEST R2, Explorer §1.4      |
| 12  | `referral_summaries` Persistence & Search Prefill | Wire `/referrals` save/load/queue to `supabase.from("referral_summaries")` (preserving `useReferralDraft` & queue exports) and accept URL search params (`validateSearch`) from IPD handoff                                                                 | M4        | ORIGINAL_REQUEST R3, Explorer §1.3      |
| 13  | Opaque-Box E2E Suite (Tiers 1–4)                  | Requirement-driven Playwright E2E suite covering Sprint 2 features + Sprint 0/1 regression (`TEST_INFRA.md` -> `TEST_READY.md`)                                                                                                                             | E2E       | Project Pattern Dual Track              |
| 14  | Final Milestone (E2E Pass + Lint/Build + Tier 5)  | Pass 100% E2E Tiers 1–4, resolve lint/typecheck/build gates, and execute Tier 5 white-box adversarial coverage hardening                                                                                                                                    | M5        | ORIGINAL_REQUEST Gates, Project Pattern |

## Milestones

| #   | Name                                                   | Scope                                                                                                                                                                                                                          | Dependencies        | Status                                                                                    |
| --- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------- | ----------------------------------------------------------------------------------------- |
| M1  | Hybrid DB Schema, Cloud Sync & RBAC Spine              | SQL migration (`ipd_admissions` notes + `pharmacy_inventory` + `pharmacy_dispenses`), `types.ts`, `client.ts`, `queries.ts`, `roles.ts`, `AppShell.tsx`, DB/sync unit tests                                                    | none                | DONE (Gate 3 PASS, conv: f1df26cd-b965-4ac4-a4c7-9c52e3f8c2ed)                            |
| M2  | Staff IPD Ward & Bed Allocation Board (`US-201`)       | `/ipd` route (admit requests, Ward `General`/`Private`/`ICU`, Bed assignment, status transitions, `nursing_notes`/`doctor_notes`, handoff link to `/referrals`), `/portal` IPD tracking display, IPD tests                     | M1                  | DONE (Gate 1 PASS, conv: c9b52c1c-1bf4-4560-b5b6-e8eefbbd00ff)                            |
| M3  | Pharmacy & Medicine Expiry Inventory Module (`US-202`) | `/pharmacy` route (batch stock CRUD, expiry alerts, prescription-linked dispensing decrementing stock, Chitra Bill `invoices`/`payment_transactions` sync & receipt print), pharmacy tests                                     | M1                  | DONE (Gate 2 PASS, conv: d3e9922c-ba58-49a6-8db2-10aa5b7da06f)                            |
| M4  | Referrals DB Sync (`R3`) & IPD Handoff Receiver        | Wire `/referrals` to `supabase.from("referral_summaries")` + add `validateSearch` handoff pre-fill (`patientId`, `admissionId`, `admittedAt`, `dischargedAt`, `doctorName`, `ward`, `bedNumber`), referrals sync/handoff tests | M1                  | DONE                                                                                      |
| E2E | E2E Testing Track (Opaque-Box Tiers 1–4)               | `TEST_INFRA.md`, Playwright E2E harness & Tiers 1–4 tests against `http://127.0.0.1:4173/`, `TEST_READY.md`                                                                                                                    | none                | DONE (Gate 3 PASS, `TEST_READY.md` published, conv: 1edc1dba-62f2-4690-8fb2-c129b78a70a0) |
| M5  | Final Milestone (E2E Pass, Gates & Tier 5)             | Phase 1: Tiers 1–4 E2E pass + lint/typecheck/build gates; Phase 2: Tier 5 white-box adversarial hardening                                                                                                                      | M1, M2, M3, M4, E2E | PLANNED                                                                                   |

## Interface Contracts

### 1. Database Tables & Columns (M1 <-> M2, M3, M4)

- **`ipd_admissions` (extended)**:
  - Existing columns: `id`, `patient_id`, `appointment_id`, `admission_status` (`'requested' | 'admitted' | 'under_treatment' | 'discharge_planned' | 'discharged' | 'cancelled'`), `ward` (`string | null`), `bed_number` (`string | null`), `admitted_at`, `discharged_at`, `attending_doctor`, `notes`, `created_by`, `created_at`, `updated_at`.
  - New additive columns (nullable `TEXT`): `nursing_notes: string | null`, `doctor_notes: string | null`.
  - Canonical Ward values in Staff UI: `"General" | "Private" | "ICU"` (UI normalizes legacy case like `"PRIVATE"` when displaying/editing).
- **`pharmacy_inventory` (new)**:
  - `id: UUID PK`
  - `medicine_name: TEXT NOT NULL`
  - `generic_name: TEXT | null`
  - `category: TEXT | null`
  - `manufacturer: TEXT | null`
  - `batch_number: TEXT NOT NULL`
  - `expiry_date: DATE/TEXT NOT NULL` (YYYY-MM-DD)
  - `stock_quantity: INTEGER NOT NULL DEFAULT 0`
  - `reorder_level: INTEGER NOT NULL DEFAULT 10`
  - `unit_price: NUMERIC(12,2) NOT NULL DEFAULT 0`
  - `gst_percent: NUMERIC(5,2) NOT NULL DEFAULT 0`
  - `notes: TEXT | null`
  - `created_by: UUID | null`, `created_at: TIMESTAMPTZ`, `updated_at: TIMESTAMPTZ`
  - Unique/index on `(medicine_name, batch_number)` or `batch_number` indexed cleanly.
- **`pharmacy_dispenses` (new)**:
  - `id: UUID PK`
  - `patient_id: UUID NOT NULL REFERENCES patients(id)`
  - `appointment_id: UUID | null REFERENCES appointments(id)`
  - `inventory_id: UUID NOT NULL REFERENCES pharmacy_inventory(id)`
  - `medicine_name: TEXT NOT NULL`
  - `batch_number: TEXT NOT NULL`
  - `quantity: INTEGER NOT NULL`
  - `unit_price: NUMERIC(12,2) NOT NULL`
  - `total_amount: NUMERIC(12,2) NOT NULL`
  - `prescription_ref: TEXT | null` (doctor name / Rx snippet / appointment ref)
  - `dispensed_by: UUID | null`
  - `invoice_id: UUID | null REFERENCES invoices(id)`
  - `invoice_number: TEXT | null`
  - `notes: TEXT | null`
  - `dispensed_at: TIMESTAMPTZ NOT NULL DEFAULT now()`
  - `created_at: TIMESTAMPTZ`, `updated_at: TIMESTAMPTZ`
- **`referral_summaries` (existing, now wired in M1 + M4)**:
  - `id`, `summary_id` (unique), `patient_id`, `patient_name`, `summary_mode`, `status`, `draft_snapshot` (`JSONB`), `created_by`, `created_at`, `updated_at`.
  - `LocalQueryBuilder.executeUpsert` deduplicates on `onConflict` columns including `"summary_id"` (and `syncLocalDbToSupabaseCloud` includes `"referral_summaries"`, `"pharmacy_inventory"`, `"pharmacy_dispenses"`).

### 2. RBAC & Routes (M1 <-> M2, M3)

- `ModuleKey` additions in `src/lib/roles.ts`:
  - `"ipd"`: allowed roles `["super_admin", "owner", "admin", "doctor", "nurse", "receptionist"]` -> route `/ipd`
  - `"pharmacy"`: allowed roles `["super_admin", "owner", "admin", "pharmacist", "doctor", "billing", "accountant"]` -> route `/pharmacy`
- `NAV_ITEMS` in `src/components/AppShell.tsx`: adds `"IPD Ward & Beds"` (`/ipd`) and `"Pharmacy"` (`/pharmacy`).

### 3. IPD -> Discharge Summary Handoff Contract (M2 <-> M4)

- Route `/referrals` accepts optional URL search parameters (`validateSearch`):
  ```ts
  export type ReferralSearchParams = {
    patientId?: string;
    admissionId?: string;
    mode?: "discharge_summary" | "referral_summary";
    admittedAt?: string;
    dischargedAt?: string;
    doctorName?: string;
    ward?: string;
    bedNumber?: string;
  };
  ```
- When `/ipd` initiates handoff for an admission, it navigates to `/referrals` with `search: { patientId, admissionId, mode: "discharge_summary", admittedAt, dischargedAt, doctorName, ward, bedNumber }`.
- `/referrals` reads these search params, selects `patientId`, sets `summaryMode` to `"discharge_summary"`, and pre-populates `admissionDate`, `dischargeDate`, `doctorName` (and ward/bed note if applicable) in `ReferralDraft` without overwriting an already-customized saved draft unless empty or matching handoff.

### 4. Pharmacy -> Chitra Bill Contract (M3 <-> `invoices` / `billing.tsx`)

- On dispensing, `/pharmacy` inserts into `pharmacy_dispenses`, decrements `pharmacy_inventory.stock_quantity`, and inserts into `invoices`:
  - `patient_id`, `items: [{ description: "${medicine_name} (Batch ${batch_number}) x ${quantity}", amount: total_amount }]`, `subtotal`, `discount`, `tax: 0`, `total`, `paid_amount`, `payment_mode`, `status` (`"paid"` | `"partial"` | `"unpaid"`), `notes: "Pharmacy Dispense (${prescription_ref || 'Direct'})"`.
  - If `paid_amount > 0`, also inserts `payment_transactions` (`transaction_type: "payment"`, `amount: paid_amount`, `payment_mode`, `balance_after: Math.max(0, total - paid_amount)`).
  - Updates `pharmacy_dispenses` row with `invoice_id` and `invoice_number` (or creates invoice first so `invoice_id`/`invoice_number` are stored atomically on dispense).

## Code Layout

- `supabase/migrations/` — Postgres schema migrations (M1)
- `src/integrations/supabase/` — `types.ts`, `client.ts` (M1)
- `src/lib/` — `queries.ts`, `roles.ts`, `route-guards.ts`, `audit.ts`, `print-documents.ts` (M1, shared)
- `src/components/` — `AppShell.tsx`, `PatientShell.tsx`, `StatCard.tsx`, `ui/*` (M1)
- `src/routes/_authenticated/` — `ipd.tsx` (M2), `portal.tsx` (M2), `pharmacy.tsx` (M3), `referrals.tsx` (M4)
- `src/features/referral-summary/` — `types.ts`, `useReferralDraft.ts`, `print.ts`, etc. (M4)
- `src/test/` — Vitest unit/integration tests (`*.test.ts` / `*.test.tsx`) (M1–M4)
- `e2e/` & `playwright.config.ts` — Playwright E2E test suite (E2E Track)
