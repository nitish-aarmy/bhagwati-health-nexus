import { resetLocalDbWithDemoAccounts } from "@/test/demo-accounts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearSupabaseCloudOverride, DB_KEY, resetLocalDb } from "@/integrations/supabase/client";
import { looseSupabase as supabase } from "@/test/loose-supabase";
import { printChitraInvoiceReceipt } from "@/lib/print-documents";
import { invoicesQuery, pharmacyDispensesQuery, pharmacyInventoryQuery } from "@/lib/queries";
import { canAccess } from "@/lib/roles";
import {
  classifyBatchExpiry,
  computeDispenseTotals,
  dispenseMedicineAndSyncInvoice,
  findMatchingBatchesForPrescription,
  getDaysUntilExpiry,
  getExpiryStatus,
  getLocalTodayYmd,
  isLowStock,
  PharmacyPage,
  validateBatchInput,
  type PharmacyInventoryRow,
} from "@/routes/_authenticated/pharmacy";

const ORIGINAL_USER_AGENT = navigator.userAgent;

function setMockUserAgent(value: string) {
  Object.defineProperty(navigator, "userAgent", {
    value,
    configurable: true,
  });
}

function addDaysYmd(baseYmd: string, offsetDays: number): string {
  const [yearStr, monthStr, dayStr] = baseYmd.split("-");
  const date = new Date(
    Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr) + offsetDays),
  );
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

