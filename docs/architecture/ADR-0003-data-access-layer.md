# ADR-0003: Per-domain data-access layer, enforced by lint

Status: accepted (Dec 2026)

## Decision

- UI code (routes, components, hooks, `src/features`, `src/domains/*/{components,hooks,lib}`) must
  not import `@/integrations/supabase/client`. It calls `src/domains/<domain>/api`.
- Phase 1 `api` modules expose typed table accessors (`patientsTable()` returns exactly
  `supabase.from("patients")`), the auth client (`authApi()`), offline-account helpers, and named
  functions for flows that must be atomic (`createChitraBill`, `settleInvoice`,
  `dispenseMedicineAndSyncInvoice`). Behaviour is unchanged in cloud and offline mode.
- Guards: ESLint `no-restricted-imports` (eslint.config.js) and
  `src/test/data-access-boundary.test.ts`.

## Next (Phase 2)

Replace accessor chains inside screens with named query/command functions per domain (starting
with patient and billing), then point those functions at `services/api` per
`docs/architecture/openapi.yaml`. `src/lib/queries.ts`, `src/lib/dpdp.ts`, `src/lib/audit.ts` and
`src/lib/patient-account-link.ts` still use the client directly and move into their domains then.
