// Hybrid Cloud-First Supabase Client for Bhagwati Smart Hospital ERP.
// Uses official @supabase/supabase-js against Supabase PostgreSQL whenever a live
// Supabase project URL & key are configured, with automatic/configurable offline
// local fallback so hospital operations continue uninterrupted during network outages.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import { normalizeIndianMobile } from "@/lib/mobile";
import {
  adminPasswordProblems,
  hashPassword,
  isKnownDefaultPassword,
  isPasswordHash,
  newPasswordProblems,
  verifyPassword,
} from "@/lib/local-password";
import { systemRxTemplateRows } from "@/lib/rx-templates";
import { canAccess, type AppRole } from "@/lib/roles";

type AnyRecord = Record<string, unknown>;

type LocalUser = {
  id: string;
  email: string;
  // SEC-6: PBKDF2 hash (src/lib/local-password.ts). `password` is only read to
  // migrate databases written before hashing existed and is deleted on upgrade.
  password_hash?: string;
  password?: string;
  // Set by an admin reset / staff creation, or when a known demo password is
  // used: the user must choose a new password before using the app.
  must_change_password?: boolean;
  phone?: string | null;
  raw_user_meta_data?: Record<string, unknown>;
  created_at: string;
};

type LocalSession = {
  access_token: string;
  user: {
    id: string;
    email: string;
    phone?: string | null;
    user_metadata?: Record<string, unknown>;
  };
};

type LocalDb = {
  auth_users: LocalUser[];
  session_user_id: string | null;
  counters: {
    uhid: number;
    invoice: number;
    audit: number;
  };
  tables: {
    profiles: AnyRecord[];
    user_roles: AnyRecord[];
    patients: AnyRecord[];
    appointments: AnyRecord[];
    ipd_admissions: AnyRecord[];
    lab_orders: AnyRecord[];
    invoices: AnyRecord[];
    payment_transactions: AnyRecord[];
    password_reset_otps: AnyRecord[];
    follow_ups: AnyRecord[];
    call_logs: AnyRecord[];
    audit_logs: AnyRecord[];
    enquiries: AnyRecord[];
    referral_summaries: AnyRecord[];
    pharmacy_inventory: AnyRecord[];
    pharmacy_dispenses: AnyRecord[];
    patient_consents: AnyRecord[];
    data_subject_requests: AnyRecord[];
    rx_templates: AnyRecord[];
    rx_favourite_medicines: AnyRecord[];
  };
};

type QueryResult<T = unknown> = { data: T; error: { message: string; code?: string } | null };

class LocalConstraintError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

// DATA-2 (beds): local twin of the Postgres partial unique index
// ipd_admissions_active_bed_key. Only rows written by this statement are
// checked, so old local data with duplicates stays editable.
const ACTIVE_BED_STATUSES = new Set(["admitted", "under_treatment", "discharge_planned"]);
function activeBedKey(row: AnyRecord): string | null {
  if (!ACTIVE_BED_STATUSES.has(String(row["admission_status"] ?? ""))) return null;
  const bed = String(row["bed_number"] ?? "")
    .trim()
    .toLowerCase();
  if (!bed) return null;
  return `${String(row["ward"] ?? "")
    .trim()
    .toLowerCase()}\u0000${bed}`;
}
// DPDP-1: twins of patient_consents_active_key / data_subject_requests_one_pending.
function assertUniqueActive(
  rows: AnyRecord[],
  written: AnyRecord[],
  keyOf: (row: AnyRecord) => string | null,
  constraint: string,
): void {
  for (const row of written) {
    const key = keyOf(row);
    if (!key) continue;
    if (rows.some((other) => other !== row && other["id"] !== row["id"] && keyOf(other) === key)) {
      throw new LocalConstraintError(
        `duplicate key value violates unique constraint "${constraint}"`,
        "23505",
      );
    }
  }
}
const activeConsentKey = (row: AnyRecord) =>
  row["withdrawn_at"] == null
    ? `${String(row["patient_id"])}\u0000${String(row["purpose"])}`
    : null;
const pendingRequestKey = (row: AnyRecord) =>
  row["status"] === "pending"
    ? `${String(row["patient_id"])}\u0000${String(row["request_type"])}`
    : null;

// RX-1: offline twin of the rx_templates / rx_favourite_medicines seeds and guards.
function withSystemRxTemplates(rows: AnyRecord[]): AnyRecord[] {
  const ids = new Set(rows.map((r) => String(r["id"])));
  return [...rows, ...systemRxTemplateRows().filter((seed) => !ids.has(String(seed["id"])))];
}

function rxOwnerKey(row: AnyRecord): string {
  return `${String(row["doctor_id"] ?? "")}\u0000${String(row["name"] ?? "")
    .trim()
    .toLowerCase()}`;
}

function rxFavouriteKey(row: AnyRecord): string {
  return `${rxOwnerKey(row)}\u0000${String(row["dose"] ?? "")
    .trim()
    .toLowerCase()}`;
}

function assertNotSystemRxTemplate(table: string, row: AnyRecord): void {
  if (table === "rx_templates" && row["scope"] === "system") {
    throw new LocalConstraintError("System Rx templates are read-only", "42501");
  }
}

// DPDP-1: twin of the patient_consents_guard trigger — consent rows are
// evidence; the only change allowed is a one-way withdrawal.
function assertLocalUpdateAllowed(table: string, row: AnyRecord, payload: AnyRecord): void {
  if (table !== "patient_consents") return;
  const keys = Object.keys(payload).filter((k) => payload[k] !== undefined);
  if (
    row["withdrawn_at"] != null ||
    payload["withdrawn_at"] == null ||
    keys.some((k) => k !== "withdrawn_at" && k !== "withdrawn_by")
  ) {
    throw new LocalConstraintError(
      "Only withdrawal (withdrawn_at) can be changed on a consent record",
      "42501",
    );
  }
}

function assertLocalConstraints(table: string, rows: AnyRecord[], written: AnyRecord[]): void {
  if (table === "patient_consents") {
    assertUniqueActive(rows, written, activeConsentKey, "patient_consents_active_key");
    return;
  }
  if (table === "data_subject_requests") {
    assertUniqueActive(rows, written, pendingRequestKey, "data_subject_requests_one_pending");
    return;
  }
  if (table === "rx_templates") {
    assertUniqueActive(
      rows.filter((r) => r["scope"] === "personal"),
      written,
      rxOwnerKey,
      "rx_templates_personal_name_key",
    );
    return;
  }
  if (table === "rx_favourite_medicines") {
    assertUniqueActive(rows, written, rxFavouriteKey, "rx_favourite_medicines_doctor_name_key");
    return;
  }
  if (table !== "ipd_admissions") return;
  for (const row of written) {
    const key = activeBedKey(row);
    if (!key) continue;
    if (
      rows.some(
        (other) => other !== row && other["id"] !== row["id"] && activeBedKey(other) === key,
      )
    ) {
      throw new LocalConstraintError(
        'duplicate key value violates unique constraint "ipd_admissions_active_bed_key"',
        "23505",
      );
    }
  }
}

export type SupabaseRuntimeConfig = {
  mode: "cloud" | "local";
  url: string;
  anonKey: string;
  isPlaceholderUrl: boolean;
  source: "runtime-override" | "env" | "unconfigured";
};

export const DB_KEY = "bhagwati.local.db.v1";
export const SUPABASE_CONFIG_STORAGE_KEY = "bhagwati.supabase.config.v1";

// Old decommissioned Lovable Cloud project ID that returns NXDOMAIN
const DECOMMISSIONED_PROJECT_HOSTS = new Set(["euzehsuyucgwzghsqpln.supabase.co"]);

const authListeners = new Set<(event: string, session: LocalSession | null) => void>();

