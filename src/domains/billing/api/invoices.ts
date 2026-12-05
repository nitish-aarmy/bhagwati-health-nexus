// Billing domain data access (BILL-1). Screens call these functions instead of
// writing invoices / payment_transactions themselves:
// - cloud: one Postgres transaction (public.billing_create_invoice /
//   public.billing_settle_invoice, migration 20261205100000_atomic_billing.sql);
// - offline: the local-engine twins, persisted with a single save.
import {
  createLocalBillingInvoice,
  getSupabaseConnectionConfig,
  settleLocalBillingInvoice,
  supabase,
  type LocalBillingResult,
} from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type InvoiceRow = Database["public"]["Tables"]["invoices"]["Row"];

export type ChitraBillInput = {
  patientId: string;
  items: Array<{ description: string; amount: number }>;
  discount: number;
  paidAmount: number;
  paymentMode: string;
};

function unwrapLocal(result: LocalBillingResult): InvoiceRow {
  if (!result.ok) throw new Error(result.error);
  return result.invoice as unknown as InvoiceRow;
}

/** Creates the invoice and (when something was received) its payment, atomically. */
export async function createChitraBill(input: ChitraBillInput): Promise<InvoiceRow> {
  if (getSupabaseConnectionConfig().mode === "cloud") {
    const { data, error } = await supabase.rpc("billing_create_invoice", {
      _patient_id: input.patientId,
      _items: input.items,
      _discount: input.discount,
      _paid_amount: input.paidAmount,
      _payment_mode: input.paymentMode,
    });
    if (error) throw new Error(error.message);
    return data as unknown as InvoiceRow;
  }
  return unwrapLocal(createLocalBillingInvoice(input));
}

/** Marks an invoice fully paid and records the remaining balance as a cash payment, atomically. */
export async function settleInvoice(invoiceId: string): Promise<InvoiceRow> {
  if (getSupabaseConnectionConfig().mode === "cloud") {
    const { data, error } = await supabase.rpc("billing_settle_invoice", {
      _invoice_id: invoiceId,
    });
    if (error) throw new Error(error.message);
    return data as unknown as InvoiceRow;
  }
  return unwrapLocal(settleLocalBillingInvoice(invoiceId));
}
