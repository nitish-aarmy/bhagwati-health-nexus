# SEC-5 — Role-based RLS (per-module table access)

**Migration:** `supabase/migrations/20261130100000_role_based_rls.sql`
**Tests:** `supabase/tests/20_role_rls.test.sql` (132-cell role×table read matrix + write/delete checks), `src/test/role-rls-drift.test.ts` (SQL matrix == `MODULE_ACCESS`).

## What changed

- Before: every non-patient role (`is_staff`) had `FOR ALL` on every clinical table → a telecaller could read lab results, prescriptions and invoices through the API even though the UI hid the pages.
- New table `role_module_access(role, module)` seeded from `MODULE_ACCESS` (src/lib/roles.ts) and helper `has_module(uid, module)`.
- Per table: SELECT = union of modules whose pages read it; INSERT/UPDATE = modules that write it; DELETE = admins only.

| Table                                   | Read                                                        | Write                         |
| --------------------------------------- | ----------------------------------------------------------- | ----------------------------- |
| patients                                | patients (all staff)                                        | patients                      |
| enquiries                               | enquiries (admin + front desk); public web form insert kept | enquiries                     |
| appointments                            | appointments + pharmacy (prescriptions)                     | appointments                  |
| lab_orders                              | laboratory + referrals (admin + clinical)                   | laboratory                    |
| invoices / payment_transactions         | billing + pharmacy                                          | billing + pharmacy            |
| invoices (lab roles)                    | only invoices they created                                  | insert own (lab auto-invoice) |
| follow_ups                              | followups + calls                                           | followups + calls             |
| call_logs                               | calls                                                       | calls                         |
| ipd_admissions                          | ipd                                                         | ipd                           |
| pharmacy_inventory / pharmacy_dispenses | pharmacy                                                    | pharmacy                      |
| referral_summaries                      | referrals                                                   | referrals                     |

Patient own-row policies and SEC-1 functions are unchanged. `created_by` on invoices, payment_transactions and lab_orders now defaults to `auth.uid()`.

## Product decision taken (please confirm)

- **Referrals / discharge summaries are now clinical-only** (admin, doctor, nurse, radiologist, pathologist, lab technician). Before, front desk and finance could open them, which would also require giving them lab results. To give receptionists access again, add `receptionist` to `referrals` in `src/lib/roles.ts` **and** the migration's MODULE_ACCESS block (the drift test fails if only one is changed); note they will then read lab results too.
- Dashboard tiles for tables a role can't read now show 0 for that role (RLS returns empty, no error).
- Local/offline mode has no RLS (single-machine localStorage); only the UI guards apply there.

## Owner steps (Supabase)

1. Apply the migration (SQL editor or `supabase db push`) **after** SEC-1's migration.
2. Check every staff login has the right role in `user_roles`: users whose only access came from "any staff" will now lose tables outside their modules.
3. Smoke test with one telecaller and one lab technician login: telecaller → Laboratory data empty / denied; lab technician → lab orders visible, Billing ledger not visible.
4. Rollback (emergency only): re-create the old `*_staff_all` policies from `20261127140000_complete_hospital_erp_schema.sql`.
