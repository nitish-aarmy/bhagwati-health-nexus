import { beforeEach, describe, expect, it } from "vitest";
import {
  clearSupabaseCloudOverride,
  localLinkPatientAccount,
  readLocalDbSnapshot,
  writeLocalDbSnapshot,
} from "@/integrations/supabase/client";
import {
  CONSENT_PURPOSES,
  PRIVACY_NOTICE_VERSION,
  activeConsentByPurpose,
  assertRequiredConsents,
  buildPatientDataExport,
  fileDataRequest,
  listConsents,
  listDataRequests,
  recordConsents,
  resolveDataRequest,
  withdrawConsent,
} from "@/lib/dpdp";
import { DEMO_ADMIN, DEMO_PATIENT, resetLocalDbWithDemoAccounts } from "@/test/demo-accounts";
import { looseSupabase as supabase } from "@/test/loose-supabase";

const PATIENT_ID = "33333333-3333-4333-8333-333333333333";
const PATIENT_USER = "22222222-2222-4222-8222-222222222222";
type Snap = { tables: Record<string, Record<string, unknown>[]> };
const snap = () => JSON.parse(readLocalDbSnapshot()) as Snap;
const signIn = (who: { email: string; password: string }) =>
  supabase.auth.signInWithPassword({ email: who.email, password: who.password });

