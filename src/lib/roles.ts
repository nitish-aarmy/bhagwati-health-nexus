export const APP_ROLES = [
  "super_admin",
  "owner",
  "admin",
  "receptionist",
  "doctor",
  "pathologist",
  "lab_technician",
  "radiologist",
  "nurse",
  "pharmacist",
  "billing",
  "accountant",
  "telecaller",
  "marketing",
  "followup",
  "patient",
] as const;

export type AppRole = (typeof APP_ROLES)[number];

export const ROLE_LABELS: Record<AppRole, string> = {
  super_admin: "Super Admin",
  owner: "Hospital Owner",
  admin: "Administrator",
  receptionist: "Receptionist",
  doctor: "Doctor",
  pathologist: "Pathologist",
  lab_technician: "Lab Technician",
  radiologist: "Radiologist",
  nurse: "Nurse",
  pharmacist: "Pharmacist",
  billing: "Billing Executive",
  accountant: "Accountant",
  telecaller: "Telecaller",
  marketing: "Marketing Executive",
  followup: "Follow-up Executive",
  patient: "Patient",
};

export const ADMIN_ROLES: AppRole[] = ["super_admin", "owner", "admin"];

/** Module keys used across navigation and permission checks. */
export type ModuleKey =
  | "dashboard"
  | "patients"
  | "enquiries"
  | "appointments"
  | "ipd"
  | "laboratory"
  | "pharmacy"
  | "billing"
  | "followups"
  | "calls"
  | "administration"
  | "referrals"
  | "portal";

const CLINICAL: AppRole[] = ["doctor", "nurse", "radiologist", "pathologist", "lab_technician"];
const FRONT_DESK: AppRole[] = ["receptionist", "telecaller", "followup", "marketing"];
const FINANCE: AppRole[] = ["billing", "accountant", "pharmacist"];

export const MODULE_ACCESS: Record<ModuleKey, AppRole[]> = {
  dashboard: [...ADMIN_ROLES, ...CLINICAL, ...FRONT_DESK, ...FINANCE],
  patients: [...ADMIN_ROLES, ...CLINICAL, ...FRONT_DESK, ...FINANCE],
  enquiries: [...ADMIN_ROLES, ...FRONT_DESK],
  appointments: [...ADMIN_ROLES, ...CLINICAL, ...FRONT_DESK],
  ipd: [...ADMIN_ROLES, "doctor", "nurse", "receptionist"],
  laboratory: [...ADMIN_ROLES, "doctor", "pathologist", "lab_technician", "radiologist", "nurse"],
  pharmacy: [...ADMIN_ROLES, "pharmacist", "doctor", "billing", "accountant"],
  billing: [...ADMIN_ROLES, ...FINANCE, "receptionist"],
  followups: [...ADMIN_ROLES, ...FRONT_DESK, "nurse"],
  calls: [...ADMIN_ROLES, ...FRONT_DESK],
  administration: ADMIN_ROLES,
  // Discharge/referral summaries are clinical documents and pull lab results:
  // clinical staff only (SEC-5). Front desk and finance were removed.
  referrals: [...ADMIN_ROLES, ...CLINICAL],
  portal: ["patient"],
};

function normalizedRoles(roles: AppRole[] | null | undefined): AppRole[] {
  return Array.isArray(roles)
    ? roles.filter((role): role is AppRole => typeof role === "string")
    : [];
}

export function canAccess(module: ModuleKey, roles: AppRole[] | null | undefined): boolean {
  const safeRoles = normalizedRoles(roles);
  if (module === "portal") {
    return isPatientOnly(safeRoles);
  }
  const allowedRoles = MODULE_ACCESS[module];
  if (!Array.isArray(allowedRoles)) return false;
  return safeRoles.some((role) => allowedRoles.includes(role));
}

export function isPatientOnly(roles: AppRole[] | null | undefined): boolean {
  const safeRoles = normalizedRoles(roles);
  return safeRoles.includes("patient") && !safeRoles.some((role) => role !== "patient");
}

export function isStaff(roles: AppRole[] | null | undefined): boolean {
  return normalizedRoles(roles).some((role) => role !== "patient");
}

export function isAdmin(roles: AppRole[] | null | undefined): boolean {
  const safeRoles = normalizedRoles(roles);
  return safeRoles.some((role) => ADMIN_ROLES.includes(role));
}

export function primaryRoleLabel(roles: AppRole[] | null | undefined): string {
  const safeRoles = normalizedRoles(roles);
  if (safeRoles.length === 0) return "No role assigned";
  const ordered = [...safeRoles].sort((a, b) => APP_ROLES.indexOf(a) - APP_ROLES.indexOf(b));
  return ROLE_LABELS[ordered[0]!];
}
