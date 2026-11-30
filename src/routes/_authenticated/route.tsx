import { createFileRoute, Navigate, Outlet } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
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

  if (!user) return <Navigate to="/auth" replace />;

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
