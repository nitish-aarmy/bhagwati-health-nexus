# DPDP-1 — consent, privacy notice and data rights

> **Needs legal review.** Everything here is an engineering draft to make the
> Digital Personal Data Protection Act, 2023 basics possible in the app. The
> notice text, the purposes, retention periods and the erasure scope must be
> approved by the hospital's lawyer before the pilot. Do not present this as
> legal compliance.

## What the app does now

| Area                          | Where                                                                                                   | Notes                                                                                                                                                                                                                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Privacy notice                | `/privacy` (public), linked from the home page, sign-up and every consent form                          | Version `PRIVACY_NOTICE_VERSION` in `src/lib/dpdp.ts`. `[bracketed]` items must be filled in (grievance officer, retention periods).                                                                                                                                                                            |
| Consent at the front desk     | Patients → Register patient (tick-boxes) and **Record consent** on any card showing **Consent pending** | Not mandatory, so emergency patients can still be registered.                                                                                                                                                                                                                                                   |
| Consent at portal sign-up     | Portal → Complete your profile                                                                          | Treatment consent is required there.                                                                                                                                                                                                                                                                            |
| Consent withdrawal / re-grant | Portal → **Your data & privacy**                                                                        | One-way withdrawal. History is kept, and granting again adds a new row.                                                                                                                                                                                                                                         |
| Copy of my data (access)      | Portal → **Download my data**                                                                           | JSON file holding what row-level security lets the patient read. Logged as `dpdp.self_export`.                                                                                                                                                                                                                  |
| Erasure / correction request  | Portal → Your data & privacy → Send request (staff can file for a patient through the API)              | One pending request per type.                                                                                                                                                                                                                                                                                   |
| Request handling              | Administration → **Data protection requests**                                                           | Admin only, and a note is required. **Completing an erasure:** withdraws all optional consents and clears email, alternate phone, address, emergency contact and lead source. Medical and billing records are **kept** (retention law). **Correction:** edit the record first, then mark the request completed. |

Each consent row stores the purpose, the notice version, the channel (`front_desk` or `portal`), `granted_at` and `captured_by`. Both are set by the server or engine, not the client. It also stores `withdrawn_at` and `withdrawn_by`.

## Database (cloud)

Migration `supabase/migrations/20261130150000_dpdp_consent_and_rights.sql`:

- **`patient_consents`**
  - Purposes: `treatment`, `reminders`, `referral_sharing`, `marketing`.
  - At most one active consent per patient and purpose.
  - The `patient_consents_guard` trigger stamps time and actor. It allows only withdrawal (one-way) and refuses DELETE: the rows are evidence.
  - RLS: staff with the Patients module, or the patient's own linked record.
- **`data_subject_requests`**
  - The patient (own record) or staff can insert pending requests only. The table cannot be updated through the API.
  - Resolution goes through `resolve_data_subject_request(id, status, note)`, which only admins can call.
- **Server audit:** both tables get the DATA-3 server audit trigger.
- **Account linking:** `_link_patient_to_user` (SEC-1 record merge) is redefined so that consents and open requests move from a self-registered placeholder to the real record. It used to cascade-delete them.

Tests:

- SQL: `supabase/tests/70_dpdp_consent_rights.test.sql`
- Unit: `src/test/dpdp.test.ts`
- E2E: `e2e/dpdp.spec.ts`

The offline engine (`src/integrations/supabase/client.ts`) has twins of the guard, the unique rules, resolve and merge.

## Owner / legal checklist before pilot

1. Get a lawyer to review `/privacy` (`src/routes/privacy.tsx`) and the purpose wording in `src/lib/dpdp.ts`. Fill in the grievance officer's name and contact details and the retention periods. Bump `PRIVACY_NOTICE_VERSION` whenever the text changes.
2. Confirm the erasure scope: which fields are cleared, and which records the law requires the hospital to keep.
3. Decide how consent works for children and patients who cannot consent (guardian or nominee). It is not built yet.
4. Write the breach-response runbook (report to the Data Protection Board and to affected patients) and the retention and deletion schedule.
5. Translate the notice into Hindi. The Act requires the notice in English or any Eighth Schedule language on request.
6. Apply the migration to Supabase after `20261130140000`.
7. Existing patients show **Consent pending** until the front desk records their consent at their next visit.
