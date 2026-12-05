import { getSupabaseConnectionConfig, supabase } from "@/integrations/supabase/client";
import { recordAudit } from "@/lib/audit";
import { type InvoiceLineItem } from "@/lib/print-documents";
import { formatDateDMY } from "@/lib/utils";

import {
  DispenseTotals,
  InvoiceRow,
  PharmacyDispenseRow,
  PharmacyInventoryRow,
  assertFiniteNonNegative,
  classifyBatchExpiry,
  computeDispenseTotals,
  parseNumericInput,
} from "../lib/pharmacy";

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
