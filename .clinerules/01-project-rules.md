# Project rules (always loaded — keep this file short)

Context: hospital ERP for Bhagwati Hospital, Daltonganj. React 19 + TanStack Start/Router/Query, Tailwind v4, Supabase (Postgres + RLS), Electron (Windows), Vitest + Playwright.

1. Start every task by reading `docs/CONTEXT_INDEX.md`, then only the files it points to.
2. Never open these whole: `src/routes/_authenticated/referrals.tsx` (3.7k lines), `pharmacy.tsx` (2k), `ipd.tsx`, `src/integrations/supabase/client.ts` (1.6k), `types.ts`. Use search + line ranges.
3. Do not read `.clineignore` paths, lockfiles, `src/components/ui/*` (shadcn, untouched).
4. Security first: RLS in SQL is the boundary; client RBAC is UX. No PHI in logs/fixtures/prompts.
5. Small diffs, one milestone per chat. Additive changes; keep contracts in `docs/SPRINT2_PROJECT.md`.
6. Strict TS; no `any` without a reason comment. Fix tests at the root cause; never weaken them.
7. When context passes ~50%, use `/newtask` with a 10-line handoff (goal, done, next, files).
8. Role hats and gates: see `.clinerules/02-roles.md`. Workflows: `/ship.md`, `/fix.md`, `/review.md`, `/release-gate.md`.
