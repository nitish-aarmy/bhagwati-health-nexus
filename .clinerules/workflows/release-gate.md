# /release-gate.md — CTO go/no-go

Run and report counts: `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, `npx playwright test`.
Check: no P0 open in `docs/LAUNCH_BACKLOG.md`; `.env` not tracked (`git ls-files .env` empty); new migrations have RLS; CHANGELOG entry.
Output: GO / NO-GO + ≤6 reasons. ⛔ Never tag, merge, deploy, or run electron:build without my explicit yes.
