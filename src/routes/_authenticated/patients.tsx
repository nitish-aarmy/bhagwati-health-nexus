import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";

import { PageHeader } from "@/components/AppShell";
import { ConsentCheckboxes, consentPurposesFromForm } from "@/components/ConsentCheckboxes";
import { LinkPortalAccountDialog } from "@/components/LinkPortalAccountDialog";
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
import { Textarea } from "@/components/ui/textarea";
import { patientConsentsTable, userRolesTable } from "@/domains/identity/api/tables";
import { patientsTable } from "@/domains/patient/api/tables";
import { authApi } from "@/domains/identity/api/session";
import { recordAudit } from "@/lib/audit";
import { recordConsents } from "@/lib/dpdp";
import { canLinkPatientAccounts } from "@/lib/patient-account-link";
import { patientsQuery } from "@/lib/queries";
import type { AppRole } from "@/lib/roles";
import { guardModuleAccess } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/patients")({
  ssr: false,
  beforeLoad: guardModuleAccess("patients"),
  component: PatientsPage,
});

const patientSchema = z.object({
  full_name: z.string().trim().min(2, "Name is required").max(120),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+\-\s]{8,15}$/, "Enter a valid phone number"),
  age: z.coerce.number().int().min(0).max(130).optional(),
  gender: z.string().trim().max(20),
  blood_group: z.string().trim().max(5).optional(),
  address: z.string().trim().max(300).optional(),
  lead_source: z.string().trim().max(80).optional(),
  referring_doctor: z.string().trim().max(120).optional(),
  allergies: z.string().trim().max(300).optional(),
});

