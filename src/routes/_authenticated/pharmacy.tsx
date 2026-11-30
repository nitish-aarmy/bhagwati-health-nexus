import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Edit2,
  Package,
  Pill,
  Plus,
  Printer,
  Receipt,
  Search,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/AppShell";
import { EmptyState, StatCard } from "@/components/StatCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { getSupabaseConnectionConfig, supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { recordAudit } from "@/lib/audit";
import { printChitraInvoiceReceipt, type InvoiceLineItem } from "@/lib/print-documents";
import {
  appointmentsQuery,
  invoicesQuery,
  patientsQuery,
  pharmacyDispensesQuery,
  pharmacyInventoryQuery,
} from "@/lib/queries";
import { guardModuleAccess } from "@/lib/route-guards";
import { formatDateDMY, formatDateTimeDMY } from "@/lib/utils";

type PrescriptionAppt = {
  id: string;
  patient_id: string;
  scheduled_at: string;
  prescription?: string | null;
  doctor_name?: string | null;
  token_number?: number | null;
};

// eslint-disable-next-line react-refresh/only-export-components
export function prescriptionsFor<T extends PrescriptionAppt>(
  appointments: T[],
  patientId: string,
): T[] {
  if (!patientId) return [];
  return appointments
    .filter(
      (appt) =>
        appt.patient_id === patientId &&
        typeof appt.prescription === "string" &&
        appt.prescription.trim().length > 0,
    )
    .sort((a, b) => b.scheduled_at.localeCompare(a.scheduled_at));
}

// eslint-disable-next-line react-refresh/only-export-components
export function latestPrescriptionFor<T extends PrescriptionAppt>(
  appointments: T[],
  patientId: string,
): T | null {
  return prescriptionsFor(appointments, patientId)[0] ?? null;
}

// eslint-disable-next-line react-refresh/only-export-components
export function prescriptionRefLabel(appt: PrescriptionAppt): string {
  const docLabel = appt.doctor_name || "OPD Doctor";
  const tokenLabel = appt.token_number ? ` (Token #${appt.token_number})` : "";
  const firstLine = (appt.prescription ?? "").split("\n")[0]?.trim() ?? "";
  return `${docLabel}${tokenLabel}${firstLine ? ` — ${firstLine}` : ""}`;
}

export const Route = createFileRoute("/_authenticated/pharmacy")({
  ssr: false,
  beforeLoad: guardModuleAccess("pharmacy"),
  component: PharmacyPage,
});

export type PharmacyInventoryRow = Database["public"]["Tables"]["pharmacy_inventory"]["Row"];
export type PatientRow = Database["public"]["Tables"]["patients"]["Row"];
export type AppointmentRow = Database["public"]["Tables"]["appointments"]["Row"];
export type PharmacyDispenseRow = Database["public"]["Tables"]["pharmacy_dispenses"]["Row"] & {
  patients?: {
    full_name: string;
    uhid: string;
    phone: string | null;
  } | null;
};
export type InvoiceRow = Database["public"]["Tables"]["invoices"]["Row"] & {
  patients?: {
    full_name: string;
    uhid: string;
    phone: string | null;
  } | null;
};
export type BatchExpiryStatus = "expired" | "expiring_soon" | "valid";
export type InventoryFilterKey = "all" | "expiring_soon" | "expired" | "low_stock" | "healthy";

export const EXPIRY_WARNING_DAYS = 30;

export const MEDICINE_CATEGORIES = [
  "Tablet",
  "Capsule",
  "Syrup",
  "Injection",
  "IV Fluid",
  "Ointment",
  "Drops",
  "Consumable",
  "Other",
] as const;

export const PAYMENT_MODES = ["cash", "upi", "card", "insurance"] as const;

const RX_STOP_WORDS = new Set([
  "tab",
  "tabs",
  "tablet",
  "cap",
  "caps",
  "capsule",
  "syp",
  "syrup",
  "inj",
  "injection",
  "after",
  "before",
  "meal",
  "meals",
  "food",
  "empty",
  "stomach",
  "days",
  "day",
  "daily",
  "once",
  "twice",
  "thrice",
  "oral",
  "with",
  "plenty",
  "fluids",
  "rest",
  "night",
  "morning",
  "evening",
  "sos",
  "bid",
  "tid",
  "qid",
]);

function round2(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

// eslint-disable-next-line react-refresh/only-export-components
export function formatInr(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

// eslint-disable-next-line react-refresh/only-export-components
export function getLocalTodayYmd(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseYmdToUtcDays(ymd: string): number | null {
  const trimmed = String(ymd ?? "").trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return Math.floor(utcMs / 86_400_000);
}

function normalizeExpiryDateToYmd(expiryDate: string): string | null {
  const trimmed = String(expiryDate ?? "").trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return parseYmdToUtcDays(trimmed) !== null ? trimmed : null;
  }
  const isoMatch =
    /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/.exec(trimmed);
  if (!isoMatch) return null;
  const datePart = isoMatch[1]!;
  if (parseYmdToUtcDays(datePart) === null) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return datePart;
}

function resolveReferenceYmd(referenceDate?: Date | string): string {
  if (typeof referenceDate === "string") {
    const trimmed = referenceDate.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return parseYmdToUtcDays(trimmed) !== null ? trimmed : getLocalTodayYmd();
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return getLocalTodayYmd(parsed);
    }
  }
  if (referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())) {
    return getLocalTodayYmd(referenceDate);
  }
  return getLocalTodayYmd();
}

// eslint-disable-next-line react-refresh/only-export-components
export function getDaysUntilExpiry(
  expiryDate: string,
  referenceDate?: Date | string,
): number | null {
  const normalizedExpiry = normalizeExpiryDateToYmd(expiryDate);
  if (!normalizedExpiry) return null;
  const expiryDays = parseYmdToUtcDays(normalizedExpiry);
  const refDays = parseYmdToUtcDays(resolveReferenceYmd(referenceDate));
  if (expiryDays === null || refDays === null) return null;
  return expiryDays - refDays;
}

// eslint-disable-next-line react-refresh/only-export-components
export function classifyBatchExpiry(
  expiryDate: string,
  referenceDate?: Date | string,
): BatchExpiryStatus {
  const diffDays = getDaysUntilExpiry(expiryDate, referenceDate);
  if (diffDays === null) return "expired";
  if (diffDays < 0) return "expired";
  if (diffDays <= EXPIRY_WARNING_DAYS) return "expiring_soon";
  return "valid";
}

// eslint-disable-next-line react-refresh/only-export-components
export const getExpiryStatus = classifyBatchExpiry;

// eslint-disable-next-line react-refresh/only-export-components
export function isLowStock(stockQuantity: number, reorderLevel: number): boolean {
  return Number(stockQuantity) <= Number(reorderLevel);
}

export type BatchInputDraft = {
  medicine_name: string;
  generic_name?: string | null | undefined;
  category?: string | null | undefined;
  manufacturer?: string | null | undefined;
  batch_number: string;
  expiry_date: string;
  stock_quantity: number | string;
  reorder_level: number | string;
  unit_price: number | string;
  gst_percent?: number | string | undefined;
  notes?: string | null | undefined;
};

export type ValidatedBatchPayload = {
  medicine_name: string;
  generic_name: string | null;
  category: string | null;
  manufacturer: string | null;
  batch_number: string;
  expiry_date: string;
  stock_quantity: number;
  reorder_level: number;
  unit_price: number;
  gst_percent: number;
  notes: string | null;
};

function parseNumericInput(raw: unknown): number {
  if (raw === null || raw === undefined || typeof raw === "boolean") {
    return Number.NaN;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return Number.NaN;
    return Number(trimmed);
  }
  if (typeof raw === "number") {
    return raw;
  }
  return Number.NaN;
}

