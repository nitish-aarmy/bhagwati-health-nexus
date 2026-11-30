# SEC-1 — Patient account linking (runbook)

## What changed

- Signup never links a login to an existing hospital record. A valid mobile only creates the user's own empty "Self-registered" record. Empty or digit-less mobiles create nothing.
- Linking happens only by:
  1. Front desk (admin roles or receptionist): `/patients` → patient card → "Link portal account" → find by mobile → tick "I checked this patient's photo ID in person" → Link. SQL: `staff_link_patient_account()`. This also activates mobile-alias logins (`m<mobile>@patient.local`), so it works whether "Confirm email" is on or off.
  2. Patient self-claim with an SMS-verified phone (optional): portal → "Send OTP" → "Verify and link". SQL: `claim_my_patient_record()`. Needs Supabase Phone auth (below) and `VITE_PATIENT_PHONE_OTP=true`.
- Admin can undo a wrong link: `select staff_unlink_patient_account('<patient uuid>');` (SQL editor or future UI).
- Every link and unlink writes `audit_logs` (`patient.account_linked` / `patient.account_unlinked`).

## Owner steps in the Supabase dashboard (production project)

1. Apply the migration `supabase/migrations/20261130090000_secure_patient_account_linking.sql` on a staging copy first, test the front-desk flow, then on production.
2. Authentication → Sign In / Providers → Email → "Confirm email": either setting works now.
   - Off: patients land in the portal immediately with an empty record; history shows after the front desk links them.
   - On: patients can sign in only after the front desk links them (that also confirms the alias email).
3. Optional OTP self-claim: Authentication → Providers → Phone → enable, configure an SMS provider (Twilio, MessageBird, Vonage, Textlocal) or a "Send SMS" auth hook that calls Fast2SMS. Then set `VITE_PATIENT_PHONE_OTP=true` in the app build. Without this, the OTP panel stays hidden.
4. Review links made by the old trigger (they may be wrong or malicious). Run in the SQL editor:

```sql
-- Hospital records that were attached to a login by the old signup trigger
-- (not created by that login, not linked through the new audited path).
select p.uhid, p.full_name, p.phone, p.user_id, u.email as login, u.created_at as login_created
from public.patients p
join auth.users u on u.id = p.user_id
where p.created_by is distinct from p.user_id
  and not exists (
    select 1 from public.audit_logs a
    where a.action = 'patient.account_linked' and a.entity_id = p.id::text
  )
order by u.created_at desc;
```

For each row, confirm with the patient (phone call or visit). Unlink anything you cannot confirm with `staff_unlink_patient_account()`. 5. If any row was linked wrongly, treat it as a personal data breach under the DPDP Act and follow the breach runbook (DPDP-1 in `docs/LAUNCH_BACKLOG.md`).

## Tests

- SQL (local PostgreSQL only, never a Supabase host): `PGHOST=/tmp PGPORT=54329 PGUSER=postgres bash supabase/tests/run-local.sh`
- Unit: `VITE_SUPABASE_MODE=local npx vitest run src/test/patient-account-linking.test.ts`
