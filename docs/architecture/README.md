# Architecture (Phase 1 blueprint summary)

Approved blueprint: "Architecture Blueprint: Bhagwati Smart Hospital ERP" (CTO Page, Dec 2026).
Goal: org-level, multi-hospital product without a big-bang rewrite. The pilot hospital keeps
running throughout (strangler pattern).

## Where we are (after Phase 1)

- Single repo, React + TanStack Router/Start UI, Supabase Postgres (RLS) as source of truth,
  Electron desktop wrapper, offline engine in `src/integrations/supabase/client.ts`.
- **Domain folders** `src/domains/<domain>/{api,lib,components}`. Domains: `patient`, `clinical`
  (OPD, appointments, Rx), `ipd`, `lab`, `pharmacy`, `billing`, `crm` (enquiries, calls,
  follow-ups), `referrals`, `identity` (auth, roles, audit, DPDP), `admin` (cloud connection, sync).
- **Data-access boundary:** routes, components, hooks and domain `lib`/`components` never import
  the database client. They call `src/domains/<domain>/api`. Enforced by ESLint
  (`no-restricted-imports`, see `eslint.config.js`) and `src/test/data-access-boundary.test.ts`.
  This `api` layer is the seam where the Spring Boot API plugs in (Phase 2).
- **Atomic money flows:** pharmacy dispense (`pharmacy_dispense`) and Chitra Bill create/settle
  (`billing_create_invoice`, `billing_settle_invoice`) are single Postgres transactions with
  offline twins.
- **API contract:** `docs/architecture/openapi.yaml` (patient, billing, identity) is the target
  REST surface for `services/api`.

## Target (Phases 2 to 4)

```mermaid
flowchart TB
  Web["apps/web (React)"] -- "HTTPS /api/v1" --> API["services/api (Spring Boot, modular monolith)"]
  Desk["apps/desktop (Electron + SQLite)"] <--> Sync["Sync engine: outbox + change log"]
  Sync -- "/api/v1/sync" --> API
  API -- "verify JWT" --> Auth["Supabase Auth"]
  API --> PG[("Postgres, Mumbai: RLS + tenant_id")]
  API --> Jobs[("jobs table")]
  Worker["Worker: SMS / WhatsApp / ABDM"] --> Jobs
```

| Phase | Scope                                                                                                 | Pilot  |
| ----- | ----------------------------------------------------------------------------------------------------- | ------ |
| 0     | Blueprint + decisions (ADRs below)                                                                    | before |
| 1     | Domain folders, data-access layer + lint guard, API contract, atomic billing, cleanup                 | before |
| 2     | `services/api` (Spring Boot) for patient + billing behind a flag; monorepo move; staging/prod; Sentry | after  |
| 3     | `tenant_id`/`branch_id`, SQLite offline store + sync engine                                           | after  |
| 4     | Job queue (SMS/WhatsApp/ABDM), MIS, backup drills, VAPT, remaining modules behind the API             | after  |

## Multi-tenant readiness (no `tenant_id` yet)

The product will serve the owner's hospital first and other hospitals later. Phase 1 adds no
`tenant_id`, but keeps the door open: every table is reached through one accessor per domain
(`src/domains/*/api/tables.ts`), so tenant scoping can be added in one place per domain, and the
OpenAPI contract already reserves the `X-Tenant-Id` header.

## Decision records

- [ADR-0001](ADR-0001-strangler-and-spring-boot.md): strangler migration, Spring Boot modular monolith
- [ADR-0002](ADR-0002-auth-supabase.md): keep Supabase Auth (not Keycloak) for now
- [ADR-0003](ADR-0003-data-access-layer.md): per-domain data-access layer and lint guard
- [ADR-0004](ADR-0004-atomic-money-flows.md): money flows are single Postgres transactions; cloud Postgres is the source of truth