function isBrowser() {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function nowIso() {
  return new Date().toISOString();
}

function randomId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizePhone(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const digits = input.replace(/\D/g, "");
  if (digits.length === 10) return digits;
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  return null;
}

export function phoneIdentityToEmail(phone: string): string {
  return `m${phone}@patient.local`;
}

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );

    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }

    // New Supabase opaque API keys are not bearer JWTs.
    if (
      isNewSupabaseApiKey(supabaseKey) &&
      headers.get("Authorization") === `Bearer ${supabaseKey}`
    ) {
      headers.delete("Authorization");
    }

    headers.set("apikey", supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

function isDecommissionedUrl(rawUrl: string): boolean {
  if (!rawUrl) return true;
  try {
    const parsed = new URL(rawUrl);
    return DECOMMISSIONED_PROJECT_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return true;
  }
}

function readEnvVar(key: string): string {
  const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  if (metaEnv && typeof metaEnv[key] === "string" && metaEnv[key]) {
    return metaEnv[key]!.trim();
  }
  if (typeof process !== "undefined" && process.env && typeof process.env[key] === "string") {
    return process.env[key]!.trim();
  }
  return "";
}

export function getSupabaseConnectionConfig(): SupabaseRuntimeConfig {
  if (isBrowser()) {
    try {
      const raw = window.localStorage.getItem(SUPABASE_CONFIG_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<{
          mode: "cloud" | "local";
          url: string;
          anonKey: string;
        }>;
        const url = String(parsed.url ?? "").trim();
        const anonKey = String(parsed.anonKey ?? "").trim();
        const isPlaceholder = isDecommissionedUrl(url);
        const mode =
          parsed.mode === "cloud" && url && anonKey && !isPlaceholder ? "cloud" : "local";
        return {
          mode,
          url,
          anonKey,
          isPlaceholderUrl: isPlaceholder,
          source: "runtime-override",
        };
      }
    } catch {
      // ignore corrupted override
    }
  }

  const envUrl = readEnvVar("VITE_SUPABASE_URL") || readEnvVar("SUPABASE_URL");
  const envKey =
    readEnvVar("VITE_SUPABASE_PUBLISHABLE_KEY") ||
    readEnvVar("VITE_SUPABASE_ANON_KEY") ||
    readEnvVar("SUPABASE_PUBLISHABLE_KEY") ||
    readEnvVar("SUPABASE_ANON_KEY");
  const envMode = (readEnvVar("VITE_SUPABASE_MODE") || readEnvVar("SUPABASE_MODE")).toLowerCase();

  const isPlaceholder = isDecommissionedUrl(envUrl);
  const canUseCloud = Boolean(envUrl && envKey && !isPlaceholder && envMode !== "local");

  return {
    mode: canUseCloud ? "cloud" : "local",
    url: envUrl,
    anonKey: envKey,
    isPlaceholderUrl: isPlaceholder,
    source: envUrl || envKey ? "env" : "unconfigured",
  };
}

let _cloudClient: SupabaseClient<Database> | null = null;
let _cloudClientKey = "";

function getOrCreateCloudClient(url: string, anonKey: string): SupabaseClient<Database> {
  const cacheKey = `${url}::${anonKey}`;
  if (_cloudClient && _cloudClientKey === cacheKey) {
    return _cloudClient;
  }

  const rawClient = createClient<Database>(url, anonKey, {
    global: {
      fetch: createSupabaseFetch(anonKey),
    },
    auth: {
      storage: isBrowser() ? window.localStorage : undefined,
      persistSession: true,
      autoRefreshToken: true,
    },
  });

  // Wrap auth.signInWithPassword so 10-digit patient mobile numbers resolve cleanly
  // to m<mobile>@patient.local against real Supabase Auth.
  const originalSignIn = rawClient.auth.signInWithPassword.bind(rawClient.auth);
  rawClient.auth.signInWithPassword = (async (credentials: {
    email?: string;
    phone?: string;
    password: string;
    mobile?: string;
  }) => {
    const rawIdentifier = credentials.mobile ?? credentials.email ?? credentials.phone ?? "";
    const normalizedMobile = normalizePhone(rawIdentifier);
    const resolvedEmail =
      normalizedMobile && !rawIdentifier.includes("@")
        ? phoneIdentityToEmail(normalizedMobile)
        : rawIdentifier.trim();

    return originalSignIn({
      email: resolvedEmail,
      password: credentials.password,
    });
  }) as typeof rawClient.auth.signInWithPassword;

  _cloudClient = rawClient;
  _cloudClientKey = cacheKey;
  return rawClient;
}

export async function testSupabaseConnection(
  urlInput: string,
  anonKeyInput: string,
): Promise<{ ok: boolean; error?: string; latencyMs?: number; schemaReady?: boolean }> {
  const url = urlInput.trim().replace(/\/+$/, "");
  const anonKey = anonKeyInput.trim();

  if (!url || !anonKey) {
    return { ok: false, error: "Both Supabase Project URL and Publishable/Anon Key are required." };
  }

  try {
    new URL(url);
  } catch {
    return { ok: false, error: "Enter a valid https://<project-ref>.supabase.co URL." };
  }

  if (isDecommissionedUrl(url)) {
    return {
      ok: false,
      error:
        "Project euzehsuyucgwzghsqpln.supabase.co no longer exists (NXDOMAIN). Use an active Supabase project.",
    };
  }

  const start = Date.now();
  try {
    const fetcher = createSupabaseFetch(anonKey);
    const response = await fetcher(`${url}/rest/v1/patients?select=id&limit=1`, {
      method: "GET",
    });
    const latencyMs = Date.now() - start;

    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        latencyMs,
        error: "Authentication failed (401/403). Verify your Anon/Publishable key.",
      };
    }

    if (response.status === 404) {
      return {
        ok: true,
        latencyMs,
        schemaReady: false,
        error:
          "Connected to Supabase host, but hospital tables are not migrated yet. Run supabase/migrations.",
      };
    }

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      return {
        ok: false,
        latencyMs,
        error: `Supabase returned HTTP ${response.status}: ${text.slice(0, 160)}`,
      };
    }

    return { ok: true, latencyMs, schemaReady: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Network connection failed";
    return { ok: false, error: `Unable to reach Supabase host: ${message}` };
  }
}

export function configureSupabaseCloud(input: {
  mode: "cloud" | "local";
  url?: string;
  anonKey?: string;
}): SupabaseRuntimeConfig {
  if (isBrowser()) {
    const current = getSupabaseConnectionConfig();
    const next = {
      mode: input.mode,
      url: (input.url ?? current.url).trim().replace(/\/+$/, ""),
      anonKey: (input.anonKey ?? current.anonKey).trim(),
    };
    window.localStorage.setItem(SUPABASE_CONFIG_STORAGE_KEY, JSON.stringify(next));
  }
  _cloudClient = null;
  _cloudClientKey = "";
  return getSupabaseConnectionConfig();
}

export function clearSupabaseCloudOverride(): SupabaseRuntimeConfig {
  if (isBrowser()) {
    window.localStorage.removeItem(SUPABASE_CONFIG_STORAGE_KEY);
  }
  _cloudClient = null;
  _cloudClientKey = "";
  return getSupabaseConnectionConfig();
}

export async function syncLocalDbToSupabaseCloud(): Promise<{
  ok: boolean;
  error?: string;
  syncedCounts?: Record<string, number>;
}> {
  const cfg = getSupabaseConnectionConfig();
  if (cfg.mode !== "cloud" || !cfg.url || !cfg.anonKey || cfg.isPlaceholderUrl) {
    return { ok: false, error: "Connect an active Supabase Cloud project before syncing." };
  }

  try {
    const cloud = getOrCreateCloudClient(cfg.url, cfg.anonKey);
    const localDb = getDb();
    const tablesToSync: Array<keyof LocalDb["tables"]> = [
      "patients",
      "enquiries",
      "appointments",
      "ipd_admissions",
      "lab_orders",
      "invoices",
      "payment_transactions",
      "pharmacy_inventory",
      "pharmacy_dispenses",
      "referral_summaries",
      "follow_ups",
      "call_logs",
    ];

    type CloudUpsertClient = {
      from: (table: string) => {
        upsert: (
          rows: AnyRecord[],
          options: { onConflict: string },
        ) => Promise<{ error: { message: string } | null }>;
      };
    };

    const syncedCounts: Record<string, number> = {};
    for (const table of tablesToSync) {
      const rows = localDb.tables[table] ?? [];
      if (rows.length === 0) {
        syncedCounts[table] = 0;
        continue;
      }
      const onConflict = table === "referral_summaries" ? "summary_id" : "id";
      const { error } = await (cloud as unknown as CloudUpsertClient)
        .from(table)
        .upsert(rows, { onConflict });
      if (error) {
        return {
          ok: false,
          error: `Failed syncing ${table}: ${error.message}`,
          syncedCounts,
        };
      }
      syncedCounts[table] = rows.length;
    }

    return { ok: true, syncedCounts };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sync failed";
    return { ok: false, error: message };
  }
}

// ============================================================================
// Local Offline Fallback Engine (100% PostgREST-compatible)
// ============================================================================

// SEC-6: a fresh offline database has NO accounts. There is no built-in admin
// password: the first person to open the app creates the administrator on the
// first-run screen (createInitialLocalAdmin), and patients self-register.
function seedDatabase(): LocalDb {
  return {
    auth_users: [],
    session_user_id: null,
    counters: { uhid: 1001, invoice: 1, audit: 1 },
    tables: {
      profiles: [],
      user_roles: [],
      patients: [],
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
      patient_consents: [],
      data_subject_requests: [],
      rx_templates: systemRxTemplateRows(),
      rx_favourite_medicines: [],
    },
  };
}

function getDb(): LocalDb {
  if (!isBrowser()) return seedDatabase();

  const raw = window.localStorage.getItem(DB_KEY);
  if (!raw) {
    const seeded = seedDatabase();
    window.localStorage.setItem(DB_KEY, JSON.stringify(seeded));
    return seeded;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<LocalDb>;
    const normalized = normalizeDb(parsed);
    saveDb(normalized);
    return normalized;
  } catch {
    const seeded = seedDatabase();
    window.localStorage.setItem(DB_KEY, JSON.stringify(seeded));
    return seeded;
  }
}

function normalizeDb(raw: Partial<LocalDb>): LocalDb {
  const now = nowIso();
  const tables = raw.tables ?? ({} as Partial<LocalDb["tables"]>);
  const authUsers = Array.isArray(raw.auth_users) ? raw.auth_users : [];

  return {
    auth_users: authUsers,
    session_user_id: raw.session_user_id ?? null,
    counters: {
      uhid: Number(raw.counters?.uhid ?? 1001),
      invoice: Number(raw.counters?.invoice ?? 1),
      audit: Number(raw.counters?.audit ?? 1),
    },
    tables: {
      profiles: Array.isArray(tables.profiles) ? tables.profiles : [],
      user_roles: Array.isArray(tables.user_roles) ? tables.user_roles : [],
      patients: Array.isArray(tables.patients) ? tables.patients : [],
      appointments: Array.isArray(tables.appointments) ? tables.appointments : [],
      ipd_admissions: Array.isArray(tables.ipd_admissions)
        ? tables.ipd_admissions.map((row) => ({
            attending_doctor: null,
            notes: null,
            nursing_notes: null,
            doctor_notes: null,
            ...row,
          }))
        : [],
      lab_orders: Array.isArray(tables.lab_orders) ? tables.lab_orders : [],
      invoices: Array.isArray(tables.invoices) ? tables.invoices : [],
      payment_transactions: Array.isArray(tables.payment_transactions)
        ? tables.payment_transactions
        : [],
      password_reset_otps: Array.isArray(tables.password_reset_otps)
        ? tables.password_reset_otps
        : [],
      follow_ups: Array.isArray(tables.follow_ups) ? tables.follow_ups : [],
      call_logs: Array.isArray(tables.call_logs) ? tables.call_logs : [],
      audit_logs: Array.isArray(tables.audit_logs)
        ? tables.audit_logs
        : [{ id: 1, created_at: now, metadata: { migrated: true } }],
      enquiries: Array.isArray(tables.enquiries) ? tables.enquiries : [],
      referral_summaries: Array.isArray(tables.referral_summaries) ? tables.referral_summaries : [],
      pharmacy_inventory: Array.isArray(tables.pharmacy_inventory) ? tables.pharmacy_inventory : [],
      pharmacy_dispenses: Array.isArray(tables.pharmacy_dispenses) ? tables.pharmacy_dispenses : [],
      patient_consents: Array.isArray(tables.patient_consents) ? tables.patient_consents : [],
      data_subject_requests: Array.isArray(tables.data_subject_requests)
        ? tables.data_subject_requests
        : [],
      // RX-1: offline twin of the SQL seed — add any missing system templates.
      rx_templates: withSystemRxTemplates(
        Array.isArray(tables.rx_templates) ? tables.rx_templates : [],
      ),
      rx_favourite_medicines: Array.isArray(tables.rx_favourite_medicines)
        ? tables.rx_favourite_medicines
        : [],
    },
  };
}

