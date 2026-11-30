import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Download, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

import { LegalReviewBanner } from "@/components/LegalReviewBanner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  CONSENT_PURPOSES,
  activeConsentByPurpose,
  buildPatientDataExport,
  downloadJsonFile,
  fileDataRequest,
  listConsents,
  listDataRequests,
  recordConsents,
  withdrawConsent,
  type ConsentPurpose,
  type DataRequestType,
} from "@/lib/dpdp";

const REQUEST_LABELS: Record<DataRequestType, string> = {
  export: "Copy of my data",
  erasure: "Erase my data",
  correction: "Correct my data",
};

function when(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString() : "";
}

/** DPDP-1 patient self-service: consents, data copy, erasure/correction. */
export function PrivacyCenter({ patientId, uhid }: { patientId: string; uhid: string }) {
  const queryClient = useQueryClient();
  const [requestType, setRequestType] = useState<DataRequestType>("erasure");
  const consents = useQuery({
    queryKey: ["dpdp-consents", patientId],
    queryFn: () => listConsents(patientId),
  });
  const requests = useQuery({
    queryKey: ["dpdp-requests", patientId],
    queryFn: () => listDataRequests(patientId),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["dpdp-consents", patientId] });
    void queryClient.invalidateQueries({ queryKey: ["dpdp-requests", patientId] });
  };

  const grant = useMutation({
    mutationFn: (purpose: ConsentPurpose) => recordConsents(patientId, [purpose], "portal"),
    onSuccess: () => {
      toast.success("Consent recorded");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const withdraw = useMutation({
    mutationFn: (consentId: string) => withdrawConsent(consentId),
    onSuccess: () => {
      toast.success("Consent withdrawn");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const exportData = useMutation({
    mutationFn: () => buildPatientDataExport(patientId),
    onSuccess: (data) => {
      downloadJsonFile(`my-data-${uhid}-${new Date().toISOString().slice(0, 10)}.json`, data);
      toast.success("Your data file is downloading");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const fileRequest = useMutation({
    mutationFn: (details: string) => fileDataRequest(patientId, requestType, details),
    onSuccess: () => {
      toast.success("Request sent to the hospital");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const active = activeConsentByPurpose(consents.data ?? []);

  return (
    <section aria-label="Your data and privacy" className="neo mb-6 space-y-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
            <ShieldCheck className="size-5" /> Your data &amp; privacy
          </h2>
          <p className="text-sm text-muted-foreground">
            Your consents and rights under the DPDP Act, 2023. Read the{" "}
            <a href="/privacy" target="_blank" rel="noreferrer" className="underline">
              privacy notice
            </a>
            .
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="gap-2"
          disabled={exportData.isPending}
          onClick={() => exportData.mutate()}
        >
          <Download className="size-4" /> Download my data
        </Button>
      </div>
      <LegalReviewBanner />

      <ul className="space-y-2" aria-label="My consents">
        {CONSENT_PURPOSES.map((p) => {
          const row = active[p.id];
          return (
            <li
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/40 p-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium">{p.label}</p>
                <p className="text-xs text-muted-foreground">
                  {row
                    ? `Given ${when(row.granted_at)} · notice ${row.notice_version}`
                    : "Not given"}
                </p>
              </div>
              {row ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`Withdraw consent: ${p.label}`}
                  disabled={withdraw.isPending}
                  onClick={() => withdraw.mutate(row.id)}
                >
                  Withdraw
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  aria-label={`Give consent: ${p.label}`}
                  disabled={grant.isPending}
                  onClick={() => grant.mutate(p.id)}
                >
                  Give consent
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {active.treatment == null && (consents.data ?? []).length > 0 && (
        <p className="text-xs text-amber-800">
          Without consent for treatment the hospital keeps only the records the law requires and
          will ask you again at your next visit.
        </p>
      )}

      <form
        className="grid gap-3 sm:grid-cols-4"
        aria-label="Data request"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const details = String(new FormData(form).get("dsr_details") ?? "");
          fileRequest.mutate(details, { onSuccess: () => form.reset() });
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="dsr_type">Request</Label>
          <select
            id="dsr_type"
            value={requestType}
            onChange={(e) => setRequestType(e.target.value as DataRequestType)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="erasure">{REQUEST_LABELS.erasure}</option>
            <option value="correction">{REQUEST_LABELS.correction}</option>
          </select>
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="dsr_details">Details</Label>
          <Textarea
            id="dsr_details"
            name="dsr_details"
            rows={2}
            maxLength={2000}
            placeholder={
              requestType === "correction"
                ? "What is wrong and what should it say?"
                : "What would you like erased? (Medical and billing records the law requires us to keep cannot be erased.)"
            }
          />
        </div>
        <div className="flex items-end">
          <Button type="submit" disabled={fileRequest.isPending}>
            Send request
          </Button>
        </div>
      </form>

      {(requests.data ?? []).length > 0 && (
        <ul className="space-y-2" aria-label="My data requests">
          {(requests.data ?? []).map((r) => (
            <li key={r.id} className="rounded-xl bg-muted/40 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{REQUEST_LABELS[r.request_type]}</span>
                <Badge variant={r.status === "pending" ? "secondary" : "outline"}>{r.status}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                Sent {when(r.requested_at)}
                {r.resolved_at ? ` · closed ${when(r.resolved_at)}` : ""}
              </p>
              {r.resolution_note && <p className="mt-1 text-xs">{r.resolution_note}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
