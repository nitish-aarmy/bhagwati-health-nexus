<!-- LOVABLE:BEGIN -->

> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

<!-- LOVABLE:END -->

# AGENTS.md — Bhagwati Health Nexus (hospital ERP)

Read `docs/CONTEXT_INDEX.md` first. It tells you which ONE or TWO files to open per task.
Do not read whole large files; grep, then open line ranges.

## Hard rules

- Branch only (never `main`). No force-push/rebase/amend of pushed commits.
- Never commit secrets or `.env*` (only `.env.example`). Never print key values.
- UI code (routes, components, hooks, `src/domains/*/{components,lib}`) never imports `@/integrations/supabase/client`; it calls `src/domains/<domain>/api` (ESLint + `src/test/data-access-boundary.test.ts` enforce this). Architecture and ADRs: `docs/architecture/`.
- RLS is the real security boundary. Client RBAC (`src/lib/roles.ts`) is UX only.
- Health data (PHI): no PHI in logs, toasts, URLs, test fixtures or AI prompts. Use fake data.
- Schema changes = new file in `supabase/migrations/` + update `src/integrations/supabase/types.ts`.
- Every clinical/billing mutation calls `recordAudit()`.

## Gates (run what your change touches; all before "done")

`npx vitest run` · `npx tsc --noEmit` · `npm run lint` · `npm run build`
E2E: `npx playwright test` (local mode, dev server on :4173).

## Output style (token budget)

- Plan: ≤10 bullets, list files to touch. Report: files changed, commands, pass/fail counts, risks. No prose recaps.