let _serverSyncScheduled = false;
let _hydratePromise: Promise<boolean> | null = null;
let _pendingSerializedDb: string | null = null;

function scheduleServerDiskPersistence(serializedDb: string) {
  if (!isBrowser()) return;
  if (typeof window.location === "undefined" || !window.location.origin.startsWith("http")) return;
  // Skip during unit tests in jsdom
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) return;
  _pendingSerializedDb = serializedDb;
  if (_serverSyncScheduled) return;
  _serverSyncScheduled = true;
  queueMicrotask(() => {
    _serverSyncScheduled = false;
    const body = _pendingSerializedDb;
    _pendingSerializedDb = null;
    if (!body) return;
    void fetch("/api/local-db", {
      method: "POST",
      headers: { "content-type": "application/json", "x-bhn-local-db": "1" },
      body,
    }).catch(() => {
      // ignore offline/static host without /api/local-db
    });
  });
}

// Shared promise: every caller (auth hook, first-run check) waits for the same
// disk read instead of the second caller seeing a half-hydrated database.
export function hydrateLocalDbFromServerDisk(): Promise<boolean> {
  if (!isBrowser()) return Promise.resolve(false);
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) {
    return Promise.resolve(false);
  }
  _hydratePromise ??= hydrateOnce().then(async (hydrated) => {
    await migrateLegacyLocalPasswords();
    return hydrated;
  });
  return _hydratePromise;
}

async function hydrateOnce(): Promise<boolean> {
  try {
    const response = await fetch("/api/local-db", {
      method: "GET",
      headers: { "x-bhn-local-db": "1" },
    });
    if (!response.ok) {
      // Seed server disk from current browser state on first boot
      const current = window.localStorage.getItem(DB_KEY);
      if (current) scheduleServerDiskPersistence(current);
      return false;
    }
    const parsed = (await response.json()) as unknown;
    if (!isValidLocalDbShape(parsed)) return false;
    const normalized = normalizeDb(parsed as Partial<LocalDb>);
    window.localStorage.setItem(DB_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

function saveDb(db: LocalDb) {
  if (!isBrowser()) return;
  const serialized = JSON.stringify(db);
  window.localStorage.setItem(DB_KEY, serialized);
  scheduleServerDiskPersistence(serialized);
}

export function insertLocalPatient(row: AnyRecord): AnyRecord {
  if (!isBrowser()) {
    const db = seedDatabase();
    return tableDefaults("patients", row, db);
  }
  const db = getDb();
  const inserted = tableDefaults("patients", row, db);
  db.tables.patients.push(inserted);
  saveDb(db);
  return inserted;
}

function isValidLocalDbShape(value: unknown): value is LocalDb {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<LocalDb>;
  return Boolean(
    Array.isArray(v.auth_users) &&
    v.counters != null &&
    typeof v.counters === "object" &&
    !Array.isArray(v.counters) &&
    v.tables != null &&
    typeof v.tables === "object" &&
    !Array.isArray(v.tables),
  );
}

function toSession(user: LocalUser | null): LocalSession | null {
  if (!user) return null;
  return {
    access_token: `local-${user.id}`,
    user: {
      id: user.id,
      email: user.email,
      phone: user.phone ?? null,
      user_metadata: user.raw_user_meta_data ?? {},
    },
  };
}

function getSessionUser(db: LocalDb): LocalUser | null {
  if (!db.session_user_id) return null;
  return db.auth_users.find((u) => u.id === db.session_user_id) ?? null;
}

function notifyAuth(event: string, session: LocalSession | null) {
  authListeners.forEach((fn) => fn(event, session));
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value ?? [])) as T;
}

function attachPatientRefs(table: string, rows: AnyRecord[], dbOverride?: LocalDb) {
  if (
    ![
      "appointments",
      "ipd_admissions",
      "lab_orders",
      "invoices",
      "payment_transactions",
      "pharmacy_dispenses",
      "referral_summaries",
      "follow_ups",
      "call_logs",
    ].includes(table)
  ) {
    return rows;
  }
  const db = dbOverride ?? getDb();
  const patients = db.tables.patients;
  return rows.map((row) => {
    const patientId = String(row["patient_id"] ?? "");
    const patient = patients.find((p) => String(p["id"]) === patientId) ?? null;
    return {
      ...row,
      patients: patient
        ? {
            full_name: patient["full_name"],
            uhid: patient["uhid"],
            phone: patient["phone"],
          }
        : null,
    };
  });
}

function ensurePatientUhid(db: LocalDb): string {
  const value = db.counters.uhid;
  db.counters.uhid += 1;
  const padded = String(value).padStart(6, "0");
  return `BH-${new Date().getFullYear().toString().slice(-2)}-${padded}`;
}

function ensureInvoiceNumber(db: LocalDb): string {
  const value = db.counters.invoice;
  db.counters.invoice += 1;
  const padded = String(value).padStart(5, "0");
  return `INV-${new Date().getFullYear()}-${padded}`;
}

function getUserByIdentifier(
  db: LocalDb,
  identifier: string,
  email?: string,
  mobile?: string,
): LocalUser | null {
  const emailInput = email ? email.trim().toLowerCase() : identifier.trim().toLowerCase();
  const phoneInput = normalizePhone(identifier);
  const mobileInput = mobile ? normalizePhone(mobile) : null;

  let user = db.auth_users.find(
    (u) =>
      (emailInput != null && u.email.toLowerCase() === emailInput) ||
      (phoneInput != null &&
        (normalizePhone(u.phone ?? null) === phoneInput ||
          normalizePhone(mobileInput ?? u.phone ?? null) === phoneInput)),
  );

  if (!user && phoneInput) {
    const mobileIdentity = phoneIdentityToEmail(phoneInput);
    user = db.auth_users.find((u) => u.email.toLowerCase() === mobileIdentity);
  }

  if (!user && phoneInput) {
    const linkedPatient = db.tables.patients.find(
      (p) => normalizePhone(p["phone"] ?? null) === phoneInput && typeof p["user_id"] === "string",
    );
    if (linkedPatient && typeof linkedPatient["user_id"] === "string") {
      user = db.auth_users.find((u) => u.id === linkedPatient["user_id"]);
    }
  }

  return user ?? null;
}

function tableDefaults(table: string, row: AnyRecord, db: LocalDb): AnyRecord {
  const now = nowIso();
  const definedRow = Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== undefined),
  ) as AnyRecord;

  if (table === "patients") {
    return {
      id: definedRow["id"] ?? randomId(),
      uhid: definedRow["uhid"] ?? ensurePatientUhid(db),
      city: definedRow["city"] ?? "Daltonganj",
      created_at: definedRow["created_at"] ?? now,
      updated_at: definedRow["updated_at"] ?? now,
      ...definedRow,
    };
  }

  if (table === "enquiries") {
    return {
      id: definedRow["id"] ?? randomId(),
      status: definedRow["status"] ?? "new",
      source: definedRow["source"] ?? "website",
      created_at: definedRow["created_at"] ?? now,
      updated_at: definedRow["updated_at"] ?? now,
      ...definedRow,
    };
  }

  if (table === "invoices") {
    return {
      id: definedRow["id"] ?? randomId(),
      invoice_number: definedRow["invoice_number"] ?? ensureInvoiceNumber(db),
      items: definedRow["items"] ?? [],
      subtotal: definedRow["subtotal"] ?? 0,
      discount: definedRow["discount"] ?? 0,
      tax: definedRow["tax"] ?? 0,
      total: definedRow["total"] ?? 0,
      paid_amount: definedRow["paid_amount"] ?? 0,
      status: definedRow["status"] ?? "unpaid",
      created_at: definedRow["created_at"] ?? now,
      updated_at: definedRow["updated_at"] ?? now,
      ...definedRow,
    };
  }

  if (table === "ipd_admissions") {
    return {
      id: definedRow["id"] ?? randomId(),
      admission_status: definedRow["admission_status"] ?? "requested",
      ward: definedRow["ward"] ?? null,
      bed_number: definedRow["bed_number"] ?? null,
      admitted_at: definedRow["admitted_at"] ?? now,
      discharged_at: definedRow["discharged_at"] ?? null,
      attending_doctor: definedRow["attending_doctor"] ?? null,
      notes: definedRow["notes"] ?? null,
      nursing_notes: definedRow["nursing_notes"] ?? null,
      doctor_notes: definedRow["doctor_notes"] ?? null,
      created_at: definedRow["created_at"] ?? now,
      updated_at: definedRow["updated_at"] ?? now,
      ...definedRow,
    };
  }

  if (table === "pharmacy_inventory") {
    return {
      id: definedRow["id"] ?? randomId(),
      generic_name: definedRow["generic_name"] ?? null,
      category: definedRow["category"] ?? null,
      manufacturer: definedRow["manufacturer"] ?? null,
      stock_quantity: definedRow["stock_quantity"] ?? 0,
      reorder_level: definedRow["reorder_level"] ?? 10,
      unit_price: definedRow["unit_price"] ?? 0,
      gst_percent: definedRow["gst_percent"] ?? 0,
      notes: definedRow["notes"] ?? null,
      created_by: definedRow["created_by"] ?? null,
      created_at: definedRow["created_at"] ?? now,
      updated_at: definedRow["updated_at"] ?? now,
      ...definedRow,
    };
  }

  if (table === "pharmacy_dispenses") {
    return {
      id: definedRow["id"] ?? randomId(),
      appointment_id: definedRow["appointment_id"] ?? null,
      unit_price: definedRow["unit_price"] ?? 0,
      total_amount: definedRow["total_amount"] ?? 0,
      prescription_ref: definedRow["prescription_ref"] ?? null,
      dispensed_by: definedRow["dispensed_by"] ?? null,
      invoice_id: definedRow["invoice_id"] ?? null,
      invoice_number: definedRow["invoice_number"] ?? null,
      notes: definedRow["notes"] ?? null,
      dispensed_at: definedRow["dispensed_at"] ?? now,
      created_at: definedRow["created_at"] ?? now,
      updated_at: definedRow["updated_at"] ?? now,
      ...definedRow,
    };
  }

  if (table === "referral_summaries") {
    return {
      id: definedRow["id"] ?? randomId(),
      patient_id: definedRow["patient_id"] ?? null,
      summary_mode: definedRow["summary_mode"] ?? "discharge_summary",
      status: definedRow["status"] ?? "draft",
      draft_snapshot: definedRow["draft_snapshot"] ?? {},
      created_by: definedRow["created_by"] ?? null,
      created_at: definedRow["created_at"] ?? now,
      updated_at: definedRow["updated_at"] ?? now,
      ...definedRow,
    };
  }

  if (table === "payment_transactions") {
    return {
      id: definedRow["id"] ?? randomId(),
      transaction_type: definedRow["transaction_type"] ?? "payment",
      amount: definedRow["amount"] ?? 0,
      payment_mode: definedRow["payment_mode"] ?? "cash",
      balance_after: definedRow["balance_after"] ?? 0,
      created_at: definedRow["created_at"] ?? now,
      ...definedRow,
    };
  }

  if (table === "audit_logs") {
    const id = db.counters.audit;
    db.counters.audit += 1;
    return {
      id,
      created_at: now,
      metadata: {},
      ...definedRow,
    };
  }

  // Mirror the Postgres column defaults so local rows look like cloud rows
  // (lab_orders.status was undefined locally and crashed the Laboratory page).
  if (table === "lab_orders") {
    return {
      id: definedRow["id"] ?? randomId(),
      status: "ordered",
      category: "pathology",
      price: 0,
      is_abnormal: false,
      result_values: {},
      created_at: now,
      updated_at: now,
      ...definedRow,
    };
  }

  if (table === "appointments") {
    return {
      id: definedRow["id"] ?? randomId(),
      status: "scheduled",
      visit_type: "opd",
      scheduled_at: now,
      created_at: now,
      updated_at: now,
      ...definedRow,
    };
  }

  if (table === "follow_ups") {
    return {
      id: definedRow["id"] ?? randomId(),
      type: "custom",
      is_done: false,
      due_date: now.slice(0, 10),
      created_at: now,
      updated_at: now,
      ...definedRow,
    };
  }

  // DPDP-1: like the Postgres trigger, the engine stamps time + actor.
  if (table === "patient_consents") {
    return {
      id: definedRow["id"] ?? randomId(),
      created_at: now,
      ...definedRow,
      granted_at: now,
      captured_by: db.session_user_id ?? definedRow["captured_by"] ?? null,
      withdrawn_at: null,
      withdrawn_by: null,
    };
  }

  if (table === "data_subject_requests") {
    return {
      id: definedRow["id"] ?? randomId(),
      details: null,
      ...definedRow,
      status: "pending",
      requested_by: db.session_user_id ?? null,
      requested_at: now,
      resolved_by: null,
      resolved_at: null,
      resolution_note: null,
      updated_at: now,
    };
  }

  // RX-1: like the Postgres defaults + guard, owner = signed-in user.
  if (table === "rx_templates") {
    return {
      id: definedRow["id"] ?? randomId(),
      scope: "personal",
      diagnosis: "",
      medicines: [],
      advice: "",
      tests: [],
      free_text: "",
      created_at: now,
      updated_at: now,
      ...definedRow,
      doctor_id:
        definedRow["scope"] === "system"
          ? null
          : (db.session_user_id ?? definedRow["doctor_id"] ?? null),
    };
  }

  if (table === "rx_favourite_medicines") {
    return {
      id: definedRow["id"] ?? randomId(),
      dose: "",
      frequency: "",
      duration: "",
      food: "",
      created_at: now,
      ...definedRow,
      doctor_id: db.session_user_id ?? definedRow["doctor_id"] ?? null,
    };
  }

  if (table === "call_logs") {
    return {
      id: definedRow["id"] ?? randomId(),
      direction: definedRow["direction"] ?? "outgoing",
      duration_seconds: definedRow["duration_seconds"] ?? 0,
      created_at: definedRow["created_at"] ?? now,
      ...definedRow,
    };
  }

  return {
    id: definedRow["id"] ?? randomId(),
    created_at: definedRow["created_at"] ?? now,
    updated_at: definedRow["updated_at"] ?? now,
    ...definedRow,
  };
}

