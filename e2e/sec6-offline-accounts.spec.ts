import { expect, test } from "@playwright/test";

import { loginAsStaffAdmin, STAFF_ADMIN_CREDS, DEMO_PATIENT_CREDS } from "./helpers/auth";
import {
  attachRuntimeErrorGuard,
  readServerLocalDb,
  seedCleanBaselineDb,
  waitForServerDbMatch,
} from "./helpers/db";

// SEC-6: offline mode has no built-in admin password and never keeps clear text.
test.describe("SEC-6: offline accounts", () => {
  test("first run with no accounts asks for an administrator and stores only a hash", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page, (db) => {
      db.auth_users = [];
      db.tables.profiles = [];
      db.tables.user_roles = [];
      db.tables.patients = [];
    });
    const errors = attachRuntimeErrorGuard(page);

    await page.goto("/auth?login=staff", { waitUntil: "networkidle" });
    const form = page.getByRole("form", { name: "Create administrator" });
    await expect(form).toBeVisible();
    await expect(page.getByRole("tabpanel", { name: "Sign in" })).toHaveCount(0);

    const strong = "Hospital#Admin2026";
    await form.getByLabel("Full name").fill("Head Administrator");
    await form.getByLabel("Admin email").fill("head.admin@bhagwati.local");
    await form.getByLabel("New password").fill("Admin@12345");
    await expect(form.getByText(/Needs at least 12 characters/i)).toBeVisible();
    await form.getByLabel("New password").fill(strong);
    await form.getByLabel("Confirm password").fill(strong);
    await form.getByRole("button", { name: "Create administrator" }).click();

    await page.waitForURL("**/dashboard");
    const disk = await waitForServerDbMatch(page.request, (db) => {
      expect(db.auth_users).toHaveLength(1);
      expect(String(db.auth_users[0]?.["password_hash"])).toMatch(/^pbkdf2-sha256\$/);
    });
    expect(JSON.stringify(disk)).not.toContain(strong);
    expect(disk.auth_users[0]?.["password"]).toBeUndefined();
    errors.assertZeroErrors();
  });

  test("legacy clear-text passwords are upgraded to hashes and still work", async ({ page }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
    await waitForServerDbMatch(page.request, (db) => {
      const text = JSON.stringify(db.auth_users);
      expect(text).not.toContain(STAFF_ADMIN_CREDS.password);
      expect(text).not.toContain(DEMO_PATIENT_CREDS.password);
      expect(
        db.auth_users.every((u) => String(u["password_hash"]).startsWith("pbkdf2-sha256$")),
      ).toBe(true);
    });
    expect((await readServerLocalDb(page.request)).auth_users).toHaveLength(2);
    errors.assertZeroErrors();
  });
});
