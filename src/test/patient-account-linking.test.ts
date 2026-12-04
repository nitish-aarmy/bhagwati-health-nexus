import { resetLocalDbWithDemoAccounts } from "@/test/demo-accounts";
// SEC-1: signup must never attach an existing hospital record; linking only
// via front-desk ID check (or SMS-OTP claim in cloud mode).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSupabaseCloudOverride,
  configureSupabaseCloud,
  readLocalDbSnapshot,
  resetLocalDb,
  supabase,
} from "@/integrations/supabase/client";
import type { AppRole } from "@/lib/roles";
import { isMobileAliasEmail, mobileAliasEmail, normalizeIndianMobile } from "@/lib/mobile";
import {
  canLinkPatientAccounts,
  claimMyPatientRecord,
  findPatientAccounts,
  isPhoneOtpClaimEnabled,
  linkPatientAccount,
} from "@/lib/patient-account-link";

type Row = Record<string, unknown>;

function snapshot(): { tables: Record<string, Row[]>; auth_users: Row[] } {
  return JSON.parse(readLocalDbSnapshot()) as { tables: Record<string, Row[]>; auth_users: Row[] };
}

async function registerHospitalPatient(fullName: string, phone: string): Promise<Row> {
  await supabase.auth.signInWithPassword({
    email: "admin@bhagwati.local",
    password: "Admin#Unit-2026",
  });
  const { data, error } = await supabase
    .from("patients")
    .insert({ full_name: fullName, phone, gender: "female" })
    .select()
    .single();
  expect(error).toBeNull();
  await supabase.auth.signOut();
  return data as Row;
}

async function selfSignUp(fullName: string, mobile: string): Promise<string> {
  const normalized = normalizeIndianMobile(mobile);
  const { data, error } = await supabase.auth.signUp({
    email: normalized
      ? mobileAliasEmail(normalized)
      : `m-bad-${Math.random().toString(16).slice(2)}@patient.local`,
    password: "Patient@9876",
    options: { data: { full_name: fullName, mobile } },
  });
  expect(error).toBeNull();
  return String(data.user!.id);
}

async function signInAsNewStaff(role: AppRole): Promise<string> {
  const { data } = await supabase.auth.signUp({
    email: `${role}-${Math.random().toString(16).slice(2)}@bhagwati.local`,
    password: "Staff@12345",
    options: { data: { full_name: `Staff ${role}` } },
  });
  const id = String(data.user!.id);
  await supabase.from("user_roles").update({ role }).eq("user_id", id);
  return id;
}

describe("normalizeIndianMobile (mirror of SQL normalize_in_mobile)", () => {
  it.each([
    ["9876543210", "9876543210"],
    ["+91 98765 43210", "9876543210"],
    ["09876543210", "9876543210"],
    ["abc", null],
    ["", null],
    ["+()- ", null],
    ["12345", null],
    ["1234567890", null],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeIndianMobile(input)).toBe(expected);
  });

  it("never returns an empty string for non-strings", () => {
    expect(normalizeIndianMobile(undefined)).toBeNull();
    expect(normalizeIndianMobile(42)).toBeNull();
  });

  it("recognises mobile alias logins", () => {
    expect(isMobileAliasEmail(mobileAliasEmail("9876543210"))).toBe(true);
    expect(isMobileAliasEmail("real.person@example.com")).toBe(false);
  });
});

describe("SEC-1 signup never links an existing patient (local engine)", () => {
  beforeEach(() => {
    clearSupabaseCloudOverride();
    resetLocalDbWithDemoAccounts();
  });

  it("signup with a victim's mobile creates a separate empty record", async () => {
    const victim = await registerHospitalPatient("Victim One", "98765 43210");
    const attackerId = await selfSignUp("Attacker", "9876543210");

    const db = snapshot();
    const victimRow = db.tables["patients"]!.find((p) => p["id"] === victim["id"])!;
    expect(victimRow["user_id"] ?? null).toBeNull();
    const own = db.tables["patients"]!.filter((p) => p["user_id"] === attackerId);
    expect(own).toHaveLength(1);
    expect(own[0]!["lead_source"]).toBe("Self-registered");
    expect(own[0]!["id"]).not.toBe(victim["id"]);
  });

  it("digit-less or malformed mobiles create and link nothing", async () => {
    await registerHospitalPatient("Victim Two", "9123456780");
    const before = snapshot().tables["patients"]!.filter((p) => p["user_id"]).length;
    const ids = [
      await selfSignUp("A", "abc"),
      await selfSignUp("B", ""),
      await selfSignUp("C", "+()- "),
    ];
    const db = snapshot();
    expect(db.tables["patients"]!.filter((p) => ids.includes(String(p["user_id"])))).toHaveLength(
      0,
    );
    expect(db.tables["patients"]!.filter((p) => p["user_id"]).length).toBe(before);
  });
});

