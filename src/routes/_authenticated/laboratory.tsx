import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  Plus,
  Printer,
  Receipt,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/AppShell";
import { EmptyState } from "@/components/StatCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Textarea } from "@/components/ui/textarea";
import { invoicesTable } from "@/domains/billing/api/tables";
import { labOrdersTable } from "@/domains/lab/api/tables";
import { authApi } from "@/domains/identity/api/session";
import { formatCurrency, recordAudit } from "@/lib/audit";
import { DOCTORS, HOSPITAL_INFO, TEST_CATEGORIES, type TestCategory } from "@/lib/data";
import { labOrdersQuery, patientsQuery } from "@/lib/queries";
import type { Json, TablesUpdate } from "@/integrations/supabase/types";
import type { LabOrderForPrint, LabResultValues } from "@/lib/print-documents";
import { guardModuleAccess } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/laboratory")({
  beforeLoad: guardModuleAccess("laboratory"),
  component: LaboratoryPage,
});

const LAB_STATUSES = [
  "ordered",
  "sample_collected",
  "processing",
  "completed",
  "approved",
  "cancelled",
] as const;

function findTemplateForOrder(
  testName: string,
  values?: LabResultValues,
): TestCategory | undefined {
  if (values?.templateId) {
    const byId = TEST_CATEGORIES.find((c) => c.id === values.templateId);
    if (byId) return byId;
  }
  const normalized = testName.trim().toLowerCase();
  return TEST_CATEGORIES.find((c) => c.name.toLowerCase() === normalized);
}

function isValueAbnormal(rawValue: string, normalRange?: string): boolean {
  const valStr = String(rawValue ?? "").trim();
  const rangeStr = String(normalRange ?? "").trim();
  if (!valStr || !rangeStr) return false;

  const num = Number(valStr);
  if (!Number.isNaN(num)) {
    const rangeMatch = /^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/.exec(rangeStr);
    if (rangeMatch) {
      const min = Number(rangeMatch[1]);
      const max = Number(rangeMatch[2]);
      return num < min || num > max;
    }
    const ltMatch = /^<\s*(\d+(?:\.\d+)?)$/.exec(rangeStr);
    if (ltMatch) {
      return num >= Number(ltMatch[1]);
    }
    const gtMatch = /^>\s*(\d+(?:\.\d+)?)$/.exec(rangeStr);
    if (gtMatch) {
      return num <= Number(gtMatch[1]);
    }
  }

  const lowerVal = valStr.toLowerCase();
  const lowerRange = rangeStr.toLowerCase();
  if (
    (lowerRange === "negative" || lowerRange === "non-reactive" || lowerRange === "nil") &&
    (lowerVal.includes("positive") || lowerVal.includes("reactive") || lowerVal === "+")
  ) {
    return true;
  }

  return false;
}

function summarizeParameters(
  template: TestCategory | undefined,
  params: Record<string, string>,
): {
  summary: string;
  hasAbnormal: boolean;
} {
  if (!template) return { summary: "", hasAbnormal: false };
  const parts: string[] = [];
  let hasAbnormal = false;
  for (const sub of template.subcategories) {
    const val = (params[sub.id] ?? "").trim();
    if (!val) continue;
    const abnormal = isValueAbnormal(val, sub.normalRange);
    if (abnormal) hasAbnormal = true;
    parts.push(
      `${sub.name}: ${val}${sub.unit ? ` ${sub.unit}` : ""}${abnormal ? " [ABNORMAL]" : ""}`,
    );
  }
  return { summary: parts.join(" · "), hasAbnormal };
}

