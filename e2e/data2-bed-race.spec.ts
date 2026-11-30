import { expect, test } from "@playwright/test";

import {
  fillFieldByLabel,
  fillWardField,
  loginAsStaffAdmin,
  selectFieldOption,
} from "./helpers/auth";
import {
  attachRuntimeErrorGuard,
  DEMO_PATIENT_ID,
  LOCAL_DB_KEY,
  seedCleanBaselineDb,
  waitForServerDbMatch,
} from "./helpers/db";

// DATA-2: the UI check uses the board it loaded; if another terminal takes the
// bed in the meantime, the data layer (Postgres unique index / offline twin)
// must still refuse the second admission.
test("DATA-2: a bed taken by another terminal after the form opened is still refused", async ({
  page,
}) => {
  await seedCleanBaselineDb(page);
  const errors = attachRuntimeErrorGuard(page, {
    allowConsoleErrorPatterns: [/ipd_admissions_active_bed_key|duplicate key/i],
  });

  await loginAsStaffAdmin(page);
  await page.getByRole("link", { name: /IPD/i }).click();
  await page.waitForURL("**/ipd");
  await page.getByRole("button", { name: /New Direct Admission/i }).click();
  const dialog = page.getByRole("dialog");
  await selectFieldOption(page, dialog, /Patient/i, /Demo Patient/i, /Select.*patient/i);
  await fillWardField(page, dialog, "ICU");
  await fillFieldByLabel(dialog, /Bed/i, "ICU-07");
  await expect(dialog.getByText(/currently occupied/i)).toHaveCount(0);

  // Another terminal admits someone into ICU-07 now (the open form does not know).
  await page.evaluate(
    ({ key, patientId }) => {
      const db = JSON.parse(window.localStorage.getItem(key) ?? "{}");
      const now = new Date().toISOString();
      db.tables.ipd_admissions.push({
        id: "race-winner",
        patient_id: patientId,
        appointment_id: null,
        admission_status: "admitted",
        ward: "ICU",
        bed_number: "ICU-07",
        admitted_at: now,
        discharged_at: null,
        attending_doctor: null,
        notes: "admitted from another terminal",
        nursing_notes: null,
        doctor_notes: null,
        created_by: null,
        created_at: now,
        updated_at: now,
      });
      window.localStorage.setItem(key, JSON.stringify(db));
    },
    { key: LOCAL_DB_KEY, patientId: DEMO_PATIENT_ID },
  );

  await dialog
    .getByRole("button", { name: /Admit|Create|Save/i })
    .last()
    .click();
  await expect(page.getByText(/Bed ICU-07 in ICU ward was just taken/i)).toBeVisible();

  const stored = JSON.parse(
    (await page.evaluate((key) => window.localStorage.getItem(key), LOCAL_DB_KEY)) ?? "{}",
  );
  const icu07 = stored.tables.ipd_admissions.filter(
    (a: Record<string, unknown>) => a["bed_number"] === "ICU-07",
  );
  expect(icu07).toHaveLength(1);
  expect(icu07[0].id).toBe("race-winner");
  await waitForServerDbMatch(page.request, () => undefined);
  errors.assertZeroErrors();
});