describe("Sprint 2 M3: Pharmacy & Medicine Expiry Inventory Module (US-202)", () => {
  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true;
    clearSupabaseCloudOverride();
    resetLocalDbWithDemoAccounts();
    setMockUserAgent(ORIGINAL_USER_AGENT);
  });

  afterEach(() => {
    setMockUserAgent(ORIGINAL_USER_AGENT);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearSupabaseCloudOverride();
    resetLocalDbWithDemoAccounts();
  });

  it("supports batch stock CRUD, restock updates, and strict batch input validation", async () => {
    const { data: created, error: createErr } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Paracetamol 650mg",
        generic_name: "Acetaminophen",
        category: "Tablet",
        manufacturer: "Cipla",
        batch_number: "PCM-2026-A",
        expiry_date: "2027-06-30",
        stock_quantity: 100,
        unit_price: 2.5,
      })
      .select()
      .single();

    expect(createErr).toBeNull();
    expect(created!.medicine_name).toBe("Paracetamol 650mg");
    expect(created!.stock_quantity).toBe(100);
    expect(created!.reorder_level).toBe(10);
    expect(created!.gst_percent).toBe(0);

    const { data: updated, error: updateErr } = await supabase
      .from("pharmacy_inventory")
      .update({ stock_quantity: 145, unit_price: 2.75 })
      .eq("id", created!.id)
      .select()
      .single();

    expect(updateErr).toBeNull();
    expect(updated!.stock_quantity).toBe(145);
    expect(updated!.unit_price).toBe(2.75);

    const existing = [updated as PharmacyInventoryRow];

    // Rejects duplicate (medicine_name, batch_number) case-insensitively on create
    const dupRes = validateBatchInput(
      {
        medicine_name: "  paracetamol 650mg ",
        batch_number: "pcm-2026-a",
        expiry_date: "2027-06-30",
        stock_quantity: 20,
        reorder_level: 10,
        unit_price: 2.5,
      },
      existing,
    );
    expect(dupRes.valid).toBe(false);

    // Allows editing the same batch id
    const editSelfRes = validateBatchInput(
      {
        medicine_name: "Paracetamol 650mg",
        batch_number: "PCM-2026-A",
        expiry_date: "2027-06-30",
        stock_quantity: 160,
        reorder_level: 15,
        unit_price: 2.75,
        gst_percent: 5,
      },
      existing,
      created!.id,
    );
    expect(editSelfRes.valid).toBe(true);

    // Rejects empty medicine name, empty batch, invalid calendar date, negative stock, invalid GST
    expect(
      validateBatchInput(
        {
          medicine_name: " ",
          batch_number: "B-1",
          expiry_date: "2027-01-01",
          stock_quantity: 10,
          reorder_level: 5,
          unit_price: 10,
        },
        [],
      ).valid,
    ).toBe(false);

    expect(
      validateBatchInput(
        {
          medicine_name: "Amoxicillin",
          batch_number: "",
          expiry_date: "2027-01-01",
          stock_quantity: 10,
          reorder_level: 5,
          unit_price: 10,
        },
        [],
      ).valid,
    ).toBe(false);

    expect(
      validateBatchInput(
        {
          medicine_name: "Amoxicillin",
          batch_number: "AMX-1",
          expiry_date: "2026-02-30",
          stock_quantity: 10,
          reorder_level: 5,
          unit_price: 10,
        },
        [],
      ).valid,
    ).toBe(false);

    expect(
      validateBatchInput(
        {
          medicine_name: "Amoxicillin",
          batch_number: "AMX-1",
          expiry_date: "2027-01-01",
          stock_quantity: -1,
          reorder_level: 5,
          unit_price: 10,
        },
        [],
      ).valid,
    ).toBe(false);

    expect(
      validateBatchInput(
        {
          medicine_name: "Amoxicillin",
          batch_number: "AMX-1",
          expiry_date: "2027-01-01",
          stock_quantity: 10,
          reorder_level: 5,
          unit_price: 10,
          gst_percent: 120,
        },
        [],
      ).valid,
    ).toBe(false);
  });

  it("detects expiry alert boundaries and low-stock thresholds deterministically", () => {
    const refDate = "2026-11-27";
    expect(classifyBatchExpiry("2026-11-26", refDate)).toBe("expired");
    expect(classifyBatchExpiry("2026-11-27", refDate)).toBe("expiring_soon");
    expect(classifyBatchExpiry("2026-12-27", refDate)).toBe("expiring_soon");
    expect(classifyBatchExpiry("2026-12-28", refDate)).toBe("valid");
    expect(getExpiryStatus("2026-12-27", refDate)).toBe("expiring_soon");

    // Local YYYY-MM-DD formatting avoids UTC off-by-one
    const localDate = new Date(2026, 10, 27, 0, 15, 0);
    expect(getLocalTodayYmd(localDate)).toBe("2026-11-27");

    // Low-stock threshold checks
    expect(isLowStock(0, 10)).toBe(true);
    expect(isLowStock(10, 10)).toBe(true);
    expect(isLowStock(11, 10)).toBe(false);

    // Dispense totals calculation
    const zeroGstTotals = computeDispenseTotals({
      unitPrice: 12.5,
      quantity: 4,
      gstPercent: 0,
      discount: 5,
      paidAmount: 45,
    });
    expect(zeroGstTotals).toEqual({
      subtotal: 50,
      tax: 0,
      discount: 5,
      total: 45,
      paid: 45,
      balance: 0,
      changeDue: 0,
      status: "paid",
    });

    const gstPartialTotals = computeDispenseTotals({
      unitPrice: 100,
      quantity: 2,
      gstPercent: 12,
      discount: 24,
      paidAmount: 100,
    });
    expect(gstPartialTotals).toEqual({
      subtotal: 200,
      tax: 24,
      discount: 24,
      total: 200,
      paid: 100,
      balance: 100,
      changeDue: 0,
      status: "partial",
    });
  });

  it("dispenses against a doctor prescription, decrements stock, syncs Chitra Bill & audit logs, and guards invalid/expired batches", async () => {
    const signInRes = await supabase.auth.signInWithPassword({
      email: "admin@bhagwati.local",
      password: "Admin#Unit-2026",
    });
    expect(signInRes.error).toBeNull();

    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Rohan Verma", phone: "9876543219", gender: "male" })
      .select()
      .single();

    const { data: appointment } = await supabase
      .from("appointments")
      .insert({
        patient_id: patient!.id,
        doctor_name: "Dr. Sushil Pandey",
        department: "General Medicine",
        diagnosis: "Acute Febrile Illness",
        prescription:
          "1. TAB PARACETAMOL 650MG — 1-1-1 AFTER MEAL x 5 DAYS\n2. CAP PANTOPRAZOLE 40MG — 1-0-0 EMPTY STOMACH",
        status: "completed",
      })
      .select()
      .single();

    const today = getLocalTodayYmd();
    const { data: activeBatch } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Paracetamol 650mg",
        generic_name: "Acetaminophen",
        batch_number: "PCM-LIVE-1",
        expiry_date: addDaysYmd(today, 90),
        stock_quantity: 50,
        reorder_level: 10,
        unit_price: 5,
        gst_percent: 0,
      })
      .select()
      .single();

    const { data: expiredBatch } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Pantoprazole 40mg",
        batch_number: "PAN-EXP-1",
        expiry_date: addDaysYmd(today, -2),
        stock_quantity: 40,
        reorder_level: 10,
        unit_price: 8,
      })
      .select()
      .single();

    // Prescription matcher suggests active non-expired Paracetamol and ignores expired Pantoprazole
    const matches = findMatchingBatchesForPrescription(
      appointment!.prescription,
      [activeBatch as PharmacyInventoryRow, expiredBatch as PharmacyInventoryRow],
      today,
    );
    expect(matches.map((m) => m.id)).toEqual([activeBatch!.id]);

    // Guards against expired batch
    await expect(
      dispenseMedicineAndSyncInvoice({
        patientId: patient!.id,
        inventoryId: expiredBatch!.id,
        quantity: 2,
        appointmentId: appointment!.id,
        prescriptionRef: "Dr. Sushil Pandey",
      }),
    ).rejects.toThrow(/expired/i);

    // Guards against quantity <= 0 and quantity > stock_quantity
    await expect(
      dispenseMedicineAndSyncInvoice({
        patientId: patient!.id,
        inventoryId: activeBatch!.id,
        quantity: 0,
      }),
    ).rejects.toThrow(/greater than zero/i);

    await expect(
      dispenseMedicineAndSyncInvoice({
        patientId: patient!.id,
        inventoryId: activeBatch!.id,
        quantity: 51,
      }),
    ).rejects.toThrow(/insufficient stock/i);

    // Stock remains untouched after rejected dispenses
    const { data: unchangedBatch } = await supabase
      .from("pharmacy_inventory")
      .select("*")
      .eq("id", activeBatch!.id)
      .single();
    expect(unchangedBatch!.stock_quantity).toBe(50);

    // Valid prescription-linked dispense
    const result = await dispenseMedicineAndSyncInvoice({
      patientId: patient!.id,
      inventoryId: activeBatch!.id,
      quantity: 10,
      appointmentId: appointment!.id,
      prescriptionRef: "Dr. Sushil Pandey · TAB PARACETAMOL 650MG",
      discount: 5,
      paidAmount: 45,
      paymentMode: "upi",
      notes: "Counselled for post-meal intake",
    });

    expect(result.batch.stock_quantity).toBe(40);
    expect(result.dispense.appointment_id).toBe(appointment!.id);
    expect(result.dispense.invoice_id).toBe(result.invoice.id);
    expect(result.dispense.invoice_number).toBe(result.invoice.invoice_number);
    expect(result.invoice.invoice_number).toMatch(/^INV-\d{4}-\d{5}$/);
    expect(result.invoice.subtotal).toBe(50);
    expect(result.invoice.discount).toBe(5);
    expect(result.invoice.tax).toBe(0);
    expect(result.invoice.total).toBe(45);
    expect(result.invoice.paid_amount).toBe(45);
    expect(result.invoice.status).toBe("paid");
    expect(result.invoice.items).toEqual([
      { description: "Paracetamol 650mg (Batch PCM-LIVE-1) x 10", amount: 50 },
    ]);

    const { data: txRows } = await supabase
      .from("payment_transactions")
      .select("*")
      .eq("invoice_id", result.invoice.id);
    expect(txRows).toHaveLength(1);
    expect(txRows![0]!.amount).toBe(45);
    expect(txRows![0]!.payment_mode).toBe("upi");
    expect(txRows![0]!.balance_after).toBe(0);

    const { data: auditRows } = await supabase.from("audit_logs").select("*");
    const actions = auditRows!.map((a: { action: string }) => a.action);
    expect(actions).toContain("pharmacy.dispensed");
    expect(actions).toContain("invoice.created");
  });

  it("performs compensating rollback on simulated invoice or pharmacy_dispenses failure", async () => {
    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Sita Devi", phone: "9811223344", gender: "female" })
      .select()
      .single();

    const today = getLocalTodayYmd();
    const { data: batch } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Azithromycin 500mg",
        batch_number: "AZI-ROLL-1",
        expiry_date: addDaysYmd(today, 120),
        stock_quantity: 30,
        unit_price: 20,
      })
      .select()
      .single();

    // Case 1: Simulated invoices insert failure rolls back stock_quantity to 30
    const failingInvoiceClient = {
      auth: supabase.auth,
      from(table: string) {
        if (table === "invoices") {
          return {
            insert() {
              return {
                select() {
                  return {
                    async single() {
                      return { data: null, error: { message: "Simulated invoice insert failure" } };
                    },
                  };
                },
              };
            },
          };
        }
        return supabase.from(table);
      },
    } as unknown as typeof supabase;

    await expect(
      dispenseMedicineAndSyncInvoice(
        {
          patientId: patient!.id,
          inventoryId: batch!.id,
          quantity: 6,
          paidAmount: 120,
        },
        failingInvoiceClient,
      ),
    ).rejects.toThrow(/Simulated invoice insert failure/);

    const { data: afterInvFailBatch } = await supabase
      .from("pharmacy_inventory")
      .select("*")
      .eq("id", batch!.id)
      .single();
    expect(afterInvFailBatch!.stock_quantity).toBe(30);
    const { data: invAfterFail1 } = await supabase.from("invoices").select("*");
    expect(invAfterFail1).toHaveLength(0);

    // Case 2: Simulated pharmacy_dispenses insert failure rolls back payment_transactions, invoices, and stock_quantity
    const failingDispenseClient = {
      auth: supabase.auth,
      from(table: string) {
        if (table === "pharmacy_dispenses") {
          return {
            insert() {
              return {
                select() {
                  return {
                    async single() {
                      return {
                        data: null,
                        error: { message: "Simulated pharmacy_dispenses failure" },
                      };
                    },
                  };
                },
              };
            },
          };
        }
        return supabase.from(table);
      },
    } as unknown as typeof supabase;

    await expect(
      dispenseMedicineAndSyncInvoice(
        {
          patientId: patient!.id,
          inventoryId: batch!.id,
          quantity: 5,
          paidAmount: 100,
        },
        failingDispenseClient,
      ),
    ).rejects.toThrow(/Simulated pharmacy_dispenses failure/);

    const { data: afterDispFailBatch } = await supabase
      .from("pharmacy_inventory")
      .select("*")
      .eq("id", batch!.id)
      .single();
    expect(afterDispFailBatch!.stock_quantity).toBe(30);
    const { data: invAfterFail2 } = await supabase.from("invoices").select("*");
    expect(invAfterFail2).toHaveLength(0);
    const { data: txAfterFail2 } = await supabase.from("payment_transactions").select("*");
    expect(txAfterFail2).toHaveLength(0);
  });

  it("handles partial and unpaid Chitra Bill statuses and renders printable receipt HTML", async () => {
    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Mahesh Yadav", phone: "9822334455", gender: "male" })
      .select()
      .single();

    const today = getLocalTodayYmd();
    const { data: batch } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Ceftriaxone 1g",
        batch_number: "CEF-2026-B",
        expiry_date: addDaysYmd(today, 180),
        stock_quantity: 20,
        unit_price: 100,
      })
      .select()
      .single();

    // Partial payment creates invoice with status "partial" and 1 payment_transaction
    const partialRes = await dispenseMedicineAndSyncInvoice({
      patientId: patient!.id,
      inventoryId: batch!.id,
      quantity: 2,
      paidAmount: 75,
      paymentMode: "cash",
    });
    expect(partialRes.invoice.status).toBe("partial");
    expect(partialRes.invoice.total).toBe(200);
    expect(partialRes.invoice.paid_amount).toBe(75);
    const { data: partialTxs } = await supabase
      .from("payment_transactions")
      .select("*")
      .eq("invoice_id", partialRes.invoice.id);
    expect(partialTxs).toHaveLength(1);
    expect(partialTxs![0]!.balance_after).toBe(125);

    // Unpaid dispense (paidAmount: 0) creates invoice with status "unpaid" and 0 payment_transactions
    const unpaidRes = await dispenseMedicineAndSyncInvoice({
      patientId: patient!.id,
      inventoryId: batch!.id,
      quantity: 1,
      paidAmount: 0,
      paymentMode: "cash",
    });
    expect(unpaidRes.invoice.status).toBe("unpaid");
    const { data: unpaidTxs } = await supabase
      .from("payment_transactions")
      .select("*")
      .eq("invoice_id", unpaidRes.invoice.id);
    expect(unpaidTxs).toHaveLength(0);

    // Receipt print HTML check
    let printedHtml = "";
    const printSpy = vi.fn();
    vi.stubGlobal(
      "open",
      vi.fn(() => ({
        document: {
          write: (html: string) => {
            printedHtml = html;
          },
          close: vi.fn(),
        },
        print: printSpy,
      })),
    );

    printChitraInvoiceReceipt(partialRes.invoice, {
      full_name: patient!.full_name,
      uhid: patient!.uhid,
      phone: patient!.phone,
    });
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(printedHtml).toContain(partialRes.invoice.invoice_number);
    expect(printedHtml).toContain("Ceftriaxone 1g (Batch CEF-2026-B) x 2");
    expect(printedHtml).toContain("Mahesh Yadav");
    expect(printedHtml).toContain(patient!.uhid);
  });

  it("executes pharmacy queryOptions, enforces RBAC, and persists/hydrates via /api/local-db", async () => {
    setMockUserAgent("Mozilla/5.0 BhagwatiERP-PharmacyTest");

    const postedBodies: string[] = [];
    let diskPayload = "";

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      if (url === "/api/local-db" && (init?.method ?? "GET") === "POST") {
        const body = String(init?.body ?? "");
        postedBodies.push(body);
        diskPayload = body;
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === "/api/local-db" && (init?.method ?? "GET") === "GET") {
        return new Response(diskPayload || "{}", {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Kavita Joshi", phone: "9833112200", gender: "female" })
      .select()
      .single();

    const today = getLocalTodayYmd();
    const { data: batch } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Metformin 500mg",
        batch_number: "MET-DISK-1",
        expiry_date: addDaysYmd(today, 150),
        stock_quantity: 40,
        unit_price: 4,
      })
      .select()
      .single();

    await dispenseMedicineAndSyncInvoice({
      patientId: patient!.id,
      inventoryId: batch!.id,
      quantity: 5,
      prescriptionRef: "OPD Rx #77",
    });

    const [invRows, dispRows, invoiceRows] = await Promise.all([
      pharmacyInventoryQuery().queryFn!({} as never),
      pharmacyDispensesQuery().queryFn!({} as never),
      invoicesQuery().queryFn!({} as never),
    ]);

    expect(pharmacyInventoryQuery().queryKey).toEqual(["pharmacy-inventory"]);
    expect(pharmacyDispensesQuery().queryKey).toEqual(["pharmacy-dispenses"]);
    expect(invRows).toHaveLength(1);
    expect(invRows[0]!.stock_quantity).toBe(35);
    expect(dispRows).toHaveLength(1);
    expect(dispRows[0]!.patients?.full_name).toBe("Kavita Joshi");
    expect(invoiceRows).toHaveLength(1);

    // Flush scheduled microtask persistence to /api/local-db
    await Promise.resolve();
    expect(postedBodies.length).toBeGreaterThanOrEqual(1);
    const latestPosted = JSON.parse(postedBodies[postedBodies.length - 1]!) as {
      tables: {
        pharmacy_inventory: Array<{ batch_number: string; stock_quantity: number }>;
        pharmacy_dispenses: Array<{ batch_number: string; quantity: number }>;
        invoices: Array<{ invoice_number: string }>;
      };
    };
    expect(latestPosted.tables.pharmacy_inventory[0]?.stock_quantity).toBe(35);
    expect(latestPosted.tables.pharmacy_dispenses[0]?.quantity).toBe(5);
    expect(latestPosted.tables.invoices).toHaveLength(1);

    // Simulate page reload via fresh module import + hydrateLocalDbFromServerDisk()
    window.localStorage.removeItem(DB_KEY);
    vi.resetModules();
    const freshClient = await import("@/integrations/supabase/client");
    const hydrated = await freshClient.hydrateLocalDbFromServerDisk();
    expect(hydrated).toBe(true);

    const { data: reloadedBatches } = await freshClient.supabase
      .from("pharmacy_inventory")
      .select("*");
    const { data: reloadedDispenses } = await freshClient.supabase
      .from("pharmacy_dispenses")
      .select("*");
    expect(reloadedBatches).toHaveLength(1);
    expect(reloadedBatches![0]!.stock_quantity).toBe(35);
    expect(reloadedDispenses).toHaveLength(1);
    expect(reloadedDispenses![0]!.batch_number).toBe("MET-DISK-1");

    // RBAC matrix verification
    expect(canAccess("pharmacy", ["super_admin"])).toBe(true);
    expect(canAccess("pharmacy", ["pharmacist"])).toBe(true);
    expect(canAccess("pharmacy", ["doctor"])).toBe(true);
    expect(canAccess("pharmacy", ["billing"])).toBe(true);
    expect(canAccess("pharmacy", ["accountant"])).toBe(true);
    expect(canAccess("pharmacy", ["nurse"])).toBe(false);
    expect(canAccess("pharmacy", ["patient"])).toBe(false);
    expect(canAccess("pharmacy", [])).toBe(false);
  });

  it("renders <PharmacyPage /> cleanly in jsdom with stat cards, expiry badges, and dispense history", async () => {
    const today = getLocalTodayYmd();
    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Anita Sharma", phone: "9899001122", gender: "female" })
      .select()
      .single();

    const { data: validBatch } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Amoxicillin 500mg",
        generic_name: "Amoxicillin",
        category: "Capsule",
        manufacturer: "Sun Pharma",
        batch_number: "AMX-VALID-1",
        expiry_date: addDaysYmd(today, 180),
        stock_quantity: 60,
        reorder_level: 10,
        unit_price: 8.5,
      })
      .select()
      .single();

    await supabase.from("pharmacy_inventory").insert([
      {
        medicine_name: "Cefixime 200mg",
        batch_number: "CEF-SOON-1",
        expiry_date: addDaysYmd(today, 10),
        stock_quantity: 5,
        reorder_level: 10,
        unit_price: 12,
      },
      {
        medicine_name: "Dolo 650",
        batch_number: "DOL-EXP-1",
        expiry_date: addDaysYmd(today, -5),
        stock_quantity: 20,
        reorder_level: 10,
        unit_price: 3,
      },
    ]);

    const dispenseResult = await dispenseMedicineAndSyncInvoice({
      patientId: patient!.id,
      inventoryId: validBatch!.id,
      quantity: 4,
      prescriptionRef: "Dr. Sushil Pandey · OPD Rx",
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(QueryClientProvider, { client: queryClient }, createElement(PharmacyPage)),
      );
    });

    // Wait for async React Query fetches to settle
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });

    const text = container.textContent ?? "";
    expect(text).toContain("Pharmacy & Medicine Expiry Inventory");
    expect(text).toContain("Total Active Batches");
    expect(text).toContain("Expiring Soon");
    expect(text).toContain("Expired Batches");
    expect(text).toContain("Low Stock Alerts");
    expect(text).toContain("Amoxicillin 500mg");
    expect(text).toContain("AMX-VALID-1");
    expect(text).toContain("Cefixime 200mg");
    expect(text).toContain("Expiring in 10d");
    expect(text).toContain("Low Stock");
    expect(text).toContain("Dolo 650");
    expect(text).toContain("Expired");
    expect(text).toContain(`Dispense History & Chitra Bills (1)`);
    expect(dispenseResult.invoice.invoice_number).toBeTruthy();

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("enforces fail-closed expiry parsing, null/whitespace batch validation, and finite/overpayment accounting", async () => {
    // Challenge 2: Fail-closed invalid/impossible expiry dates & ISO timestamp support
    expect(classifyBatchExpiry("2027-02-30", "2026-11-27")).toBe("expired");
    expect(classifyBatchExpiry("invalid-date", "2026-11-27")).toBe("expired");
    expect(classifyBatchExpiry("", "2026-11-27")).toBe("expired");
    expect(getDaysUntilExpiry("2027-02-30", "2026-11-27")).toBeNull();
    expect(classifyBatchExpiry("2026-11-27T00:00:00.000Z", "2026-11-27")).toBe("expiring_soon");
    expect(classifyBatchExpiry("2027-02-30T00:00:00.000Z", "2026-11-27")).toBe("expired");

    // resolveReferenceYmd ISO timestamp consistency with Date
    const isoRef = "2026-11-27T22:00:00.000Z";
    expect(classifyBatchExpiry("2026-11-27", isoRef)).toBe(
      classifyBatchExpiry("2026-11-27", new Date(isoRef)),
    );

    // Challenge 4: validateBatchInput rejects null/boolean/empty numeric fields and internal-space duplicates
    const existingBatch = [
      {
        id: "batch-1",
        medicine_name: "Paracetamol 650mg",
        batch_number: "PCM-1",
      },
    ];
    expect(
      validateBatchInput(
        {
          medicine_name: "Paracetamol  650mg",
          batch_number: "pcm-1",
          expiry_date: "2027-06-30",
          stock_quantity: 10,
          reorder_level: 5,
          unit_price: 5,
        },
        existingBatch,
      ).valid,
    ).toBe(false);

    for (const badVal of [null, undefined, true, ""] as unknown[]) {
      expect(
        validateBatchInput(
          {
            medicine_name: "Ibuprofen 400mg",
            batch_number: "IBU-1",
            expiry_date: "2027-06-30",
            stock_quantity: badVal as number,
            reorder_level: 5,
            unit_price: 5,
          },
          [],
        ).valid,
      ).toBe(false);
      expect(
        validateBatchInput(
          {
            medicine_name: "Ibuprofen 400mg",
            batch_number: "IBU-1",
            expiry_date: "2027-06-30",
            stock_quantity: 10,
            reorder_level: badVal as number,
            unit_price: 5,
          },
          [],
        ).valid,
      ).toBe(false);
      expect(
        validateBatchInput(
          {
            medicine_name: "Ibuprofen 400mg",
            batch_number: "IBU-1",
            expiry_date: "2027-06-30",
            stock_quantity: 10,
            reorder_level: 5,
            unit_price: badVal as number,
          },
          [],
        ).valid,
      ).toBe(false);
    }
    expect(
      validateBatchInput(
        {
          medicine_name: "Ibuprofen 400mg",
          batch_number: "IBU-1",
          expiry_date: "2027-06-30",
          stock_quantity: 10,
          reorder_level: 5,
          unit_price: 5,
          gst_percent: null as unknown as number,
        },
        [],
      ).valid,
    ).toBe(false);

    // Challenge 3: Rejects Infinity / NaN / negative paidAmount & discount; caps overpayment cleanly
    expect(() =>
      computeDispenseTotals({
        unitPrice: 20,
        quantity: 2,
        paidAmount: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(/finite non-negative/i);
    expect(() =>
      computeDispenseTotals({
        unitPrice: 20,
        quantity: 2,
        paidAmount: Number.NaN,
      }),
    ).toThrow(/finite non-negative/i);
    expect(() =>
      computeDispenseTotals({
        unitPrice: 20,
        quantity: 2,
        paidAmount: -5,
      }),
    ).toThrow(/finite non-negative/i);
    expect(() =>
      computeDispenseTotals({
        unitPrice: 20,
        quantity: 2,
        discount: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(/finite non-negative/i);

    const overpaid = computeDispenseTotals({
      unitPrice: 28,
      quantity: 2,
      gstPercent: 0,
      discount: 0,
      paidAmount: 500,
    });
    expect(overpaid).toEqual({
      subtotal: 56,
      tax: 0,
      discount: 0,
      total: 56,
      paid: 56,
      balance: 0,
      changeDue: 444,
      status: "paid",
    });

    // End-to-end dispense checks: corrupted expiry date blocked, Infinity rejected, GST > 0 + over-discount + overpayment
    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Vikram Patel", phone: "9812345678", gender: "male" })
      .select()
      .single();

    const { data: badExpiryBatch } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Corrupt Expiry Med",
        batch_number: "CORR-1",
        expiry_date: "2027-02-30",
        stock_quantity: 10,
        unit_price: 10,
      })
      .select()
      .single();

    await expect(
      dispenseMedicineAndSyncInvoice({
        patientId: patient!.id,
        inventoryId: badExpiryBatch!.id,
        quantity: 1,
      }),
    ).rejects.toThrow(/expired/i);

    const today = getLocalTodayYmd();
    const { data: gstBatch } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Augmentin 625",
        batch_number: "AUG-GST-1",
        expiry_date: addDaysYmd(today, 120),
        stock_quantity: 20,
        unit_price: 33.33,
        gst_percent: 18,
      })
      .select()
      .single();

    await expect(
      dispenseMedicineAndSyncInvoice({
        patientId: patient!.id,
        inventoryId: gstBatch!.id,
        quantity: 1,
        paidAmount: Number.POSITIVE_INFINITY,
      }),
    ).rejects.toThrow(/finite non-negative/i);

    // Stock untouched after Infinity rejection
    const { data: afterRejected } = await supabase
      .from("pharmacy_inventory")
      .select("*")
      .eq("id", gstBatch!.id)
      .single();
    expect(afterRejected!.stock_quantity).toBe(20);

    // End-to-end GST 18% dispense with partial payment
    const gstRes = await dispenseMedicineAndSyncInvoice({
      patientId: patient!.id,
      inventoryId: gstBatch!.id,
      quantity: 3,
      discount: 10,
      paidAmount: 50,
      paymentMode: "card",
    });
    expect(gstRes.invoice.subtotal).toBe(99.99);
    expect(gstRes.invoice.tax).toBe(18);
    expect(gstRes.invoice.discount).toBe(10);
    expect(gstRes.invoice.total).toBe(107.99);
    expect(gstRes.invoice.paid_amount).toBe(50);
    expect(gstRes.invoice.status).toBe("partial");
    expect(gstRes.changeDue).toBe(0);

    // Over-discount clamping end-to-end
    const overDiscRes = await dispenseMedicineAndSyncInvoice({
      patientId: patient!.id,
      inventoryId: gstBatch!.id,
      quantity: 1,
      discount: 999,
      paidAmount: 0,
    });
    expect(overDiscRes.invoice.total).toBe(0);
    expect(overDiscRes.invoice.discount).toBe(39.33);
    expect(overDiscRes.invoice.status).toBe("paid");

    // Overpayment end-to-end clamps invoice & payment_transaction to total and returns changeDue
    const overPayRes = await dispenseMedicineAndSyncInvoice({
      patientId: patient!.id,
      inventoryId: gstBatch!.id,
      quantity: 1,
      discount: 0,
      paidAmount: 200,
    });
    expect(overPayRes.invoice.total).toBe(39.33);
    expect(overPayRes.invoice.paid_amount).toBe(39.33);
    expect(overPayRes.changeDue).toBe(160.67);
    expect(overPayRes.totals.changeDue).toBe(160.67);
    const { data: overPayTxs } = await supabase
      .from("payment_transactions")
      .select("*")
      .eq("invoice_id", overPayRes.invoice.id);
    expect(overPayTxs).toHaveLength(1);
    expect(overPayTxs![0]!.amount).toBe(39.33);
    expect(overPayTxs![0]!.balance_after).toBe(0);
  });

  it("rolls back invoice & stock on payment_transactions failure and prevents concurrent double-dispense races", async () => {
    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Kiran Rao", phone: "9877665544", gender: "female" })
      .select()
      .single();

    const today = getLocalTodayYmd();
    const { data: batch } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Atorvastatin 10mg",
        batch_number: "ATR-RACE-1",
        expiry_date: addDaysYmd(today, 90),
        stock_quantity: 10,
        unit_price: 15,
      })
      .select()
      .single();

    // Gap 1: Simulated payment_transactions.insert failure rolls back invoices & stock_quantity
    const failingPaymentTxClient = {
      auth: supabase.auth,
      from(table: string) {
        if (table === "payment_transactions") {
          return {
            insert() {
              return {
                select() {
                  return {
                    async single() {
                      return {
                        data: null,
                        error: { message: "Simulated payment_transactions failure" },
                      };
                    },
                  };
                },
              };
            },
          };
        }
        return supabase.from(table);
      },
    } as unknown as typeof supabase;

    await expect(
      dispenseMedicineAndSyncInvoice(
        {
          patientId: patient!.id,
          inventoryId: batch!.id,
          quantity: 4,
          paidAmount: 60,
        },
        failingPaymentTxClient,
      ),
    ).rejects.toThrow(/Simulated payment_transactions failure/);

    const { data: afterTxFailBatch } = await supabase
      .from("pharmacy_inventory")
      .select("*")
      .eq("id", batch!.id)
      .single();
    expect(afterTxFailBatch!.stock_quantity).toBe(10);
    const { data: invAfterTxFail } = await supabase.from("invoices").select("*");
    expect(invAfterTxFail).toHaveLength(0);
    const { data: dispAfterTxFail } = await supabase.from("pharmacy_dispenses").select("*");
    expect(dispAfterTxFail).toHaveLength(0);

    // Gap 2: Forced concurrent double-dispense race (2 calls x qty 6 on stock 10)
    let readCount = 0;
    let releaseReads!: () => void;
    const bothReadsDone = new Promise<void>((resolve) => {
      releaseReads = resolve;
    });

    const racingClient = {
      auth: supabase.auth,
      from(table: string) {
        const builder = supabase.from(table);
        if (table === "pharmacy_inventory") {
          return {
            select(cols?: string) {
              const q = builder.select(cols);
              return {
                eq(col: string, val: unknown) {
                  const eqQ = q.eq(col, val);
                  return {
                    async single() {
                      const res = await eqQ.single();
                      readCount += 1;
                      if (readCount >= 2) releaseReads();
                      await bothReadsDone;
                      return res;
                    },
                  };
                },
              };
            },
            update: builder.update.bind(builder),
          };
        }
        return builder;
      },
    } as unknown as typeof supabase;

    const results = await Promise.allSettled([
      dispenseMedicineAndSyncInvoice(
        { patientId: patient!.id, inventoryId: batch!.id, quantity: 6 },
        racingClient,
      ),
      dispenseMedicineAndSyncInvoice(
        { patientId: patient!.id, inventoryId: batch!.id, quantity: 6 },
        racingClient,
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String(rejected[0]?.reason?.message ?? rejected[0]?.reason)).toBe(
      "Batch stock changed concurrently; please retry",
    );

    const { data: finalBatch } = await supabase
      .from("pharmacy_inventory")
      .select("*")
      .eq("id", batch!.id)
      .single();
    expect(finalBatch!.stock_quantity).toBe(4);
    expect(finalBatch!.stock_quantity).toBeGreaterThanOrEqual(0);
  });

  it("escapes HTML/XSS payloads in printChitraInvoiceReceipt and returns false on blocked popups", () => {
    let printedHtml = "";
    const printSpy = vi.fn();
    vi.stubGlobal(
      "open",
      vi.fn(() => ({
        document: {
          write: (html: string) => {
            printedHtml = html;
          },
          close: vi.fn(),
        },
        print: printSpy,
      })),
    );

    const xssInvoice = {
      invoice_number: 'INV-<script>alert("n")</script>',
      created_at: "2026-11-27T10:00:00.000Z",
      payment_mode: 'upi"onclick="alert(1)',
      status: "paid<script>",
      items: [
        {
          description: 'Tab <img src=x onerror="alert(1)"> & Dose < 50mg',
          amount: 100,
        },
      ],
      subtotal: 100,
      discount: 0,
      tax: 0,
      total: 100,
      paid_amount: 100,
      notes: "<script>alert(\"xss\")</script> & 'quoted'",
      patients: {
        full_name: '<script>alert("patient")</script>',
        uhid: 'UHID"<b>1</b>',
        phone: "<img src=x onerror=alert(2)>",
      },
    };

    const ok = printChitraInvoiceReceipt(xssInvoice);
    expect(ok).toBe(true);
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(printedHtml).not.toContain("<script>");
    expect(printedHtml).not.toContain("<img src=x");
    expect(printedHtml).toContain("&lt;script&gt;alert(&quot;patient&quot;)&lt;/script&gt;");
    expect(printedHtml).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(printedHtml).toContain("&amp; Dose &lt; 50mg");
    expect(printedHtml).toContain("&#39;quoted&#39;");

    // Blocked popup returns false
    vi.stubGlobal(
      "open",
      vi.fn(() => null),
    );
    const blocked = printChitraInvoiceReceipt(xssInvoice);
    expect(blocked).toBe(false);
  });

  it("supports interactive <PharmacyPage /> filtering, search, batch form creation, and receipt printing with popup toast", async () => {
    const today = getLocalTodayYmd();
    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Meena Kumari", phone: "9800112233", gender: "female" })
      .select()
      .single();

    const { data: validBatch } = await supabase
      .from("pharmacy_inventory")
      .insert({
        medicine_name: "Amoxicillin 500mg",
        batch_number: "AMX-UI-1",
        expiry_date: addDaysYmd(today, 180),
        stock_quantity: 50,
        reorder_level: 10,
        unit_price: 10,
      })
      .select()
      .single();

    await supabase.from("pharmacy_inventory").insert([
      {
        medicine_name: "Cefixime 200mg",
        batch_number: "CEF-UI-SOON",
        expiry_date: addDaysYmd(today, 5),
        stock_quantity: 4,
        reorder_level: 10,
        unit_price: 15,
      },
      {
        medicine_name: "Dolo 650",
        batch_number: "DOL-UI-EXP",
        expiry_date: addDaysYmd(today, -3),
        stock_quantity: 25,
        reorder_level: 10,
        unit_price: 3,
      },
    ]);

    await dispenseMedicineAndSyncInvoice({
      patientId: patient!.id,
      inventoryId: validBatch!.id,
      quantity: 2,
      prescriptionRef: "Dr. Rao · Rx",
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const flush = async (ms = 60) => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
      });
    };

    await act(async () => {
      root.render(
        createElement(QueryClientProvider, { client: queryClient }, createElement(PharmacyPage)),
      );
    });
    await flush();

    // Verify expired batch's Dispense button is disabled
    const rows = Array.from(container.querySelectorAll("tbody tr"));
    const expiredRow = rows.find((r) => r.textContent?.includes("Dolo 650"));
    const expiredDispenseBtn = Array.from(expiredRow?.querySelectorAll("button") ?? []).find((b) =>
      b.textContent?.includes("Dispense"),
    ) as HTMLButtonElement | undefined;
    expect(expiredDispenseBtn?.disabled).toBe(true);

    // Filter chip: Expired (1)
    const expiredChip = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Expired (1)",
    );
    expect(expiredChip).toBeTruthy();
    await act(async () => {
      expiredChip!.click();
    });
    expect(container.textContent).toContain("Dolo 650");
    expect(container.textContent).not.toContain("Amoxicillin 500mg");

    // Reset filter to All (3) and test search input
    const allChip = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "All (3)",
    );
    await act(async () => {
      allChip!.click();
    });

    const searchInput = container.querySelector('input[type="search"]') as HTMLInputElement;
    expect(searchInput).toBeTruthy();
    const setInputValue = (el: HTMLInputElement, val: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(el, val);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    await act(async () => {
      setInputValue(searchInput, "Cefixime");
    });
    expect(container.textContent).toContain("Cefixime 200mg");
    expect(container.textContent).not.toContain("Dolo 650");

    await act(async () => {
      setInputValue(searchInput, "");
    });

    // Open Add Medicine Batch dialog, submit new GST 12% batch, verify persistence
    const addBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Add Medicine Batch"),
    );
    await act(async () => {
      addBtn!.click();
    });
    await flush(30);

    const medInput = document.getElementById("batch-medicine-name") as HTMLInputElement;
    const batchNumInput = document.getElementById("batch-number") as HTMLInputElement;
    const priceInput = document.getElementById("batch-unit-price") as HTMLInputElement;
    const gstInput = document.getElementById("batch-gst-percent") as HTMLInputElement;
    expect(medInput).toBeTruthy();

    await act(async () => {
      setInputValue(medInput, "Cetirizine 10mg");
      setInputValue(batchNumInput, "CET-UI-99");
      setInputValue(priceInput, "4.5");
      setInputValue(gstInput, "12");
    });

    const form = document.getElementById("pharmacy-batch-form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush(80);

    const { data: savedBatches } = await supabase
      .from("pharmacy_inventory")
      .select("*")
      .eq("batch_number", "CET-UI-99");
    expect(savedBatches).toHaveLength(1);
    expect(savedBatches![0]!.gst_percent).toBe(12);

    // Switch to Dispense History & Chitra Bills tab and test Print Receipt + popup blocked toast
    const dispensesTab = Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.includes("Dispense History & Chitra Bills"),
    );
    expect(dispensesTab).toBeTruthy();
    await act(async () => {
      dispensesTab!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      dispensesTab!.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    });
    await flush(30);

    const printSpy = vi.fn();
    vi.stubGlobal(
      "open",
      vi.fn(() => ({
        document: { write: vi.fn(), close: vi.fn() },
        print: printSpy,
      })),
    );

    const printBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Print Receipt"),
    );
    expect(printBtn).toBeTruthy();
    await act(async () => {
      printBtn!.click();
    });
    expect(printSpy).toHaveBeenCalledTimes(1);

    // Simulate blocked popup -> toast.error called
    const toastErrorSpy = vi.spyOn(toast, "error");
    vi.stubGlobal(
      "open",
      vi.fn(() => null),
    );
    await act(async () => {
      printBtn!.click();
    });
    expect(toastErrorSpy).toHaveBeenCalledWith("Popup blocked — allow popups to print receipt");

    act(() => {
      root.unmount();
    });
    container.remove();
  });
});
