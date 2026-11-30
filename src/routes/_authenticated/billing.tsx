import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { IndianRupee, Plus, Printer, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/AppShell";
import { EmptyState, StatCard } from "@/components/StatCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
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
import { supabase } from "@/integrations/supabase/client";
import { formatCurrency, recordAudit } from "@/lib/audit";
import { printChitraInvoiceReceipt, type InvoiceLineItem } from "@/lib/print-documents";
import { invoicesQuery, patientsQuery } from "@/lib/queries";
import { guardModuleAccess } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/billing")({
  beforeLoad: guardModuleAccess("billing"),
  component: BillingPage,
});

const CHITRA_BILL_PRESETS: InvoiceLineItem[] = [
  { description: "OPD Consultation Fee", amount: 300 },
  { description: "Complete Blood Count (CBC)", amount: 450 },
  { description: "Liver Function Test (LFT)", amount: 650 },
  { description: "Kidney Function Test (KFT)", amount: 600 },
  { description: "General Ward Bed Charge (Per Day)", amount: 1200 },
  { description: "ECG / Cardiac Screening", amount: 350 },
  { description: "Emergency Dressing / Minor Procedure", amount: 500 },
];

function BillingPage() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [patientId, setPatientId] = useState("");
  const [mode, setMode] = useState("cash");
  const [lineItems, setLineItems] = useState<InvoiceLineItem[]>([
    { description: "OPD Consultation Fee", amount: 300 },
  ]);
  const [discountInput, setDiscountInput] = useState("0");
  const [paidInput, setPaidInput] = useState("300");

  const { data, isLoading } = useQuery(invoicesQuery());
  const patients = useQuery(patientsQuery(""));

  const invoices = data ?? [];
  const collected = invoices.reduce((s, i) => s + Number(i.paid_amount), 0);
  const outstanding = invoices.reduce(
    (s, i) => s + Math.max(Number(i.total) - Number(i.paid_amount), 0),
    0,
  );

  const subtotalDraft = lineItems.reduce(
    (sum, item) => sum + Math.max(Number(item.amount) || 0, 0),
    0,
  );
  const discountDraft = Math.max(Number(discountInput) || 0, 0);
  const netDraft = Math.max(subtotalDraft - discountDraft, 0);

  function addPresetItem(preset: InvoiceLineItem) {
    setLineItems((prev) => {
      const next = [...prev, { ...preset }];
      const nextSub = next.reduce((s, i) => s + (Number(i.amount) || 0), 0);
      setPaidInput(String(Math.max(nextSub - discountDraft, 0)));
      return next;
    });
  }

  function updateLineItem(index: number, patch: Partial<InvoiceLineItem>) {
    setLineItems((prev) => {
      const next = prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item));
      const nextSub = next.reduce((s, i) => s + (Number(i.amount) || 0), 0);
      setPaidInput(String(Math.max(nextSub - discountDraft, 0)));
      return next;
    });
  }

  function removeLineItem(index: number) {
    setLineItems((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((_, idx) => idx !== index);
      const nextSub = next.reduce((s, i) => s + (Number(i.amount) || 0), 0);
      setPaidInput(String(Math.max(nextSub - discountDraft, 0)));
      return next;
    });
  }

  const create = useMutation({
    mutationFn: async () => {
      if (!patientId) throw new Error("Select a patient");
      const validItems = lineItems
        .map((i) => ({ description: i.description.trim(), amount: Number(i.amount) || 0 }))
        .filter((i) => i.description.length > 0 && i.amount > 0);

      if (validItems.length === 0) {
        throw new Error("Add at least one bill item with an amount greater than zero");
      }

      const subtotal = validItems.reduce((s, i) => s + i.amount, 0);
      const discount = Math.max(Number(discountInput) || 0, 0);
      const paid = Math.max(Number(paidInput) || 0, 0);
      const total = Math.max(subtotal - discount, 0);
      const status = paid >= total ? "paid" : paid > 0 ? "partial" : "unpaid";

      const { data: inserted, error } = await supabase
        .from("invoices")
        .insert({
          patient_id: patientId,
          items: validItems,
          subtotal,
          discount,
          total,
          paid_amount: paid,
          payment_mode: mode,
          status,
        })
        .select()
        .single();
      if (error) throw error;

      if (paid > 0) {
        const { error: txError } = await supabase.from("payment_transactions").insert({
          patient_id: patientId,
          invoice_id: inserted.id,
          transaction_type: "payment",
          amount: paid,
          payment_mode: mode,
          balance_after: Math.max(total - paid, 0),
          notes: "Initial payment at Chitra Bill creation",
        });
        if (txError) throw txError;
      }

      await recordAudit({
        action: "invoice.created",
        entity: "invoices",
        entityId: inserted.id,
        metadata: { total, paid, itemCount: validItems.length },
      });
      return inserted;
    },
    onSuccess: (invoice) => {
      toast.success(`Chitra Bill ${invoice.invoice_number} generated`);
      setOpen(false);
      setPatientId("");
      setLineItems([{ description: "OPD Consultation Fee", amount: 300 }]);
      setDiscountInput("0");
      setPaidInput("300");
      void queryClient.invalidateQueries({ queryKey: ["invoices"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const settle = useMutation({
    mutationFn: async (invoice: { id: string; total: number }) => {
      const { data: currentRows, error: currentError } = await supabase
        .from("invoices")
        .select("id, patient_id, paid_amount, total")
        .eq("id", invoice.id)
        .limit(1);
      if (currentError) throw currentError;
      const current = (currentRows ?? [])[0];
      if (!current) throw new Error("Invoice not found");

      const alreadyPaid = Number(current.paid_amount);
      const remaining = Math.max(Number(current.total) - alreadyPaid, 0);

      const { error } = await supabase
        .from("invoices")
        .update({ paid_amount: invoice.total, status: "paid" })
        .eq("id", invoice.id);
      if (error) throw error;

      if (remaining > 0) {
        const { error: txError } = await supabase.from("payment_transactions").insert({
          patient_id: current.patient_id,
          invoice_id: invoice.id,
          transaction_type: "payment",
          amount: remaining,
          payment_mode: "cash",
          balance_after: 0,
          notes: "Settlement payment",
        });
        if (txError) throw txError;
      }

      await recordAudit({ action: "invoice.settled", entity: "invoices", entityId: invoice.id });
    },
    onSuccess: () => {
      toast.success("Payment recorded");
      void queryClient.invalidateQueries({ queryKey: ["invoices"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div>
      <PageHeader
        title="Billing, Accounts & Chitra Bill Flow"
        description="Multi-item hospital invoicing, collections, outstanding ledger and printable money receipts."
        action={
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button className="gap-2">
                <Plus className="size-4" /> New Chitra Bill
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
              <DialogHeader>
                <DialogTitle>Create Chitra Bill / Hospital Invoice</DialogTitle>
              </DialogHeader>
              <form
                id="invoice-form"
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  create.mutate();
                }}
              >
                <div className="space-y-2">
                  <Label>Patient</Label>
                  <Select value={patientId} onValueChange={setPatientId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select registered patient" />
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
                  <Label className="text-xs text-muted-foreground">
                    Quick Add Hospital Services
                  </Label>
                  <div className="flex flex-wrap gap-1.5">
                    {CHITRA_BILL_PRESETS.map((preset) => (
                      <Button
                        key={preset.description}
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => addPresetItem(preset)}
                      >
                        + {preset.description} (₹{preset.amount})
                      </Button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>Bill Particulars / Line Items</Label>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs"
                      onClick={() => addPresetItem({ description: "", amount: 0 })}
                    >
                      + Add custom line
                    </Button>
                  </div>
                  <div className="space-y-2 rounded-xl border border-border/60 bg-muted/20 p-3">
                    {lineItems.map((item, index) => (
                      <div
                        key={index}
                        className="grid grid-cols-[1fr_110px_auto] items-center gap-2"
                      >
                        <Input
                          value={item.description}
                          placeholder="Service / Test / Ward charge"
                          onChange={(e) => updateLineItem(index, { description: e.target.value })}
                          required
                        />
                        <Input
                          type="number"
                          min="0"
                          value={item.amount}
                          onChange={(e) =>
                            updateLineItem(index, { amount: Number(e.target.value) })
                          }
                          required
                        />
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={lineItems.length <= 1}
                          onClick={() => removeLineItem(index)}
                          aria-label="Remove line item"
                        >
                          <Trash2 className="size-4 text-muted-foreground" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="space-y-2">
                    <Label>Subtotal</Label>
                    <Input
                      value={formatCurrency(subtotalDraft)}
                      readOnly
                      className="bg-muted/40 font-semibold"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="discount">Discount (INR)</Label>
                    <Input
                      id="discount"
                      type="number"
                      min="0"
                      value={discountInput}
                      onChange={(e) => {
                        setDiscountInput(e.target.value);
                        const nextDisc = Math.max(Number(e.target.value) || 0, 0);
                        setPaidInput(String(Math.max(subtotalDraft - nextDisc, 0)));
                      }}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="paid">Received Now (INR)</Label>
                    <Input
                      id="paid"
                      type="number"
                      min="0"
                      value={paidInput}
                      onChange={(e) => setPaidInput(e.target.value)}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-xl bg-muted/40 px-3 py-2 text-xs">
                  <span>
                    Net Payable:{" "}
                    <b className="text-sm text-foreground">{formatCurrency(netDraft)}</b>
                  </span>
                  <span>
                    Balance Due:{" "}
                    <b>{formatCurrency(Math.max(netDraft - (Number(paidInput) || 0), 0))}</b>
                  </span>
                </div>

                <div className="space-y-2">
                  <Label>Payment mode</Label>
                  <Select value={mode} onValueChange={setMode}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="cash">Cash</SelectItem>
                      <SelectItem value="upi">UPI / QR</SelectItem>
                      <SelectItem value="card">Card</SelectItem>
                      <SelectItem value="insurance">Insurance / TPA</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </form>
              <DialogFooter>
                <Button type="submit" form="invoice-form" disabled={create.isPending}>
                  Generate Chitra Bill
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Invoices" value={invoices.length} icon={IndianRupee} />
        <StatCard label="Collected" value={formatCurrency(collected)} icon={IndianRupee} />
        <StatCard label="Outstanding" value={formatCurrency(outstanding)} icon={IndianRupee} />
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading invoices…</p>
      ) : invoices.length === 0 ? (
        <EmptyState
          title="No invoices yet"
          description="Generate the first invoice to start the cashbook."
        />
      ) : (
        <div className="neo overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-3">Invoice</th>
                <th className="px-4 py-3">Patient</th>
                <th className="px-4 py-3">Items</th>
                <th className="px-4 py-3">Total</th>
                <th className="px-4 py-3">Paid</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((i) => {
                const itemsList = Array.isArray(i.items) ? (i.items as InvoiceLineItem[]) : [];
                return (
                  <tr key={i.id} className="border-t border-border/60">
                    <td className="px-4 py-3 font-medium">{i.invoice_number}</td>
                    <td className="px-4 py-3">
                      {i.patients?.full_name}
                      <p className="text-xs text-muted-foreground">{i.patients?.uhid}</p>
                    </td>
                    <td className="max-w-xs px-4 py-3 text-xs text-muted-foreground">
                      {itemsList.length > 0
                        ? itemsList.map((it) => it.description).join(", ")
                        : "Hospital Services"}
                    </td>
                    <td className="px-4 py-3 font-medium">{formatCurrency(Number(i.total))}</td>
                    <td className="px-4 py-3">{formatCurrency(Number(i.paid_amount))}</td>
                    <td className="px-4 py-3">
                      <Badge variant={i.status === "paid" ? "default" : "secondary"}>
                        {i.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="gap-1"
                          onClick={() => printChitraInvoiceReceipt(i)}
                        >
                          <Printer className="size-3.5" /> Print Receipt
                        </Button>
                        {i.status !== "paid" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => settle.mutate({ id: i.id, total: Number(i.total) })}
                          >
                            Mark paid
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