function matchesRangeFilter(
  candidate: unknown,
  target: string | number,
  op: "gt" | "gte" | "lt" | "lte",
): boolean {
  if (candidate == null) return false;
  if (typeof target === "number") {
    if (typeof candidate !== "number" || Number.isNaN(candidate)) return false;
    if (op === "gt") return candidate > target;
    if (op === "gte") return candidate >= target;
    if (op === "lt") return candidate < target;
    return candidate <= target;
  }
  if (typeof candidate !== "string") return false;
  if (op === "gt") return candidate > target;
  if (op === "gte") return candidate >= target;
  if (op === "lt") return candidate < target;
  return candidate <= target;
}

class LocalQueryBuilder implements PromiseLike<QueryResult<unknown>> {
  private readonly table: keyof LocalDb["tables"];
  private mode: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private selectExpr = "*";
  private filters: Array<(row: AnyRecord) => boolean> = [];
  private orderBy: { field: string; ascending: boolean } | null = null;
  private rowLimit: number | null = null;
  private orTerm: string | null = null;
  private singleMode: "single" | "maybeSingle" | null = null;
  private writeWasArray = false;
  private writePayload: AnyRecord[] = [];
  private updatePayload: AnyRecord = {};
  private upsertOptions: { onConflict?: string; ignoreDuplicates?: boolean } = {};

  constructor(table: keyof LocalDb["tables"]) {
    this.table = table;
  }

  select(expr = "*") {
    this.selectExpr = expr;
    return this;
  }

  order(field: string, options?: { ascending?: boolean }) {
    this.orderBy = { field, ascending: options?.ascending ?? true };
    return this;
  }

  limit(value: number) {
    this.rowLimit = value;
    return this;
  }

  eq(field: string, value: unknown) {
    this.filters.push((row) => row[field] === value);
    return this;
  }

  neq(field: string, value: unknown) {
    this.filters.push((row) => row[field] !== value);
    return this;
  }

  in(field: string, values: unknown[]) {
    const set = new Set(Array.isArray(values) ? values : []);
    this.filters.push((row) => set.has(row[field]));
    return this;
  }

  gt(field: string, value: string | number) {
    this.filters.push((row) => matchesRangeFilter(row[field], value, "gt"));
    return this;
  }

  gte(field: string, value: string | number) {
    this.filters.push((row) => matchesRangeFilter(row[field], value, "gte"));
    return this;
  }

  lt(field: string, value: string | number) {
    this.filters.push((row) => matchesRangeFilter(row[field], value, "lt"));
    return this;
  }

  lte(field: string, value: string | number) {
    this.filters.push((row) => matchesRangeFilter(row[field], value, "lte"));
    return this;
  }

  is(field: string, value: unknown) {
    this.filters.push((row) => (value === null ? row[field] == null : row[field] === value));
    return this;
  }

  ilike(field: string, pattern: string) {
    const term = pattern.replace(/^%|%$/g, "").toLowerCase();
    this.filters.push((row) =>
      String(row[field] ?? "")
        .toLowerCase()
        .includes(term),
    );
    return this;
  }

  or(pattern: string) {
    // Supports both standard PostgREST syntax ("full_name.ilike.%term%,phone.ilike.%term%")
    // and legacy "%term%" patterns.
    const match = /%([^%,]+)%/.exec(pattern);
    this.orTerm = (match?.[1] ?? pattern.replace(/%/g, "")).trim().toLowerCase();
    return this;
  }

  insert(payload: AnyRecord | AnyRecord[]) {
    this.mode = "insert";
    this.writeWasArray = Array.isArray(payload);
    this.writePayload = this.writeWasArray ? (payload as AnyRecord[]) : [payload as AnyRecord];
    return this;
  }

  update(payload: AnyRecord) {
    this.mode = "update";
    this.updatePayload = payload;
    return this;
  }

  delete() {
    this.mode = "delete";
    return this;
  }

  upsert(
    payload: AnyRecord | AnyRecord[],
    options?: { onConflict?: string; ignoreDuplicates?: boolean },
  ) {
    this.mode = "upsert";
    this.writePayload = Array.isArray(payload) ? payload : [payload];
    this.upsertOptions = options ?? {};
    return this;
  }

