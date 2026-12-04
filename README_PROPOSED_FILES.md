# Proposed files — copy into the repo root (paths mirror the repo)

- AGENTS.md — replaces root AGENTS.md (keeps the Lovable block).
- .clineignore — new; keeps Cline from reading build output, lockfiles, shadcn ui.
- .clinerules/01-project-rules.md — replaces the current one (shorter, always loaded).
- .clinerules/02-roles.md — new; one agent, 8 role hats, capped outputs.
- .clinerules/workflows/{ship,fix,review,release-gate}.md — new; `ship.md` replaces `teamwork.md` (delete it or keep for reference).
- docs/CONTEXT_INDEX.md, docs/GLOSSARY.md, docs/LAUNCH_BACKLOG.md — new.
- .github/workflows/ci.yml — proposed; enable after lint/tsc are green.
- supabase/migrations/20261130090000_fix_signup_patient_linking.sql — DRAFT security fix; review + test on a staging project first.

Commit on a feature branch, not main (Lovable sync).
