import { expect, test } from "@playwright/test";

import {
  DEMO_PATIENT_CREDS,
  fillFieldByLabel,
  fillWardField,
  loginAsDemoPatient,
  loginAsStaffAdmin,
  selectFieldOption,
  selectRadixOption,
  STAFF_ADMIN_CREDS,
} from "./helpers/auth";
import {
  attachRuntimeErrorGuard,
  createBaselineDb,
  dateOffsetISO,
  DEMO_PATIENT_ID,
  seedCleanBaselineDb,
  waitForLocalDbSync,
  waitForServerDbMatch,
} from "./helpers/db";

test.describe("Tier 1: Feature Coverage (F1-F8)", () => {
  test.describe("F1: Auth, Demo Logins & 16-Role RBAC Guards", () => {
    test("T1-F1-01: Landing CTAs navigate to staff and patient login modes", async ({ page }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await page.goto("/", { waitUntil: "networkidle" });
      await page.getByRole("link", { name: /Login as Staff/i }).click();
      await page.waitForURL("**/auth?login=staff");
      await expect(page.getByLabel("Email", { exact: true })).toBeVisible();

      await page.goto("/", { waitUntil: "networkidle" });
      await page.getByRole("link", { name: /Login as Patient/i }).click();
      await page.waitForURL("**/auth?login=patient");
      await expect(page.getByLabel("Mobile number", { exact: true })).toBeVisible();

      errors.assertZeroErrors();
    });

    test("T1-F1-02: Staff email sign-in redirects to staff dashboard", async ({ page }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await page.goto("/auth?login=staff", { waitUntil: "networkidle" });
      const panel = page.getByRole("tabpanel", { name: "Sign in" });
      await panel.getByLabel("Email", { exact: true }).fill(STAFF_ADMIN_CREDS.email);
      await panel.getByLabel("Password", { exact: true }).fill(STAFF_ADMIN_CREDS.password);
      await waitForLocalDbSync(page, async () => {
        await panel.getByRole("button", { name: "Sign in" }).click();
      });

      await page.waitForURL("**/dashboard");
      await expect(page.getByRole("heading", { level: 1, name: /Good day/i })).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F1-03: Demo patient mobile sign-in redirects to My Health Portal", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await page.goto("/auth?login=patient", { waitUntil: "networkidle" });
      const panel = page.getByRole("tabpanel", { name: "Sign in" });
      await panel.getByRole("button", { name: "Patient mobile" }).click();
      await panel.getByLabel("Mobile number", { exact: true }).fill(DEMO_PATIENT_CREDS.mobile);
      await panel.getByLabel("Password", { exact: true }).fill(DEMO_PATIENT_CREDS.password);
      await waitForLocalDbSync(page, async () => {
        await panel.getByRole("button", { name: "Sign in" }).click();
      });

      await page.waitForURL("**/portal");
      await expect(page.getByRole("heading", { level: 1, name: "My Health Portal" })).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F1-04: New patient self-registration provisions patient role and opens portal", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await page.goto("/auth?login=patient", { waitUntil: "networkidle" });
      await page.getByRole("tab", { name: "Register" }).click();
      const panel = page.getByRole("tabpanel", { name: "Register" });
      await panel.getByLabel("Full name", { exact: true }).fill("Sita Devi");
      await panel.getByLabel("Mobile number", { exact: true }).fill("9876501234");
      await panel.getByLabel("Password", { exact: true }).fill("Patient@9876");

      await waitForLocalDbSync(page, async () => {
        await panel.getByRole("button", { name: "Create account" }).click();
      });

      await page.waitForURL("**/portal");
      await expect(page.getByRole("heading", { level: 1, name: "My Health Portal" })).toBeVisible();
      await expect(page.getByText("Sita Devi")).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F1-05: Patient role is redirected away from staff-only routes to portal", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsDemoPatient(page);

      for (const route of ["/ipd", "/pharmacy", "/billing", "/administration"]) {
        await page.goto(route);
        await page.waitForURL("**/portal");
        await expect(
          page.getByRole("heading", { level: 1, name: "My Health Portal" }),
        ).toBeVisible();
      }

      errors.assertZeroErrors();
    });
  });

  test.describe("F2: Patient Portal IPD Request & Tracking", () => {
    test("T1-F2-01: Portal loads patient UHID and summary stat cards", async ({ page }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsDemoPatient(page);
      await expect(page.getByText("BH-26-001001")).toBeVisible();
      await expect(page.getByText("OPD Requests").first()).toBeVisible();
      await expect(page.getByText("IPD Admissions", { exact: true })).toBeVisible();
      await expect(page.getByText("Outstanding")).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F2-02: Patient can book an OPD consultation request from portal", async ({ page }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsDemoPatient(page);
      await selectRadixOption(page, page.getByLabel("Visit type"), "OPD");
      await page.getByLabel("Preferred date/time").fill("2026-12-02T09:30");
      await page.getByLabel("Department").fill("Orthopaedics");
      await page.getByLabel("Reason").fill("Knee pain checkup");

      await waitForLocalDbSync(page, async () => {
        await page.getByRole("button", { name: "Request OPD/IPD booking" }).click();
      });

      await expect(page.getByText("Appointment request submitted")).toBeVisible();
      await expect(page.getByText(/Orthopaedics/i)).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F2-03: Patient can submit IPD admission request with preferred ward", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsDemoPatient(page);
      await selectRadixOption(page, page.getByLabel("Visit type"), "IPD");
      await page.getByLabel("Preferred date/time").fill("2026-12-03T14:00");
      await page.getByLabel("Department").fill("General Medicine");
      await page.getByLabel("Reason").fill("High fever observation");
      await page.getByLabel("Preferred ward (for IPD)").fill("ICU");

      await waitForLocalDbSync(page, async () => {
        await page.getByRole("button", { name: "Request OPD/IPD booking" }).click();
      });

      await expect(page.getByText("Appointment request submitted")).toBeVisible();
      const diskDb = await waitForServerDbMatch(page.request, (db) => {
        expect(db.tables.ipd_admissions.length).toBe(1);
        expect(String(db.tables.ipd_admissions[0]?.["ward"]).toUpperCase()).toBe("ICU");
      });
      expect(diskDb.tables.ipd_admissions.length).toBe(1);
      errors.assertZeroErrors();
    });

    test("T1-F2-04: Portal IPD tracking displays requested status and preferred ward", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.ipd_admissions.push({
          id: "ipd-req-001",
          patient_id: DEMO_PATIENT_ID,
          appointment_id: null,
          admission_status: "requested",
          ward: "Private",
          bed_number: null,
          admitted_at: "2026-11-27T09:00:00.000Z",
          discharged_at: null,
          attending_doctor: null,
          notes: "Requested room",
          nursing_notes: null,
          doctor_notes: null,
          created_at: "2026-11-27T09:00:00.000Z",
          updated_at: "2026-11-27T09:00:00.000Z",
        });
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsDemoPatient(page);
      const ipdSection = page.locator("section", {
        has: page.getByRole("heading", { name: "IPD tracking" }),
      });
      await expect(ipdSection.getByText(/Private/i)).toBeVisible();
      await expect(ipdSection.getByText(/requested/i).first()).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F2-05: Portal IPD tracking displays assigned bed number and attending doctor", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.ipd_admissions.push({
          id: "ipd-admitted-001",
          patient_id: DEMO_PATIENT_ID,
          appointment_id: null,
          admission_status: "admitted",
          ward: "ICU",
          bed_number: "ICU-04",
          admitted_at: "2026-11-27T09:00:00.000Z",
          discharged_at: null,
          attending_doctor: "Dr. Sushil Pander",
          notes: null,
          nursing_notes: "Vitals stable",
          doctor_notes: "Continuous monitoring",
          created_at: "2026-11-27T09:00:00.000Z",
          updated_at: "2026-11-27T09:30:00.000Z",
        });
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsDemoPatient(page);
      const ipdSection = page.locator("section", {
        has: page.getByRole("heading", { name: "IPD tracking" }),
      });
      await expect(ipdSection.getByText(/ICU/i).first()).toBeVisible();
      await expect(ipdSection.getByText(/ICU-04/i)).toBeVisible();
      await expect(ipdSection.getByText(/Dr\. Sushil Pander/i)).toBeVisible();
      await expect(ipdSection.getByText(/admitted/i).first()).toBeVisible();
      errors.assertZeroErrors();
    });
  });

  test.describe("F3: Staff IPD Ward & Bed Allocation Board (/ipd)", () => {
    test("T1-F3-01: Staff sidebar shows IPD Ward & Beds link and navigates to /ipd", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      const navLink = page.getByRole("link", { name: /IPD/i });
      await expect(navLink).toBeVisible();
      await navLink.click();
      await page.waitForURL("**/ipd");
      await expect(page.getByRole("heading", { level: 1, name: /IPD/i })).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F3-02: Staff sees patient-portal requested IPD admissions on /ipd", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.ipd_admissions.push({
          id: "ipd-req-board-01",
          patient_id: DEMO_PATIENT_ID,
          appointment_id: null,
          admission_status: "requested",
          ward: "General",
          bed_number: null,
          admitted_at: "2026-11-27T08:00:00.000Z",
          discharged_at: null,
          attending_doctor: null,
          notes: "Portal admission request",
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
      await expect(page.getByText("Demo Patient")).toBeVisible();
      await expect(page.getByText(/requested/i).first()).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F3-03: Staff admits requested patient and assigns Ward and Bed Number", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.ipd_admissions.push({
          id: "ipd-req-admit-01",
          patient_id: DEMO_PATIENT_ID,
          appointment_id: null,
          admission_status: "requested",
          ward: "PRIVATE",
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
      await fillWardField(page, page, "Private");
      await fillFieldByLabel(page, /Bed/i, "P-201");

      await waitForLocalDbSync(page, async () => {
        await page
          .getByRole("button", { name: /Save|Confirm|Admit/i })
          .last()
          .click();
      });

      await expect(page.getByText("P-201").first()).toBeVisible();
      await expect(page.getByText(/admitted/i).first()).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F3-04: Staff transitions inpatient status from admitted to under treatment to discharge planned", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.ipd_admissions.push({
          id: "ipd-status-01",
          patient_id: DEMO_PATIENT_ID,
          appointment_id: null,
          admission_status: "admitted",
          ward: "General",
          bed_number: "G-12",
          admitted_at: "2026-11-25T08:00:00.000Z",
          discharged_at: null,
          attending_doctor: "Dr. Sushil Pander",
          notes: null,
          nursing_notes: null,
          doctor_notes: null,
          created_at: "2026-11-25T08:00:00.000Z",
          updated_at: "2026-11-25T08:00:00.000Z",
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
      await selectFieldOption(page, page, /Status/i, /under treatment/i);
      await waitForLocalDbSync(page, async () => {
        await page
          .getByRole("button", { name: /Save|Update/i })
          .last()
          .click();
      });
      await expect(page.getByText(/under treatment/i).first()).toBeVisible();

      await page
        .getByRole("button", { name: /Manage|Update|Edit/i })
        .first()
        .click();
      await selectFieldOption(page, page, /Status/i, /discharge planned/i);
      await waitForLocalDbSync(page, async () => {
        await page
          .getByRole("button", { name: /Save|Update/i })
          .last()
          .click();
      });
      await expect(page.getByText(/discharge planned/i).first()).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F3-05: Staff saves attending doctor, nursing notes, and doctor notes", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.ipd_admissions.push({
          id: "ipd-notes-01",
          patient_id: DEMO_PATIENT_ID,
          appointment_id: null,
          admission_status: "admitted",
          ward: "ICU",
          bed_number: "ICU-02",
          admitted_at: "2026-11-26T08:00:00.000Z",
          discharged_at: null,
          attending_doctor: null,
          notes: null,
          nursing_notes: null,
          doctor_notes: null,
          created_at: "2026-11-26T08:00:00.000Z",
          updated_at: "2026-11-26T08:00:00.000Z",
        });
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /IPD/i }).click();
      await page.waitForURL("**/ipd");

      await page
        .getByRole("button", { name: /Manage|Update|Edit|Notes/i })
        .first()
        .click();
      await fillFieldByLabel(page, /Attending Doctor/i, "Dr. Sushil Pander");
      await fillFieldByLabel(page, /Nursing Notes/i, "IV fluids running, SpO2 98%");
      await fillFieldByLabel(page, /Doctor Notes/i, "Continue antibiotics for 48h");

      await waitForLocalDbSync(page, async () => {
        await page
          .getByRole("button", { name: /Save|Update/i })
          .last()
          .click();
      });

      await page.reload();
      await expect(page.getByText(/Dr\. Sushil Pander/i)).toBeVisible();
      await expect(page.getByText(/IV fluids running, SpO2 98%/i)).toBeVisible();
      await expect(page.getByText(/Continue antibiotics for 48h/i)).toBeVisible();
      errors.assertZeroErrors();
    });
  });

  test.describe("F4: IPD-to-Discharge Summary Handoff (/ipd -> /referrals)", () => {
    function seedDischargeAdmission() {
      return (db: ReturnType<typeof createBaselineDb>) => {
        db.tables.ipd_admissions.push({
          id: "ipd-handoff-01",
          patient_id: DEMO_PATIENT_ID,
          appointment_id: null,
          admission_status: "discharged",
          ward: "Private",
          bed_number: "P-105",
          admitted_at: "2026-11-20T09:00:00.000Z",
          discharged_at: "2026-11-25T16:00:00.000Z",
          attending_doctor: "Dr. Sushil Pander",
          notes: "Recovered well",
          nursing_notes: "Afebrile at discharge",
          doctor_notes: "Fit for discharge",
          created_at: "2026-11-20T09:00:00.000Z",
          updated_at: "2026-11-25T16:00:00.000Z",
        });
      };
    }

    test("T1-F4-01: Handoff button navigates from /ipd to /referrals with handoff search params", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, seedDischargeAdmission());
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /IPD/i }).click();
      await page.waitForURL("**/ipd");

      await page
        .getByRole("button", { name: /Discharge Summary|Handoff/i })
        .first()
        .click();
      await page.waitForURL("**/referrals**");
      expect(page.url()).toContain(`patientId=${DEMO_PATIENT_ID}`);
      errors.assertZeroErrors();
    });

    test("T1-F4-02: Referrals workspace pre-selects handed-off patient from search params", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, seedDischargeAdmission());
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.goto(
        `/referrals?patientId=${DEMO_PATIENT_ID}&admissionId=ipd-handoff-01&mode=discharge_summary`,
      );
      await expect(
        page.getByRole("heading", { level: 1, name: "IPD Discharge & Referral Workspace" }),
      ).toBeVisible();
      await expect(page.getByText(/Demo Patient/i).first()).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F4-03: Handoff forces document mode to DISCHARGE (discharge_summary)", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, seedDischargeAdmission());
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.goto(
        `/referrals?patientId=${DEMO_PATIENT_ID}&admissionId=ipd-handoff-01&mode=discharge_summary`,
      );
      await expect(
        page.getByRole("combobox").filter({ hasText: "DISCHARGE" }).first(),
      ).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F4-04: Handoff pre-populates admission date and discharge date inputs", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, seedDischargeAdmission());
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.goto(
        `/referrals?patientId=${DEMO_PATIENT_ID}&admissionId=ipd-handoff-01&mode=discharge_summary&admittedAt=2026-11-20&dischargedAt=2026-11-25`,
      );
      await expect(page.getByLabel("Admission Date")).toHaveValue("2026-11-20");
      await expect(page.getByLabel("Discharge Date")).toHaveValue("2026-11-25");
      errors.assertZeroErrors();
    });

    test("T1-F4-05: Handoff pre-populates attending doctor and ward/bed context", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, seedDischargeAdmission());
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.goto(
        `/referrals?patientId=${DEMO_PATIENT_ID}&admissionId=ipd-handoff-01&mode=discharge_summary&doctorName=Dr.%20Sushil%20Pander&ward=Private&bedNumber=P-105`,
      );
      await expect(page.getByText(/Dr\. Sushil Pander/i).first()).toBeVisible();
      await expect(page.getByText(/Private|P-105/i).first()).toBeVisible();
      errors.assertZeroErrors();
    });
  });

  test.describe("F5: Pharmacy Stock & Batch Expiry Inventory (/pharmacy)", () => {
    test("T1-F5-01: Pharmacy sidebar link renders and opens /pharmacy inventory board", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      const navLink = page.getByRole("link", { name: /Pharmacy/i });
      await expect(navLink).toBeVisible();
      await navLink.click();
      await page.waitForURL("**/pharmacy");
      await expect(page.getByRole("heading", { level: 1, name: /Pharmacy/i })).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F5-02: Pharmacist creates a new medicine batch with stock, expiry date, and price", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);
      const expiry = dateOffsetISO(180);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /Pharmacy/i }).click();
      await page.waitForURL("**/pharmacy");

      await page.getByRole("button", { name: /Add Medicine|Add Batch|New Batch/i }).click();
      const dialog = page.getByRole("dialog");
      await fillFieldByLabel(dialog, /Medicine Name/i, "Paracetamol 650mg");
      await fillFieldByLabel(dialog, /Batch Number/i, "PCM-2026-A1");
      await fillFieldByLabel(dialog, /Expiry Date/i, expiry);
      await fillFieldByLabel(dialog, /Stock Qty|Stock Quantity/i, "120");
      await fillFieldByLabel(dialog, /Unit Price|MRP/i, "25");

      await waitForLocalDbSync(page, async () => {
        await dialog.getByRole("button", { name: /Save|Add|Create/i }).click();
      });

      await expect(page.getByText(/^Paracetamol 650mg$/i).first()).toBeVisible();
      await expect(page.getByText("PCM-2026-A1").first()).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F5-03: Staff updates existing batch stock quantity and unit price", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.pharmacy_inventory.push({
          id: "inv-upd-01",
          medicine_name: "Amoxicillin 500mg",
          generic_name: "Amoxicillin",
          category: "Antibiotic",
          manufacturer: "Cipla",
          batch_number: "AMX-01",
          expiry_date: dateOffsetISO(200),
          stock_quantity: 40,
          reorder_level: 10,
          unit_price: 12,
          gst_percent: 5,
          notes: null,
          created_at: "2026-11-27T08:00:00.000Z",
          updated_at: "2026-11-27T08:00:00.000Z",
        });
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /Pharmacy/i }).click();
      await page.waitForURL("**/pharmacy");

      await page
        .getByRole("button", { name: /Edit|Restock|Update/i })
        .first()
        .click();
      const dialog = page.getByRole("dialog");
      await fillFieldByLabel(dialog, /Stock Qty|Stock Quantity/i, "85");
      await fillFieldByLabel(dialog, /Unit Price|MRP/i, "15");

      await waitForLocalDbSync(page, async () => {
        await dialog.getByRole("button", { name: /Save|Update/i }).click();
      });

      await page.reload();
      await expect(page.getByText(/^85 units/).first()).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F5-04: Expired batches (expiry_date < today) are flagged with Expired alert", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.pharmacy_inventory.push({
          id: "inv-exp-01",
          medicine_name: "Expired Syrup",
          generic_name: "Cough Relief",
          category: "Syrup",
          manufacturer: "ABC Pharma",
          batch_number: "EXP-999",
          expiry_date: dateOffsetISO(-10),
          stock_quantity: 20,
          reorder_level: 5,
          unit_price: 80,
          gst_percent: 12,
          notes: null,
          created_at: "2026-11-01T08:00:00.000Z",
          updated_at: "2026-11-01T08:00:00.000Z",
        });
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /Pharmacy/i }).click();
      await page.waitForURL("**/pharmacy");

      await expect(page.getByText("Expired Syrup")).toBeVisible();
      await expect(page.getByText(/Expired/i).first()).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F5-05: Expiring-soon (<=30d) and low-stock batches show distinct alert indicators", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.pharmacy_inventory.push({
          id: "inv-soon-01",
          medicine_name: "Azithromycin 500mg",
          generic_name: "Azithromycin",
          category: "Antibiotic",
          manufacturer: "Sun Pharma",
          batch_number: "AZM-SOON",
          expiry_date: dateOffsetISO(15),
          stock_quantity: 4,
          reorder_level: 10,
          unit_price: 30,
          gst_percent: 12,
          notes: null,
          created_at: "2026-11-01T08:00:00.000Z",
          updated_at: "2026-11-01T08:00:00.000Z",
        });
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: /Pharmacy/i }).click();
      await page.waitForURL("**/pharmacy");

      await expect(page.getByText("Azithromycin 500mg")).toBeVisible();
      await expect(page.getByText(/Expiring Soon|Expiring/i).first()).toBeVisible();
      await expect(page.getByText(/Low Stock/i).first()).toBeVisible();
      errors.assertZeroErrors();
    });
  });

  test.describe("F6: Prescription-Linked Dispensing & Chitra Bill Sync", () => {
    function seedDispenseBaseline() {
      return (db: ReturnType<typeof createBaselineDb>) => {
        db.tables.appointments.push({
          id: "appt-rx-01",
          patient_id: DEMO_PATIENT_ID,
          scheduled_at: "2026-11-27T10:00:00.000Z",
          visit_type: "opd",
          department: "General Medicine",
          doctor_name: "Dr. Sushil Pander",
          reason: "Fever",
          diagnosis: "Viral Fever",
          prescription: "TAB PARACETAMOL 650MG - 1-1-1 x 5 DAYS",
          status: "completed",
          token_number: 1,
          created_at: "2026-11-27T10:00:00.000Z",
          updated_at: "2026-11-27T10:15:00.000Z",
        });
        db.tables.pharmacy_inventory.push({
          id: "inv-disp-01",
          medicine_name: "Paracetamol 650mg",
          generic_name: "Paracetamol",
          category: "Analgesic",
          manufacturer: "GSK",
          batch_number: "PCM-GOOD-01",
          expiry_date: dateOffsetISO(180),
          stock_quantity: 50,
          reorder_level: 10,
          unit_price: 20,
          gst_percent: 0,
          notes: null,
          created_at: "2026-11-27T08:00:00.000Z",
          updated_at: "2026-11-27T08:00:00.000Z",
        });
      };
    }

    test("T1-F6-01: Pharmacist can select a patient and linked doctor prescription to dispense", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, seedDispenseBaseline());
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
      await expect(dialog.getByText(/TAB PARACETAMOL 650MG/i)).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F6-02: Dispensing valid batch decrements available stock quantity accurately", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, seedDispenseBaseline());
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
        /Paracetamol 650mg/i,
        /Select.*batch|Select.*medicine/i,
      );
      await fillFieldByLabel(dialog, /Quantity/i, "10");

      await waitForLocalDbSync(page, async () => {
        await dialog
          .getByRole("button", { name: /Dispense|Confirm|Bill/i })
          .last()
          .click();
      });

      await waitForServerDbMatch(page.request, (diskDb) => {
        expect(diskDb.tables.pharmacy_inventory[0]?.["stock_quantity"]).toBe(40);
        expect(diskDb.tables.pharmacy_dispenses.length).toBe(1);
      });
      errors.assertZeroErrors();
    });

    test("T1-F6-03: Dispensing creates synchronized Chitra Bill invoice with batch line item", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, seedDispenseBaseline());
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
        /Paracetamol 650mg/i,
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
        expect(diskDb.tables.invoices.length).toBe(1);
      });

      await page.getByRole("link", { name: "Billing" }).click();
      await page.waitForURL("**/billing");
      await expect(page.getByText(/Paracetamol 650mg.*PCM-GOOD-01/i)).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F6-04: Paid dispense records payment_transactions and sets Chitra Bill status to paid", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, seedDispenseBaseline());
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
        /Paracetamol 650mg/i,
        /Select.*batch|Select.*medicine/i,
      );
      await fillFieldByLabel(dialog, /Quantity/i, "5");
      await fillFieldByLabel(dialog, /Paid|Received/i, "100");

      await waitForLocalDbSync(page, async () => {
        await dialog
          .getByRole("button", { name: /Dispense|Confirm|Bill/i })
          .last()
          .click();
      });

      await waitForServerDbMatch(page.request, (diskDb) => {
        expect(diskDb.tables.invoices.length).toBe(1);
        expect(diskDb.tables.invoices[0]?.["status"]).toBe("paid");
        expect(diskDb.tables.payment_transactions.length).toBe(1);
      });
      errors.assertZeroErrors();
    });

    test("T1-F6-05: Linked Chitra Bill invoice from pharmacy dispense prints receipt popup", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, seedDispenseBaseline());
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
        /Paracetamol 650mg/i,
        /Select.*batch|Select.*medicine/i,
      );
      await fillFieldByLabel(dialog, /Quantity/i, "4");

      await waitForLocalDbSync(page, async () => {
        await dialog
          .getByRole("button", { name: /Dispense|Confirm|Bill/i })
          .last()
          .click();
      });

      await waitForServerDbMatch(page.request, (diskDb) => {
        expect(diskDb.tables.invoices.length).toBe(1);
      });

      await page.getByRole("link", { name: "Billing" }).click();
      await page.waitForURL("**/billing");

      const popupPromise = page.waitForEvent("popup");
      await page.getByRole("button", { name: "Print Receipt" }).first().click();
      const popup = await popupPromise;
      await popup.waitForLoadState("domcontentloaded");
      await expect(popup.locator("body")).toContainText(/Paracetamol 650mg/i);
      await popup.close();
      errors.assertZeroErrors();
    });
  });

  test.describe("F7: referral_summaries Hybrid Persistence & Cloud Sync", () => {
    test("T1-F7-01: Saving Discharge Summary writes record to referral_summaries via /api/local-db", async ({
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
      await page.getByLabel("Admission Date").fill("2026-11-20");
      await page.getByLabel("Discharge Date").fill("2026-11-24");

      await waitForLocalDbSync(page, async () => {
        await page.getByRole("button", { name: "Save", exact: true }).click();
      });

      await expect(page.getByText("Summary saved", { exact: true })).toBeVisible();
      const diskDb = await waitForServerDbMatch(page.request, (db) => {
        expect(db.tables.referral_summaries.length).toBe(1);
        expect(db.tables.referral_summaries[0]?.["status"]).toBe("ready");
      });
      expect(diskDb.tables.referral_summaries.length).toBe(1);
      errors.assertZeroErrors();
    });

    test("T1-F7-02: Saving as draft stores draft status in referral_summaries", async ({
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

      await expect(page.getByText("Summary saved as draft")).toBeVisible();
      await waitForServerDbMatch(page.request, (diskDb) => {
        expect(diskDb.tables.referral_summaries.length).toBe(1);
        expect(diskDb.tables.referral_summaries[0]?.["status"]).toBe("draft");
      });
      errors.assertZeroErrors();
    });

    test("T1-F7-03: Saved referral_summaries remain visible and loadable after full page reload", async ({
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
      await page.getByLabel("Admission Date").fill("2026-11-20");
      await page.getByLabel("Other Advice").fill("Follow up in OPD after 7 days");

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

      const savedEntry = page.locator("article, tr, li").filter({ hasText: summaryId }).first();
      await expect(savedEntry).toBeVisible();
      await savedEntry.getByRole("button", { name: /Load|Open|Resume|Edit/i }).click();
      await expect(page.getByLabel("Other Advice")).toHaveValue(/^Follow up in OPD after 7 days$/i);
      await expect(page.getByLabel("Admission Date")).toHaveValue("2026-11-20");
      errors.assertZeroErrors();
    });

    test("T1-F7-04: referral_summaries record persists summary_id and full draft_snapshot payload", async ({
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
      await page.getByLabel("Admission Date").fill("2026-11-18");

      await waitForLocalDbSync(page, async () => {
        await page.getByRole("button", { name: "Save", exact: true }).click();
      });

      await waitForServerDbMatch(page.request, (diskDb) => {
        const saved = diskDb.tables.referral_summaries[0];
        expect(typeof saved?.["summary_id"]).toBe("string");
        expect(saved?.["patient_id"]).toBe(DEMO_PATIENT_ID);
        expect(typeof saved?.["draft_snapshot"]).toBe("object");
      });
      errors.assertZeroErrors();
    });

    test("T1-F7-05: Administration cloud sync upserts referral_summaries to Supabase REST endpoint", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.referral_summaries.push({
          id: "ref-sync-01",
          summary_id: "SUM-SYNC-001",
          patient_id: DEMO_PATIENT_ID,
          patient_name: "Demo Patient",
          summary_mode: "discharge_summary",
          status: "saved",
          draft_snapshot: { admissionDate: "2026-11-20", dischargeDate: "2026-11-24" },
          created_at: "2026-11-27T10:00:00.000Z",
          updated_at: "2026-11-27T10:00:00.000Z",
        });
      });
      const errors = attachRuntimeErrorGuard(page);
      const syncRequests: Array<{ table: string; url: string; body: unknown }> = [];

      await page.route("https://mock-cloud.supabase.co/**", async (route) => {
        const url = route.request().url();
        const method = route.request().method();
        if (url.includes("/rest/v1/")) {
          const tableMatch = /\/rest\/v1\/([^?]+)/.exec(url);
          if (tableMatch && method === "POST") {
            syncRequests.push({
              table: tableMatch[1]!,
              url,
              body: route.request().postDataJSON(),
            });
          }
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify([]),
          });
          return;
        }
        await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
      });

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: "Administration" }).click();
      await page.waitForURL("**/administration");

      await page.getByLabel("Supabase Project URL").fill("https://mock-cloud.supabase.co");
      await page.getByLabel("Supabase Publishable / Anon Key").fill("mock-anon-key-12345");
      await page.getByRole("button", { name: /Test & Connect Supabase Cloud/i }).click();

      await expect(
        page.getByRole("button", { name: /Sync Local Records to Supabase/i }),
      ).toBeVisible();
      await page.getByRole("button", { name: /Sync Local Records to Supabase/i }).click();

      await expect(page.getByText(/Synced .* local records to Supabase Cloud/i)).toBeVisible();
      const refSync = syncRequests.find((req) => req.table === "referral_summaries");
      expect(refSync).toBeDefined();
      expect(refSync?.url).toContain("on_conflict=summary_id");
      const rows = Array.isArray(refSync?.body)
        ? (refSync.body as Array<Record<string, unknown>>)
        : [];
      expect(rows.some((r) => r["summary_id"] === "SUM-SYNC-001")).toBe(true);
      expect(rows.some((r) => r["patient_id"] === DEMO_PATIENT_ID)).toBe(true);
      errors.assertZeroErrors();
    });
  });

  test.describe("F8: Sprint 0/1 Core Clinical & Billing Regression", () => {
    test("T1-F8-01: Patients registry creates BH-UHID patient and searches by UHID", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page);
      const errors = attachRuntimeErrorGuard(page);

      await loginAsStaffAdmin(page);
      await page.getByRole("link", { name: "Patients" }).click();
      await page.waitForURL("**/patients");

      await page.getByRole("button", { name: "Register patient" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Full name").fill("Anjali Sharma");
      await dialog.getByLabel("Mobile number").fill("9811223344");
      await dialog.getByLabel("Age").fill("29");
      await waitForLocalDbSync(page, async () => {
        await dialog.getByRole("button", { name: "Save patient" }).click();
      });

      await page.getByLabel("Search patients").fill("BH-26-");
      await expect(page.getByRole("heading", { level: 2, name: "Anjali Sharma" })).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F8-02: Appointments books OPD visit and completes Doctor EMR Rx", async ({ page }) => {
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
      await bookDialog.getByLabel("Date & time").fill("2026-12-02T10:00");
      await waitForLocalDbSync(page, async () => {
        await bookDialog.getByRole("button", { name: "Confirm booking" }).click();
      });

      await page.getByRole("button", { name: "Consult / Rx" }).first().click();
      const emrDialog = page.getByRole("dialog");
      await emrDialog.getByLabel("Clinical Diagnosis").fill("Acute Gastritis");
      await emrDialog
        .getByLabel(/Prescription \(Medicines, Dosage & Duration\)/i)
        .fill("CAP PANTOPRAZOLE 40MG - 1-0-0");
      await waitForLocalDbSync(page, async () => {
        await emrDialog.getByRole("button", { name: "Save Consultation & Complete" }).click();
      });

      await expect(page.getByText("Acute Gastritis")).toBeVisible();
      errors.assertZeroErrors();
    });

    test("T1-F8-03: Laboratory creates order with auto-bill and approves worksheet findings", async ({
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
      await dialog.getByLabel("Test Fee (INR)").fill("500");

      await waitForLocalDbSync(page, async () => {
        await dialog.getByRole("button", { name: "Create order" }).click();
      });

      await expect(page.getByText(/Lab order created & billed on/i)).toBeVisible();
      await expect(page.getByText("Complete Blood Count (CBC)").first()).toBeVisible();

      await page
        .getByRole("button", { name: /Pathology Parameter Worksheet/i })
        .first()
        .click();
      await page.getByPlaceholder("Value").first().fill("13.5");
      await waitForLocalDbSync(page, async () => {
        await page.getByRole("button", { name: "Save Worksheet Findings" }).first().click();
      });
      await waitForLocalDbSync(page, async () => {
        await page.getByRole("button", { name: "Approve & release" }).first().click();
      });
      await expect(page.getByText("approved", { exact: true }).first()).toBeVisible();
      await waitForServerDbMatch(page.request, (db) => {
        expect(db.tables.lab_orders[0]?.["status"]).toBe("approved");
      });
      errors.assertZeroErrors();
    });

    test("T1-F8-04: Billing creates custom Chitra Bill, settles payment, and prints receipt", async ({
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
      await dialog.getByRole("button", { name: "+ Add custom line" }).click();
      const customDesc = dialog.getByPlaceholder("Service / Test / Ward charge").last();
      await customDesc.fill("Dressing Charge");
      await customDesc.locator("xpath=..").getByRole("spinbutton").fill("200");
      await dialog.getByLabel("Received Now (INR)").fill("0");

      await waitForLocalDbSync(page, async () => {
        await dialog.getByRole("button", { name: "Generate Chitra Bill" }).click();
      });

      await waitForLocalDbSync(page, async () => {
        await page.getByRole("button", { name: "Mark paid" }).first().click();
      });
      await expect(page.getByText("paid", { exact: true })).toBeVisible();

      const popupPromise = page.waitForEvent("popup");
      await page.getByRole("button", { name: "Print Receipt" }).first().click();
      const popup = await popupPromise;
      await popup.waitForLoadState("domcontentloaded");
      await expect(popup.locator("body")).toContainText("Demo Patient");
      await expect(popup.locator("body")).toContainText(/Dressing Charge/i);
      const printCount = await page.evaluate(
        () => (window as unknown as { __e2ePrintCount?: number }).__e2ePrintCount ?? 0,
      );
      expect(printCount).toBeGreaterThanOrEqual(1);
      await popup.close();
      errors.assertZeroErrors();
    });

    test("T1-F8-05: Patient portal prints Chitra Bill receipt and approved lab report", async ({
      page,
    }) => {
      await seedCleanBaselineDb(page, (db) => {
        db.tables.invoices.push({
          id: "inv-portal-01",
          invoice_number: "BH-INV-2026-0001",
          patient_id: DEMO_PATIENT_ID,
          items: [{ description: "OPD Consultation Fee", amount: 300 }],
          subtotal: 300,
          discount: 0,
          tax: 0,
          total: 300,
          paid_amount: 300,
          payment_mode: "cash",
          status: "paid",
          created_at: "2026-11-27T09:00:00.000Z",
          updated_at: "2026-11-27T09:00:00.000Z",
        });
        db.tables.lab_orders.push({
          id: "lab-portal-01",
          patient_id: DEMO_PATIENT_ID,
          test_name: "Complete Blood Count (CBC)",
          category: "pathology",
          price: 450,
          barcode: "BH123456789",
          status: "approved",
          result_summary: "All parameters within normal limits",
          result_values: { templateId: "cbc", parameters: {} },
          created_at: "2026-11-27T09:00:00.000Z",
          updated_at: "2026-11-27T09:00:00.000Z",
        });
      });
      const errors = attachRuntimeErrorGuard(page);

      await loginAsDemoPatient(page);

      const invPopupPromise = page.waitForEvent("popup");
      await page.getByRole("button", { name: "Print Receipt" }).first().click();
      const invPopup = await invPopupPromise;
      await invPopup.waitForLoadState("domcontentloaded");
      await expect(invPopup.locator("body")).toContainText("BH-INV-2026-0001");
      await invPopup.close();

      const labPopupPromise = page.waitForEvent("popup");
      await page.getByRole("button", { name: "Print Report" }).first().click();
      const labPopup = await labPopupPromise;
      await labPopup.waitForLoadState("domcontentloaded");
      await expect(labPopup.locator("body")).toContainText("Complete Blood Count (CBC)");
      await labPopup.close();

      errors.assertZeroErrors();
    });
  });
});