  single() {
    this.singleMode = "single";
    return this;
  }

  maybeSingle() {
    this.singleMode = "maybeSingle";
    return this;
  }

  private executeSelect(): QueryResult<unknown> {
    const db = getDb();
    const rawTable = db.tables[this.table] ?? [];
    let rows = clone(rawTable);

    rows = rows.filter((row) => this.filters.every((predicate) => predicate(row)));

    if (this.orTerm) {
      const term = this.orTerm;
      rows = rows.filter((row) => {
        const text = Object.values(row)
          .filter((v) => typeof v === "string")
          .join(" ")
          .toLowerCase();
        return text.includes(term);
      });
    }

    if (this.orderBy) {
      const { field, ascending } = this.orderBy;
      rows.sort((a, b) => {
        const va = a[field] as string | number | null | undefined;
        const vb = b[field] as string | number | null | undefined;
        if (va === vb) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        if (va > vb) return ascending ? 1 : -1;
        return ascending ? -1 : 1;
      });
    }

    if (this.rowLimit != null) rows = rows.slice(0, this.rowLimit);

    if (this.selectExpr.includes("patients(")) {
      rows = attachPatientRefs(String(this.table), rows);
    }

    if (this.singleMode === "single") {
      if (rows.length === 0) return { data: null, error: { message: "Row not found" } };
      return { data: rows[0], error: null };
    }

    if (this.singleMode === "maybeSingle") {
      return { data: rows[0] ?? null, error: null };
    }

    return { data: rows, error: null };
  }

  private executeInsert(): QueryResult<unknown> {
    for (const row of this.writePayload) {
      if (row["id"] === null) {
        throw new Error(`null value in column "id" violates not-null constraint`);
      }
    }

    const db = getDb();
    if (!Array.isArray(db.tables[this.table])) {
      db.tables[this.table] = [];
    }
    const tableRows = db.tables[this.table];
    const inserted = this.writePayload.map((row) => tableDefaults(String(this.table), row, db));
    inserted.forEach((row) => tableRows.push(row));
    assertLocalConstraints(String(this.table), tableRows, inserted);
    saveDb(db);

    let out = clone(inserted);
    if (this.selectExpr.includes("patients(")) {
      out = attachPatientRefs(String(this.table), out, db);
    }

    if (this.singleMode === "single") {
      if (out.length === 0) return { data: null, error: { message: "Row not found" } };
      return { data: out[0], error: null };
    }
    if (this.singleMode === "maybeSingle") {
      return { data: out[0] ?? null, error: null };
    }

    const result = this.writeWasArray ? out : out.length === 1 ? out[0] : out;
    return { data: result, error: null };
  }

  private executeUpdate(): QueryResult<unknown> {
    if (this.updatePayload["id"] === null) {
      throw new Error(`null value in column "id" violates not-null constraint`);
    }

    const db = getDb();
    const tableRows = db.tables[this.table] ?? [];
    const now = nowIso();

    let updated: AnyRecord[] = [];
    const touched: AnyRecord[] = [];
    for (const row of tableRows) {
      const matches = this.filters.every((predicate) => predicate(row));
      if (!matches) continue;
      assertLocalUpdateAllowed(String(this.table), row, this.updatePayload);
      assertNotSystemRxTemplate(String(this.table), row);
      for (const [key, value] of Object.entries(this.updatePayload)) {
        if (value !== undefined) {
          row[key] = value;
        }
      }
      if ("updated_at" in row) row["updated_at"] = now;
      if (this.table === "patient_consents") {
        row["withdrawn_at"] = now;
        row["withdrawn_by"] = db.session_user_id ?? null;
      }
      touched.push(row);
      updated.push(clone(row));
    }

    assertLocalConstraints(String(this.table), tableRows, touched);
    saveDb(db);

    if (this.selectExpr.includes("patients(")) {
      updated = attachPatientRefs(String(this.table), updated, db);
    }

    if (this.singleMode === "single") {
      if (updated.length === 0) return { data: null, error: { message: "Row not found" } };
      return { data: updated[0], error: null };
    }

    if (this.singleMode === "maybeSingle") {
      return { data: updated[0] ?? null, error: null };
    }

    return { data: updated, error: null };
  }

  private executeDelete(): QueryResult<unknown> {
    if (this.table === "patient_consents") {
      throw new LocalConstraintError(
        "Consent records are evidence and cannot be deleted; withdraw instead",
        "42501",
      );
    }
    const db = getDb();
    const tableRows = db.tables[this.table] ?? [];
    const remaining: AnyRecord[] = [];
    const removed: AnyRecord[] = [];
    for (const row of tableRows) {
      if (this.filters.every((predicate) => predicate(row))) {
        assertNotSystemRxTemplate(String(this.table), row);
        removed.push(clone(row));
      } else {
        remaining.push(row);
      }
    }
    db.tables[this.table] = remaining;
    saveDb(db);
    return { data: removed, error: null };
  }

  private executeUpsert(): QueryResult<unknown> {
    const db = getDb();
    if (!Array.isArray(db.tables[this.table])) {
      db.tables[this.table] = [];
    }
    const tableRows = db.tables[this.table];
    const now = nowIso();

    let out: AnyRecord[] = [];
    const conflictCols = (this.upsertOptions.onConflict ?? "")
      .split(",")
      .map((col) => col.trim())
      .filter(Boolean);

    const previewDb: LocalDb = { ...db, counters: { ...db.counters } };
    for (const payload of this.writePayload) {
      if (payload["id"] === null) {
        throw new Error(`null value in column "id" violates not-null constraint`);
      }
      if (conflictCols.length > 0) {
        const defaulted = tableDefaults(String(this.table), payload, previewDb);
        for (const col of conflictCols) {
          if (payload[col] === null || defaulted[col] == null) {
            throw new Error(
              `null value in onConflict column "${col}" violates not-null constraint`,
            );
          }
        }
      }
    }

    for (const payload of this.writePayload) {
      let existing: AnyRecord | undefined;

      if (conflictCols.length > 0) {
        if (conflictCols.every((col) => payload[col] != null)) {
          existing = tableRows.find((r) => conflictCols.every((col) => r[col] === payload[col]));
        }
      } else if (payload["id"] != null) {
        existing = tableRows.find((r) => r["id"] === payload["id"]);
      }

      if (existing) {
        if (!this.upsertOptions.ignoreDuplicates) {
          for (const [key, value] of Object.entries(payload)) {
            if (key === "id" && conflictCols.length > 0 && !conflictCols.includes("id")) {
              continue;
            }
            if (value !== undefined) {
              existing[key] = value;
            }
          }
          if ("updated_at" in existing) existing["updated_at"] = now;
        }
        out.push(clone(existing));
      } else {
        const row = tableDefaults(String(this.table), payload, db);
        if (row["id"] != null && tableRows.some((r) => r["id"] === row["id"])) {
          throw new Error(
            `duplicate key value violates unique constraint on "${String(this.table)}".id`,
          );
        }
        tableRows.push(row);
        out.push(clone(row));
      }
    }

    const upsertedIds = new Set(out.map((r) => r["id"]));
    assertLocalConstraints(
      String(this.table),
      tableRows,
      tableRows.filter((r) => upsertedIds.has(r["id"])),
    );
    saveDb(db);

    if (this.selectExpr.includes("patients(")) {
      out = attachPatientRefs(String(this.table), out, db);
    }

    if (this.singleMode === "single" || this.singleMode === "maybeSingle") {
      return { data: out[0] ?? null, error: null };
    }

    return { data: out, error: null };
  }

  private execute(): QueryResult<unknown> {
    try {
      if (this.mode === "insert") return this.executeInsert();
      if (this.mode === "update") return this.executeUpdate();
      if (this.mode === "delete") return this.executeDelete();
      if (this.mode === "upsert") return this.executeUpsert();
      return this.executeSelect();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected local data error";
      if (error instanceof LocalConstraintError) {
        return { data: null, error: { message, code: error.code } };
      }
      return { data: null, error: { message } };
    }
  }