function normalizeBatchKeyPart(value: string): string {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

// eslint-disable-next-line react-refresh/only-export-components
export function validateBatchInput(
  input: BatchInputDraft,
  existingBatches: ReadonlyArray<
    Pick<PharmacyInventoryRow, "id" | "medicine_name" | "batch_number">
  >,
  editingId?: string,
): { valid: true; value: ValidatedBatchPayload } | { valid: false; error: string } {
  const medicineName = String(input.medicine_name ?? "").trim();
  if (!medicineName) {
    return { valid: false, error: "Medicine name is required" };
  }
  if (medicineName.length < 2) {
    return { valid: false, error: "Medicine name must be at least 2 characters" };
  }

  const batchNumber = String(input.batch_number ?? "").trim();
  if (!batchNumber) {
    return { valid: false, error: "Batch number is required" };
  }

  const expiryDate = String(input.expiry_date ?? "").trim();
  if (parseYmdToUtcDays(expiryDate) === null) {
    return { valid: false, error: "Enter a valid expiry date (YYYY-MM-DD)" };
  }

  const stockRaw = parseNumericInput(input.stock_quantity);
  if (!Number.isFinite(stockRaw) || !Number.isInteger(stockRaw) || stockRaw < 0) {
    return { valid: false, error: "Stock quantity must be a non-negative whole number" };
  }

  const reorderRaw = parseNumericInput(input.reorder_level);
  if (!Number.isFinite(reorderRaw) || !Number.isInteger(reorderRaw) || reorderRaw < 0) {
    return { valid: false, error: "Reorder level must be a non-negative whole number" };
  }

  const priceRaw = parseNumericInput(input.unit_price);
  if (!Number.isFinite(priceRaw) || priceRaw < 0) {
    return { valid: false, error: "Unit price must be a non-negative number" };
  }

  const isEmptyOptionalGst =
    input.gst_percent === undefined ||
    (typeof input.gst_percent === "string" && input.gst_percent.trim() === "");
  const gstRaw = isEmptyOptionalGst ? 0 : parseNumericInput(input.gst_percent);
  if (!Number.isFinite(gstRaw) || gstRaw < 0 || gstRaw > 100) {
    return { valid: false, error: "GST percent must be between 0 and 100" };
  }

  const normalizedMed = normalizeBatchKeyPart(medicineName);
  const normalizedBatch = normalizeBatchKeyPart(batchNumber);
  const duplicate = existingBatches.find(
    (b) =>
      b.id !== editingId &&
      normalizeBatchKeyPart(b.medicine_name) === normalizedMed &&
      normalizeBatchKeyPart(b.batch_number) === normalizedBatch,
  );
  if (duplicate) {
    return {
      valid: false,
      error: `Batch ${batchNumber} for ${medicineName} already exists in inventory`,
    };
  }

  return {
    valid: true,
    value: {
      medicine_name: medicineName,
      generic_name: String(input.generic_name ?? "").trim() || null,
      category: String(input.category ?? "").trim() || null,
      manufacturer: String(input.manufacturer ?? "").trim() || null,
      batch_number: batchNumber,
      expiry_date: expiryDate,
      stock_quantity: stockRaw,
      reorder_level: reorderRaw,
      unit_price: round2(priceRaw),
      gst_percent: round2(gstRaw),
      notes: String(input.notes ?? "").trim() || null,
    },
  };
}

export type DispenseTotalsInput = {
  unitPrice: number;
  quantity: number;
  gstPercent?: number | undefined;
  discount?: number | undefined;
  paidAmount?: number | undefined;
};

export type DispenseTotals = {
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  paid: number;
  balance: number;
  changeDue: number;
  status: "paid" | "partial" | "unpaid";
};

function assertFiniteNonNegative(value: unknown, label: string): number {
  const num = parseNumericInput(value);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`${label} must be a finite non-negative number`);
  }
  return num;
}

// eslint-disable-next-line react-refresh/only-export-components
export function computeDispenseTotals(input: DispenseTotalsInput): DispenseTotals {
  const safePrice = Math.max(Number(input.unitPrice) || 0, 0);
  const safeQty = Math.max(Math.trunc(Number(input.quantity) || 0), 0);
  const safeGst = Math.max(Number(input.gstPercent ?? 0) || 0, 0);

  const rawDiscountInput =
    input.discount === undefined ? 0 : assertFiniteNonNegative(input.discount, "Discount");
  const rawPaidInput =
    input.paidAmount === undefined ? 0 : assertFiniteNonNegative(input.paidAmount, "Paid amount");

  const subtotal = round2(safePrice * safeQty);
  const tax = safeGst === 0 ? 0 : round2(subtotal * (safeGst / 100));
  const gross = round2(subtotal + tax);
  const discount = Math.min(round2(rawDiscountInput), gross);
  const total = Math.max(round2(gross - discount), 0);
  const tendered = round2(rawPaidInput);
  const paid = Math.min(tendered, total);
  const changeDue = tendered > total ? round2(tendered - total) : 0;
  const balance = Math.max(round2(total - paid), 0);
  const status: "paid" | "partial" | "unpaid" =
    paid >= total ? "paid" : paid > 0 ? "partial" : "unpaid";

  return { subtotal, tax, discount, total, paid, balance, changeDue, status };
}

// eslint-disable-next-line react-refresh/only-export-components
export function findMatchingBatchesForPrescription(
  prescriptionText: string | null | undefined,
  batches: ReadonlyArray<PharmacyInventoryRow>,
  referenceDate?: Date | string,
): PharmacyInventoryRow[] {
  const raw = String(prescriptionText ?? "").trim();
  if (!raw) return [];

  const tokens = Array.from(
    new Set(
      raw
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length >= 3 && !RX_STOP_WORDS.has(token)),
    ),
  );
  if (tokens.length === 0) return [];

  const scored: Array<{ batch: PharmacyInventoryRow; score: number }> = [];
  for (const batch of batches) {
    if (classifyBatchExpiry(batch.expiry_date, referenceDate) === "expired") continue;
    if (Number(batch.stock_quantity) <= 0) continue;

    const haystack = [batch.medicine_name, batch.generic_name ?? "", batch.category ?? ""]
      .join(" ")
      .toLowerCase();

    let score = 0;
    for (const token of tokens) {
      if (haystack.includes(token)) {
        score += token.length >= 5 ? 2 : 1;
      }
    }
    if (score > 0) {
      scored.push({ batch, score });
    }
  }

  return scored
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.batch.expiry_date.localeCompare(b.batch.expiry_date);
    })
    .map((entry) => entry.batch);
}

export type DispenseAndSyncParams = {
  patientId: string;
  inventoryId: string;
  quantity: number;
  appointmentId?: string | null | undefined;
  prescriptionRef?: string | null | undefined;
  discount?: number | undefined;
  paidAmount?: number | undefined;
  paymentMode?: string | undefined;
  notes?: string | null | undefined;
  referenceDate?: Date | string | undefined;
};

export type DispenseAndSyncResult = {
  dispense: PharmacyDispenseRow;
  invoice: InvoiceRow;
  batch: PharmacyInventoryRow;
  totals: DispenseTotals;
  changeDue: number;
};

