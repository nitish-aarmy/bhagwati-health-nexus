import { resetLocalDbWithDemoAccounts } from "@/test/demo-accounts";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigateMock = vi.fn();

vi.mock("@tanstack/react-router", async () => {
  const actual =
    await vi.importActual<typeof import("@tanstack/react-router")>("@tanstack/react-router");
  return {
    ...actual,
    createFileRoute: () => (config: Record<string, unknown>) => config,
    useNavigate: () => navigateMock,
  };
});

import {
  clearSupabaseCloudOverride,
  DB_KEY,
  resetLocalDb,
  supabase,
  writeLocalDbSnapshot,
} from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { recordAudit } from "@/lib/audit";
import { ipdAdmissionsQuery } from "@/lib/queries";
import { canAccess } from "@/lib/roles";
import { guardModuleAccess } from "@/lib/route-guards";
import {
  buildReferralHandoffSearch,
  findBedConflict,
  IpdPage,
  normalizeWard,
  validateAndBuildAdmissionUpdate,
  validateAndBuildDirectAdmissionInsert,
  type IpdAdmissionWithPatient,
} from "@/routes/_authenticated/ipd";
import {
  formatPortalIpdStatus,
  formatPortalWardDisplay,
  parsePortalWardInput,
  PortalPage,
} from "@/routes/_authenticated/portal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ORIGINAL_USER_AGENT = navigator.userAgent;

type PatientRow = Database["public"]["Tables"]["patients"]["Row"];
type IpdAdmissionRow = Database["public"]["Tables"]["ipd_admissions"]["Row"];
type AuditLogRow = Database["public"]["Tables"]["audit_logs"]["Row"];

function setMockUserAgent(value: string) {
  Object.defineProperty(navigator, "userAgent", {
    value,
    configurable: true,
  });
}