  then<TResult1 = QueryResult<unknown>, TResult2 = never>(
    onfulfilled?: ((value: QueryResult<unknown>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled ?? undefined, onrejected ?? undefined);
  }
}

const localSupabaseImpl = {
  auth: {
    async getSession() {
      const db = getDb();
      const user = getSessionUser(db);
      return { data: { session: toSession(user) }, error: null };
    },

    async getUser() {
      const db = getDb();
      const user = getSessionUser(db);
      return { data: { user: toSession(user)?.user ?? null }, error: null };
    },

    onAuthStateChange(callback: (event: string, session: LocalSession | null) => void) {
      authListeners.add(callback);
      return {
        data: {
          subscription: {
            unsubscribe: () => {
              authListeners.delete(callback);
            },
          },
        },
      };
    },

    async signInWithPassword(credentials: { email: string; password: string; mobile?: string }) {
      const db = getDb();
      const user = getUserByIdentifier(
        db,
        credentials.email,
        credentials.email,
        credentials.mobile,
      );

      if (!user) {
        return {
          data: { user: null, session: null },
          error: {
            message:
              "No account found for this mobile/email. New patients can register from the Register tab.",
          },
        };
      }

      const validPassword = await checkLocalPassword(user, credentials.password);
      if (!validPassword) {
        return {
          data: { user: null, session: null },
          error: { message: "Invalid password" },
        };
      }

      // Re-read after the async hash check so concurrent writes are not lost.
      const fresh = getDb();
      const signedIn = fresh.auth_users.find((u) => u.id === user.id);
      if (!signedIn) {
        return { data: { user: null, session: null }, error: { message: "Invalid password" } };
      }
      if (!signedIn.password_hash) {
        signedIn.password_hash = await hashPassword(credentials.password);
      }
      delete signedIn.password;
      // Old installs shipped documented demo passwords: force a change.
      if (isKnownDefaultPassword(credentials.password)) signedIn.must_change_password = true;
      fresh.session_user_id = signedIn.id;
      saveDb(fresh);
      const session = toSession(signedIn);
      notifyAuth("SIGNED_IN", session);
      return { data: { user: session?.user ?? null, session }, error: null };
    },

    async signUp(input: {
      email: string;
      password: string;
      options?: { data?: Record<string, unknown> };
    }) {
      const passwordHash = await hashPassword(input.password);
      const db = getDb();
      // SEC-1: the mobile typed at signup is unverified. It may only create the
      // user's own empty record; it must never attach an existing patient.
      const phone = normalizeIndianMobile(String(input.options?.data?.["mobile"] ?? ""));
      const exists = db.auth_users.some(
        (u) =>
          u.email.toLowerCase() === input.email.toLowerCase() ||
          (phone != null && normalizePhone(u.phone ?? null) === phone),
      );
      if (exists) {
        return {
          data: { user: null, session: null },
          error: { message: "User already exists with this email/mobile" },
        };
      }

      const derivedEmail = phone ? phoneIdentityToEmail(phone) : input.email;
      const user: LocalUser = {
        id: randomId(),
        email: derivedEmail,
        password_hash: passwordHash,
        phone,
        raw_user_meta_data: input.options?.data ?? {},
        created_at: nowIso(),
      };
      db.auth_users.push(user);

      const fullName = String(input.options?.data?.["full_name"] ?? "").trim();
      db.tables.profiles.push({
        id: user.id,
        full_name: fullName || input.email,
        employee_code: null,
        department: null,
        designation: null,
        phone: phone ?? null,
        avatar_url: null,
        is_active: true,
        created_at: nowIso(),
        updated_at: nowIso(),
      });

      db.tables.user_roles.push({
        id: randomId(),
        user_id: user.id,
        role: "patient",
        created_at: nowIso(),
      });

      if (phone) {
        db.tables.patients.push({
          id: randomId(),
          uhid: ensurePatientUhid(db),
          user_id: user.id,
          full_name: fullName || derivedEmail,
          age: null,
          date_of_birth: null,
          gender: "other",
          phone: phone ?? null,
          alt_phone: null,
          email: derivedEmail,
          address: null,
          city: "Daltonganj",
          blood_group: null,
          allergies: null,
          chronic_conditions: null,
          lead_source: "Self-registered",
          referring_doctor: null,
          insurance_provider: null,
          insurance_number: null,
          emergency_contact: null,
          notes: null,
          created_by: user.id,
          created_at: nowIso(),
          updated_at: nowIso(),
        });
      }

      db.session_user_id = user.id;
      saveDb(db);

      const session = toSession(user);
      notifyAuth("SIGNED_IN", session);
      return { data: { user: session?.user ?? null, session }, error: null };
    },

    async signOut() {
      const db = getDb();
      db.session_user_id = null;
      saveDb(db);
      notifyAuth("SIGNED_OUT", null);
      return { error: null };
    },

    async getClaims(_token: string) {
      return { data: null, error: { message: "Unsupported in local mode" } };
    },
  },

  from(table: keyof LocalDb["tables"]) {
    return new LocalQueryBuilder(table);
  },
};

function getActiveClient(): SupabaseClient<Database> | typeof localSupabaseImpl {
  const cfg = getSupabaseConnectionConfig();
  if (cfg.mode === "cloud" && cfg.url && cfg.anonKey && !cfg.isPlaceholderUrl) {
    return getOrCreateCloudClient(cfg.url, cfg.anonKey);
  }
  return localSupabaseImpl;
}

// Dynamic proxy delegates to live @supabase/supabase-js client when configured,
// or falls back to the offline local engine.

export const supabase = new Proxy({} as SupabaseClient<Database>, {
  get(_target, prop, _receiver) {
    const active = getActiveClient();
    const value = Reflect.get(active, prop, active);
    return typeof value === "function" ? value.bind(active) : value;
  },
});

export function readLocalDbSnapshot(): string {
  const db = getDb();
  return JSON.stringify(db, null, 2);
}

export function writeLocalDbSnapshot(snapshot: string): { ok: boolean; error?: string } {
  try {
    const parsed = JSON.parse(snapshot) as unknown;
    if (!isValidLocalDbShape(parsed)) {
      return { ok: false, error: "Invalid backup format" };
    }

    const db = normalizeDb(parsed as Partial<LocalDb>);
    saveDb(db);
    void migrateLegacyLocalPasswords();
    const user = getSessionUser(db);
    notifyAuth("SIGNED_IN", toSession(user));
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to import backup";
    return { ok: false, error: message };
  }
}

// ============================================================================
// SEC-6: hashed offline passwords + first-run administrator setup
// ============================================================================

function timingSafeStringEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i += 1) {
    diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  }
  return diff === 0;
}

async function checkLocalPassword(user: LocalUser, password: string): Promise<boolean> {
  if (isPasswordHash(user.password_hash)) return verifyPassword(password, user.password_hash);
  // Legacy clear-text record from before SEC-6: accept once, then it is hashed.
  if (typeof user.password === "string" && user.password.length > 0) {
    return timingSafeStringEqual(user.password, password);
  }
  return false;
}

/** Replaces any clear-text passwords left by older builds with PBKDF2 hashes. */
export async function migrateLegacyLocalPasswords(): Promise<number> {
  if (!isBrowser()) return 0;
  const pending = getDb().auth_users.filter((u) => typeof u.password === "string");
  if (pending.length === 0) return 0;
  const hashes = new Map<string, string | null>();
  for (const user of pending) {
    const plain = user.password ?? "";
    hashes.set(
      user.id,
      isPasswordHash(user.password_hash)
        ? user.password_hash
        : plain
          ? await hashPassword(plain)
          : null,
    );
  }
  const db = getDb();
  let migrated = 0;
  for (const user of db.auth_users) {
    if (typeof user.password !== "string" || !hashes.has(user.id)) continue;
    const hash = hashes.get(user.id);
    if (hash) user.password_hash = hash;
    delete user.password;
    migrated += 1;
  }
  if (migrated > 0) saveDb(db);
  return migrated;
}

const ADMIN_ROLES = new Set(["super_admin", "admin"]);

/** True when the offline database has no administrator yet (first run). */
export function localNeedsInitialAdmin(): boolean {
  if (getActiveClient() !== localSupabaseImpl) return false;
  const db = getDb();
  return !db.tables.user_roles.some(
    (r) => ADMIN_ROLES.has(String(r["role"])) && db.auth_users.some((u) => u.id === r["user_id"]),
  );
}

export type InitialAdminInput = { fullName: string; email: string; password: string };

/**
 * First-run setup for offline mode: creates the one administrator account.
 * Refuses once any administrator exists, so it cannot be used to add or take
 * over admins later (use Administration for staff accounts).
 */
export async function createInitialLocalAdmin(
  input: InitialAdminInput,
): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  if (getActiveClient() !== localSupabaseImpl) {
    return { ok: false, error: "First-run setup is only for offline mode" };
  }
  const fullName = input.fullName.trim();
  const email = input.email.trim().toLowerCase();
  if (fullName.length < 2) return { ok: false, error: "Enter the administrator's full name" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Enter a valid email" };
  const problems = adminPasswordProblems(input.password);
  if (problems.length > 0) {
    return { ok: false, error: `Password needs ${problems.join(", ")}` };
  }
  if (!localNeedsInitialAdmin()) {
    return { ok: false, error: "An administrator already exists. Sign in instead." };
  }

  const passwordHash = await hashPassword(input.password);
  const db = getDb();
  // Re-check after the async hash: two tabs must not both create an admin.
  const stillEmpty = !db.tables.user_roles.some((r) => ADMIN_ROLES.has(String(r["role"])));
  if (!stillEmpty) return { ok: false, error: "An administrator already exists. Sign in instead." };
  if (db.auth_users.some((u) => u.email.toLowerCase() === email)) {
    return { ok: false, error: "That email is already used by another account" };
  }

  const now = nowIso();
  const user: LocalUser = {
    id: randomId(),
    email,
    password_hash: passwordHash,
    raw_user_meta_data: { full_name: fullName },
    created_at: now,
  };
  db.auth_users.push(user);
  db.tables.profiles.push({
    id: user.id,
    full_name: fullName,
    employee_code: "ADM-001",
    department: "Administration",
    designation: "System Administrator",
    phone: null,
    avatar_url: null,
    is_active: true,
    created_at: now,
    updated_at: now,
  });
  for (const role of ["super_admin", "admin"]) {
    db.tables.user_roles.push({ id: randomId(), user_id: user.id, role, created_at: now });
  }
  db.tables.audit_logs.push({
    id: db.counters.audit++,
    actor_id: user.id,
    actor_name: fullName,
    action: "auth.initial_admin_created",
    entity: "auth_users",
    entity_id: user.id,
    metadata: { email },
    ip_address: null,
    created_at: now,
  });
  db.session_user_id = user.id;
  saveDb(db);
  notifyAuth("SIGNED_IN", toSession(user));
  return { ok: true, userId: user.id };
}

// ============================================================================
// Password change / admin reset / staff accounts (offline mode)
// ============================================================================

type LocalResult = { ok: true } | { ok: false; error: string };

function localAudit(
  db: LocalDb,
  actor: LocalUser,
  action: string,
  entityId: string,
  metadata: AnyRecord,
) {
  const profile = db.tables.profiles.find((p) => p["id"] === actor.id);
  db.tables.audit_logs.push({
    id: db.counters.audit++,
    actor_id: actor.id,
    actor_name: (profile?.["full_name"] as string | undefined) ?? actor.email,
    action,
    entity: "auth_users",
    entity_id: entityId,
    metadata,
    ip_address: null,
    created_at: nowIso(),
  });
}

