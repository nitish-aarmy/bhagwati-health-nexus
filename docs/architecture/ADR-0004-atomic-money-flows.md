# ADR-0004: Money flows are single transactions; cloud Postgres is the source of truth

Status: accepted (Dec 2026). Closes backlog DATA-1 (decision part).

## Decision

- Production source of truth is cloud Postgres (Supabase, Mumbai). Offline mode is a local copy
  that syncs up; a real two-way sync engine with conflict review comes in Phase 3.
- Every flow that moves money or stock is one Postgres function (SECURITY DEFINER, role check via
  `has_module`, row locks, server-side audit) with an offline-engine twin that writes all rows in one
  save: `pharmacy_dispense`, `billing_create_invoice`, `billing_settle_invoice`
  (migration `20261205100000_atomic_billing.sql`, SQL suite `90_atomic_billing.test.sql`).

## Not yet covered

The laboratory order flow still creates its invoice with a direct insert, and the offline pharmacy
path keeps its compensating rollback. Both move behind functions or the API in Phase 2, after which
direct INSERT/UPDATE on `invoices` and `payment_transactions` can be revoked.
