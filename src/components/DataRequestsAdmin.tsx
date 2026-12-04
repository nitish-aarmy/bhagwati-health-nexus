import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { LegalReviewBanner } from "@/components/LegalReviewBanner";
import { EmptyState } from "@/components/StatCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { listDataRequests, resolveDataRequest, type DataRequestRow } from "@/lib/dpdp";

/** DPDP-1: admin queue for patient export / erasure / correction requests. */
export function DataRequestsAdmin() {
  const queryClient = useQueryClient();
  const requests = useQuery({
    queryKey: ["dpdp-requests-admin"],
    queryFn: async () => {
      const rows = await listDataRequests();
      const ids = [...new Set(rows.map((r) => r.patient_id))];
      const names = new Map<string, string>();
      if (ids.length > 0) {
        const { data } = await supabase
          .from("patients")
          .select("id, full_name, uhid")
          .in("id", ids);
        for (const p of (data ?? []) as { id: string; full_name: string; uhid: string }[]) {
          names.set(p.id, `${p.full_name} · ${p.uhid}`);
        }
      }
      return rows.map((r) => ({ ...r, patientLabel: names.get(r.patient_id) ?? r.patient_id }));
    },
  });

  return (
    <section className="neo mb-6 overflow-hidden" aria-label="Data protection requests">
      <div className="space-y-2 border-b border-border/60 px-4 py-3">
        <h2 className="font-display text-lg font-semibold">Data protection requests (DPDP)</h2>
        <p className="text-xs text-muted-foreground">
          Completing an erasure withdraws the patient&apos;s optional consents and clears email,
          alternate phone, address, emergency contact and lead source. Medical and billing records
          are kept. Correction requests: edit the record first, then mark completed.
        </p>
        <LegalReviewBanner />
      </div>
      {(requests.data ?? []).length === 0 ? (
        <div className="p-4">
          <EmptyState title="No data requests" description="Patient requests will appear here." />
        </div>
      ) : (
        <ul className="divide-y divide-border/60">
          {(requests.data ?? []).map((r) => (
            <RequestRow
              key={r.id}
              request={r}
              onDone={() => {
                void queryClient.invalidateQueries({ queryKey: ["dpdp-requests-admin"] });
                void queryClient.invalidateQueries({ queryKey: ["audit-logs"] });
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function RequestRow({
  request,
  onDone,
}: {
  request: DataRequestRow & { patientLabel: string };
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  const resolve = useMutation({
    mutationFn: (status: "completed" | "rejected") => resolveDataRequest(request.id, status, note),
    onSuccess: (_d, status) => {
      toast.success(`Request ${status}`);
      onDone();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <li className="space-y-2 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {request.request_type} · {request.patientLabel}
        </span>
        <Badge variant={request.status === "pending" ? "secondary" : "outline"}>
          {request.status}
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        Received {new Date(request.requested_at).toLocaleString()}
        {request.details ? ` · “${request.details}”` : ""}
      </p>
      {request.status === "pending" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            preserveCase
            aria-label={`Resolution note for ${request.request_type} request`}
            placeholder="Resolution note (shown to the patient)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="max-w-md"
          />
          <Button
            type="button"
            size="sm"
            disabled={resolve.isPending}
            onClick={() => resolve.mutate("completed")}
          >
            Mark completed
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={resolve.isPending}
            onClick={() => resolve.mutate("rejected")}
          >
            Reject
          </Button>
        </div>
      ) : (
        request.resolution_note && <p className="text-xs">{request.resolution_note}</p>
      )}
    </li>
  );
}
