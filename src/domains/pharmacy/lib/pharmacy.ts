import type { Database } from "@/integrations/supabase/types";

export type PrescriptionAppt = {
  id: string;
  patient_id: string;
  scheduled_at: string;
  prescription?: string | null;
  doctor_name?: string | null;
  token_number?: number | null;
};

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

export function latestPrescriptionFor<T extends PrescriptionAppt>(
  appointments: T[],
  patientId: string,
): T | null {
  return prescriptionsFor(appointments, patientId)[0] ?? null;
}

export function prescriptionRefLabel(appt: PrescriptionAppt): string {
  const docLabel = appt.doctor_name || "OPD Doctor";
  const tokenLabel = appt.token_number ? ` (Token #${appt.token_number})` : "";
  const firstLine = (appt.prescription ?? "").split("\n")[0]?.trim() ?? "";
  return `${docLabel}${tokenLabel}${firstLine ? ` — ${firstLine}` : ""}`;
}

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

export const RX_STOP_WORDS = new Set([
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

export function round2(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function formatInr(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

export function getLocalTodayYmd(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function parseYmdToUtcDays(ymd: string): number | null {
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

export function normalizeExpiryDateToYmd(expiryDate: string): string | null {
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

export function resolveReferenceYmd(referenceDate?: Date | string): string {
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

export const getExpiryStatus = classifyBatchExpiry;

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

export function parseNumericInput(raw: unknown): number {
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

export function normalizeBatchKeyPart(value: string): string {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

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

export function assertFiniteNonNegative(value: unknown, label: string): number {
  const num = parseNumericInput(value);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`${label} must be a finite non-negative number`);
  }
  return num;
}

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