function PatientsPage() {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery(patientsQuery(search));
  const myRoles = useQuery({
    queryKey: ["my-roles"],
    queryFn: async () => {
      const { data: auth } = await authApi().getUser();
      if (!auth.user) return [] as AppRole[];
      const { data: rows } = await userRolesTable().select("role").eq("user_id", auth.user.id);
      return ((rows ?? []) as { role: AppRole }[]).map((r) => r.role);
    },
  });
  const canLink = canLinkPatientAccounts(myRoles.data);
  // DPDP-1: who has an active treatment consent on file.
  const consented = useQuery({
    queryKey: ["dpdp-treatment-consents"],
    queryFn: async () => {
      const { data: rows } = await patientConsentsTable()
        .select("patient_id")
        .eq("purpose", "treatment")
        .is("withdrawn_at", null);
      return new Set(((rows ?? []) as { patient_id: string }[]).map((r) => r.patient_id));
    },
  });

  const createPatient = useMutation({
    mutationFn: async (form: FormData) => {
      const raw = Object.fromEntries(form.entries());
      const parsed = patientSchema.safeParse(raw);
      if (!parsed.success) throw new Error(parsed.error.issues[0]!.message);
      const v = parsed.data;
      const purposes = consentPurposesFromForm(form);
      const { data: inserted, error } = await patientsTable()
        .insert({
          full_name: v.full_name,
          phone: v.phone,
          gender: v.gender || "other",
          age: v.age ?? null,
          blood_group: v.blood_group || null,
          address: v.address || null,
          lead_source: v.lead_source || null,
          referring_doctor: v.referring_doctor || null,
          allergies: v.allergies || null,
        })
        .select()
        .single();
      if (error) throw error;
      await recordAudit({
        action: "patient.registered",
        entity: "patients",
        entityId: inserted.id,
        metadata: { uhid: inserted.uhid },
      });
      if (purposes.length > 0) await recordConsents(inserted.id, purposes, "front_desk");
      return inserted as typeof inserted & { id: string; uhid: string; full_name: string };
    },
    onSuccess: (patient) => {
      toast.success(`Registered ${patient.full_name} · ${patient.uhid}`);
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["patients"] });
      void queryClient.invalidateQueries({ queryKey: ["dpdp-treatment-consents"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  return (
    <div>
      <PageHeader
        title="Patient registry"
        description="Single source of truth shared by reception, pathology, pharmacy and billing."
        action={
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button className="gap-2">
                <Plus className="size-4" /> Register patient
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>New patient registration</DialogTitle>
                <DialogDescription>A hospital UHID is generated automatically.</DialogDescription>
              </DialogHeader>
              <form
                id="patient-form"
                className="grid gap-4 sm:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  createPatient.mutate(new FormData(e.currentTarget));
                }}
              >
                <Field name="full_name" label="Full name" required />
                <Field name="phone" label="Mobile number" required />
                <Field name="age" label="Age" type="number" />
                <Field name="gender" label="Gender" defaultValue="female" />
                <Field name="blood_group" label="Blood group" />
                <Field
                  name="lead_source"
                  label="Lead source"
                  placeholder="Walk-in / Referral / Camp"
                />
                <Field name="referring_doctor" label="Referring doctor" />
                <Field name="allergies" label="Known allergies" />
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="address">Address</Label>
                  <Textarea id="address" name="address" rows={2} />
                </div>
                <div className="sm:col-span-2">
                  <ConsentCheckboxes audience="front_desk" enforceRequired={false} />
                </div>
              </form>
              <DialogFooter>
                <Button type="submit" form="patient-form" disabled={createPatient.isPending}>
                  Save patient
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        }
      />

      <div className="neo-inset mb-4 flex items-center gap-2 px-4 py-2">
        <Search className="size-4 text-muted-foreground" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name, mobile or UHID"
          className="w-full bg-transparent py-1 text-sm outline-none"
          aria-label="Search patients"
        />
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading registry…</p>
      ) : (data ?? []).length === 0 ? (
        <EmptyState
          title="No patients found"
          description="Register the first patient to start building the medical timeline."
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(data ?? []).map((p) => (
            <article key={p.id} className="neo p-4 transition-smooth hover:-translate-y-0.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate font-display text-base font-semibold">{p.full_name}</h2>
                  <p className="text-xs text-muted-foreground">{p.uhid}</p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <Badge variant="secondary">{p.gender}</Badge>
                  {consented.data && !consented.data.has(p.id) && (
                    <Badge variant="outline" className="border-amber-400 text-amber-800">
                      Consent pending
                    </Badge>
                  )}
                </div>
              </div>
              <dl className="mt-3 space-y-1 text-xs text-muted-foreground">
                <div className="flex justify-between gap-2">
                  <dt>Mobile</dt>
                  <dd className="font-medium text-foreground">{p.phone}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Age</dt>
                  <dd className="font-medium text-foreground">{p.age ?? "—"}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Blood group</dt>
                  <dd className="font-medium text-foreground">{p.blood_group || "—"}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Lead source</dt>
                  <dd className="font-medium text-foreground">{p.lead_source || "—"}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Portal</dt>
                  <dd className="font-medium text-foreground">
                    {p.user_id ? "Linked" : "Not linked"}
                  </dd>
                </div>
              </dl>
              {consented.data && !consented.data.has(p.id) && (
                <RecordConsentDialog
                  patient={{ id: p.id, full_name: p.full_name }}
                  onSaved={() =>
                    void queryClient.invalidateQueries({ queryKey: ["dpdp-treatment-consents"] })
                  }
                />
              )}
              {canLink && !p.user_id && (
                <LinkPortalAccountDialog
                  patient={{ id: p.id, uhid: p.uhid, full_name: p.full_name, phone: p.phone }}
                  onLinked={() => void queryClient.invalidateQueries({ queryKey: ["patients"] })}
                />
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function Field({
  name,
  label,
  type = "text",
  required,
  placeholder,
  defaultValue,
}: {
  name: string;
  label: string;
  type?: string;
  required?: boolean;
  placeholder?: string;
  defaultValue?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Input
        id={name}
        name={name}
        type={type}
        required={required}
        placeholder={placeholder}
        defaultValue={defaultValue}
      />
    </div>
  );
}

function RecordConsentDialog({
  patient,
  onSaved,
}: {
  patient: { id: string; full_name: string };
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const save = useMutation({
    mutationFn: async (form: FormData) => {
      const purposes = consentPurposesFromForm(form);
      if (purposes.length === 0) throw new Error("Tick at least one purpose");
      await recordConsents(patient.id, purposes, "front_desk");
    },
    onSuccess: () => {
      toast.success("Consent recorded");
      setOpen(false);
      onSaved();
    },
    onError: (error: Error) => toast.error(error.message),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="mt-3 w-full">
          Record consent
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Record consent · {patient.full_name}</DialogTitle>
          <DialogDescription>
            Time, notice version and your name are stored with each consent.
          </DialogDescription>
        </DialogHeader>
        <form
          id={`consent-form-${patient.id}`}
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(new FormData(e.currentTarget));
          }}
        >
          <ConsentCheckboxes
            audience="front_desk"
            enforceRequired={false}
            idPrefix={`p-${patient.id}-`}
          />
        </form>
        <DialogFooter>
          <Button type="submit" form={`consent-form-${patient.id}`} disabled={save.isPending}>
            Save consent
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
