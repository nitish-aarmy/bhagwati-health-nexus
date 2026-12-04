import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { adminCreateLocalStaff, adminResetLocalPassword } from "@/integrations/supabase/client";
import { APP_ROLES, ROLE_LABELS } from "@/lib/roles";

/** Readable random temporary password (no look-alike characters). */
// eslint-disable-next-line react-refresh/only-export-components
export function generateTemporaryPassword(length = 12): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  // guarantee a digit and a letter
  return `${out.slice(0, length - 2)}7k`;
}

export function ResetLocalPasswordButton({ userId, name }: { userId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [temp, setTemp] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    const result = await adminResetLocalPassword(userId, temp);
    setSaving(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(`Temporary password set for ${name}. They must change it at next sign-in.`);
    setOpen(false);
  }

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setTemp(generateTemporaryPassword());
          setOpen(true);
        }}
      >
        Reset password
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset password for {name}</DialogTitle>
            <DialogDescription>
              Give this temporary password to {name} in person. They must choose a new one when they
              next sign in. The reset is recorded in the audit trail.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="reset-temp">Temporary password</Label>
            <Input
              id="reset-temp"
              preserveCase
              spellCheck={false}
              value={temp}
              onChange={(e) => setTemp(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={saving}>
              Set temporary password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function AddLocalStaffForm({ onCreated }: { onCreated: () => void }) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [department, setDepartment] = useState("");
  const [role, setRole] = useState("");
  const [temp, setTemp] = useState(() => generateTemporaryPassword());
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    const result = await adminCreateLocalStaff({
      fullName,
      email,
      role,
      department,
      temporaryPassword: temp,
    });
    setSaving(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(`Login created for ${fullName}. Share the temporary password in person.`);
    setFullName("");
    setEmail("");
    setDepartment("");
    setRole("");
    setTemp(generateTemporaryPassword());
    onCreated();
  }

  return (
    <form
      className="grid gap-3 p-4 md:grid-cols-5 md:items-end"
      onSubmit={handleSubmit}
      aria-label="Add staff login"
    >
      <div className="space-y-1.5">
        <Label htmlFor="staff-name">Full name</Label>
        <Input id="staff-name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="staff-email">Login email</Label>
        <Input
          id="staff-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="staff-dept">Department</Label>
        <Input id="staff-dept" value={department} onChange={(e) => setDepartment(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label>Role</Label>
        <Select value={role} onValueChange={(v) => v && setRole(v)}>
          <SelectTrigger aria-label="Staff role">
            <SelectValue placeholder="Choose role" />
          </SelectTrigger>
          <SelectContent>
            {APP_ROLES.filter((r) => r !== "patient").map((r) => (
              <SelectItem key={r} value={r}>
                {ROLE_LABELS[r]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="staff-temp">Temporary password</Label>
        <Input
          id="staff-temp"
          preserveCase
          spellCheck={false}
          value={temp}
          onChange={(e) => setTemp(e.target.value)}
        />
      </div>
      <div className="md:col-span-5">
        <Button type="submit" disabled={saving}>
          Add staff login
        </Button>
      </div>
    </form>
  );
}
