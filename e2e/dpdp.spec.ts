import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { loginAsDemoPatient, loginAsStaffAdmin, signOutCurrentUser } from "./helpers/auth";
import {
  DEMO_PATIENT_ID,
  attachRuntimeErrorGuard,
  seedCleanBaselineDb,
  waitForLocalDbSync,
  waitForServerDbMatch,
} from "./helpers/db";

// DPDP-1 (needs legal review): consent capture, privacy notice, export, erasure.
test.describe("DPDP basics: consent, privacy notice, data rights", () => {
  test("privacy notice is public and marked as needing legal review", async ({ page }) => {
    await page.goto("/privacy", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: "Privacy notice" })).toBeVisible();
    await expect(page.getByRole("note", { name: "Needs legal review" })).toContainText(
      "needs legal review",
    );
    await expect(page.getByText(/Data Protection Board of India/)).toBeVisible();
  });

  test("front desk records consent at registration; missing consent is flagged", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);
    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: "Patients" }).click();
    await page.waitForURL("**/patients");

    await page.getByRole("button", { name: "Register patient" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Full name").fill("Consent Kumari");
    await dialog.getByLabel("Mobile number").fill("9811000011");
    await dialog.getByLabel("Treatment and medical records").check();
    await dialog.getByLabel("Appointment and follow-up reminders").check();
    await waitForLocalDbSync(page, async () => {
      await dialog.getByRole("button", { name: "Save patient" }).click();
    });
    await waitForServerDbMatch(page.request, (db) => {
      const p = db.tables.patients.find((r) => r["full_name"] === "CONSENT KUMARI");
      expect(p).toBeTruthy();
      const rows = (db.tables.patient_consents ?? []).filter((c) => c["patient_id"] === p!["id"]);
      expect(rows.map((c) => c["purpose"]).sort()).toEqual(["reminders", "treatment"]);
      expect(rows.every((c) => c["channel"] === "front_desk" && c["granted_at"])).toBe(true);
    });

    // The seeded demo patient has no consent on file yet.
    const demoCard = page.locator("article").filter({ hasText: "Demo Patient" });
    await expect(demoCard.getByText("Consent pending")).toBeVisible();
    const newCard = page.locator("article").filter({ hasText: "CONSENT KUMARI" });
    await expect(newCard.getByText("Consent pending")).toHaveCount(0);

    await demoCard.getByRole("button", { name: "Record consent" }).click();
    const consentDialog = page.getByRole("dialog");
    await consentDialog.getByLabel("Treatment and medical records").check();
    await waitForLocalDbSync(page, async () => {
      await consentDialog.getByRole("button", { name: "Save consent" }).click();
    });
    await expect(demoCard.getByText("Consent pending")).toHaveCount(0);
    errors.assertZeroErrors();
  });

  test("patient withdraws consent, downloads data, requests erasure; admin completes it", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);
    await loginAsDemoPatient(page);
    const privacy = page.getByRole("region", { name: "Your data and privacy" });
    await expect(privacy.getByRole("note", { name: "Needs legal review" })).toBeVisible();

    await waitForLocalDbSync(page, async () => {
      await privacy
        .getByRole("button", { name: "Give consent: Health camps and hospital news" })
        .click();
    });
    await waitForLocalDbSync(page, async () => {
      await privacy
        .getByRole("button", { name: "Withdraw consent: Health camps and hospital news" })
        .click();
    });
    await expect(
      privacy.getByRole("button", { name: "Give consent: Health camps and hospital news" }),
    ).toBeVisible();
    await waitForServerDbMatch(page.request, (db) => {
      const rows = (db.tables.patient_consents ?? []).filter((c) => c["purpose"] === "marketing");
      expect(rows).toHaveLength(1);
      expect(rows[0]!["withdrawn_at"]).toBeTruthy();
    });

    const downloadPromise = page.waitForEvent("download");
    await privacy.getByRole("button", { name: "Download my data" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^my-data-BH-26-001001-\d{4}-\d{2}-\d{2}\.json$/);
    const exported = JSON.parse(readFileSync((await download.path())!, "utf8")) as {
      patient: { id: string };
      records: Record<string, unknown[]>;
    };
    expect(exported.patient.id).toBe(DEMO_PATIENT_ID);
    expect(exported.records["patient_consents"]).toHaveLength(1);

    const form = privacy.getByRole("form", { name: "Data request" });
    await form.getByLabel("Details").fill("Please remove my address");
    await waitForLocalDbSync(page, async () => {
      await form.getByRole("button", { name: "Send request" }).click();
    });
    await expect(privacy.getByRole("list", { name: "My data requests" })).toContainText("pending");

    await signOutCurrentUser(page);
    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: "Administration" }).click();
    await page.waitForURL("**/administration");
    const queue = page.getByRole("region", { name: "Data protection requests" });
    await queue
      .getByLabel("Resolution note for erasure request")
      .fill("Address cleared; medical records kept as required by law");
    await waitForLocalDbSync(page, async () => {
      await queue.getByRole("button", { name: "Mark completed" }).click();
    });
    await expect(queue.getByText("completed", { exact: true })).toBeVisible();
    await waitForServerDbMatch(page.request, (db) => {
      const p = db.tables.patients.find((r) => r["id"] === DEMO_PATIENT_ID)!;
      expect(p["address"]).toBeNull();
      expect(p["full_name"]).toBe("Demo Patient");
    });

    await signOutCurrentUser(page);
    await loginAsDemoPatient(page);
    await expect(
      page
        .getByRole("region", { name: "Your data and privacy" })
        .getByRole("list", { name: "My data requests" }),
    ).toContainText("Address cleared");
    errors.assertZeroErrors();
  });
});
