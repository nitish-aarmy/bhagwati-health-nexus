# /ship.md <story or milestone> — lean feature delivery

1. BA/PO hat: read `docs/CONTEXT_INDEX.md` → find the story in `docs/LAUNCH_BACKLOG.md`. Write ≤6 Gherkin ACs (happy, edge, RBAC denial). ⛔ Ask me to approve.
2. Architect hat (Plan mode): list files, migration/RLS impact, risks. If schema/RLS/auth is touched ⛔ ask approval; else continue.
3. Dev hat (Act mode): implement in small commits on a feature branch. Migration + `types.ts` together. `recordAudit()` on mutations.
4. Team Lead hat: `git diff --stat` then review only changed hunks. Fix issues.
5. Tester hat: one test per AC. Run only affected tests first (`npx vitest run src/test/<file>`), then all gates.
6. QA Lead hat: AC→test table, gate counts. Update status in `docs/LAUNCH_BACKLOG.md`. ⛔ Ask me for sign-off. Never merge to main or deploy.