describe("DPDP-1 consent, export and erasure (offline engine)", () => {
  beforeEach(async () => {
    clearSupabaseCloudOverride();
    window.localStorage.clear();
    resetLocalDbWithDemoAccounts();
    await signIn(DEMO_PATIENT);
  });

  it("treatment consent is required; optional ones are not", () => {
    expect(() => assertRequiredConsents(["reminders"])).toThrow(/Treatment/);
    expect(() => assertRequiredConsents(["treatment"])).not.toThrow();
    expect(CONSENT_PURPOSES.filter((p) => p.required).map((p) => p.id)).toEqual(["treatment"]);
  });

  it("records purpose, notice version, time and actor; withdrawal is one-way", async () => {
    const before = Date.now();
    expect(await recordConsents(PATIENT_ID, ["treatment", "reminders"], "portal")).toBe(2);
    expect(await recordConsents(PATIENT_ID, ["treatment"], "portal")).toBe(0); // already active
    const rows = await listConsents(PATIENT_ID);
    const reminders = rows.find((r) => r.purpose === "reminders")!;
    expect(reminders).toMatchObject({
      notice_version: PRIVACY_NOTICE_VERSION,
      channel: "portal",
      captured_by: PATIENT_USER,
      withdrawn_at: null,
    });
    expect(Date.parse(reminders.granted_at)).toBeGreaterThanOrEqual(before - 1000);

    await withdrawConsent(reminders.id);
    const after = await listConsents(PATIENT_ID);
    const withdrawn = after.find((r) => r.id === reminders.id)!;
    expect(withdrawn.withdrawn_at).not.toBeNull();
    expect(withdrawn.withdrawn_by).toBe(PATIENT_USER);
    expect(activeConsentByPurpose(after).reminders).toBeUndefined();
    expect(activeConsentByPurpose(after).treatment).toBeDefined();

    // Rewriting, un-withdrawing or deleting evidence is refused.
    const rewrite = await supabase
      .from("patient_consents")
      .update({ purpose: "marketing" })
      .eq("id", withdrawn.id);
    expect(rewrite.error?.code).toBe("42501");
    const undo = await supabase
      .from("patient_consents")
      .update({ withdrawn_at: null })
      .eq("id", withdrawn.id);
    expect(undo.error?.code).toBe("42501");
    const del = await supabase.from("patient_consents").delete().eq("id", withdrawn.id);
    expect(del.error?.code).toBe("42501");

    // Re-consent keeps history.
    expect(await recordConsents(PATIENT_ID, ["reminders"], "portal")).toBe(1);
    expect((await listConsents(PATIENT_ID)).filter((r) => r.purpose === "reminders")).toHaveLength(
      2,
    );
  });

  it("exports the patient's own data as JSON", async () => {
    await recordConsents(PATIENT_ID, ["treatment"], "portal");
    const out = await buildPatientDataExport(PATIENT_ID);
    expect(out.format).toBe("bhagwati-health-nexus/patient-export");
    expect(out.patient?.["uhid"]).toBe("BH-26-001001");
    expect(out.records["patient_consents"]).toHaveLength(1);
    expect(Object.keys(out.records)).toEqual(
      expect.arrayContaining(["appointments", "invoices", "lab_orders", "data_subject_requests"]),
    );
    expect(snap().tables["audit_logs"]!.some((a) => a["action"] === "dpdp.self_export")).toBe(true);
  });

  it("erasure: patient files, admin completes; clinical/billing data kept", async () => {
    await recordConsents(PATIENT_ID, ["treatment", "marketing", "reminders"], "portal");
    await fileDataRequest(PATIENT_ID, "erasure", "Remove my address and email");
    await expect(fileDataRequest(PATIENT_ID, "erasure", "again")).rejects.toThrow(
      /already have a pending erasure/,
    );
    const [req] = await listDataRequests(PATIENT_ID);
    expect(req).toMatchObject({ status: "pending", request_type: "erasure" });

    // Patient cannot resolve their own request.
    await expect(resolveDataRequest(req!.id, "completed", "ok")).rejects.toThrow(/administrator/);

    await supabase.auth.signOut();
    await signIn(DEMO_ADMIN);
    await expect(resolveDataRequest(req!.id, "completed", "  ")).rejects.toThrow(/note/);
    await resolveDataRequest(req!.id, "completed", "Contact details cleared");
    await expect(resolveDataRequest(req!.id, "rejected", "x")).rejects.toThrow(/already/);

    const db = snap();
    const patient = db.tables["patients"]!.find((p) => p["id"] === PATIENT_ID)!;
    expect(patient).toMatchObject({
      email: null,
      address: null,
      full_name: "Demo Patient",
      blood_group: "B+",
    });
    const active = db.tables["patient_consents"]!.filter((c) => c["withdrawn_at"] == null);
    expect(active.map((c) => c["purpose"])).toEqual(["treatment"]);
    expect(db.tables["data_subject_requests"]![0]).toMatchObject({
      status: "completed",
      resolution_note: "Contact details cleared",
    });
    expect(
      db.tables["audit_logs"]!.some((a) => a["action"] === "data_subject_requests.update"),
    ).toBe(true);
  });

  it("record merge carries consents and open requests to the real record", async () => {
    await recordConsents(PATIENT_ID, ["treatment", "reminders"], "portal");
    await fileDataRequest(PATIENT_ID, "correction", "Wrong age");
    // Turn the demo record into the patient's own self-registered placeholder
    // and add an unlinked hospital record that already has treatment consent.
    const db = JSON.parse(readLocalDbSnapshot()) as Snap & Record<string, unknown>;
    const placeholder = db.tables["patients"]![0]!;
    Object.assign(placeholder, { lead_source: "Self-registered", created_by: PATIENT_USER });
    const REAL = "44444444-4444-4444-8444-444444444444";
    db.tables["patients"]!.push({ ...placeholder, id: REAL, uhid: "BH-26-009999", user_id: null });
    db.tables["patient_consents"]!.push({
      id: "c-real",
      patient_id: REAL,
      purpose: "treatment",
      notice_version: "desk",
      channel: "front_desk",
      granted_at: new Date().toISOString(),
      withdrawn_at: null,
    });
    expect(writeLocalDbSnapshot(JSON.stringify(db)).ok).toBe(true);

    await supabase.auth.signOut();
    await signIn(DEMO_ADMIN);
    localLinkPatientAccount(REAL, PATIENT_USER, true);

    const after = snap();
    expect(after.tables["patients"]!.some((p) => p["id"] === PATIENT_ID)).toBe(false);
    const consents = after.tables["patient_consents"]!;
    expect(consents.every((c) => c["patient_id"] === REAL)).toBe(true);
    expect(consents).toHaveLength(3);
    const active = consents.filter((c) => c["withdrawn_at"] == null);
    expect(
      active.map((c) => `${String(c["purpose"])}:${String(c["notice_version"])}`).sort(),
    ).toEqual(["reminders:" + PRIVACY_NOTICE_VERSION, "treatment:desk"]);
    expect(after.tables["data_subject_requests"]![0]).toMatchObject({
      patient_id: REAL,
      status: "pending",
    });
  });
});