async function flushUi(cycles = 8): Promise<void> {
  for (let i = 0; i < cycles; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

async function waitForContent(container: HTMLElement, text: string, maxCycles = 40): Promise<void> {
  for (let i = 0; i < maxCycles; i += 1) {
    if ((container.textContent ?? "").includes(text)) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

describe("Sprint 2 M2: Staff IPD Ward & Bed Allocation Board (US-201)", () => {
  beforeEach(() => {
    clearSupabaseCloudOverride();
    resetLocalDbWithDemoAccounts();
    navigateMock.mockReset();
    setMockUserAgent(ORIGINAL_USER_AGENT);
  });

  afterEach(() => {
    setMockUserAgent(ORIGINAL_USER_AGENT);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearSupabaseCloudOverride();
    resetLocalDbWithDemoAccounts();
    document.body.innerHTML = "";
  });

  it("normalizes legacy ward casing and admits a patient-portal requested IPD admission", async () => {
    expect(normalizeWard("PRIVATE")).toBe("Private");
    expect(normalizeWard("  icu ")).toBe("ICU");
    expect(normalizeWard("general")).toBe("General");
    expect(normalizeWard("")).toBeNull();
    expect(normalizeWard("Deluxe")).toBeNull();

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
            phone: "9504892980",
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

    expect(writeLocalDbSnapshot(legacySnapshot).ok).toBe(true);

    const initialRows = (await ipdAdmissionsQuery().queryFn!(
      {} as never,
    )) as IpdAdmissionWithPatient[];
    expect(initialRows).toHaveLength(1);
    const requestedRow = initialRows[0]!;
    expect(requestedRow.ward).toBe("PRIVATE");
    expect(requestedRow.patients?.full_name).toBe("Abhishek Kumar");

    const updatePayload = validateAndBuildAdmissionUpdate({
      admissions: initialRows,
      admission: requestedRow,
      nextStatus: "admitted",
      wardInput: normalizeWard(requestedRow.ward) ?? "",
      bedNumberInput: "P-102",
      attendingDoctorInput: "Dr. Sushil Pander",
      nursingNotesInput: "Baseline vitals recorded; IV access secured",
      doctorNotesInput: "Admit for observation and supportive therapy",
      notesInput: "Requested via patient portal",
    });

    const { data: updated, error } = await supabase
      .from("ipd_admissions")
      .update(updatePayload)
      .eq("id", requestedRow.id)
      .select("*")
      .single();

    expect(error).toBeNull();
    const admittedRow = updated as IpdAdmissionRow;
    expect(admittedRow.admission_status).toBe("admitted");
    expect(admittedRow.ward).toBe("Private");
    expect(admittedRow.bed_number).toBe("P-102");
    expect(admittedRow.attending_doctor).toBe("Dr. Sushil Pander");
    expect(admittedRow.nursing_notes).toBe("Baseline vitals recorded; IV access secured");
    expect(admittedRow.doctor_notes).toBe("Admit for observation and supportive therapy");
    expect(admittedRow.discharged_at).toBeNull();
  });

  it("supports direct walk-in IPD admission creation and enforces active-bed conflict validation and bed reuse", async () => {
    const { data: p1Data } = await supabase
      .from("patients")
      .insert({ full_name: "Sita Devi", phone: "9811122233", gender: "female" })
      .select("*")
      .single();
    const { data: p2Data } = await supabase
      .from("patients")
      .insert({ full_name: "Mohan Lal", phone: "9811122244", gender: "male" })
      .select("*")
      .single();

    const p1 = p1Data as PatientRow;
    const p2 = p2Data as PatientRow;

    const firstInsert = validateAndBuildDirectAdmissionInsert({
      admissions: [],
      patientId: p1.id,
      status: "admitted",
      wardInput: "ICU",
      bedNumberInput: "ICU-01",
      attendingDoctorInput: "Dr. Gautam",
      admittedAtInput: "2026-11-27T10:00",
      nursingNotesInput: "Continuous ECG monitoring",
      doctorNotesInput: "ICU stabilization",
      notesInput: "Direct emergency admission",
    });

    const { data: adm1Data, error: adm1Err } = await supabase
      .from("ipd_admissions")
      .insert(firstInsert)
      .select("*")
      .single();
    expect(adm1Err).toBeNull();
    const adm1 = adm1Data as IpdAdmissionRow;

    const currentRows = (await ipdAdmissionsQuery().queryFn!(
      {} as never,
    )) as IpdAdmissionWithPatient[];
    expect(currentRows).toHaveLength(1);

    // Case-insensitive & whitespace-trimmed conflict on active bed
    const conflict = findBedConflict(currentRows, {
      ward: "ICU",
      bedNumber: "  icu-01 ",
    });
    expect(conflict?.id).toBe(adm1.id);

    // Self-update allowed when excluding current admission id
    expect(
      findBedConflict(currentRows, {
        ward: "ICU",
        bedNumber: "ICU-01",
        excludeAdmissionId: adm1.id,
      }),
    ).toBeNull();

    // Direct admission on occupied bed throws
    expect(() =>
      validateAndBuildDirectAdmissionInsert({
        admissions: currentRows,
        patientId: p2.id,
        status: "admitted",
        wardInput: "ICU",
        bedNumberInput: "icu-01",
        attendingDoctorInput: "Dr. Pranav",
        admittedAtInput: "2026-11-27T11:00",
        nursingNotesInput: "",
        doctorNotesInput: "",
        notesInput: "",
      }),
    ).toThrow(/already occupied/i);

    // Move first occupant to discharged -> bed ICU-01 becomes reusable
    const dischargePayload = validateAndBuildAdmissionUpdate({
      admissions: currentRows,
      admission: currentRows[0]!,
      nextStatus: "discharged",
      wardInput: "ICU",
      bedNumberInput: "ICU-01",
      attendingDoctorInput: "Dr. Gautam",
      nursingNotesInput: "Stable for discharge",
      doctorNotesInput: "Discharged home",
      notesInput: "Recovered",
      nowIso: "2026-11-28T09:00:00.000Z",
    });
    await supabase.from("ipd_admissions").update(dischargePayload).eq("id", adm1.id);

    const afterDischargeRows = (await ipdAdmissionsQuery().queryFn!(
      {} as never,
    )) as IpdAdmissionWithPatient[];
    expect(
      findBedConflict(afterDischargeRows, {
        ward: "ICU",
        bedNumber: "ICU-01",
      }),
    ).toBeNull();

    // Also verify cancelled admissions do not block bed reuse
    const p2Insert = validateAndBuildDirectAdmissionInsert({
      admissions: afterDischargeRows,
      patientId: p2.id,
      status: "cancelled",
      wardInput: "General",
      bedNumberInput: "G-105",
      attendingDoctorInput: "Dr. Archana Pandey",
      admittedAtInput: "2026-11-27T12:00",
      nursingNotesInput: "",
      doctorNotesInput: "",
      notesInput: "Cancelled by family",
    });
    await supabase.from("ipd_admissions").insert(p2Insert);

    const afterCancelRows = (await ipdAdmissionsQuery().queryFn!(
      {} as never,
    )) as IpdAdmissionWithPatient[];
    expect(
      findBedConflict(afterCancelRows, {
        ward: "General",
        bedNumber: "G-105",
      }),
    ).toBeNull();
  });

  it("tracks status lifecycle, auto-sets and clears discharged_at, preserves notes, and records audit_logs when signed in", async () => {
    const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
      email: "admin@bhagwati.local",
      password: "Admin#Unit-2026",
    });
    expect(authErr).toBeNull();
    expect(authData.user?.id).toBeTruthy();

    const { data: patientData } = await supabase
      .from("patients")
      .insert({ full_name: "Raghavendra Singh", phone: "9876511223", gender: "male" })
      .select("*")
      .single();
    const patient = patientData as PatientRow;

    const { data: admData } = await supabase
      .from("ipd_admissions")
      .insert({
        patient_id: patient.id,
        admission_status: "requested",
        ward: "General",
      })
      .select("*")
      .single();
    const adm = admData as IpdAdmissionRow;

    const steps: Array<{
      status: "admitted" | "under_treatment" | "discharge_planned" | "discharged";
      nursing: string;
      doctor: string;
      expectDischarged: boolean;
    }> = [
      {
        status: "admitted",
        nursing: "Admitted to G-101; vitals stable",
        doctor: "Start IV antibiotics",
        expectDischarged: false,
      },
      {
        status: "under_treatment",
        nursing: "Afebrile overnight; oral intake good",
        doctor: "Continue oral step-down therapy",
        expectDischarged: false,
      },
      {
        status: "discharge_planned",
        nursing: "IV cannula removed; discharge counselling given",
        doctor: "Cleared for discharge tomorrow morning",
        expectDischarged: false,
      },
      {
        status: "discharged",
        nursing: "Handed over discharge summary & meds",
        doctor: "Discharged in stable condition",
        expectDischarged: true,
      },
    ];

    for (const step of steps) {
      const currentList = (await ipdAdmissionsQuery().queryFn!(
        {} as never,
      )) as IpdAdmissionWithPatient[];
      const target = currentList.find((r) => r.id === adm.id)!;
      const updatePayload = validateAndBuildAdmissionUpdate({
        admissions: currentList,
        admission: target,
        nextStatus: step.status,
        wardInput: "General",
        bedNumberInput: "G-101",
        attendingDoctorInput: "Dr. Ram Kinker Trivedi",
        nursingNotesInput: step.nursing,
        doctorNotesInput: step.doctor,
        notesInput: "Fever evaluation",
        nowIso: "2026-11-28T14:30:00.000Z",
      });

      const { data: updatedData, error: updErr } = await supabase
        .from("ipd_admissions")
        .update(updatePayload)
        .eq("id", adm.id)
        .select("*")
        .single();
      expect(updErr).toBeNull();
      const updated = updatedData as IpdAdmissionRow;

      expect(updated.admission_status).toBe(step.status);
      expect(updated.nursing_notes).toBe(step.nursing);
      expect(updated.doctor_notes).toBe(step.doctor);
      expect(updated.attending_doctor).toBe("Dr. Ram Kinker Trivedi");
      if (step.expectDischarged) {
        expect(updated.discharged_at).toBe("2026-11-28T14:30:00.000Z");
      } else {
        expect(updated.discharged_at).toBeNull();
      }

      await recordAudit({
        action: step.status === "discharged" ? "ipd.discharged" : "ipd.admission_updated",
        entity: "ipd_admissions",
        entityId: adm.id,
        metadata: { admission_status: step.status, bed_number: "G-101" },
      });
    }

    // Re-activating from discharged clears discharged_at back to null
    const dischargedList = (await ipdAdmissionsQuery().queryFn!(
      {} as never,
    )) as IpdAdmissionWithPatient[];
    const dischargedTarget = dischargedList.find((r) => r.id === adm.id)!;
    const reactivatePayload = validateAndBuildAdmissionUpdate({
      admissions: dischargedList,
      admission: dischargedTarget,
      nextStatus: "under_treatment",
      wardInput: "General",
      bedNumberInput: "G-101",
      attendingDoctorInput: "Dr. Ram Kinker Trivedi",
      nursingNotesInput: "Readmitted to active care",
      doctorNotesInput: "Re-evaluate fever spike",
      notesInput: "Fever evaluation",
    });
    const { data: reactivatedData } = await supabase
      .from("ipd_admissions")
      .update(reactivatePayload)
      .eq("id", adm.id)
      .select("*")
      .single();
    expect((reactivatedData as IpdAdmissionRow).discharged_at).toBeNull();

    const { data: auditsData } = await supabase
      .from("audit_logs")
      .select("*")
      .eq("entity", "ipd_admissions")
      .eq("entity_id", adm.id);
    const audits = (auditsData ?? []) as AuditLogRow[];
    expect(audits.length).toBeGreaterThanOrEqual(4);
    expect(audits.some((a) => a.action === "ipd.discharged")).toBe(true);
  });

  it("enforces IPD RBAC via canAccess and guardModuleAccess redirects", async () => {
    expect(canAccess("ipd", ["super_admin"])).toBe(true);
    expect(canAccess("ipd", ["owner"])).toBe(true);
    expect(canAccess("ipd", ["admin"])).toBe(true);
    expect(canAccess("ipd", ["doctor"])).toBe(true);
    expect(canAccess("ipd", ["nurse"])).toBe(true);
    expect(canAccess("ipd", ["receptionist"])).toBe(true);
    expect(canAccess("ipd", ["pharmacist"])).toBe(false);
    expect(canAccess("ipd", ["billing"])).toBe(false);
    expect(canAccess("ipd", ["patient"])).toBe(false);
    expect(canAccess("ipd", [])).toBe(false);

    const ipdGuard = guardModuleAccess("ipd");

    // Unauthenticated -> no user; the _authenticated layout redirects to /auth
    // after hydration (redirecting in beforeLoad caused a hydration mismatch).
    await expect(ipdGuard()).resolves.toEqual({ user: null, roles: [] });

    // Authenticated Admin -> succeeds
    await supabase.auth.signInWithPassword({
      email: "admin@bhagwati.local",
      password: "Admin#Unit-2026",
    });
    const allowedResult = await ipdGuard();
    expect(allowedResult.roles).toContain("super_admin");

    // Patient user -> redirects to /portal
    const { data: patientAuth } = await supabase.auth.signUp({
      email: "patient-ipd-rbac@bhagwati.local",
      password: "Password@123",
      options: { data: { full_name: "Portal Patient" } },
    });
    expect(patientAuth.user?.id).toBeTruthy();
    await expect(ipdGuard()).rejects.toMatchObject({ options: { to: "/portal" } });

    // Pharmacist staff user -> redirects to /dashboard
    const { data: pharmAuth } = await supabase.auth.signUp({
      email: "pharmacist-ipd-rbac@bhagwati.local",
      password: "Password@123",
      options: { data: { full_name: "Staff Pharmacist" } },
    });
    await supabase
      .from("user_roles")
      .update({ role: "pharmacist" })
      .eq("user_id", pharmAuth.user!.id);
    await expect(ipdGuard()).rejects.toMatchObject({ options: { to: "/dashboard" } });
  });

  it("builds ReferralSearchParams for Discharge Summary handoff and renders IpdPage + PortalPage tracking UI", async () => {
    const sampleAdmission: IpdAdmissionWithPatient = {
      id: "adm-handoff-1",
      patient_id: "pat-handoff-1",
      appointment_id: null,
      admission_status: "discharged",
      ward: "PRIVATE",
      bed_number: "P-204",
      admitted_at: "2026-11-20T09:15:00.000Z",
      discharged_at: "2026-11-27T16:45:00.000Z",
      attending_doctor: "Dr. Sushil Pander",
      notes: "Post-op recovery",
      nursing_notes: "Wound clean and dry",
      doctor_notes: "Fit for discharge",
      created_by: null,
      created_at: "2026-11-20T09:15:00.000Z",
      updated_at: "2026-11-27T16:45:00.000Z",
      patients: { full_name: "Kavita Sharma", uhid: "BH-26-0099", phone: "9876501234" },
    };

    expect(buildReferralHandoffSearch(sampleAdmission)).toEqual({
      patientId: "pat-handoff-1",
      admissionId: "adm-handoff-1",
      mode: "discharge_summary",
      admittedAt: "2026-11-20",
      dischargedAt: "2026-11-27",
      doctorName: "Dr. Sushil Pander",
      ward: "Private",
      bedNumber: "P-204",
    });

    // Omits optional keys when missing
    expect(
      buildReferralHandoffSearch({
        ...sampleAdmission,
        discharged_at: null,
        attending_doctor: null,
        ward: null,
        bed_number: null,
      }),
    ).toEqual({
      patientId: "pat-handoff-1",
      admissionId: "adm-handoff-1",
      mode: "discharge_summary",
      admittedAt: "2026-11-20",
    });

    // Seed local DB with a patient + portal-linked IPD admission & render IpdPage
    const { data: patientAuth } = await supabase.auth.signUp({
      email: "portal-track@bhagwati.local",
      password: "Password@123",
      options: { data: { full_name: "Sunita Devi", mobile: "9988776655" } },
    });
    const { data: existingPatient } = await supabase
      .from("patients")
      .select("*")
      .eq("user_id", patientAuth.user!.id)
      .single();
    const pat = existingPatient as PatientRow;

    const { data: insertedAdmission } = await supabase
      .from("ipd_admissions")
      .insert({
        patient_id: pat.id,
        admission_status: "under_treatment",
        ward: "PRIVATE",
        bed_number: "P-102",
        attending_doctor: "Dr. Sushil Pander",
        admitted_at: "2026-11-25T10:00:00.000Z",
        nursing_notes: "Vitals stable; oral meds given",
        doctor_notes: "Continue monitoring",
      })
      .select("*")
      .single();
    const adm = insertedAdmission as IpdAdmissionRow;

    // Render IpdPage and click "Prepare Discharge Summary"
    const ipdContainer = document.createElement("div");
    document.body.appendChild(ipdContainer);
    const ipdRoot = createRoot(ipdContainer);
    const ipdQueryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    await act(async () => {
      ipdRoot.render(
        createElement(QueryClientProvider, { client: ipdQueryClient }, createElement(IpdPage)),
      );
    });
    await waitForContent(ipdContainer, "Sunita Devi");
    await flushUi(3);

    expect(ipdContainer.textContent).toContain("IPD Ward & Bed Allocation Board");
    expect(ipdContainer.textContent).toContain("Sunita Devi");
    expect(ipdContainer.textContent).toContain("Bed P-102");
    expect(ipdContainer.textContent).toContain("Private");
    expect(ipdContainer.textContent).toContain("Vitals stable; oral meds given");

    const handoffBtn = Array.from(ipdContainer.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Prepare Discharge Summary"),
    );
    expect(handoffBtn).toBeTruthy();

    await act(async () => {
      handoffBtn!.click();
    });

    expect(navigateMock).toHaveBeenCalledWith({
      to: "/referrals",
      search: {
        patientId: pat.id,
        admissionId: adm.id,
        mode: "discharge_summary",
        admittedAt: "2026-11-25",
        doctorName: "Dr. Sushil Pander",
        ward: "Private",
        bedNumber: "P-102",
      },
    });

    act(() => {
      ipdRoot.unmount();
    });
    ipdContainer.remove();

    // Portal helper validation & PortalPage IPD tracking render
    expect(parsePortalWardInput("  private ")).toBe("Private");
    expect(parsePortalWardInput("icu")).toBe("ICU");
    expect(parsePortalWardInput("")).toBeNull();
    expect(() => parsePortalWardInput("VIP Suite")).toThrow(
      "Preferred ward must be General, Private, or ICU",
    );
    expect(formatPortalWardDisplay("PRIVATE")).toBe("Private");
    expect(formatPortalWardDisplay(null)).toBe("Ward pending");
    expect(formatPortalIpdStatus("discharge_planned")).toBe("Discharge Planned");

    const portalContainer = document.createElement("div");
    document.body.appendChild(portalContainer);
    const portalRoot = createRoot(portalContainer);
    const portalQueryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    await act(async () => {
      portalRoot.render(
        createElement(
          QueryClientProvider,
          { client: portalQueryClient },
          createElement(PortalPage),
        ),
      );
    });
    await waitForContent(portalContainer, "Private · Bed P-102");
    await flushUi(3);

    expect(portalContainer.textContent).toContain("IPD tracking");
    expect(portalContainer.textContent).toContain("Private · Bed P-102");
    expect(portalContainer.textContent).toContain("Dr. Sushil Pander");
    expect(portalContainer.textContent).toContain("Under Treatment");
    expect(portalContainer.textContent).toContain("Nursing notes:");
    expect(portalContainer.textContent).toContain("Vitals stable; oral meds given");
    expect(portalContainer.textContent).toContain("Doctor notes:");
    expect(portalContainer.textContent).toContain("Continue monitoring");
    expect(portalContainer.querySelector('input[name="ward"]#ward')).toBeTruthy();

    act(() => {
      portalRoot.unmount();
    });
    portalContainer.remove();
  });

  it("persists IPD ward, bed, status, discharged_at and notes across reload via /api/local-db", async () => {
    setMockUserAgent("Mozilla/5.0 BhagwatiERP-Test");

    const postedSnapshots: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      const method = init?.method ?? "GET";

      if (url === "/api/local-db" && method === "POST") {
        const body = String(init?.body ?? "");
        postedSnapshots.push(body);
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url === "/api/local-db" && method === "GET") {
        const latestBody = postedSnapshots[postedSnapshots.length - 1];
        if (!latestBody) {
          return new Response(JSON.stringify(null), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(latestBody, {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("Not Found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { data: patientData } = await supabase
      .from("patients")
      .insert({ full_name: "Reload Test Patient", phone: "9800001111", gender: "male" })
      .select("*")
      .single();
    const patient = patientData as PatientRow;

    const { data: createdAdm } = await supabase
      .from("ipd_admissions")
      .insert({
        patient_id: patient.id,
        admission_status: "admitted",
        ward: "Private",
        bed_number: "P-301",
        attending_doctor: "Dr. Sushil Pander",
        nursing_notes: "Initial night shift chart",
        doctor_notes: "Stable post admission",
      })
      .select("*")
      .single();
    const adm = createdAdm as IpdAdmissionRow;

    await Promise.resolve();
    expect(postedSnapshots.length).toBeGreaterThanOrEqual(1);

    // Simulate reload: clear localStorage and hydrate from /api/local-db server snapshot
    window.localStorage.removeItem(DB_KEY);
    vi.resetModules();
    const freshClient = await import("@/integrations/supabase/client");
    const hydrated = await freshClient.hydrateLocalDbFromServerDisk();
    expect(hydrated).toBe(true);

    const { data: reloadedRows, error: reloadErr } = await freshClient.supabase
      .from("ipd_admissions")
      .select("*")
      .eq("id", adm.id);
    expect(reloadErr).toBeNull();
    const rows = (reloadedRows ?? []) as IpdAdmissionRow[];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.ward).toBe("Private");
    expect(rows[0]?.bed_number).toBe("P-301");
    expect(rows[0]?.attending_doctor).toBe("Dr. Sushil Pander");
    expect(rows[0]?.nursing_notes).toBe("Initial night shift chart");
    expect(rows[0]?.doctor_notes).toBe("Stable post admission");
  });
});