// eslint-disable-next-line react-refresh/only-export-components
export async function dispenseMedicineAndSyncInvoice(
  params: DispenseAndSyncParams,
  dbClient: typeof supabase = supabase,
): Promise<DispenseAndSyncResult> {
  const patientId = String(params.patientId ?? "").trim();
  if (!patientId) throw new Error("Select a patient before dispensing");

  const inventoryId = String(params.inventoryId ?? "").trim();
  if (!inventoryId) throw new Error("Select a medicine batch before dispensing");

  const quantity = parseNumericInput(params.quantity);
  if (!Number.isFinite(quantity) || !Number.isInteger(quantity) || quantity <= 0) {
    throw new Error("Dispense quantity must be a whole number greater than zero");
  }

  const validatedDiscount =
    params.discount === undefined ? 0 : assertFiniteNonNegative(params.discount, "Discount");
  const validatedPaid =
    params.paidAmount === undefined
      ? undefined
      : assertFiniteNonNegative(params.paidAmount, "Paid amount");

  // DATA-2: against Postgres the whole dispense (stock lock + decrement,
  // invoice, payment, dispense row, audit) is one transaction in
  // public.pharmacy_dispense(). The offline engine below is single-threaded and
  // keeps its compensating rollback.
  if (dbClient === supabase && getSupabaseConnectionConfig().mode === "cloud") {
    const { data, error } = await dbClient.rpc("pharmacy_dispense", {
      _patient_id: patientId,
      _inventory_id: inventoryId,
      _quantity: quantity,
      _appointment_id: String(params.appointmentId ?? "").trim() || null,
      _prescription_ref: String(params.prescriptionRef ?? "").trim() || null,
      _discount: validatedDiscount,
      _paid_amount: validatedPaid ?? null,
      _payment_mode: (params.paymentMode ?? "cash").trim() || "cash",
      _notes: String(params.notes ?? "").trim() || null,
    });
    if (error || !data) throw new Error(error?.message || "Dispense failed");
    const result = data as unknown as Omit<DispenseAndSyncResult, "changeDue">;
    const totals = result.totals;
    for (const key of [
      "subtotal",
      "tax",
      "discount",
      "total",
      "paid",
      "balance",
      "changeDue",
    ] as const) {
      totals[key] = Number(totals[key]);
    }
    return { ...result, changeDue: totals.changeDue };
  }

  const { data: batch, error: fetchErr } = await dbClient
    .from("pharmacy_inventory")
    .select("*")
    .eq("id", inventoryId)
    .single();
  if (fetchErr || !batch) {
    throw new Error(fetchErr?.message ?? "Selected medicine batch could not be found");
  }

  if (classifyBatchExpiry(batch.expiry_date, params.referenceDate) === "expired") {
    throw new Error(
      `Batch ${batch.batch_number} (${batch.medicine_name}) expired on ${formatDateDMY(batch.expiry_date)} and cannot be dispensed`,
    );
  }

  const prevStock = Number(batch.stock_quantity);
  if (prevStock <= 0 || prevStock < quantity) {
    throw new Error(
      `Insufficient stock for ${batch.medicine_name} (Batch ${batch.batch_number}): ${prevStock} available, ${quantity} requested`,
    );
  }

  const prelimTotals = computeDispenseTotals({
    unitPrice: Number(batch.unit_price),
    quantity,
    gstPercent: Number(batch.gst_percent ?? 0),
    discount: validatedDiscount,
    paidAmount: 0,
  });
  const effectivePaidAmount = validatedPaid === undefined ? prelimTotals.total : validatedPaid;
  const totals = computeDispenseTotals({
    unitPrice: Number(batch.unit_price),
    quantity,
    gstPercent: Number(batch.gst_percent ?? 0),
    discount: validatedDiscount,
    paidAmount: effectivePaidAmount,
  });

  const nextStock = prevStock - quantity;
  const { data: decrementedBatch, error: stockErr } = await dbClient
    .from("pharmacy_inventory")
    .update({ stock_quantity: nextStock })
    .eq("id", batch.id)
    .eq("stock_quantity", prevStock)
    .select()
    .single();
  if (stockErr || !decrementedBatch) {
    const errMsg = stockErr?.message ?? "";
    if (
      !decrementedBatch &&
      (!errMsg || /row not found|multiple \(or no\) rows returned/i.test(errMsg))
    ) {
      throw new Error("Batch stock changed concurrently; please retry");
    }
    throw new Error(errMsg || "Batch stock changed concurrently; please retry");
  }

  const paymentMode = (params.paymentMode ?? "cash").trim() || "cash";
  const prescriptionRef = String(params.prescriptionRef ?? "").trim() || null;
  const appointmentId = String(params.appointmentId ?? "").trim() || null;
  const cleanNotes = String(params.notes ?? "").trim() || null;
  const lineItems: InvoiceLineItem[] = [
    {
      description: `${batch.medicine_name} (Batch ${batch.batch_number}) x ${quantity}`,
      amount: totals.subtotal,
    },
  ];

  const restoreStock = async () => {
    try {
      await dbClient
        .from("pharmacy_inventory")
        .update({ stock_quantity: prevStock })
        .eq("id", batch.id);
    } catch {
      // Best-effort compensating rollback
    }
  };

  let createdInvoice: InvoiceRow | null = null;
  try {
    const { data: invoiceData, error: invErr } = await dbClient
      .from("invoices")
      .insert({
        patient_id: patientId,
        items: lineItems as never,
        subtotal: totals.subtotal,
        discount: totals.discount,
        tax: totals.tax,
        total: totals.total,
        paid_amount: totals.paid,
        payment_mode: paymentMode,
        status: totals.status,
        notes: `Pharmacy Dispense (${prescriptionRef ?? "Direct"})`,
      })
      .select("*, patients(full_name, uhid, phone)")
      .single();
    if (invErr || !invoiceData) {
      throw new Error(invErr?.message ?? "Failed to create Chitra Bill invoice");
    }
    createdInvoice = invoiceData as InvoiceRow;
  } catch (err) {
    await restoreStock();
    throw err;
  }

  let createdPaymentTxId: string | null = null;
  if (totals.paid > 0) {
    try {
      const { data: txData, error: txErr } = await dbClient
        .from("payment_transactions")
        .insert({
          patient_id: patientId,
          invoice_id: createdInvoice.id,
          transaction_type: "payment",
          amount: totals.paid,
          payment_mode: paymentMode,
          balance_after: totals.balance,
          notes: `Pharmacy dispense payment (${createdInvoice.invoice_number})`,
        })
        .select()
        .single();
      if (txErr || !txData) {
        throw new Error(txErr?.message ?? "Failed to record payment transaction");
      }
      createdPaymentTxId = txData.id;
    } catch (err) {
      try {
        await dbClient.from("invoices").delete().eq("id", createdInvoice.id);
      } catch {
        // Best-effort rollback
      }
      await restoreStock();
      throw err;
    }
  }

  let createdDispense: PharmacyDispenseRow | null = null;
  try {
    const { data: authData } = await dbClient.auth.getUser();
    const { data: dispenseData, error: dispErr } = await dbClient
      .from("pharmacy_dispenses")
      .insert({
        patient_id: patientId,
        appointment_id: appointmentId,
        inventory_id: batch.id,
        medicine_name: batch.medicine_name,
        batch_number: batch.batch_number,
        quantity,
        unit_price: Number(batch.unit_price),
        total_amount: totals.total,
        prescription_ref: prescriptionRef,
        dispensed_by: authData.user?.id ?? null,
        invoice_id: createdInvoice.id,
        invoice_number: createdInvoice.invoice_number,
        notes: cleanNotes,
      })
      .select("*, patients(full_name, uhid, phone)")
      .single();
    if (dispErr || !dispenseData) {
      throw new Error(dispErr?.message ?? "Failed to record pharmacy dispense");
    }
    createdDispense = dispenseData as PharmacyDispenseRow;
  } catch (err) {
    if (createdPaymentTxId) {
      try {
        await dbClient.from("payment_transactions").delete().eq("id", createdPaymentTxId);
      } catch {
        // Best-effort rollback
      }
    }
    try {
      await dbClient.from("invoices").delete().eq("id", createdInvoice.id);
    } catch {
      // Best-effort rollback
    }
    await restoreStock();
    throw err;
  }

  await recordAudit({
    action: "pharmacy.dispensed",
    entity: "pharmacy_dispenses",
    entityId: createdDispense.id,
    metadata: {
      inventoryId: batch.id,
      medicineName: batch.medicine_name,
      batchNumber: batch.batch_number,
      quantity,
      prevStock,
      nextStock,
      appointmentId,
      prescriptionRef,
      invoiceId: createdInvoice.id,
      invoiceNumber: createdInvoice.invoice_number,
      total: totals.total,
    },
  });

  await recordAudit({
    action: "invoice.created",
    entity: "invoices",
    entityId: createdInvoice.id,
    metadata: {
      source: "pharmacy",
      invoiceNumber: createdInvoice.invoice_number,
      total: totals.total,
      paid: totals.paid,
      status: totals.status,
    },
  });

  return {
    dispense: createdDispense,
    invoice: createdInvoice,
    batch: decrementedBatch as PharmacyInventoryRow,
    totals,
    changeDue: totals.changeDue,
  };
}

