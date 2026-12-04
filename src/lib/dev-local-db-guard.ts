// SEC-4: guard for the dev-only /api/local-db endpoint (vite.config.ts).
// That endpoint reads/overwrites the whole local hospital DB file, so it must
// only answer the developer's own browser on this machine:
//  - TCP peer is loopback,
//  - Host header is localhost/127.0.0.1/[::1] (blocks tunnels and DNS rebinding:
//    a tunnel forwards from loopback but keeps its public Host),
//  - Origin, when sent, is a loopback origin,
//  - custom header present (cross-site pages cannot send it without a CORS
//    preflight, which this endpoint never approves).
export const LOCAL_DB_HEADER = "x-bhn-local-db";
export const LOCAL_DB_MAX_BYTES = 50 * 1024 * 1024;

const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

function hostnameOf(hostHeader: string): string {
  const value = hostHeader.trim().toLowerCase();
  if (value.startsWith("[")) return value.slice(0, value.indexOf("]") + 1);
  return value.split(":")[0] ?? "";
}

export function isTrustedLocalDbRequest(input: {
  remoteAddress: string | undefined;
  host: string | undefined;
  origin: string | undefined;
  marker: string | undefined;
}): boolean {
  if (!input.remoteAddress || !LOOPBACK_ADDRESSES.has(input.remoteAddress)) return false;
  if (!input.host || !LOOPBACK_HOSTNAMES.has(hostnameOf(input.host))) return false;
  if (input.marker !== "1") return false;
  if (input.origin) {
    try {
      const origin = new URL(input.origin);
      if (!LOOPBACK_HOSTNAMES.has(origin.hostname.toLowerCase())) return false;
    } catch {
      return false;
    }
  }
  return true;
}

// Extra hosts for `vite dev` (e.g. a tunnel for a UI demo), from
// BHN_DEV_ALLOWED_HOSTS="a.example.com,b.example.com". Default: none (Vite's
// localhost-only behaviour). /api/local-db still refuses those hosts.
export function devAllowedHosts(env: Record<string, string | undefined>): string[] {
  return (env["BHN_DEV_ALLOWED_HOSTS"] ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
}
