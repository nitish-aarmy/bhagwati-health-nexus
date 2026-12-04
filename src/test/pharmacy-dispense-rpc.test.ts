import { afterEach, describe, expect, it, vi } from "vitest";
import { clearSupabaseCloudOverride, configureSupabaseCloud } from "@/integrations/supabase/client";
import { dispenseMedicineAndSyncInvoice } from "@/routes/_authenticated/pharmacy";

// DATA-2: in cloud mode the dispense is ONE call to public.pharmacy_dispense();
// no separate table writes (which could leave partial state) are made.
describe("pharmacy dispense in cloud mode", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearSupabaseCloudOverride();
  });

  it("calls the atomic RPC once and maps its result", async () => {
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
          JSON.stringify({
            dispense: { id: "d1", quantity: 2, medicine_name: "Paracetamol", patient_id: "p1" },
            invoice: { id: "i1", invoice_number: "INV-2026-00001" },
            batch: { id: "b1", stock_quantity: 8 },
            totals: {
              subtotal: "40.00",
              tax: "0",
              discount: "0",
              total: "40.00",
              paid: "40.00",
              balance: "0",
              changeDue: "10.00",
              status: "paid",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );

    const result = await dispenseMedicineAndSyncInvoice({
      patientId: "p1",
      inventoryId: "b1",
      quantity: 2,
      appointmentId: "manual-not-used",
      prescriptionRef: "  Dr. X  ",
      paidAmount: 50,
      paymentMode: "upi",
    });

    const writes = calls.filter((c) => c.method !== "GET");
    expect(writes).toHaveLength(1);
    expect(writes[0]!.url).toMatch(/\/rest\/v1\/rpc\/pharmacy_dispense$/);
    expect(writes[0]!.body).toMatchObject({
      _patient_id: "p1",
      _inventory_id: "b1",
      _quantity: 2,
      _prescription_ref: "Dr. X",
      _paid_amount: 50,
      _payment_mode: "upi",
      _discount: 0,
    });
    expect(
      calls.some((c) =>
        /\/rest\/v1\/(invoices|pharmacy_dispenses|payment_transactions)/.test(c.url),
      ),
    ).toBe(false);
    expect(result.totals.total).toBe(40);
    expect(result.changeDue).toBe(10);
    expect(result.invoice.invoice_number).toBe("INV-2026-00001");
  });

  it("surfaces database errors (e.g. insufficient stock) without partial writes", async () => {
    configureSupabaseCloud({
      mode: "cloud",
      url: "https://unit-test-project.supabase.co",
      anonKey: "sb_publishable_unit_test",
    });
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            code: "22023",
            message: "Insufficient stock for X (Batch B): 1 available, 5 requested",
          }),
          { status: 400, headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      dispenseMedicineAndSyncInvoice({ patientId: "p1", inventoryId: "b1", quantity: 5 }),
    ).rejects.toThrow(/Insufficient stock/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
