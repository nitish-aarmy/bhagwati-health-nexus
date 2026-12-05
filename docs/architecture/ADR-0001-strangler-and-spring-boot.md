# ADR-0001: Strangler migration to a Spring Boot modular monolith

Status: accepted (Dec 2026)

## Context

The app is a Lovable-generated React frontend talking straight to Supabase. Business rules live in
screens and SQL functions. A pilot hospital must keep working while we restructure, and the
history is synced with Lovable (no force-push or rewrite).

## Decision

- No rewrite. Add a backend next to the app and move modules to it one at a time (strangler).
- Backend: Java 21 + Spring Boot, one deployable split into domain packages (modular monolith),
  not microservices. The owner is a Java backend developer; Spring gives strong transactions,
  security and testing; one service is cheap to run for a 1–2 developer team.
- The first modules behind the API are patient and billing (Phase 2), behind a feature flag so the
  pilot can switch back.

## Consequences

- For a while there are two data paths (direct Supabase and API). RLS stays on as the safety net.
- The frontend data-access layer (ADR-0003) is the switch point; screens do not change.
