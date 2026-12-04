import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  Activity,
  BedDouble,
  ClipboardCheck,
  Clock,
  FileText,
  Plus,
  Search,
  Stethoscope,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/AppShell";
import { EmptyState, StatCard } from "@/components/StatCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { recordAudit } from "@/lib/audit";
import { DOCTORS } from "@/lib/data";
import { ipdAdmissionsQuery, patientsQuery } from "@/lib/queries";
import { guardModuleAccess } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/ipd")({
  ssr: false,
  beforeLoad: guardModuleAccess("ipd"),
  component: IpdPage,
});

export const CANONICAL_WARDS = ["General", "Private", "ICU"] as const;
export type CanonicalWard = (typeof CANONICAL_WARDS)[number];

export const IPD_STATUSES = [
  "requested",
  "admitted",
  "under_treatment",
  "discharge_planned",
  "discharged",
  "cancelled",
] as const;
export type IpdAdmissionStatus = (typeof IPD_STATUSES)[number];

export const ACTIVE_BED_STATUSES: ReadonlySet<IpdAdmissionStatus> = new Set([
  "admitted",
  "under_treatment",
  "discharge_planned",
]);

export type IpdAdmissionRow = Database["public"]["Tables"]["ipd_admissions"]["Row"];
export type IpdAdmissionUpdate = Database["public"]["Tables"]["ipd_admissions"]["Update"];
export type IpdAdmissionInsert = Database["public"]["Tables"]["ipd_admissions"]["Insert"];
export type PatientRow = Database["public"]["Tables"]["patients"]["Row"];
export type PatientSummary = Pick<PatientRow, "full_name" | "uhid" | "phone">;

export interface IpdAdmissionWithPatient extends IpdAdmissionRow {
  patients?: PatientSummary | null;
}

export interface ReferralSearchParams {
  patientId?: string;
  admissionId?: string;
  mode?: "discharge_summary" | "referral_summary";
  admittedAt?: string;
  dischargedAt?: string;
  doctorName?: string;
  ward?: string;
  bedNumber?: string;
}

// eslint-disable-next-line react-refresh/only-export-components
export function normalizeWard(raw: string | null | undefined): CanonicalWard | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === "general") return "General";
  if (lower === "private") return "Private";
  if (lower === "icu") return "ICU";
  return null;
}

// eslint-disable-next-line react-refresh/only-export-components
export function isActiveBedStatus(status: string): boolean {
  return ACTIVE_BED_STATUSES.has(status as IpdAdmissionStatus);
}

