import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Cloud, Database, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/AppShell";
import { EmptyState } from "@/components/StatCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DataRequestsAdmin } from "@/components/DataRequestsAdmin";
import { AddLocalStaffForm, ResetLocalPasswordButton } from "@/components/LocalStaffLogins";
import { userRolesTable } from "@/domains/identity/api/tables";
import { isLocalEngineActive, listLocalLogins } from "@/domains/identity/api/session";
import {
  configureSupabaseCloud,
  getSupabaseConnectionConfig,
  syncLocalDbToSupabaseCloud,
  testSupabaseConnection,
} from "@/domains/admin/api/connection";
import {
  downloadEncryptedBackup,
  downloadPlainBackup,
  importEncryptedBackup,
  importPlainBackup,
  resetLocalDatabase,
} from "@/lib/local-backup";
import { APP_ROLES, ROLE_LABELS, type AppRole } from "@/lib/roles";
import { auditLogsQuery, staffQuery } from "@/lib/queries";
import { guardModuleAccess } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/administration")({
  beforeLoad: guardModuleAccess("administration"),
  component: AdministrationPage,
});

function AdministrationPage() {
  const queryClient = useQueryClient();
  const staff = useQuery(staffQuery());
  const audits = useQuery(auditLogsQuery());
  const plainInputRef = useRef<HTMLInputElement>(null);
  const encryptedInputRef = useRef<HTMLInputElement>(null);
  const [passphrase, setPassphrase] = useState("");
  const [connConfig, setConnConfig] = useState(() => getSupabaseConnectionConfig());
  const localMode = isLocalEngineActive();
  const [logins, setLogins] = useState(() => listLocalLogins());
  const refreshStaff = () => {
    setLogins(listLocalLogins());
    void queryClient.invalidateQueries({ queryKey: ["staff"] });
  };
  const [supabaseUrl, setSupabaseUrl] = useState(() =>
    connConfig.isPlaceholderUrl ? "" : connConfig.url,
  );
  const [supabaseAnonKey, setSupabaseAnonKey] = useState(() =>
    connConfig.isPlaceholderUrl ? "" : connConfig.anonKey,
  );

  const connectSupabase = useMutation({
    mutationFn: async () => {
      const check = await testSupabaseConnection(supabaseUrl, supabaseAnonKey);
      if (!check.ok) {
        throw new Error(check.error || "Unable to connect to Supabase project");
      }
      const next = configureSupabaseCloud({
        mode: "cloud",
        url: supabaseUrl,
        anonKey: supabaseAnonKey,
      });
      return { check, next };
    },
    onSuccess: ({ check, next }) => {
      setConnConfig(next);
      if (check.schemaReady === false) {
        toast.warning(
          check.error || "Connected to Supabase host, but migrations need to be applied.",
        );
      } else {
        toast.success(`Connected to Supabase Cloud (${check.latencyMs ?? 0}ms)`);
      }
      void queryClient.invalidateQueries();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const switchToLocalMode = () => {
    const next = configureSupabaseCloud({
      mode: "local",
      url: supabaseUrl,
      anonKey: supabaseAnonKey,
    });
    setConnConfig(next);
    toast.success("Switched to local offline resilience mode");
    void queryClient.invalidateQueries();
  };

  const syncToCloud = useMutation({
    mutationFn: async () => {
      const res = await syncLocalDbToSupabaseCloud();
      if (!res.ok) throw new Error(res.error || "Cloud sync failed");
      return res;
    },
    onSuccess: (res) => {
      const total = Object.values(res.syncedCounts ?? {}).reduce((a, b) => a + b, 0);
      toast.success(`Synced ${total} local records to Supabase Cloud`);
      void queryClient.invalidateQueries();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const assignRole = useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: AppRole }) => {
      const { error } = await userRolesTable().upsert(
        { user_id: userId, role },
        { onConflict: "user_id,role", ignoreDuplicates: true },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Role assigned");
      void queryClient.invalidateQueries({ queryKey: ["staff"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  async function readTextFile(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(new Error("Unable to read selected file"));
      reader.readAsText(file);
    });
  }

  const exportEncrypted = useMutation({
    mutationFn: () => downloadEncryptedBackup(passphrase),
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(result.error || "Failed to export encrypted backup");
        return;
      }
      toast.success("Encrypted backup downloaded");
    },
    onError: () => toast.error("Failed to export encrypted backup"),
  });

  const importPlain = useMutation({
    mutationFn: async (file: File) => {
      const text = await readTextFile(file);
      return importPlainBackup(text);
    },
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(result.error || "Import failed");
        return;
      }
      toast.success("Backup imported");
      void queryClient.invalidateQueries();
    },
    onError: () => toast.error("Import failed"),
  });

  const importEncrypted = useMutation({
    mutationFn: async (file: File) => {
      const text = await readTextFile(file);
      return importEncryptedBackup(text, passphrase);
    },
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(result.error || "Encrypted import failed");
        return;
      }
      toast.success("Encrypted backup imported");
      void queryClient.invalidateQueries();
    },
    onError: () => toast.error("Encrypted import failed"),
  });

  const resetMutation = useMutation({
    mutationFn: async () => {
      resetLocalDatabase();
      return true;
    },
    onSuccess: () => {
      toast.success("Local database reset");
      void queryClient.invalidateQueries();
      window.location.href = "/auth";
    },
    onError: () => toast.error("Reset failed"),
  });

  return (
    <div>
      <PageHeader
        title="Administration"
        description="Supabase cloud connection, user roles, privilege governance and immutable audit review."
      />

      <section className="neo mb-6 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
          <div>
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
              <Cloud className="size-4 text-primary" /> Supabase database connection
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Primary cloud PostgreSQL backend with automatic offline hospital LAN fallback.
            </p>
          </div>
          <Badge
            variant={connConfig.mode === "cloud" ? "default" : "secondary"}
            className="gap-1.5"
          >
            {connConfig.mode === "cloud" ? (
              <>
                <ShieldCheck className="size-3.5" /> Supabase Cloud Active
              </>
            ) : (
              <>
                <Database className="size-3.5" /> Offline Fallback Active
              </>
            )}
          </Badge>
        </div>

        <div className="grid gap-4 p-4 lg:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="supabase-url">Supabase Project URL</Label>
            <Input
              id="supabase-url"
              placeholder="https://<project-ref>.supabase.co"
              value={supabaseUrl}
              onChange={(e) => setSupabaseUrl(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="supabase-anon-key">Supabase Publishable / Anon Key</Label>
            <Input
              id="supabase-anon-key"
              type="password"
              placeholder="sb_publishable_... or eyJhbGci..."
              value={supabaseAnonKey}
              onChange={(e) => setSupabaseAnonKey(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2 lg:col-span-2">
            <Button
              type="button"
              onClick={() => connectSupabase.mutate()}
              disabled={connectSupabase.isPending}
              className="gap-2"
            >
              <Cloud className="size-4" />
              {connectSupabase.isPending
                ? "Verifying connection…"
                : "Test & Connect Supabase Cloud"}
            </Button>
            {connConfig.mode === "cloud" && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => syncToCloud.mutate()}
                  disabled={syncToCloud.isPending}
                  className="gap-2"
                >
                  <RefreshCw className="size-4" />
                  {syncToCloud.isPending ? "Syncing…" : "Sync Local Records to Supabase"}
                </Button>
                <Button type="button" variant="outline" onClick={switchToLocalMode}>
                  Switch to Offline Mode
                </Button>
              </>
            )}
            {connConfig.isPlaceholderUrl && connConfig.mode === "local" && (
              <p className="text-xs text-muted-foreground">
                Note: The legacy project in <code>.env</code> (
                <code>euzehsuyucgwzghsqpln.supabase.co</code>) is decommissioned. Enter your active
                Supabase project credentials above or in <code>.env</code>.
              </p>
            )}
          </div>
        </div>
      </section>

      <section className="neo mb-6 overflow-hidden">
        <div className="border-b border-border/60 px-4 py-3">
          <h2 className="font-display text-lg font-semibold">Local data controls</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            This app is running on your computer storage. Use backup and restore controls below.
          </p>
        </div>
        <div className="grid gap-4 border-b border-border/60 p-4 lg:grid-cols-[1fr_1fr]">
          <div className="space-y-2">
            <p className="text-sm font-medium">Plain backup</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" onClick={downloadPlainBackup}>
                Export JSON backup
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => plainInputRef.current?.click()}
              >
                Import JSON backup
              </Button>
              <input
                ref={plainInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) importPlain.mutate(file);
                  e.currentTarget.value = "";
                }}
              />
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium">Encrypted backup</p>
            <Input
              type="password"
              placeholder="Passphrase for encrypted backup"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => exportEncrypted.mutate()}
                disabled={exportEncrypted.isPending}
              >
                Export encrypted backup
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => encryptedInputRef.current?.click()}
              >
                Import encrypted backup
              </Button>
              <input
                ref={encryptedInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) importEncrypted.mutate(file);
                  e.currentTarget.value = "";
                }}
              />
            </div>
          </div>
        </div>
        <div className="p-4">
          <Button
            type="button"
            variant="destructive"
            onClick={() => resetMutation.mutate()}
            disabled={resetMutation.isPending}
          >
            Reset local database
          </Button>
        </div>
      </section>

      <section className="neo mb-6 overflow-hidden">
        <div className="border-b border-border/60 px-4 py-3">
          <h2 className="font-display text-lg font-semibold">Staff & role assignment</h2>
        </div>
        {localMode && (
          <div className="border-b border-border/60">
            <AddLocalStaffForm onCreated={refreshStaff} />
          </div>
        )}
        {!staff.data || staff.data.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No staff profiles yet"
              description="Create users and assign roles to activate modules."
            />
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Department</th>
                <th className="px-4 py-3">Roles</th>
                <th className="px-4 py-3">Assign role</th>
                {localMode && <th className="px-4 py-3">Login</th>}
              </tr>
            </thead>
            <tbody>
              {staff.data.map((s) => (
                <tr key={s.id} className="border-t border-border/60">
                  <td className="px-4 py-3">
                    <p className="font-medium">{s.full_name || "Unnamed"}</p>
                    <p className="text-xs text-muted-foreground">{s.phone || "No mobile"}</p>
                  </td>
                  <td className="px-4 py-3">{s.department || "—"}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {(s.roles as AppRole[]).map((r) => (
                        <Badge key={r} variant="outline">
                          {ROLE_LABELS[r]}
                        </Badge>
                      ))}
                      {(s.roles as AppRole[]).length === 0 && (
                        <span className="text-muted-foreground">No role</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Select
                      onValueChange={(role) =>
                        assignRole.mutate({ userId: s.id, role: role as AppRole })
                      }
                    >
                      <SelectTrigger className="h-8 w-52">
                        <SelectValue placeholder="Choose role" />
                      </SelectTrigger>
                      <SelectContent>
                        {APP_ROLES.map((r) => (
                          <SelectItem key={r} value={r}>
                            {ROLE_LABELS[r]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </td>
                  {localMode && (
                    <td className="px-4 py-3">
                      {logins[s.id] ? (
                        <div className="flex flex-col items-start gap-1">
                          <span className="text-xs text-muted-foreground">
                            {logins[s.id]!.email}
                            {logins[s.id]!.mustChange ? " · must change password" : ""}
                          </span>
                          <ResetLocalPasswordButton
                            userId={s.id}
                            name={s.full_name || logins[s.id]!.email}
                          />
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">No login</span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <DataRequestsAdmin />

      <section className="neo overflow-hidden">
        <div className="border-b border-border/60 px-4 py-3">
          <h2 className="font-display text-lg font-semibold">Recent audit trail</h2>
        </div>
        {(audits.data ?? []).length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No audit events"
              description="Actions will appear as staff use clinical modules."
            />
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Entity</th>
              </tr>
            </thead>
            <tbody>
              {(audits.data ?? []).slice(0, 40).map((a) => (
                <tr key={a.id} className="border-t border-border/60">
                  <td className="px-4 py-3 text-muted-foreground">
                    {new Date(a.created_at).toLocaleString()}
                  </td>
                  <td className="px-4 py-3">{a.actor_name || "Unknown"}</td>
                  <td className="px-4 py-3 font-medium">{a.action}</td>
                  <td className="px-4 py-3">{a.entity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
