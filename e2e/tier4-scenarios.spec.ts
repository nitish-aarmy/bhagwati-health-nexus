import { expect, test } from "@playwright/test";

import {
  fillFieldByLabel,
  fillWardField,
  loginAsDemoPatient,
  loginAsStaffAdmin,
  selectFieldOption,
  selectRadixOption,
  signOutCurrentUser,
} from "./helpers/auth";
import {
  attachRuntimeErrorGuard,
  dateOffsetISO,
  DEMO_PATIENT_ID,
  seedCleanBaselineDb,
  waitForLocalDbSync,
  waitForServerDbMatch,
} from "./helpers/db";

test.describe("Tier 4: Real-World Hospital E2E Scenarios", () => {
  test("T4-S1: Emergency Patient Journey (Portal IPD -> ICU Notes -> Pharmacy -> Discharge Handoff)", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page, (db) => {
      db.tables.pharmacy_inventory.push({
        id: "s1-inv-01",
        medicine_name: "Ceftriaxone 1g",
        batch_number: "CEF-S1",
        expiry_date: dateOffsetISO(200),
        stock_quantity: 25,
        reorder_level: 5,
        unit_price: 120,
        gst_percent: 0,
      });
    });
    const errors = attachRuntimeErrorGuard(page);

    await loginAsDemoPatient(page);
    await selectRadixOption(page, page.getByLabel("Visit type"), "IPD");
    await page.getByLabel("Preferred date/time").fill("2026-12-01T08:00");
    await page.getByLabel("Department").fill("Emergency");
    await page.getByLabel("Reason").fill("Acute respiratory distress");
    await page.getByLabel("Preferred ward (for IPD)").fill("ICU");
    await waitForLocalDbSync(page, async () => {
      await page.getByRole("button", { name: "Request OPD/IPD booking" }).click();
    });
    await signOutCurrentUser(page);

    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: /IPD/i }).click();
    await page.waitForURL("**/ipd");
    await page
      .getByRole("button", { name: /Admit|Assign|Manage|Edit/i })
      .first()
      .click();
    await fillWardField(page, page, "ICU");
    await fillFieldByLabel(page, /Bed/i, "ICU-03");
    await fillFieldByLabel(page, /Attending Doctor/i, "Dr. Sushil Pander");
    await fillFieldByLabel(page, /Nursing Notes/i, "Oxygen 4L/min via mask");
    await fillFieldByLabel(page, /Doctor Notes/i, "Start IV Ceftriaxone 1g BD");
    await waitForLocalDbSync(page, async () => {
      await page
        .getByRole("button", { name: /Save|Confirm|Admit/i })
        .last()
        .click();
    });

    await page.getByRole("link", { name: /Pharmacy/i }).click();
    await page.waitForURL("**/pharmacy");
    await page
      .getByRole("button", { name: /Dispense/i })
      .first()
      .click();
    const dispDialog = page.getByRole("dialog");
    await selectFieldOption(page, dispDialog, /Patient/i, /Demo Patient/i, /Select.*patient/i);
    await selectFieldOption(
      page,
      dispDialog,
      /Medicine|Batch/i,
      /Ceftriaxone 1g/i,
      /Select.*batch|Select.*medicine/i,
    );
    await fillFieldByLabel(dispDialog, /Quantity/i, "4");
    await waitForLocalDbSync(page, async () => {
      await dispDialog
        .getByRole("button", { name: /Dispense|Confirm|Bill/i })
        .last()
        .click();
    });

    await page.getByRole("link", { name: /IPD/i }).click();
    await page.waitForURL("**/ipd");
    await page
      .getByRole("button", { name: /Manage|Update|Edit/i })
      .first()
      .click();
    await selectFieldOption(page, page, /Status/i, /discharged/i);
    await waitForLocalDbSync(page, async () => {
      await page
        .getByRole("button", { name: /Save|Update/i })
        .last()
        .click();
    });

    await page
      .getByRole("button", { name: /Discharge Summary|Handoff/i })
      .first()
      .click();
    await page.waitForURL("**/referrals**");
    await waitForLocalDbSync(page, async () => {
      await page.getByRole("button", { name: "Save", exact: true }).click();
    });
    await page.reload();

    await waitForServerDbMatch(page.request, (diskDb) => {
      expect(diskDb.tables.ipd_admissions[0]?.["admission_status"]).toBe("discharged");
      expect(diskDb.tables.pharmacy_inventory[0]?.["stock_quantity"]).toBe(21);
      expect(diskDb.tables.referral_summaries.length).toBe(1);
    });
    errors.assertZeroErrors();
  });

  test("T4-S2: Outpatient-to-Pharmacy Fulfillment (Registration -> OPD Rx -> Dispense -> Bill Print -> Portal)", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page, (db) => {
      db.tables.pharmacy_inventory.push({
        id: "s2-inv-01",
        medicine_name: "Metformin 500mg",
        batch_number: "MET-S2",
        expiry_date: dateOffsetISO(240),
        stock_quantity: 100,
        reorder_level: 15,
        unit_price: 10,
        gst_percent: 0,
      });
    });
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: "Appointments" }).click();
    await page.waitForURL("**/appointments");
    await page.getByRole("button", { name: "Book appointment" }).click();
    const bookDialog = page.getByRole("dialog");
    await selectRadixOption(
      page,
      bookDialog.getByRole("combobox").filter({ hasText: /Select patient/i }),
      /Demo Patient/i,
    );
    await bookDialog.getByLabel("Date & time").fill("2026-12-02T09:00");
    await waitForLocalDbSync(page, async () => {
      await bookDialog.getByRole("button", { name: "Confirm booking" }).click();
    });

    await page.getByRole("button", { name: "Consult / Rx" }).first().click();
    const emrDialog = page.getByRole("dialog");
    await emrDialog.getByLabel("Clinical Diagnosis").fill("Type 2 Diabetes Follow-up");
    await emrDialog
      .getByLabel(/Prescription \(Medicines, Dosage & Duration\)/i)
      .fill("TAB METFORMIN 500MG - 1-0-1 x 15 DAYS");
    await waitForLocalDbSync(page, async () => {
      await emrDialog.getByRole("button", { name: "Save Consultation & Complete" }).click();
    });

    await page.getByRole("link", { name: /Pharmacy/i }).click();
    await page.waitForURL("**/pharmacy");
    await page
      .getByRole("button", { name: /Dispense/i })
      .first()
      .click();
    const dispDialog = page.getByRole("dialog");
    await selectFieldOption(page, dispDialog, /Patient/i, /Demo Patient/i, /Select.*patient/i);
    await selectFieldOption(
      page,
      dispDialog,
      /Medicine|Batch/i,
      /Metformin 500mg/i,
      /Select.*batch|Select.*medicine/i,
    );
    await fillFieldByLabel(dispDialog, /Quantity/i, "30");
    await fillFieldByLabel(dispDialog, /Paid|Received/i, "300");
    await waitForLocalDbSync(page, async () => {
      await dispDialog
        .getByRole("button", { name: /Dispense|Confirm|Bill/i })
        .last()
        .click();
    });

    const syncedDb = await waitForServerDbMatch(page.request, (db) => {
      expect(db.tables.invoices.length).toBe(1);
      expect(db.tables.pharmacy_inventory[0]?.["stock_quantity"]).toBe(70);
    });
    const invoice = syncedDb.tables.invoices[0];
    const invoiceNumber = String(invoice?.["invoice_number"] ?? "");
    expect(invoiceNumber).toMatch(/^(?:BH-)?INV-\d{4}-\d+$/i);
    expect(invoice?.["total"]).toBe(300);
    expect(invoice?.["status"]).toBe("paid");

    await page.getByRole("link", { name: "Billing" }).click();
    await page.waitForURL("**/billing");
    const popupPromise = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Print Receipt" }).first().click();
    const popup = await popupPromise;
    await popup.waitForLoadState("domcontentloaded");
    await expect(popup.locator("body")).toContainText(/Metformin 500mg/i);
    await popup.close();

    await signOutCurrentUser(page);
    await loginAsDemoPatient(page);
    await expect(page.getByText(invoiceNumber)).toBeVisible();
    await expect(page.getByText(/INV-\d{4}-\d+/i).first()).toBeVisible();
    errors.assertZeroErrors();
  });

  test("T4-S3: Hospital Pharmacy Shift Audit (Multi-Batch Intake, Expiry Triage & Reload Persistence)", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: /Pharmacy/i }).click();
    await page.waitForURL("**/pharmacy");

    const batches = [
      { name: "Shift Expired Drug", batch: "SHF-EXP", expiry: dateOffsetISO(-5), qty: "12" },
      { name: "Shift Expiring Drug", batch: "SHF-SOON", expiry: dateOffsetISO(10), qty: "5" },
      { name: "Shift Healthy Drug", batch: "SHF-OK", expiry: dateOffsetISO(180), qty: "50" },
    ];

    for (const item of batches) {
      await page.getByRole("button", { name: /Add Medicine|Add Batch|New Batch/i }).click();
      const dialog = page.getByRole("dialog");
      await fillFieldByLabel(dialog, /Medicine Name/i, item.name);
      await fillFieldByLabel(dialog, /Batch Number/i, item.batch);
      await fillFieldByLabel(dialog, /Expiry Date/i, item.expiry);
      await fillFieldByLabel(dialog, /Stock Qty|Stock Quantity/i, item.qty);
      await fillFieldByLabel(dialog, /Unit Price|MRP/i, "20");
      await waitForLocalDbSync(page, async () => {
        await dialog.getByRole("button", { name: /Save|Add|Create/i }).click();
      });
    }

    await page.reload();
    await expect(page.getByText("Shift Expired Drug")).toBeVisible();
    await expect(page.getByText("Shift Expiring Drug")).toBeVisible();
    await expect(page.getByText("Shift Healthy Drug")).toBeVisible();

    await waitForServerDbMatch(page.request, (diskDb) => {
      expect(diskDb.tables.pharmacy_inventory.length).toBe(3);
    });
    errors.assertZeroErrors();
  });

  test("T4-S4: Multi-Patient IPD Ward Turnover (General/Private/ICU, Bed Conflict, Discharge & Reuse)", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page, (db) => {
      db.tables.patients.push({
        id: "s4-pat-2",
        uhid: "BH-26-001010",
        full_name: "Ward Turnover Two",
        age: 38,
        gender: "male",
        phone: "+919999999910",
      });
    });
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: /IPD/i }).click();
    await page.waitForURL("**/ipd");

    await page
      .getByRole("button", {
        name: /New Direct Admission|New Admission|Admit Patient|Direct Admit/i,
      })
      .click();
    let dialog = page.getByRole("dialog");
    await selectFieldOption(page, dialog, /Patient/i, /Demo Patient/i, /Select.*patient/i);
    await fillWardField(page, dialog, "Private");
    await fillFieldByLabel(dialog, /Bed/i, "P-401");
    await waitForLocalDbSync(page, async () => {
      await dialog
        .getByRole("button", { name: /Admit|Create|Save/i })
        .last()
        .click();
    });

    await page
      .getByRole("button", {
        name: /New Direct Admission|New Admission|Admit Patient|Direct Admit/i,
      })
      .click();
    dialog = page.getByRole("dialog");
    await selectFieldOption(page, dialog, /Patient/i, /Ward Turnover Two/i, /Select.*patient/i);
    await fillWardField(page, dialog, "Private");
    await fillFieldByLabel(dialog, /Bed/i, "P-401");
    // Duplicate active bed is blocked before submit (inline message + disabled button).
    await expect(
      page
        .getByRole("dialog")
        .getByText(/occupied|conflict|already assigned|unavailable/i)
        .first(),
    ).toBeVisible();
    await expect(
      page
        .getByRole("dialog")
        .getByRole("button", { name: /Admit|Create|Save/i })
        .last(),
    ).toBeDisabled();
    await page.keyboard.press("Escape");

    const firstCard = page.locator("article, tr, li").filter({ hasText: "Demo Patient" });
    await expect(firstCard.first()).toBeVisible();
    await firstCard
      .first()
      .getByRole("button", { name: /Manage|Update|Edit/i })
      .first()
      .click();
    await selectFieldOption(page, page, /Status/i, /discharged/i);
    await waitForLocalDbSync(page, async () => {
      await page
        .getByRole("button", { name: /Save|Update/i })
        .last()
        .click();
    });

    await page
      .getByRole("button", {
        name: /New Direct Admission|New Admission|Admit Patient|Direct Admit/i,
      })
      .click();
    dialog = page.getByRole("dialog");
    await selectFieldOption(page, dialog, /Patient/i, /Ward Turnover Two/i, /Select.*patient/i);
    await fillWardField(page, dialog, "Private");
    await fillFieldByLabel(dialog, /Bed/i, "P-401");
    await waitForLocalDbSync(page, async () => {
      await dialog
        .getByRole("button", { name: /Admit|Create|Save/i })
        .last()
        .click();
    });

    await page.reload();
    await waitForServerDbMatch(page.request, (diskDb) => {
      expect(diskDb.tables.ipd_admissions.length).toBe(2);
    });
    errors.assertZeroErrors();
  });

  test("T4-S5: Hybrid Offline-to-Cloud Continuity (Local Operations -> Hard Reload -> Cloud Sync)", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page, (db) => {
      db.tables.pharmacy_inventory.push({
        id: "s5-inv-01",
        medicine_name: "Cloud Continuity Med",
        batch_number: "CLD-01",
        expiry_date: dateOffsetISO(150),
        stock_quantity: 20,
        reorder_level: 5,
        unit_price: 50,
        gst_percent: 0,
      });
    });
    const errors = attachRuntimeErrorGuard(page);
    const syncRequests: Array<{ table: string; url: string; body: unknown }> = [];

    await page.route("https://mock-cloud.supabase.co/**", async (route) => {
      const url = route.request().url();
      if (url.includes("/rest/v1/") && route.request().method() === "POST") {
        const match = /\/rest\/v1\/([^?]+)/.exec(url);
        if (match) {
          syncRequests.push({
            table: match[1]!,
            url,
            body: route.request().postDataJSON(),
          });
        }
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([]),
      });
    });

    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: "Referrals" }).click();
    await selectRadixOption(
      page,
      page.getByRole("combobox").filter({ hasText: /Select patient to start draft/i }),
      /Demo Patient/i,
    );
    await waitForLocalDbSync(page, async () => {
      await page.getByRole("button", { name: "Save", exact: true }).click();
    });

    await page.reload();
    await page.getByRole("link", { name: "Administration" }).click();
    await page.getByLabel("Supabase Project URL").fill("https://mock-cloud.supabase.co");
    await page.getByLabel("Supabase Publishable / Anon Key").fill("mock-key-s5");
    await page.getByRole("button", { name: /Test & Connect Supabase Cloud/i }).click();
    await page.getByRole("button", { name: /Sync Local Records to Supabase/i }).click();

    await expect(page.getByText(/Synced .* local records to Supabase Cloud/i)).toBeVisible();
    const refSync = syncRequests.find((r) => r.table === "referral_summaries");
    expect(refSync).toBeDefined();
    expect(refSync?.url).toContain("on_conflict=summary_id");
    const refRows = Array.isArray(refSync?.body)
      ? (refSync.body as Array<Record<string, unknown>>)
      : [];
    expect(refRows.some((r) => r["patient_id"] === DEMO_PATIENT_ID)).toBe(true);

    const invSync = syncRequests.find((r) => r.table === "pharmacy_inventory");
    expect(invSync).toBeDefined();
    expect(invSync?.url).toContain("on_conflict=id");
    const invRows = Array.isArray(invSync?.body)
      ? (invSync.body as Array<Record<string, unknown>>)
      : [];
    expect(invRows.some((r) => r["batch_number"] === "CLD-01")).toBe(true);
    errors.assertZeroErrors();
  });

  test("T4-S6: Sprint 0/1 Full Regression Sweep across Core Clinical & Billing Modules", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);

    await page.getByRole("link", { name: "Patients" }).click();
    await page.waitForURL("**/patients");
    await expect(page.getByRole("heading", { level: 1, name: "Patient registry" })).toBeVisible();

    await page.getByRole("link", { name: "Appointments" }).click();
    await page.waitForURL("**/appointments");
    await expect(
      page.getByRole("heading", { level: 1, name: "Appointments, OPD Queue & Doctor EMR" }),
    ).toBeVisible();

    await page.getByRole("link", { name: "Laboratory" }).click();
    await page.waitForURL("**/laboratory");
    await expect(
      page.getByRole("heading", { level: 1, name: "Laboratory, Pathology Nexus & Radiology" }),
    ).toBeVisible();

    await page.getByRole("link", { name: "Billing" }).click();
    await page.waitForURL("**/billing");
    await expect(
      page.getByRole("heading", { level: 1, name: "Billing, Accounts & Chitra Bill Flow" }),
    ).toBeVisible();

    await page.getByRole("link", { name: "Referrals" }).click();
    await page.waitForURL("**/referrals");
    await expect(
      page.getByRole("heading", { level: 1, name: "IPD Discharge & Referral Workspace" }),
    ).toBeVisible();

    await signOutCurrentUser(page);
    await loginAsDemoPatient(page);
    await expect(page.getByRole("heading", { level: 1, name: "My Health Portal" })).toBeVisible();
    errors.assertZeroErrors();
  });
});
