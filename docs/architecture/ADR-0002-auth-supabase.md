# ADR-0002: Keep Supabase Auth for now

Status: accepted (Dec 2026)

## Decision

Keep Supabase Auth (cloud) plus the PBKDF2 offline accounts. The Spring Boot API verifies Supabase
JWTs; roles come from `user_roles` (and later a tenant claim).

## Why not Keycloak (yet)

Keycloak is a strong choice but is another Java server to host, patch and back up in India, which is
extra operations for 1–2 developers, and there is no SSO or on-premise login requirement today.
Revisit when a hospital needs SSO/LDAP or on-premise identity.
