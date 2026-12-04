import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { changeLocalPassword, isLocalEngineActive, supabase } from "@/integrations/supabase/client";
import { newPasswordProblems } from "@/lib/local-password";

/** Change the signed-in user's password (offline engine or Supabase Auth). */
// eslint-disable-next-line react-refresh/only-export-components
export async function changeOwnPassword(
  currentPassword: string,
  newPassword: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (isLocalEngineActive()) return changeLocalPassword(currentPassword, newPassword);
  const problems = newPasswordProblems(newPassword);
  if (problems.length > 0) return { ok: false, error: `Password needs ${problems.join(", ")}` };
  const { data } = await supabase.auth.getUser();
  const email = data.user?.email;
  if (!email) return { ok: false, error: "Sign in first" };
  // Re-authenticate so a borrowed, unlocked screen cannot change the password.
  const check = await supabase.auth.signInWithPassword({ email, password: currentPassword });
  if (check.error) return { ok: false, error: "Current password is incorrect" };
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export function ChangePasswordForm({
  onChanged,
  submitLabel = "Change password",
}: {
  onChanged?: () => void;
  submitLabel?: string;
}) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const problems = next ? newPasswordProblems(next) : [];

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (next !== confirm) {
      toast.error("New passwords do not match");
      return;
    }
    setSaving(true);
    const result = await changeOwnPassword(current, next);
    setSaving(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success("Password changed");
    setCurrent("");
    setNext("");
    setConfirm("");
    onChanged?.();
  }

  return (
    <form className="space-y-4" onSubmit={handleSubmit} aria-label="Change password">
      <div className="space-y-1.5">
        <Label htmlFor="cp-current">Current password</Label>
        <Input
          id="cp-current"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          required
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="cp-new">New password</Label>
        <Input
          id="cp-new"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          aria-describedby="cp-rules"
          required
        />
        <p id="cp-rules" className="text-xs text-muted-foreground">
          {problems.length > 0
            ? `Needs ${problems.join(", ")}.`
            : "At least 10 characters with a letter and a digit."}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="cp-confirm">Confirm new password</Label>
        <Input
          id="cp-confirm"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
        />
      </div>
      <Button type="submit" disabled={saving}>
        {saving ? <Loader2 className="size-4 animate-spin" /> : null}
        {submitLabel}
      </Button>
    </form>
  );
}
