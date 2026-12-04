import { beforeEach, describe, expect, it } from "vitest";
import {
  clearSupabaseCloudOverride,
  createInitialLocalAdmin,
  localNeedsInitialAdmin,
  migrateLegacyLocalPasswords,
  readLocalDbSnapshot,
  resetLocalDb,
} from "@/integrations/supabase/client";
import {
  adminPasswordProblems,
  hashPassword,
  isPasswordHash,
  verifyPassword,
} from "@/lib/local-password";
import { DEMO_ADMIN, DEMO_PATIENT, resetLocalDbWithDemoAccounts } from "@/test/demo-accounts";
import { looseSupabase as supabase } from "@/test/loose-supabase";

type Snap = {
  auth_users: Record<string, unknown>[];
  tables: Record<string, Record<string, unknown>[]>;
};
const snap = () => JSON.parse(readLocalDbSnapshot()) as Snap;
const STRONG = "Str0ng!Admin#2026";

describe("SEC-6 local password hashing", () => {
  it("hashes with PBKDF2 and a random salt, and verifies", async () => {
    const a = await hashPassword("secret-pass", 1000);
    const b = await hashPassword("secret-pass", 1000);
    expect(isPasswordHash(a)).toBe(true);
    expect(a).toMatch(/^pbkdf2-sha256\$1000\$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain("secret-pass");
    expect(await verifyPassword("secret-pass", a)).toBe(true);
    expect(await verifyPassword("secret-pasS", a)).toBe(false);
    expect(await verifyPassword("secret-pass", "secret-pass")).toBe(false);
    expect(await verifyPassword("x", "pbkdf2-sha256$abc$!!$??")).toBe(false);
  });

  it("enforces a strong first-run admin password", () => {
    expect(adminPasswordProblems("Admin@12345")).toContain("at least 12 characters");
    expect(adminPasswordProblems("alllowercase12!")).toContain("an uppercase letter");
    expect(adminPasswordProblems(STRONG)).toEqual([]);
  });
});

describe("SEC-6 offline accounts", () => {
  beforeEach(() => {
    clearSupabaseCloudOverride();
    window.localStorage.clear();
    resetLocalDb();
  });

  it("a fresh offline database has no accounts and no built-in admin password", async () => {
    expect(snap().auth_users).toEqual([]);
    expect(localNeedsInitialAdmin()).toBe(true);
    for (const password of ["Admin@12345", "Admin212345"]) {
      const { error } = await supabase.auth.signInWithPassword({
        email: DEMO_ADMIN.email,
        password,
      });
      expect(error).not.toBeNull();
    }
  });

  it("first-run setup creates exactly one hashed administrator, then locks", async () => {
    expect(
      await createInitialLocalAdmin({
        fullName: "Head Admin",
        email: "boss@hospital.in",
        password: "short",
      }),
    ).toMatchObject({ ok: false });

    const created = await createInitialLocalAdmin({
      fullName: "Head Admin",
      email: "Boss@Hospital.in",
      password: STRONG,
    });
    expect(created.ok).toBe(true);
    expect(localNeedsInitialAdmin()).toBe(false);

    const db = snap();
    expect(db.auth_users).toHaveLength(1);
    expect(db.auth_users[0]!["password"]).toBeUndefined();
    expect(isPasswordHash(db.auth_users[0]!["password_hash"])).toBe(true);
    expect(readLocalDbSnapshot()).not.toContain(STRONG);
    const roles = db.tables["user_roles"]!.map((r) => r["role"]).sort();
    expect(roles).toEqual(["admin", "super_admin"]);
    expect(db.tables["audit_logs"]!.some((a) => a["action"] === "auth.initial_admin_created")).toBe(
      true,
    );

    await supabase.auth.signOut();
    expect(
      (await supabase.auth.signInWithPassword({ email: "boss@hospital.in", password: STRONG }))
        .error,
    ).toBeNull();
    expect(
      (
        await supabase.auth.signInWithPassword({
          email: "boss@hospital.in",
          password: "Admin@12345",
        })
      ).error,
    ).not.toBeNull();

    const second = await createInitialLocalAdmin({
      fullName: "Intruder",
      email: "intruder@evil.test",
      password: STRONG,
    });
    expect(second).toMatchObject({ ok: false });
    expect(snap().auth_users).toHaveLength(1);
  });

  it("self sign-up stores only a hash", async () => {
    const { error } = await supabase.auth.signUp({
      email: "m9876501234@patient.local",
      password: "Patient@9876",
      options: { data: { full_name: "Hash Check", mobile: "9876501234" } },
    });
    expect(error).toBeNull();
    expect(readLocalDbSnapshot()).not.toContain("Patient@9876");
    expect(isPasswordHash(snap().auth_users[0]!["password_hash"])).toBe(true);
  });

  it("upgrades legacy clear-text passwords on sign-in and in the background", async () => {
    resetLocalDbWithDemoAccounts();
    expect(readLocalDbSnapshot()).toContain(DEMO_ADMIN.password);

    expect(
      (await supabase.auth.signInWithPassword({ ...DEMO_ADMIN, password: "wrong-one" })).error,
    ).not.toBeNull();
    expect((await supabase.auth.signInWithPassword(DEMO_ADMIN)).error).toBeNull();
    const admin = snap().auth_users.find((u) => u["email"] === DEMO_ADMIN.email)!;
    expect(admin["password"]).toBeUndefined();
    expect(isPasswordHash(admin["password_hash"])).toBe(true);
    // Importing a legacy database also schedules a background pass (writeLocalDbSnapshot);
    // running it again is idempotent.
    await migrateLegacyLocalPasswords();
    expect(await migrateLegacyLocalPasswords()).toBe(0);
    expect(readLocalDbSnapshot()).not.toContain(DEMO_PATIENT.password);
    await supabase.auth.signOut();
    expect((await supabase.auth.signInWithPassword(DEMO_PATIENT)).error).toBeNull();
    await supabase.auth.signOut();
    expect((await supabase.auth.signInWithPassword(DEMO_ADMIN)).error).toBeNull();
  });
});
