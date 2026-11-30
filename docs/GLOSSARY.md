# GLOSSARY — shared language (use these words in code, tests and chat)

- UHID: hospital patient ID, format `BH-YY-xxxxxx`, created at registration.
- Enquiry: a lead from the website or walk-in, before UHID registration.
- OPD: outpatient visit (`appointments`), with token queue, consultation, prescription (Rx).
- IPD: inpatient admission (`ipd_admissions`). Status: requested → admitted → under_treatment → discharge_planned → discharged | cancelled.
- Ward / bed: `General` | `Private` | `ICU` + bed number; one active admission per bed.
- Pathology Nexus: lab module (`lab_orders`), 19 test worksheets, abnormal flagging, approved reports visible to patient.
- Chitra Bill Flow: billing (`invoices` + `payment_transactions`), partial/full settlement, money receipt.
- Dispense: pharmacy sale from a batch (`pharmacy_dispenses`), decrements `pharmacy_inventory.stock_quantity`, creates an invoice.
- Referral / discharge summary: clinical document in `referral_summaries` (`summary_id` unique, `draft_snapshot` JSON).
- Handoff: `/ipd` → `/referrals` navigation with search params (contract §3 in SPRINT2_PROJECT.md).
- Local mode: offline DB in localStorage (+ dev-only `/api/local-db` file). Cloud mode: Supabase. Sync: one-way local → cloud upsert.
- Staff: any role except `patient` (SQL `is_staff`). Admin: super_admin | owner | admin.
- PHI: any patient-identifying health data. Never in logs, fixtures, prompts.
