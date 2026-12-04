import { resetLocalDbWithDemoAccounts } from "@/test/demo-accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSupabaseCloudOverride,
  configureSupabaseCloud,
  DB_KEY,
  readLocalDbSnapshot,
  resetLocalDb,
  syncLocalDbToSupabaseCloud,
  writeLocalDbSnapshot,
} from "@/integrations/supabase/client";
import { looseSupabase as supabase } from "@/test/loose-supabase";
import {
  ipdAdmissionsQuery,
  pharmacyDispensesQuery,
  pharmacyInventoryQuery,
  referralSummariesQuery,
} from "@/lib/queries";
import { canAccess } from "@/lib/roles";

const ORIGINAL_USER_AGENT = navigator.userAgent;

function setMockUserAgent(value: string) {
  Object.defineProperty(navigator, "userAgent", {
    value,
    configurable: true,
  });
}

describe("Sprint 2 M1: Hybrid DB Schema, Cloud Sync & RBAC Spine", () => {
  beforeEach(() => {
    clearSupabaseCloudOverride();
    resetLocalDbWithDemoAccounts();
    setMockUserAgent(ORIGINAL_USER_AGENT);
  });

  afterEach(() => {
    setMockUserAgent(ORIGINAL_USER_AGENT);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearSupabaseCloudOverride();
    resetLocalDbWithDemoAccounts();
  });

  it("supports ipd_admissions nursing_notes & doctor_notes CRUD and legacy snapshot normalization", async () => {
    const legacySnapshot = JSON.stringify({
      auth_users: [
        {
          id: "u-admin",
          email: "admin@bhagwati.local",
          password: "Admin#Unit-2026",
          created_at: "2026-11-27T08:00:00.000Z",
        },
      ],
      session_user_id: null,
      counters: { uhid: 1002, invoice: 1, audit: 1 },
      tables: {
        profiles: [],
        user_roles: [],
        patients: [
          {
            id: "c836299f-4089-41a6-bf3f-ce44c8e09725",
            uhid: "BH-26-001001",
            full_name: "Abhishek Kumar",
            phone: "9876543210",
            gender: "male",
            created_at: "2026-11-27T08:00:00.000Z",
            updated_at: "2026-11-27T08:00:00.000Z",
          },
        ],
        appointments: [],
        ipd_admissions: [
          {
            id: "764d0687-48d8-4f4e-9e1c-b8eb31521822",
            admission_status: "requested",
            ward: "PRIVATE",
            bed_number: null,
            admitted_at: "2026-10-26T06:50:00.000Z",
            discharged_at: null,
            created_at: "2026-11-27T08:09:36.414Z",
            updated_at: "2026-11-27T08:09:36.414Z",
            patient_id: "c836299f-4089-41a6-bf3f-ce44c8e09725",
            appointment_id: "bd59cfd6-1e58-428a-bb91-4e0c60b53b4d",
          },
        ],
      },
    });

    const imported = writeLocalDbSnapshot(legacySnapshot);
    expect(imported.ok).toBe(true);

    const { data: legacyRows, error: legacyErr } = await supabase
      .from("ipd_admissions")
      .select("*, patients(full_name, uhid, phone)");
    expect(legacyErr).toBeNull();
    expect(legacyRows).toHaveLength(1);
    expect(legacyRows![0]!.ward).toBe("PRIVATE");
    expect(legacyRows![0]!.nursing_notes).toBeNull();
    expect(legacyRows![0]!.doctor_notes).toBeNull();
    expect(legacyRows![0]!.patients?.full_name).toBe("Abhishek Kumar");

    const { data: updated, error: updateErr } = await supabase
      .from("ipd_admissions")
      .update({
        admission_status: "admitted",
        ward: "Private",
        bed_number: "P-102",
        attending_doctor: "Dr. Sushil Pander",
        nursing_notes: "Vitals stable; IV line patent",
        doctor_notes: "Continue IV fluids and monitor temperature",
      })
      .eq("id", "764d0687-48d8-4f4e-9e1c-b8eb31521822")
      .select()
      .single();

    expect(updateErr).toBeNull();
    expect(updated!.ward).toBe("Private");
    expect(updated!.bed_number).toBe("P-102");
    expect(updated!.nursing_notes).toBe("Vitals stable; IV line patent");
    expect(updated!.doctor_notes).toBe("Continue IV fluids and monitor temperature");

    const parsed = JSON.parse(readLocalDbSnapshot()) as {
      tables: { pharmacy_inventory: unknown[]; pharmacy_dispenses: unknown[] };
    };
    expect(Array.isArray(parsed.tables.pharmacy_inventory)).toBe(true);
    expect(Array.isArray(parsed.tables.pharmacy_dispenses)).toBe(true);
  });

  it("supports pharmacy_inventory & pharmacy_dispenses CRUD, composite upsert, filters, and patient joins", async () => {
    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Meera Singh", phone: "9800112233", gender: "female" })
      .select()
      .single();

    const { data: batch, error: invErr } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Paracetamol 650mg",
        generic_name: "Acetaminophen",
        category: "Analgesic",
        manufacturer: "Cipla",
        batch_number: "PCM-2026-A",
        expiry_date: "2027-03-31",
        stock_quantity: 120,
        reorder_level: 20,
        unit_price: 2.5,
        gst_percent: 12,
      })
      .select()
      .single();

    expect(invErr).toBeNull();
    expect(batch!.stock_quantity).toBe(120);
    expect(batch!.notes).toBeNull();

    // Upsert by composite key (medicine_name,batch_number) without id
    const { data: upsertedBatch, error: upsertErr } = await supabase
      .from("pharmacy_inventory")
      .upsert(
        {
          id: undefined,
          medicine_name: "Paracetamol 650mg",
          batch_number: "PCM-2026-A",
          expiry_date: "2027-03-31",
          stock_quantity: 105,
        },
        { onConflict: "medicine_name,batch_number" },
      )
      .select()
      .single();

    expect(upsertErr).toBeNull();
    expect(upsertedBatch!.id).toBe(batch!.id);
    expect(upsertedBatch!.stock_quantity).toBe(105);

    const { data: lowStockCheck } = await supabase
      .from("pharmacy_inventory")
      .select("*")
      .gte("stock_quantity", 100)
      .lte("stock_quantity", 110)
      .is("notes", null);
    expect(lowStockCheck).toHaveLength(1);

    const { data: dispense, error: dispErr } = await supabase
      .from("pharmacy_dispenses")
      .insert({
        patient_id: patient!.id,
        inventory_id: batch!.id,
        medicine_name: batch!.medicine_name,
        batch_number: batch!.batch_number,
        quantity: 15,
        unit_price: 2.5,
        total_amount: 37.5,
        prescription_ref: "Dr. Sushil Pander · Rx #101",
      })
      .select()
      .single();

    expect(dispErr).toBeNull();
    expect(dispense!.quantity).toBe(15);

    const { data: joinedDispenses, error: joinErr } = await supabase
      .from("pharmacy_dispenses")
      .select("*, patients(full_name, uhid, phone)");

    expect(joinErr).toBeNull();
    expect(joinedDispenses).toHaveLength(1);
    expect(joinedDispenses![0]!.patients?.full_name).toBe("Meera Singh");
    expect(joinedDispenses![0]!.patients?.uhid).toBe(patient!.uhid);
  });

  it("supports referral_summaries CRUD, single & multi-row onConflict: summary_id upsert, and patient join", async () => {
    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Rajesh Prasad", phone: "9876500011", gender: "male" })
      .select()
      .single();

    const { data: first, error: firstErr } = await supabase
      .from("referral_summaries")
      .upsert(
        {
          summary_id: "BH/2026/DS-001",
          patient_id: patient!.id,
          patient_name: "Rajesh Prasad",
          summary_mode: "discharge_summary",
          status: "draft",
          draft_snapshot: { finalDiagnosis: "Viral Pyrexia" },
        },
        { onConflict: "summary_id" },
      )
      .single();

    expect(firstErr).toBeNull();
    expect(first!.id).toBeTruthy();
    expect(first!.status).toBe("draft");

    // Re-upsert same summary_id with id: undefined -> updates in place, preserves id
    const { data: second, error: secondErr } = await supabase
      .from("referral_summaries")
      .upsert(
        {
          id: undefined,
          summary_id: "BH/2026/DS-001",
          patient_id: patient!.id,
          patient_name: "Rajesh Prasad",
          summary_mode: "discharge_summary",
          status: "finalized",
          draft_snapshot: { finalDiagnosis: "Recovered Viral Pyrexia" },
        },
        { onConflict: "summary_id" },
      )
      .single();

    expect(secondErr).toBeNull();
    expect(second!.id).toBe(first!.id);
    expect(second!.status).toBe("finalized");

    // Multi-row upsert: one existing summary_id + one new summary_id with null patient_id
    const { data: batchOut, error: batchErr } = await supabase.from("referral_summaries").upsert(
      [
        {
          summary_id: "BH/2026/DS-001",
          patient_name: "Rajesh Prasad",
          status: "archived",
        },
        {
          summary_id: "BH/2026/RS-002",
          patient_id: null,
          patient_name: "Walk-in Referral",
          summary_mode: "referral_summary",
          status: "draft",
        },
      ],
      { onConflict: "summary_id" },
    );

    expect(batchErr).toBeNull();
    expect(batchOut).toHaveLength(2);

    const { data: allRows } = await supabase
      .from("referral_summaries")
      .select("*, patients(full_name, uhid, phone)")
      .order("summary_id", { ascending: true });

    expect(allRows).toHaveLength(2);
    expect(allRows![0]!.summary_id).toBe("BH/2026/DS-001");
    expect(allRows![0]!.status).toBe("archived");
    expect(allRows![0]!.patients?.full_name).toBe("Rajesh Prasad");
    expect(allRows![1]!.summary_id).toBe("BH/2026/RS-002");
    expect(allRows![1]!.patients).toBeNull();

    // Verify user_roles composite upsert with ignoreDuplicates still works cleanly
    const { data: roleRows, error: roleErr } = await supabase
      .from("user_roles")
      .upsert(
        { user_id: "u-test", role: "pharmacist" },
        { onConflict: "user_id,role", ignoreDuplicates: true },
      );
    expect(roleErr).toBeNull();
    expect(roleRows).toHaveLength(1);
  });

  it("syncs referral_summaries (on_conflict=summary_id), pharmacy_inventory before pharmacy_dispenses, and ipd_admissions to cloud", async () => {
    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Sunita Devi", phone: "9812345678", gender: "female" })
      .select()
      .single();

    await supabase.from("ipd_admissions").insert({
      patient_id: patient!.id,
      admission_status: "admitted",
      ward: "General",
      bed_number: "G-04",
      nursing_notes: "Morning vitals normal",
      doctor_notes: "Stable",
    });

    const { data: inv } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Amoxicillin 500mg",
        batch_number: "AMX-01",
        expiry_date: "2027-06-30",
        stock_quantity: 50,
        unit_price: 8,
      })
      .select()
      .single();

    await supabase.from("pharmacy_dispenses").insert({
      patient_id: patient!.id,
      inventory_id: inv!.id,
      medicine_name: "Amoxicillin 500mg",
      batch_number: "AMX-01",
      quantity: 10,
      unit_price: 8,
      total_amount: 80,
    });

    await supabase.from("referral_summaries").insert({
      summary_id: "BH/2026/DS-SYNC-1",
      patient_id: patient!.id,
      patient_name: "Sunita Devi",
      summary_mode: "discharge_summary",
      status: "finalized",
    });

    const requests: Array<{ url: string; method: string }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      requests.push({ url, method: init?.method ?? "GET" });
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", mockFetch);

    configureSupabaseCloud({
      mode: "cloud",
      url: "https://sprint2-sync-test.supabase.co",
      anonKey: "sb_publishable_sprint2_test",
    });

    const syncRes = await syncLocalDbToSupabaseCloud();
    expect(syncRes.ok).toBe(true);
    expect(syncRes.syncedCounts?.["ipd_admissions"]).toBe(1);
    expect(syncRes.syncedCounts?.["pharmacy_inventory"]).toBe(1);
    expect(syncRes.syncedCounts?.["pharmacy_dispenses"]).toBe(1);
    expect(syncRes.syncedCounts?.["referral_summaries"]).toBe(1);

    const restUrls = requests.map((r) => r.url);
    const invIdx = restUrls.findIndex((u) => u.includes("/rest/v1/pharmacy_inventory"));
    const dispIdx = restUrls.findIndex((u) => u.includes("/rest/v1/pharmacy_dispenses"));
    const refUrl = restUrls.find((u) => u.includes("/rest/v1/referral_summaries"));

    expect(invIdx).toBeGreaterThan(-1);
    expect(dispIdx).toBeGreaterThan(invIdx);
    expect(refUrl).toContain("on_conflict=summary_id");
  });

  it("persists latest snapshot to /api/local-db and hydrates from server disk when non-jsdom", async () => {
    setMockUserAgent("Mozilla/5.0 BhagwatiERP-Test");

    const postedBodies: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      if (url === "/api/local-db" && (init?.method ?? "GET") === "POST") {
        postedBodies.push(String(init?.body ?? ""));
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === "/api/local-db" && (init?.method ?? "GET") === "GET") {
        return new Response(
          JSON.stringify({
            auth_users: [],
            session_user_id: null,
            counters: { uhid: 1010, invoice: 5, audit: 2 },
            tables: {
              ipd_admissions: [
                {
                  id: "ipd-disk-1",
                  patient_id: "p-disk-1",
                  admission_status: "requested",
                  ward: "PRIVATE",
                },
              ],
              referral_summaries: [
                {
                  id: "ref-disk-1",
                  summary_id: "BH/2026/DISK-1",
                  patient_name: "Disk Hydrated Patient",
                  status: "draft",
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    // Two synchronous mutations in same microtask turn should flush the latest state
    await supabase.from("pharmacy_inventory").insert({
      medicine_name: "Azithromycin 500mg",
      batch_number: "AZI-1",
      expiry_date: "2027-01-01",
      stock_quantity: 40,
    });
    await supabase.from("referral_summaries").upsert(
      {
        summary_id: "BH/2026/DISK-POST-1",
        patient_name: "Latest Snapshot Patient",
        status: "finalized",
      },
      { onConflict: "summary_id" },
    );

    await Promise.resolve();
    expect(postedBodies.length).toBeGreaterThanOrEqual(1);
    const latestPosted = JSON.parse(postedBodies[postedBodies.length - 1]!) as {
      tables: { referral_summaries: Array<{ summary_id: string }> };
    };
    expect(
      latestPosted.tables.referral_summaries.some((r) => r.summary_id === "BH/2026/DISK-POST-1"),
    ).toBe(true);

    // Test hydrateLocalDbFromServerDisk() with a fresh module instance
    vi.resetModules();
    const freshClient = await import("@/integrations/supabase/client");
    const hydrated = await freshClient.hydrateLocalDbFromServerDisk();
    expect(hydrated).toBe(true);

    const storedRaw = window.localStorage.getItem(DB_KEY);
    expect(storedRaw).toBeTruthy();
    const stored = JSON.parse(storedRaw!) as {
      tables: {
        ipd_admissions: Array<{ nursing_notes: string | null; doctor_notes: string | null }>;
        referral_summaries: Array<{ summary_id: string }>;
        pharmacy_inventory: unknown[];
        pharmacy_dispenses: unknown[];
      };
    };
    expect(stored.tables.ipd_admissions[0]?.nursing_notes).toBeNull();
    expect(stored.tables.ipd_admissions[0]?.doctor_notes).toBeNull();
    expect(stored.tables.referral_summaries[0]?.summary_id).toBe("BH/2026/DISK-1");
    expect(Array.isArray(stored.tables.pharmacy_inventory)).toBe(true);
    expect(Array.isArray(stored.tables.pharmacy_dispenses)).toBe(true);
  });

  it("executes Sprint 2 TanStack queryOptions queryFns and enforces ipd & pharmacy RBAC", async () => {
    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Kiran Devi", phone: "9877711122", gender: "female" })
      .select()
      .single();

    await supabase.from("ipd_admissions").insert({
      patient_id: patient!.id,
      admission_status: "requested",
      ward: "ICU",
    });

    const { data: inv } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Ceftriaxone 1g",
        batch_number: "CEF-99",
        expiry_date: "2026-12-31",
        stock_quantity: 25,
      })
      .select()
      .single();

    await supabase.from("pharmacy_dispenses").insert({
      patient_id: patient!.id,
      inventory_id: inv!.id,
      medicine_name: "Ceftriaxone 1g",
      batch_number: "CEF-99",
      quantity: 2,
      unit_price: 55,
      total_amount: 110,
    });

    await supabase.from("referral_summaries").insert({
      summary_id: "BH/2026/Q-1",
      patient_id: patient!.id,
      patient_name: "Kiran Devi",
    });

    const [ipdRows, invRows, dispRows, refRows] = await Promise.all([
      ipdAdmissionsQuery().queryFn!({} as never),
      pharmacyInventoryQuery().queryFn!({} as never),
      pharmacyDispensesQuery().queryFn!({} as never),
      referralSummariesQuery().queryFn!({} as never),
    ]);

    expect(ipdRows).toHaveLength(1);
    expect(invRows).toHaveLength(1);
    expect(dispRows).toHaveLength(1);
    expect(refRows).toHaveLength(1);

    // RBAC checks for ipd
    expect(canAccess("ipd", ["super_admin"])).toBe(true);
    expect(canAccess("ipd", ["owner"])).toBe(true);
    expect(canAccess("ipd", ["admin"])).toBe(true);
    expect(canAccess("ipd", ["doctor"])).toBe(true);
    expect(canAccess("ipd", ["nurse"])).toBe(true);
    expect(canAccess("ipd", ["receptionist"])).toBe(true);
    expect(canAccess("ipd", ["pharmacist"])).toBe(false);
    expect(canAccess("ipd", ["patient"])).toBe(false);
    expect(canAccess("ipd", [])).toBe(false);

    // RBAC checks for pharmacy
    expect(canAccess("pharmacy", ["super_admin"])).toBe(true);
    expect(canAccess("pharmacy", ["owner"])).toBe(true);
    expect(canAccess("pharmacy", ["admin"])).toBe(true);
    expect(canAccess("pharmacy", ["pharmacist"])).toBe(true);
    expect(canAccess("pharmacy", ["doctor"])).toBe(true);
    expect(canAccess("pharmacy", ["billing"])).toBe(true);
    expect(canAccess("pharmacy", ["accountant"])).toBe(true);
    expect(canAccess("pharmacy", ["nurse"])).toBe(false);
    expect(canAccess("pharmacy", ["patient"])).toBe(false);
    expect(canAccess("pharmacy", [])).toBe(false);
  });

  it("preserves generated id and defaults when insert or first-time upsert passes explicit undefined keys", async () => {
    const { data: upsertedRef, error: refErr } = await supabase
      .from("referral_summaries")
      .upsert(
        {
          id: undefined,
          summary_id: "BH/2026/UNDEF-FIRST-1",
          patient_name: "Undef Upsert Patient",
          status: undefined,
          draft_snapshot: undefined,
        },
        { onConflict: "summary_id" },
      )
      .select()
      .single();

    expect(refErr).toBeNull();
    expect(upsertedRef!.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(upsertedRef!.status).toBe("draft");
    expect(upsertedRef!.draft_snapshot).toEqual({});
    expect(upsertedRef!.created_at).toBeTruthy();
    expect(upsertedRef!.updated_at).toBeTruthy();

    const { data: insertedInv, error: invErr } = await supabase
      .from("pharmacy_inventory")
      .insert({
        id: undefined,
        medicine_name: "Pantoprazole 40mg",
        batch_number: "PAN-UNDEF-1",
        expiry_date: "2027-08-31",
        stock_quantity: undefined,
        reorder_level: undefined,
        unit_price: undefined,
      })
      .select()
      .single();

    expect(invErr).toBeNull();
    expect(insertedInv!.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(insertedInv!.stock_quantity).toBe(0);
    expect(insertedInv!.reorder_level).toBe(10);
    expect(insertedInv!.unit_price).toBe(0);
    expect(insertedInv!.created_at).toBeTruthy();
    expect(insertedInv!.updated_at).toBeTruthy();

    const snapshot = JSON.parse(readLocalDbSnapshot()) as {
      tables: {
        referral_summaries: Array<{ id?: string; summary_id: string; status?: string }>;
        pharmacy_inventory: Array<{
          id?: string;
          batch_number: string;
          stock_quantity?: number;
          reorder_level?: number;
          unit_price?: number;
        }>;
      };
    };
    const storedRef = snapshot.tables.referral_summaries.find(
      (r) => r.summary_id === "BH/2026/UNDEF-FIRST-1",
    );
    expect(storedRef?.id).toBe(upsertedRef!.id);
    expect(storedRef?.status).toBe("draft");

    const storedInv = snapshot.tables.pharmacy_inventory.find(
      (r) => r.batch_number === "PAN-UNDEF-1",
    );
    expect(storedInv?.id).toBe(insertedInv!.id);
    expect(storedInv?.stock_quantity).toBe(0);
    expect(storedInv?.reorder_level).toBe(10);
    expect(storedInv?.unit_price).toBe(0);
  });

  it("preserves existing fields on update() when payload has undefined values", async () => {
    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Geeta Kumari", phone: "9833445566", gender: "female" })
      .select()
      .single();

    const { data: ipd } = await supabase
      .from("ipd_admissions")
      .insert({
        patient_id: patient!.id,
        admission_status: "admitted",
        ward: "General",
        bed_number: "G-02",
        nursing_notes: "Initial nursing note",
        doctor_notes: "Initial doctor note",
      })
      .select()
      .single();

    const { data: updated, error: updateErr } = await supabase
      .from("ipd_admissions")
      .update({
        ward: "Private",
        nursing_notes: undefined,
        doctor_notes: undefined,
      })
      .eq("id", ipd!.id)
      .select()
      .single();

    expect(updateErr).toBeNull();
    expect(updated!.ward).toBe("Private");
    expect(updated!.nursing_notes).toBe("Initial nursing note");
    expect(updated!.doctor_notes).toBe("Initial doctor note");

    const snapshot = JSON.parse(readLocalDbSnapshot()) as {
      tables: {
        ipd_admissions: Array<{
          id: string;
          ward: string | null;
          nursing_notes: string | null;
          doctor_notes: string | null;
        }>;
      };
    };
    const persisted = snapshot.tables.ipd_admissions.find((r) => r.id === ipd!.id);
    expect(persisted?.ward).toBe("Private");
    expect(persisted?.nursing_notes).toBe("Initial nursing note");
    expect(persisted?.doctor_notes).toBe("Initial doctor note");
  });

  it("preserves primary keys on conflicting id vs onConflict upsert and refuses id fallback when conflict key is null", async () => {
    const { data: row1 } = await supabase
      .from("referral_summaries")
      .insert({
        summary_id: "BH/2026/CONFLICT-1",
        patient_name: "Alpha Patient",
        status: "draft",
      })
      .select()
      .single();

    const { data: row2 } = await supabase
      .from("referral_summaries")
      .insert({
        summary_id: "BH/2026/CONFLICT-2",
        patient_name: "Beta Patient",
        status: "draft",
      })
      .select()
      .single();

    // Upserting by summary_id with another row's id must NOT overwrite row1.id
    const { data: merged, error: mergeErr } = await supabase
      .from("referral_summaries")
      .upsert(
        {
          id: row2!.id,
          summary_id: "BH/2026/CONFLICT-1",
          patient_name: "Alpha Updated",
          status: "finalized",
        },
        { onConflict: "summary_id" },
      )
      .select()
      .single();

    expect(mergeErr).toBeNull();
    expect(merged!.id).toBe(row1!.id);
    expect(merged!.patient_name).toBe("Alpha Updated");
    expect(merged!.status).toBe("finalized");

    const { data: afterConflictRows } = await supabase.from("referral_summaries").select("*");
    expect(afterConflictRows).toHaveLength(2);
    expect(new Set(afterConflictRows!.map((r: { id: string }) => r.id)).size).toBe(2);

    // Null conflict key with existing row1.id must NOT fall back to payload.id and overwrite row1
    const { error: nullConflictErr } = await supabase
      .from("referral_summaries")
      .upsert(
        {
          id: row1!.id,
          summary_id: null as unknown as string,
          patient_name: "Should Not Overwrite Alpha",
        },
        { onConflict: "summary_id" },
      )
      .select()
      .single();

    expect(nullConflictErr).not.toBeNull();

    const { data: row1Reloaded } = await supabase
      .from("referral_summaries")
      .select("*")
      .eq("id", row1!.id)
      .single();
    expect(row1Reloaded!.summary_id).toBe("BH/2026/CONFLICT-1");
    expect(row1Reloaded!.patient_name).toBe("Alpha Updated");
  });

  it("populates patients(...) join on insert().select(), update().select(), and upsert().select()", async () => {
    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Vikram Sinha", phone: "9844556677", gender: "male" })
      .select()
      .single();

    const { data: insertedRef, error: insertJoinErr } = await supabase
      .from("referral_summaries")
      .insert({
        summary_id: "BH/2026/JOIN-MUT-1",
        patient_id: patient!.id,
        patient_name: "Vikram Sinha",
        status: "draft",
      })
      .select("*, patients(full_name, uhid, phone)")
      .single();

    expect(insertJoinErr).toBeNull();
    expect(insertedRef!.patients).toEqual({
      full_name: "Vikram Sinha",
      uhid: patient!.uhid,
      phone: "9844556677",
    });

    const { data: updatedRef, error: updateJoinErr } = await supabase
      .from("referral_summaries")
      .update({ status: "finalized" })
      .eq("id", insertedRef!.id)
      .select("*, patients(full_name, uhid, phone)")
      .single();

    expect(updateJoinErr).toBeNull();
    expect(updatedRef!.status).toBe("finalized");
    expect(updatedRef!.patients?.full_name).toBe("Vikram Sinha");
    expect(updatedRef!.patients?.uhid).toBe(patient!.uhid);

    const { data: upsertedRef, error: upsertJoinErr } = await supabase
      .from("referral_summaries")
      .upsert(
        {
          summary_id: "BH/2026/JOIN-MUT-1",
          patient_id: patient!.id,
          patient_name: "Vikram Sinha",
          status: "archived",
        },
        { onConflict: "summary_id" },
      )
      .select("*, patients(full_name, uhid, phone)")
      .single();

    expect(upsertJoinErr).toBeNull();
    expect(upsertedRef!.status).toBe("archived");
    expect(upsertedRef!.patients?.full_name).toBe("Vikram Sinha");

    // Ensure embedded patients object is NOT persisted onto stored table rows
    const snapshot = JSON.parse(readLocalDbSnapshot()) as {
      tables: { referral_summaries: Array<Record<string, unknown>> };
    };
    const stored = snapshot.tables.referral_summaries.find(
      (r) => r["summary_id"] === "BH/2026/JOIN-MUT-1",
    );
    expect(stored && "patients" in stored).toBe(false);
  });

  it("guards numeric range filters (.gt, .gte, .lt, .lte) against empty-string coercion", async () => {
    await supabase.from("pharmacy_inventory").insert([
      {
        medicine_name: "Valid Stock",
        batch_number: "NUM-1",
        expiry_date: "2027-05-01",
        stock_quantity: 5,
      },
      {
        medicine_name: "Zero Stock",
        batch_number: "NUM-0",
        expiry_date: "2027-02-01",
        stock_quantity: 0,
      },
      {
        medicine_name: "Malformed Empty String Stock",
        batch_number: "STR-EMPTY",
        expiry_date: "2027-01-01",
        stock_quantity: "" as unknown as number,
      },
    ]);

    const { data: gteZero } = await supabase
      .from("pharmacy_inventory")
      .select("*")
      .gte("stock_quantity", 0);
    expect(gteZero!.map((r: { batch_number: string }) => r.batch_number).sort()).toEqual([
      "NUM-0",
      "NUM-1",
    ]);

    const { data: gtNegOne } = await supabase
      .from("pharmacy_inventory")
      .select("*")
      .gt("stock_quantity", -1);
    expect(gtNegOne!.map((r: { batch_number: string }) => r.batch_number).sort()).toEqual([
      "NUM-0",
      "NUM-1",
    ]);

    const { data: lteZero } = await supabase
      .from("pharmacy_inventory")
      .select("*")
      .lte("stock_quantity", 0);
    expect(lteZero!.map((r: { batch_number: string }) => r.batch_number)).toEqual(["NUM-0"]);

    const { data: ltTen } = await supabase
      .from("pharmacy_inventory")
      .select("*")
      .lt("stock_quantity", 10);
    expect(ltTen!.map((r: { batch_number: string }) => r.batch_number).sort()).toEqual([
      "NUM-0",
      "NUM-1",
    ]);

    // String date range filters continue to work as expected
    const { data: expiryRange } = await supabase
      .from("pharmacy_inventory")
      .select("*")
      .gte("expiry_date", "2027-02-01");
    expect(expiryRange!.map((r: { batch_number: string }) => r.batch_number).sort()).toEqual([
      "NUM-0",
      "NUM-1",
    ]);
  });

  it("rejects null or missing onConflict keys atomically without inserting duplicate rows", async () => {
    const { data: nullSummaryData, error: nullSummaryErr } = await supabase
      .from("referral_summaries")
      .upsert(
        {
          summary_id: null as unknown as string,
          patient_name: "Null Conflict Patient",
          status: "draft",
        },
        { onConflict: "summary_id" },
      )
      .select();

    expect(nullSummaryData).toBeNull();
    expect(nullSummaryErr).not.toBeNull();
    expect(nullSummaryErr?.message).toContain("summary_id");

    const { data: missingSummaryData, error: missingSummaryErr } = await supabase
      .from("referral_summaries")
      .upsert({ patient_name: "Missing Conflict Patient" }, { onConflict: "summary_id" })
      .select();

    expect(missingSummaryData).toBeNull();
    expect(missingSummaryErr).not.toBeNull();
    expect(missingSummaryErr?.message).toContain("summary_id");

    // Batch upsert atomicity: valid first row must NOT persist when second row misses onConflict key
    const { data: batchData, error: batchErr } = await supabase
      .from("referral_summaries")
      .upsert(
        [
          {
            summary_id: "BH/2026/ATOMIC-OK-1",
            patient_name: "Atomic Valid Row",
            status: "draft",
          },
          {
            summary_id: null as unknown as string,
            patient_name: "Atomic Bad Row",
            status: "draft",
          },
        ],
        { onConflict: "summary_id" },
      )
      .select();

    expect(batchData).toBeNull();
    expect(batchErr).not.toBeNull();

    const { data: storedRefs } = await supabase.from("referral_summaries").select("*");
    expect(storedRefs).toHaveLength(0);

    // Composite onConflict missing batch_number
    const { data: compositeData, error: compositeErr } = await supabase
      .from("pharmacy_inventory")
      .upsert(
        {
          medicine_name: "Paracetamol",
          expiry_date: "2027-01-01",
          stock_quantity: 10,
        },
        { onConflict: "medicine_name,batch_number" },
      )
      .select();

    expect(compositeData).toBeNull();
    expect(compositeErr).not.toBeNull();
    expect(compositeErr?.message).toContain("batch_number");

    const { data: storedInv } = await supabase.from("pharmacy_inventory").select("*");
    expect(storedInv).toHaveLength(0);
  });

  it("rejects explicit id: null in insert(), upsert(), and update() while preserving id: undefined UUID generation", async () => {
    const { data: insNullData, error: insNullErr } = await supabase
      .from("pharmacy_inventory")
      .insert({
        id: null as unknown as string,
        medicine_name: "NullIdMed",
        batch_number: "NID-1",
        expiry_date: "2027-01-01",
      })
      .select()
      .single();

    expect(insNullData).toBeNull();
    expect(insNullErr).not.toBeNull();
    expect(insNullErr?.message).toContain('column "id"');

    // Batch insert atomicity with id: null
    const { data: insBatchData, error: insBatchErr } = await supabase
      .from("pharmacy_inventory")
      .insert([
        {
          medicine_name: "ValidMed",
          batch_number: "VAL-1",
          expiry_date: "2027-01-01",
        },
        {
          id: null as unknown as string,
          medicine_name: "BadNullIdMed",
          batch_number: "NID-2",
          expiry_date: "2027-01-01",
        },
      ])
      .select();

    expect(insBatchData).toBeNull();
    expect(insBatchErr).not.toBeNull();

    // Upsert with id: null (both non-matching and matching existing summary_id)
    const { data: upsNullData, error: upsNullErr } = await supabase
      .from("referral_summaries")
      .upsert(
        {
          id: null as unknown as string,
          summary_id: "BH/2026/ID-NULL-1",
          patient_name: "Null PK Upsert",
        },
        { onConflict: "summary_id" },
      )
      .select();

    expect(upsNullData).toBeNull();
    expect(upsNullErr).not.toBeNull();
    expect(upsNullErr?.message).toContain('column "id"');

    // Insert a valid row with id: undefined -> generates UUID
    const { data: validRef, error: validErr } = await supabase
      .from("referral_summaries")
      .upsert(
        {
          id: undefined,
          summary_id: "BH/2026/ID-VALID-1",
          patient_name: "Valid PK",
        },
        { onConflict: "summary_id" },
      )
      .select()
      .single();

    expect(validErr).toBeNull();
    expect(validRef!.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

    // Subsequent upsert matching existing summary_id with explicit id: null must reject and preserve existing id
    const { data: upsMatchNullData, error: upsMatchNullErr } = await supabase
      .from("referral_summaries")
      .upsert(
        {
          id: null as unknown as string,
          summary_id: "BH/2026/ID-VALID-1",
          patient_name: "Should Not Corrupt",
        },
        { onConflict: "summary_id" },
      )
      .select();

    expect(upsMatchNullData).toBeNull();
    expect(upsMatchNullErr).not.toBeNull();

    // Update with explicit id: null must also reject without mutating row
    const { data: updNullData, error: updNullErr } = await supabase
      .from("referral_summaries")
      .update({ id: null as unknown as string, patient_name: "Corrupt Update" })
      .eq("id", validRef!.id)
      .select();

    expect(updNullData).toBeNull();
    expect(updNullErr).not.toBeNull();

    const { data: reloadedRef } = await supabase.from("referral_summaries").select("*");
    expect(reloadedRef).toHaveLength(1);
    expect(reloadedRef![0]!.id).toBe(validRef!.id);
    expect(reloadedRef![0]!.patient_name).toBe("Valid PK");

    const { data: invRows } = await supabase.from("pharmacy_inventory").select("*");
    expect(invRows).toHaveLength(0);
  });

  it("returns an array for array-payload insert([oneRow]).select() and rejects counters: null in writeLocalDbSnapshot()", async () => {
    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Array Insert Patient", phone: "9855667788", gender: "female" })
      .select()
      .single();

    const { data: inv } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Metformin 500mg",
        batch_number: "MET-1",
        expiry_date: "2027-09-01",
        stock_quantity: 30,
        unit_price: 4,
      })
      .select()
      .single();

    const { data: arrayInsertRows, error: arrErr } = await supabase
      .from("pharmacy_dispenses")
      .insert([
        {
          patient_id: patient!.id,
          inventory_id: inv!.id,
          medicine_name: "Metformin 500mg",
          batch_number: "MET-1",
          quantity: 5,
          unit_price: 4,
          total_amount: 20,
        },
      ])
      .select("*, patients(full_name, uhid, phone)");

    expect(arrErr).toBeNull();
    expect(Array.isArray(arrayInsertRows)).toBe(true);
    expect(arrayInsertRows).toHaveLength(1);
    expect(arrayInsertRows![0]!.patients?.full_name).toBe("Array Insert Patient");

    const { data: singleFromArr, error: singleErr } = await supabase
      .from("pharmacy_inventory")
      .insert([
        {
          medicine_name: "Single Unwrap Med",
          batch_number: "SUM-1",
          expiry_date: "2027-10-01",
        },
      ])
      .select()
      .single();

    expect(singleErr).toBeNull();
    expect(Array.isArray(singleFromArr)).toBe(false);
    expect(singleFromArr!.batch_number).toBe("SUM-1");

    const nullCountersRes = writeLocalDbSnapshot(
      JSON.stringify({ auth_users: [], counters: null, tables: {} }),
    );
    expect(nullCountersRes.ok).toBe(false);
    expect(nullCountersRes.error).toBe("Invalid backup format");

    const arrayCountersRes = writeLocalDbSnapshot(
      JSON.stringify({ auth_users: [], counters: [], tables: {} }),
    );
    expect(arrayCountersRes.ok).toBe(false);
    expect(arrayCountersRes.error).toBe("Invalid backup format");
  });
});
