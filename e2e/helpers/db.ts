import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const BASE_URL = `http://127.0.0.1:${process.env["E2E_PORT"] ?? "4173"}`;
export const LOCAL_DB_KEY = "bhagwati.local.db.v1";
export const SUPABASE_CONFIG_KEY = "bhagwati.supabase.config.v1";
export const REFERRAL_QUEUE_KEY = "bhagwati:discharge-summary-queue";

export const ADMIN_USER_ID = "11111111-1111-4111-8111-111111111111";
export const DEMO_PATIENT_USER_ID = "22222222-2222-4222-8222-222222222222";
export const DEMO_PATIENT_ID = "33333333-3333-4333-8333-333333333333";

export type LocalDbRecord = Record<string, unknown>;

export type LocalDbPayload = {
  auth_users: LocalDbRecord[];
  session_user_id: string | null;
  counters: {
    uhid: number;
    invoice: number;
    audit: number;
  };
  tables: {
    profiles: LocalDbRecord[];
    user_roles: LocalDbRecord[];
    patients: LocalDbRecord[];
    appointments: LocalDbRecord[];
    ipd_admissions: LocalDbRecord[];
    lab_orders: LocalDbRecord[];
    invoices: LocalDbRecord[];
    payment_transactions: LocalDbRecord[];
    password_reset_otps: LocalDbRecord[];
    follow_ups: LocalDbRecord[];
    call_logs: LocalDbRecord[];
    audit_logs: LocalDbRecord[];
    enquiries: LocalDbRecord[];
    referral_summaries: LocalDbRecord[];
    pharmacy_inventory: LocalDbRecord[];
    pharmacy_dispenses: LocalDbRecord[];
    patient_consents?: LocalDbRecord[];
    rx_templates?: LocalDbRecord[];
    rx_favourite_medicines?: LocalDbRecord[];
    data_subject_requests?: LocalDbRecord[];
  };
};

export function createBaselineDb(
  mutate?: (db: LocalDbPayload) => void,
  now = "2026-11-27T10:00:00.000Z",
): LocalDbPayload {
  const db: LocalDbPayload = {
    auth_users: [
      {
        id: ADMIN_USER_ID,
        email: "admin@bhagwati.local",
        password: "Admin#E2e-2026",
        raw_user_meta_data: { full_name: "Bhagwati Admin" },
        created_at: now,
      },
      {
        id: DEMO_PATIENT_USER_ID,
        email: "patient@bhagwati.local",
        password: "Patient#E2e-2026",
        phone: "9999999902",
        raw_user_meta_data: { full_name: "Demo Patient" },
        created_at: now,
      },
    ],
    session_user_id: null,
    counters: { uhid: 1001, invoice: 1, audit: 1 },
    tables: {
      profiles: [
        {
          id: ADMIN_USER_ID,
          full_name: "Bhagwati Admin",
          employee_code: "ADM-001",
          department: "Administration",
          designation: "System Administrator",
          phone: "+919999999901",
          avatar_url: null,
          is_active: true,
          created_at: now,
          updated_at: now,
        },
        {
          id: DEMO_PATIENT_USER_ID,
          full_name: "Demo Patient",
          employee_code: null,
          department: null,
          designation: null,
          phone: "+919999999902",
          avatar_url: null,
          is_active: true,
          created_at: now,
          updated_at: now,
        },
      ],
      user_roles: [
        {
          id: "44444444-4444-4444-8444-444444444441",
          user_id: ADMIN_USER_ID,
          role: "super_admin",
          created_at: now,
        },
        {
          id: "44444444-4444-4444-8444-444444444442",
          user_id: ADMIN_USER_ID,
          role: "admin",
          created_at: now,
        },
        {
          id: "44444444-4444-4444-8444-444444444443",
          user_id: DEMO_PATIENT_USER_ID,
          role: "patient",
          created_at: now,
        },
      ],
      patients: [
        {
          id: DEMO_PATIENT_ID,
          uhid: "BH-26-001001",
          user_id: DEMO_PATIENT_USER_ID,
          full_name: "Demo Patient",
          age: 31,
          date_of_birth: null,
          gender: "female",
          phone: "+919999999902",
          alt_phone: null,
          email: "patient@bhagwati.local",
          address: "Daltonganj",
          city: "Daltonganj",
          blood_group: "B+",
          allergies: null,
          chronic_conditions: null,
          lead_source: "Walk-in",
          referring_doctor: null,
          insurance_provider: null,
          insurance_number: null,
          emergency_contact: null,
          notes: null,
          created_by: ADMIN_USER_ID,
          created_at: now,
          updated_at: now,
        },
      ],
      appointments: [],
      ipd_admissions: [],
      lab_orders: [],
      invoices: [],
      payment_transactions: [],
      password_reset_otps: [],
      follow_ups: [],
      call_logs: [],
      audit_logs: [],
      enquiries: [],
      referral_summaries: [],
      pharmacy_inventory: [],
      pharmacy_dispenses: [],
    },
  };

  if (mutate) {
    mutate(db);
  }
  return db;
}

