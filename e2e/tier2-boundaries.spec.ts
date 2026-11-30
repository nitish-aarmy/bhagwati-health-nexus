import { expect, test } from "@playwright/test";

import {
  DEMO_PATIENT_CREDS,
  fillFieldByLabel,
  fillWardField,
  loginAsDemoPatient,
  loginAsStaffAdmin,
  resolveSelectTrigger,
  selectFieldOption,
  selectRadixOption,
  signOutCurrentUser,
  STAFF_ADMIN_CREDS,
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

test.describe("Tier 2: Boundary & Negative Cases (F1-F8)", () => {
  test.describe("F1: Auth & RBAC Boundaries", () => {
    test("T2-F1-01: Invalid password on staff sign-in shows error toast and stays on /auth", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await page.goto("/auth?login=staff", { waitUntil: "networkidle" });
      const panel = page.getByRole("tabpanel", { name: "Sign in" });
      await panel.getByLabel("Email", { exact: true }).fill(STAFF_ADMIN_CREDS.email);
      await panel.getByLabel("Password", { exact: true }).fill("WrongPassword@999");
      await panel.getByRole("button", { name: "Sign in" }).click();

      await expect(page.getByText(/Invalid|incorrect|credentials/i)).toBeVisible();
      expect(page.url()).toContain("/auth");
      errors.assertZeroErrors();
    });

    test("T2-F1-02: Patient registration rejects short 9-digit mobile or short password", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await page.goto("/auth?login=patient", { waitUntil: "networkidle" });
      await page.getByRole("tab", { name: "Register" }).click();
      const panel = page.getByRole("tabpanel", { name: "Register" });

      await panel.getByLabel("Full name", { exact: true }).fill("Test User");
      await panel.getByLabel("Mobile number", { exact: true }).fill("123456789");
      await panel.getByLabel("Password", { exact: true }).fill("short");
      await panel.getByRole("button", { name: "Create account" }).click();

      await expect(page.getByText(/Enter a valid (?:10-digit )?mobile number/i)).toBeVisible();

      await panel.getByLabel("Mobile number", { exact: true }).fill("9876543210");
      await panel.getByRole("button", { name: "Create account" }).click();
      await expect(page.getByText(/Password must be at least 8 characters/i)).toBeVisible();

      expect(page.url()).toContain("/auth");
      const diskDb = await readServerLocalDb(page.request);
      expect(diskDb.auth_users.length).toBe(2);
      errors.assertZeroErrors();
    });

    test("T2-F1-03: Unauthenticated direct visits to /ipd, /pharmacy, and /portal redirect to /auth", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      for (const route of ["/ipd", "/pharmacy", "/portal"]) {
        await page.goto(route);
        await page.waitForURL("**/auth**");
        await expect(page.getByRole("tab", { name: "Sign in" })).toBeVisible();
      }

      errors.assertZeroErrors();
    });

    test("T2-F1-04: Sign-out clears session_user_id and returns user to /auth", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await signOutCurrentUser(page);
      await page.goto("/dashboard");
      await page.waitForURL("**/auth**");
      errors.assertZeroErrors();
    });

    test("T2-F1-05: Reset Password never shows an OTP on screen (offline mode asks for an administrator)", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await page.goto("/auth?login=patient", { waitUntil: "networkidle" });
      await page.getByRole("tab", { name: "Reset Password" }).click();
      const panel = page.getByRole("tabpanel", { name: "Reset Password" });
      await panel.getByLabel("Registered mobile number").fill(DEMO_PATIENT_CREDS.mobile);
      await panel.getByRole("button", { name: "Send OTP" }).click();

      await expect(page.getByText(/ask the hospital administrator/i)).toBeVisible();
      await expect(page.getByText(/OTP:?\s*\d{6}/i)).toHaveCount(0);
      errors.assertZeroErrors();
    });
  });

  test.describe("F2: Patient Portal IPD Boundaries", () => {
    test("T2-F2-01: Missing scheduled_at blocks IPD booking form submission", async ({ page }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsDemoPatient(page);
      await selectRadixOption(page, page.getByLabel("Visit type"), "IPD");
      await page.getByLabel("Preferred ward (for IPD)").fill("General");
      await page.getByRole("button", { name: "Request OPD/IPD booking" }).click();

      const diskDb = await readServerLocalDb(page.request);
      expect(diskDb.tables.ipd_admissions.length).toBe(0);
      errors.assertZeroErrors();
    });

    test("T2-F2-02: Empty preferred ward falls back cleanly to Ward pending on portal", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsDemoPatient(page);
      await selectRadixOption(page, page.getByLabel("Visit type"), "IPD");
      await page.getByLabel("Preferred date/time").fill("2026-12-05T11:00");
      await page.getByLabel("Reason").fill("Observation");

      await waitForLocalDbSync(page, async () => {
        await page.getByRole("button", { name: "Request OPD/IPD booking" }).click();
      });

      await expect(page.getByText("Ward pending")).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T2-F2-03: Mixed/uppercase legacy preferred ward ('icu' / 'PRIVATE') normalizes on staff IPD board", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.ipd_admissions.push({
          id: "ipd-legacy-ward",
          patient_id: DEMO_PATIENT_ID,
          appointment_id: null,
          admission_status: "requested",
          ward: "icu",
          bed_number: null,
          admitted_at: "2026-11-27T08:00:00.000Z",
          discharged_at: null,
          attending_doctor: null,
          notes: null,
          nursing_notes: null,
          doctor_notes: null,
          created_at: "2026-11-27T08:00:00.000Z",
          updated_at: "2026-11-27T08:00:00.000Z",
        });
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /IPD/i }).click();
      await page.waitForURL("**/ipd");
      await expect(page.getByText(/\bICU\b/).first()).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T2-F2-04: Cancelled IPD admission reflects cancelled status in portal tracking", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.ipd_admissions.push({
          id: "ipd-cancel-01",
          patient_id: DEMO_PATIENT_ID,
          appointment_id: null,
          admission_status: "cancelled",
          ward: "General",
          bed_number: null,
          admitted_at: "2026-11-27T08:00:00.000Z",
          discharged_at: null,
          attending_doctor: null,
          notes: "Cancelled by patient",
          nursing_notes: null,
          doctor_notes: null,
          created_at: "2026-11-27T08:00:00.000Z",
          updated_at: "2026-11-27T09:00:00.000Z",
        });
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsDemoPatient(page);
      const ipdSection = page.locator("section", {
        has: page.getByRole("heading", { name: "IPD tracking" }),
      });
      await expect(ipdSection.getByText(/cancelled/i)).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T2-F2-05: Portal IPD request survives full browser reload via /api/local-db", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsDemoPatient(page);
      await selectRadixOption(page, page.getByLabel("Visit type"), "IPD");
      await page.getByLabel("Preferred date/time").fill("2026-12-06T09:00");
      await page.getByLabel("Preferred ward (for IPD)").fill("General");

      await waitForLocalDbSync(page, async () => {
        await page.getByRole("button", { name: "Request OPD/IPD booking" }).click();
      });

      await page.reload();
      await expect(page.getByText(/General/i).first()).toBeVisible();
      await expect(page.getByText(/requested/i).first()).toBeVisible();
      errors.assertZeroErrors();
    });
  });

  test.describe("F3: Staff IPD Ward & Bed Boundaries", () => {
    test("T2-F3-01: Missing ward or bed number is blocked when admitting an IPD patient", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.ipd_admissions.push({
          id: "ipd-missing-bed",
          patient_id: DEMO_PATIENT_ID,
          appointment_id: null,
          admission_status: "requested",
          ward: null,
          bed_number: null,
          admitted_at: "2026-11-27T08:00:00.000Z",
          discharged_at: null,
          attending_doctor: null,
          notes: null,
          nursing_notes: null,
          doctor_notes: null,
          created_at: "2026-11-27T08:00:00.000Z",
          updated_at: "2026-11-27T08:00:00.000Z",
        });
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /IPD/i }).click();
      await page.waitForURL("**/ipd");

      await page
        .getByRole("button", { name: /Admit|Assign|Manage|Edit/i })
        .first()
        .click();
      await fillFieldByLabel(page, /Bed/i, "");
      await page
        .getByRole("button", { name: /Save|Confirm|Admit/i })
        .last()
        .click();

      if ((await page.getByRole("dialog").count()) > 0) {
        await expect(page.getByRole("dialog").last()).toBeVisible();
      }
      const hasInvalid = (await page.locator("input:invalid, textarea:invalid").count()) > 0;
      if (!hasInvalid) {
        await expect(
          page
            .locator("[data-sonner-toast], [role='alert']")
            .filter({ hasText: /required|enter|select|missing|invalid/i })
            .first(),
        ).toBeVisible();
      }
      await waitForServerDbMatch(page.request, (diskDb) => {
        expect(diskDb.tables.ipd_admissions[0]?.["admission_status"]).toBe("requested");
      });
      errors.assertZeroErrors();
    });

    test("T2-F3-02: Duplicate active bed conflict in same ward is prevented", async ({ page }) => {
      const secondPatientId = "55555555-5555-4555-8555-555555555555";
      await seedCleanBaselineDb(page, (db) => {
        db.tables.patients.push({
          id: secondPatientId,
          uhid: "BH-26-001002",
          full_name: "Second Patient",
          age: 40,
          gender: "male",
          phone: "+919999999903",
          created_at: "2026-11-27T08:00:00.000Z",
          updated_at: "2026-11-27T08:00:00.000Z",
        });
        db.tables.ipd_admissions.push(
          {
            id: "ipd-active-bed",
            patient_id: DEMO_PATIENT_ID,
            appointment_id: null,
            admission_status: "admitted",
            ward: "General",
            bed_number: "G-01",
            admitted_at: "2026-11-27T08:00:00.000Z",
            discharged_at: null,
            attending_doctor: "Dr. Sushil Pander",
            notes: null,
            nursing_notes: null,
            doctor_notes: null,
            created_at: "2026-11-27T08:00:00.000Z",
            updated_at: "2026-11-27T08:00:00.000Z",
          },
          {
            id: "ipd-second-req",
            patient_id: secondPatientId,
            appointment_id: null,
            admission_status: "requested",
            ward: "General",
            bed_number: null,
            admitted_at: "2026-11-27T09:00:00.000Z",
            discharged_at: null,
            attending_doctor: null,
            notes: null,
            nursing_notes: null,
            doctor_notes: null,
            created_at: "2026-11-27T09:00:00.000Z",
            updated_at: "2026-11-27T09:00:00.000Z",
          },
        );
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /IPD/i }).click();
      await page.waitForURL("**/ipd");

      const secondCard = page.locator("article, tr, li").filter({ hasText: "Second Patient" });
      await expect(secondCard.first()).toBeVisible();
      await secondCard
        .first()
        .getByRole("button", { name: /Admit|Assign|Manage|Edit/i })
        .first()
        .click();
      await fillWardField(page, page, "General");
      await fillFieldByLabel(page, /Bed/i, "G-01");
      // The form blocks a duplicate active bed before submit: inline conflict
      // message + disabled save button.
      const dialog = page.getByRole("dialog");
      await expect(
        dialog.getByText(/occupied|conflict|already assigned|unavailable/i).first(),
      ).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: /Save|Confirm|Admit/i }).last(),
      ).toBeDisabled();
      errors.assertZeroErrors();
    });

    test("T2-F3-03: Discharged or cancelled bed becomes reusable for next admission", async ({
      page,
    }) => {
      const secondPatientId = "55555555-5555-4555-8555-555555555556";
      await seedCleanBaselineDb(page, (db) => {
        db.tables.patients.push({
          id: secondPatientId,
          uhid: "BH-26-001003",
          full_name: "Realloc Patient",
          age: 35,
          gender: "female",
          phone: "+919999999904",
          created_at: "2026-11-27T08:00:00.000Z",
          updated_at: "2026-11-27T08:00:00.000Z",
        });
        db.tables.ipd_admissions.push(
          {
            id: "ipd-prev-discharged",
            patient_id: DEMO_PATIENT_ID,
            appointment_id: null,
            admission_status: "discharged",
            ward: "General",
            bed_number: "G-05",
            admitted_at: "2026-11-20T08:00:00.000Z",
            discharged_at: "2026-11-26T08:00:00.000Z",
            attending_doctor: "Dr. Sushil Pander",
            notes: null,
            nursing_notes: null,
            doctor_notes: null,
            created_at: "2026-11-20T08:00:00.000Z",
            updated_at: "2026-11-26T08:00:00.000Z",
          },
          {
            id: "ipd-next-req",
            patient_id: secondPatientId,
            appointment_id: null,
            admission_status: "requested",
            ward: "General",
            bed_number: null,
            admitted_at: "2026-11-27T09:00:00.000Z",
            discharged_at: null,
            attending_doctor: null,
            notes: null,
            nursing_notes: null,
            doctor_notes: null,
            created_at: "2026-11-27T09:00:00.000Z",
            updated_at: "2026-11-27T09:00:00.000Z",
          },
        );
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /IPD/i }).click();
      await page.waitForURL("**/ipd");

      const nextCard = page.locator("article, tr, li").filter({ hasText: "Realloc Patient" });
      await expect(nextCard.first()).toBeVisible();
      await nextCard
        .first()
        .getByRole("button", { name: /Admit|Assign|Manage|Edit/i })
        .first()
        .click();
      await fillWardField(page, page, "General");
      await fillFieldByLabel(page, /Bed/i, "G-05");
      await waitForLocalDbSync(page, async () => {
        await page
          .getByRole("button", { name: /Save|Confirm|Admit/i })
          .last()
          .click();
      });

      await waitForServerDbMatch(page.request, (diskDb) => {
        const nextRow = diskDb.tables.ipd_admissions.find((r) => r["id"] === "ipd-next-req");
        expect(nextRow?.["bed_number"]).toBe("G-05");
        expect(nextRow?.["admission_status"]).toBe("admitted");
      });
      errors.assertZeroErrors();
    });

    test("T2-F3-04: IPD ward, bed, status, and notes persist across reload via /api/local-db", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.ipd_admissions.push({
          id: "ipd-persist-01",
          patient_id: DEMO_PATIENT_ID,
          appointment_id: null,
          admission_status: "requested",
          ward: "Private",
          bed_number: null,
          admitted_at: "2026-11-27T08:00:00.000Z",
          discharged_at: null,
          attending_doctor: null,
          notes: null,
          nursing_notes: null,
          doctor_notes: null,
          created_at: "2026-11-27T08:00:00.000Z",
          updated_at: "2026-11-27T08:00:00.000Z",
        });
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /IPD/i }).click();
      await page.waitForURL("**/ipd");

      await page
        .getByRole("button", { name: /Admit|Assign|Manage|Edit/i })
        .first()
        .click();
      await fillFieldByLabel(page, /Bed/i, "P-301");
      await fillFieldByLabel(page, /Nursing Notes/i, "Hourly vitals chart");
      await waitForLocalDbSync(page, async () => {
        await page
          .getByRole("button", { name: /Save|Confirm|Admit/i })
          .last()
          .click();
      });

      await page.reload();
      await expect(page.getByText("P-301").first()).toBeVisible();
      await expect(page.getByText("Hourly vitals chart")).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T2-F3-05: Direct walk-in IPD admission can be created without prior portal request", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /IPD/i }).click();
      await page.waitForURL("**/ipd");

      await page
        .getByRole("button", {
          name: /New Direct Admission|New Admission|Admit Patient|Direct Admit/i,
        })
        .click();
      const dialog = page.getByRole("dialog");
      await selectFieldOption(page, dialog, /Patient/i, /Demo Patient/i, /Select.*patient/i);
      await fillWardField(page, dialog, "ICU");
      await fillFieldByLabel(dialog, /Bed/i, "ICU-09");

      await waitForLocalDbSync(page, async () => {
        await dialog
          .getByRole("button", { name: /Admit|Create|Save/i })
          .last()
          .click();
      });

      await expect(page.getByText("ICU-09").first()).toBeVisible();
      errors.assertZeroErrors();
    });
  });

  test.describe("F4: IPD-to-Discharge Handoff Boundaries", () => {
    test("T2-F4-01: Direct visit to /referrals without search params starts with clean draft", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: "Referrals" }).click();
      await page.waitForURL("**/referrals");

      await expect(
        page.getByRole("combobox").filter({ hasText: /Select patient to start draft/i }),
      ).toBeVisible();
      await expect(page.getByLabel("Admission Date")).toHaveValue("");
      errors.assertZeroErrors();
    });

    test("T2-F4-02: Unknown patientId query parameter on /referrals does not crash page", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.goto("/referrals?patientId=non-existent-id-999&mode=discharge_summary");
      await expect(
        page.getByRole("heading", { level: 1, name: "IPD Discharge & Referral Workspace" }),
      ).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T2-F4-03: Empty optional handoff params do not overwrite existing customized draft fields", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.goto("/referrals");
      await selectRadixOption(
        page,
        page.getByRole("combobox").filter({ hasText: /Select patient to start draft/i }),
        /Demo Patient/i,
      );
      await page.getByLabel("Other Advice").fill("Existing custom clinical note");
      await page.getByRole("button", { name: "Save as draft" }).click();

      await page.goto(`/referrals?patientId=${DEMO_PATIENT_ID}&mode=discharge_summary`);
      await expect(page.getByLabel("Other Advice")).toHaveValue(/^Existing custom clinical note$/i);
      errors.assertZeroErrors();
    });

    test("T2-F4-04: Handoff preserves ward and bedNumber context alongside dates", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.goto(
        `/referrals?patientId=${DEMO_PATIENT_ID}&admissionId=adm-99&mode=discharge_summary&admittedAt=2026-11-21&dischargedAt=2026-11-26&ward=ICU&bedNumber=ICU-07`,
      );
      await expect(page.getByLabel("Admission Date")).toHaveValue("2026-11-21");
      await expect(page.getByLabel("Discharge Date")).toHaveValue("2026-11-26");
      await expect(page.getByText(/ICU|ICU-07/i).first()).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T2-F4-05: Reloading /referrals with handoff search params remains stable with zero errors", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.goto(
        `/referrals?patientId=${DEMO_PATIENT_ID}&admissionId=adm-reload&mode=discharge_summary&admittedAt=2026-11-22`,
      );
      await page.reload();
      await expect(
        page.getByRole("heading", { level: 1, name: "IPD Discharge & Referral Workspace" }),
      ).toBeVisible();
      await expect(page.getByLabel("Admission Date")).toHaveValue("2026-11-22");
      errors.assertZeroErrors();
    });
  });

  test.describe("F5: Pharmacy Inventory & Expiry Boundaries", () => {
    test("T2-F5-01: Negative stock quantity or negative unit price is rejected on batch creation", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /Pharmacy/i }).click();
      await page.waitForURL("**/pharmacy");

      await page.getByRole("button", { name: /Add Medicine|Add Batch|New Batch/i }).click();
      const dialog = page.getByRole("dialog");
      await fillFieldByLabel(dialog, /Medicine Name/i, "Invalid Stock Med");
      await fillFieldByLabel(dialog, /Batch Number/i, "NEG-01");
      await fillFieldByLabel(dialog, /Expiry Date/i, dateOffsetISO(90));
      await fillFieldByLabel(dialog, /Stock Qty|Stock Quantity/i, "-5");
      await fillFieldByLabel(dialog, /Unit Price|MRP/i, "-10");
      await dialog.getByRole("button", { name: /Save|Add|Create/i }).click();

      await expect(dialog).toBeVisible();
      const hasInvalid = (await dialog.locator("input:invalid").count()) > 0;
      if (!hasInvalid) {
        await expect(
          page
            .locator("[data-sonner-toast], [role='alert']")
            .filter({ hasText: /negative|invalid|greater|positive|minimum|stock|price/i })
            .first(),
        ).toBeVisible();
      }
      const diskDb = await readServerLocalDb(page.request);
      expect(diskDb.tables.pharmacy_inventory.length).toBe(0);
      errors.assertZeroErrors();
    });

    test("T2-F5-02: Missing batch number or expiry date blocks saving medicine batch", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /Pharmacy/i }).click();
      await page.waitForURL("**/pharmacy");

      await page.getByRole("button", { name: /Add Medicine|Add Batch|New Batch/i }).click();
      const dialog = page.getByRole("dialog");
      await fillFieldByLabel(dialog, /Medicine Name/i, "Incomplete Batch Med");
      await fillFieldByLabel(dialog, /Stock Qty|Stock Quantity/i, "20");
      await fillFieldByLabel(dialog, /Unit Price|MRP/i, "50");
      await dialog.getByRole("button", { name: /Save|Add|Create/i }).click();

      await expect(dialog).toBeVisible();
      const hasInvalid = (await dialog.locator("input:invalid").count()) > 0;
      if (!hasInvalid) {
        await expect(
          page
            .locator("[data-sonner-toast], [role='alert']")
            .filter({ hasText: /required|missing|batch|expiry|enter/i })
            .first(),
        ).toBeVisible();
      }
      const diskDb = await readServerLocalDb(page.request);
      expect(diskDb.tables.pharmacy_inventory.length).toBe(0);
      errors.assertZeroErrors();
    });

    test("T2-F5-03: Boundary expiry dates differentiate yesterday (Expired), +30d (Expiring), and +31d (No Expiry Alert)", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.pharmacy_inventory.push(
          {
            id: "bva-exp-yest",
            medicine_name: "Boundary Expired Med",
            batch_number: "BVA-YEST",
            expiry_date: dateOffsetISO(-1),
            stock_quantity: 20,
            reorder_level: 5,
            unit_price: 10,
            gst_percent: 0,
          },
          {
            id: "bva-exp-30",
            medicine_name: "Boundary 30d Med",
            batch_number: "BVA-30D",
            expiry_date: dateOffsetISO(30),
            stock_quantity: 20,
            reorder_level: 5,
            unit_price: 10,
            gst_percent: 0,
          },
          {
            id: "bva-exp-31",
            medicine_name: "Boundary 31d Med",
            batch_number: "BVA-31D",
            expiry_date: dateOffsetISO(31),
            stock_quantity: 20,
            reorder_level: 5,
            unit_price: 10,
            gst_percent: 0,
          },
        );
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /Pharmacy/i }).click();
      await page.waitForURL("**/pharmacy");

      const yestRow = page.locator("tr, article").filter({ hasText: "Boundary Expired Med" });
      const d30Row = page.locator("tr, article").filter({ hasText: "Boundary 30d Med" });
      const d31Row = page.locator("tr, article").filter({ hasText: "Boundary 31d Med" });

      await expect(yestRow.getByText(/Expired/i).first()).toBeVisible();
      await expect(d30Row.getByText(/Expiring/i)).toBeVisible();
      await expect(d31Row).toBeVisible();
      await expect(d31Row.getByText(/Expired|Expiring/i)).toHaveCount(0);
      errors.assertZeroErrors();
    });

    test("T2-F5-04: Reorder level boundary flags stock == reorder_level as Low Stock", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.pharmacy_inventory.push(
          {
            id: "bva-low-eq",
            medicine_name: "Equal Reorder Med",
            batch_number: "REO-EQ",
            expiry_date: dateOffsetISO(120),
            stock_quantity: 10,
            reorder_level: 10,
            unit_price: 10,
            gst_percent: 0,
          },
          {
            id: "bva-low-above",
            medicine_name: "Above Reorder Med",
            batch_number: "REO-ABV",
            expiry_date: dateOffsetISO(120),
            stock_quantity: 11,
            reorder_level: 10,
            unit_price: 10,
            gst_percent: 0,
          },
        );
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /Pharmacy/i }).click();
      await page.waitForURL("**/pharmacy");

      const eqRow = page.locator("tr, article").filter({ hasText: "Equal Reorder Med" });
      const abvRow = page.locator("tr, article").filter({ hasText: "Above Reorder Med" });

      await expect(eqRow.getByText(/Low Stock/i)).toBeVisible();
      await expect(abvRow.getByText(/Low Stock/i)).toHaveCount(0);
      errors.assertZeroErrors();
    });

    test("T2-F5-05: Pharmacy inventory batches persist across browser reload via /api/local-db", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /Pharmacy/i }).click();
      await page.waitForURL("**/pharmacy");

      await page.getByRole("button", { name: /Add Medicine|Add Batch|New Batch/i }).click();
      const dialog = page.getByRole("dialog");
      await fillFieldByLabel(dialog, /Medicine Name/i, "Cetirizine 10mg");
      await fillFieldByLabel(dialog, /Batch Number/i, "CTZ-PERSIST");
      await fillFieldByLabel(dialog, /Expiry Date/i, dateOffsetISO(200));
      await fillFieldByLabel(dialog, /Stock Qty|Stock Quantity/i, "60");
      await fillFieldByLabel(dialog, /Unit Price|MRP/i, "8");

      await waitForLocalDbSync(page, async () => {
        await dialog.getByRole("button", { name: /Save|Add|Create/i }).click();
      });

      await page.reload();
      await expect(page.getByText("Cetirizine 10mg")).toBeVisible();
      await expect(page.getByText("CTZ-PERSIST")).toBeVisible();
      errors.assertZeroErrors();
    });
  });

  test.describe("F6: Pharmacy Dispensing & Chitra Bill Boundaries", () => {
    test("T2-F6-01: Dispensing from an expired batch is blocked without decrementing stock", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.pharmacy_inventory.push({
          id: "inv-blk-exp",
          medicine_name: "Expired Antibiotic",
          batch_number: "BLK-EXP-01",
          expiry_date: dateOffsetISO(-5),
          stock_quantity: 30,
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
      const dialog = page.getByRole("dialog");
      await selectFieldOption(page, dialog, /Patient/i, /Demo Patient/i, /Select.*patient/i);

      const batchTrigger = await resolveSelectTrigger(
        dialog,
        /Medicine|Batch/i,
        /Select.*batch|Select.*medicine/i,
      );
      await expect(batchTrigger).toBeVisible();
      await batchTrigger.click();
      const listbox = page.getByRole("listbox");
      await expect(listbox).toBeVisible();

      const expOpt = page.getByRole("option", { name: /BLK-EXP-01/i });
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
        await expect(listbox).not.toContainText(/BLK-EXP-01/i);
        await page.keyboard.press("Escape");
      }

      await waitForServerDbMatch(page.request, (diskDb) => {
        expect(diskDb.tables.pharmacy_inventory[0]?.["stock_quantity"]).toBe(30);
        expect(diskDb.tables.pharmacy_dispenses.length).toBe(0);
      });
      errors.assertZeroErrors();
    });

    test("T2-F6-02: Dispensing quantity <= 0 or exceeding available stock is rejected", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.pharmacy_inventory.push({
          id: "inv-over-01",
          medicine_name: "Ibuprofen 400mg",
          batch_number: "IBU-05",
          expiry_date: dateOffsetISO(90),
          stock_quantity: 5,
          reorder_level: 2,
          unit_price: 10,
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
      const dialog = page.getByRole("dialog");
      await selectFieldOption(page, dialog, /Patient/i, /Demo Patient/i, /Select.*patient/i);
      await selectFieldOption(
        page,
        dialog,
        /Medicine|Batch/i,
        /Ibuprofen 400mg/i,
        /Select.*batch|Select.*medicine/i,
      );
      await fillFieldByLabel(dialog, /Quantity/i, "12");
      await dialog
        .getByRole("button", { name: /Dispense|Confirm|Bill/i })
        .last()
        .click();

      await expect(dialog).toBeVisible();
      const hasInvalid = (await dialog.locator("input:invalid").count()) > 0;
      if (!hasInvalid) {
        await expect(
          page
            .locator("[data-sonner-toast], [role='alert']")
            .filter({ hasText: /insufficient|exceeds|available/i })
            .first(),
        ).toBeVisible();
      }
      await waitForServerDbMatch(page.request, (diskDb) => {
        expect(diskDb.tables.pharmacy_inventory[0]?.["stock_quantity"]).toBe(5);
      });
      errors.assertZeroErrors();
    });

    test("T2-F6-03: Exact-remaining-stock boundary dispense reduces batch stock cleanly to 0", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.pharmacy_inventory.push({
          id: "inv-exact-01",
          medicine_name: "ORS Sachet",
          batch_number: "ORS-08",
          expiry_date: dateOffsetISO(90),
          stock_quantity: 8,
          reorder_level: 5,
          unit_price: 25,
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
      const dialog = page.getByRole("dialog");
      await selectFieldOption(page, dialog, /Patient/i, /Demo Patient/i, /Select.*patient/i);
      await selectFieldOption(
        page,
        dialog,
        /Medicine|Batch/i,
        /ORS Sachet/i,
        /Select.*batch|Select.*medicine/i,
      );
      await fillFieldByLabel(dialog, /Quantity/i, "8");

      await waitForLocalDbSync(page, async () => {
        await dialog
          .getByRole("button", { name: /Dispense|Confirm|Bill/i })
          .last()
          .click();
      });

      await waitForServerDbMatch(page.request, (diskDb) => {
        expect(diskDb.tables.pharmacy_inventory[0]?.["stock_quantity"]).toBe(0);
      });
      errors.assertZeroErrors();
    });

    test("T2-F6-04: Zero-paid dispense creates unpaid Chitra Bill while partial payment marks partial", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.pharmacy_inventory.push({
          id: "inv-part-01",
          medicine_name: "Metformin 500mg",
          batch_number: "MET-10",
          expiry_date: dateOffsetISO(90),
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

      // 1) Zero-paid dispense -> unpaid Chitra Bill
      await page
        .getByRole("button", { name: /Dispense/i })
        .first()
        .click();
      let dialog = page.getByRole("dialog");
      await selectFieldOption(page, dialog, /Patient/i, /Demo Patient/i, /Select.*patient/i);
      await selectFieldOption(
        page,
        dialog,
        /Medicine|Batch/i,
        /Metformin 500mg/i,
        /Select.*batch|Select.*medicine/i,
      );
      await fillFieldByLabel(dialog, /Quantity/i, "2");
      await fillFieldByLabel(dialog, /Paid|Received/i, "0");

      await waitForLocalDbSync(page, async () => {
        await dialog
          .getByRole("button", { name: /Dispense|Confirm|Bill/i })
          .last()
          .click();
      });

      await waitForServerDbMatch(page.request, (diskDb) => {
        expect(diskDb.tables.invoices.length).toBe(1);
        expect(diskDb.tables.invoices[0]?.["status"]).toBe("unpaid");
        expect(diskDb.tables.invoices[0]?.["paid_amount"]).toBe(0);
      });

      // 2) Partial-paid dispense -> partial Chitra Bill
      await page
        .getByRole("button", { name: /Dispense/i })
        .first()
        .click();
      dialog = page.getByRole("dialog");
      await selectFieldOption(page, dialog, /Patient/i, /Demo Patient/i, /Select.*patient/i);
      await selectFieldOption(
        page,
        dialog,
        /Medicine|Batch/i,
        /Metformin 500mg/i,
        /Select.*batch|Select.*medicine/i,
      );
      await fillFieldByLabel(dialog, /Quantity/i, "4");
      await fillFieldByLabel(dialog, /Paid|Received/i, "50");

      await waitForLocalDbSync(page, async () => {
        await dialog
          .getByRole("button", { name: /Dispense|Confirm|Bill/i })
          .last()
          .click();
      });

      await waitForServerDbMatch(page.request, (diskDb) => {
        expect(diskDb.tables.invoices.length).toBe(2);
        const partialInv = diskDb.tables.invoices.find((inv) => inv["status"] === "partial");
        expect(partialInv).toBeDefined();
        expect(partialInv?.["paid_amount"]).toBe(50);
      });

      await page.getByRole("link", { name: "Billing" }).click();
      await page.waitForURL("**/billing");
      await expect(page.getByText("unpaid", { exact: true }).first()).toBeVisible();
      await expect(page.getByText("partial", { exact: true }).first()).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T2-F6-05: Decremented stock, pharmacy_dispenses, and Chitra Bill persist across reload", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.pharmacy_inventory.push({
          id: "inv-reld-01",
          medicine_name: "Pantoprazole 40mg",
          batch_number: "PAN-20",
          expiry_date: dateOffsetISO(150),
          stock_quantity: 25,
          reorder_level: 5,
          unit_price: 30,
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
      const dialog = page.getByRole("dialog");
      await selectFieldOption(page, dialog, /Patient/i, /Demo Patient/i, /Select.*patient/i);
      await selectFieldOption(
        page,
        dialog,
        /Medicine|Batch/i,
        /Pantoprazole 40mg/i,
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
        expect(diskDb.tables.pharmacy_inventory[0]?.["stock_quantity"]).toBe(20);
        expect(diskDb.tables.pharmacy_dispenses.length).toBe(1);
        expect(diskDb.tables.invoices.length).toBe(1);
      });

      await page.reload();
      await expect(
        page
          .locator("tr, article")
          .filter({ hasText: /Pantoprazole 40mg/i })
          .getByText(/^20 units/)
          .first(),
      ).toBeVisible();
      await page.getByRole("link", { name: "Billing" }).click();
      await page.waitForURL("**/billing");
      await expect(page.getByText(/Pantoprazole 40mg/i)).toBeVisible();
      errors.assertZeroErrors();
    });
  });

  test.describe("F7: referral_summaries Sync & Persistence Boundaries", () => {
    test("T2-F7-01: Saving summary without selecting a patient shows error toast", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: "Referrals" }).click();
      await page.waitForURL("**/referrals");

      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Select a patient before saving the summary")).toBeVisible();

      const diskDb = await readServerLocalDb(page.request);
      expect(diskDb.tables.referral_summaries.length).toBe(0);
      errors.assertZeroErrors();
    });

    test("T2-F7-02: Repeated saves for same summary_id deduplicate via upsert onConflict", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: "Referrals" }).click();
      await page.waitForURL("**/referrals");

      await selectRadixOption(
        page,
        page.getByRole("combobox").filter({ hasText: /Select patient to start draft/i }),
        /Demo Patient/i,
      );

      await waitForLocalDbSync(page, async () => {
        await page.getByRole("button", { name: "Save as draft" }).click();
      });
      await waitForLocalDbSync(page, async () => {
        await page.getByRole("button", { name: "Save", exact: true }).click();
      });

      await waitForServerDbMatch(page.request, (diskDb) => {
        expect(diskDb.tables.referral_summaries.length).toBe(1);
        expect(diskDb.tables.referral_summaries[0]?.["status"]).toBe("ready");
      });
      errors.assertZeroErrors();
    });

    test("T2-F7-03: Switching between DISCHARGE and REFERRAL modes preserves summary integrity", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: "Referrals" }).click();
      await page.waitForURL("**/referrals");

      await selectRadixOption(
        page,
        page.getByRole("combobox").filter({ hasText: /Select patient to start draft/i }),
        /Demo Patient/i,
      );
      await selectRadixOption(
        page,
        page.getByRole("combobox").filter({ hasText: /^DISCHARGE$/ }),
        "REFERRAL",
      );

      await waitForLocalDbSync(page, async () => {
        await page.getByRole("button", { name: "Save", exact: true }).click();
      });

      await waitForServerDbMatch(page.request, (diskDb) => {
        expect(diskDb.tables.referral_summaries[0]?.["summary_mode"]).toBe("referral_summary");
      });
      errors.assertZeroErrors();
    });

    test("T2-F7-04: Invalid Supabase Cloud URL in Administration fails gracefully without crashing", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page, {
        allowConsoleErrorPatterns: [
          /Failed to fetch/i,
          /ERR_NAME_NOT_RESOLVED/i,
          /ERR_FAILED/i,
          /Failed to load resource/i,
        ],
      });

      await page.route("https://invalid-unreachable-host.local/**", async (route) => {
        await route.abort("failed");
      });

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: "Administration" }).click();
      await page.waitForURL("**/administration");

      await page.getByLabel("Supabase Project URL").fill("https://invalid-unreachable-host.local");
      await page.getByLabel("Supabase Publishable / Anon Key").fill("invalid-key");
      await page.getByRole("button", { name: /Test & Connect Supabase Cloud/i }).click();

      await expect(page.getByText(/Unable to reach Supabase host/i)).toBeVisible();
      await expect(page.getByText(/Offline Fallback Active/i)).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T2-F7-05: Saved referral_summaries survive fresh reload via hydrateLocalDbFromServerDisk", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: "Referrals" }).click();
      await page.waitForURL("**/referrals");

      await selectRadixOption(
        page,
        page.getByRole("combobox").filter({ hasText: /Select patient to start draft/i }),
        /Demo Patient/i,
      );
      await page.getByLabel("Admission Date").fill("2026-11-19");
      await page.getByLabel("Other Advice").fill("Hydrate well");

      await waitForLocalDbSync(page, async () => {
        await page.getByRole("button", { name: "Save", exact: true }).click();
      });

      const savedDb = await waitForServerDbMatch(page.request, (db) => {
        expect(db.tables.referral_summaries.length).toBe(1);
      });
      const summaryId = String(savedDb.tables.referral_summaries[0]?.["summary_id"] ?? "");
      expect(summaryId.length).toBeGreaterThan(0);

      await page.reload();
      await expect(
        page.getByRole("heading", { level: 1, name: "IPD Discharge & Referral Workspace" }),
      ).toBeVisible();

      const diskDb = await readServerLocalDb(page.request);
      expect(diskDb.tables.referral_summaries.length).toBe(1);

      const savedRow = page.locator("article, tr, li").filter({ hasText: summaryId }).first();
      await expect(savedRow).toBeVisible();
      await savedRow.getByRole("button", { name: /Load|Open|Resume|Edit/i }).click();
      await expect(page.getByLabel("Admission Date")).toHaveValue("2026-11-19");
      await expect(page.getByLabel("Other Advice")).toHaveValue(/^Hydrate well$/i);
      errors.assertZeroErrors();
    });
  });

  test.describe("F8: Sprint 0/1 Clinical & Billing Boundaries", () => {
    test("T2-F8-01: Empty patient registration form does not create a patient record", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: "Patients" }).click();
      await page.waitForURL("**/patients");

      await page.getByRole("button", { name: "Register patient" }).click();
      const dialog = page.getByRole("dialog");
      await page.getByRole("button", { name: "Save patient" }).click();

      await expect(dialog).toBeVisible();
      expect(await dialog.locator("input:invalid").count()).toBeGreaterThan(0);
      const diskDb = await readServerLocalDb(page.request);
      expect(diskDb.tables.patients.length).toBe(1);
      errors.assertZeroErrors();
    });

    test("T2-F8-02: Appointment EMR completes safely even with empty prescription text", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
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
      await bookDialog.getByLabel("Date & time").fill("2026-12-03T10:00");
      await waitForLocalDbSync(page, async () => {
        await bookDialog.getByRole("button", { name: "Confirm booking" }).click();
      });

      await page.getByRole("button", { name: "Consult / Rx" }).first().click();
      const emrDialog = page.getByRole("dialog");
      await emrDialog.getByLabel("Clinical Diagnosis").fill("Routine Review");
      await waitForLocalDbSync(page, async () => {
        await emrDialog.getByRole("button", { name: "Save Consultation & Complete" }).click();
      });

      await expect(page.getByText("Routine Review")).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T2-F8-03: Lab order with auto-bill disabled does not generate an invoice in Billing", async ({
      page,
    }) => {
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
      await dialog.getByLabel(/Chitra Bill Flow/i).uncheck();

      await waitForLocalDbSync(page, async () => {
        await dialog.getByRole("button", { name: "Create order" }).click();
      });

      const diskDb = await readServerLocalDb(page.request);
      expect(diskDb.tables.lab_orders.length).toBe(1);
      expect(diskDb.tables.invoices.length).toBe(0);
      errors.assertZeroErrors();
    });

    test("T2-F8-04: Billing discount equal to subtotal produces zero total and paid status", async ({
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
      await dialog.getByLabel("Discount (INR)").fill("300");

      await waitForLocalDbSync(page, async () => {
        await dialog.getByRole("button", { name: "Generate Chitra Bill" }).click();
      });

      await waitForServerDbMatch(page.request, (diskDb) => {
        expect(diskDb.tables.invoices[0]?.["total"]).toBe(0);
        expect(diskDb.tables.invoices[0]?.["status"]).toBe("paid");
      });
      errors.assertZeroErrors();
    });

    test("T2-F8-05: Sprint 0/1 clinical records persist across full browser reload via /api/local-db", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: "Patients" }).click();
      await page.waitForURL("**/patients");

      await page.getByRole("button", { name: "Register patient" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Full name").fill("Reload Check Patient");
      await dialog.getByLabel("Mobile number").fill("9822334455");
      await waitForLocalDbSync(page, async () => {
        await dialog.getByRole("button", { name: "Save patient" }).click();
      });

      await page.reload();
      await expect(
        page.getByRole("heading", { level: 2, name: "Reload Check Patient" }),
      ).toBeVisible();
      errors.assertZeroErrors();
    });
  });
});