// eslint-disable-next-line react-refresh/only-export-components
export function formatIpdStatus(status: string): string {
  return status
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

// eslint-disable-next-line react-refresh/only-export-components
export function statusBadgeVariant(
  status: string,
): "default" | "secondary" | "destructive" | "outline" {
  switch (status) {
    case "admitted":
    case "under_treatment":
      return "default";
    case "requested":
    case "discharge_planned":
      return "secondary";
    case "cancelled":
      return "destructive";
    case "discharged":
    default:
      return "outline";
  }
}

// eslint-disable-next-line react-refresh/only-export-components
export function findBedConflict(
  admissions: readonly IpdAdmissionWithPatient[],
  params: {
    ward: CanonicalWard | null;
    bedNumber: string;
    excludeAdmissionId?: string | undefined;
  },
): IpdAdmissionWithPatient | null {
  const normalizedBed = params.bedNumber.trim().toLowerCase();
  if (!params.ward || !normalizedBed) return null;

  const conflict = admissions.find((row) => {
    if (params.excludeAdmissionId && row.id === params.excludeAdmissionId) {
      return false;
    }
    if (!isActiveBedStatus(row.admission_status)) {
      return false;
    }
    if (normalizeWard(row.ward) !== params.ward) {
      return false;
    }
    return (row.bed_number ?? "").trim().toLowerCase() === normalizedBed;
  });

  return conflict ?? null;
}

// eslint-disable-next-line react-refresh/only-export-components
export function toIpdWriteError(
  error: { message?: string; code?: string } | null | undefined,
  ward: string | null | undefined,
  bed: string | null | undefined,
): Error {
  const message = error?.message ?? "";
  if (error?.code === "23505" || /ipd_admissions_active_bed_key/.test(message)) {
    return new Error(
      `Bed ${bed ?? ""} in ${ward ?? ""} ward was just taken by another admission. The board has been refreshed; choose another bed.`,
    );
  }
  return new Error(message || "Could not save the admission");
}

// eslint-disable-next-line react-refresh/only-export-components
export function validateAndBuildAdmissionUpdate(params: {
  admissions: readonly IpdAdmissionWithPatient[];
  admission: IpdAdmissionWithPatient;
  nextStatus: IpdAdmissionStatus;
  wardInput: string;
  bedNumberInput: string;
  attendingDoctorInput: string;
  nursingNotesInput: string;
  doctorNotesInput: string;
  notesInput: string;
  nowIso?: string | undefined;
}): IpdAdmissionUpdate {
  const normalizedWard = normalizeWard(params.wardInput);
  const trimmedBed = params.bedNumberInput.trim();
  const active = isActiveBedStatus(params.nextStatus);

  if (active) {
    if (!normalizedWard) {
      throw new Error("Select a canonical ward (General, Private, or ICU)");
    }
    if (!trimmedBed) {
      throw new Error("Bed number is required when admitting or updating an active inpatient");
    }
    const conflict = findBedConflict(params.admissions, {
      ward: normalizedWard,
      bedNumber: trimmedBed,
      excludeAdmissionId: params.admission.id,
    });
    if (conflict) {
      const occupant = conflict.patients?.full_name ?? "another inpatient";
      throw new Error(
        `Bed ${trimmedBed} in ${normalizedWard} ward is already occupied by ${occupant}`,
      );
    }
  } else if (params.wardInput.trim() && !normalizedWard) {
    throw new Error("Ward must be General, Private, or ICU");
  }

  const nowIso = params.nowIso ?? new Date().toISOString();
  const dischargedAt =
    params.nextStatus === "discharged"
      ? (params.admission.discharged_at ?? nowIso)
      : active || params.nextStatus === "requested"
        ? null
        : params.admission.discharged_at;

  return {
    admission_status: params.nextStatus,
    ward: normalizedWard,
    bed_number: trimmedBed || null,
    attending_doctor: params.attendingDoctorInput.trim() || null,
    nursing_notes: params.nursingNotesInput.trim() || null,
    doctor_notes: params.doctorNotesInput.trim() || null,
    notes: params.notesInput.trim() || null,
    discharged_at: dischargedAt,
  };
}

// eslint-disable-next-line react-refresh/only-export-components
export function validateAndBuildDirectAdmissionInsert(params: {
  admissions: readonly IpdAdmissionWithPatient[];
  patientId: string;
  status: IpdAdmissionStatus;
  wardInput: string;
  bedNumberInput: string;
  attendingDoctorInput: string;
  admittedAtInput: string;
  nursingNotesInput: string;
  doctorNotesInput: string;
  notesInput: string;
}): IpdAdmissionInsert {
  if (!params.patientId) {
    throw new Error("Select a registered patient");
  }
  const normalizedWard = normalizeWard(params.wardInput);
  const trimmedBed = params.bedNumberInput.trim();
  const active = isActiveBedStatus(params.status);

  if (active) {
    if (!normalizedWard) {
      throw new Error("Select a canonical ward (General, Private, or ICU)");
    }
    if (!trimmedBed) {
      throw new Error("Bed number is required for active IPD admissions");
    }
    const conflict = findBedConflict(params.admissions, {
      ward: normalizedWard,
      bedNumber: trimmedBed,
    });
    if (conflict) {
      const occupant = conflict.patients?.full_name ?? "another inpatient";
      throw new Error(
        `Bed ${trimmedBed} in ${normalizedWard} ward is already occupied by ${occupant}`,
      );
    }
  }

  const parsedDate = params.admittedAtInput ? new Date(params.admittedAtInput) : new Date();
  if (Number.isNaN(parsedDate.getTime())) {
    throw new Error("Enter a valid admission date and time");
  }

  return {
    patient_id: params.patientId,
    admission_status: params.status,
    ward: normalizedWard,
    bed_number: trimmedBed || null,
    attending_doctor: params.attendingDoctorInput.trim() || null,
    admitted_at: parsedDate.toISOString(),
    discharged_at: params.status === "discharged" ? parsedDate.toISOString() : null,
    nursing_notes: params.nursingNotesInput.trim() || null,
    doctor_notes: params.doctorNotesInput.trim() || null,
    notes: params.notesInput.trim() || null,
  };
}

// eslint-disable-next-line react-refresh/only-export-components
export function buildReferralHandoffSearch(
  admission: IpdAdmissionWithPatient,
): ReferralSearchParams {
  const admittedAt = admission.admitted_at ? admission.admitted_at.slice(0, 10) : "";
  const dischargedAt = admission.discharged_at ? admission.discharged_at.slice(0, 10) : "";
  const doctorName = (admission.attending_doctor ?? "").trim();
  const ward = normalizeWard(admission.ward) ?? (admission.ward ?? "").trim();
  const bedNumber = (admission.bed_number ?? "").trim();

  const searchParams: ReferralSearchParams = {
    patientId: admission.patient_id,
    admissionId: admission.id,
    mode: "discharge_summary",
  };
  if (admittedAt) searchParams.admittedAt = admittedAt;
  if (dischargedAt) searchParams.dischargedAt = dischargedAt;
  if (doctorName) searchParams.doctorName = doctorName;
  if (ward) searchParams.ward = ward;
  if (bedNumber) searchParams.bedNumber = bedNumber;

  return searchParams;
}

function toLocalDateTimeInputValue(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function IpdPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [statusTab, setStatusTab] = useState<
    "all" | "requested" | "active" | "discharged" | "cancelled"
  >("all");
  const [wardFilter, setWardFilter] = useState<string>("all");

  // Bed allocation & clinical chart modal state
  const [editingAdmission, setEditingAdmission] = useState<IpdAdmissionWithPatient | null>(null);
  const [editWard, setEditWard] = useState<string>("none");
  const [editBedNumber, setEditBedNumber] = useState<string>("");
  const [editStatus, setEditStatus] = useState<IpdAdmissionStatus>("admitted");
  const [editDoctor, setEditDoctor] = useState<string>("none");
  const [editNursingNotes, setEditNursingNotes] = useState<string>("");
  const [editDoctorNotes, setEditDoctorNotes] = useState<string>("");
  const [editGeneralNotes, setEditGeneralNotes] = useState<string>("");

  // Direct walk-in admission modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [newPatientId, setNewPatientId] = useState<string>("none");
  const [newWard, setNewWard] = useState<string>("General");
  const [newBedNumber, setNewBedNumber] = useState<string>("");
  const [newStatus, setNewStatus] = useState<IpdAdmissionStatus>("admitted");
  const [newDoctor, setNewDoctor] = useState<string>(DOCTORS[0]?.name ?? "none");
  const [newAdmittedAt, setNewAdmittedAt] = useState<string>(() => toLocalDateTimeInputValue());
  const [newNursingNotes, setNewNursingNotes] = useState<string>("");
  const [newDoctorNotes, setNewDoctorNotes] = useState<string>("");
  const [newGeneralNotes, setNewGeneralNotes] = useState<string>("");

  const admissionsQuery = useQuery(ipdAdmissionsQuery());
  const patientsListQuery = useQuery(patientsQuery(""));

  const admissions = useMemo(
    () => (admissionsQuery.data ?? []) as IpdAdmissionWithPatient[],
    [admissionsQuery.data],
  );
  const patients = useMemo(
    () => (patientsListQuery.data ?? []) as PatientRow[],
    [patientsListQuery.data],
  );

  const stats = useMemo(() => {
    const requested = admissions.filter((a) => a.admission_status === "requested").length;
    const activeRows = admissions.filter((a) => isActiveBedStatus(a.admission_status));
    const icuOccupied = activeRows.filter((a) => normalizeWard(a.ward) === "ICU").length;
    const generalOccupied = activeRows.filter((a) => normalizeWard(a.ward) === "General").length;
    const privateOccupied = activeRows.filter((a) => normalizeWard(a.ward) === "Private").length;
    const dischargeReadyOrDone = admissions.filter(
      (a) => a.admission_status === "discharge_planned" || a.admission_status === "discharged",
    ).length;

    return {
      requested,
      activeCount: activeRows.length,
      icuOccupied,
      generalOccupied,
      privateOccupied,
      dischargeReadyOrDone,
    };
  }, [admissions]);

  const wardOccupancyMap = useMemo(() => {
    const grouped: Record<CanonicalWard, IpdAdmissionWithPatient[]> = {
      General: [],
      Private: [],
      ICU: [],
    };
    for (const row of admissions) {
      if (!isActiveBedStatus(row.admission_status)) continue;
      const ward = normalizeWard(row.ward);
      if (ward) grouped[ward].push(row);
    }
    return grouped;
  }, [admissions]);

  const filteredAdmissions = useMemo(() => {
    const term = search.trim().toLowerCase();
    return admissions.filter((row) => {
      if (statusTab === "requested" && row.admission_status !== "requested") return false;
      if (statusTab === "active" && !isActiveBedStatus(row.admission_status)) return false;
      if (statusTab === "discharged" && row.admission_status !== "discharged") return false;
      if (statusTab === "cancelled" && row.admission_status !== "cancelled") return false;

      if (wardFilter !== "all" && normalizeWard(row.ward) !== wardFilter) {
        return false;
      }

      if (!term) return true;
      const haystack = [
        row.patients?.full_name ?? "",
        row.patients?.uhid ?? "",
        row.patients?.phone ?? "",
        row.bed_number ?? "",
        row.ward ?? "",
        row.attending_doctor ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(term);
    });
  }, [admissions, search, statusTab, wardFilter]);

  const editConflict = useMemo(() => {
    if (!editingAdmission || !isActiveBedStatus(editStatus)) return null;
    return findBedConflict(admissions, {
      ward: normalizeWard(editWard === "none" ? "" : editWard),
      bedNumber: editBedNumber,
      excludeAdmissionId: editingAdmission.id,
    });
  }, [admissions, editBedNumber, editStatus, editWard, editingAdmission]);

  const createConflict = useMemo(() => {
    if (!isActiveBedStatus(newStatus)) return null;
    return findBedConflict(admissions, {
      ward: normalizeWard(newWard === "none" ? "" : newWard),
      bedNumber: newBedNumber,
    });
  }, [admissions, newBedNumber, newStatus, newWard]);

  function openManageModal(admission: IpdAdmissionWithPatient) {
    setEditingAdmission(admission);
    const normalized = normalizeWard(admission.ward);
    setEditWard(normalized ?? "none");
    setEditBedNumber(admission.bed_number ?? "");
    setEditStatus(
      admission.admission_status === "requested"
        ? "admitted"
        : (admission.admission_status as IpdAdmissionStatus),
    );
    setEditDoctor(admission.attending_doctor?.trim() || "none");
    setEditNursingNotes(admission.nursing_notes ?? "");
    setEditDoctorNotes(admission.doctor_notes ?? "");
    setEditGeneralNotes(admission.notes ?? "");
  }

  function resetCreateModal() {
    setNewPatientId("none");
    setNewWard("General");
    setNewBedNumber("");
    setNewStatus("admitted");
    setNewDoctor(DOCTORS[0]?.name ?? "none");
    setNewAdmittedAt(toLocalDateTimeInputValue());
    setNewNursingNotes("");
    setNewDoctorNotes("");
    setNewGeneralNotes("");
  }

  const updateAdmission = useMutation({
    mutationFn: async () => {
      if (!editingAdmission) throw new Error("No admission selected");
      const payload = validateAndBuildAdmissionUpdate({
        admissions,
        admission: editingAdmission,
        nextStatus: editStatus,
        wardInput: editWard === "none" ? "" : editWard,
        bedNumberInput: editBedNumber,
        attendingDoctorInput: editDoctor === "none" ? "" : editDoctor,
        nursingNotesInput: editNursingNotes,
        doctorNotesInput: editDoctorNotes,
        notesInput: editGeneralNotes,
      });

      const { error } = await supabase
        .from("ipd_admissions")
        .update(payload)
        .eq("id", editingAdmission.id);
      if (error) {
        throw toIpdWriteError(
          error,
          payload.ward ?? editingAdmission.ward,
          payload.bed_number ?? editingAdmission.bed_number,
        );
      }

      const auditAction =
        editStatus === "discharged"
          ? "ipd.discharged"
          : editingAdmission.admission_status === "requested" && editStatus !== "requested"
            ? "ipd.admitted"
            : "ipd.admission_updated";

      await recordAudit({
        action: auditAction,
        entity: "ipd_admissions",
        entityId: editingAdmission.id,
        metadata: {
          patient_id: editingAdmission.patient_id,
          ward: payload.ward ?? null,
          bed_number: payload.bed_number ?? null,
          admission_status: payload.admission_status ?? editStatus,
          attending_doctor: payload.attending_doctor ?? null,
        },
      });
    },
    onSuccess: () => {
      toast.success("IPD ward, bed & clinical notes updated");
      setEditingAdmission(null);
      void queryClient.invalidateQueries({ queryKey: ["ipd-admissions"] });
      void queryClient.invalidateQueries({ queryKey: ["portal-ipd"] });
    },
    onError: (err: Error) => {
      toast.error(err.message);
      // Another user may have changed the board (e.g. taken the bed): refetch.
      void queryClient.invalidateQueries({ queryKey: ["ipd-admissions"] });
    },
  });

  const createDirectAdmission = useMutation({
    mutationFn: async () => {
      const payload = validateAndBuildDirectAdmissionInsert({
        admissions,
        patientId: newPatientId === "none" ? "" : newPatientId,
        status: newStatus,
        wardInput: newWard === "none" ? "" : newWard,
        bedNumberInput: newBedNumber,
        attendingDoctorInput: newDoctor === "none" ? "" : newDoctor,
        admittedAtInput: newAdmittedAt,
        nursingNotesInput: newNursingNotes,
        doctorNotesInput: newDoctorNotes,
        notesInput: newGeneralNotes,
      });

      const { data: inserted, error } = await supabase
        .from("ipd_admissions")
        .insert(payload)
        .select("*")
        .single();
      if (error) throw toIpdWriteError(error, payload.ward, payload.bed_number);

      const created = inserted as IpdAdmissionRow;
      await recordAudit({
        action: "ipd.direct_admission_created",
        entity: "ipd_admissions",
        entityId: created.id,
        metadata: {
          patient_id: created.patient_id,
          ward: created.ward,
          bed_number: created.bed_number,
          admission_status: created.admission_status,
          attending_doctor: created.attending_doctor,
        },
      });

      return created;
    },
    onSuccess: () => {
      toast.success("Direct IPD admission created");
      setCreateOpen(false);
      resetCreateModal();
      void queryClient.invalidateQueries({ queryKey: ["ipd-admissions"] });
      void queryClient.invalidateQueries({ queryKey: ["portal-ipd"] });
    },
    onError: (err: Error) => {
      toast.error(err.message);
      // Another user may have changed the board (e.g. taken the bed): refetch.
      void queryClient.invalidateQueries({ queryKey: ["ipd-admissions"] });
    },
  });

  function handleDischargeSummaryHandoff(admission: IpdAdmissionWithPatient) {
    const searchParams = buildReferralHandoffSearch(admission);
    void navigate({ to: "/referrals", search: searchParams as never });
  }

  const editDoctorOptions = useMemo(() => {
    const base = DOCTORS.map((d) => d.name);
    if (editDoctor !== "none" && !base.includes(editDoctor)) {
      return [editDoctor, ...base];
    }
    return base;
  }, [editDoctor]);

  return (
    <div>
      <PageHeader
        title="IPD Ward & Bed Allocation Board"
        description="Admit patient-portal IPD requests, assign General / Private / ICU beds, track nursing & attending doctor notes, and hand off to Discharge Summary."
        action={
          <Dialog
            open={createOpen}
            onOpenChange={(isOpen) => {
              setCreateOpen(isOpen);
              if (isOpen) {
                setNewAdmittedAt(toLocalDateTimeInputValue());
              }
            }}
          >
            <DialogTrigger asChild>
              <Button className="gap-2">
                <Plus className="size-4" /> New Direct Admission
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>New Direct IPD Admission</DialogTitle>
                <DialogDescription>
                  Admit a registered walk-in or emergency patient directly to a ward bed.
                </DialogDescription>
              </DialogHeader>
              <form
                id="direct-ipd-form"
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  createDirectAdmission.mutate();
                }}
              >
                <div className="space-y-2">
                  <Label htmlFor="direct-patient">Patient</Label>
                  <Select value={newPatientId} onValueChange={setNewPatientId}>
                    <SelectTrigger id="direct-patient">
                      <SelectValue placeholder="Select registered patient" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Select registered patient</SelectItem>
                      {patients.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.full_name} · {p.uhid}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="direct-ward">Ward</Label>
                    <Select value={newWard} onValueChange={setNewWard}>
                      <SelectTrigger id="direct-ward">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CANONICAL_WARDS.map((ward) => (
                          <SelectItem key={ward} value={ward}>
                            {ward}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="direct-bed">Bed Number</Label>
                    <Input
                      id="direct-bed"
                      value={newBedNumber}
                      onChange={(e) => setNewBedNumber(e.target.value)}
                      placeholder="e.g. G-101, P-102, ICU-01"
                    />
                  </div>
                </div>

                {createConflict && (
                  <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    Bed {createConflict.bed_number} in {normalizeWard(createConflict.ward)} ward is
                    currently occupied by {createConflict.patients?.full_name ?? "another patient"}.
                  </p>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="direct-doctor">Attending Doctor</Label>
                    <Select value={newDoctor} onValueChange={setNewDoctor}>
                      <SelectTrigger id="direct-doctor">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Unassigned</SelectItem>
                        {DOCTORS.map((d) => (
                          <SelectItem key={d.id} value={d.name}>
                            {d.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="direct-status">Initial Status</Label>
                    <Select
                      value={newStatus}
                      onValueChange={(value) => setNewStatus(value as IpdAdmissionStatus)}
                    >
                      <SelectTrigger id="direct-status">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {IPD_STATUSES.map((status) => (
                          <SelectItem key={status} value={status}>
                            {formatIpdStatus(status)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="direct-admitted-at">Admission Date & Time</Label>
                  <Input
                    id="direct-admitted-at"
                    type="datetime-local"
                    value={newAdmittedAt}
                    onChange={(e) => setNewAdmittedAt(e.target.value)}
                    required
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="direct-nursing-notes">Nursing Notes</Label>
                  <Textarea
                    id="direct-nursing-notes"
                    rows={2}
                    value={newNursingNotes}
                    onChange={(e) => setNewNursingNotes(e.target.value)}
                    placeholder="Initial vitals, IV line, triage observations"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="direct-doctor-notes">Attending Doctor Notes</Label>
                  <Textarea
                    id="direct-doctor-notes"
                    rows={2}
                    value={newDoctorNotes}
                    onChange={(e) => setNewDoctorNotes(e.target.value)}
                    placeholder="Provisional diagnosis & inpatient orders"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="direct-general-notes">Admission Reason / Remarks</Label>
                  <Textarea
                    id="direct-general-notes"
                    rows={2}
                    value={newGeneralNotes}
                    onChange={(e) => setNewGeneralNotes(e.target.value)}
                    placeholder="Chief complaint or admission remarks"
                  />
                </div>
              </form>
              <DialogFooter>
                <Button
                  type="submit"
                  form="direct-ipd-form"
                  disabled={createDirectAdmission.isPending || Boolean(createConflict)}
                >
                  {createDirectAdmission.isPending ? "Admitting…" : "Create IPD Admission"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Pending Requests"
          value={stats.requested}
          hint="Portal IPD bookings awaiting bed allocation"
          icon={Clock}
        />
        <StatCard
          label="Active Inpatients"
          value={stats.activeCount}
          hint={`Gen ${stats.generalOccupied} · Pvt ${stats.privateOccupied} · ICU ${stats.icuOccupied}`}
          icon={BedDouble}
        />
        <StatCard
          label="ICU Occupied"
          value={stats.icuOccupied}
          hint="Critical care beds currently occupied"
          icon={Activity}
        />
        <StatCard
          label="Discharge Planned / Done"
          value={stats.dischargeReadyOrDone}
          hint="Ready for or completed Discharge Summary"
          icon={ClipboardCheck}
        />
      </div>

      <section className="mb-6 grid gap-3 md:grid-cols-3">
        {CANONICAL_WARDS.map((ward) => {
          const occupants = wardOccupancyMap[ward];
          return (
            <div key={ward} className="neo-sm p-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold">{ward} Ward</h2>
                <Badge variant={occupants.length > 0 ? "default" : "outline"}>
                  {occupants.length} occupied
                </Badge>
              </div>
              {occupants.length === 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">No active beds occupied</p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {occupants.slice(0, 6).map((occ) => (
                    <Badge key={occ.id} variant="secondary" className="text-[11px]">
                      {occ.bed_number || "No Bed"} · {occ.patients?.full_name ?? "Patient"}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </section>

      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="neo-inset flex flex-1 items-center gap-2 px-4 py-2">
          <Search className="size-4 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by patient name, UHID, mobile, bed number or doctor"
            className="w-full bg-transparent py-1 text-sm outline-none"
            aria-label="Search IPD admissions"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            value={statusTab}
            onValueChange={(value) =>
              setStatusTab(value as "all" | "requested" | "active" | "discharged" | "cancelled")
            }
          >
            <TabsList>
              <TabsTrigger value="all">All</TabsTrigger>
              <TabsTrigger value="requested">Requested</TabsTrigger>
              <TabsTrigger value="active">Active</TabsTrigger>
              <TabsTrigger value="discharged">Discharged</TabsTrigger>
              <TabsTrigger value="cancelled">Cancelled</TabsTrigger>
            </TabsList>
          </Tabs>

          <Select value={wardFilter} onValueChange={setWardFilter}>
            <SelectTrigger className="w-36" aria-label="Filter by ward">
              <SelectValue placeholder="All Wards" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Wards</SelectItem>
              {CANONICAL_WARDS.map((ward) => (
                <SelectItem key={ward} value={ward}>
                  {ward}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {admissionsQuery.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading IPD ward & bed board…</p>
      ) : filteredAdmissions.length === 0 ? (
        <EmptyState
          title="No IPD admissions found"
          description="Portal IPD admission requests and direct ward admissions will appear here."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {filteredAdmissions.map((admission) => {
            const canonicalWard = normalizeWard(admission.ward);
            const displayWard = canonicalWard ?? (admission.ward?.trim() || "Ward pending");
            const isRequested = admission.admission_status === "requested";

            return (
              <article
                key={admission.id}
                className="neo flex flex-col justify-between gap-4 p-5 transition-smooth"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-base font-semibold">
                          {admission.patients?.full_name ?? "Registered Patient"}
                        </h3>
                        <Badge variant={statusBadgeVariant(admission.admission_status)}>
                          {formatIpdStatus(admission.admission_status)}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        UHID: {admission.patients?.uhid ?? "—"} · Mobile:{" "}
                        {admission.patients?.phone ?? "—"}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline">{displayWard}</Badge>
                      <Badge variant={admission.bed_number ? "secondary" : "outline"}>
                        {admission.bed_number ? `Bed ${admission.bed_number}` : "Bed pending"}
                      </Badge>
                    </div>
                  </div>

                  <div className="grid gap-2 rounded-xl bg-muted/35 p-3 text-xs sm:grid-cols-2">
                    <div className="flex items-center gap-1.5">
                      <Stethoscope className="size-3.5 text-primary" />
                      <span>
                        <strong className="font-medium">Doctor:</strong>{" "}
                        {admission.attending_doctor || "Not assigned"}
                      </span>
                    </div>
                    <div>
                      <strong className="font-medium">Admitted:</strong>{" "}
                      {new Date(admission.admitted_at).toLocaleString()}
                    </div>
                    {admission.discharged_at && (
                      <div className="sm:col-span-2">
                        <strong className="font-medium">Discharged:</strong>{" "}
                        {new Date(admission.discharged_at).toLocaleString()}
                      </div>
                    )}
                  </div>

                  {(admission.notes || admission.nursing_notes || admission.doctor_notes) && (
                    <div className="space-y-1.5 text-xs">
                      {admission.notes && (
                        <p className="rounded-lg bg-muted/25 px-3 py-1.5 text-muted-foreground">
                          <span className="font-semibold text-foreground">Admission Notes:</span>{" "}
                          {admission.notes}
                        </p>
                      )}
                      {admission.nursing_notes && (
                        <p className="rounded-lg bg-muted/25 px-3 py-1.5 text-muted-foreground">
                          <span className="font-semibold text-foreground">Nursing Notes:</span>{" "}
                          {admission.nursing_notes}
                        </p>
                      )}
                      {admission.doctor_notes && (
                        <p className="rounded-lg bg-muted/25 px-3 py-1.5 text-muted-foreground">
                          <span className="font-semibold text-foreground">Doctor Notes:</span>{" "}
                          {admission.doctor_notes}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/50 pt-3">
                  <Button
                    type="button"
                    size="sm"
                    variant={isRequested ? "default" : "secondary"}
                    className="gap-1.5"
                    onClick={() => openManageModal(admission)}
                  >
                    <UserCheck className="size-3.5" />
                    {isRequested ? "Admit & Assign Bed" : "Manage Bed & Notes"}
                  </Button>
                  {admission.admission_status !== "cancelled" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="gap-1.5"
                      onClick={() => handleDischargeSummaryHandoff(admission)}
                    >
                      <FileText className="size-3.5" /> Prepare Discharge Summary
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Dialog
        open={Boolean(editingAdmission)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setEditingAdmission(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              Ward, Bed & Clinical Chart — {editingAdmission?.patients?.full_name ?? "Inpatient"}
            </DialogTitle>
            <DialogDescription>
              UHID: {editingAdmission?.patients?.uhid ?? "—"} · Current status:{" "}
              {editingAdmission ? formatIpdStatus(editingAdmission.admission_status) : "—"}
            </DialogDescription>
          </DialogHeader>

          <form
            id="manage-ipd-form"
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              updateAdmission.mutate();
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="ipd-ward-select">Ward</Label>
                <Select value={editWard} onValueChange={setEditWard}>
                  <SelectTrigger id="ipd-ward-select">
                    <SelectValue placeholder="Select ward" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Unassigned</SelectItem>
                    {CANONICAL_WARDS.map((ward) => (
                      <SelectItem key={ward} value={ward}>
                        {ward}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="ipd-bed-number">Bed Number</Label>
                <Input
                  id="ipd-bed-number"
                  value={editBedNumber}
                  onChange={(e) => setEditBedNumber(e.target.value)}
                  placeholder="e.g. G-101, P-102, ICU-01"
                />
              </div>
            </div>

            {editConflict && (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                Bed {editConflict.bed_number} in {normalizeWard(editConflict.ward)} ward is already
                occupied by {editConflict.patients?.full_name ?? "another inpatient"}.
              </p>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="ipd-status-select">Admission Status</Label>
                <Select
                  value={editStatus}
                  onValueChange={(value) => setEditStatus(value as IpdAdmissionStatus)}
                >
                  <SelectTrigger id="ipd-status-select">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {IPD_STATUSES.map((status) => (
                      <SelectItem key={status} value={status}>
                        {formatIpdStatus(status)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="ipd-attending-doctor">Attending Doctor</Label>
                <Select value={editDoctor} onValueChange={setEditDoctor}>
                  <SelectTrigger id="ipd-attending-doctor">
                    <SelectValue placeholder="Select doctor" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Unassigned</SelectItem>
                    {editDoctorOptions.map((doc) => (
                      <SelectItem key={doc} value={doc}>
                        {doc}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="ipd-nursing-notes">Nursing Notes</Label>
              <Textarea
                id="ipd-nursing-notes"
                rows={3}
                value={editNursingNotes}
                onChange={(e) => setEditNursingNotes(e.target.value)}
                placeholder="Shift vitals, intake/output chart, medication administration"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ipd-doctor-notes">Attending Doctor Notes</Label>
              <Textarea
                id="ipd-doctor-notes"
                rows={3}
                value={editDoctorNotes}
                onChange={(e) => setEditDoctorNotes(e.target.value)}
                placeholder="Daily clinical rounds, treatment plan & discharge readiness"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ipd-general-notes">General Admission Notes</Label>
              <Textarea
                id="ipd-general-notes"
                rows={2}
                value={editGeneralNotes}
                onChange={(e) => setEditGeneralNotes(e.target.value)}
                placeholder="Admission remarks or special instructions"
              />
            </div>
          </form>

          <DialogFooter className="gap-2">
            {editingAdmission && editingAdmission.admission_status !== "cancelled" && (
              <Button
                type="button"
                variant="outline"
                className="gap-1.5"
                onClick={() => handleDischargeSummaryHandoff(editingAdmission)}
              >
                <FileText className="size-4" /> Prepare Discharge Summary
              </Button>
            )}
            <Button
              type="submit"
              form="manage-ipd-form"
              disabled={updateAdmission.isPending || Boolean(editConflict)}
            >
              {updateAdmission.isPending ? "Saving…" : "Save Ward & Clinical Chart"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
