import { beforeEach, describe, expect, it } from "vitest";
import {
  adminCreateLocalStaff,
  adminResetLocalPassword,
  changeLocalPassword,
  clearSupabaseCloudOverride,
  localSessionMustChangePassword,
  readLocalDbSnapshot,
} from "@/integrations/supabase/client";
import { newPasswordProblems } from "@/lib/local-password";
import { DEMO_ADMIN, DEMO_PATIENT, resetLocalDbWithDemoAccounts } from "@/test/demo-accounts";
import { looseSupabase as supabase } from "@/test/loose-supabase";

type Snap = {
  auth_users: Record<string, unknown>[];
  tables: Record<string, Record<string, unknown>[]>;
};
const snap = () => JSON.parse(readLocalDbSnapshot()) as Snap;
const LEGACY = "Admin@12345"; // published by older builds
const PATIENT_USER = "22222222-2222-4222-8222-222222222222";
const signIn = (email: string, password: string) =>
  supabase.auth.signInWithPassword({ email, password });

describe("offline password change, admin reset and staff logins", () => {
  beforeEach(() => {
    clearSupabaseCloudOverride();
    window.localStorage.clear();
    resetLocalDbWithDemoAccounts();
  });

  it("signing in with a published demo password forces a change", async () => {
    window.localStorage.clear();
    resetLocalDbWithDemoAccounts({ admin: LEGACY });
    expect((await signIn(DEMO_ADMIN.email, LEGACY)).error).toBeNull();
    expect(localSessionMustChangePassword()).toBe(true);

    expect(await changeLocalPassword("wrong", "NewAdminPass2026")).toMatchObject({ ok: false });
    expect(await changeLocalPassword(LEGACY, "short1")).toMatchObject({ ok: false });
    expect(await changeLocalPassword(LEGACY, "Patient@12345")).toMatchObject({
      ok: false,
    });
    expect(await changeLocalPassword(LEGACY, "NewAdminPass2026")).toEqual({
      ok: true,
    });
    expect(localSessionMustChangePassword()).toBe(false);

    await supabase.auth.signOut();
    expect((await signIn(DEMO_ADMIN.email, LEGACY)).error).not.toBeNull();
    expect((await signIn(DEMO_ADMIN.email, "NewAdminPass2026")).error).toBeNull();
    expect(snap().tables["audit_logs"]!.some((a) => a["action"] === "auth.password_changed")).toBe(
      true,
    );
  });

  it("admin can reset another user's password; that user must change it", async () => {
    await signIn(DEMO_ADMIN.email, DEMO_ADMIN.password);
    expect(await adminResetLocalPassword(PATIENT_USER, "TempPass2026x")).toEqual({ ok: true });
    expect(readLocalDbSnapshot()).not.toContain("TempPass2026x");
    await supabase.auth.signOut();

    expect((await signIn(DEMO_PATIENT.email, DEMO_PATIENT.password)).error).not.toBeNull();
    expect((await signIn(DEMO_PATIENT.email, "TempPass2026x")).error).toBeNull();
    expect(localSessionMustChangePassword()).toBe(true);
    expect(
      snap().tables["audit_logs"]!.some((a) => a["action"] === "auth.password_reset_by_admin"),
    ).toBe(true);
  });

  it("non-admins cannot reset passwords or add staff; admins cannot reset themselves here", async () => {
    await signIn(DEMO_PATIENT.email, DEMO_PATIENT.password);
    expect(
      await adminResetLocalPassword("11111111-1111-4111-8111-111111111111", "TempPass2026x"),
    ).toMatchObject({
      ok: false,
    });
    expect(
      await adminCreateLocalStaff({
        fullName: "X Y",
        email: "x@y.in",
        role: "admin",
        temporaryPassword: "TempPass2026x",
      }),
    ).toMatchObject({ ok: false });
    await supabase.auth.signOut();
    await signIn(DEMO_ADMIN.email, DEMO_ADMIN.password);
    expect(
      await adminResetLocalPassword("11111111-1111-4111-8111-111111111111", "TempPass2026x"),
    ).toMatchObject({
      ok: false,
    });
  });

  it("admin adds a staff login with a role and a temporary password", async () => {
    await signIn(DEMO_ADMIN.email, DEMO_ADMIN.password);
    const created = await adminCreateLocalStaff({
      fullName: "Nurse Asha",
      email: "Asha@Bhagwati.in",
      role: "nurse",
      department: "IPD",
      temporaryPassword: "Welcome2026nurse",
    });
    expect(created.ok).toBe(true);
    expect(
      await adminCreateLocalStaff({
        fullName: "Dup",
        email: "asha@bhagwati.in",
        role: "nurse",
        temporaryPassword: "Welcome2026nurse",
      }),
    ).toMatchObject({ ok: false });
    await supabase.auth.signOut();
    expect((await signIn("asha@bhagwati.in", "Welcome2026nurse")).error).toBeNull();
    expect(localSessionMustChangePassword()).toBe(true);
    const db = snap();
    const id = created.ok ? created.userId : "";
    expect(
      db.tables["user_roles"]!.filter((r) => r["user_id"] === id).map((r) => r["role"]),
    ).toEqual(["nurse"]);
  });

  it("password rules", () => {
    expect(newPasswordProblems("abcdefghij")).toContain("a digit");
    expect(newPasswordProblems("abcdefghi1")).toEqual([]);
    expect(newPasswordProblems("Admin@12345")).toContain("to not be a published demo password");
  });
});
