import { expect, test } from "@playwright/test";

import {
  fillFieldByLabel,
  fillWardField,
  loginAsDemoPatient,
  loginAsStaffAdmin,
  resolveSelectTrigger,
  selectFieldOption,
  selectRadixOption,
  signOutCurrentUser,
} from "./helpers/auth";
import {
  attachRuntimeErrorGuard,
  dateOffsetISO,
  DEMO_PATIENT_ID,
  readServerLocalDb,
  seedCleanBaselineDb,
  waitForLocalDbSync,
  waitForServerDbMatch,
} from "./helpers/db";

test.describe("Tier 3: Cross-Feature Pairwise Interactions (P1-P10)", () => {
  test("T3-P1: Portal IPD Request -> Staff IPD Admit -> Portal Tracking", async ({ page }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);

    await loginAsDemoPatient(page);
    await selectRadixOption(page, page.getByLabel("Visit type"), "IPD");
    await page.getByLabel("Preferred date/time").fill("2026-12-01T10:00");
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
    await fillFieldByLabel(page, /Bed/i, "ICU-01");
    await fillFieldByLabel(page, /Attending Doctor/i, "Dr. Sushil Pander");
    await waitForLocalDbSync(page, async () => {
      await page
        .getByRole("button", { name: /Save|Confirm|Admit/i })
        .last()
        .click();
    });
    await signOutCurrentUser(page);

    await loginAsDemoPatient(page);
    await page.reload();
    const ipdSection = page.locator("section", {
      has: page.getByRole("heading", { name: "IPD tracking" }),
    });
    await expect(ipdSection.getByText(/ICU/i).first()).toBeVisible();
    await expect(ipdSection.getByText(/ICU-01/i)).toBeVisible();
    await expect(ipdSection.getByText(/admitted/i).first()).toBeVisible();
    errors.assertZeroErrors();
  });

  test("T3-P2: Staff IPD Discharge -> Referrals Prefill -> referral_summaries Persist", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page, (db) => {
      db.tables.ipd_admissions.push({
        id: "p2-adm-01",
        patient_id: DEMO_PATIENT_ID,
        appointment_id: null,
        admission_status: "admitted",
        ward: "Private",
        bed_number: "P-102",
        admitted_at: "2026-11-20T09:00:00.000Z",
        discharged_at: null,
        attending_doctor: "Dr. Sushil Pander",
        notes: "Recovering",
        nursing_notes: "Stable",
        doctor_notes: "Ready for discharge",
        created_at: "2026-11-20T09:00:00.000Z",
        updated_at: "2026-11-20T09:00:00.000Z",
      });
    });
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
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
    await expect(page.getByRole("combobox").filter({ hasText: "DISCHARGE" }).first()).toBeVisible();

    await waitForLocalDbSync(page, async () => {
      await page.getByRole("button", { name: "Save", exact: true }).click();
    });
    const savedDb = await waitForServerDbMatch(page.request, (db) => {
      expect(db.tables.referral_summaries.length).toBe(1);
      expect(db.tables.referral_summaries[0]?.["patient_id"]).toBe(DEMO_PATIENT_ID);
    });
    const summaryId = String(savedDb.tables.referral_summaries[0]?.["summary_id"] ?? "");
    expect(summaryId.length).toBeGreaterThan(0);

    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: "IPD Discharge & Referral Workspace" }),
    ).toBeVisible();

    const diskDb = await readServerLocalDb(page.request);
    expect(diskDb.tables.referral_summaries.length).toBe(1);
    expect(diskDb.tables.referral_summaries[0]?.["patient_id"]).toBe(DEMO_PATIENT_ID);

    const savedRow = page.locator("article, tr, li").filter({ hasText: summaryId }).first();
    await expect(savedRow).toBeVisible();
    await savedRow.getByRole("button", { name: /Load|Open|Resume|Edit/i }).click();
    await expect(page.getByText(/Demo Patient/i).first()).toBeVisible();
    errors.assertZeroErrors();
  });

  test("T3-P3: Doctor OPD Rx -> Pharmacy Dispense -> Stock Decrement -> Chitra Bill -> Portal", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page, (db) => {
      db.tables.pharmacy_inventory.push({
        id: "p3-inv-01",
        medicine_name: "Amoxicillin 500mg",
        batch_number: "AMX-P3",
        expiry_date: dateOffsetISO(120),
        stock_quantity: 30,
        reorder_level: 5,
        unit_price: 25,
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
    await bookDialog.getByLabel("Date & time").fill("2026-12-01T10:30");
    await waitForLocalDbSync(page, async () => {
      await bookDialog.getByRole("button", { name: "Confirm booking" }).click();
    });

    await page.getByRole("button", { name: "Consult / Rx" }).first().click();
    const emrDialog = page.getByRole("dialog");
    await emrDialog
      .getByLabel(/Prescription \(Medicines, Dosage & Duration\)/i)
      .fill("CAP AMOXICILLIN 500MG - 1-0-1 x 5 DAYS");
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
    await expect(dispDialog.getByText(/CAP AMOXICILLIN 500MG/i)).toBeVisible();
    await selectFieldOption(
      page,
      dispDialog,
      /Medicine|Batch/i,
      /Amoxicillin 500mg/i,
      /Select.*batch|Select.*medicine/i,
    );
    await fillFieldByLabel(dispDialog, /Quantity/i, "10");
    await waitForLocalDbSync(page, async () => {
      await dispDialog
        .getByRole("button", { name: /Dispense|Confirm|Bill/i })
        .last()
        .click();
    });

    const syncedDb = await waitForServerDbMatch(page.request, (db) => {
      expect(db.tables.pharmacy_inventory[0]?.["stock_quantity"]).toBe(20);
      expect(db.tables.invoices.length).toBe(1);
    });
    const invoice = syncedDb.tables.invoices[0];
    const invoiceNumber = String(invoice?.["invoice_number"] ?? "");
    expect(invoiceNumber).toMatch(/^(?:BH-)?INV-\d{4}-\d+$/i);
    expect(invoice?.["total"]).toBe(250);

    await page.getByRole("link", { name: "Billing" }).click();
    await page.waitForURL("**/billing");
    await expect(page.getByText(/Amoxicillin 500mg.*AMX-P3/i)).toBeVisible();
    await signOutCurrentUser(page);

    await loginAsDemoPatient(page);
    await expect(page.getByText(invoiceNumber)).toBeVisible();
    await expect(page.getByText(/INV-\d{4}-\d+/i).first()).toBeVisible();
    errors.assertZeroErrors();
  });

  test("T3-P4: Pharmacy Partial Dispense -> Billing Mark Paid -> Portal Receipt Print", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page, (db) => {
      db.tables.pharmacy_inventory.push({
        id: "p4-inv-01",
        medicine_name: "Cefixime 200mg",
        batch_number: "CEF-P4",
        expiry_date: dateOffsetISO(150),
        stock_quantity: 20,
        reorder_level: 5,
        unit_price: 50,
        gst_percent: 0,
      });
    });
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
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
      /Cefixime 200mg/i,
      /Select.*batch|Select.*medicine/i,
    );
    await fillFieldByLabel(dispDialog, /Quantity/i, "4");
    await fillFieldByLabel(dispDialog, /Paid|Received/i, "100");
    await waitForLocalDbSync(page, async () => {
      await dispDialog
        .getByRole("button", { name: /Dispense|Confirm|Bill/i })
        .last()
        .click();
    });

    await waitForServerDbMatch(page.request, (db) => {
      expect(db.tables.invoices.length).toBe(1);
      expect(db.tables.invoices[0]?.["status"]).toBe("partial");
    });

    await page.getByRole("link", { name: "Billing" }).click();
    await page.waitForURL("**/billing");
    await expect(page.getByText("partial")).toBeVisible();
    await waitForLocalDbSync(page, async () => {
      await page.getByRole("button", { name: "Mark paid" }).first().click();
    });
    await expect(page.getByText("paid", { exact: true })).toBeVisible();
    await signOutCurrentUser(page);

    await loginAsDemoPatient(page);
    const popupPromise = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Print Receipt" }).first().click();
    const popup = await popupPromise;
    await popup.waitForLoadState("domcontentloaded");
    await expect(popup.locator("body")).toContainText(/Cefixime 200mg/i);
    await popup.close();
    errors.assertZeroErrors();
  });

  test("T3-P5: New Patient -> Direct IPD Admission -> Lab Order -> Pharmacy -> Discharge", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page, (db) => {
      db.tables.pharmacy_inventory.push({
        id: "p5-inv-01",
        medicine_name: "Azithromycin 500mg",
        batch_number: "AZM-P5",
        expiry_date: dateOffsetISO(180),
        stock_quantity: 40,
        reorder_level: 5,
        unit_price: 40,
        gst_percent: 0,
      });
    });
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: "Patients" }).click();
    await page.waitForURL("**/patients");
    await page.getByRole("button", { name: "Register patient" }).click();
    const patDialog = page.getByRole("dialog");
    await patDialog.getByLabel("Full name").fill("Kiran Patel");
    await patDialog.getByLabel("Mobile number").fill("9876500099");
    await waitForLocalDbSync(page, async () => {
      await patDialog.getByRole("button", { name: "Save patient" }).click();
    });

    await page.getByRole("link", { name: /IPD/i }).click();
    await page.waitForURL("**/ipd");
    await page
      .getByRole("button", {
        name: /New Direct Admission|New Admission|Admit Patient|Direct Admit/i,
      })
      .click();
    const ipdDialog = page.getByRole("dialog");
    await selectFieldOption(page, ipdDialog, /Patient/i, /Kiran Patel/i, /Select.*patient/i);
    await fillWardField(page, ipdDialog, "Private");
    await fillFieldByLabel(ipdDialog, /Bed/i, "P-505");
    await waitForLocalDbSync(page, async () => {
      await ipdDialog
        .getByRole("button", { name: /Admit|Create|Save/i })
        .last()
        .click();
    });

    await page.getByRole("link", { name: "Laboratory" }).click();
    await page.waitForURL("**/laboratory");
    await page.getByRole("button", { name: "New lab order" }).click();
    const labDialog = page.getByRole("dialog");
    await selectRadixOption(
      page,
      labDialog.getByRole("combobox").filter({ hasText: /Select registered patient/i }),
      /Kiran Patel/i,
    );
    await labDialog.getByLabel("Test Fee (INR)").fill("450");
    await waitForLocalDbSync(page, async () => {
      await labDialog.getByRole("button", { name: "Create order" }).click();
    });
    await expect(page.getByText("Complete Blood Count (CBC)").first()).toBeVisible();

    await page.getByRole("link", { name: /Pharmacy/i }).click();
    await page.waitForURL("**/pharmacy");
    await page
      .getByRole("button", { name: /Dispense/i })
      .first()
      .click();
    const dispDialog = page.getByRole("dialog");
    await selectFieldOption(page, dispDialog, /Patient/i, /Kiran Patel/i, /Select.*patient/i);
    await selectFieldOption(
      page,
      dispDialog,
      /Medicine|Batch/i,
      /Azithromycin 500mg/i,
      /Select.*batch|Select.*medicine/i,
    );
    await fillFieldByLabel(dispDialog, /Quantity/i, "3");
    await waitForLocalDbSync(page, async () => {
      await dispDialog
        .getByRole("button", { name: /Dispense|Confirm|Bill/i })
        .last()
        .click();
    });

    await page.getByRole("link", { name: /IPD/i }).click();
    await page.waitForURL("**/ipd");
    const kiranCard = page
      .locator("article, tr, li")
      .filter({ hasText: /Kiran Patel/i })
      .first();
    await expect(kiranCard).toBeVisible();
    await kiranCard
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

    await kiranCard
      .getByRole("button", { name: /Discharge Summary|Handoff/i })
      .first()
      .click();
    await page.waitForURL("**/referrals**");
    await waitForLocalDbSync(page, async () => {
      await page.getByRole("button", { name: "Save", exact: true }).click();
    });

    await waitForServerDbMatch(page.request, (diskDb) => {
      const kiran = diskDb.tables.patients.find((p) =>
        /^Kiran Patel$/i.test(String(p["full_name"] ?? "")),
      );
      expect(kiran).toBeDefined();
      expect(
        diskDb.tables.ipd_admissions.some(
          (a) => a["bed_number"] === "P-505" && a["admission_status"] === "discharged",
        ),
      ).toBe(true);
      expect(diskDb.tables.lab_orders.some((l) => l["patient_id"] === kiran?.["id"])).toBe(true);
      expect(diskDb.tables.pharmacy_dispenses.some((d) => d["patient_id"] === kiran?.["id"])).toBe(
        true,
      );
      expect(
        diskDb.tables.referral_summaries.some((s) =>
          /Kiran Patel/i.test(String(s["patient_name"] ?? "")),
        ),
      ).toBe(true);
    });
    errors.assertZeroErrors();
  });

  test("T3-P6: Expired Batch Blocked Dispense -> Fallback Valid Batch Succeeds & Bills", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page, (db) => {
      db.tables.pharmacy_inventory.push(
        {
          id: "p6-exp",
          medicine_name: "Dolo 650",
          batch_number: "DOLO-EXP",
          expiry_date: dateOffsetISO(-3),
          stock_quantity: 20,
          reorder_level: 5,
          unit_price: 20,
          gst_percent: 0,
        },
        {
          id: "p6-valid",
          medicine_name: "Dolo 650",
          batch_number: "DOLO-OK",
          expiry_date: dateOffsetISO(180),
          stock_quantity: 20,
          reorder_level: 5,
          unit_price: 20,
          gst_percent: 0,
        },
      );
    });
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: /Pharmacy/i }).click();
    await page.waitForURL("**/pharmacy");

    await page
      .getByRole("button", { name: /Dispense/i })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await selectFieldOption(page, dialog, /Patient/i, /Demo Patient/i, /Select.*patient/i);

    const batchTrigger = await resolveSelectTrigger(
      dialog,
      /Medicine|Batch/i,
      /Select.*batch|Select.*medicine/i,
    );
    await batchTrigger.click();
    const listbox = page.getByRole("listbox");
    await expect(listbox).toBeVisible();
    await expect(page.getByRole("option", { name: /DOLO-OK/i })).toBeVisible();

    const expOpt = page.getByRole("option", { name: /DOLO-EXP/i });
    if ((await expOpt.count()) > 0 && !(await expOpt.isDisabled())) {
      await expOpt.click();
      await fillFieldByLabel(dialog, /Quantity/i, "2");
      await dialog
        .getByRole("button", { name: /Dispense|Confirm|Bill/i })
        .last()
        .click();
      await expect(
        page
          .locator("[data-sonner-toast], [role='alert']")
          .filter({ hasText: /expired|cannot dispense|blocked/i })
          .first(),
      ).toBeVisible();
    } else if ((await expOpt.count()) > 0) {
      await expect(expOpt).toBeDisabled();
      await page.keyboard.press("Escape");
    } else {
      await expect(listbox).not.toContainText(/DOLO-EXP/i);
      await page.keyboard.press("Escape");
    }

    await selectFieldOption(
      page,
      dialog,
      /Medicine|Batch/i,
      /DOLO-OK/i,
      /Select.*batch|Select.*medicine/i,
    );
    await fillFieldByLabel(dialog, /Quantity/i, "5");
    await waitForLocalDbSync(page, async () => {
      await dialog
        .getByRole("button", { name: /Dispense|Confirm|Bill/i })
        .last()
        .click();
    });

    await waitForServerDbMatch(page.request, (diskDb) => {
      const expBatch = diskDb.tables.pharmacy_inventory.find((i) => i["id"] === "p6-exp");
      const okBatch = diskDb.tables.pharmacy_inventory.find((i) => i["id"] === "p6-valid");
      expect(expBatch?.["stock_quantity"]).toBe(20);
      expect(okBatch?.["stock_quantity"]).toBe(15);
      expect(diskDb.tables.invoices.length).toBe(1);
    });
    errors.assertZeroErrors();
  });

  test("T3-P7: IPD Bed Conflict -> Discharge Frees Bed -> Re-allocation Succeeds", async ({
    page,
  }) => {
    const secondPatientId = "77777777-7777-4777-8777-777777777777";
    await seedCleanBaselineDb(page, (db) => {
      db.tables.patients.push({
        id: secondPatientId,
        uhid: "BH-26-001009",
        full_name: "Turn Over Patient",
        age: 50,
        gender: "male",
        phone: "+919999999909",
      });
      db.tables.ipd_admissions.push(
        {
          id: "p7-adm-1",
          patient_id: DEMO_PATIENT_ID,
          admission_status: "admitted",
          ward: "General",
          bed_number: "G-01",
          admitted_at: "2026-11-24T08:00:00.000Z",
          attending_doctor: "Dr. Sushil Pander",
        },
        {
          id: "p7-adm-2",
          patient_id: secondPatientId,
          admission_status: "requested",
          ward: "General",
          bed_number: null,
          admitted_at: "2026-11-27T08:00:00.000Z",
        },
      );
    });
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: /IPD/i }).click();
    await page.waitForURL("**/ipd");

    const secondCard = page.locator("article, tr, li").filter({ hasText: "Turn Over Patient" });
    await expect(secondCard.first()).toBeVisible();
    await secondCard
      .first()
      .getByRole("button", { name: /Admit|Assign|Manage|Edit/i })
      .first()
      .click();
    await fillFieldByLabel(page, /Bed/i, "G-01");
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
        .getByRole("button", { name: /Save|Confirm|Admit/i })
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

    await secondCard
      .first()
      .getByRole("button", { name: /Admit|Assign|Manage|Edit/i })
      .first()
      .click();
    await fillFieldByLabel(page, /Bed/i, "G-01");
    await waitForLocalDbSync(page, async () => {
      await page
        .getByRole("button", { name: /Save|Confirm|Admit/i })
        .last()
        .click();
    });

    await waitForServerDbMatch(page.request, (diskDb) => {
      const secondAdm = diskDb.tables.ipd_admissions.find((a) => a["id"] === "p7-adm-2");
      expect(secondAdm?.["bed_number"]).toBe("G-01");
      expect(secondAdm?.["admission_status"]).toBe("admitted");
    });
    errors.assertZeroErrors();
  });

  test("T3-P8: Referrals Save -> Administration Cloud Sync Upserts Sprint 2 Tables", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page, (db) => {
      db.tables.pharmacy_inventory.push({
        id: "p8-inv-01",
        medicine_name: "Sync Med",
        batch_number: "SYNC-01",
        expiry_date: dateOffsetISO(120),
        stock_quantity: 10,
        reorder_level: 2,
        unit_price: 15,
        gst_percent: 0,
      });
    });
    const errors = attachRuntimeErrorGuard(page);
    const syncRequests: Array<{ table: string; url: string; body: unknown }> = [];

    await page.route("https://mock-cloud.supabase.co/**", async (route) => {
      const url = route.request().url();
      const method = route.request().method();
      if (url.includes("/rest/v1/") && method === "POST") {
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

    await page.getByRole("link", { name: "Administration" }).click();
    await page.getByLabel("Supabase Project URL").fill("https://mock-cloud.supabase.co");
    await page.getByLabel("Supabase Publishable / Anon Key").fill("mock-key-p8");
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
    expect(invRows.some((r) => r["batch_number"] === "SYNC-01")).toBe(true);
    errors.assertZeroErrors();
  });

  test("T3-P9: RBAC Matrix across Sprint 1 & Sprint 2 Routes", async ({ page }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
    for (const staffRoute of ["/ipd", "/pharmacy", "/referrals", "/billing"]) {
      await page.goto(staffRoute);
      expect(page.url()).toContain(staffRoute);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
    await signOutCurrentUser(page);

    await loginAsDemoPatient(page);
    for (const restrictedRoute of ["/ipd", "/pharmacy", "/referrals", "/administration"]) {
      await page.goto(restrictedRoute);
      await page.waitForURL("**/portal");
      await expect(page.getByRole("heading", { level: 1, name: "My Health Portal" })).toBeVisible();
    }
    errors.assertZeroErrors();
  });

  test("T3-P10: Audit Trail captures IPD, Pharmacy, and Referral mutations in /api/local-db", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page, (db) => {
      db.tables.pharmacy_inventory.push({
        id: "p10-inv-01",
        medicine_name: "Audit Med",
        batch_number: "AUD-01",
        expiry_date: dateOffsetISO(180),
        stock_quantity: 15,
        reorder_level: 5,
        unit_price: 20,
        gst_percent: 0,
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
    const ipdDialog = page.getByRole("dialog");
    await selectFieldOption(page, ipdDialog, /Patient/i, /Demo Patient/i, /Select.*patient/i);
    await fillFieldByLabel(ipdDialog, /Bed/i, "G-99");
    await waitForLocalDbSync(page, async () => {
      await ipdDialog
        .getByRole("button", { name: /Admit|Create|Save/i })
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
      /Audit Med/i,
      /Select.*batch|Select.*medicine/i,
    );
    await fillFieldByLabel(dispDialog, /Quantity/i, "2");
    await waitForLocalDbSync(page, async () => {
      await dispDialog
        .getByRole("button", { name: /Dispense|Confirm|Bill/i })
        .last()
        .click();
    });

    await page.getByRole("link", { name: "Referrals" }).click();
    await page.waitForURL("**/referrals");
    await selectRadixOption(
      page,
      page.getByRole("combobox").filter({ hasText: /Select patient to start draft/i }),
      /Demo Patient/i,
    );
    await waitForLocalDbSync(page, async () => {
      await page.getByRole("button", { name: "Save", exact: true }).click();
    });

    const diskDb = await waitForServerDbMatch(page.request, (db) => {
      const entities = db.tables.audit_logs.map((log) => String(log["entity"] ?? ""));
      expect(entities).toContain("ipd_admissions");
      expect(entities.some((e) => e === "pharmacy_dispenses" || e === "pharmacy_inventory")).toBe(
        true,
      );
      expect(entities).toContain("referral_summaries");
    });
    expect(diskDb.tables.audit_logs.length).toBeGreaterThanOrEqual(3);
    errors.assertZeroErrors();
  });
});
