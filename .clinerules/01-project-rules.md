# Bhagwati Smart Hospital ERP — Cline Project Rules

## Source of truth (read before any task)
- `docs/SPRINT2_PROJECT.md`: architecture, milestone status, interface contracts
- `docs/CTO_SDLC_GOVERNANCE.md`: backlog and sprint plan
- `docs/CLINE_HANDOFF.md`: current handoff and task order
- `TEST_READY.md`: Playwright E2E harness

Do not read `node_modules`, lockfiles, `dist-electron`, `.data`, or build output.

## Stack
React 19, TanStack Start/Router (file routes in `src/routes/_authenticated/`, `ssr: false` on auth routes), TanStack Query v5, Tailwind v4 (neomorphic `.neo`, `.neo-sm`, `.neo-inset`), Vite and Electron.
- Data: always go through the `supabase` proxy in `src/integrations/supabase/client.ts`. It switches between cloud and local DB. Never import `@supabase/supabase-js` directly in routes.
- RBAC: `src/lib/roles.ts` (`MODULE_ACCESS`, `canAccess`). Every route uses `beforeLoad: guardModuleAccess(module)`. The sidebar is `NAV_ITEMS` in `src/components/AppShell.tsx`.
- Audit: every clinical or billing mutation calls `recordAudit()` from `src/lib/audit.ts`.

## Workflow
- Plan first: list the files you will change, then edit. Work on one milestone per task.
- Make additive changes only. Keep the interface contracts in `docs/SPRINT2_PROJECT.md` stable.
- Use strict TypeScript. No `any` without a justification comment.
- Fix failing tests at the root cause. Never delete or weaken tests.
- After each milestone, update the Status column in `docs/SPRINT2_PROJECT.md`. Then report files changed, commands run, and pass/fail counts.

## Gates (all must pass before a milestone is DONE)
```
npx vitest run
npx tsc --noEmit
npm run lint
npm run build
npx playwright test   # dev server running: npm run dev -> http://127.0.0.1:4173/
```

## Git & safety (repo is synced with Lovable)
- Work on a feature branch (e.g. `sprint2-m4-m5`). Never commit or push directly to `main`.
- Never force-push, rebase, amend, or squash commits that are already pushed.
- Never commit secrets or `.env` files. Only `.env.example` is allowed.
- Do not deploy, merge to `main`, or run `electron:build` / `electron:installer` unless explicitly asked.
