# /review.md — Team Lead + security review of the current branch

1. `git diff main...HEAD --stat`, then read changed hunks only.
2. Checklist: RLS covers any new table/column? PHI in logs/URLs/toasts? Auth/role checks server-side? Money math in integers/NUMERIC? Errors surfaced, not swallowed? Tests per AC?
3. Output a table: file · issue · severity (P0/P1/P2) · fix. ≤15 rows. Fix P0 before handing back.
