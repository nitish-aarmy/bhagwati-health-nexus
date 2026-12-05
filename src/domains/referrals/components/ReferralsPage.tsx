import { useSearch } from "@tanstack/react-router";
import type {
  DischargeSummaryQueueItem,
  FollowUpPreset,
  MedicationRow,
  SummaryMode,
} from "@/features/referral-summary/types";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, FileText, HeartPulse, Search, Stethoscope } from "lucide-react";

import { PageHeader } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { patientsTable } from "@/domains/patient/api/tables";
import { referralSummariesTable } from "@/domains/referrals/api/tables";
import { authApi } from "@/domains/identity/api/session";
import type { Json } from "@/integrations/supabase/types";
import { recordAudit } from "@/lib/audit";
import { formatDateDMY, formatDateTimeDMY } from "@/lib/utils";
import {
  COMPLAINTS_LIBRARY,
  DIAGNOSIS_LIBRARY,
  DIET_LIBRARY,
  DONTS_LIBRARY,
  DOS_LIBRARY,
  EMERGENCY_WARNING_LIBRARY,
  REFERRAL_TEMPLATES,
  TREATMENT_LIBRARY,
} from "@/features/referral-summary/library";
import { patientsQuery, referralSummariesQuery } from "@/lib/queries";
import {
  createEmptyDraft,
  EMPTY_MEDICATION_ROW,
  normalizeReferralDraft,
  useReferralDraft,
} from "@/features/referral-summary/useReferralDraft";
import {
  isReferralDraftCustomized,
  mergeIpdHandoffIntoDraft,
} from "@/features/referral-summary/handoff";
import { toast } from "sonner";
import { jsPDF } from "jspdf";

import {
  COMPLAINTS_USER_LIBRARY_KEY,
  DIAGNOSIS_USER_LIBRARY_KEY,
  DIET_USER_LIBRARY_KEY,
  DISCHARGE_SUMMARY_QUEUE_KEY,
  DONTS_USER_LIBRARY_KEY,
  DOS_USER_LIBRARY_KEY,
  EMERGENCY_WARNING_USER_LIBRARY_KEY,
  FOLLOW_UP_OPTIONS,
  MEDICINE_LIBRARY_KEY,
  MEDICINE_TYPES,
  MedicineLibraryItem,
  PATIENT_MEDICINE_LIBRARY_KEY_BASE,
  PRESET_MEDICINE_LIBRARY,
  PatientRow,
  ReferralSummaryRow,
  SavedSummaryEntry,
  TREATMENT_USER_LIBRARY_KEY,
  buildSummaryQueueItem,
  createId,
  createReferralHtml,
  doctorDisplayName,
  formatFollowUpAfterLabel,
  formatInvestigationsForDocument,
  formatSurgicalProceduresForDocument,
  hasText,
  joinNonEmpty,
  medicationSchedulePrintBlock,
  nextSummaryId,
  normalizeDetail,
  normalizeSummaryStatus,
  readSummaryQueue,
  toUpper,
} from "../lib/referral-document";
import {
  DoctorPicker,
  InvestigationEditor,
  PatientInfoBanner,
  SectionCard,
  SmartMultiPicker,
  SurgicalProcedureEditor,
  Tick,
} from "./ReferralEditors";