function isLocalAdmin(db: LocalDb, userId: string): boolean {
  return db.tables.user_roles.some(
    (r) => r["user_id"] === userId && ADMIN_ROLES.has(String(r["role"])),
  );
}

/** True when the signed-in offline user must set a new password first. */
export function localSessionMustChangePassword(): boolean {
  if (getActiveClient() !== localSupabaseImpl) return false;
  return getSessionUser(getDb())?.must_change_password === true;
}

/** Signed-in user changes their own offline password (current one required). */
export async function changeLocalPassword(
  currentPassword: string,
  newPassword: string,
): Promise<LocalResult> {
  const user = getSessionUser(getDb());
  if (!user) return { ok: false, error: "Sign in first" };
  if (!(await checkLocalPassword(user, currentPassword))) {
    return { ok: false, error: "Current password is incorrect" };
  }
  if (newPassword === currentPassword) {
    return { ok: false, error: "Choose a password different from the current one" };
  }
  const problems = newPasswordProblems(newPassword);
  if (problems.length > 0) return { ok: false, error: `Password needs ${problems.join(", ")}` };
  const hash = await hashPassword(newPassword);
  const db = getDb();
  const fresh = db.auth_users.find((u) => u.id === user.id);
  if (!fresh) return { ok: false, error: "Account not found" };
  fresh.password_hash = hash;
  delete fresh.password;
  delete fresh.must_change_password;
  localAudit(db, fresh, "auth.password_changed", fresh.id, {});
  saveDb(db);
  return { ok: true };
}

/** Administrator sets a temporary password for another offline account. */
export async function adminResetLocalPassword(
  userId: string,
  temporaryPassword: string,
): Promise<LocalResult> {
  const actor = getSessionUser(getDb());
  if (!actor || !isLocalAdmin(getDb(), actor.id)) {
    return { ok: false, error: "Only an administrator can reset passwords" };
  }
  if (actor.id === userId) {
    return { ok: false, error: "Use My account to change your own password" };
  }
  const problems = newPasswordProblems(temporaryPassword);
  if (problems.length > 0) return { ok: false, error: `Password needs ${problems.join(", ")}` };
  const hash = await hashPassword(temporaryPassword);
  const db = getDb();
  const target = db.auth_users.find((u) => u.id === userId);
  if (!target) return { ok: false, error: "This person has no offline login" };
  target.password_hash = hash;
  delete target.password;
  target.must_change_password = true;
  localAudit(db, actor, "auth.password_reset_by_admin", target.id, { email: target.email });
  saveDb(db);
  return { ok: true };
}

export type NewStaffInput = {
  fullName: string;
  email: string;
  role: string;
  temporaryPassword: string;
  department?: string;
};

/** Administrator creates a staff login (offline). It must change its password on first sign-in. */
export async function adminCreateLocalStaff(
  input: NewStaffInput,
): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  const actor = getSessionUser(getDb());
  if (!actor || !isLocalAdmin(getDb(), actor.id)) {
    return { ok: false, error: "Only an administrator can add staff" };
  }
  const fullName = input.fullName.trim();
  const email = input.email.trim().toLowerCase();
  if (fullName.length < 2) return { ok: false, error: "Enter the staff member's full name" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Enter a valid email" };
  if (!input.role || input.role === "patient") return { ok: false, error: "Choose a staff role" };
  const problems = newPasswordProblems(input.temporaryPassword);
  if (problems.length > 0) return { ok: false, error: `Password needs ${problems.join(", ")}` };
  const hash = await hashPassword(input.temporaryPassword);
  const db = getDb();
  if (db.auth_users.some((u) => u.email.toLowerCase() === email)) {
    return { ok: false, error: "That email already has a login" };
  }
  const now = nowIso();
  const user: LocalUser = {
    id: randomId(),
    email,
    password_hash: hash,
    must_change_password: true,
    raw_user_meta_data: { full_name: fullName },
    created_at: now,
  };
  db.auth_users.push(user);
  db.tables.profiles.push({
    id: user.id,
    full_name: fullName,
    employee_code: null,
    department: input.department?.trim() || null,
    designation: null,
    phone: null,
    avatar_url: null,
    is_active: true,
    created_at: now,
    updated_at: now,
  });
  db.tables.user_roles.push({
    id: randomId(),
    user_id: user.id,
    role: input.role,
    created_at: now,
  });
  localAudit(db, actor, "auth.staff_created", user.id, { email, role: input.role });
  saveDb(db);
  return { ok: true, userId: user.id };
}

/** Emails of offline logins, by user id (for the Administration page). */
export function listLocalLogins(): Record<string, { email: string; mustChange: boolean }> {
  if (getActiveClient() !== localSupabaseImpl) return {};
  const out: Record<string, { email: string; mustChange: boolean }> = {};
  for (const u of getDb().auth_users) {
    out[u.id] = { email: u.email, mustChange: u.must_change_password === true };
  }
  return out;
}

export function isLocalEngineActive(): boolean {
  return getActiveClient() === localSupabaseImpl;
}

export function resetLocalDb(): void {
  const db = seedDatabase();
  saveDb(db);
  notifyAuth("SIGNED_OUT", null);
}

// ============================================================================
// SEC-1: verified patient-account linking (local engine twin of the SQL RPCs
// `staff_find_patient_accounts` / `staff_link_patient_account`).
// ============================================================================

export type PatientAccountMatch = {
  user_id: string;
  full_name: string;
  login: string;
  created_at: string;
  account_active: boolean;
  phone_verified: boolean;
  linked_uhids: string[];
};

const LINKING_ROLES = new Set(["super_admin", "owner", "admin", "receptionist"]);

function localRolesOf(db: LocalDb, userId: string): string[] {
  return db.tables.user_roles.filter((r) => r["user_id"] === userId).map((r) => String(r["role"]));
}

function localIsStaff(db: LocalDb, userId: string): boolean {
  return localRolesOf(db, userId).some((r) => r !== "patient");
}

function requireLocalLinker(db: LocalDb): LocalUser {
  const actor = getSessionUser(db);
  if (!actor || !localRolesOf(db, actor.id).some((r) => LINKING_ROLES.has(r))) {
    throw new Error("not allowed");
  }
  return actor;
}

export function localFindPatientAccounts(mobileInput: string): PatientAccountMatch[] {
  const db = getDb();
  requireLocalLinker(db);
  const mobile = normalizeIndianMobile(mobileInput);
  if (!mobile) throw new Error("enter a valid 10-digit mobile number");

  return db.auth_users
    .filter((u) => !localIsStaff(db, u.id))
    .filter((u) => {
      const profile = db.tables.profiles.find((p) => p["id"] === u.id);
      return (
        u.email.toLowerCase() === `m${mobile}@patient.local` ||
        normalizeIndianMobile(u.phone ?? "") === mobile ||
        normalizeIndianMobile(String(profile?.["phone"] ?? "")) === mobile
      );
    })
    .map((u) => ({
      user_id: u.id,
      full_name: String(
        db.tables.profiles.find((p) => p["id"] === u.id)?.["full_name"] ??
          u.raw_user_meta_data?.["full_name"] ??
          "",
      ),
      login: u.email,
      created_at: u.created_at,
      account_active: true,
      phone_verified: false,
      linked_uhids: db.tables.patients
        .filter((p) => p["user_id"] === u.id)
        .map((p) => String(p["uhid"] ?? "")),
    }));
}

const PATIENT_FK_TABLES: Array<keyof LocalDb["tables"]> = [
  "lab_orders",
  "invoices",
  "payment_transactions",
  "follow_ups",
  "call_logs",
  "pharmacy_dispenses",
  "referral_summaries",
];

export function localLinkPatientAccount(
  patientId: string,
  userId: string,
  identityChecked: boolean,
): string {
  const db = getDb();
  const actor = requireLocalLinker(db);
  if (identityChecked !== true) {
    throw new Error("confirm that you checked the patient's ID in person");
  }
  if (!db.auth_users.some((u) => u.id === userId)) throw new Error("account not found");
  if (localIsStaff(db, userId)) {
    throw new Error("staff accounts cannot be linked to a patient record");
  }
  const patient = db.tables.patients.find((p) => p["id"] === patientId);
  if (!patient) throw new Error("patient record not found");
  if (patient["user_id"] === userId) return patientId;
  if (patient["user_id"]) {
    throw new Error(
      `patient record ${String(patient["uhid"])} is already linked to another account`,
    );
  }

  const others = db.tables.patients.filter((p) => p["user_id"] === userId && p["id"] !== patientId);
  for (const other of others) {
    if (other["lead_source"] !== "Self-registered" || other["created_by"] !== userId) {
      throw new Error(`account is already linked to patient record ${String(other["uhid"])}`);
    }
  }
  for (const other of others) {
    for (const row of db.tables.appointments)
      if (row["patient_id"] === other["id"]) row["patient_id"] = patientId;
    for (const row of db.tables.ipd_admissions)
      if (row["patient_id"] === other["id"]) row["patient_id"] = patientId;
    const busy = PATIENT_FK_TABLES.some((t) =>
      db.tables[t].some((row) => row["patient_id"] === other["id"]),
    );
    if (busy) {
      throw new Error(
        `self-registered record ${String(other["uhid"])} already has hospital activity; merge it manually first`,
      );
    }
  }
  const otherIds = new Set(others.map((o) => o["id"]));
  mergeLocalDpdpRows(db, otherIds, patientId, actor.id);
  db.tables.patients = db.tables.patients.filter((p) => !otherIds.has(p["id"]));

  patient["user_id"] = userId;
  patient["updated_at"] = nowIso();
  const auditId = db.counters.audit;
  db.counters.audit += 1;
  db.tables.audit_logs.push({
    id: auditId,
    actor_id: actor.id,
    actor_name: actor.email,
    action: "patient.account_linked",
    entity: "patients",
    entity_id: patientId,
    metadata: { user_id: userId, method: "staff_verified", uhid: patient["uhid"] ?? null },
    ip_address: null,
    created_at: nowIso(),
  });
  saveDb(db);
  return patientId;
}

