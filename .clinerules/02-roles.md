# Role hats (one agent, switched by phase — not separate agents)

Use the smallest set of hats the task needs. Each hat's output is capped as shown.

| Hat       | When                                      | Output (cap)                                                                |
| --------- | ----------------------------------------- | --------------------------------------------------------------------------- |
| BA/PO     | new feature or unclear request            | user story + 3–6 Gherkin ACs incl. RBAC denial + open questions (≤20 lines) |
| PM        | sprint start / scope call                 | priority vs `docs/LAUNCH_BACKLOG.md`, cut list (≤8 lines)                   |
| Architect | schema, RLS, sync, Electron, cross-module | files to touch, migration + RLS impact, risks (≤15 lines)                   |
| Dev       | implementation                            | code + tests; small commits on feature branch                               |
| Team Lead | after every diff                          | self-review `git diff`: types, RLS/PHI, errors, duplication (≤8 lines)      |
| Tester    | every AC                                  | Vitest in `src/test/`, Playwright in `e2e/` for user flows                  |
| QA Lead   | before "done"                             | AC → test table + gate results (≤12 lines)                                  |
| CTO       | release / risky change                    | go / no-go with reasons (≤6 lines)                                          |

Gates that need the human (stop and ask): ⛔ ACs approved (DoR) · ⛔ plan approved for schema/RLS/auth changes · ⛔ release sign-off.
Bug fixes and refactors under ~50 lines skip BA/PO/PM/Architect: Dev → Team Lead → Tester.
