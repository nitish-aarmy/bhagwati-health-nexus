import { expect, test, type Page } from "@playwright/test";

import { loginAsStaffAdmin } from "./helpers/auth";
import { seedCleanBaselineDb, waitForLocalDbSync, waitForServerDbMatch } from "./helpers/db";

/** Counts real user clicks so the "under 5 clicks" requirement is asserted, not assumed. */
function clickCounter(page: Page) {
  let clicks = 0;
  const click = async (locator: ReturnType<Page["locator"]>) => {
    clicks += 1;
    await locator.click();
  };
  return { click, count: () => clicks };
}

test.describe("RX-1 one-tap prescription templates", () => {
  test("RX1-01: template + save completes the Rx in under 5 clicks", async ({ page }) => {
    await seedCleanBaselineDb(page);
    await loginAsStaffAdmin(page);
    await page.goto("/appointments");
    await page.getByRole("button", { name: "Book appointment" }).click();
    const bookDialog = page.getByRole("dialog");
    await bookDialog
      .getByRole("combobox")
      .filter({ hasText: /Select patient/i })
      .click();
    await page
      .getByRole("option", { name: /Demo Patient/i })
      .first()
      .click();
    await bookDialog.getByLabel("Date & time").fill("2026-12-04T11:00");
    await bookDialog.getByLabel("Chief complaint / Reason").fill("Fever since 2 days");
    await bookDialog.getByRole("button", { name: "Confirm booking" }).click();
    await expect(page.getByText("Appointment booked")).toBeVisible();

    const counter = clickCounter(page);
    // Click 1: open Consult / Rx
    await counter.click(page.getByRole("button", { name: "Consult / Rx" }).first());
    const emr = page.getByRole("dialog");
    await expect(emr.getByTestId("rx-quick-panel")).toBeVisible();
    await expect(emr.getByTestId("rx-dose-note")).toContainText(/doctor must confirm/i);

    // Click 2: one-tap template fills diagnosis, medicines, advice, tests
    await counter.click(emr.getByRole("button", { name: "Fever / viral", exact: true }));
    await expect(emr.getByLabel("Clinical Diagnosis")).toHaveValue("Acute viral fever");
    const rows = emr.getByTestId("rx-medicine-row");
    await expect(rows).toHaveCount(1);
    await expect(rows.first().getByLabel("Medicine 1 name")).toHaveValue("Paracetamol");
    await expect(rows.first().getByLabel("Medicine 1 dose")).toHaveValue("650 mg");
    await expect(rows.first().getByLabel("Paracetamol frequency 1-1-1")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(emr.getByLabel("Advice")).toHaveValue(/Plenty of oral fluids/);
    await expect(emr.getByLabel("Test Complete Blood Count (CBC)")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Everything stays editable by taps: change frequency 1-1-1 -> 1-0-1
    await counter.click(rows.first().getByLabel("Paracetamol frequency 1-0-1"));

    // Click 4: save
    await waitForLocalDbSync(page, async () => {
      await counter.click(emr.getByRole("button", { name: "Save Consultation & Complete" }));
    });
    await expect(page.getByText("OPD consultation & prescription saved")).toBeVisible();
    expect(counter.count()).toBeLessThan(5);

    await waitForServerDbMatch(page.request, (db) => {
      // Text inputs are upper-cased by the app, so match the reason case-insensitively.
      const saved = db.tables.appointments.find(
        (a) => String(a["reason"] ?? "").toLowerCase() === "fever since 2 days",
      );
      expect(saved?.["diagnosis"]).toBe("Acute viral fever");
      expect(String(saved?.["prescription"])).toContain(
        "1. Paracetamol · 650 mg — 1-0-1 — After food — 3 days",
      );
      expect(String(saved?.["prescription"])).toContain(
        "Tests advised: Complete Blood Count (CBC)",
      );
    });
  });

  test("RX1-02: save as my template, star a medicine, and repeat last Rx for the patient", async ({
    page,
  }) => {
    await seedCleanBaselineDb(page, (db) => {
      db.tables.appointments.push(
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
          patient_id: "33333333-3333-4333-8333-333333333333",
          scheduled_at: "2026-11-20T05:00:00.000Z",
          visit_type: "opd",
          doctor_name: "Dr. Sushil Pander",
          reason: "Acidity",
          diagnosis: "Acid peptic disease / GERD",
          prescription:
            "1. Pantoprazole · 40 mg — 1-0-0 — Before food — 14 days\n\nAdvice: Avoid spicy food.",
          status: "completed",
          token_number: 1,
        },
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
          patient_id: "33333333-3333-4333-8333-333333333333",
          scheduled_at: "2026-12-04T05:00:00.000Z",
          visit_type: "opd",
          doctor_name: "Dr. Sushil Pander",
          reason: "Follow-up acidity",
          diagnosis: null,
          prescription: null,
          status: "scheduled",
          token_number: 2,
        },
      );
    });
    await loginAsStaffAdmin(page);
    await page.goto("/appointments");
    const todayRow = page.getByRole("row").filter({ hasText: "Follow-up acidity" });
    await todayRow.getByRole("button", { name: "Consult / Rx" }).click();
    const emr = page.getByRole("dialog");
    await expect(emr.getByTestId("rx-quick-panel")).toBeVisible();

    // Repeat last Rx (one tap)
    await emr.getByTestId("rx-repeat-last").click();
    await expect(emr.getByLabel("Clinical Diagnosis")).toHaveValue("Acid peptic disease / GERD");
    const rows = emr.getByTestId("rx-medicine-row");
    await expect(rows).toHaveCount(1);
    await expect(rows.first().getByLabel("Medicine 1 name")).toHaveValue("Pantoprazole");
    await expect(emr.getByLabel("Advice")).toHaveValue("Avoid spicy food.");

    // Star the medicine -> favourite chip
    await rows.first().getByLabel("Star Pantoprazole").click();
    await expect(page.getByText("Starred in My favourites")).toBeVisible();
    await expect(
      emr.getByRole("group", { name: "My favourite medicines" }).getByRole("button"),
    ).toHaveCount(1);

    // Save current Rx as my template
    await emr.getByRole("button", { name: "Save current Rx as my template" }).click();
    await emr.getByLabel("Template name").fill("My acidity");
    await emr.getByRole("button", { name: "Save template", exact: true }).click();
    await expect(page.getByText("Saved to My templates")).toBeVisible();
    const mine = emr.getByRole("group", { name: "My templates" });
    // Template names typed into an input are stored upper-case by the app.
    await expect(mine.getByRole("button", { name: /^my acidity$/i })).toBeVisible();

    await waitForServerDbMatch(page.request, (db) => {
      const templates = (db.tables.rx_templates ?? []).filter((t) => t["scope"] === "personal");
      expect(templates).toHaveLength(1);
      expect(String(templates[0]?.["name"]).toLowerCase()).toBe("my acidity");
      expect(templates[0]?.["doctor_id"]).toBe("11111111-1111-4111-8111-111111111111");
      expect(db.tables.rx_favourite_medicines ?? []).toHaveLength(1);
    });

    // Apply my template after clearing diagnosis: still one tap
    await emr.getByLabel("Clinical Diagnosis").fill("");
    await mine.getByRole("button", { name: /^my acidity$/i }).click();
    await expect(emr.getByLabel("Clinical Diagnosis")).toHaveValue("Acid peptic disease / GERD");
  });
});