// DPDP-1: twin of the DPDP block in public._link_patient_to_user — consent
// evidence and open requests follow the placeholder into the real record.
function mergeLocalDpdpRows(
  db: LocalDb,
  fromIds: Set<unknown>,
  toPatientId: string,
  actorId: string,
): void {
  const now = nowIso();
  const activePurposes = new Set(
    db.tables.patient_consents
      .filter((c) => c["patient_id"] === toPatientId && c["withdrawn_at"] == null)
      .map((c) => c["purpose"]),
  );
  for (const c of db.tables.patient_consents) {
    if (!fromIds.has(c["patient_id"])) continue;
    if (c["withdrawn_at"] == null && activePurposes.has(c["purpose"])) {
      c["withdrawn_at"] = now;
      c["withdrawn_by"] = actorId;
    }
    c["patient_id"] = toPatientId;
  }
  const pendingTypes = new Set(
    db.tables.data_subject_requests
      .filter((r) => r["patient_id"] === toPatientId && r["status"] === "pending")
      .map((r) => r["request_type"]),
  );
  for (const r of db.tables.data_subject_requests) {
    if (!fromIds.has(r["patient_id"])) continue;
    if (r["status"] === "pending" && pendingTypes.has(r["request_type"])) {
      Object.assign(r, {
        status: "rejected",
        resolution_note: "Duplicate after record merge",
        resolved_at: now,
        resolved_by: actorId,
        updated_at: now,
      });
    }
    r["patient_id"] = toPatientId;
  }
}

const ERASURE_CLEARED_PATIENT_FIELDS = [
  "email",
  "alt_phone",
  "address",
  "emergency_contact",
  "lead_source",
] as const;

/**
 * DPDP-1: offline twin of public.resolve_data_subject_request(). Admin only.
 * Completing an erasure withdraws optional consents and clears optional
 * contact fields; clinical and billing records are retained (legal review).
 */
export function resolveLocalDataSubjectRequest(
  requestId: string,
  status: "completed" | "rejected",
  note: string,
): { ok: true; consentsWithdrawn: number } | { ok: false; error: string } {
  const db = getDb();
  const actor = getSessionUser(db);
  if (!actor || !isLocalAdmin(db, actor.id)) {
    return { ok: false, error: "Only an administrator can resolve data requests" };
  }
  if (status !== "completed" && status !== "rejected") {
    return { ok: false, error: "Status must be completed or rejected" };
  }
  if (!note.trim()) return { ok: false, error: "A resolution note is required" };
  const req = db.tables.data_subject_requests.find((r) => r["id"] === requestId);
  if (!req) return { ok: false, error: "Request not found" };
  if (req["status"] !== "pending")
    return { ok: false, error: `Request is already ${req["status"]}` };
  const now = nowIso();
  let consentsWithdrawn = 0;
  if (req["request_type"] === "erasure" && status === "completed") {
    for (const c of db.tables.patient_consents) {
      if (
        c["patient_id"] === req["patient_id"] &&
        c["withdrawn_at"] == null &&
        c["purpose"] !== "treatment"
      ) {
        c["withdrawn_at"] = now;
        c["withdrawn_by"] = actor.id;
        consentsWithdrawn += 1;
      }
    }
    const patient = db.tables.patients.find((p) => p["id"] === req["patient_id"]);
    if (patient) {
      for (const field of ERASURE_CLEARED_PATIENT_FIELDS) patient[field] = null;
      patient["updated_at"] = now;
    }
  }
  Object.assign(req, {
    status,
    resolution_note: note.trim(),
    resolved_by: actor.id,
    resolved_at: now,
    updated_at: now,
  });
  const profile = db.tables.profiles.find((p) => p["id"] === actor.id);
  db.tables.audit_logs.push({
    id: db.counters.audit++,
    actor_id: actor.id,
    actor_name: (profile?.["full_name"] as string | undefined) ?? actor.email,
    action: "data_subject_requests.update",
    entity: "data_subject_requests",
    entity_id: requestId,
    metadata: {
      values: { status: { old: "pending", new: status } },
      request_type: req["request_type"],
      consents_withdrawn: consentsWithdrawn,
    },
    ip_address: null,
    created_at: now,
  });
  saveDb(db);
  return { ok: true, consentsWithdrawn };
}

// ---------------------------------------------------------------------------
// BILL-1: offline twins of public.billing_create_invoice() and
// public.billing_settle_invoice() (migration 20261205100000_atomic_billing.sql).
// Every row is written to one in-memory copy and persisted with a single
// saveDb(), so a failure part-way leaves nothing behind.
// ---------------------------------------------------------------------------

export type LocalBillingResult =
  { ok: true; invoice: AnyRecord } | { ok: false; error: string; code?: string };

const BILLING_PAYMENT_MODES = new Set(["cash", "upi", "card", "insurance"]);

function localBillingActor(db: LocalDb): LocalUser | null {
  const actor = getSessionUser(db);
  if (!actor) return null;
  const roles = db.tables.user_roles
    .filter((r) => r["user_id"] === actor.id)
    .map((r) => String(r["role"]) as AppRole);
  return canAccess("billing", roles) ? actor : null;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

export function createLocalBillingInvoice(input: {
  patientId: string;
  items: Array<{ description: string; amount: number }>;
  discount: number;
  paidAmount: number;
  paymentMode: string;
}): LocalBillingResult {
  const db = getDb();
  const actor = localBillingActor(db);
  if (!actor) return { ok: false, error: "Not allowed to create bills", code: "42501" };
  if (!input.patientId) return { ok: false, error: "Select a patient", code: "22023" };
  const discount = Number(input.discount) || 0;
  const paid = Number(input.paidAmount) || 0;
  if (discount < 0) {
    return { ok: false, error: "Discount must be a non-negative number", code: "22023" };
  }
  if (paid < 0) {
    return { ok: false, error: "Received amount must be a non-negative number", code: "22023" };
  }
  const mode = (input.paymentMode ?? "").trim().toLowerCase() || "cash";
  if (!BILLING_PAYMENT_MODES.has(mode)) {
    return { ok: false, error: `Unsupported payment mode ${input.paymentMode}`, code: "22023" };
  }
  if (!db.tables.patients.some((p) => p["id"] === input.patientId)) {
    return { ok: false, error: "Patient not found", code: "P0002" };
  }
  const items = (Array.isArray(input.items) ? input.items : [])
    .map((i) => ({
      description: String(i.description ?? "").trim(),
      amount: Number(i.amount) || 0,
    }))
    .filter((i) => i.description.length > 0 && i.amount > 0);
  if (items.length === 0) {
    return {
      ok: false,
      error: "Add at least one bill item with an amount greater than zero",
      code: "22023",
    };
  }
  const subtotal = items.reduce((sum, i) => sum + i.amount, 0);
  const total = Math.max(subtotal - discount, 0);
  const status = paid >= total ? "paid" : paid > 0 ? "partial" : "unpaid";

  const invoice = tableDefaults(
    "invoices",
    {
      patient_id: input.patientId,
      items,
      subtotal,
      discount,
      total,
      paid_amount: paid,
      payment_mode: mode,
      status,
      created_by: actor.id,
    },
    db,
  );
  db.tables.invoices.push(invoice);
  if (paid > 0) {
    db.tables.payment_transactions.push(
      tableDefaults(
        "payment_transactions",
        {
          patient_id: input.patientId,
          invoice_id: invoice["id"],
          transaction_type: "payment",
          amount: paid,
          payment_mode: mode,
          balance_after: roundMoney(Math.max(total - paid, 0)),
          notes: "Initial payment at Chitra Bill creation",
          created_by: actor.id,
        },
        db,
      ),
    );
  }
  db.tables.audit_logs.push(
    tableDefaults(
      "audit_logs",
      {
        actor_id: actor.id,
        actor_name: actor.email ?? null,
        action: "invoice.created",
        entity: "invoices",
        entity_id: invoice["id"],
        metadata: { total, paid, itemCount: items.length },
      },
      db,
    ),
  );
  saveDb(db);
  return { ok: true, invoice: clone(invoice) };
}

export function settleLocalBillingInvoice(invoiceId: string): LocalBillingResult {
  const db = getDb();
  const actor = localBillingActor(db);
  if (!actor) return { ok: false, error: "Not allowed to record payments", code: "42501" };
  const invoice = db.tables.invoices.find((i) => i["id"] === invoiceId);
  if (!invoice) return { ok: false, error: "Invoice not found", code: "P0002" };
  const remaining = roundMoney(
    Math.max(Number(invoice["total"]) - Number(invoice["paid_amount"]), 0),
  );
  invoice["paid_amount"] = invoice["total"];
  invoice["status"] = "paid";
  invoice["updated_at"] = nowIso();
  if (remaining > 0) {
    db.tables.payment_transactions.push(
      tableDefaults(
        "payment_transactions",
        {
          patient_id: invoice["patient_id"],
          invoice_id: invoiceId,
          transaction_type: "payment",
          amount: remaining,
          payment_mode: "cash",
          balance_after: 0,
          notes: "Settlement payment",
          created_by: actor.id,
        },
        db,
      ),
    );
  }
  db.tables.audit_logs.push(
    tableDefaults(
      "audit_logs",
      {
        actor_id: actor.id,
        actor_name: actor.email ?? null,
        action: "invoice.settled",
        entity: "invoices",
        entity_id: invoiceId,
        metadata: {},
      },
      db,
    ),
  );
  saveDb(db);
  return { ok: true, invoice: clone(invoice) };
}
