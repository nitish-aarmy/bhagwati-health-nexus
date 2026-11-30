# Teamwork — role-gated delivery for one milestone

Use: `/teamwork.md <milestone or user story>` (example: `/teamwork.md M4`)

You are one agent playing each role of the engineering team in turn (see `docs/CTO_SDLC_GOVERNANCE.md` §1). Finish each role's step and show its output before moving on. Stop and wait for my approval at every gate marked ⛔.

## 1. Product Owner + Business Analyst

- Read `docs/SPRINT2_PROJECT.md` and `docs/CLINE_HANDOFF.md`. Find the requested milestone.
- Write the user story with Gherkin acceptance criteria (Given / When / Then). Cover the happy path, edge cases, and RBAC denial.
- List the hospital roles affected and any gaps or questions.
- ⛔ Definition of Ready: ask me to approve the acceptance criteria.

## 2. Architect

- Use the interface contracts in `docs/SPRINT2_PROJECT.md`. Do not change them silently.
- List every file to create or change, any DB/schema or RLS impact, local-DB and cloud-sync impact, and risks.
- ⛔ Architecture gate: ask me to approve the plan. Switch to Act mode only after approval.

## 3. UI/UX Designer

- Describe the screen or flow changes. Use the neomorphic tokens (`.neo`, `.neo-sm`, `.neo-inset`). Keep clinical forms fast and printouts A4-friendly.

## 4. Developer

- Implement the approved plan with additive changes only, strict TypeScript, `recordAudit()` on mutations, and RBAC guards.
- Commit in small steps on the feature branch (never `main`).

## 5. Team Lead (self code review)

- Re-read your diff (`git diff`). Check types, security (no secrets, no RBAC bypass), error handling, and duplicated code. Fix anything you find, then summarise the review.

## 6. QA Tester

- Add or extend Vitest tests in `src/test/` for every acceptance criterion. Add Playwright coverage in `e2e/` if it's a user flow.
- Run:
  ```
  npx vitest run
  npx tsc --noEmit
  npm run lint
  npm run build
  npx playwright test   # needs npm run dev on http://127.0.0.1:4173/
  ```
- Fix failures at the root cause. Never delete or weaken tests.

## 7. QA Lead + Scrum Master

- Map each acceptance criterion to its passing test(s) in a table.
- Update the milestone Status in `docs/SPRINT2_PROJECT.md`.
- ⛔ Release gate: report the files changed, commands run, pass/fail counts, and open risks, then ask me to sign off. Do not merge, push to main, or deploy.
