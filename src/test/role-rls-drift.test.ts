import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { MODULE_ACCESS, canAccess, type ModuleKey } from "@/lib/roles";

// The role_module_access seed in the RLS migration must match the UI matrix,
// otherwise a role sees a page whose data the database refuses (or vice versa).
const MIGRATION = resolve(__dirname, "../../supabase/migrations/20261130100000_role_based_rls.sql");

function sqlModuleAccess(): Record<string, string[]> {
  const sql = readFileSync(MIGRATION, "utf8");
  const block = sql.split("-- MODULE_ACCESS:BEGIN")[1]?.split("-- MODULE_ACCESS:END")[0] ?? "";
  const out: Record<string, string[]> = {};
  for (const match of block.matchAll(/\('(\w+)',\s*ARRAY\[([^\]]*)\]\)/g)) {
    const roles = [...(match[2] ?? "").matchAll(/'(\w+)'/g)].map((r) => r[1] ?? "");
    out[match[1] ?? ""] = roles.sort();
  }
  return out;
}

describe("role-based RLS matches UI module access", () => {
  it("has the same modules and roles as MODULE_ACCESS", () => {
    const ui = Object.fromEntries(
      Object.entries(MODULE_ACCESS).map(([module, roles]) => [module, [...new Set(roles)].sort()]),
    );
    expect(sqlModuleAccess()).toEqual(ui);
  });

  it("keeps referral/discharge summaries away from front desk and finance", () => {
    const module: ModuleKey = "referrals";
    expect(canAccess(module, ["doctor"])).toBe(true);
    expect(canAccess(module, ["telecaller"])).toBe(false);
    expect(canAccess(module, ["billing"])).toBe(false);
  });
});