export async function installPrintStub(page: Page): Promise<void> {
  await page.context().addInitScript(() => {
    const win = window as unknown as {
      print: () => void;
      open: typeof window.open;
      __e2ePrintCount?: number;
    };
    win.__e2ePrintCount = 0;

    const patchPrint = (target: Window) => {
      const targetWin = target as unknown as {
        print: () => void;
        __e2ePrintCount?: number;
      };
      targetWin.print = () => {
        targetWin.__e2ePrintCount = (targetWin.__e2ePrintCount ?? 0) + 1;
        if (target !== window) {
          win.__e2ePrintCount = (win.__e2ePrintCount ?? 0) + 1;
        }
      };
    };

    patchPrint(window);

    const origOpen = window.open.bind(window);
    win.open = (...args: Parameters<typeof window.open>) => {
      const child = origOpen(...args);
      if (child) {
        try {
          patchPrint(child);
          const origClose = child.document.close.bind(child.document);
          child.document.close = () => {
            origClose();
            patchPrint(child);
          };
        } catch {
          // ignore cross-origin popups
        }
      }
      return child;
    };
  });
}

export async function seedCleanBaselineDb(
  page: Page,
  mutate?: (db: LocalDbPayload) => void,
): Promise<LocalDbPayload> {
  const baseline = createBaselineDb(mutate);
  const serialized = JSON.stringify(baseline);

  const response = await page.request.post(`${BASE_URL}/api/local-db`, {
    data: serialized,
    headers: { "content-type": "application/json", "x-bhn-local-db": "1" },
  });
  expect(response.ok()).toBe(true);

  await installPrintStub(page);

  await page.addInitScript(
    ({
      dbKey,
      configKey,
      queueKey,
      payload,
    }: {
      dbKey: string;
      configKey: string;
      queueKey: string;
      payload: string;
    }) => {
      if (!window.sessionStorage.getItem("__e2e_db_seeded")) {
        window.sessionStorage.setItem("__e2e_db_seeded", "1");
        window.localStorage.removeItem(configKey);
        window.localStorage.removeItem(queueKey);
        const toRemove: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const key = window.localStorage.key(i);
          if (key && key.startsWith("bhagwati:referral")) {
            toRemove.push(key);
          }
        }
        for (const key of toRemove) {
          window.localStorage.removeItem(key);
        }
        window.localStorage.setItem(dbKey, payload);
      }
    },
    {
      dbKey: LOCAL_DB_KEY,
      configKey: SUPABASE_CONFIG_KEY,
      queueKey: REFERRAL_QUEUE_KEY,
      payload: serialized,
    },
  );

  return baseline;
}

export async function waitForLocalDbSync(page: Page, action: () => Promise<void>): Promise<void> {
  const responsePromise = page.waitForResponse(
    (res) =>
      res.url().includes("/api/local-db") &&
      res.request().method() === "POST" &&
      res.status() >= 200 &&
      res.status() < 300,
  );
  await action();
  await responsePromise;
}

export async function readServerLocalDb(request: APIRequestContext): Promise<LocalDbPayload> {
  const response = await request.get(`${BASE_URL}/api/local-db`, {
    headers: { "x-bhn-local-db": "1" },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()) as LocalDbPayload;
}

export async function waitForServerDbMatch(
  request: APIRequestContext,
  assertion: (db: LocalDbPayload) => void,
  timeout = 10_000,
): Promise<LocalDbPayload> {
  let latest!: LocalDbPayload;
  await expect(async () => {
    latest = await readServerLocalDb(request);
    assertion(latest);
  }).toPass({ timeout });
  return latest;
}

export function dateOffsetISO(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return d.toISOString().slice(0, 10);
}

export type RuntimeErrorGuard = {
  assertZeroErrors: () => void;
  getPageErrors: () => string[];
  getConsoleErrors: () => string[];
};

const DEFAULT_ALLOWED_CONSOLE_PATTERNS: RegExp[] = [
  /cannot be a descendant of/i,
  /cannot contain a nested/i,
];

export function attachRuntimeErrorGuard(
  page: Page,
  options?: { allowConsoleErrorPatterns?: RegExp[] },
): RuntimeErrorGuard {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const allowed = [
    ...DEFAULT_ALLOWED_CONSOLE_PATTERNS,
    ...(options?.allowConsoleErrorPatterns ?? []),
  ];

  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      if (!allowed.some((pattern) => pattern.test(text))) {
        consoleErrors.push(text);
      }
    }
  });

  return {
    getPageErrors: () => [...pageErrors],
    getConsoleErrors: () => [...consoleErrors],
    assertZeroErrors: () => {
      expect(pageErrors, `Uncaught pageerror(s): ${pageErrors.join("; ")}`).toEqual([]);
      expect(consoleErrors, `Console error(s): ${consoleErrors.join("; ")}`).toEqual([]);
    },
  };
}
