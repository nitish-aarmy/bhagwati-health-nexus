import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Phase 1 data-access boundary (see docs/architecture/ADR-0003-data-access-layer.md):
// routes, components, hooks and domain UI/lib code reach the database only through
// src/domains/<domain>/api. The eslint rule catches imports; this test also catches
// `supabase.from(...)` / `.rpc(...)` written against a client obtained some other way.
const ROOT = path.resolve(__dirname, "..");
const UI_DIRS = ["routes", "components", "hooks", "features"];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "ui" ? [] : walk(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

function uiFiles(): string[] {
  const files = UI_DIRS.flatMap((d) => walk(path.join(ROOT, d)));
  for (const domain of readdirSync(path.join(ROOT, "domains"))) {
    for (const sub of ["components", "hooks", "lib"]) {
      const dir = path.join(ROOT, "domains", domain, sub);
      try {
        if (statSync(dir).isDirectory()) files.push(...walk(dir));
      } catch {
        // domain has no such folder
      }
    }
  }
  return files.filter((f) => !f.endsWith("routeTree.gen.ts"));
}

describe("data-access boundary", () => {
  it("scans a meaningful set of UI files", () => {
    expect(uiFiles().length).toBeGreaterThan(30);
  });

  it("no UI file imports the database client or calls it directly", () => {
    const offenders = uiFiles().flatMap((file) => {
      const src = readFileSync(file, "utf8");
      const hits: string[] = [];
      if (/from\s+["'][^"']*integrations\/supabase\/client(\.server)?["']/.test(src)) {
        hits.push("imports integrations/supabase/client");
      }
      if (/\bsupabase\s*\.\s*(from|rpc|auth)\b/.test(src)) hits.push("calls supabase.*");
      return hits.map((h) => `${path.relative(ROOT, file)}: ${h}`);
    });
    expect(offenders).toEqual([]);
  });
});
