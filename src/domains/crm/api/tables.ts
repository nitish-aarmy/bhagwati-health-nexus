// crm domain: typed table accessors. UI code reaches the database only through
// src/domains/*/api (enforced by eslint no-restricted-imports + a unit test).
// Each accessor returns the same query builder as `supabase.from(table)`, so
// cloud and offline behaviour are unchanged; named queries move here over time.
import { supabase } from "@/integrations/supabase/client";

export const enquiriesTable = () => supabase.from("enquiries");
export const callLogsTable = () => supabase.from("call_logs");
export const followUpsTable = () => supabase.from("follow_ups");
