// Tests deliberately send partial/invalid rows to the local engine to check its
// defaults and error handling, which the generated Database types forbid.
// Use this untyped view of the client in those tests only.
import { supabase } from "@/integrations/supabase/client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LooseSupabase = any;
export const looseSupabase: LooseSupabase = supabase;