type BatchFormState = {
  medicine_name: string;
  generic_name: string;
  category: string;
  manufacturer: string;
  batch_number: string;
  expiry_date: string;
  stock_quantity: string;
  reorder_level: string;
  unit_price: string;
  gst_percent: string;
  notes: string;
};

function createEmptyBatchForm(): BatchFormState {
  const nextYear = new Date();
  nextYear.setFullYear(nextYear.getFullYear() + 1);
  return {
    medicine_name: "",
    generic_name: "",
    category: "Tablet",
    manufacturer: "",
    batch_number: "",
    expiry_date: getLocalTodayYmd(nextYear),
    stock_quantity: "50",
    reorder_level: "10",
    unit_price: "0",
    gst_percent: "0",
    notes: "",
  };
}

function batchToFormState(batch: PharmacyInventoryRow): BatchFormState {
  return {
    medicine_name: batch.medicine_name,
    generic_name: batch.generic_name ?? "",
    category: batch.category ?? "Tablet",
    manufacturer: batch.manufacturer ?? "",
    batch_number: batch.batch_number,
    expiry_date: batch.expiry_date.slice(0, 10),
    stock_quantity: String(batch.stock_quantity),
    reorder_level: String(batch.reorder_level),
    unit_price: String(batch.unit_price),
    gst_percent: String(batch.gst_percent ?? 0),
    notes: batch.notes ?? "",
  };
}

