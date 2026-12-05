// identity domain: typed table accessors. UI code reaches the database only through
// src/domains/*/api (enforced by eslint no-restricted-imports + a unit test).
// Each accessor returns the same query builder as `supabase.from(table)`, so
// cloud and offline behaviour are unchanged; named queries move here over time.
import { supabase } from "@/integrations/supabase/client";

export const userRolesTable = () => supabase.from("user_roles");
export const profilesTable = () => supabase.from("profiles");
export const auditLogsTable = () => supabase.from("audit_logs");
export const patientConsentsTable = () => supabase.from("patient_consents");
export const dataSubjectRequestsTable = () => supabase.from("data_subject_requests");
