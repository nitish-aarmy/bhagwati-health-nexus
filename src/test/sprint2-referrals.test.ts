import { resetLocalDbWithDemoAccounts } from "@/test/demo-accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient } from "@tanstack/react-query";
import {
  type AnyRoute,
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";

import {
  clearSupabaseCloudOverride,
  configureSupabaseCloud,
  DB_KEY,
  resetLocalDb,
  supabase,
  syncLocalDbToSupabaseCloud,
} from "@/integrations/supabase/client";
import { referralSummariesQuery } from "@/lib/queries";
import {
  createEmptyDraft,
  normalizeReferralDraft,
} from "@/features/referral-summary/useReferralDraft";
import {
  mergeIpdHandoffIntoDraft,
  normalizeHandoffDate,
  validateReferralSearch,
} from "@/features/referral-summary/handoff";
import { RootContent } from "@/routes/__root";
import { Route as AuthenticatedRoute } from "@/routes/_authenticated/route";
import { buildSummaryQueueItem, doctorDisplayName, readSummaryQueue } from "@/domains/referrals";
import { Route as ReferralsRoute } from "@/routes/_authenticated/referrals";

const ORIGINAL_USER_AGENT = navigator.userAgent;

function setMockUserAgent(value: string) {
  Object.defineProperty(navigator, "userAgent", {
    value,
    configurable: true,
  });
}

async function flushUi(ms = 40) {
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, ms));
  });
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await flushUi(25);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for UI condition`);
}

async function signInStaffAdmin() {
  const { error } = await supabase.auth.signInWithPassword({
    email: "admin@bhagwati.local",
    password: "Admin#Unit-2026",
  });
  if (error) throw error;
}

describe("Sprint 2 M4: Referrals DB Sync (R3) & IPD Handoff Receiver", () => {
  let mountedRoot: Root | null = null;
  let mountedContainer: HTMLDivElement | null = null;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    clearSupabaseCloudOverride();
    window.localStorage.clear();
    resetLocalDbWithDemoAccounts();
    setMockUserAgent(ORIGINAL_USER_AGENT);
  });

  afterEach(() => {
    if (mountedRoot) {
      act(() => {
        mountedRoot?.unmount();
      });
      mountedRoot = null;
    }
    if (mountedContainer) {
      mountedContainer.remove();
      mountedContainer = null;
    }
    setMockUserAgent(ORIGINAL_USER_AGENT);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearSupabaseCloudOverride();
    window.localStorage.clear();
    resetLocalDbWithDemoAccounts();
  });

  async function mountReferralsAt(initialUrl: string) {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });
    const testRootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
      component: () => {
        const ctx = testRootRoute.useRouteContext();
        return createElement(RootContent, { queryClient: ctx.queryClient });
      },
    });
    const testAuthRoute = createRoute({
      getParentRoute: () => testRootRoute,
      id: "_authenticated",
      beforeLoad: AuthenticatedRoute.options.beforeLoad!,
      component: AuthenticatedRoute.options.component!,
    });
    const testReferralsRoute = createRoute({
      getParentRoute: () => testAuthRoute as unknown as AnyRoute,
      path: "/referrals",
      validateSearch: validateReferralSearch,
      beforeLoad: ReferralsRoute.options.beforeLoad!,
      component: ReferralsRoute.options.component!,
    });
    const testRouteTree = testRootRoute.addChildren([
      testAuthRoute.addChildren([testReferralsRoute]),
    ]);

    const history = createMemoryHistory({ initialEntries: [initialUrl] });
    const router = createRouter({
      routeTree: testRouteTree,
      history,
      context: { queryClient },
    });

    await router.load();

    mountedContainer = document.createElement("div");
    document.body.appendChild(mountedContainer);
    mountedRoot = createRoot(mountedContainer);

    await act(async () => {
      mountedRoot!.render(createElement(RouterProvider, { router }));
    });

    await waitForCondition(
      () => mountedContainer?.textContent?.includes("IPD Discharge & Referral Workspace") ?? false,
    );

    return { container: mountedContainer, router, queryClient };
  }

  it("saves draft & ready referral_summaries with onConflict summary_id deduplication and query loading", async () => {
    const { data: patient, error: patientErr } = await supabase
      .from("patients")
      .insert({
        full_name: "Ramesh Verma",
        phone: "9811122233",
        gender: "male",
        age: 52,
      })
      .select()
      .single();
    expect(patientErr).toBeNull();
    expect(patient).toBeTruthy();

    const draftPayload = normalizeReferralDraft(
      {
        ...createEmptyDraft(),
        patientId: patient!.id,
        summaryMode: "discharge_summary",
        admissionId: "adm-sync-1",
        ward: "ICU",
        bedNumber: "102",
        admissionDate: "2026-11-20",
        dischargeDate: "2026-11-27",
        chiefComplaints: ["CHEST PAIN"],
        diagnosis: ["ACUTE GASTRITIS"],
        doctorNotes: "IPD WARD: ICU | BED: 102",
      },
      { patientId: patient!.id },
    );

    const { data: savedDraft, error: draftErr } = await supabase
      .from("referral_summaries")
      .upsert(
        {
          summary_id: "BH/DIS/26-27001",
          patient_id: patient!.id,
          patient_name: "RAMESH VERMA",
          summary_mode: "discharge_summary",
          status: "draft",
          draft_snapshot: draftPayload as never,
        },
        { onConflict: "summary_id" },
      )
      .select()
      .single();

    expect(draftErr).toBeNull();
    expect(savedDraft?.status).toBe("draft");
    expect(savedDraft?.summary_id).toBe("BH/DIS/26-27001");

    const updatedPayload = {
      ...draftPayload,
      diagnosis: ["ACUTE GASTRITIS", "HYPERTENSION"],
      doctorNotes: "IPD WARD: ICU | BED: 102 | FOLLOW UP IN OPD",
    };

    const { data: savedReady, error: readyErr } = await supabase
      .from("referral_summaries")
      .upsert(
        {
          summary_id: "BH/DIS/26-27001",
          patient_id: patient!.id,
          patient_name: "RAMESH VERMA",
          summary_mode: "discharge_summary",
          status: "ready",
          draft_snapshot: updatedPayload as never,
        },
        { onConflict: "summary_id" },
      )
      .select()
      .single();

    expect(readyErr).toBeNull();
    expect(savedReady?.id).toBe(savedDraft?.id);
    expect(savedReady?.status).toBe("ready");

    const loadedRows = await referralSummariesQuery().queryFn!({} as never);
    expect(loadedRows).toHaveLength(1);
    expect(loadedRows[0]?.summary_id).toBe("BH/DIS/26-27001");
    expect(loadedRows[0]?.status).toBe("ready");

    const restored = normalizeReferralDraft(
      loadedRows[0]?.draft_snapshot as Record<string, unknown>,
    );
    expect(restored.admissionId).toBe("adm-sync-1");
    expect(restored.ward).toBe("ICU");
    expect(restored.bedNumber).toBe("102");
    expect(restored.diagnosis).toEqual(["ACUTE GASTRITIS", "HYPERTENSION"]);
  });

  it("persists /referrals snapshot to /api/local-db and syncs via syncLocalDbToSupabaseCloud()", async () => {
    setMockUserAgent("Mozilla/5.0 BhagwatiERP-Test");

    const postedBodies: string[] = [];
    const cloudCalls: Array<{ url: string; body: string }> = [];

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
        return new Response(postedBodies[postedBodies.length - 1] ?? "{}", {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.startsWith("https://sprint2-referrals.supabase.co/rest/v1/")) {
        cloudCalls.push({ url, body: String(init?.body ?? "") });
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("Not Found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Sita Devi", phone: "9822233344", gender: "female" })
      .select()
      .single();

    const snapshot = normalizeReferralDraft({
      ...createEmptyDraft(),
      patientId: patient!.id,
      summaryMode: "discharge_summary",
      admissionId: "adm-cloud-1",
      ward: "Private",
      bedNumber: "P-104",
      admissionDate: "2026-11-21",
      dischargeDate: "2026-11-27",
      doctorName: "DR ANUP KUMAR",
      doctors: [{ id: "doc-1", name: "DR ANUP KUMAR", degree: "MS", details: "" }],
    });

    await supabase.from("referral_summaries").upsert(
      {
        summary_id: "BH/DIS/26-27009",
        patient_id: patient!.id,
        patient_name: "SITA DEVI",
        summary_mode: "discharge_summary",
        status: "ready",
        draft_snapshot: snapshot as never,
      },
      { onConflict: "summary_id" },
    );

    await Promise.resolve();
    expect(postedBodies.length).toBeGreaterThanOrEqual(1);
    const latestSnapshot = JSON.parse(postedBodies[postedBodies.length - 1]!) as {
      tables: { referral_summaries: Array<{ summary_id: string; status: string }> };
    };
    expect(latestSnapshot.tables.referral_summaries).toHaveLength(1);
    expect(latestSnapshot.tables.referral_summaries[0]?.summary_id).toBe("BH/DIS/26-27009");

    configureSupabaseCloud({
      mode: "cloud",
      url: "https://sprint2-referrals.supabase.co",
      anonKey: "sb_publishable_referrals_test",
    });

    const syncRes = await syncLocalDbToSupabaseCloud();
    expect(syncRes.ok).toBe(true);
    expect(syncRes.syncedCounts?.["referral_summaries"]).toBe(1);

    const refSyncCall = cloudCalls.find((c) => c.url.includes("/rest/v1/referral_summaries"));
    expect(refSyncCall).toBeTruthy();
    expect(refSyncCall?.url).toContain("on_conflict=summary_id");
    const syncedRows = JSON.parse(refSyncCall!.body) as Array<{
      summary_id: string;
      status: string;
      draft_snapshot: { ward?: string; bedNumber?: string };
    }>;
    expect(syncedRows[0]?.summary_id).toBe("BH/DIS/26-27009");
    expect(syncedRows[0]?.status).toBe("ready");
    expect(syncedRows[0]?.draft_snapshot.ward).toBe("Private");
    expect(syncedRows[0]?.draft_snapshot.bedNumber).toBe("P-104");

    // Verify disk hydration restores the referral_summaries row
    vi.resetModules();
    const freshClient = await import("@/integrations/supabase/client");
    const hydrated = await freshClient.hydrateLocalDbFromServerDisk();
    expect(hydrated).toBe(true);
    const diskDb = JSON.parse(window.localStorage.getItem(DB_KEY)!) as {
      tables: { referral_summaries: Array<{ summary_id: string }> };
    };
    expect(diskDb.tables.referral_summaries[0]?.summary_id).toBe("BH/DIS/26-27009");
  });

  it("validates search params cleanly (including numeric bedNumber) and normalizes IPD handoff dates/doctor/ward", () => {
    expect(validateReferralSearch({})).toEqual({});

    const parsed = validateReferralSearch({
      patientId: " p-101 ",
      admissionId: "adm-201",
      mode: "discharge_summary",
      admittedAt: "2026-11-20T08:30:00.000Z",
      dischargedAt: "2026-11-27T14:15:00Z",
      doctorName: "Dr. Anup Kumar",
      ward: "ICU",
      bedNumber: 102,
    });

    expect(parsed).toEqual({
      patientId: "p-101",
      admissionId: "adm-201",
      mode: "discharge_summary",
      admittedAt: "2026-11-20T08:30:00.000Z",
      dischargedAt: "2026-11-27T14:15:00Z",
      doctorName: "Dr. Anup Kumar",
      ward: "ICU",
      bedNumber: "102",
    });

    const invalidParsed = validateReferralSearch({
      patientId: "   ",
      mode: "unknown_mode",
      bedNumber: null,
    });
    expect(invalidParsed).toEqual({});
    expect(normalizeHandoffDate("2026-11-20T08:30:00.000Z")).toBe("2026-11-20");

    const merged = mergeIpdHandoffIntoDraft(createEmptyDraft(), parsed, () => "doc-handoff-1");
    expect(merged.applied).toBe(true);
    expect(merged.preservedExisting).toBe(false);
    expect(merged.nextDraft.summaryMode).toBe("discharge_summary");
    expect(merged.nextDraft.admissionId).toBe("adm-201");
    expect(merged.nextDraft.admissionDate).toBe("2026-11-20");
    expect(merged.nextDraft.dischargeDate).toBe("2026-11-27");
    expect(merged.nextDraft.dischargedToHome).toBe(true);
    expect(merged.nextDraft.doctorName).toBe("DR. ANUP KUMAR");
    expect(merged.nextDraft.doctors).toEqual([
      { id: "doc-handoff-1", name: "DR. ANUP KUMAR", degree: "", details: "" },
    ]);
    expect(merged.nextDraft.ward).toBe("ICU");
    expect(merged.nextDraft.bedNumber).toBe("102");
    expect(merged.nextDraft.doctorNotes).toBe("IPD WARD: ICU | BED: 102");
  });

  it("does not clobber customized drafts on conflicting handoff, while filling empty fields on matching admissionId", () => {
    const customizedDraft = {
      ...createEmptyDraft(),
      patientId: "p-1",
      summaryMode: "referral_summary" as const,
      admissionId: "adm-1",
      admissionDate: "2026-10-01",
      doctorName: "DR CUSTOM SURGEON",
      doctors: [{ id: "d-custom", name: "DR CUSTOM SURGEON", degree: "MS", details: "" }],
      chiefComplaints: ["ABDOMINAL PAIN"],
      doctorNotes: "Custom post-op dressing note",
    };

    const conflicting = mergeIpdHandoffIntoDraft(
      customizedDraft,
      {
        patientId: "p-1",
        admissionId: "adm-2",
        mode: "discharge_summary",
        admittedAt: "2026-11-20T08:00:00Z",
        dischargedAt: "2026-11-27T08:00:00Z",
        doctorName: "Dr. Other",
        ward: "General",
        bedNumber: "G-05",
      },
      () => "doc-2",
    );

    expect(conflicting.applied).toBe(false);
    expect(conflicting.preservedExisting).toBe(true);
    expect(conflicting.nextDraft).toEqual(customizedDraft);

    const partialSameAdmission = {
      ...createEmptyDraft(),
      patientId: "p-1",
      admissionId: "adm-1",
      admissionDate: "2026-11-20",
      chiefComplaints: ["FEVER"],
    };

    const filledSame = mergeIpdHandoffIntoDraft(
      partialSameAdmission,
      {
        patientId: "p-1",
        admissionId: "adm-1",
        mode: "discharge_summary",
        admittedAt: "2026-11-20T08:00:00Z",
        dischargedAt: "2026-11-27T11:30:00Z",
        ward: "Private",
        bedNumber: "P-02",
      },
      () => "doc-3",
    );

    expect(filledSame.applied).toBe(true);
    expect(filledSame.preservedExisting).toBe(false);
    expect(filledSame.nextDraft.chiefComplaints).toEqual(["FEVER"]);
    expect(filledSame.nextDraft.dischargeDate).toBe("2026-11-27");
    expect(filledSame.nextDraft.ward).toBe("Private");
    expect(filledSame.nextDraft.bedNumber).toBe("P-02");
    expect(filledSame.nextDraft.doctorNotes).toBe("IPD WARD: PRIVATE | BED: P-02");
  });

  it("mounts /referrals with IPD handoff params, saves draft -> ready via DB, guards missing patient, and loads saved summaries", async () => {
    await signInStaffAdmin();

    const { data: patient } = await supabase
      .from("patients")
      .insert({
        full_name: "Meena Kumari",
        phone: "9833344455",
        gender: "female",
        age: 38,
      })
      .select()
      .single();
    expect(patient).toBeTruthy();

    // 1. Direct /referrals visit: missing-patient guard blocks Save without DB/localStorage writes
    const direct = await mountReferralsAt("/referrals");
    expect(direct.container.textContent).toContain("Not selected");

    const saveBtnsDirect = Array.from(direct.container.querySelectorAll("button")).filter(
      (btn) => btn.textContent?.trim() === "Save",
    );
    expect(saveBtnsDirect.length).toBeGreaterThanOrEqual(1);
    await act(async () => {
      saveBtnsDirect[0]!.click();
    });
    await flushUi(50);

    const rowsAfterBlockedSave = await referralSummariesQuery().queryFn!({} as never);
    expect(rowsAfterBlockedSave).toHaveLength(0);
    expect(readSummaryQueue()).toHaveLength(0);

    act(() => {
      mountedRoot?.unmount();
      mountedRoot = null;
    });
    mountedContainer?.remove();
    mountedContainer = null;

    // 2. IPD handoff navigation pre-fills patient, dates, doctor, ward/bed & saves draft -> ready
    const handoffUrl = `/referrals?patientId=${patient!.id}&admissionId=adm-ui-1&mode=discharge_summary&admittedAt=2026-11-20T09:00:00Z&dischargedAt=2026-11-27T11:00:00Z&doctorName=Dr.%20Anup%20Kumar&ward=ICU&bedNumber=102`;
    const handoffMount = await mountReferralsAt(handoffUrl);

    await waitForCondition(() => {
      const admissionInput = handoffMount.container.querySelector(
        "#admissionDate",
      ) as HTMLInputElement | null;
      return admissionInput?.value === "2026-11-20";
    });

    const admissionInput = handoffMount.container.querySelector(
      "#admissionDate",
    ) as HTMLInputElement;
    const dischargeInput = handoffMount.container.querySelector(
      "#dischargeDate",
    ) as HTMLInputElement;
    const doctorNotesInput = handoffMount.container.querySelector(
      "#doctorNotes",
    ) as HTMLTextAreaElement;

    expect(admissionInput.value).toBe("2026-11-20");
    expect(dischargeInput.value).toBe("2026-11-27");
    expect(doctorNotesInput.value).toBe("IPD WARD: ICU | BED: 102");
    expect(handoffMount.container.textContent).toContain("Meena Kumari");
    expect(handoffMount.container.textContent).toContain("DR. ANUP KUMAR");
    expect(handoffMount.container.textContent).toContain("ICU · 102");

    const saveDraftBtn = Array.from(handoffMount.container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Save as draft",
    );
    expect(saveDraftBtn).toBeTruthy();

    await act(async () => {
      saveDraftBtn!.click();
    });

    await waitForCondition(() => handoffMount.container.textContent?.includes("Draft") ?? false);

    let dbRows = await referralSummariesQuery().queryFn!({} as never);
    expect(dbRows).toHaveLength(1);
    const savedSummaryId = dbRows[0]!.summary_id;
    expect(dbRows[0]?.status).toBe("draft");
    expect(dbRows[0]?.patient_id).toBe(patient!.id);

    // Promote same summary to Ready via Save button -> updates existing summary_id without duplicate
    const saveReadyBtn = Array.from(handoffMount.container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Save",
    );
    expect(saveReadyBtn).toBeTruthy();

    await act(async () => {
      saveReadyBtn!.click();
    });

    await waitForCondition(() => handoffMount.container.textContent?.includes("Ready") ?? false);

    dbRows = await referralSummariesQuery().queryFn!({} as never);
    expect(dbRows).toHaveLength(1);
    expect(dbRows[0]?.summary_id).toBe(savedSummaryId);
    expect(dbRows[0]?.status).toBe("ready");
    expect(handoffMount.container.textContent).toContain("MEENA KUMARI");

    const { data: auditRows } = await supabase
      .from("audit_logs")
      .select("action, entity")
      .eq("entity", "referral_summaries");
    expect((auditRows ?? []).map((row: { action: string }) => row.action)).toEqual(
      expect.arrayContaining(["referral_summary.draft_saved", "referral_summary.saved"]),
    );

    // Click "New Summary", then "Load into Editor" to verify loading restores the saved summary
    const newSummaryBtn = Array.from(handoffMount.container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "New Summary",
    );
    expect(newSummaryBtn).toBeTruthy();
    await act(async () => {
      newSummaryBtn!.click();
    });
    await flushUi(50);
    expect((handoffMount.container.querySelector("#admissionDate") as HTMLInputElement).value).toBe(
      "",
    );

    const loadBtn = Array.from(handoffMount.container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Load into Editor",
    );
    expect(loadBtn).toBeTruthy();
    await act(async () => {
      loadBtn!.click();
    });

    await waitForCondition(() => {
      const inp = handoffMount.container.querySelector("#admissionDate") as HTMLInputElement | null;
      return inp?.value === "2026-11-20";
    });
    expect(
      (handoffMount.container.querySelector("#doctorNotes") as HTMLTextAreaElement).value,
    ).toBe("IPD WARD: ICU | BED: 102");
  });

  it("handles unknown patientId in handoff URL safely without writing localStorage draft keys", async () => {
    await signInStaffAdmin();

    const unknownMount = await mountReferralsAt(
      "/referrals?patientId=unknown-patient-999&mode=discharge_summary&ward=ICU&bedNumber=99",
    );

    await flushUi(120);
    expect(unknownMount.container.textContent).toContain("Not selected");
    expect(window.localStorage.getItem("bhagwati:referral-draft:unknown-patient-999")).toBeNull();
  });

  it("migrates legacy localStorage queue items into referral_summaries without clobbering existing DB rows", async () => {
    await signInStaffAdmin();

    const { data: patient } = await supabase
      .from("patients")
      .insert({
        full_name: "Kiran Devi",
        phone: "9844455566",
        gender: "female",
        age: 44,
      })
      .select()
      .single();
    expect(patient).toBeTruthy();

    await supabase.from("referral_summaries").upsert(
      {
        summary_id: "BH/DIS/26-27100",
        patient_id: patient!.id,
        patient_name: "KIRAN DEVI",
        summary_mode: "discharge_summary",
        status: "ready",
        draft_snapshot: normalizeReferralDraft({
          ...createEmptyDraft(),
          patientId: patient!.id,
          diagnosis: ["DB AUTHORITATIVE"],
        }) as never,
      },
      { onConflict: "summary_id" },
    );

    const legacyExisting = buildSummaryQueueItem({
      patientId: patient!.id,
      patientName: "Kiran Devi",
      summaryMode: "discharge_summary",
      status: "draft",
      summaryId: "BH/DIS/26-27100",
      draft: { diagnosis: ["STALE LOCAL"] },
    });
    const legacyNew = buildSummaryQueueItem({
      patientId: patient!.id,
      patientName: "Kiran Devi",
      summaryMode: "referral_summary",
      status: "saved",
      summaryId: "BH/REF/26-27101",
      draft: { referralReason: "NEEDS CARDIOLOGY REVIEW" },
    });
    window.localStorage.setItem(
      "bhagwati:discharge-summary-queue",
      JSON.stringify([legacyExisting, legacyNew]),
    );

    await mountReferralsAt("/referrals");

    await waitForCondition(() => {
      return mountedContainer?.textContent?.includes("BH/REF/26-27101") ?? false;
    });

    const migratedRows = await referralSummariesQuery().queryFn!({} as never);
    expect(migratedRows).toHaveLength(2);
    const existingRow = migratedRows.find(
      (r: { summary_id: string }) => r.summary_id === "BH/DIS/26-27100",
    );
    const newRow = migratedRows.find(
      (r: { summary_id: string }) => r.summary_id === "BH/REF/26-27101",
    );
    expect(existingRow?.status).toBe("ready");
    expect((existingRow?.draft_snapshot as { diagnosis?: string[] })?.diagnosis).toEqual([
      "DB AUTHORITATIVE",
    ]);
    expect(newRow?.status).toBe("ready");
    expect(newRow?.summary_mode).toBe("referral_summary");
  });

  it("preserves backward compatibility of example.test.ts exports", () => {
    const label = doctorDisplayName({
      id: "d1",
      name: "DR ANUP KUMAR",
      degree: "MS",
      speciality: "GENERAL SURGERY",
      details: "CONSULTANT",
    });
    expect(label).toContain("GENERAL SURGERY");

    const item = buildSummaryQueueItem({
      patientId: "p-1",
      patientName: "Asha singh",
      summaryMode: "discharge_summary",
      status: "saved",
      draft: { chiefComplaints: ["Fever"] },
    });
    expect(item.patientName).toBe("ASHA SINGH");
    expect(item.status).toBe("saved");
    expect(item.draftSnapshot?.chiefComplaints).toEqual(["Fever"]);

    window.localStorage.setItem("bhagwati:discharge-summary-queue", JSON.stringify([item]));
    expect(readSummaryQueue()).toHaveLength(1);
  });

  it("avoids nextSummaryId collision across fresh localStorage devices when DB already has matching summary IDs", async () => {
    await signInStaffAdmin();

    const now = new Date();
    const startYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    const fy = `${String(startYear).slice(-2)}-${String(startYear + 1).slice(-2)}`;
    const existingSummaryId = `BH/DIS/${fy}001`;
    const expectedNextId = `BH/DIS/${fy}002`;

    const { data: patientA } = await supabase
      .from("patients")
      .insert({
        full_name: "Patient Alpha",
        phone: "9810000001",
        gender: "male",
        age: 40,
      })
      .select()
      .single();
    const { data: patientB } = await supabase
      .from("patients")
      .insert({
        full_name: "Patient Beta",
        phone: "9810000002",
        gender: "female",
        age: 35,
      })
      .select()
      .single();
    expect(patientA).toBeTruthy();
    expect(patientB).toBeTruthy();

    await supabase.from("referral_summaries").upsert(
      {
        summary_id: existingSummaryId,
        patient_id: patientA!.id,
        patient_name: "PATIENT ALPHA",
        summary_mode: "discharge_summary",
        status: "ready",
        draft_snapshot: normalizeReferralDraft({
          ...createEmptyDraft(),
          patientId: patientA!.id,
          diagnosis: ["ALPHA DIAGNOSIS"],
        }) as never,
      },
      { onConflict: "summary_id" },
    );

    // Simulate a fresh workstation with no sequence counter in localStorage
    window.localStorage.removeItem("bhagwati:summary-sequence");

    const mount = await mountReferralsAt(
      `/referrals?patientId=${patientB!.id}&admissionId=adm-beta-1&mode=discharge_summary&admittedAt=2026-11-22`,
    );

    await waitForCondition(() => mount.container.textContent?.includes("Patient Beta") ?? false);

    const saveBtn = Array.from(mount.container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Save",
    );
    expect(saveBtn).toBeTruthy();

    await act(async () => {
      saveBtn!.click();
    });

    await waitForCondition(() => mount.container.textContent?.includes(expectedNextId) ?? false);

    const rows = await referralSummariesQuery().queryFn!({} as never);
    expect(rows).toHaveLength(2);
    const alphaRow = rows.find((r: { summary_id: string }) => r.summary_id === existingSummaryId);
    const betaRow = rows.find((r: { summary_id: string }) => r.summary_id === expectedNextId);
    expect(alphaRow?.patient_id).toBe(patientA!.id);
    expect(alphaRow?.patient_name).toBe("PATIENT ALPHA");
    expect(betaRow?.patient_id).toBe(patientB!.id);
    expect(betaRow?.patient_name).toBe("PATIENT BETA");
  });

  it("updates existing draft in place after Save as draft -> reload/remount -> Save without creating duplicate rows", async () => {
    await signInStaffAdmin();

    const { data: patient } = await supabase
      .from("patients")
      .insert({
        full_name: "Reload Test Patient",
        phone: "9810000003",
        gender: "female",
        age: 45,
      })
      .select()
      .single();
    expect(patient).toBeTruthy();

    const handoffUrl = `/referrals?patientId=${patient!.id}&admissionId=adm-reload-1&mode=discharge_summary&admittedAt=2026-11-20`;
    const firstMount = await mountReferralsAt(handoffUrl);

    await waitForCondition(() => {
      const admissionInput = firstMount.container.querySelector(
        "#admissionDate",
      ) as HTMLInputElement | null;
      return admissionInput?.value === "2026-11-20";
    });

    const saveDraftBtn = Array.from(firstMount.container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Save as draft",
    );
    expect(saveDraftBtn).toBeTruthy();
    await act(async () => {
      saveDraftBtn!.click();
    });

    await waitForCondition(() => firstMount.container.textContent?.includes("Draft") ?? false);

    const rowsAfterDraft = await referralSummariesQuery().queryFn!({} as never);
    expect(rowsAfterDraft).toHaveLength(1);
    const firstSummaryId = rowsAfterDraft[0]!.summary_id;
    expect(rowsAfterDraft[0]?.status).toBe("draft");

    // Simulate page reload / re-navigation (unmount React, keep localStorage & DB intact)
    act(() => {
      mountedRoot?.unmount();
      mountedRoot = null;
    });
    mountedContainer?.remove();
    mountedContainer = null;

    const secondMount = await mountReferralsAt(handoffUrl);
    await waitForCondition(
      () =>
        secondMount.container.textContent?.includes(`Editing saved summary: ${firstSummaryId}`) ??
        false,
    );

    const saveReadyBtn = Array.from(secondMount.container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Save",
    );
    expect(saveReadyBtn).toBeTruthy();
    await act(async () => {
      saveReadyBtn!.click();
    });

    await waitForCondition(() => secondMount.container.textContent?.includes("Ready") ?? false);

    const rowsAfterReloadSave = await referralSummariesQuery().queryFn!({} as never);
    expect(rowsAfterReloadSave).toHaveLength(1);
    expect(rowsAfterReloadSave[0]?.summary_id).toBe(firstSummaryId);
    expect(rowsAfterReloadSave[0]?.status).toBe("ready");
  });

  it("handles malformed draft_snapshot arrays/types cleanly in normalizeReferralDraft and Load into Editor", async () => {
    const malformedNormalized = normalizeReferralDraft({
      investigations: [
        null,
        {
          id: "inv-1",
          testId: "cbc",
          testName: "CBC",
          reportAttached: true,
          parameters: [null, { id: "p-1", name: "HB", result: null }],
        },
      ] as never,
      surgicalProcedures: [null, { id: null, procedure: 123, finding: null }] as never,
      doctors: [null, { id: "doc-num", name: 123 }] as never,
      medication: [null] as never,
      savedMedicationEntries: [null] as never,
      followUpDays: null as never,
      customFollowUpDays: null as never,
    });

    expect(malformedNormalized.investigations).toHaveLength(1);
    expect(malformedNormalized.investigations[0]?.parameters).toEqual([
      { id: "p-1", name: "HB", result: "" },
    ]);
    expect(malformedNormalized.surgicalProcedures).toHaveLength(1);
    expect(malformedNormalized.surgicalProcedures[0]?.procedure).toBe("123");
    expect(malformedNormalized.doctors).toEqual([
      { id: "doc-num", name: "123", degree: "", speciality: "", details: "" },
    ]);
    expect(malformedNormalized.medication).toHaveLength(1);
    expect(malformedNormalized.savedMedicationEntries).toHaveLength(0);
    expect(malformedNormalized.followUpDays).toBe(0);
    expect(malformedNormalized.customFollowUpDays).toBe(0);

    const invalidFollowUp = normalizeReferralDraft({
      followUpDays: 99 as never,
      customFollowUpDays: -5,
    });
    expect(invalidFollowUp.followUpDays).toBe(0);
    expect(invalidFollowUp.customFollowUpDays).toBe(0);

    await signInStaffAdmin();
    const { data: patient } = await supabase
      .from("patients")
      .insert({
        full_name: "Malformed Snapshot Patient",
        phone: "9810000004",
        gender: "male",
        age: 60,
      })
      .select()
      .single();
    expect(patient).toBeTruthy();

    await supabase.from("referral_summaries").upsert(
      {
        summary_id: "BH/DIS/26-27999",
        patient_id: patient!.id,
        patient_name: "MALFORMED SNAPSHOT PATIENT",
        summary_mode: "discharge_summary",
        status: "draft",
        draft_snapshot: {
          investigations: [null],
          surgicalProcedures: [null],
          doctors: [{ id: "d1", name: 123 }],
          followUpDays: null,
          customFollowUpDays: null,
        } as never,
      },
      { onConflict: "summary_id" },
    );

    const mount = await mountReferralsAt("/referrals");
    await waitForCondition(() => mount.container.textContent?.includes("BH/DIS/26-27999") ?? false);

    const loadBtn = Array.from(mount.container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Load into Editor",
    );
    expect(loadBtn).toBeTruthy();
    await act(async () => {
      loadBtn!.click();
    });

    await waitForCondition(
      () =>
        mount.container.textContent?.includes("Editing saved summary: BH/DIS/26-27999") ?? false,
    );
  });

  it("rejects impossible calendar dates and preserves local date for non-ISO strings in normalizeHandoffDate", () => {
    expect(normalizeHandoffDate("2026-02-30")).toBe("");
    expect(normalizeHandoffDate("2026-02-29")).toBe("");
    expect(normalizeHandoffDate("2024-02-29")).toBe("2024-02-29");
    expect(normalizeHandoffDate("2026-02-30T08:00:00Z")).toBe("");
    expect(normalizeHandoffDate("2026-04-31")).toBe("");
    expect(normalizeHandoffDate("Nov 20, 2026")).toBe("2026-11-20");
  });

  it("prevents cross-admission mixing when draft has admissionId/ward/bedNumber without clinical fields", () => {
    const partialAdmissionDraft = {
      ...createEmptyDraft(),
      patientId: "p-1",
      admissionId: "adm-1",
      ward: "ICU",
      bedNumber: "102",
    };

    const crossAdmission = mergeIpdHandoffIntoDraft(
      partialAdmissionDraft,
      {
        patientId: "p-1",
        admissionId: "adm-2",
        mode: "discharge_summary",
        admittedAt: "2026-11-25",
        ward: "General",
        bedNumber: "G-05",
      },
      () => "doc-cross",
    );

    expect(crossAdmission.applied).toBe(false);
    expect(crossAdmission.preservedExisting).toBe(true);
    expect(crossAdmission.nextDraft).toEqual(partialAdmissionDraft);

    const sameAdmission = mergeIpdHandoffIntoDraft(
      partialAdmissionDraft,
      {
        patientId: "p-1",
        admissionId: "adm-1",
        mode: "discharge_summary",
        admittedAt: "2026-11-25",
        ward: "ICU",
        bedNumber: "102",
      },
      () => "doc-same",
    );

    expect(sameAdmission.applied).toBe(true);
    expect(sameAdmission.preservedExisting).toBe(false);
    expect(sameAdmission.nextDraft.admissionId).toBe("adm-1");
    expect(sameAdmission.nextDraft.admissionDate).toBe("2026-11-25");
    expect(sameAdmission.nextDraft.doctorNotes).toBe("IPD WARD: ICU | BED: 102");
  });

  it("handoff mode fills summaryMode on an empty draft but never switches mode on a customized draft", () => {
    // Empty draft: handoff mode should fill summaryMode
    const emptyFilled = mergeIpdHandoffIntoDraft(
      createEmptyDraft(),
      {
        patientId: "p-1",
        admissionId: "adm-1",
        mode: "referral_summary",
        admittedAt: "2026-11-20",
        dischargedAt: "2026-11-27",
        ward: "ICU",
        bedNumber: "102",
      },
      () => "doc-1",
    );
    expect(emptyFilled.applied).toBe(true);
    expect(emptyFilled.preservedExisting).toBe(false);
    expect(emptyFilled.nextDraft.summaryMode).toBe("referral_summary");
    expect(emptyFilled.nextDraft.admissionId).toBe("adm-1");
    expect(emptyFilled.nextDraft.ward).toBe("ICU");
    expect(emptyFilled.nextDraft.bedNumber).toBe("102");

    // Customized draft with matching admissionId: empty fields filled, but summaryMode NOT switched
    const customizedDraft = {
      ...createEmptyDraft(),
      patientId: "p-1",
      summaryMode: "referral_summary" as const,
      admissionId: "adm-1",
      admissionDate: "2026-10-01",
      doctorName: "DR CUSTOM SURGEON",
      doctors: [{ id: "d-custom", name: "DR CUSTOM SURGEON", degree: "MS", details: "" }],
      chiefComplaints: ["ABDOMINAL PAIN"],
      doctorNotes: "Custom post-op dressing note",
    };

    const matchingHandoff = mergeIpdHandoffIntoDraft(
      customizedDraft,
      {
        patientId: "p-1",
        admissionId: "adm-1",
        mode: "discharge_summary",
        admittedAt: "2026-11-20T08:00:00Z",
        dischargedAt: "2026-11-27T08:00:00Z",
        doctorName: "Dr. Other",
        ward: "General",
        bedNumber: "G-05",
      },
      () => "doc-2",
    );

    // Empty fields (dischargeDate, ward, bedNumber) are filled from handoff
    expect(matchingHandoff.applied).toBe(true);
    expect(matchingHandoff.preservedExisting).toBe(false);
    // But summaryMode is NEVER switched away from the customized draft's value
    expect(matchingHandoff.nextDraft.summaryMode).toBe("referral_summary");
    expect(matchingHandoff.nextDraft.chiefComplaints).toEqual(["ABDOMINAL PAIN"]);
    expect(matchingHandoff.nextDraft.doctorName).toBe("DR CUSTOM SURGEON");
    expect(matchingHandoff.nextDraft.dischargeDate).toBe("2026-11-27");
    expect(matchingHandoff.nextDraft.ward).toBe("General");
    expect(matchingHandoff.nextDraft.bedNumber).toBe("G-05");

    // Customized draft with CONFLICTING admissionId: nothing applied, existing preserved
    const conflicting = mergeIpdHandoffIntoDraft(
      customizedDraft,
      {
        patientId: "p-1",
        admissionId: "adm-999",
        mode: "discharge_summary",
        admittedAt: "2026-11-20T08:00:00Z",
        dischargedAt: "2026-11-27T08:00:00Z",
        doctorName: "Dr. Other",
        ward: "General",
        bedNumber: "G-05",
      },
      () => "doc-3",
    );

    expect(conflicting.applied).toBe(false);
    expect(conflicting.preservedExisting).toBe(true);
    expect(conflicting.nextDraft).toEqual(customizedDraft);
    expect(conflicting.nextDraft.summaryMode).toBe("referral_summary");
  });

  it("saving in referral_summary mode writes summary_mode='referral_summary' to referral_summaries", async () => {
    const { data: patient, error: patientErr } = await supabase
      .from("patients")
      .insert({
        full_name: "Referral Mode Patient",
        phone: "9855566677",
        gender: "male",
        age: 45,
      })
      .select()
      .single();
    expect(patientErr).toBeNull();
    expect(patient).toBeTruthy();

    const snapshot = normalizeReferralDraft(
      {
        ...createEmptyDraft(),
        patientId: patient!.id,
        summaryMode: "referral_summary",
        admissionId: "adm-ref-1",
        ward: "Private",
        bedNumber: "P-201",
        admissionDate: "2026-11-21",
        dischargeDate: "2026-11-28",
        chiefComplaints: ["CHEST PAIN"],
        diagnosis: ["ACS"],
        referralReason: "CARIOLOGY OPINION",
        referredHospital: "CITY HEART CENTRE",
        referredDepartment: "CARDIOLOGY",
        referredDoctor: "DR ANUP KUMAR",
        urgency: "priority",
        transferMode: "Ambulance",
      },
      { patientId: patient!.id },
    );

    const { data: savedRow, error: saveErr } = await supabase
      .from("referral_summaries")
      .upsert(
        {
          summary_id: "BH/REF/26-28001",
          patient_id: patient!.id,
          patient_name: "REFERRAL MODE PATIENT",
          summary_mode: "referral_summary",
          status: "ready",
          draft_snapshot: snapshot as never,
        },
        { onConflict: "summary_id" },
      )
      .select()
      .single();

    expect(saveErr).toBeNull();
    expect(savedRow?.summary_id).toBe("BH/REF/26-28001");
    expect(savedRow?.summary_mode).toBe("referral_summary");
    expect(savedRow?.status).toBe("ready");

    const loadedRows = await referralSummariesQuery().queryFn!({} as never);
    expect(loadedRows).toHaveLength(1);
    expect(loadedRows[0]?.summary_id).toBe("BH/REF/26-28001");
    expect(loadedRows[0]?.summary_mode).toBe("referral_summary");

    const restored = normalizeReferralDraft(
      loadedRows[0]?.draft_snapshot as Record<string, unknown>,
    );
    expect(restored.summaryMode).toBe("referral_summary");
    expect(restored.admissionId).toBe("adm-ref-1");
    expect(restored.ward).toBe("Private");
    expect(restored.bedNumber).toBe("P-201");
    expect(restored.referralReason).toBe("CARIOLOGY OPINION");
  });
});
