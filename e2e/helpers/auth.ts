import { expect, type Locator, type Page } from "@playwright/test";

import { waitForLocalDbSync, waitForServerDbMatch } from "./db";

export const STAFF_ADMIN_CREDS = {
  email: "admin@bhagwati.local",
  password: "Admin#E2e-2026",
};

export const DEMO_PATIENT_CREDS = {
  mobile: "9999999902",
  email: "patient@bhagwati.local",
  password: "Patient#E2e-2026",
};

export async function loginAsStaffAdmin(page: Page): Promise<void> {
  await page.goto("/auth?login=staff", { waitUntil: "networkidle" });
  const panel = page.getByRole("tabpanel", { name: "Sign in" });
  await expect(panel.getByLabel("Email", { exact: true })).toBeVisible();
  await panel.getByLabel("Email", { exact: true }).fill(STAFF_ADMIN_CREDS.email);
  await panel.getByLabel("Password", { exact: true }).fill(STAFF_ADMIN_CREDS.password);
  await waitForLocalDbSync(page, async () => {
    await panel.getByRole("button", { name: "Sign in" }).click();
  });
  await page.waitForURL("**/dashboard");
  await waitForServerDbMatch(page.request, (db) => {
    expect(db.session_user_id).toBeTruthy();
  });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

export async function loginAsDemoPatient(page: Page): Promise<void> {
  await page.goto("/auth?login=patient", { waitUntil: "networkidle" });
  const panel = page.getByRole("tabpanel", { name: "Sign in" });
  await panel.getByRole("button", { name: "Patient mobile" }).click();
  await expect(panel.getByLabel("Mobile number", { exact: true })).toBeVisible();
  await panel.getByLabel("Mobile number", { exact: true }).fill(DEMO_PATIENT_CREDS.mobile);
  await panel.getByLabel("Password", { exact: true }).fill(DEMO_PATIENT_CREDS.password);
  await waitForLocalDbSync(page, async () => {
    await panel.getByRole("button", { name: "Sign in" }).click();
  });
  await page.waitForURL("**/portal");
  await waitForServerDbMatch(page.request, (db) => {
    expect(db.session_user_id).toBeTruthy();
  });
  await expect(page.getByRole("heading", { level: 1, name: "My Health Portal" })).toBeVisible();
}

export async function signOutCurrentUser(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/auth**");
  await waitForServerDbMatch(page.request, (db) => {
    expect(db.session_user_id).toBeNull();
  });
  await expect(page.getByRole("tab", { name: "Sign in" })).toBeVisible();
}

export async function selectRadixOption(
  page: Page,
  trigger: Locator,
  optionMatcher: string | RegExp,
): Promise<void> {
  await expect(trigger).toBeVisible();
  await trigger.click();
  const option = page.getByRole("option", { name: optionMatcher }).first();
  await expect(option).toBeVisible();
  await option.click();
}

function isPageScope(scope: Page | Locator): scope is Page {
  return typeof (scope as Page).goto === "function";
}

async function resolveActiveScope(scope: Page | Locator): Promise<Page | Locator> {
  if (!isPageScope(scope)) {
    return scope;
  }
  const dialog = scope.getByRole("dialog").last();
  await dialog.waitFor({ state: "visible", timeout: 400 }).catch(() => {});
  if (await dialog.isVisible().catch(() => false)) {
    return dialog;
  }
  return scope;
}

export async function resolveSelectTrigger(
  scope: Page | Locator,
  labelMatcher: string | RegExp,
  fallbackTriggerMatcher?: string | RegExp,
): Promise<Locator> {
  const activeScope = await resolveActiveScope(scope);
  const byLabel = activeScope.getByLabel(labelMatcher);
  const siblingTrigger = activeScope
    .locator("label")
    .filter({ hasText: labelMatcher })
    .locator("xpath=..")
    .getByRole("combobox");
  const labelFallback = activeScope.getByRole("combobox").filter({ hasText: labelMatcher });

  let trigger = byLabel.or(siblingTrigger);
  if (fallbackTriggerMatcher) {
    const fallbackByText = activeScope
      .getByRole("combobox")
      .filter({ hasText: fallbackTriggerMatcher });
    trigger = trigger.or(fallbackByText);
  }
  return trigger.or(labelFallback).first();
}

export async function selectFieldOption(
  page: Page,
  scope: Page | Locator,
  labelMatcher: string | RegExp,
  optionMatcher: string | RegExp,
  fallbackTriggerMatcher?: string | RegExp,
): Promise<void> {
  const trigger = await resolveSelectTrigger(scope, labelMatcher, fallbackTriggerMatcher);
  await selectRadixOption(page, trigger, optionMatcher);
}

export async function resolveInputByLabel(
  scope: Page | Locator,
  labelMatcher: string | RegExp,
): Promise<Locator> {
  const activeScope = await resolveActiveScope(scope);
  const byLabel = activeScope.getByLabel(labelMatcher);
  const bySibling = activeScope
    .locator("label")
    .filter({ hasText: labelMatcher })
    .locator("xpath=..")
    .locator("input, textarea, select:not([aria-hidden='true']), [role='combobox']");
  return byLabel.or(bySibling).first();
}

export async function fillFieldByLabel(
  scope: Page | Locator,
  labelMatcher: string | RegExp,
  value: string,
): Promise<void> {
  const field = await resolveInputByLabel(scope, labelMatcher);
  await expect(field).toBeVisible();
  // Some fields became Radix selects (e.g. IPD Attending Doctor): pick the option instead.
  if ((await field.getAttribute("role")) === "combobox") {
    const page = field.page();
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    await selectRadixOption(page, field, new RegExp(`^${escaped}$`, "i"));
    return;
  }
  await field.fill(value);
}

export async function fillWardField(
  page: Page,
  scope: Page | Locator,
  wardValue: "General" | "Private" | "ICU",
): Promise<void> {
  const control = await resolveInputByLabel(scope, /Ward/i);
  await expect(control).toBeVisible();
  if ((await control.getAttribute("role")) === "combobox") {
    await selectRadixOption(page, control, new RegExp(`^${wardValue}$`, "i"));
  } else {
    await control.fill(wardValue);
  }
}
