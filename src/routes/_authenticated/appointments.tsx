import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { FlaskConical, Plus, Printer, Stethoscope } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/AppShell";
import { EmptyState } from "@/components/StatCard";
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
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { recordAudit } from "@/lib/audit";
import { DOCTORS, HOSPITAL_INFO, TEST_CATEGORIES } from "@/lib/data";
import { appointmentsQuery, patientsQuery } from "@/lib/queries";
import { guardModuleAccess } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/appointments")({
  beforeLoad: guardModuleAccess("appointments"),
  component: AppointmentsPage,
});

const STATUSES = [
  "scheduled",
  "checked_in",
  "in_consultation",
  "completed",
  "cancelled",
  "no_show",
] as const;

type AppointmentWithPatient = Tables<"appointments"> & {
  patients?: { full_name?: string | null; uhid?: string | null; phone?: string | null } | null;
};

function printOpdPrescription(appointment: AppointmentWithPatient) {
  const patientName = appointment.patients?.full_name ?? "Patient";
  const patientUhid = appointment.patients?.uhid ?? "—";
  const patientPhone = appointment.patients?.phone ?? "—";
  const doctorName = appointment.doctor_name || DOCTORS[0]?.name || "Consulting Physician";
  const department = appointment.department || "General Medicine / OPD";

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>OPD Prescription - ${patientName} (${patientUhid})</title>
  <style>
    body { font-family: Arial, sans-serif; padding: 36px; color: #1a202c; line-height: 1.5; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #1e40af; padding-bottom: 12px; margin-bottom: 18px; }
    .header h1 { margin: 0; font-size: 22px; color: #1e3a8a; text-transform: uppercase; }
    .header p { margin: 3px 0 0; font-size: 12px; color: #475569; }
    .doc-box { text-align: right; font-size: 13px; }
    .doc-box b { color: #1e3a8a; font-size: 14px; }
    .meta { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px; font-size: 12.5px; margin-bottom: 20px; }
    .section { margin-bottom: 18px; }
    .section-title { font-size: 12px; font-weight: 700; text-transform: uppercase; color: #1e3a8a; letter-spacing: 0.04em; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 8px; }
    .rx-box { min-height: 180px; white-space: pre-wrap; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px; font-size: 13.5px; }
    .notes-box { white-space: pre-wrap; font-size: 13px; color: #334155; }
    .footer { margin-top: 56px; display: flex; justify-content: space-between; align-items: flex-end; font-size: 12px; color: #475569; border-top: 1px solid #e2e8f0; padding-top: 12px; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>${HOSPITAL_INFO.name}</h1>
      <p>Multi-Speciality Hospital & Diagnostic Centre · ${HOSPITAL_INFO.address}</p>
    </div>
    <div class="doc-box">
      <b>${doctorName}</b>
      <div>${department}</div>
      <div>OPD Token: #${appointment.token_number ?? "—"}</div>
    </div>
  </div>
  <div class="meta">
    <div><b>Patient:</b> ${patientName}</div>
    <div><b>UHID:</b> ${patientUhid}</div>
    <div><b>Mobile:</b> ${patientPhone}</div>
    <div><b>Visit Date:</b> ${new Date(appointment.scheduled_at).toLocaleString("en-IN")}</div>
    <div><b>Visit Type:</b> ${String(appointment.visit_type ?? "opd").toUpperCase()}</div>
    <div><b>Status:</b> ${String(appointment.status ?? "completed").toUpperCase()}</div>
  </div>

  ${appointment.reason ? `<div class="section"><div class="section-title">Chief Complaint / Reason for Visit</div><div class="notes-box">${appointment.reason}</div></div>` : ""}
  ${appointment.diagnosis ? `<div class="section"><div class="section-title">Clinical Diagnosis</div><div class="notes-box"><b>${appointment.diagnosis}</b></div></div>` : ""}
  ${appointment.notes ? `<div class="section"><div class="section-title">Vitals & Clinical Examination Notes</div><div class="notes-box">${appointment.notes}</div></div>` : ""}

  <div class="section">
    <div class="section-title">℞ Prescription & Advice</div>
    <div class="rx-box">${appointment.prescription || "No medications recorded."}</div>
  </div>

  <div class="footer">
    <div>Generated by Bhagwati Smart Hospital ERP · Bring this slip on your next visit</div>
    <div><b>${doctorName}</b><br/>Authorized Doctor Signature</div>
  </div>
</body>
</html>`;

  const w = window.open("", "_blank");
  if (w) {
    w.document.write(html);
    w.document.close();
    w.print();
  }
}

function AppointmentsPage() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [patientId, setPatientId] = useState("");
  const [doctorName, setDoctorName] = useState(DOCTORS[0]?.name ?? "Dr. Sushil Pander");

  // Doctor OPD Consultation modal state (US-101)
  const [activeConsultation, setActiveConsultation] = useState<AppointmentWithPatient | null>(null);
  const [diagnosis, setDiagnosis] = useState("");
  const [prescription, setPrescription] = useState("");
  const [clinicalNotes, setClinicalNotes] = useState("");
  const [recommendedLabId, setRecommendedLabId] = useState<string>("none");

  const { data, isLoading } = useQuery(appointmentsQuery());
  const patients = useQuery(patientsQuery(""));

  const create = useMutation({
    mutationFn: async (form: FormData) => {
      if (!patientId) throw new Error("Select a patient");
      const scheduled = String(form.get("scheduled_at") ?? "");
      if (!scheduled) throw new Error("Pick a date and time");
      const todayCount = (data ?? []).filter(
        (a) => new Date(a.scheduled_at).toDateString() === new Date(scheduled).toDateString(),
      ).length;
      const { data: inserted, error } = await supabase
        .from("appointments")
        .insert({
          patient_id: patientId,
          scheduled_at: new Date(scheduled).toISOString(),
          department: String(form.get("department") ?? "") || null,
          doctor_name: doctorName || String(form.get("doctor_name") ?? "") || null,
          reason: String(form.get("reason") ?? "") || null,
          token_number: todayCount + 1,
        })
        .select()
        .single();
      if (error) throw error;
      await recordAudit({
        action: "appointment.created",
        entity: "appointments",
        entityId: inserted.id,
      });
      return inserted;
    },
    onSuccess: () => {
      toast.success("Appointment booked");
      setOpen(false);
      setPatientId("");
      void queryClient.invalidateQueries({ queryKey: ["appointments"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const updateStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const { error } = await supabase
        .from("appointments")
        .update({ status: status as (typeof STATUSES)[number] })
        .eq("id", id);
      if (error) throw error;
      await recordAudit({
        action: "appointment.status_changed",
        entity: "appointments",
        entityId: id,
        metadata: { status },
      });
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["appointments"] }),
    onError: (e: Error) => toast.error(e.message),
  });

  const saveConsultation = useMutation({
    mutationFn: async () => {
      if (!activeConsultation) throw new Error("No active appointment selected");

      const { error } = await supabase
        .from("appointments")
        .update({
          diagnosis: diagnosis.trim() || null,
          prescription: prescription.trim() || null,
          notes: clinicalNotes.trim() || null,
          status: "completed",
        })
        .eq("id", activeConsultation.id);
      if (error) throw error;

      let orderedLabName: string | null = null;
      if (recommendedLabId && recommendedLabId !== "none") {
        const tpl = TEST_CATEGORIES.find((c) => c.id === recommendedLabId);
        if (tpl) {
          orderedLabName = tpl.name;
          const barcode = `BH${Date.now().toString().slice(-9)}`;
          await supabase.from("lab_orders").insert({
            patient_id: activeConsultation.patient_id,
            appointment_id: activeConsultation.id,
            test_name: tpl.name,
            category: "pathology",
            price: 450,
            barcode,
            result_values: {
              templateId: tpl.id,
              doctorName: activeConsultation.doctor_name || DOCTORS[0]?.name,
              parameters: {},
            } as never,
          });
        }
      }

      await recordAudit({
        action: "appointment.consultation_completed",
        entity: "appointments",
        entityId: activeConsultation.id,
        metadata: {
          hasDiagnosis: Boolean(diagnosis.trim()),
          hasPrescription: Boolean(prescription.trim()),
          orderedLabName,
        },
      });

      return { orderedLabName };
    },
    onSuccess: ({ orderedLabName }) => {
      toast.success(
        orderedLabName
          ? `Consultation saved & ${orderedLabName} ordered in Lab`
          : "OPD consultation & prescription saved",
      );
      setActiveConsultation(null);
      setRecommendedLabId("none");
      void queryClient.invalidateQueries({ queryKey: ["appointments"] });
      void queryClient.invalidateQueries({ queryKey: ["lab-orders"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  function openConsultationModal(appointment: AppointmentWithPatient) {
    setActiveConsultation(appointment);
    setDiagnosis(appointment.diagnosis ?? "");
    setPrescription(appointment.prescription ?? "");
    setClinicalNotes(appointment.notes ?? "");
    setRecommendedLabId("none");
  }

  return (
    <div>
      <PageHeader
        title="Appointments, OPD Queue & Doctor EMR"
        description="Token-based queue management, clinical diagnosis, prescription writing and 1-click lab recommendations."
        action={
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button className="gap-2">
                <Plus className="size-4" /> Book appointment
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Book appointment</DialogTitle>
              </DialogHeader>
              <form
                id="appointment-form"
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  create.mutate(new FormData(e.currentTarget));
                }}
              >
                <div className="space-y-2">
                  <Label>Patient</Label>
                  <Select value={patientId} onValueChange={setPatientId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select patient" />
                    </SelectTrigger>
                    <SelectContent>
                      {(patients.data ?? []).map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.full_name} · {p.uhid}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="scheduled_at">Date & time</Label>
                  <Input id="scheduled_at" name="scheduled_at" type="datetime-local" required />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="department">Department</Label>
                  <Input
                    id="department"
                    name="department"
                    placeholder="General Medicine / Surgery"
                    defaultValue="General Medicine"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Consulting Doctor</Label>
                  <Select value={doctorName} onValueChange={setDoctorName}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {DOCTORS.map((d) => (
                        <SelectItem key={d.id} value={d.name}>
                          {d.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="reason">Chief complaint / Reason</Label>
                  <Input id="reason" name="reason" placeholder="Fever, abdominal pain, 3 days" />
                </div>
              </form>
              <DialogFooter>
                <Button type="submit" form="appointment-form" disabled={create.isPending}>
                  Confirm booking
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        }
      />

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading queue…</p>
      ) : (data ?? []).length === 0 ? (
        <EmptyState
          title="No appointments"
          description="Book the first appointment to start the OPD queue."
        />
      ) : (
        <div className="neo overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-3">Token</th>
                <th className="px-4 py-3">Patient</th>
                <th className="px-4 py-3">When</th>
                <th className="px-4 py-3">Department & Doctor</th>
                <th className="px-4 py-3">Clinical Summary</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Doctor EMR / Rx</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((a) => (
                <tr key={a.id} className="border-t border-border/60">
                  <td className="px-4 py-3 font-semibold">#{a.token_number ?? "—"}</td>
                  <td className="px-4 py-3">
                    <p className="font-medium">{a.patients?.full_name ?? "—"}</p>
                    <p className="text-xs text-muted-foreground">{a.patients?.uhid}</p>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {new Date(a.scheduled_at).toLocaleString()}
                  </td>
                  <td className="px-4 py-3">
                    {a.department || "General"}
                    <p className="text-xs text-muted-foreground">{a.doctor_name || ""}</p>
                  </td>
                  <td className="max-w-xs px-4 py-3 text-xs">
                    {a.diagnosis ? (
                      <div>
                        <span className="font-semibold text-foreground">{a.diagnosis}</span>
                        {a.prescription && (
                          <p className="truncate text-muted-foreground">{a.prescription}</p>
                        )}
                      </div>
                    ) : (
                      <span className="text-muted-foreground">
                        {a.reason || "Awaiting consultation"}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <Select
                      value={a.status}
                      onValueChange={(status) => updateStatus.mutate({ id: a.id, status })}
                    >
                      <SelectTrigger className="h-8 w-36">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STATUSES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {s.replace(/_/g, " ")}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="gap-1"
                        onClick={() => openConsultationModal(a)}
                      >
                        <Stethoscope className="size-3.5" /> Consult / Rx
                      </Button>
                      {(a.diagnosis || a.prescription) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="gap-1"
                          onClick={() => printOpdPrescription(a)}
                        >
                          <Printer className="size-3.5" /> Print Rx
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog
        open={Boolean(activeConsultation)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setActiveConsultation(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              OPD Consultation & Prescription — {activeConsultation?.patients?.full_name}
            </DialogTitle>
            <DialogDescription>
              UHID: {activeConsultation?.patients?.uhid} · Token #
              {activeConsultation?.token_number ?? "—"} ·{" "}
              {activeConsultation?.doctor_name || "Consulting Physician"}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {activeConsultation?.reason && (
              <div className="rounded-xl bg-muted/40 p-3 text-xs">
                <span className="font-semibold">Chief Complaint:</span> {activeConsultation.reason}
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="opd-diagnosis">Clinical Diagnosis</Label>
              <Input
                id="opd-diagnosis"
                value={diagnosis}
                onChange={(e) => setDiagnosis(e.target.value)}
                placeholder="e.g. Acute Viral Fever / Acid Peptic Disease / Hypertension"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="opd-vitals">Vitals & Examination Notes (BP, Pulse, SpO2, Temp)</Label>
              <Textarea
                id="opd-vitals"
                rows={2}
                value={clinicalNotes}
                onChange={(e) => setClinicalNotes(e.target.value)}
                placeholder="BP: 120/80 mmHg · Pulse: 78/min · SpO2: 98% · Temp: 99.4°F"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="opd-prescription">
                ℞ Prescription (Medicines, Dosage & Duration)
              </Label>
              <Textarea
                id="opd-prescription"
                rows={5}
                value={prescription}
                onChange={(e) => setPrescription(e.target.value)}
                placeholder={
                  "1. TAB PARACETAMOL 650MG — 1-1-1 AFTER MEAL × 5 DAYS\n2. CAP PANTOPRAZOLE 40MG — 1-0-0 EMPTY STOMACH × 7 DAYS\n3. Plenty of oral fluids & rest"
                }
              />
            </div>

            <div className="space-y-2 rounded-xl border border-border/60 bg-muted/25 p-3">
              <Label className="flex items-center gap-1.5 text-xs font-semibold">
                <FlaskConical className="size-3.5 text-primary" /> Recommend & Order Pathology
                Investigation (Optional)
              </Label>
              <Select value={recommendedLabId} onValueChange={setRecommendedLabId}>
                <SelectTrigger>
                  <SelectValue placeholder="No lab order selected" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No lab investigation required</SelectItem>
                  {TEST_CATEGORIES.map((tpl) => (
                    <SelectItem key={tpl.id} value={tpl.id}>
                      Order: {tpl.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <DialogFooter className="gap-2">
            {activeConsultation && (diagnosis || prescription) && (
              <Button
                type="button"
                variant="outline"
                className="gap-1.5"
                onClick={() =>
                  printOpdPrescription({
                    ...activeConsultation,
                    diagnosis,
                    prescription,
                    notes: clinicalNotes,
                  })
                }
              >
                <Printer className="size-4" /> Print Prescription
              </Button>
            )}
            <Button
              type="button"
              disabled={saveConsultation.isPending}
              onClick={() => saveConsultation.mutate()}
            >
              {saveConsultation.isPending ? "Saving…" : "Save Consultation & Complete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <p className="mt-3 text-xs text-muted-foreground">
        <Badge variant="outline" className="mr-2">
          Tip
        </Badge>
        Token numbers are allocated per day automatically. Use <b>Consult / Rx</b> to record
        diagnosis, prescriptions, and trigger pathology orders.
      </p>
    </div>
  );
}
