# /fix.md <bug> — minimal bug loop

1. Reproduce: write a failing Vitest (or Playwright) test first. Show the failure (1–3 lines).
2. Locate: grep for the symbol; open only the relevant line ranges.
3. Fix at the root cause; smallest diff. No unrelated refactors.
4. Run the new test, then the gates for touched areas. Report: cause (1 line), fix (1 line), tests.
