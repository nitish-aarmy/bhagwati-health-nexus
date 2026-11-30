// Test-only fixture: recreates the pre-SEC-6 demo accounts (admin + demo patient)
// as a LEGACY clear-text database, so tests also exercise the upgrade path
// (first sign-in hashes the password and deletes the clear text).
import {
  readLocalDbSnapshot,
  resetLocalDb,
  writeLocalDbSnapshot,
} from "@/integrations/supabase/client";

export const DEMO_ADMIN = { email: "admin@bhagwati.local", password: "Admin#Unit-2026" };
export const DEMO_PATIENT = { email: "patient@bhagwati.local", password: "Patient#Unit-2026" };

export function resetLocalDbWithDemoAccounts(
  passwords: { admin?: string; patient?: string } = {},
): void {
  resetLocalDb();
  const db = JSON.parse(readLocalDbSnapshot()) as {
    auth_users: Record<string, unknown>[];
    tables: Record<string, Record<string, unknown>[]>;
  };
  const now = new Date().toISOString();
  const adminId = "11111111-1111-4111-8111-111111111111";
  const patientUserId = "22222222-2222-4222-8222-222222222222";
  db.auth_users.push(
    {
      id: adminId,
      email: DEMO_ADMIN.email,
      password: passwords.admin ?? DEMO_ADMIN.password,
      raw_user_meta_data: { full_name: "Bhagwati Admin" },
      created_at: now,
    },
    {
      id: patientUserId,
      email: DEMO_PATIENT.email,
      password: passwords.patient ?? DEMO_PATIENT.password,
      phone: "9999999902",
      raw_user_meta_data: { full_name: "Demo Patient" },
      created_at: now,
    },
  );
  const profile = (id: string, full_name: string, extra: Record<string, unknown>) => ({
    id,
    full_name,
    employee_code: null,
    department: null,
    designation: null,
    phone: null,
    avatar_url: null,
    is_active: true,
    created_at: now,
    updated_at: now,
    ...extra,
  });
  db.tables["profiles"]!.push(
    profile(adminId, "Bhagwati Admin", {
      employee_code: "ADM-001",
      department: "Administration",
      designation: "System Administrator",
      phone: "+919999999901",
    }),
    profile(patientUserId, "Demo Patient", { phone: "+919999999902" }),
  );
  db.tables["user_roles"]!.push(
    { id: "r-1", user_id: adminId, role: "super_admin", created_at: now },
    { id: "r-2", user_id: adminId, role: "admin", created_at: now },
    { id: "r-3", user_id: patientUserId, role: "patient", created_at: now },
  );
  db.tables["patients"]!.push({
    id: "33333333-3333-4333-8333-333333333333",
    uhid: "BH-26-001001",
    user_id: patientUserId,
    full_name: "Demo Patient",
    age: 31,
    date_of_birth: null,
    gender: "female",
    phone: "+919999999902",
    alt_phone: null,
    email: DEMO_PATIENT.email,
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
    created_by: adminId,
    created_at: now,
    updated_at: now,
  });
  const result = writeLocalDbSnapshot(JSON.stringify(db));
  if (!result.ok) throw new Error(result.error ?? "could not seed demo accounts");
}