describe("SEC-1 front-desk linking (local engine)", () => {
  beforeEach(() => {
    clearSupabaseCloudOverride();
    resetLocalDbWithDemoAccounts();
  });

  it("only admin roles and receptionist may link", () => {
    expect(canLinkPatientAccounts(["receptionist"])).toBe(true);
    expect(canLinkPatientAccounts(["admin"])).toBe(true);
    expect(canLinkPatientAccounts(["telecaller", "marketing"])).toBe(false);
    expect(canLinkPatientAccounts(["patient"])).toBe(false);
    expect(canLinkPatientAccounts(undefined)).toBe(false);
  });

  it("receptionist links after ID check; placeholder and its request merge into the real record", async () => {
    const hospitalRecord = await registerHospitalPatient("Sita Devi", "9876501234");
    const patientId = await selfSignUp("Sita Devi", "9876501234");
    const placeholder = snapshot().tables["patients"]!.find((p) => p["user_id"] === patientId)!;
    await supabase.from("appointments").insert({
      patient_id: String(placeholder["id"]),
      scheduled_at: new Date().toISOString(),
      visit_type: "opd",
    });
    await supabase.auth.signOut();

    await signInAsNewStaff("receptionist");
    const matches = await findPatientAccounts("+91 98765 01234");
    expect(matches.map((m) => m.user_id)).toContain(patientId);

    await expect(
      linkPatientAccount({
        patientId: String(hospitalRecord["id"]),
        userId: patientId,
        identityChecked: false,
      }),
    ).rejects.toThrow(/photo ID|ID in person/i);

    await linkPatientAccount({
      patientId: String(hospitalRecord["id"]),
      userId: patientId,
      identityChecked: true,
    });

    const db = snapshot();
    const owned = db.tables["patients"]!.filter((p) => p["user_id"] === patientId);
    expect(owned.map((p) => p["id"])).toEqual([hospitalRecord["id"]]);
    expect(
      db.tables["appointments"]!.filter((a) => a["patient_id"] === hospitalRecord["id"]).length,
    ).toBeGreaterThanOrEqual(1);
    expect(db.tables["audit_logs"]!.some((a) => a["action"] === "patient.account_linked")).toBe(
      true,
    );
  });

  it("refuses telecallers, patients, staff targets and already-linked records", async () => {
    const recordA = await registerHospitalPatient("Patient A", "9000000001");
    const recordB = await registerHospitalPatient("Patient B", "9000000002");
    const userA = await selfSignUp("Patient A", "9000000001");
    await expect(findPatientAccounts("9000000001")).rejects.toThrow(/not allowed/);
    await supabase.auth.signOut();

    await signInAsNewStaff("telecaller");
    await expect(findPatientAccounts("9000000001")).rejects.toThrow(/not allowed/);
    await supabase.auth.signOut();

    const receptionId = await signInAsNewStaff("receptionist");
    await expect(findPatientAccounts("abc")).rejects.toThrow(/valid 10-digit/);
    await expect(
      linkPatientAccount({
        patientId: String(recordA["id"]),
        userId: receptionId,
        identityChecked: true,
      }),
    ).rejects.toThrow(/staff accounts/);

    await linkPatientAccount({
      patientId: String(recordA["id"]),
      userId: userA,
      identityChecked: true,
    });
    await expect(
      linkPatientAccount({
        patientId: String(recordB["id"]),
        userId: userA,
        identityChecked: true,
      }),
    ).rejects.toThrow(/already linked/);
  });

  it("OTP self-claim is off in local mode", async () => {
    expect(isPhoneOtpClaimEnabled()).toBe(false);
    await expect(claimMyPatientRecord()).rejects.toThrow(/front desk/);
  });
});

describe("SEC-1 cloud wiring calls the SQL RPCs (fetch stubbed, no network)", () => {
  const calls: Array<{ url: string; body: unknown }> = [];

  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
        const payload = url.includes("staff_find_patient_accounts")
          ? []
          : "11111111-1111-1111-1111-111111111111";
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    configureSupabaseCloud({
      mode: "cloud",
      url: "https://sec1-test.example.invalid",
      anonKey: "sb_publishable_test_only",
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearSupabaseCloudOverride();
  });

  it("find + link + claim hit the right endpoints with normalised args", async () => {
    await findPatientAccounts("+91 98765 43210");
    await linkPatientAccount({ patientId: "pat-1", userId: "user-1", identityChecked: true });
    await claimMyPatientRecord(" BH001001 ");

    expect(calls.map((c) => new URL(c.url).pathname)).toEqual([
      "/rest/v1/rpc/staff_find_patient_accounts",
      "/rest/v1/rpc/staff_link_patient_account",
      "/rest/v1/rpc/claim_my_patient_record",
    ]);
    expect(calls[0]!.body).toEqual({ p_mobile: "9876543210" });
    expect(calls[1]!.body).toEqual({
      p_patient_id: "pat-1",
      p_user_id: "user-1",
      p_identity_checked: true,
    });
    expect(calls[2]!.body).toEqual({ p_uhid: "BH001001" });
    for (const c of calls)
      expect(c.url.startsWith("https://sec1-test.example.invalid/")).toBe(true);
  });

  it("does not call the server when the ID check is missing", async () => {
    await expect(
      linkPatientAccount({ patientId: "pat-1", userId: "user-1", identityChecked: false }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});