function printPathologyReport(order: LabOrderForPrint, template?: TestCategory) {
  const values = (order.result_values ?? {}) as LabResultValues;
  const params = values.parameters ?? {};
  const patientName = order.patients?.full_name ?? "Walk-in Patient";
  const patientUhid = order.patients?.uhid ?? "—";
  const doctorName = values.doctorName || "Duty Medical Officer";

  const rowsHtml = template
    ? template.subcategories
        .map((sub) => {
          const val = params[sub.id] || "—";
          const abnormal = isValueAbnormal(val, sub.normalRange);
          return `<tr style="${abnormal ? "background:#fff5f5;color:#c53030;font-weight:700;" : ""}">
            <td>${sub.name}</td>
            <td><b>${val}</b>${abnormal ? " *" : ""}</td>
            <td>${sub.unit || "—"}</td>
            <td>${sub.normalRange || "—"}</td>
          </tr>`;
        })
        .join("")
    : `<tr><td colspan="4">${order.result_summary || "Findings pending"}</td></tr>`;

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Pathology Report - ${patientName} (${patientUhid})</title>
  <style>
    body { font-family: Arial, sans-serif; padding: 36px; color: #1a202c; }
    .header { text-align: center; border-bottom: 2px solid #1e40af; padding-bottom: 12px; margin-bottom: 20px; }
    .header h1 { margin: 0; font-size: 22px; color: #1e3a8a; text-transform: uppercase; }
    .header p { margin: 4px 0 0; font-size: 12px; color: #4a5568; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 24px; font-size: 13px; margin-bottom: 20px; background: #f8fafc; padding: 12px 16px; border-radius: 8px; border: 1px solid #e2e8f0; }
    h3 { margin: 16px 0 8px; font-size: 15px; color: #1e3a8a; text-transform: uppercase; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; font-size: 12.5px; }
    th { background: #eff6ff; color: #1e3a8a; font-weight: 700; }
    .notes { margin-top: 14px; font-size: 12.5px; color: #334155; }
    .signatures { margin-top: 48px; display: flex; justify-content: space-between; font-size: 12px; color: #475569; }
    .footer { margin-top: 28px; text-align: center; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 10px; }
  </style>
</head>
<body>
  <div class="header">
    <h1>${HOSPITAL_INFO.name}</h1>
    <p>${HOSPITAL_INFO.tagline} · ${HOSPITAL_INFO.address}</p>
  </div>
  <div class="meta">
    <div><b>Patient Name:</b> ${patientName}</div>
    <div><b>UHID:</b> ${patientUhid}</div>
    <div><b>Referring Doctor:</b> ${doctorName}</div>
    <div><b>Barcode / Sample ID:</b> ${order.barcode || "—"}</div>
    <div><b>Date:</b> ${new Date(order.created_at).toLocaleString("en-IN")}</div>
    <div><b>Report Status:</b> ${String(order.status ?? "ordered").toUpperCase()}</div>
  </div>
  <h3>${order.test_name} (${String(order.category || "pathology").toUpperCase()})</h3>
  <table>
    <thead>
      <tr>
        <th>Investigation Parameter</th>
        <th>Observed Value</th>
        <th>Unit</th>
        <th>Biological Reference Interval</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>
  ${order.result_summary ? `<div class="notes"><b>Clinical Impression / Summary:</b> ${order.result_summary}</div>` : ""}
  <div class="signatures">
    <div>Lab Technician</div>
    <div><b>${order.status === "approved" ? "Digitally Approved by Pathologist" : "Pending Pathologist Approval"}</b></div>
  </div>
  <div class="footer">
    Generated by Bhagwati Smart Hospital ERP & Pathology Nexus · Values marked with * are outside reference range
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

function LaboratoryPage() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [patientId, setPatientId] = useState("");
  const [category, setCategory] = useState("pathology");
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("cbc");
  const [customTestName, setCustomTestName] = useState("Complete Blood Count (CBC)");
  const [doctorName, setDoctorName] = useState(DOCTORS[0]?.name ?? "Dr. Sushil Pandey");
  const [autoGenerateBill, setAutoGenerateBill] = useState(true);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [parameterDrafts, setParameterDrafts] = useState<Record<string, Record<string, string>>>(
    {},
  );

  const { data, isLoading } = useQuery(labOrdersQuery());
  const patients = useQuery(patientsQuery(""));

  const create = useMutation({
    mutationFn: async (form: FormData) => {
      if (!patientId) throw new Error("Select a patient");
      const testName = customTestName.trim() || String(form.get("test_name") ?? "").trim();
      if (testName.length < 2) throw new Error("Enter the test name");
      const price = Number(form.get("price") ?? 0);
      const barcode = `BH${Date.now().toString().slice(-9)}`;

      let invoiceId: string | undefined;
      let invoiceNumber: string | undefined;

      // Chitra Bill Flow integration: automatically generate a linked hospital invoice when price > 0
      if (autoGenerateBill && price > 0) {
        const { data: createdInvoice, error: invError } = await invoicesTable()
          .insert({
            patient_id: patientId,
            items: [{ description: `Pathology / Lab: ${testName} (${barcode})`, amount: price }],
            subtotal: price,
            discount: 0,
            total: price,
            paid_amount: 0,
            payment_mode: "cash",
            status: "unpaid",
            notes: `Auto-generated from Laboratory order (${doctorName})`,
          })
          .select()
          .single();
        if (!invError && createdInvoice) {
          invoiceId = createdInvoice.id;
          invoiceNumber = createdInvoice.invoice_number;
        }
      }

      const resultValues: LabResultValues = {
        templateId: selectedTemplateId !== "custom" ? selectedTemplateId : undefined,
        doctorName,
        invoiceId,
        invoiceNumber,
        parameters: {},
      };

      const { data: inserted, error } = await labOrdersTable()
        .insert({
          patient_id: patientId,
          test_name: testName,
          category,
          price,
          barcode,
          result_values: resultValues as never,
        })
        .select()
        .single();
      if (error) throw error;
      await recordAudit({
        action: "lab_order.created",
        entity: "lab_orders",
        entityId: inserted.id,
        metadata: { barcode, price, invoiceNumber },
      });
      return { inserted, invoiceNumber };
    },
    onSuccess: ({ invoiceNumber }) => {
      toast.success(
        invoiceNumber ? `Lab order created & billed on ${invoiceNumber}` : "Lab order created",
      );
      setOpen(false);
      setPatientId("");
      void queryClient.invalidateQueries({ queryKey: ["lab-orders"] });
      void queryClient.invalidateQueries({ queryKey: ["invoices"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const update = useMutation({
    mutationFn: async ({
      id,
      status,
      result,
      resultValues,
      isAbnormal,
    }: {
      id: string;
      status?: (typeof LAB_STATUSES)[number] | undefined;
      result?: string | undefined;
      resultValues?: LabResultValues | undefined;
      isAbnormal?: boolean | undefined;
    }) => {
      const patch: TablesUpdate<"lab_orders"> = {};
      if (status) {
        patch["status"] = status;
        if (status === "sample_collected") patch["collected_at"] = new Date().toISOString();
        if (status === "approved") {
          const { data: auth } = await authApi().getUser();
          patch["approved_at"] = new Date().toISOString();
          patch["approved_by"] = auth.user?.id ?? null;
        }
      }
      if (result !== undefined) patch["result_summary"] = result;
      if (resultValues !== undefined) patch["result_values"] = resultValues as Json;
      if (isAbnormal !== undefined) patch["is_abnormal"] = isAbnormal;

      const { error } = await labOrdersTable().update(patch).eq("id", id);
      if (error) throw error;
      await recordAudit({
        action: "lab_order.updated",
        entity: "lab_orders",
        entityId: id,
        metadata: patch,
      });
    },
    onSuccess: () => {
      toast.success("Lab order updated");
      void queryClient.invalidateQueries({ queryKey: ["lab-orders"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div>
      <PageHeader
        title="Laboratory, Pathology Nexus & Radiology"
        description="Unified sample tracking, parameter-level pathology worksheets, report printing and Chitra Bill Flow invoicing."
        action={
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button className="gap-2">
                <Plus className="size-4" /> New lab order
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>Create pathology / diagnostic order</DialogTitle>
              </DialogHeader>
              <form
                id="lab-form"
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

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Pathology Nexus Template</Label>
                    <Select
                      value={selectedTemplateId}
                      onValueChange={(val) => {
                        setSelectedTemplateId(val);
                        const tpl = TEST_CATEGORIES.find((c) => c.id === val);
                        if (tpl) {
                          setCustomTestName(tpl.name);
                          setCategory("pathology");
                        }
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TEST_CATEGORIES.map((tpl) => (
                          <SelectItem key={tpl.id} value={tpl.id}>
                            {tpl.name} ({tpl.subcategories.length} params)
                          </SelectItem>
                        ))}
                        <SelectItem value="custom">Custom / Radiology Test</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label>Ordering Doctor</Label>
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
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="test_name">Test Name</Label>
                    <Input
                      id="test_name"
                      name="test_name"
                      value={customTestName}
                      onChange={(e) => setCustomTestName(e.target.value)}
                      placeholder="CBC, LFT, Chest X-Ray"
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Department</Label>
                    <Select value={category} onValueChange={setCategory}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="pathology">Pathology</SelectItem>
                        <SelectItem value="radiology">Radiology</SelectItem>
                        <SelectItem value="cardiology">Cardiology</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="price">Test Fee (INR)</Label>
                  <Input
                    id="price"
                    name="price"
                    type="number"
                    min="0"
                    step="1"
                    defaultValue="450"
                  />
                </div>

                <div className="flex items-center gap-2 rounded-xl bg-muted/40 p-3">
                  <Checkbox
                    id="auto-bill"
                    checked={autoGenerateBill}
                    onCheckedChange={(checked) => setAutoGenerateBill(Boolean(checked))}
                  />
                  <Label htmlFor="auto-bill" className="text-xs font-normal leading-snug">
                    <b>Chitra Bill Flow:</b> Automatically create a linked patient invoice in
                    Billing using this UHID
                  </Label>
                </div>
              </form>
              <DialogFooter>
                <Button type="submit" form="lab-form" disabled={create.isPending}>
                  Create order
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        }
      />

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading lab worklist…</p>
      ) : (data ?? []).length === 0 ? (
        <EmptyState
          title="Worklist empty"
          description="Create a pathology or radiology order to enter parameter values, print reports, and sync invoices."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {(data ?? []).map((o) => {
            const values = (o.result_values ?? {}) as LabResultValues;
            const template = findTemplateForOrder(o.test_name, values);
            const isExpanded = expandedOrderId === o.id;
            const currentParams = parameterDrafts[o.id] ?? values.parameters ?? {};

            return (
              <article key={o.id} className="neo p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate font-display text-base font-semibold">
                        {o.test_name}
                      </h2>
                      {o.is_abnormal && (
                        <Badge variant="destructive" className="gap-1 text-[10px]">
                          <AlertTriangle className="size-3" /> Abnormal
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {o.patients?.full_name} · {o.patients?.uhid} · {o.barcode}
                      {values.doctorName ? ` · ${values.doctorName}` : ""}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>Fee: {formatCurrency(Number(o.price ?? 0))}</span>
                      {values.invoiceNumber && (
                        <Badge variant="outline" className="gap-1 text-[10px]">
                          <Receipt className="size-3" /> {values.invoiceNumber}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <Badge variant={o.status === "approved" ? "default" : "secondary"}>
                    {o.status.replace(/_/g, " ")}
                  </Badge>
                </div>

                {template && (
                  <div className="mt-3">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="w-full justify-between text-xs"
                      onClick={() => setExpandedOrderId(isExpanded ? null : o.id)}
                    >
                      <span className="flex items-center gap-1.5">
                        <FlaskConical className="size-3.5 text-primary" />
                        Pathology Parameter Worksheet ({template.subcategories.length} parameters)
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="size-4" />
                      ) : (
                        <ChevronDown className="size-4" />
                      )}
                    </Button>

                    {isExpanded && (
                      <div className="mt-2 rounded-xl border border-border/60 bg-muted/25 p-3">
                        <div className="max-h-64 overflow-y-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="border-b border-border/60 text-left text-muted-foreground">
                                <th className="pb-2 pr-2">Parameter</th>
                                <th className="pb-2 pr-2">Result</th>
                                <th className="pb-2 pr-2">Unit</th>
                                <th className="pb-2">Reference</th>
                              </tr>
                            </thead>
                            <tbody>
                              {template.subcategories.map((sub) => {
                                const val = currentParams[sub.id] ?? "";
                                const abnormal = isValueAbnormal(val, sub.normalRange);
                                return (
                                  <tr key={sub.id} className="border-b border-border/40">
                                    <td className="py-1.5 pr-2 font-medium">{sub.name}</td>
                                    <td className="py-1.5 pr-2">
                                      <Input
                                        className={`h-7 text-xs ${abnormal ? "border-destructive text-destructive font-semibold" : ""}`}
                                        value={val}
                                        placeholder="Value"
                                        onChange={(e) => {
                                          const nextVal = e.target.value;
                                          setParameterDrafts((prev) => ({
                                            ...prev,
                                            [o.id]: {
                                              ...(prev[o.id] ?? values.parameters ?? {}),
                                              [sub.id]: nextVal,
                                            },
                                          }));
                                        }}
                                      />
                                    </td>
                                    <td className="py-1.5 pr-2 text-muted-foreground">
                                      {sub.unit || "—"}
                                    </td>
                                    <td className="py-1.5 text-muted-foreground">
                                      {sub.normalRange || "—"}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        <div className="mt-3 flex justify-end">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => {
                              const { summary, hasAbnormal } = summarizeParameters(
                                template,
                                currentParams,
                              );
                              update.mutate({
                                id: o.id,
                                status: o.status === "ordered" ? "completed" : undefined,
                                result: summary || o.result_summary || "",
                                isAbnormal: hasAbnormal,
                                resultValues: {
                                  ...values,
                                  templateId: template.id,
                                  parameters: currentParams,
                                },
                              });
                            }}
                          >
                            Save Worksheet Findings
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <Textarea
                  className="mt-3"
                  rows={2}
                  key={`${o.id}-${o.result_summary ?? ""}`}
                  defaultValue={o.result_summary ?? ""}
                  placeholder="Result summary / clinical findings"
                  onBlur={(e) => {
                    if (e.target.value !== (o.result_summary ?? "")) {
                      update.mutate({ id: o.id, result: e.target.value });
                    }
                  }}
                />

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Select
                    value={o.status}
                    onValueChange={(status) =>
                      update.mutate({ id: o.id, status: status as (typeof LAB_STATUSES)[number] })
                    }
                  >
                    <SelectTrigger className="h-8 w-44">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {LAB_STATUSES.map((s) => (
                        <SelectItem key={s} value={s}>
                          {s.replace(/_/g, " ")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1"
                    onClick={() => printPathologyReport(o, template)}
                  >
                    <Printer className="size-3.5" /> Print Report
                  </Button>

                  {o.status !== "approved" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="gap-1"
                      onClick={() => update.mutate({ id: o.id, status: "approved" })}
                    >
                      <ShieldCheck className="size-4" /> Approve & release
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
