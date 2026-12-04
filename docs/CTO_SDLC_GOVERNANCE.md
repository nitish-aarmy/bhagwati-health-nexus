# Bhagwati Smart Hospital ERP — Engineering Organization & Agile SDLC Governance

> **CTO Directive:** No feature is coded in isolation. Every epic flows through our 10-role engineering organization with explicit requirements, architecture sign-off, clinical UX review, RBAC security verification, and automated QA gates.

---

## 1. Active Engineering Organization Roster (Subagent Pod)

| Role                      | Agent Handle       | Core Accountability                                                                 | Gate Owned                          |
| :------------------------ | :----------------- | :---------------------------------------------------------------------------------- | :---------------------------------- |
| **CTO**                   | `coordinator`      | Technical vision, final architecture & release sign-off                             | Executive Release Gate              |
| **Product Manager (PM)**  | `product-manager`  | Roadmap, KPIs, cross-app synergy (ERP + Pathology Nexus + Chitra Bill Flow)         | Roadmap Alignment Gate              |
| **Product Owner (PO)**    | `product-owner`    | Backlog prioritization, User Stories, Gherkin Acceptance Criteria                   | Definition of Ready (DoR)           |
| **Business Analyst (BA)** | `business-analyst` | Daltonganj hospital workflow mapping across 16 roles & gap analysis                 | Domain Completeness Gate            |
| **System Architect**      | `architect`        | Supabase Postgres schema, RLS policies, hybrid offline-first sync, Electron runtime | Architecture & Data Integrity Gate  |
| **UI/UX Designer**        | `ui-ux-designer`   | Neomorphic UI system, fast clinical forms, A4 printable prescriptions/lab/bills     | Clinical UX & Print Ergonomics Gate |
| **Scrum Master**          | `scrum-master`     | Sprint planning, velocity tracking, blocker removal, DoR/DoD enforcement            | Sprint Ceremony & Velocity Gate     |
| **Team Lead**             | `team-lead`        | Code review, SOLID/TypeScript strictness, OWASP security, RBAC enforcement          | Code Review & Security Gate         |
| **Senior Developer**      | `developer`        | Full-stack implementation (React 19, TanStack Start, Supabase, Electron)            | Feature Implementation              |
| **QA Lead**               | `qa-lead`          | Master Test Plan, 16-role RBAC test matrix, billing/clinical accuracy audit         | QA Sign-Off Gate                    |
| **QA Tester**             | `tester`           | Vitest unit/integration tests, E2E flow execution, regression testing               | Automated Test Execution Gate       |

---

## 2. Business Analyst & PO Gap Analysis (README Specification vs. Current Codebase)

Our BA and PO audited the 767-line master specification in `README.md` against the current repository:

| Hospital Module                     | Spec Requirement (`README.md`)                                                                   | Current Status in Code                                                                                                 | Sprint Priority     |
| :---------------------------------- | :----------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------- | :------------------ |
| **1. Core Data & Auth Spine**       | Multi-role login (16 roles), mobile OTP, Supabase + offline resilience, audit trail              | **Done (v1):** Hybrid Supabase Cloud + Server Disk (`/api/local-db`) + Encrypted Backups + 16-role RBAC                | **Completed**       |
| **2. Reception & Enquiries**        | Website/walk-in enquiry, 1-click UHID registration (`BH-YY-xxxxxx`), token queue                 | **Done (v1):** Public `/enquiry`, staff `/enquiries` with 1-click **Register UHID**, `/patients`, `/appointments`      | **Completed**       |
| **3. Laboratory & Pathology Nexus** | Sample collection, barcode, 19 pathology test worksheets, abnormal detection, print report       | **Done (v1):** Integrated 19 `TEST_CATEGORIES` parameter worksheets, abnormal flagging, A4 print report                | **Completed**       |
| **4. Chitra Bill Flow & Accounts**  | Auto-invoicing from Lab/OPD, partial/full settlement, payment ledger, daily cashbook             | **Partial:** Lab -> Invoice auto-link & payment ledger work; needs multi-item Chitra Bill builder & printable receipt  | **Sprint 1 (Next)** |
| **5. Doctor OPD / Clinical EMR**    | Today's queue, vitals, diagnosis, prescription builder, lab recommendation, voice/clinical notes | **Gap:** `/appointments` only changes status; doctors lack a dedicated **OPD Consultation & Prescription** drawer/view | **Sprint 1 (Next)** |
| **6. Pharmacy & Inventory**         | Medicine sales, stock inventory, batch expiry alerts, purchase/returns, prescription link        | **Gap:** Not yet in `/routes/_authenticated/`; needs `/pharmacy` module & `pharmacy_inventory` table                   | **Sprint 2**        |
| **7. IPD Ward & Bed Management**    | Patient portal can request IPD, but staff lack an **IPD Admissions & Bed Allocation** board      | **Gap:** Staff UI needed to assign Ward/Bed, track nursing notes, and trigger Discharge Summary                        | **Sprint 2**        |
| **8. Referral & Discharge Summary** | Rich clinical summary builder, medicine library, print/PDF generation                            | **Done (v1):** Full 2,700-line module in `/referrals`; needs cloud sync to `referral_summaries` table                  | **Sprint 2**        |
| **9. CRM, Calling & Follow-ups**    | Click-to-call masking, call outcome logging, medicine/revisit/birthday reminders                 | **Done (v1):** `/followups`, `/calls`, `/crm` operational with audit trail                                             | **Completed**       |
| **10. Patient Self-Service Portal** | Mobile login, OPD/IPD booking, approved lab report download, bills & payment ledger              | **Done (v1):** `/portal` operational; add 1-click printable lab report & invoice receipt download                      | **Sprint 1 (Next)** |

---

## 3. Scrum Master's Sprint Execution Plan

### Sprint 1 — Clinical OPD Consultation, Printable Chitra Bill Receipts & Patient Portal Downloads

- **US-101 (Doctor EMR):** As a Doctor in `/appointments`, I can open a patient consultation drawer to record Diagnosis, Clinical Notes, Prescriptions, and order Pathology tests in one flow.
- **US-102 (Chitra Bill Flow & Printable Receipt):** As a Billing Executive in `/billing`, I can add multi-line bill items (OPD Fee, Bed Charge, Lab Tests, Pharmacy), apply discounts/insurance, and print an official **Bhagwati Hospital Money Receipt / Tax Invoice**.
- **US-103 (Patient Portal Report & Receipt Print):** As a Patient in `/portal`, I can view and print/download my approved Pathology Reports and Payment Receipts directly.

### Sprint 2 — Pharmacy Inventory Module & Staff IPD Ward/Bed Management

- **US-201 (Pharmacy & Expiry Tracker):** Dedicated `/pharmacy` route for medicine stock, batch numbers, expiry alerts, and dispensing linked to doctor prescriptions.
- **US-202 (Staff IPD Census & Bed Board):** Staff view to approve patient IPD requests, allocate Ward & Bed numbers, and launch Discharge Summary on discharge.
