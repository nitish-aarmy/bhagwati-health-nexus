import { expect, test } from "@playwright/test";

import {
  loginAsDemoPatient,
  loginAsStaffAdmin,
  selectRadixOption,
  signOutCurrentUser,
} from "./helpers/auth";
import {
  attachRuntimeErrorGuard,
  readServerLocalDb,
  seedCleanBaselineDb,
  waitForLocalDbSync,
} from "./helpers/db";

test.describe("Sprint 0/1 Live Smoke Suite", () => {
  test("Landing CTAs route to staff and patient auth flows and sign in", async ({ page }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);

    await page.goto("/");
    await page.getByRole("link", { name: /Login as Staff/i }).click();
    await page.waitForURL("**/auth?login=staff");
    const signInPanel = page.getByRole("tabpanel", { name: "Sign in" });
    await expect(signInPanel.getByLabel("Email", { exact: true })).toBeVisible();

    await signInPanel.getByLabel("Email", { exact: true }).fill("admin@bhagwati.local");
    await signInPanel.getByLabel("Password", { exact: true }).fill("Admin#E2e-2026");
    await waitForLocalDbSync(page, async () => {
      await signInPanel.getByRole("button", { name: "Sign in" }).click();
    });
    await page.waitForURL("**/dashboard");
    await expect(page.getByRole("heading", { level: 1, name: /Good day/i })).toBeVisible();

    await signOutCurrentUser(page);
    errors.assertZeroErrors();
  });

  test("Patient portal IPD request creates tracking entry and persists across reload", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);

    await loginAsDemoPatient(page);

    await selectRadixOption(page, page.getByLabel("Visit type"), "IPD");
    await page.getByLabel("Preferred date/time").fill("2026-12-01T10:30");
    await page.getByLabel("Department").fill("Cardiology");
    await page.getByLabel("Reason").fill("Chest observation");
    await page.getByLabel("Preferred ward (for IPD)").fill("Private");

    await waitForLocalDbSync(page, async () => {
      await page.getByRole("button", { name: "Request OPD/IPD booking" }).click();
    });

    await expect(page.getByText("Appointment request submitted")).toBeVisible();
    await expect(page.getByText(/Private/i)).toBeVisible();
    await expect(page.getByText(/requested/i).first()).toBeVisible();

    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "My Health Portal" })).toBeVisible();
    await expect(page.getByText(/Private/i)).toBeVisible();
    await expect(page.getByText(/requested/i).first()).toBeVisible();

    const diskDb = await readServerLocalDb(page.request);
    expect(diskDb.tables.ipd_admissions.length).toBe(1);
    expect(String(diskDb.tables.ipd_admissions[0]?.["ward"]).toUpperCase()).toBe("PRIVATE");

    errors.assertZeroErrors();
  });

  test("Patients registry registers a new patient with UHID and filters via search", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: "Patients" }).click();
    await page.waitForURL("**/patients");
    await expect(page.getByRole("heading", { level: 1, name: "Patient registry" })).toBeVisible();

    await page.getByRole("button", { name: "Register patient" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("New patient registration")).toBeVisible();

    await dialog.getByLabel("Full name").fill("Ramesh Verma");
    await dialog.getByLabel("Mobile number").fill("9876543210");
    await dialog.getByLabel("Age").fill("45");
    await dialog.getByLabel("Gender").fill("male");
    await dialog.getByLabel("Blood group").fill("O+");

    await waitForLocalDbSync(page, async () => {
      await dialog.getByRole("button", { name: "Save patient" }).click();
    });

    await expect(page.getByText(/Registered Ramesh Verma/i)).toBeVisible();
    await page.getByLabel("Search patients").fill("Ramesh Verma");
    await expect(page.getByRole("heading", { level: 2, name: "Ramesh Verma" })).toBeVisible();

    await page.reload();
    await expect(page.getByRole("heading", { level: 2, name: "Ramesh Verma" })).toBeVisible();
    errors.assertZeroErrors();
  });

  test("Appointments booking and Doctor EMR consultation save Rx and print", async ({ page }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: "Appointments" }).click();
    await page.waitForURL("**/appointments");
    await expect(
      page.getByRole("heading", { level: 1, name: "Appointments, OPD Queue & Doctor EMR" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Book appointment" }).click();
    const bookDialog = page.getByRole("dialog");
    await selectRadixOption(
      page,
      bookDialog.getByRole("combobox").filter({ hasText: /Select patient/i }),
      /Demo Patient/i,
    );
    await bookDialog.getByLabel("Date & time").fill("2026-12-01T11:00");
    await bookDialog.getByLabel("Chief complaint / Reason").fill("High fever");

    await waitForLocalDbSync(page, async () => {
      await bookDialog.getByRole("button", { name: "Confirm booking" }).click();
    });
    await expect(page.getByText("Appointment booked")).toBeVisible();

    await page.getByRole("button", { name: "Consult / Rx" }).first().click();
    const emrDialog = page.getByRole("dialog");
    await expect(emrDialog.getByText(/OPD Consultation & Prescription/i)).toBeVisible();

    await emrDialog.getByLabel("Clinical Diagnosis").fill("Viral Pyrexia");
    await emrDialog
      .getByLabel("Vitals & Examination Notes (BP, Pulse, SpO2, Temp)")
      .fill("BP 120/80, Temp 101F");
    await emrDialog
      .getByLabel(/Prescription \(Medicines, Dosage & Duration\)/i)
      .fill("TAB PARACETAMOL 650MG - 1-1-1 x 5 DAYS");

    await waitForLocalDbSync(page, async () => {
      await emrDialog.getByRole("button", { name: "Save Consultation & Complete" }).click();
    });
    await expect(page.getByText("OPD consultation & prescription saved")).toBeVisible();
    await expect(page.getByText("Viral Pyrexia")).toBeVisible();

    const popupPromise = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Print Rx" }).first().click();
    const popup = await popupPromise;
    await popup.waitForLoadState("domcontentloaded");
    await expect(popup.locator("body")).toContainText(/Viral Pyrexia/i);
    await expect(popup.locator("body")).toContainText(/TAB PARACETAMOL 650MG/i);
    await popup.close();

    errors.assertZeroErrors();
  });

  test("Laboratory order with Chitra Bill auto-bill syncs invoice to Billing", async ({ page }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: "Laboratory" }).click();
    await page.waitForURL("**/laboratory");

    await page.getByRole("button", { name: "New lab order" }).click();
    const dialog = page.getByRole("dialog");
    await selectRadixOption(
      page,
      dialog.getByRole("combobox").filter({ hasText: /Select registered patient/i }),
      /Demo Patient/i,
    );
    await dialog.getByLabel("Test Name").fill("Complete Blood Count (CBC)");
    await dialog.getByLabel("Test Fee (INR)").fill("550");

    await waitForLocalDbSync(page, async () => {
      await dialog.getByRole("button", { name: "Create order" }).click();
    });

    await expect(page.getByText(/Lab order created & billed on/i)).toBeVisible();
    await expect(page.getByText("Complete Blood Count (CBC)").first()).toBeVisible();

    await page.getByRole("link", { name: "Billing" }).click();
    await page.waitForURL("**/billing");
    await expect(page.getByText(/Pathology \/ Lab: Complete Blood Count \(CBC\)/i)).toBeVisible();
    await expect(page.getByText("unpaid")).toBeVisible();

    errors.assertZeroErrors();
  });

  test("Billing creates Chitra Bill, marks invoice paid, and opens printable receipt", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: "Billing" }).click();
    await page.waitForURL("**/billing");

    await page.getByRole("button", { name: "New Chitra Bill" }).click();
    const dialog = page.getByRole("dialog");
    await selectRadixOption(
      page,
      dialog.getByRole("combobox").filter({ hasText: /Select registered patient/i }),
      /Demo Patient/i,
    );
    await dialog.getByLabel("Received Now (INR)").fill("0");

    await waitForLocalDbSync(page, async () => {
      await dialog.getByRole("button", { name: "Generate Chitra Bill" }).click();
    });
    await expect(page.getByText(/Chitra Bill .* generated/i)).toBeVisible();
    await expect(page.getByText("unpaid")).toBeVisible();

    await waitForLocalDbSync(page, async () => {
      await page.getByRole("button", { name: "Mark paid" }).first().click();
    });
    await expect(page.getByText("Payment recorded")).toBeVisible();
    await expect(page.getByText("paid", { exact: true })).toBeVisible();

    const popupPromise = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Print Receipt" }).first().click();
    const popup = await popupPromise;
    await popup.waitForLoadState("domcontentloaded");
    await expect(popup.locator("body")).toContainText("Demo Patient");
    await expect(popup.locator("body")).toContainText("OPD Consultation Fee");
    const printCount = await page.evaluate(
      () => (window as unknown as { __e2ePrintCount?: number }).__e2ePrintCount ?? 0,
    );
    expect(printCount).toBeGreaterThanOrEqual(1);
    await popup.close();

    errors.assertZeroErrors();
  });

  test("Referrals workspace selects patient, sets admission/discharge dates, and saves draft", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: "Referrals" }).click();
    await page.waitForURL("**/referrals");
    await expect(
      page.getByRole("heading", { level: 1, name: "IPD Discharge & Referral Workspace" }),
    ).toBeVisible();

    await selectRadixOption(
      page,
      page.getByRole("combobox").filter({ hasText: /Select patient to start draft/i }),
      /Demo Patient/i,
    );
    await page.getByLabel("Admission Date").fill("2026-11-20");
    await page.getByLabel("Discharge Date").fill("2026-11-25");

    await page.getByRole("button", { name: "Save as draft" }).click();
    await expect(page.getByText("Summary saved as draft")).toBeVisible();

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Summary saved", { exact: true })).toBeVisible();

    errors.assertZeroErrors();
  });
});