export function ReferralsPage() {
  const searchParams = useSearch({ from: "/_authenticated/referrals" });
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [patientId, setPatientId] = useState("");
  const [activeSummaryId, setActiveSummaryId] = useState<string | null>(null);
  const [summaryFilter, setSummaryFilter] = useState<"all" | "patient">("all");
  const [templateId, setTemplateId] = useState("");
  const [medicineLibrary, setMedicineLibrary] = useState<MedicineLibraryItem[]>([]);
  const [patientMedicineLibrary, setPatientMedicineLibrary] = useState<MedicineLibraryItem[]>([]);
  const [newMedicineType, setNewMedicineType] =
    useState<NonNullable<MedicationRow["medicineType"]>>("TAB");
  const [newMedicineName, setNewMedicineName] = useState("");
  const [isAddMedicineDialogOpen, setIsAddMedicineDialogOpen] = useState(false);
  const [medicineSectionRefreshKey, setMedicineSectionRefreshKey] = useState(0);
  const [savedMedicationIds, setSavedMedicationIds] = useState<string[]>([]);

  const patients = useQuery(patientsQuery(search));
  const referralSummaries = useQuery(referralSummariesQuery());
  const patientList = useMemo(() => (patients.data ?? []) as PatientRow[], [patients.data]);
  const referralSummaryRows = useMemo(
    () => (referralSummaries.data ?? []) as ReferralSummaryRow[],
    [referralSummaries.data],
  );

  const lookupPatientId = patientId || searchParams.patientId || "";
  const singlePatientLookup = useQuery({
    queryKey: ["referral-patient-lookup", lookupPatientId],
    enabled:
      Boolean(lookupPatientId) &&
      patients.isFetched &&
      !patientList.some((p) => p.id === lookupPatientId),
    queryFn: async () => {
      const { data, error } = await patientsTable()
        .select("*")
        .eq("id", lookupPatientId)
        .maybeSingle();
      if (error) throw error;
      return (data ?? null) as PatientRow | null;
    },
  });

  const selectedPatient = useMemo(
    () =>
      patientList.find((p) => p.id === patientId) ??
      (singlePatientLookup.data?.id === patientId ? singlePatientLookup.data : undefined),
    [patientId, patientList, singlePatientLookup.data],
  );

  const selectablePatients = useMemo(() => {
    if (selectedPatient && !patientList.some((p) => p.id === selectedPatient.id)) {
      return [selectedPatient, ...patientList];
    }
    return patientList;
  }, [patientList, selectedPatient]);

  const { draft, setDraft, lastSavedAt, hydratedPatientId, loadDraft } =
    useReferralDraft(patientId);

  const migratedLegacyQueueRef = useRef(false);
  const appliedHandoffKeyRef = useRef<string>("");
  const hydratedDbPatientRef = useRef<string>("");

  const hasHandoffParams = Boolean(
    searchParams.patientId ||
    searchParams.admissionId ||
    searchParams.mode ||
    searchParams.admittedAt ||
    searchParams.dischargedAt ||
    searchParams.doctorName ||
    searchParams.ward ||
    searchParams.bedNumber,
  );
  const handoffKey = useMemo(
    () => (hasHandoffParams ? JSON.stringify(searchParams) : ""),
    [hasHandoffParams, searchParams],
  );

  // One-time migration of legacy localStorage summary queue into referral_summaries
  useEffect(() => {
    if (!referralSummaries.isSuccess || migratedLegacyQueueRef.current) return;
    migratedLegacyQueueRef.current = true;

    const legacyItems = readSummaryQueue();
    if (legacyItems.length === 0) return;

    const existingIds = new Set(referralSummaryRows.map((row) => row.summary_id));
    const missingItems = legacyItems.filter(
      (item) => item.summaryId && !existingIds.has(item.summaryId),
    );
    if (missingItems.length === 0) return;

    const rowsToMigrate = missingItems.map((item) => ({
      summary_id: item.summaryId,
      patient_id: item.patientId ? item.patientId : null,
      patient_name: toUpper(item.patientName),
      summary_mode:
        item.summaryMode === "referral_summary" ? "referral_summary" : "discharge_summary",
      status: normalizeSummaryStatus(item.status),
      draft_snapshot: normalizeReferralDraft(item.draftSnapshot ?? {}, {
        patientId: item.patientId ?? "",
        summaryMode: item.summaryMode,
        updatedAt: item.preparedAt,
      }) as unknown as Json,
      updated_at: item.preparedAt,
    }));

    void (async () => {
      let migrated = false;
      const { error } = await referralSummariesTable().upsert(rowsToMigrate, {
        onConflict: "summary_id",
        ignoreDuplicates: true,
      });

      if (!error) {
        migrated = true;
      } else {
        for (const row of rowsToMigrate) {
          const singleRes = await referralSummariesTable().upsert(row, {
            onConflict: "summary_id",
            ignoreDuplicates: true,
          });
          if (!singleRes.error) {
            migrated = true;
          } else if (row.patient_id) {
            const orphanFallback = await referralSummariesTable().upsert(
              { ...row, patient_id: null },
              { onConflict: "summary_id", ignoreDuplicates: true },
            );
            if (!orphanFallback.error) migrated = true;
          }
        }
      }

      if (migrated) {
        await queryClient.invalidateQueries({ queryKey: referralSummariesQuery().queryKey });
      }
    })();
  }, [queryClient, referralSummaryRows, referralSummaries.isSuccess]);

  // Phase 1: Validate & select patient from IPD handoff search params
  useEffect(() => {
    if (!handoffKey || !searchParams.patientId) return;
    if (appliedHandoffKeyRef.current === handoffKey) return;
    if (!patients.isFetched) return;

    const inList = patientList.find((p) => p.id === searchParams.patientId);
    if (!inList && !singlePatientLookup.isFetched) return;

    const found =
      inList ??
      (singlePatientLookup.data?.id === searchParams.patientId
        ? singlePatientLookup.data
        : undefined);

    if (!found) {
      appliedHandoffKeyRef.current = handoffKey;
      if (patientId === searchParams.patientId) {
        setPatientId("");
      }
      toast.warning("Linked patient from IPD handoff was not found. Select a patient manually.");
      return;
    }

    if (patientId !== found.id) {
      setActiveSummaryId(null);
      setPatientId(found.id);
    }
  }, [
    handoffKey,
    patientId,
    patientList,
    patients.isFetched,
    searchParams.patientId,
    singlePatientLookup.data,
    singlePatientLookup.isFetched,
  ]);

  // Phase 2: Hydrate uncustomized draft from DB snapshot and/or apply IPD handoff cleanly
  useEffect(() => {
    if (searchParams.patientId && patientId !== searchParams.patientId) {
      if (appliedHandoffKeyRef.current !== handoffKey) return;
    }
    if (patientId && hydratedPatientId !== patientId) return;
    if (referralSummaries.isLoading) return;

    let workingDraft = draft;
    let hydratedFromDb = false;

    if (
      patientId &&
      hydratedDbPatientRef.current !== patientId &&
      !lastSavedAt &&
      !isReferralDraftCustomized(draft)
    ) {
      const matchingRows = referralSummaryRows.filter((row) => row.patient_id === patientId);
      const preferredRow =
        (searchParams.admissionId
          ? matchingRows.find((row) => {
              const snap = row.draft_snapshot as Record<string, unknown> | null;
              return snap && snap["admissionId"] === searchParams.admissionId;
            })
          : undefined) ?? matchingRows[0];

      if (preferredRow && preferredRow.draft_snapshot) {
        const normalizedDbDraft = normalizeReferralDraft(
          preferredRow.draft_snapshot as Record<string, unknown>,
          {
            patientId,
            activeSummaryId: preferredRow.summary_id,
            summaryMode:
              preferredRow.summary_mode === "referral_summary"
                ? "referral_summary"
                : "discharge_summary",
            updatedAt: preferredRow.updated_at,
          },
        );
        workingDraft = normalizedDbDraft;
        hydratedFromDb = true;
        setActiveSummaryId(preferredRow.summary_id);
        setTemplateId(normalizedDbDraft.templateId || "");
      }
      hydratedDbPatientRef.current = patientId;
    } else if (patientId) {
      hydratedDbPatientRef.current = patientId;
    }

    if (handoffKey && appliedHandoffKeyRef.current !== handoffKey) {
      appliedHandoffKeyRef.current = handoffKey;
      const merged = mergeIpdHandoffIntoDraft(workingDraft, searchParams, createId);
      if (merged.applied) {
        loadDraft(merged.nextDraft, patientId);
        return;
      }
      if (merged.preservedExisting) {
        if (hydratedFromDb) {
          loadDraft(workingDraft, patientId);
        }
        toast.info("Loaded existing customized draft for this patient.");
        return;
      }
    }

    if (hydratedFromDb) {
      loadDraft(workingDraft, patientId);
    }
  }, [
    draft,
    handoffKey,
    hydratedPatientId,
    lastSavedAt,
    loadDraft,
    patientId,
    referralSummaries.isLoading,
    referralSummaryRows,
    searchParams,
  ]);

  useEffect(() => {
    if (patientId && hydratedPatientId !== patientId) return;
    const draftSummaryId = draft.activeSummaryId?.trim() || null;
    setActiveSummaryId((prev) => (prev === draftSummaryId ? prev : draftSummaryId));
  }, [draft.activeSummaryId, hydratedPatientId, patientId]);

  useEffect(() => {
    if (patientId && hydratedPatientId !== patientId) return;
    if (draft.doctors.length > 0 || !draft.doctorName) return;
    setDraft((prev) => ({
      ...prev,
      doctors: [{ id: createId(), name: toUpper(prev.doctorName), degree: "", details: "" }],
    }));
  }, [draft.doctorName, draft.doctors.length, hydratedPatientId, patientId, setDraft]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(MEDICINE_LIBRARY_KEY);
      const parsed = raw ? (JSON.parse(raw) as MedicineLibraryItem[]) : [];
      const normalized = (Array.isArray(parsed) ? parsed : [])
        .map((item) => {
          const name = normalizeDetail(String(item?.name ?? "").trim());
          const type = MEDICINE_TYPES.includes(
            item?.type as NonNullable<MedicationRow["medicineType"]>,
          )
            ? (item.type as NonNullable<MedicationRow["medicineType"]>)
            : "TAB";
          return {
            id: String(item?.id ?? createId()),
            type,
            name,
            suggestedDose: normalizeDetail(String(item?.suggestedDose ?? "").trim()),
          };
        })
        .filter((item) => item.name.length > 0);

      const unique = Array.from(
        new Map(
          [...PRESET_MEDICINE_LIBRARY, ...normalized].map((item) => [
            `${item.type}:${item.name}`,
            {
              ...item,
              suggestedDose: normalizeDetail(String(item.suggestedDose ?? "").trim()),
            },
          ]),
        ).values(),
      );
      setMedicineLibrary(unique);

      window.localStorage.setItem(MEDICINE_LIBRARY_KEY, JSON.stringify(unique));
    } catch {
      setMedicineLibrary(PRESET_MEDICINE_LIBRARY);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!patientId) {
      setPatientMedicineLibrary([]);
      return;
    }
    try {
      const raw = window.localStorage.getItem(`${PATIENT_MEDICINE_LIBRARY_KEY_BASE}${patientId}`);
      const parsed = raw ? (JSON.parse(raw) as MedicineLibraryItem[]) : [];
      const normalized = (Array.isArray(parsed) ? parsed : [])
        .map((item) => ({
          id: String(item?.id ?? createId()),
          type: MEDICINE_TYPES.includes(item?.type as NonNullable<MedicationRow["medicineType"]>)
            ? (item.type as MedicationRow["medicineType"])
            : "TAB",
          name: normalizeDetail(String(item?.name ?? "").trim()),
          suggestedDose: normalizeDetail(String(item?.suggestedDose ?? "").trim()),
        }))
        .filter((item) => item.name.length > 0);

      setPatientMedicineLibrary(normalized);
    } catch {
      setPatientMedicineLibrary([]);
    }
  }, [patientId]);

  const applyTemplate = (nextTemplateId: string) => {
    setTemplateId(nextTemplateId);
    const template = REFERRAL_TEMPLATES.find((item) => item.id === nextTemplateId);
    if (!template) return;
    setDraft((prev) => ({
      ...prev,
      templateId: template.id,
      diagnosis: template.diagnosis,
      treatmentGiven: template.treatmentGiven,
      dietAdvice: template.dietAdvice,
      dos: template.dos,
      donts: template.donts,
      emergencyWarnings: template.emergencyWarnings,
    }));
  };

  const addMedicationRow = () => {
    setDraft((prev) => ({
      ...prev,
      medication: [...prev.medication, { ...EMPTY_MEDICATION_ROW, id: createId() }],
    }));
  };

  const removeMedicationRow = (id: string) => {
    setDraft((prev) => {
      const nextMedication = prev.medication.filter((item) => item.id !== id);
      return {
        ...prev,
        medication:
          nextMedication.length > 0
            ? nextMedication
            : [{ ...EMPTY_MEDICATION_ROW, id: createId() }],
      };
    });
  };

  const addMedicineToDraft = () => {
    const name = toUpper(normalizeDetail(newMedicineName.trim()));
    if (!name) {
      toast.error("Enter medicine name");
      return false;
    }
    setDraft((prev) => {
      const index = prev.medication.findIndex((row) => !hasText(row.medicineName));
      const targetIndex = index >= 0 ? index : prev.medication.length;
      return {
        ...prev,
        medication:
          index >= 0
            ? prev.medication.map((row, rowIndex) =>
                rowIndex === targetIndex
                  ? { ...row, medicineName: name, medicineType: newMedicineType }
                  : row,
              )
            : [
                ...prev.medication,
                {
                  ...EMPTY_MEDICATION_ROW,
                  id: createId(),
                  medicineName: name,
                  medicineType: newMedicineType,
                },
              ],
      };
    });

    setNewMedicineName("");
    toast.success("Medicine added to the draft");
    return true;
  };

  const handleSaveMedicineFromDialog = () => {
    const saved = addMedicineToDraft();
    if (!saved) return;
    setIsAddMedicineDialogOpen(false);
  };

  const removeMedicineFromLibrary = (id: string) => {
    const nextLibrary = medicineLibrary.filter((item) => item.id !== id);
    setMedicineLibrary(nextLibrary);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(MEDICINE_LIBRARY_KEY, JSON.stringify(nextLibrary));
    }
    // remove from patient-specific library if present
    if (patientId && typeof window !== "undefined") {
      try {
        const raw = window.localStorage.getItem(`${PATIENT_MEDICINE_LIBRARY_KEY_BASE}${patientId}`);
        const parsed = raw ? (JSON.parse(raw) as MedicineLibraryItem[]) : [];
        const nextP = (Array.isArray(parsed) ? parsed : []).filter(
          (it) => it.id !== id && `${it.type}:${it.name}` !== id,
        );
        window.localStorage.setItem(
          `${PATIENT_MEDICINE_LIBRARY_KEY_BASE}${patientId}`,
          JSON.stringify(nextP),
        );
        setPatientMedicineLibrary(nextP);
      } catch {
        // ignore
      }
    }

    toast.success("Medicine removed from saved list");
  };

  const medicineOptions = useMemo(() => {
    const fromLibrary = medicineLibrary
      .filter((item) => item.name.trim().length > 0)
      .map((item) => ({
        name: item.name,
        type: item.type,
        suggestedDose: item.suggestedDose,
      }));

    const unique = Array.from(
      new Map(fromLibrary.map((item) => [`${item.type}:${item.name}`, item])).values(),
    );
    unique.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return unique;
  }, [medicineLibrary]);

  const updateMedication = (id: string, patch: Partial<MedicationRow>) => {
    setDraft((prev) => ({
      ...prev,
      medication: prev.medication.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const persistMedicineLibrary = (nextLibrary: MedicineLibraryItem[]) => {
    setMedicineLibrary(nextLibrary);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(MEDICINE_LIBRARY_KEY, JSON.stringify(nextLibrary));
    }
  };

  const persistPatientMedicineLibrary = (nextLibrary: MedicineLibraryItem[]) => {
    setPatientMedicineLibrary(nextLibrary);
    if (typeof window !== "undefined" && patientId) {
      window.localStorage.setItem(
        `${PATIENT_MEDICINE_LIBRARY_KEY_BASE}${patientId}`,
        JSON.stringify(nextLibrary),
      );
    }
  };

  const saveMedicationEntry = (row: MedicationRow) => {
    const medicineName = normalizeDetail(row.medicineName.trim());
    if (!medicineName) {
      toast.error("Select or enter medicine name before saving entry");
      return;
    }

    const medicineType = row.medicineType ?? "TAB";
    const suggestedDose = normalizeDetail((row.dose || "").trim());
    const existingIndex = medicineLibrary.findIndex(
      (item) =>
        item.type === medicineType && item.name.trim().toLowerCase() === medicineName.toLowerCase(),
    );

    if (existingIndex >= 0) {
      const updated = [...medicineLibrary];
      const existingEntry = updated[existingIndex];
      if (!existingEntry) return;
      if (suggestedDose && !hasText(existingEntry.suggestedDose || "")) {
        updated[existingIndex] = { ...existingEntry, suggestedDose };
        persistMedicineLibrary(updated);
      }
      const updatedEntry = updated[existingIndex];
      // also persist to patient library if present
      if (patientId && updatedEntry) {
        try {
          const raw = window.localStorage.getItem(
            `${PATIENT_MEDICINE_LIBRARY_KEY_BASE}${patientId}`,
          );
          const parsed = raw ? (JSON.parse(raw) as MedicineLibraryItem[]) : [];
          const pNext = Array.from(
            new Map(
              [...(Array.isArray(parsed) ? parsed : []), updatedEntry].map((it) => [
                `${it.type}:${it.name}`,
                it,
              ]),
            ).values(),
          );
          persistPatientMedicineLibrary(pNext);
        } catch {
          // ignore
        }
      }
    } else {
      persistMedicineLibrary([
        ...medicineLibrary,
        {
          id: createId(),
          type: medicineType,
          name: medicineName,
          suggestedDose,
        },
      ]);
      // Also add to patient-specific library if a patient is selected
      if (patientId) {
        try {
          const raw = window.localStorage.getItem(
            `${PATIENT_MEDICINE_LIBRARY_KEY_BASE}${patientId}`,
          );
          const parsed = raw ? (JSON.parse(raw) as MedicineLibraryItem[]) : [];
          const nextP = Array.from(
            new Map(
              [
                ...(Array.isArray(parsed) ? parsed : []),
                { id: createId(), type: medicineType, name: medicineName, suggestedDose },
              ].map((it) => [`${it.type}:${it.name}`, it]),
            ).values(),
          );
          persistPatientMedicineLibrary(nextP);
        } catch {
          // ignore
        }
      }
    }

    setDraft((prev) => {
      return {
        ...prev,
        medication: [{ ...EMPTY_MEDICATION_ROW, id: createId() }],
        savedMedicationEntries: [...prev.savedMedicationEntries, row],
      };
    });
    setMedicineSectionRefreshKey((previous) => previous + 1);
    setSavedMedicationIds((previous) =>
      previous.includes(row.id) ? previous : [...previous, row.id],
    );

    toast.success("Medication entry saved and section refreshed.");
  };

  const printReferral = () => {
    if (typeof window === "undefined") return;
    if (!selectedPatient) {
      toast.error("Select a patient before printing referral");
      return;
    }

    const summaryId =
      activeSummaryId ||
      nextSummaryId(
        draft.summaryMode,
        referralSummaryRows.map((row) => row.summary_id),
        { persist: false },
      );
    const html = createReferralHtml({
      patientName: selectedPatient.full_name,
      patientRegistrationId: selectedPatient.uhid,
      ageGender: `${selectedPatient.age ?? "-"} / ${selectedPatient.gender ?? "-"}`,
      summaryId,
      draft,
    });

    // Primary flow: open popup immediately in click handler so browsers keep print allowed.
    const printWindow = window.open("", "referral-print", "width=1000,height=1100");
    if (printWindow) {
      printWindow.document.open();
      printWindow.document.write(html);
      printWindow.document.close();

      const triggerPrint = () => {
        try {
          printWindow.focus();
          printWindow.print();
        } catch {
          // Fall through to iframe fallback if printing fails.
        }
      };

      if (printWindow.document.readyState === "complete") {
        window.setTimeout(triggerPrint, 200);
      } else {
        printWindow.onload = () => {
          window.setTimeout(triggerPrint, 200);
        };
      }

      // Safety net: some browsers never fire onload for document.write windows.
      window.setTimeout(triggerPrint, 900);
      return;
    }

    // Fallback flow: hidden iframe for environments where popup creation fails.
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";

    document.body.appendChild(iframe);
    const frameWindow = iframe.contentWindow;
    if (!frameWindow) {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      toast.error("Print did not start. Please use Export PDF instead.");
      return;
    }

    frameWindow.document.open();
    frameWindow.document.write(html);
    frameWindow.document.close();
    window.setTimeout(() => {
      frameWindow.focus();
      frameWindow.print();
      window.setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }, 250);
  };

  const saveSummaryMutation = useMutation({
    mutationFn: async (status: DischargeSummaryQueueItem["status"]) => {
      if (!patientId || !selectedPatient) {
        throw new Error("Select a patient before saving the summary");
      }
      const dbStatus: "draft" | "ready" = status === "draft" ? "draft" : "ready";
      let resolvedSummaryId = activeSummaryId?.trim() || draft.activeSummaryId?.trim() || "";
      if (!resolvedSummaryId) {
        const knownSummaryIds = new Set<string>(referralSummaryRows.map((row) => row.summary_id));
        const { data: existingIdRows } = await referralSummariesTable().select("summary_id");
        if (Array.isArray(existingIdRows)) {
          for (const row of existingIdRows as Array<{ summary_id?: unknown }>) {
            const existingId = typeof row?.summary_id === "string" ? row.summary_id.trim() : "";
            if (existingId) knownSummaryIds.add(existingId);
          }
        }
        resolvedSummaryId = nextSummaryId(draft.summaryMode, knownSummaryIds);
      }
      const summaryId = resolvedSummaryId;
      const nowIso = new Date().toISOString();
      const snapshot = normalizeReferralDraft(draft, {
        patientId: selectedPatient.id,
        activeSummaryId: summaryId,
        updatedAt: nowIso,
      });

      const { data: authData } = await authApi().getUser();
      const createdBy = authData.user?.id ?? null;

      const { data: savedRow, error } = await referralSummariesTable()
        .upsert(
          {
            summary_id: summaryId,
            patient_id: selectedPatient.id,
            patient_name: toUpper(selectedPatient.full_name),
            summary_mode: draft.summaryMode,
            status: dbStatus,
            draft_snapshot: snapshot as unknown as Json,
            ...(createdBy ? { created_by: createdBy } : {}),
          },
          { onConflict: "summary_id" },
        )
        .select()
        .single();

      if (error) throw error;
      if (!savedRow) throw new Error("Summary could not be saved");

      await recordAudit({
        action: dbStatus === "draft" ? "referral_summary.draft_saved" : "referral_summary.saved",
        entity: "referral_summaries",
        entityId: savedRow.id,
        metadata: {
          summary_id: savedRow.summary_id,
          patient_id: selectedPatient.id,
          summary_mode: draft.summaryMode,
          status: dbStatus,
        },
      });

      return { savedRow, dbStatus, snapshot };
    },
    onSuccess: async ({ savedRow, dbStatus, snapshot }) => {
      const persistedSnapshot = normalizeReferralDraft(snapshot, {
        patientId: selectedPatient?.id ?? patientId,
        activeSummaryId: savedRow.summary_id,
        updatedAt: snapshot.updatedAt,
      });
      setActiveSummaryId(savedRow.summary_id);
      loadDraft(persistedSnapshot, selectedPatient?.id ?? patientId);

      if (typeof window !== "undefined" && window.localStorage) {
        try {
          const item = buildSummaryQueueItem({
            patientId: savedRow.patient_id ?? selectedPatient?.id ?? "",
            patientName: savedRow.patient_name,
            summaryMode:
              savedRow.summary_mode === "referral_summary"
                ? "referral_summary"
                : "discharge_summary",
            status: dbStatus,
            draft: snapshot,
            summaryId: savedRow.summary_id,
          });
          const existing = readSummaryQueue().filter(
            (entry) => entry.summaryId !== savedRow.summary_id,
          );
          window.localStorage.setItem(
            DISCHARGE_SUMMARY_QUEUE_KEY,
            JSON.stringify([item, ...existing].slice(0, 100)),
          );
        } catch {
          // Ignore localStorage failures when DB persistence succeeded.
        }
      }

      await queryClient.invalidateQueries({ queryKey: referralSummariesQuery().queryKey });
      toast.success(dbStatus === "draft" ? "Summary saved as draft" : "Summary saved");
    },
    onError: (err: unknown) => {
      toast.error(err instanceof Error ? err.message : "Summary could not be saved");
    },
  });

  const saveSummaryToQueue = (status: DischargeSummaryQueueItem["status"]) => {
    if (!patientId || !selectedPatient) {
      toast.error("Select a patient before saving the summary");
      return;
    }
    saveSummaryMutation.mutate(status);
  };

  const handleManualPatientChange = (nextPatientId: string) => {
    setActiveSummaryId(null);
    hydratedDbPatientRef.current = "";
    setPatientId(nextPatientId);
  };

  const handleNewSummary = () => {
    setActiveSummaryId(null);
    setTemplateId("");
    const fresh = createEmptyDraft();
    loadDraft(fresh, patientId);
    toast.success("Started a new summary draft");
  };

  const savedSummaries = useMemo<SavedSummaryEntry[]>(() => {
    const bySummaryId = new Map<string, SavedSummaryEntry>();

    for (const row of referralSummaries.data ?? []) {
      bySummaryId.set(row.summary_id, {
        id: row.id,
        summary_id: row.summary_id,
        patient_id: row.patient_id,
        patient_name: toUpper(row.patient_name),
        summary_mode:
          row.summary_mode === "referral_summary" ? "referral_summary" : "discharge_summary",
        status: normalizeSummaryStatus(row.status),
        draft_snapshot:
          row.draft_snapshot && typeof row.draft_snapshot === "object"
            ? (row.draft_snapshot as Record<string, unknown>)
            : {},
        updated_at: row.updated_at,
        source: "db",
      });
    }

    for (const item of readSummaryQueue()) {
      if (!item.summaryId || bySummaryId.has(item.summaryId)) continue;
      bySummaryId.set(item.summaryId, {
        id: item.id,
        summary_id: item.summaryId,
        patient_id: item.patientId || null,
        patient_name: toUpper(item.patientName),
        summary_mode:
          item.summaryMode === "referral_summary" ? "referral_summary" : "discharge_summary",
        status: normalizeSummaryStatus(item.status),
        draft_snapshot:
          item.draftSnapshot && typeof item.draftSnapshot === "object"
            ? (item.draftSnapshot as Record<string, unknown>)
            : {},
        updated_at: item.preparedAt,
        source: "local",
      });
    }

    return Array.from(bySummaryId.values())
      .filter((entry) => summaryFilter === "all" || !patientId || entry.patient_id === patientId)
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  }, [patientId, referralSummaries.data, summaryFilter]);

  const handleLoadSavedSummary = (entry: SavedSummaryEntry) => {
    const targetPatientId = entry.patient_id ?? "";
    const normalized = normalizeReferralDraft(entry.draft_snapshot, {
      patientId: targetPatientId,
      summaryMode: entry.summary_mode,
      activeSummaryId: entry.summary_id,
      updatedAt: entry.updated_at,
    });
    hydratedDbPatientRef.current = targetPatientId;
    setActiveSummaryId(entry.summary_id);
    setTemplateId(normalized.templateId || "");
    loadDraft(normalized, targetPatientId);
    setPatientId(targetPatientId);
    if (!targetPatientId) {
      toast.info(`Loaded summary ${entry.summary_id}. Select a patient before saving.`);
    } else {
      toast.success(`Loaded summary ${entry.summary_id}`);
    }
  };

  const exportPdf = () => {
    if (!selectedPatient) {
      toast.error("Select a patient before exporting PDF");
      return;
    }

    const doc = new jsPDF({ unit: "mm", format: "a4" });
    const pageWidth = 210;
    const pageHeight = 297;
    const margin = 12;
    const lineWidth = pageWidth - margin * 2;
    let y = 14;

    const writeBlock = (title: string, value: string) => {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.text(title, margin, y);
      y += 5;

      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      const lines = doc.splitTextToSize(value || "-", lineWidth);
      lines.forEach((line: string) => {
        if (y > 285) {
          doc.addPage();
          y = 14;
        }
        doc.text(line, margin, y);
        y += 4.8;
      });
      y += 2;
    };

    const writeBlockIfValue = (title: string, value: string) => {
      if (!hasText(value)) return;
      writeBlock(title, value);
    };

    const writeInlineBlock = (title: string, value: string) => {
      const values = value.split("\n");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.text(`${title}:`, margin, y);
      doc.setFont("helvetica", "normal");
      doc.text(values[0] || "-", margin + 38, y);
      values.slice(1).forEach((line) => {
        y += 4.8;
        doc.text(line, margin + 38, y);
      });
      y += 7;
    };

    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    const summaryLabel =
      draft.summaryMode === "referral_summary" ? "REFERRAL SUMMARY" : "DISCHARGE SUMMARY";
    const summaryId =
      activeSummaryId ||
      nextSummaryId(
        draft.summaryMode,
        referralSummaryRows.map((row) => row.summary_id),
        { persist: false },
      );
    doc.text(summaryLabel, pageWidth / 2, y, { align: "center" });
    y += 6;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text(`Generated: ${formatDateTimeDMY(new Date())}`, pageWidth - margin, y, {
      align: "right",
    });
    y += 7;

    writeBlock(
      draft.summaryMode === "referral_summary" ? "Referral ID" : "Discharge ID",
      summaryId,
    );
    writeBlock("Patient Registration ID", selectedPatient.uhid);
    writeBlock("Patient Name", selectedPatient.full_name);
    writeBlockIfValue(
      "Age/Sex",
      `${selectedPatient.age ?? ""} / ${selectedPatient.gender ?? ""}`.replace(/^\s*\/\s*$/, ""),
    );
    writeBlockIfValue("Admission Date", formatDateDMY(draft.admissionDate));
    writeBlockIfValue("Discharge Date", formatDateDMY(draft.dischargeDate));
    const printableDoctors =
      draft.doctors.length > 0
        ? draft.doctors
        : [{ id: "fallback", name: draft.doctorName, degree: "", details: "" }];
    printableDoctors.forEach((doctor, index) => {
      writeInlineBlock(
        index === 0 ? "Treating Doctor" : "Co-surgeon",
        [doctor.name, doctor.degree].filter(hasText).join("\n"),
      );
    });
    writeBlockIfValue(
      draft.summaryMode === "referral_summary" ? "Referral Summary" : "Discharge Summary",
      draft.referralSummary,
    );
    writeBlockIfValue("Chief Complaints", joinNonEmpty(draft.chiefComplaints));
    writeBlockIfValue("Past Medical History", draft.patientHistory.toUpperCase());
    writeBlockIfValue("Allergies", draft.allergies.toUpperCase());
    writeBlockIfValue(
      "Discharge Diagnosis",
      String(draft.provisionalDiagnosisText ?? "").toUpperCase(),
    );
    writeBlockIfValue("Diagnosis", joinNonEmpty(draft.diagnosis));
    if (draft.investigations.length > 0)
      writeBlock("Investigations", formatInvestigationsForDocument(draft.investigations));
    if (draft.surgicalProcedures.length > 0)
      writeBlock(
        "Surgical Procedure",
        formatSurgicalProceduresForDocument(draft.surgicalProcedures),
      );
    writeBlockIfValue("Medical Management", joinNonEmpty(draft.treatmentGiven));
    writeBlockIfValue("Other Advice", draft.doctorNotes);

    const followUpPrintLabel = formatFollowUpAfterLabel(
      draft.followUpDays,
      draft.customFollowUpDays,
    );
    if (followUpPrintLabel) writeBlock("Follow Ups After", followUpPrintLabel);

    const medicationText = [...draft.savedMedicationEntries, ...draft.medication]
      .filter((med) => med.medicineName.trim().length > 0)
      .map(medicationSchedulePrintBlock)
      .join("\n\n");
    writeBlockIfValue("Medications and Advice", medicationText);

    writeBlockIfValue("Referral Reason", draft.referralReason);
    writeBlockIfValue(
      "Referred To",
      [
        hasText(draft.referredHospital) ? draft.referredHospital : "",
        hasText(draft.referredDepartment) ? draft.referredDepartment : "",
        hasText(draft.referredDoctor) ? `Dr. ${draft.referredDoctor}` : "",
      ]
        .filter(Boolean)
        .join(" | "),
    );
    writeBlockIfValue("Urgency", draft.urgency);
    writeBlockIfValue("Transfer Mode", draft.transferMode);
    if (draft.dischargedToHome) writeBlock("Discharge Status", "PATIENT DISCHARGED TO HOME");
    writeBlockIfValue(
      "Patient Condition During Discharge",
      draft.patientConditionDuringDischarge.toUpperCase(),
    );
    if (draft.dischargedWithoutConsent)
      writeBlock("Discharge Status", "PATIENT DISCHARGED WITHOUT DOCTOR CONSENT");
    writeBlockIfValue("Post Operative Precautionary Advice", joinNonEmpty(draft.dietAdvice));
    writeBlockIfValue("Do's", joinNonEmpty(draft.dos));
    writeBlockIfValue("Don'ts", joinNonEmpty(draft.donts));
    writeBlockIfValue("Emergency Warnings", joinNonEmpty(draft.emergencyWarnings));

    const footerY = pageHeight - 26;
    const doctorFooterX = pageWidth - margin - 120 - 10;
    const hospitalFooterX = pageWidth - margin - 14;
    const signatureLineWidth = 52;
    const doctorSignatureY = footerY + 6;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text("Doctor Signature", doctorFooterX - 8, doctorSignatureY);
    doc.line(
      doctorFooterX - 8,
      doctorSignatureY + 4,
      doctorFooterX + signatureLineWidth,
      doctorSignatureY + 4,
    );
    doc.text("Hospital Seal", hospitalFooterX + 14, footerY);
    doc.line(
      hospitalFooterX + 12,
      footerY + 4,
      hospitalFooterX + signatureLineWidth + 12,
      footerY + 4,
    );

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    const doctorNameText = draft.doctors[0]
      ? doctorDisplayName(draft.doctors[0])
      : draft.doctorName || "-";
    doc.text(doctorNameText, doctorFooterX - 8, doctorSignatureY + 9);

    const fileSafeName = selectedPatient.full_name
      .replace(/[^a-z0-9]+/gi, "_")
      .replace(/^_+|_+$/g, "");
    doc.save(`referral-summary-${fileSafeName || "patient"}-${selectedPatient.uhid}.pdf`);
    toast.success("Referral PDF exported");
  };

  return (
    <div>
      <PageHeader
        title="IPD Discharge & Referral Workspace"
        description="Complete discharge plus referral summary with searchable master libraries, reusable templates and autosave drafts."
      />

      <section className="neo mb-5 grid gap-3 p-4 lg:grid-cols-2">
        <div className="space-y-2 lg:col-span-2">
          <Label htmlFor="patient-search">Search patient</Label>
          <div className="neo-inset flex items-center gap-2 rounded-xl px-3">
            <Search className="size-4 text-muted-foreground" />
            <input
              id="patient-search"
              className="w-full bg-transparent py-2 text-sm outline-none"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by UHID, name or mobile"
            />
          </div>
          <Select value={patientId} onValueChange={handleManualPatientChange}>
            <SelectTrigger>
              <SelectValue placeholder="Select patient to start draft" />
            </SelectTrigger>
            <SelectContent>
              {selectablePatients
                .slice()
                .sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)))
                .map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.full_name} · {p.uhid} · {p.phone}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          {activeSummaryId && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/40 px-3 py-2 text-xs">
              <span>
                Editing saved summary:{" "}
                <span className="font-semibold text-foreground">{activeSummaryId}</span>
              </span>
              <Button type="button" variant="outline" size="sm" onClick={handleNewSummary}>
                New Summary
              </Button>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <Label>Smart template</Label>
          <Select value={templateId} onValueChange={applyTemplate}>
            <SelectTrigger>
              <SelectValue placeholder="Apply one-click template" />
            </SelectTrigger>
            <SelectContent>
              {[...REFERRAL_TEMPLATES]
                .slice()
                .sort((a, b) => String(a.label).localeCompare(String(b.label)))
                .map((template) => (
                  <SelectItem key={template.id} value={template.id}>
                    {template.label}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            Auto-saved every 4 seconds
            {lastSavedAt ? ` · last save ${formatDateTimeDMY(lastSavedAt)}` : ""}
          </p>
        </div>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <SectionCard
          title="Discharge Summary"
          description="Clinical narrative and ready-made master pickers"
          icon={Stethoscope}
        >
          <div className="space-y-2">
            <Label>Document Type (Referral/Discharge)</Label>
            <Select
              value={draft.summaryMode}
              onValueChange={(value) =>
                setDraft((prev) => ({ ...prev, summaryMode: value as SummaryMode }))
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="discharge_summary">DISCHARGE</SelectItem>
                <SelectItem value="referral_summary">REFERRAL</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Select DISCHARGE when patient is discharged; select REFERRAL only when patient is
              referred.
            </p>
          </div>

          <PatientInfoBanner
            name={selectedPatient?.full_name || "Not selected"}
            age={selectedPatient?.age ? String(selectedPatient.age) : "-"}
            gender={selectedPatient?.gender || "-"}
            admissionDate={draft.admissionDate}
            dischargeDate={draft.dischargeDate}
            ward={draft.ward ?? ""}
            bedNumber={draft.bedNumber ?? ""}
            doctors={draft.doctors}
          />

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="admissionDate">Admission Date</Label>
              <Input
                id="admissionDate"
                type="date"
                value={draft.admissionDate}
                onChange={(e) => setDraft((prev) => ({ ...prev, admissionDate: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="dischargeDate">Discharge Date</Label>
              <Input
                id="dischargeDate"
                type="date"
                value={draft.dischargeDate}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    dischargeDate: e.target.value,
                    dischargedToHome: e.target.value ? true : prev.dischargedToHome,
                  }))
                }
              />
            </div>
          </div>

          <DoctorPicker
            value={draft.doctors}
            onChange={(doctors) =>
              setDraft((prev) => ({
                ...prev,
                doctors,
                doctorName: doctors[0]?.name ? doctorDisplayName(doctors[0]) : "",
              }))
            }
          />

          <SmartMultiPicker
            title="Chief Complaints"
            allItems={COMPLAINTS_LIBRARY}
            value={draft.chiefComplaints}
            onChange={(next) => setDraft((prev) => ({ ...prev, chiefComplaints: next }))}
            persistKey={COMPLAINTS_USER_LIBRARY_KEY}
            addLabel="Add"
          />

          <div className="space-y-2 rounded-2xl border border-border/70 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">Past Medical History</p>
              <Dialog>
                <DialogTrigger asChild>
                  <Button type="button" variant="secondary" size="sm">
                    Open History Dialog
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Past Medical History</DialogTitle>
                    <DialogDescription>
                      Enter patient past medical history details.
                    </DialogDescription>
                  </DialogHeader>
                  <Textarea
                    rows={8}
                    value={draft.patientHistory}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, patientHistory: e.target.value }))
                    }
                    className="uppercase"
                    placeholder="PAST MEDICAL HISTORY"
                  />
                </DialogContent>
              </Dialog>
            </div>
            <p className="text-xs uppercase text-muted-foreground">
              {draft.patientHistory || "No past medical history added yet."}
            </p>
          </div>

          <div className="space-y-2 rounded-2xl border border-border/70 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">Allergies</p>
            </div>
            <Textarea
              rows={3}
              value={draft.allergies}
              onChange={(e) => setDraft((prev) => ({ ...prev, allergies: e.target.value }))}
              className="uppercase"
              placeholder="ALLERGIES"
            />
          </div>

          <SmartMultiPicker
            title="Discharge Diagnosis"
            allItems={DIAGNOSIS_LIBRARY}
            value={draft.diagnosis}
            onChange={(next) => setDraft((prev) => ({ ...prev, diagnosis: next }))}
            persistKey={DIAGNOSIS_USER_LIBRARY_KEY}
            addLabel="Add Diagnosis"
          />

          <InvestigationEditor
            value={draft.investigations}
            onChange={(next) => setDraft((prev) => ({ ...prev, investigations: next }))}
          />

          <SurgicalProcedureEditor
            value={draft.surgicalProcedures}
            onChange={(next) => setDraft((prev) => ({ ...prev, surgicalProcedures: next }))}
          />

          <SmartMultiPicker
            title="Medical Management"
            allItems={TREATMENT_LIBRARY}
            value={draft.treatmentGiven}
            onChange={(next) => setDraft((prev) => ({ ...prev, treatmentGiven: next }))}
            persistKey={TREATMENT_USER_LIBRARY_KEY}
            addLabel="Add"
          />
        </SectionCard>

        <SectionCard
          key={medicineSectionRefreshKey}
          title="Medications and Advice"
          description="Pharmacy linked structure with schedule-ready data"
          icon={HeartPulse}
        >
          <div className="space-y-3">
            <div className="space-y-2 rounded-2xl border border-border/70 p-3">
              <p className="text-sm font-medium">Medicine Listing</p>
              <p className="text-xs text-muted-foreground">
                Save medicine once for future use, then pick it from dropdown.
              </p>
              <Dialog open={isAddMedicineDialogOpen} onOpenChange={setIsAddMedicineDialogOpen}>
                <DialogTrigger asChild>
                  <Button type="button" variant="outline">
                    Add New Medicine
                  </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-md">
                  <DialogHeader>
                    <DialogTitle>Add New Medicine</DialogTitle>
                    <DialogDescription>
                      Fill medicine details to add it to this draft.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-3">
                    <div className="space-y-2">
                      <Label>Medicine Type</Label>
                      <Select
                        value={newMedicineType}
                        onValueChange={(value) =>
                          setNewMedicineType(value as NonNullable<MedicationRow["medicineType"]>)
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {[...MEDICINE_TYPES]
                            .slice()
                            .sort((a, b) => String(a).localeCompare(String(b)))
                            .map((type) => (
                              <SelectItem key={type} value={type}>
                                {type}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="new-medicine-name">Medicine Name</Label>
                      <Input
                        id="new-medicine-name"
                        value={newMedicineName}
                        onChange={(e) =>
                          setNewMedicineName(String(e.target.value ?? "").toUpperCase())
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleSaveMedicineFromDialog();
                          }
                        }}
                        placeholder="Enter medicine name"
                      />
                    </div>
                  </div>
                  <DialogFooter>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setIsAddMedicineDialogOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button type="button" onClick={handleSaveMedicineFromDialog}>
                      Save
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>

            {draft.medication.map((row) => (
              <article key={row.id} className="neo-inset rounded-2xl p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-muted-foreground">Medicine entry</p>
                  <div className="flex items-center gap-2">
                    {!savedMedicationIds.includes(row.id) && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => saveMedicationEntry(row)}
                      >
                        Save Entry
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => removeMedicationRow(row.id)}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Select
                    value={row.medicineType ?? "TAB"}
                    onValueChange={(value) =>
                      updateMedication(row.id, {
                        medicineType: value as NonNullable<MedicationRow["medicineType"]>,
                      })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Medicine Type" />
                    </SelectTrigger>
                    <SelectContent>
                      {MEDICINE_TYPES.slice()
                        .sort((a, b) => String(a).localeCompare(String(b)))
                        .map((type) => (
                          <SelectItem key={type} value={type}>
                            {type}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <Input
                    placeholder="Medicine name"
                    value={row.medicineName}
                    onChange={(e) =>
                      updateMedication(row.id, {
                        medicineName: String(e.target.value ?? "").toUpperCase(),
                      })
                    }
                  />
                  <Input
                    type="number"
                    min={0}
                    className="no-spinner"
                    placeholder="days"
                    value={row.durationDays || ""}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) =>
                      updateMedication(row.id, { durationDays: Number(e.target.value) || 0 })
                    }
                  />
                  <Input
                    placeholder="Dose"
                    value={row.dose}
                    onChange={(e) => updateMedication(row.id, { dose: e.target.value })}
                  />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  <Tick
                    label="OD"
                    checked={row.morning}
                    onCheckedChange={(checked) => updateMedication(row.id, { morning: checked })}
                  />
                  <Tick
                    label="BD"
                    checked={row.afternoon}
                    onCheckedChange={(checked) => updateMedication(row.id, { afternoon: checked })}
                  />
                  <Tick
                    label="TDS"
                    checked={Boolean(row.tds)}
                    onCheckedChange={(checked) => updateMedication(row.id, { tds: checked })}
                  />

                  <Tick
                    label="HS"
                    checked={Boolean(row.hs)}
                    onCheckedChange={(checked) => updateMedication(row.id, { hs: checked })}
                  />
                  <Tick
                    label="SOS"
                    checked={Boolean(row.sos)}
                    onCheckedChange={(checked) => updateMedication(row.id, { sos: checked })}
                  />
                  <Select
                    value={row.foodTiming}
                    onValueChange={(value) =>
                      updateMedication(row.id, { foodTiming: value as MedicationRow["foodTiming"] })
                    }
                  >
                    <SelectTrigger className="h-8 w-52">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="before_breakfast">BEFORE BREAKFAST</SelectItem>
                      <SelectItem value="after_breakfast">AFTER BREAKFAST</SelectItem>
                      <SelectItem value="after_lunch">AFTER LUNCH</SelectItem>
                      <SelectItem value="after_lunch_2">AFTER LUNCH</SelectItem>
                      <SelectItem value="after_meal">AFTER MEAL</SelectItem>
                      <SelectItem value="empty_stomach">EMPTY STOMACH</SelectItem>
                      <SelectItem value="none">NONE</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </article>
            ))}
          </div>

          <div className="space-y-2">
            <Label>Saved Medicines</Label>
            {patientMedicineLibrary.length === 0 ? (
              <p className="text-xs text-muted-foreground">No saved medicines for this patient</p>
            ) : (
              <div className="space-y-2">
                {patientMedicineLibrary
                  .slice()
                  .sort((a, b) => String(a.name).localeCompare(String(b.name)))
                  .map((item) => {
                    const prescribed = [...draft.savedMedicationEntries, ...draft.medication].some(
                      (row) =>
                        hasText(row.medicineName) &&
                        row.medicineName.trim().toLowerCase() === item.name.trim().toLowerCase() &&
                        (row.medicineType ?? "TAB") === item.type,
                    );
                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between rounded-lg border border-border/50 p-2 text-xs"
                      >
                        <span className="font-medium">
                          {item.type} - {item.name}
                        </span>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="h-6 px-2 text-xs"
                          onClick={() => {
                            const newRow: MedicationRow = {
                              ...EMPTY_MEDICATION_ROW,
                              id: createId(),
                              medicineName: item.name,
                              medicineType: item.type ?? "TAB",
                              dose: item.suggestedDose ?? "",
                            };
                            setDraft((prev) => ({
                              ...prev,
                              medication: [...prev.medication, newRow],
                            }));
                          }}
                          disabled={prescribed}
                        >
                          {prescribed ? "PRESCRIBED" : "ADD"}
                        </Button>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="doctorNotes">Other Advice</Label>
            <Textarea
              id="doctorNotes"
              rows={6}
              value={draft.doctorNotes}
              onChange={(e) => setDraft((prev) => ({ ...prev, doctorNotes: e.target.value }))}
              placeholder="OTHER ADVICE"
            />
          </div>

          <div className="space-y-3 rounded-2xl border border-border/70 p-3">
            <p className="text-sm font-medium">Patient Discharge</p>
            <p className="text-sm text-muted-foreground">
              Current status: {draft.dischargedToHome ? "PATIENT DISCHARGED TO HOME" : "Not marked"}
            </p>

            <Dialog>
              <DialogTrigger asChild>
                <Button type="button" variant="secondary">
                  Open Discharge Dialog
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Patient Discharge Confirmation</DialogTitle>
                  <DialogDescription>Tick to confirm the discharge status.</DialogDescription>
                </DialogHeader>

                <div className="space-y-3">
                  <label className="inline-flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={draft.dischargedToHome}
                      onCheckedChange={(checked) =>
                        setDraft((prev) => ({ ...prev, dischargedToHome: Boolean(checked) }))
                      }
                    />
                    PATIENT DISCHARGED TO HOME
                  </label>

                  <label className="inline-flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={draft.dischargedWithoutConsent}
                      onCheckedChange={(checked) =>
                        setDraft((prev) => ({
                          ...prev,
                          dischargedWithoutConsent: Boolean(checked),
                        }))
                      }
                    />
                    PATIENT DISCHARGED WITHOUT DOCTOR CONSENT
                  </label>
                </div>

                <DialogFooter>
                  <DialogClose asChild>
                    <Button type="button" variant="outline">
                      Close
                    </Button>
                  </DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <div className="space-y-2 rounded-2xl border border-border/70 p-3">
              <Label htmlFor="patientConditionDuringDischarge">
                Patient Condition During Discharge
              </Label>
              <Textarea
                id="patientConditionDuringDischarge"
                rows={8}
                value={draft.patientConditionDuringDischarge}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, patientConditionDuringDischarge: e.target.value }))
                }
                className="uppercase"
                placeholder="PATIENT CONDITION DURING DISCHARGE"
              />
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Follow Ups After</Label>
              <Select
                value={String(draft.followUpDays)}
                onValueChange={(value) =>
                  setDraft((prev) => ({
                    ...prev,
                    followUpDays: Number(value) as FollowUpPreset | 0,
                  }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FOLLOW_UP_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={String(option.value)}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {draft.followUpDays === 0 && (
              <div className="space-y-2">
                <Label htmlFor="customFollowUp">Custom days</Label>
                <Input
                  id="customFollowUp"
                  type="number"
                  min={1}
                  value={draft.customFollowUpDays || ""}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      customFollowUpDays: Number(e.target.value) || 0,
                    }))
                  }
                />
              </div>
            )}
          </div>

          <SmartMultiPicker
            title="Post Operative Precautionary Advice"
            allItems={DIET_LIBRARY}
            value={draft.dietAdvice}
            onChange={(next) => setDraft((prev) => ({ ...prev, dietAdvice: next }))}
            persistKey={DIET_USER_LIBRARY_KEY}
            addLabel="Add"
            disabled
          />

          <SmartMultiPicker
            title="Do's"
            allItems={DOS_LIBRARY}
            value={draft.dos}
            onChange={(next) => setDraft((prev) => ({ ...prev, dos: next }))}
            persistKey={DOS_USER_LIBRARY_KEY}
            addLabel="Add"
            disabled
          />

          <SmartMultiPicker
            title="Don'ts"
            allItems={DONTS_LIBRARY}
            value={draft.donts}
            onChange={(next) => setDraft((prev) => ({ ...prev, donts: next }))}
            persistKey={DONTS_USER_LIBRARY_KEY}
            addLabel="Add"
            disabled
          />
        </SectionCard>

        {draft.summaryMode === "referral_summary" && (
          <SectionCard
            title="Referral Summary"
            description="New column for transfer-ready referral document"
            icon={FileText}
          >
            <div className="space-y-2">
              <Label htmlFor="referralReason">Reason for referral</Label>
              <Input
                id="referralReason"
                placeholder="Need higher center ICU support"
                value={draft.referralReason}
                onChange={(e) => setDraft((prev) => ({ ...prev, referralReason: e.target.value }))}
              />
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                placeholder="Referred hospital"
                value={draft.referredHospital}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, referredHospital: e.target.value }))
                }
              />
              <Input
                placeholder="Department"
                value={draft.referredDepartment}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, referredDepartment: e.target.value }))
                }
              />
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                placeholder="Referred doctor"
                value={draft.referredDoctor}
                onChange={(e) => setDraft((prev) => ({ ...prev, referredDoctor: e.target.value }))}
              />
              <Input
                placeholder="Transfer mode"
                value={draft.transferMode}
                onChange={(e) => setDraft((prev) => ({ ...prev, transferMode: e.target.value }))}
              />
            </div>

            <div className="space-y-2">
              <Label>Urgency</Label>
              <Select
                value={draft.urgency}
                onValueChange={(value) =>
                  setDraft((prev) => ({
                    ...prev,
                    urgency: value as "routine" | "priority" | "emergency",
                  }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="emergency">Emergency</SelectItem>
                  <SelectItem value="priority">Priority</SelectItem>
                  <SelectItem value="routine">Routine</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="referralSummary">Referral Summary</Label>
              <Textarea
                id="referralSummary"
                rows={7}
                value={draft.referralSummary}
                onChange={(e) => setDraft((prev) => ({ ...prev, referralSummary: e.target.value }))}
                placeholder="History, key findings, treatment done and reason for transfer"
              />
            </div>

            <SmartMultiPicker
              title="Emergency Warning"
              allItems={EMERGENCY_WARNING_LIBRARY}
              value={draft.emergencyWarnings}
              onChange={(next) => setDraft((prev) => ({ ...prev, emergencyWarnings: next }))}
              persistKey={EMERGENCY_WARNING_USER_LIBRARY_KEY}
              addLabel="Add"
            />

            <div className="neo-inset rounded-2xl p-3 text-xs text-muted-foreground">
              <p className="mb-1 flex items-center gap-1 font-medium text-foreground">
                <AlertTriangle className="size-4 text-amber-500" /> Referral ready preview
              </p>
              <p>
                {selectedPatient?.full_name || "Patient"} is referred to{" "}
                {draft.referredHospital || "_____"} ({draft.referredDepartment || "_____"})
                {draft.referredDoctor ? ` under Dr. ${draft.referredDoctor}` : ""} as{" "}
                {draft.urgency} priority.
              </p>
            </div>

            <div className="grid gap-2 sm:grid-cols-3">
              <Button
                type="button"
                variant="outline"
                disabled={saveSummaryMutation.isPending}
                onClick={() => saveSummaryToQueue("draft")}
              >
                {saveSummaryMutation.isPending ? "Saving..." : "Save as draft"}
              </Button>
              <Button type="button" onClick={printReferral}>
                Print
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={saveSummaryMutation.isPending}
                onClick={() => saveSummaryToQueue("ready")}
              >
                {saveSummaryMutation.isPending ? "Saving..." : "Save"}
              </Button>
            </div>
          </SectionCard>
        )}

        {draft.summaryMode === "discharge_summary" && (
          <div className="neo space-y-4 p-4">
            <header>
              <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
                <FileText className="size-4 text-primary" /> Discharge Summary
              </h2>
              <p className="text-xs text-muted-foreground">
                Discharge summary is included in the clinical record.
              </p>
            </header>
            <div className="grid gap-2 sm:grid-cols-3">
              <Button
                type="button"
                variant="outline"
                disabled={saveSummaryMutation.isPending}
                onClick={() => saveSummaryToQueue("draft")}
              >
                {saveSummaryMutation.isPending ? "Saving..." : "Save as draft"}
              </Button>
              <Button type="button" onClick={printReferral}>
                Print
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={saveSummaryMutation.isPending}
                onClick={() => saveSummaryToQueue("ready")}
              >
                {saveSummaryMutation.isPending ? "Saving..." : "Save"}
              </Button>
            </div>
          </div>
        )}
      </section>

      <section className="neo mt-5 space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
              <FileText className="size-4 text-primary" /> Saved Discharge &amp; Referral Summaries
            </h2>
            <p className="text-xs text-muted-foreground">
              Synced with the hospital database (`referral_summaries`) for cross-device access and
              audit trails.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {patientId && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant={summaryFilter === "all" ? "default" : "outline"}
                  onClick={() => setSummaryFilter("all")}
                >
                  All
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={summaryFilter === "patient" ? "default" : "outline"}
                  onClick={() => setSummaryFilter("patient")}
                >
                  Selected Patient
                </Button>
              </>
            )}
            <Button type="button" size="sm" variant="secondary" onClick={handleNewSummary}>
              New Summary
            </Button>
          </div>
        </div>

        {referralSummaries.isLoading ? (
          <p className="text-xs text-muted-foreground">Loading saved summaries...</p>
        ) : savedSummaries.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No saved discharge or referral summaries yet. Select a patient and save a draft or ready
            summary.
          </p>
        ) : (
          <ul className="grid gap-2 md:grid-cols-2" aria-label="Saved summaries">
            {savedSummaries.map((entry) => (
              <li
                key={entry.summary_id}
                className="neo-inset flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">{entry.summary_id}</span>
                    <Badge variant="outline">
                      {entry.summary_mode === "referral_summary" ? "REFERRAL" : "DISCHARGE"}
                    </Badge>
                    <Badge variant={entry.status === "ready" ? "default" : "secondary"}>
                      {entry.status === "ready" ? "Ready" : "Draft"}
                    </Badge>
                  </div>
                  <p className="font-medium text-foreground">{entry.patient_name}</p>
                  <p className="text-muted-foreground">
                    Updated {formatDateTimeDMY(entry.updated_at)}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={activeSummaryId === entry.summary_id ? "default" : "secondary"}
                  onClick={() => handleLoadSavedSummary(entry)}
                >
                  {activeSummaryId === entry.summary_id ? "Loaded" : "Load into Editor"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="neo mt-5 p-4 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Architecture readiness highlights</p>
        <p>
          This module is split into reusable libraries, strongly typed draft models, and autosave
          hooks so AI suggestion services, version history, digital signature, and print schema can
          be plugged in without redesigning this UI.
        </p>
      </section>
    </div>
  );
}
