import { useState } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createInitialLocalAdmin } from "@/domains/identity/api/session";
import { adminPasswordProblems } from "@/lib/local-password";

/**
 * SEC-6: shown on the sign-in page only in offline mode while the local
 * database has no administrator. Replaces the old built-in admin password.
 */
export function FirstRunAdminSetup({ onCreated }: { onCreated: () => void }) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const problems = password ? adminPasswordProblems(password) : [];

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (password !== confirm) {
      toast.error("Passwords do not match");
      return;
    }
    setSaving(true);
    const result = await createInitialLocalAdmin({ fullName, email, password });
    setSaving(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success("Administrator account created");
    onCreated();
  }

  return (
    <form className="space-y-4" onSubmit={handleSubmit} aria-label="Create administrator">
      <div className="space-y-1">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <ShieldCheck className="size-5 text-primary" /> Create the administrator account
        </h2>
        <p className="text-sm text-muted-foreground">
          This offline installation has no accounts yet. The administrator you create here can add
          staff from Administration. This screen disappears once an administrator exists.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="setup-name">Full name</Label>
        <Input
          id="setup-name"
          autoComplete="name"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          required
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="setup-email">Admin email</Label>
        <Input
          id="setup-email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="setup-password">New password</Label>
        <Input
          id="setup-password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-describedby="setup-password-rules"
          required
        />
        <p id="setup-password-rules" className="text-xs text-muted-foreground">
          {problems.length > 0
            ? `Needs ${problems.join(", ")}.`
            : "12+ characters with upper and lower case letters, a digit and a symbol."}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="setup-confirm">Confirm password</Label>
        <Input
          id="setup-confirm"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
        />
      </div>
      <Button type="submit" className="w-full" disabled={saving}>
        {saving ? <Loader2 className="size-4 animate-spin" /> : null}
        Create administrator
      </Button>
    </form>
  );
}
