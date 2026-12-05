import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSupabaseCloudOverride,
  configureSupabaseCloud,
  readLocalDbSnapshot,
} from "@/integrations/supabase/client";
import { createChitraBill, settleInvoice } from "@/domains/billing/api/invoices";
import { DEMO_ADMIN, DEMO_PATIENT, resetLocalDbWithDemoAccounts } from "@/test/demo-accounts";
import { looseSupabase as supabase } from "@/test/loose-supabase";

type Snap = { tables: Record<string, Record<string, unknown>[]> };
const snap = () => JSON.parse(readLocalDbSnapshot()) as Snap;

async function newPatient(): Promise<string> {
  const { data, error } = await supabase
    .from("patients")
    .insert({ full_name: "Bill Test Patient", phone: "9811111111" })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
}

// BILL-1: offline twin of public.billing_create_invoice / billing_settle_invoice.
describe("atomic billing (offline engine)", () => {
  beforeEach(async () => {
    clearSupabaseCloudOverride();
    window.localStorage.clear();
    resetLocalDbWithDemoAccounts();
    await supabase.auth.signInWithPassword(DEMO_ADMIN);
  });

  it("creates invoice + initial payment + audit together, dropping blank/zero lines", async () => {
    const patientId = await newPatient();
    const invoice = await createChitraBill({
      patientId,
      items: [
        { description: " OPD Consultation Fee ", amount: 300 },
        { description: "", amount: 50 },
        { description: "CBC", amount: 450 },
      ],
      discount: 50,
      paidAmount: 500,
      paymentMode: "upi",
    });
    expect(invoice.invoice_number).toMatch(/^INV-/);
    expect(Number(invoice.subtotal)).toBe(750);
    expect(Number(invoice.total)).toBe(700);
    expect(invoice.status).toBe("partial");
    const db = snap();
    const payments = db.tables["payment_transactions"]!.filter(
      (p) => p["invoice_id"] === invoice.id,
    );
    expect(payments).toHaveLength(1);
    expect(payments[0]!).toMatchObject({
      amount: 500,
      balance_after: 200,
      payment_mode: "upi",
      notes: "Initial payment at Chitra Bill creation",
    });
    const audit = db.tables["audit_logs"]!.filter((a) => a["entity_id"] === invoice.id);
    expect(audit.map((a) => a["action"])).toEqual(["invoice.created"]);
    expect(audit[0]!["metadata"]).toEqual({ total: 700, paid: 500, itemCount: 2 });
  });

  it("writes no payment row when nothing was received", async () => {
    const patientId = await newPatient();
    const invoice = await createChitraBill({
      patientId,
      items: [{ description: "OPD", amount: 300 }],
      discount: 0,
      paidAmount: 0,
      paymentMode: "cash",
    });
    expect(invoice.status).toBe("unpaid");
    expect(
      snap().tables["payment_transactions"]!.filter((p) => p["invoice_id"] === invoice.id),
    ).toHaveLength(0);
  });

  it("rejects invalid bills without writing anything", async () => {
    const patientId = await newPatient();
    const before = snap().tables["invoices"]!.length;
    await expect(
      createChitraBill({
        patientId,
        items: [{ description: " ", amount: 100 }],
        discount: 0,
        paidAmount: 0,
        paymentMode: "cash",
      }),
    ).rejects.toThrow("Add at least one bill item with an amount greater than zero");
    await expect(
      createChitraBill({
        patientId,
        items: [{ description: "OPD", amount: 100 }],
        discount: 0,
        paidAmount: 0,
        paymentMode: "bitcoin",
      }),
    ).rejects.toThrow("Unsupported payment mode");
    await expect(
      createChitraBill({
        patientId: "no-such-patient",
        items: [{ description: "OPD", amount: 100 }],
        discount: 0,
        paidAmount: 0,
        paymentMode: "cash",
      }),
    ).rejects.toThrow("Patient not found");
    expect(snap().tables["invoices"]!.length).toBe(before);
  });

  it("settles the remaining balance once as a cash payment", async () => {
    const patientId = await newPatient();
    const invoice = await createChitraBill({
      patientId,
      items: [{ description: "Ward", amount: 1000 }],
      discount: 0,
      paidAmount: 400,
      paymentMode: "card",
    });
    const settled = await settleInvoice(invoice.id);
    expect(settled.status).toBe("paid");
    expect(Number(settled.paid_amount)).toBe(1000);
    await settleInvoice(invoice.id); // second click: no extra payment
    const payments = snap().tables["payment_transactions"]!.filter(
      (p) => p["invoice_id"] === invoice.id,
    );
    expect(payments.map((p) => p["amount"])).toEqual([400, 600]);
    expect(payments[1]!).toMatchObject({ payment_mode: "cash", balance_after: 0 });
    await expect(settleInvoice("missing-invoice")).rejects.toThrow("Invoice not found");
  });

  it("refuses roles without the billing module", async () => {
    await supabase.auth.signOut();
    await supabase.auth.signInWithPassword(DEMO_PATIENT);
    await expect(
      createChitraBill({
        patientId: "any",
        items: [{ description: "OPD", amount: 100 }],
        discount: 0,
        paidAmount: 0,
        paymentMode: "cash",
      }),
    ).rejects.toThrow("Not allowed to create bills");
    await expect(settleInvoice("any")).rejects.toThrow("Not allowed to record payments");
  });
});

describe("atomic billing (cloud mode)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearSupabaseCloudOverride();
  });

  it("creates and settles with ONE rpc call each, no direct table writes", async () => {
    configureSupabaseCloud({
      mode: "cloud",
      url: "https://unit-test-project.supabase.co",
      anonKey: "sb_publishable_unit_test",
    });
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        calls.push({
          url,
          method: init?.method ?? "GET",
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        return new Response(
          JSON.stringify({ id: "i1", invoice_number: "INV-2026-00001", status: "paid" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    const created = await createChitraBill({
      patientId: "p1",
      items: [{ description: "OPD", amount: 300 }],
      discount: 0,
      paidAmount: 300,
      paymentMode: "cash",
    });
    expect(created.invoice_number).toBe("INV-2026-00001");
    await settleInvoice("i1");
    const writes = calls.filter((c) => c.method !== "GET");
    expect(writes.map((c) => new URL(c.url).pathname)).toEqual([
      "/rest/v1/rpc/billing_create_invoice",
      "/rest/v1/rpc/billing_settle_invoice",
    ]);
    expect(writes[0]!.body).toEqual({
      _patient_id: "p1",
      _items: [{ description: "OPD", amount: 300 }],
      _discount: 0,
      _paid_amount: 300,
      _payment_mode: "cash",
    });
    expect(writes[1]!.body).toEqual({ _invoice_id: "i1" });
  });
});
