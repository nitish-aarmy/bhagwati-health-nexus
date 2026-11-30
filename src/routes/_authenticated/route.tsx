import { createFileRoute, Navigate, Outlet } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { localSessionMustChangePassword, supabase } from "@/integrations/supabase/client";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { AppShell } from "@/components/AppShell";
import { PatientShell } from "@/components/PatientShell";
import { useCurrentUser } from "@/hooks/useAuth";
import { isPatientOnly } from "@/lib/roles";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  // Signed-out visitors are sent to /auth from the component (after hydration),
  // not from beforeLoad: redirecting before hydration made React's tree differ
  // from the server HTML (hydration mismatch on direct visits to /ipd etc.).
  beforeLoad: async () => {
    const { data, error } = await supabase.auth.getUser();
    return { user: error ? null : data.user };
  },
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const { user } = Route.useRouteContext();
  const { roles, loading } = useCurrentUser();
  // Offline accounts with a temporary or published demo password must pick a
  // new one before they can use anything else.
  const [mustChangePassword, setMustChangePassword] = useState(false);
  useEffect(() => {
    setMustChangePassword(localSessionMustChangePassword());
  }, [user]);

  if (!user) return <Navigate to="/auth" replace />;

  if (mustChangePassword) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="neo w-full max-w-md space-y-4 p-8">
          <h1 className="font-display text-xl font-semibold">Set a new password</h1>
          <p className="text-sm text-muted-foreground">
            Your password was set by an administrator or is a published demo password. Choose a new
            one to continue.
          </p>
          <ChangePasswordForm
            submitLabel="Save new password"
            onChanged={() => setMustChangePassword(false)}
          />
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-background p-6">
        <div className="neo mx-auto max-w-3xl p-6">
          <p className="text-sm text-muted-foreground">Preparing your workspace...</p>
        </div>
      </div>
    );
  }

  const shell = isPatientOnly(roles) ? (
    <PatientShell>
      <Outlet />
    </PatientShell>
  ) : (
    <AppShell>
      <Outlet />
    </AppShell>
  );

  return shell;
}
