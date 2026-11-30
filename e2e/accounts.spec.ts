import { expect, test, type Page } from "@playwright/test";

import { loginAsStaffAdmin, selectRadixOption, signOutCurrentUser } from "./helpers/auth";
import { attachRuntimeErrorGuard, seedCleanBaselineDb, waitForServerDbMatch } from "./helpers/db";

async function staffSignIn(page: Page, email: string, password: string) {
  await page.goto("/auth?login=staff", { waitUntil: "networkidle" });
  const panel = page.getByRole("tabpanel", { name: "Sign in" });
  await panel.getByLabel("Email", { exact: true }).fill(email);
  await panel.getByLabel("Password", { exact: true }).fill(password);
  await panel.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
}

async function completeForcedChange(page: Page, current: string, next: string) {
  await expect(page.getByRole("heading", { name: "Set a new password" })).toBeVisible();
  const form = page.getByRole("form", { name: "Change password" });
  await form.getByLabel("Current password").fill(current);
  await form.getByLabel("New password", { exact: true }).fill(next);
  await form.getByLabel("Confirm new password").fill(next);
  await form.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByRole("heading", { name: "Set a new password" })).toHaveCount(0);
}

test.describe("Offline accounts: password change and admin-managed logins", () => {
  test("an install still using the published demo password must change it in-app", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page, (db) => {
      db.auth_users[0]!["password"] = "Admin@12345";
    });
    const errors = attachRuntimeErrorGuard(page);

    await staffSignIn(page, "admin@bhagwati.local", "Admin@12345");
    await completeForcedChange(page, "Admin@12345", "Hospital2026secure");
    await expect(page.getByRole("link", { name: /Dashboard/i }).first()).toBeVisible();

    await signOutCurrentUser(page);
    await staffSignIn(page, "admin@bhagwati.local", "Hospital2026secure");
    await expect(page.getByRole("heading", { name: "Set a new password" })).toHaveCount(0);
    errors.assertZeroErrors();
  });

  test("admin adds a staff login; the staff member must set their own password", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page);
    const errors = attachRuntimeErrorGuard(page);

    await loginAsStaffAdmin(page);
    await page.getByRole("link", { name: "Administration" }).click();
    await page.waitForURL("**/administration");
    const form = page.getByRole("form", { name: "Add staff login" });
    await form.getByLabel("Full name").fill("Nurse Asha");
    await form.getByLabel("Login email").fill("asha@bhagwati.local");
    await form.getByLabel("Department").fill("IPD");
    await selectRadixOption(page, form.getByRole("combobox", { name: "Staff role" }), /^Nurse$/i);
    await form.getByLabel("Temporary password").fill("Welcome2026asha");
    await form.getByRole("button", { name: "Add staff login" }).click();
    await expect(page.getByText(/Login created for Nurse Asha/i)).toBeVisible();
    await expect(page.getByText(/asha@bhagwati.local · must change password/i)).toBeVisible();
    await waitForServerDbMatch(page.request, (db) => {
      expect(db.auth_users.some((u) => u["email"] === "asha@bhagwati.local")).toBe(true);
    });

    await signOutCurrentUser(page);
    await staffSignIn(page, "asha@bhagwati.local", "Welcome2026asha");
    await completeForcedChange(page, "Welcome2026asha", "AshaOwnPass2026");
    await expect(page.getByRole("link", { name: /IPD/i }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Administration" })).toHaveCount(0);
    errors.assertZeroErrors();
  });
});
