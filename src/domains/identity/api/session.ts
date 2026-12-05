// Identity domain: auth session and offline account helpers for UI code.
import { supabase } from "@/integrations/supabase/client";

/** The active auth client (cloud Supabase Auth or the offline engine). */
export const authApi = () => supabase.auth;

export {
  hydrateLocalDbFromServerDisk,
  localNeedsInitialAdmin,
  createInitialLocalAdmin,
  changeLocalPassword,
  isLocalEngineActive,
  localSessionMustChangePassword,
  adminCreateLocalStaff,
  adminResetLocalPassword,
  listLocalLogins,
} from "@/integrations/supabase/client";