export function PharmacyPage() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<"inventory" | "dispenses">("inventory");
  const [search, setSearch] = useState("");
  const [filterKey, setFilterKey] = useState<InventoryFilterKey>("all");

  // Batch Create / Edit Dialog state
  const [batchDialogOpen, setBatchDialogOpen] = useState(false);
  const [editingBatch, setEditingBatch] = useState<PharmacyInventoryRow | null>(null);
  const [batchForm, setBatchForm] = useState<BatchFormState>(() => createEmptyBatchForm());

  // Dispense Dialog state
  const [dispenseDialogOpen, setDispenseDialogOpen] = useState(false);
  const [dispensePatientId, setDispensePatientId] = useState("");
  const [dispenseAppointmentId, setDispenseAppointmentId] = useState("manual");
  const [dispenseRxRef, setDispenseRxRef] = useState("");
  const [dispenseBatchId, setDispenseBatchId] = useState("");
  const [dispenseQty, setDispenseQty] = useState("1");
  const [dispenseDiscount, setDispenseDiscount] = useState("0");
  const [dispensePaid, setDispensePaid] = useState("0");
  const [paidManuallyEdited, setPaidManuallyEdited] = useState(false);
  const [dispenseMode, setDispenseMode] = useState("cash");
  const [dispenseNotes, setDispenseNotes] = useState("");
  const [printAfterDispense, setPrintAfterDispense] = useState(false);

  const inventoryQuery = useQuery(pharmacyInventoryQuery());
  const dispensesQuery = useQuery(pharmacyDispensesQuery());
  const patients = useQuery(patientsQuery(""));
  const appointments = useQuery(appointmentsQuery());
  const invoices = useQuery(invoicesQuery());

  const batches = useMemo(
    () => (inventoryQuery.data ?? []) as PharmacyInventoryRow[],
    [inventoryQuery.data],
  );
  const dispenses = useMemo(
    () => (dispensesQuery.data ?? []) as PharmacyDispenseRow[],
    [dispensesQuery.data],
  );
  const patientList = useMemo(() => (patients.data ?? []) as PatientRow[], [patients.data]);
  const appointmentList = useMemo(
    () => (appointments.data ?? []) as AppointmentRow[],
    [appointments.data],
  );
  const invoiceList = useMemo(() => (invoices.data ?? []) as InvoiceRow[], [invoices.data]);

  const todayYmd = getLocalTodayYmd();

  const summary = useMemo(() => {
    let activeBatches = 0;
    let totalUnits = 0;
    let expiringSoon = 0;
    let expired = 0;
    let lowStock = 0;

    for (const batch of batches) {
      const status = classifyBatchExpiry(batch.expiry_date, todayYmd);
      const qty = Number(batch.stock_quantity);
      totalUnits += qty;
      if (status === "expired") {
        expired += 1;
      } else {
        activeBatches += 1;
        if (status === "expiring_soon") expiringSoon += 1;
      }
      if (isLowStock(qty, Number(batch.reorder_level))) {
        lowStock += 1;
      }
    }

    return { activeBatches, totalUnits, expiringSoon, expired, lowStock };
  }, [batches, todayYmd]);

  const filteredBatches = useMemo(() => {
    const term = search.trim().toLowerCase();
    return batches.filter((batch) => {
      const expiryStatus = classifyBatchExpiry(batch.expiry_date, todayYmd);
      const lowStock = isLowStock(Number(batch.stock_quantity), Number(batch.reorder_level));

      if (filterKey === "expiring_soon" && expiryStatus !== "expiring_soon") return false;
      if (filterKey === "expired" && expiryStatus !== "expired") return false;
      if (filterKey === "low_stock" && !lowStock) return false;
      if (filterKey === "healthy" && (expiryStatus !== "valid" || lowStock)) return false;

      if (!term) return true;
      return (
        batch.medicine_name.toLowerCase().includes(term) ||
        (batch.generic_name ?? "").toLowerCase().includes(term) ||
        batch.batch_number.toLowerCase().includes(term) ||
        (batch.manufacturer ?? "").toLowerCase().includes(term) ||
        (batch.category ?? "").toLowerCase().includes(term)
      );
    });
  }, [batches, filterKey, search, todayYmd]);

  const dispensableBatches = useMemo(() => {
    return [...batches]
      .filter(
        (b) =>
          classifyBatchExpiry(b.expiry_date, todayYmd) !== "expired" &&
          Number(b.stock_quantity) > 0,
      )
      .sort((a, b) => a.expiry_date.localeCompare(b.expiry_date));
  }, [batches, todayYmd]);

  const patientPrescriptions = useMemo(
    () => prescriptionsFor(appointmentList, dispensePatientId),
    [appointmentList, dispensePatientId],
  );

  const selectedPrescriptionAppt = useMemo(() => {
    if (dispenseAppointmentId === "manual") return null;
    return patientPrescriptions.find((a) => a.id === dispenseAppointmentId) ?? null;
  }, [dispenseAppointmentId, patientPrescriptions]);

  const suggestedBatches = useMemo(() => {
    if (!selectedPrescriptionAppt?.prescription) return [];
    return findMatchingBatchesForPrescription(
      selectedPrescriptionAppt.prescription,
      batches,
      todayYmd,
    );
  }, [batches, selectedPrescriptionAppt, todayYmd]);

  const selectedBatch = useMemo(
    () => batches.find((b) => b.id === dispenseBatchId) ?? null,
    [batches, dispenseBatchId],
  );

  const invoiceById = useMemo(() => {
    const map = new Map<string, InvoiceRow>();
    for (const inv of invoiceList) {
      map.set(inv.id, inv);
    }
    return map;
  }, [invoiceList]);

  const dispensePreviewTotals = useMemo(() => {
    const unitPrice = selectedBatch ? Number(selectedBatch.unit_price) : 0;
    const gstPercent = selectedBatch ? Number(selectedBatch.gst_percent ?? 0) : 0;
    const rawQty = Number(dispenseQty);
    const qty = Number.isFinite(rawQty) && rawQty > 0 ? Math.trunc(rawQty) : 0;
    const rawDiscount = Number(dispenseDiscount);
    const discount = Number.isFinite(rawDiscount) && rawDiscount >= 0 ? rawDiscount : 0;
    const prelim = computeDispenseTotals({
      unitPrice,
      quantity: qty,
      gstPercent,
      discount,
      paidAmount: 0,
    });
    const rawPaid = Number(dispensePaid);
    const paidAmount = paidManuallyEdited
      ? Number.isFinite(rawPaid) && rawPaid >= 0
        ? rawPaid
        : 0
      : prelim.total;
    return computeDispenseTotals({
      unitPrice,
      quantity: qty,
      gstPercent,
      discount,
      paidAmount,
    });
  }, [dispenseDiscount, dispensePaid, dispenseQty, paidManuallyEdited, selectedBatch]);

  function openCreateBatchModal() {
    setEditingBatch(null);
    setBatchForm(createEmptyBatchForm());
    setBatchDialogOpen(true);
  }

  function openEditBatchModal(batch: PharmacyInventoryRow) {
    setEditingBatch(batch);
    setBatchForm(batchToFormState(batch));
    setBatchDialogOpen(true);
  }

  function syncDefaultPaid(nextBatchId: string, nextQtyStr: string, nextDiscountStr: string) {
    if (paidManuallyEdited) return;
    const batch = batches.find((b) => b.id === nextBatchId);
    if (!batch) {
      setDispensePaid("0");
      return;
    }
    const rawQty = Number(nextQtyStr);
    const qty = Number.isFinite(rawQty) && rawQty > 0 ? Math.trunc(rawQty) : 0;
    const rawDisc = Number(nextDiscountStr);
    const disc = Number.isFinite(rawDisc) && rawDisc >= 0 ? rawDisc : 0;
    const prelim = computeDispenseTotals({
      unitPrice: Number(batch.unit_price),
      quantity: qty,
      gstPercent: Number(batch.gst_percent ?? 0),
      discount: disc,
      paidAmount: 0,
    });
    setDispensePaid(String(prelim.total));
  }

  function openDispenseModal(preselectedBatchId?: string) {
    const fallbackBatchId =
      preselectedBatchId ?? (dispensableBatches[0] ? dispensableBatches[0].id : "");
    setDispensePatientId("");
    setDispenseAppointmentId("manual");
    setDispenseRxRef("");
    setDispenseBatchId(fallbackBatchId);
    setDispenseQty("1");
    setDispenseDiscount("0");
    setPaidManuallyEdited(false);
    setDispenseMode("cash");
    setDispenseNotes("");
    setPrintAfterDispense(false);

    const chosen = batches.find((b) => b.id === fallbackBatchId);
    if (chosen) {
      const prelim = computeDispenseTotals({
        unitPrice: Number(chosen.unit_price),
        quantity: 1,
        gstPercent: Number(chosen.gst_percent ?? 0),
        discount: 0,
        paidAmount: 0,
      });
      setDispensePaid(String(prelim.total));
    } else {
      setDispensePaid("0");
    }
    setDispenseDialogOpen(true);
  }

  const saveBatchMutation = useMutation({
    mutationFn: async () => {
      const validation = validateBatchInput(batchForm, batches, editingBatch?.id);
      if (!validation.valid) {
        throw new Error(validation.error);
      }

      if (editingBatch) {
        const { data, error } = await supabase
          .from("pharmacy_inventory")
          .update(validation.value)
          .eq("id", editingBatch.id)
          .select()
          .single();
        if (error || !data) throw new Error(error?.message ?? "Failed to update batch");
        await recordAudit({
          action: "pharmacy_batch.updated",
          entity: "pharmacy_inventory",
          entityId: data.id,
          metadata: {
            medicine_name: data.medicine_name,
            batch_number: data.batch_number,
            stock_quantity: data.stock_quantity,
            expiry_date: data.expiry_date,
          },
        });
        return { row: data, isEdit: true };
      }

      const { data: authData } = await supabase.auth.getUser();
      const { data, error } = await supabase
        .from("pharmacy_inventory")
        .insert({
          ...validation.value,
          created_by: authData.user?.id ?? null,
        })
        .select()
        .single();
      if (error || !data) throw new Error(error?.message ?? "Failed to add medicine batch");
      await recordAudit({
        action: "pharmacy_batch.created",
        entity: "pharmacy_inventory",
        entityId: data.id,
        metadata: {
          medicine_name: data.medicine_name,
          batch_number: data.batch_number,
          stock_quantity: data.stock_quantity,
          expiry_date: data.expiry_date,
        },
      });
      return { row: data, isEdit: false };
    },
    onSuccess: ({ row, isEdit }) => {
      toast.success(
        isEdit
          ? `Updated batch ${row.batch_number} (${row.medicine_name})`
          : `Added batch ${row.batch_number} (${row.medicine_name})`,
      );
      setBatchDialogOpen(false);
      setEditingBatch(null);
      void queryClient.invalidateQueries({ queryKey: ["pharmacy-inventory"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const dispenseMutation = useMutation({
    mutationFn: async () => {
      const qty = Number(dispenseQty);
      const discountVal = dispenseDiscount.trim() === "" ? 0 : Number(dispenseDiscount);
      const paidVal = paidManuallyEdited
        ? dispensePaid.trim() === ""
          ? 0
          : Number(dispensePaid)
        : dispensePreviewTotals.total;
      return dispenseMedicineAndSyncInvoice({
        patientId: dispensePatientId,
        inventoryId: dispenseBatchId,
        quantity: qty,
        appointmentId: dispenseAppointmentId === "manual" ? null : dispenseAppointmentId,
        prescriptionRef: dispenseRxRef,
        discount: discountVal,
        paidAmount: paidVal,
        paymentMode: dispenseMode,
        notes: dispenseNotes,
      });
    },
    onSuccess: (result) => {
      const changeSuffix =
        result.totals.changeDue > 0 ? ` · Change due: ${formatInr(result.totals.changeDue)}` : "";
      toast.success(
        `Dispensed ${result.dispense.quantity} × ${result.dispense.medicine_name} · Chitra Bill ${result.invoice.invoice_number}${changeSuffix}`,
      );
      if (printAfterDispense) {
        const patient = patientList.find((p) => p.id === result.dispense.patient_id);
        const printed = printChitraInvoiceReceipt(
          result.invoice,
          patient
            ? {
                full_name: patient.full_name,
                uhid: patient.uhid,
                ...(patient.phone ? { phone: patient.phone } : {}),
              }
            : undefined,
        );
        if (!printed) {
          toast.error("Popup blocked — allow popups to print receipt");
        }
      }
      setDispenseDialogOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["pharmacy-inventory"] });
      void queryClient.invalidateQueries({ queryKey: ["pharmacy-dispenses"] });
      void queryClient.invalidateQueries({ queryKey: ["invoices"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function renderExpiryBadge(expiryDate: string) {
    const status = classifyBatchExpiry(expiryDate, todayYmd);
    const daysLeft = getDaysUntilExpiry(expiryDate, todayYmd);

    if (status === "expired") {
      return (
        <Badge variant="destructive" className="gap-1 text-[10px]">
          <ShieldAlert className="size-3" />
          Expired {daysLeft !== null ? `(${Math.abs(daysLeft)}d ago)` : ""}
        </Badge>
      );
    }
    if (status === "expiring_soon") {
      return (
        <Badge
          variant="outline"
          className="gap-1 border-amber-500/40 bg-amber-500/15 text-[10px] text-amber-700 dark:text-amber-300"
        >
          <AlertTriangle className="size-3" />
          {daysLeft === 0 ? "Expires Today" : `Expiring in ${daysLeft}d`}
        </Badge>
      );
    }
    return (
      <Badge
        variant="outline"
        className="gap-1 border-emerald-500/40 bg-emerald-500/15 text-[10px] text-emerald-700 dark:text-emerald-300"
      >
        <CheckCircle2 className="size-3" />
        Valid
      </Badge>
    );
  }

  function handlePrintDispenseReceipt(dispense: PharmacyDispenseRow) {
    const matched = dispense.invoice_id ? invoiceById.get(dispense.invoice_id) : undefined;
    const fallbackInvoice = matched ?? {
      invoice_number: dispense.invoice_number ?? "CHITRA-PHARM",
      created_at: dispense.dispensed_at,
      payment_mode: "cash",
      status: "paid",
      items: [
        {
          description: `${dispense.medicine_name} (Batch ${dispense.batch_number}) x ${dispense.quantity}`,
          amount: Number(dispense.total_amount),
        },
      ],
      subtotal: Number(dispense.total_amount),
      discount: 0,
      tax: 0,
      total: Number(dispense.total_amount),
      paid_amount: Number(dispense.total_amount),
      notes: dispense.prescription_ref
        ? `Pharmacy Dispense (${dispense.prescription_ref})`
        : "Pharmacy Dispense",
      patients: dispense.patients ?? null,
    };
    const printed = printChitraInvoiceReceipt(
      fallbackInvoice,
      dispense.patients
        ? {
            full_name: dispense.patients.full_name,
            uhid: dispense.patients.uhid,
            ...(dispense.patients.phone ? { phone: dispense.patients.phone } : {}),
          }
        : undefined,
    );
    if (!printed) {
      toast.error("Popup blocked — allow popups to print receipt");
    }
  }

  return (
    <div>
      <PageHeader
        title="Pharmacy & Medicine Expiry Inventory"
        description="Batch-level stock control, 30-day expiry alerts, prescription-linked dispensing, and Chitra Bill Flow invoicing."
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              className="gap-2"
              onClick={() => openDispenseModal()}
            >
              <ClipboardList className="size-4" /> Dispense Medicine
            </Button>
            <Button type="button" className="gap-2" onClick={openCreateBatchModal}>
              <Plus className="size-4" /> Add Medicine Batch
            </Button>
          </div>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Total Active Batches"
          value={summary.activeBatches}
          hint={`${summary.totalUnits} total units across ${batches.length} batches`}
          icon={Package}
        />
        <StatCard
          label="Expiring Soon (≤30d)"
          value={summary.expiringSoon}
          hint="Prioritize FEFO dispensing"
          icon={AlertTriangle}
        />
        <StatCard
          label="Expired Batches"
          value={summary.expired}
          hint="Blocked from dispensing"
          icon={ShieldAlert}
        />
        <StatCard
          label="Low Stock Alerts"
          value={summary.lowStock}
          hint="At or below reorder level"
          icon={Pill}
        />
      </div>

      {(summary.expired > 0 || summary.expiringSoon > 0 || summary.lowStock > 0) && (
        <div className="neo-sm mb-6 flex flex-wrap items-center justify-between gap-3 border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs">
          <div className="flex items-center gap-2 font-medium text-amber-800 dark:text-amber-200">
            <AlertTriangle className="size-4 shrink-0" />
            <span>
              Inventory Alerts: {summary.expired} expired, {summary.expiringSoon} expiring within 30
              days, {summary.lowStock} low-stock batches.
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {summary.expired > 0 && (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                className="h-7 text-xs"
                onClick={() => {
                  setActiveTab("inventory");
                  setFilterKey("expired");
                }}
              >
                View Expired ({summary.expired})
              </Button>
            )}
            {summary.expiringSoon > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => {
                  setActiveTab("inventory");
                  setFilterKey("expiring_soon");
                }}
              >
                View Expiring Soon ({summary.expiringSoon})
              </Button>
            )}
            {summary.lowStock > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => {
                  setActiveTab("inventory");
                  setFilterKey("low_stock");
                }}
              >
                View Low Stock ({summary.lowStock})
              </Button>
            )}
          </div>
        </div>
      )}

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as "inventory" | "dispenses")}
        className="space-y-4"
      >
        <TabsList className="neo-inset h-auto p-1">
          <TabsTrigger value="inventory" className="gap-1.5 px-4 py-2">
            <Package className="size-4" />
            Batch Inventory ({batches.length})
          </TabsTrigger>
          <TabsTrigger value="dispenses" className="gap-1.5 px-4 py-2">
            <Receipt className="size-4" />
            Dispense History & Chitra Bills ({dispenses.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="inventory" className="space-y-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative w-full max-w-md">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                className="pl-9"
                placeholder="Search medicine, generic, batch #, manufacturer..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { key: "all", label: `All (${batches.length})` },
                  { key: "expiring_soon", label: `Expiring Soon (${summary.expiringSoon})` },
                  { key: "expired", label: `Expired (${summary.expired})` },
                  { key: "low_stock", label: `Low Stock (${summary.lowStock})` },
                  { key: "healthy", label: "Healthy" },
                ] as const
              ).map((chip) => (
                <Button
                  key={chip.key}
                  type="button"
                  size="sm"
                  variant={filterKey === chip.key ? "default" : "outline"}
                  className="h-8 text-xs"
                  onClick={() => setFilterKey(chip.key)}
                >
                  {chip.label}
                </Button>
              ))}
            </div>
          </div>

          {inventoryQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading pharmacy inventory…</p>
          ) : filteredBatches.length === 0 ? (
            <EmptyState
              title={batches.length === 0 ? "No medicine batches yet" : "No matching batches"}
              description={
                batches.length === 0
                  ? "Add your first medicine batch with batch number, expiry date, and unit price to start dispensing."
                  : "Try adjusting your search query or expiry/stock filter."
              }
            />
          ) : (
            <div className="neo overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Medicine & Generic</th>
                    <th className="px-4 py-3">Category / Mfr</th>
                    <th className="px-4 py-3">Batch #</th>
                    <th className="px-4 py-3">Expiry & Alert</th>
                    <th className="px-4 py-3">Stock / Reorder</th>
                    <th className="px-4 py-3">MRP / GST</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredBatches.map((batch) => {
                    const expiryStatus = classifyBatchExpiry(batch.expiry_date, todayYmd);
                    const qty = Number(batch.stock_quantity);
                    const reorder = Number(batch.reorder_level);
                    const low = isLowStock(qty, reorder);
                    const canDispense = expiryStatus !== "expired" && qty > 0;

                    return (
                      <tr key={batch.id} className="border-t border-border/60">
                        <td className="px-4 py-3">
                          <p className="font-medium">{batch.medicine_name}</p>
                          {batch.generic_name && (
                            <p className="text-xs text-muted-foreground">{batch.generic_name}</p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          <p>{batch.category || "Medicine"}</p>
                          <p>{batch.manufacturer || "—"}</p>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs font-semibold">
                          {batch.batch_number}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <span className="text-xs font-medium">
                              {formatDateDMY(batch.expiry_date)}
                            </span>
                            {renderExpiryBadge(batch.expiry_date)}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <span className="font-semibold">
                              {qty} units{" "}
                              <span className="text-xs font-normal text-muted-foreground">
                                / min {reorder}
                              </span>
                            </span>
                            {qty <= 0 ? (
                              <Badge variant="destructive" className="text-[10px]">
                                Out of Stock
                              </Badge>
                            ) : low ? (
                              <Badge
                                variant="outline"
                                className="border-orange-500/40 bg-orange-500/15 text-[10px] text-orange-700 dark:text-orange-300"
                              >
                                Low Stock
                              </Badge>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium">{formatInr(Number(batch.unit_price))}</p>
                          <p className="text-xs text-muted-foreground">
                            GST {Number(batch.gst_percent ?? 0)}%
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex justify-end gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="gap-1"
                              onClick={() => openEditBatchModal(batch)}
                            >
                              <Edit2 className="size-3.5" /> Edit / Restock
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              disabled={!canDispense}
                              title={
                                expiryStatus === "expired"
                                  ? "Expired batch cannot be dispensed"
                                  : qty <= 0
                                    ? "Out of stock"
                                    : "Dispense from this batch"
                              }
                              onClick={() => openDispenseModal(batch.id)}
                            >
                              Dispense
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="dispenses">
          {dispensesQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading dispense ledger…</p>
          ) : dispenses.length === 0 ? (
            <EmptyState
              title="No dispenses recorded yet"
              description="Dispense medicine against a patient and doctor prescription to decrement batch stock and generate a Chitra Bill."
            />
          ) : (
            <div className="neo overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Dispensed At</th>
                    <th className="px-4 py-3">Patient</th>
                    <th className="px-4 py-3">Medicine & Batch</th>
                    <th className="px-4 py-3">Qty × Rate</th>
                    <th className="px-4 py-3">Prescription Ref</th>
                    <th className="px-4 py-3">Chitra Bill & Total</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {dispenses.map((dispense) => {
                    const matchedInvoice = dispense.invoice_id
                      ? invoiceById.get(dispense.invoice_id)
                      : undefined;
                    return (
                      <tr key={dispense.id} className="border-t border-border/60">
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {formatDateTimeDMY(dispense.dispensed_at)}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium">{dispense.patients?.full_name ?? "Patient"}</p>
                          <p className="text-xs text-muted-foreground">
                            {dispense.patients?.uhid ?? "—"}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium">{dispense.medicine_name}</p>
                          <p className="font-mono text-xs text-muted-foreground">
                            Batch {dispense.batch_number}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span className="font-semibold">{dispense.quantity}</span> ×{" "}
                          {formatInr(Number(dispense.unit_price))}
                        </td>
                        <td className="max-w-xs px-4 py-3 text-xs text-muted-foreground">
                          {dispense.prescription_ref || "Direct Counter Sale"}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <span className="font-semibold">
                              {formatInr(Number(dispense.total_amount))}
                            </span>
                            <div className="flex flex-wrap items-center gap-1">
                              {dispense.invoice_number && (
                                <Badge variant="outline" className="text-[10px]">
                                  {dispense.invoice_number}
                                </Badge>
                              )}
                              {matchedInvoice && (
                                <Badge
                                  variant={
                                    matchedInvoice.status === "paid" ? "default" : "secondary"
                                  }
                                  className="text-[10px]"
                                >
                                  {matchedInvoice.status}
                                </Badge>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="gap-1"
                            onClick={() => handlePrintDispenseReceipt(dispense)}
                          >
                            <Printer className="size-3.5" /> Print Receipt
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Batch Create / Edit Dialog */}
      <Dialog open={batchDialogOpen} onOpenChange={setBatchDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {editingBatch
                ? `Edit / Restock Batch ${editingBatch.batch_number}`
                : "Add Medicine Batch"}
            </DialogTitle>
            <DialogDescription>
              Track batch-level stock, expiry date, reorder alert threshold, and unit MRP.
            </DialogDescription>
          </DialogHeader>
          <form
            id="pharmacy-batch-form"
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              saveBatchMutation.mutate();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="batch-medicine-name">Medicine Name *</Label>
                <Input
                  id="batch-medicine-name"
                  value={batchForm.medicine_name}
                  placeholder="PARACETAMOL 650MG"
                  onChange={(e) =>
                    setBatchForm((prev) => ({ ...prev, medicine_name: e.target.value }))
                  }
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="batch-generic-name">Generic / Salt Name</Label>
                <Input
                  id="batch-generic-name"
                  value={batchForm.generic_name}
                  placeholder="ACETAMINOPHEN"
                  onChange={(e) =>
                    setBatchForm((prev) => ({ ...prev, generic_name: e.target.value }))
                  }
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Category</Label>
                <Select
                  value={batchForm.category}
                  onValueChange={(val) => setBatchForm((prev) => ({ ...prev, category: val }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MEDICINE_CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat}>
                        {cat}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="batch-manufacturer">Manufacturer</Label>
                <Input
                  id="batch-manufacturer"
                  value={batchForm.manufacturer}
                  placeholder="CIPLA / SUN PHARMA"
                  onChange={(e) =>
                    setBatchForm((prev) => ({ ...prev, manufacturer: e.target.value }))
                  }
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="batch-number">Batch Number *</Label>
                <Input
                  id="batch-number"
                  value={batchForm.batch_number}
                  placeholder="PCM-2026-A"
                  onChange={(e) =>
                    setBatchForm((prev) => ({ ...prev, batch_number: e.target.value }))
                  }
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="batch-expiry-date">Expiry Date *</Label>
                <Input
                  id="batch-expiry-date"
                  type="date"
                  value={batchForm.expiry_date}
                  onChange={(e) =>
                    setBatchForm((prev) => ({ ...prev, expiry_date: e.target.value }))
                  }
                  required
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor="batch-stock-qty">Stock Qty *</Label>
                <Input
                  id="batch-stock-qty"
                  type="number"
                  min="0"
                  step="1"
                  value={batchForm.stock_quantity}
                  onChange={(e) =>
                    setBatchForm((prev) => ({ ...prev, stock_quantity: e.target.value }))
                  }
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="batch-reorder-level">Reorder Level</Label>
                <Input
                  id="batch-reorder-level"
                  type="number"
                  min="0"
                  step="1"
                  value={batchForm.reorder_level}
                  onChange={(e) =>
                    setBatchForm((prev) => ({ ...prev, reorder_level: e.target.value }))
                  }
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="batch-unit-price">Unit MRP (INR) *</Label>
                <Input
                  id="batch-unit-price"
                  type="number"
                  min="0"
                  step="0.01"
                  value={batchForm.unit_price}
                  onChange={(e) =>
                    setBatchForm((prev) => ({ ...prev, unit_price: e.target.value }))
                  }
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="batch-gst-percent">GST (%)</Label>
                <Input
                  id="batch-gst-percent"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={batchForm.gst_percent}
                  onChange={(e) =>
                    setBatchForm((prev) => ({ ...prev, gst_percent: e.target.value }))
                  }
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="batch-notes">Storage / Rack Notes</Label>
              <Textarea
                id="batch-notes"
                rows={2}
                value={batchForm.notes}
                placeholder="Shelf A-04, store below 25°C"
                onChange={(e) => setBatchForm((prev) => ({ ...prev, notes: e.target.value }))}
              />
            </div>
          </form>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setBatchDialogOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="pharmacy-batch-form" disabled={saveBatchMutation.isPending}>
              {editingBatch ? "Save Batch Changes" : "Add Batch"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Prescription-Linked Dispense Dialog */}
      <Dialog open={dispenseDialogOpen} onOpenChange={setDispenseDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Dispense Medicine & Sync Chitra Bill</DialogTitle>
            <DialogDescription>
              Link a doctor prescription, decrement non-expired batch stock atomically, and generate
              a synced Chitra Bill invoice.
            </DialogDescription>
          </DialogHeader>
          <form
            id="pharmacy-dispense-form"
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              dispenseMutation.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label>Patient *</Label>
              <Select
                value={dispensePatientId}
                onValueChange={(val) => {
                  setDispensePatientId(val);
                  // Link the patient's latest OPD prescription by default so the
                  // pharmacist sees what the doctor wrote; "manual" stays available.
                  const latest = latestPrescriptionFor(appointmentList, val);
                  setDispenseAppointmentId(latest ? latest.id : "manual");
                  setDispenseRxRef(latest ? prescriptionRefLabel(latest) : "");
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select registered patient" />
                </SelectTrigger>
                <SelectContent>
                  {patientList.map((patient) => (
                    <SelectItem key={patient.id} value={patient.id}>
                      {patient.full_name} · {patient.uhid}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Doctor Prescription Link (OPD)</Label>
              <Select
                value={dispenseAppointmentId}
                onValueChange={(val) => {
                  // Radix's hidden native <select> can emit "" when the value and
                  // its option appear in the same render; ignore it so the default
                  // linked prescription is not cleared.
                  if (!val) return;
                  setDispenseAppointmentId(val);
                  if (val === "manual") {
                    setDispenseRxRef("");
                    return;
                  }
                  const appt = patientPrescriptions.find((a) => a.id === val);
                  if (appt) setDispenseRxRef(prescriptionRefLabel(appt));
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="manual">Direct / Manual Prescription Reference</SelectItem>
                  {patientPrescriptions.map((appt) => (
                    <SelectItem key={appt.id} value={appt.id}>
                      {appt.doctor_name || "OPD Doctor"} · {formatDateDMY(appt.scheduled_at)}
                      {appt.token_number ? ` · #${appt.token_number}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {selectedPrescriptionAppt?.prescription && (
              <div className="neo-inset space-y-2 p-3 text-xs">
                <p className="font-semibold text-primary">
                  Doctor Prescription ({selectedPrescriptionAppt.doctor_name || "OPD"})
                </p>
                <pre className="whitespace-pre-wrap font-sans text-xs text-foreground">
                  {selectedPrescriptionAppt.prescription}
                </pre>
                {suggestedBatches.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <p className="text-[11px] font-medium text-muted-foreground">
                      Suggested In-Stock Batches (FEFO):
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {suggestedBatches.slice(0, 4).map((suggested) => (
                        <Button
                          key={suggested.id}
                          type="button"
                          size="sm"
                          variant={dispenseBatchId === suggested.id ? "default" : "outline"}
                          className="h-7 text-[11px]"
                          onClick={() => {
                            setDispenseBatchId(suggested.id);
                            syncDefaultPaid(suggested.id, dispenseQty, dispenseDiscount);
                          }}
                        >
                          {suggested.medicine_name} · {suggested.batch_number} (
                          {suggested.stock_quantity} left)
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="dispense-rx-ref">Prescription Reference</Label>
              <Input
                id="dispense-rx-ref"
                value={dispenseRxRef}
                placeholder="Dr. Sushil Pandey · OPD Rx #104"
                onChange={(e) => setDispenseRxRef(e.target.value)}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
              <div className="space-y-1.5">
                <Label>Medicine Batch (Non-Expired FEFO) *</Label>
                <Select
                  value={dispenseBatchId}
                  onValueChange={(val) => {
                    setDispenseBatchId(val);
                    syncDefaultPaid(val, dispenseQty, dispenseDiscount);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select active medicine batch" />
                  </SelectTrigger>
                  <SelectContent>
                    {dispensableBatches.map((batch) => (
                      <SelectItem key={batch.id} value={batch.id}>
                        {batch.medicine_name} · {batch.batch_number} · Exp{" "}
                        {formatDateDMY(batch.expiry_date)} · {batch.stock_quantity} left ·{" "}
                        {formatInr(Number(batch.unit_price))}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="dispense-qty">Quantity *</Label>
                <Input
                  id="dispense-qty"
                  type="number"
                  min="1"
                  max={selectedBatch ? String(selectedBatch.stock_quantity) : undefined}
                  step="1"
                  value={dispenseQty}
                  onChange={(e) => {
                    setDispenseQty(e.target.value);
                    syncDefaultPaid(dispenseBatchId, e.target.value, dispenseDiscount);
                  }}
                  required
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="dispense-discount">Discount (INR)</Label>
                <Input
                  id="dispense-discount"
                  type="number"
                  min="0"
                  step="0.01"
                  value={dispenseDiscount}
                  onChange={(e) => {
                    setDispenseDiscount(e.target.value);
                    syncDefaultPaid(dispenseBatchId, dispenseQty, e.target.value);
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="dispense-paid">Paid Now (INR)</Label>
                <Input
                  id="dispense-paid"
                  type="number"
                  min="0"
                  step="0.01"
                  value={dispensePaid}
                  onChange={(e) => {
                    setPaidManuallyEdited(true);
                    setDispensePaid(e.target.value);
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Payment Mode</Label>
                <Select value={dispenseMode} onValueChange={setDispenseMode}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_MODES.map((mode) => (
                      <SelectItem key={mode} value={mode}>
                        {mode.toUpperCase()}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="neo-inset space-y-1 p-3 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span>{formatInr(dispensePreviewTotals.subtotal)}</span>
              </div>
              {dispensePreviewTotals.tax > 0 && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    GST ({Number(selectedBatch?.gst_percent ?? 0)}%)
                  </span>
                  <span>+ {formatInr(dispensePreviewTotals.tax)}</span>
                </div>
              )}
              {dispensePreviewTotals.discount > 0 && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Discount</span>
                  <span>- {formatInr(dispensePreviewTotals.discount)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-border/60 pt-1 text-sm font-semibold">
                <span>Net Chitra Bill Payable</span>
                <span>{formatInr(dispensePreviewTotals.total)}</span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>
                  Status:{" "}
                  <b className="uppercase text-foreground">{dispensePreviewTotals.status}</b>
                </span>
                <span>Balance Due: {formatInr(dispensePreviewTotals.balance)}</span>
              </div>
              {dispensePreviewTotals.changeDue > 0 && (
                <div className="flex justify-between font-medium text-emerald-700 dark:text-emerald-300">
                  <span>Change Due (Tendered Overpayment)</span>
                  <span>{formatInr(dispensePreviewTotals.changeDue)}</span>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="dispense-notes">Dispensing Notes</Label>
              <Input
                id="dispense-notes"
                value={dispenseNotes}
                placeholder="1-0-1 after meals, counselled patient"
                onChange={(e) => setDispenseNotes(e.target.value)}
              />
            </div>

            <div className="flex items-center gap-2 rounded-xl bg-muted/40 p-3">
              <Checkbox
                id="dispense-print-receipt"
                checked={printAfterDispense}
                onCheckedChange={(checked) => setPrintAfterDispense(checked === true)}
              />
              <Label htmlFor="dispense-print-receipt" className="text-xs font-normal">
                Print Chitra Bill receipt immediately after dispensing
              </Label>
            </div>
          </form>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDispenseDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="pharmacy-dispense-form"
              disabled={dispenseMutation.isPending || dispensableBatches.length === 0}
            >
              Dispense & Sync Chitra Bill
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
