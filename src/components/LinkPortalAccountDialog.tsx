import { useState } from "react";
import { Link2, Loader2, Search } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  findPatientAccounts,
  linkPatientAccount,
  type PatientAccountMatch,
} from "@/lib/patient-account-link";

type Props = {
  patient: { id: string; uhid: string; full_name: string; phone: string | null };
  onLinked: () => void;
};

/**
 * Front-desk flow (SEC-1): find the patient's portal login by mobile, check
 * their photo ID in person, then link. This is also how a mobile login is
 * activated when Supabase "Confirm email" is on.
 */
export function LinkPortalAccountDialog({ patient, onLinked }: Props) {
  const [open, setOpen] = useState(false);
  const [mobile, setMobile] = useState(patient.phone ?? "");
  const [matches, setMatches] = useState<PatientAccountMatch[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [idChecked, setIdChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  function reset() {
    setMatches(null);
    setSelected(null);
    setIdChecked(false);
  }

  async function search() {
    setBusy(true);
    reset();
    try {
      setMatches(await findPatientAccounts(mobile));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Search failed");
    } finally {
      setBusy(false);
    }
  }

  async function link() {
    if (!selected) return;
    setBusy(true);
    try {
      await linkPatientAccount({
        patientId: patient.id,
        userId: selected,
        identityChecked: idChecked,
      });
      toast.success(`Portal account linked to ${patient.uhid}`);
      setOpen(false);
      reset();
      onLinked();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Link failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="mt-3 w-full">
          <Link2 className="size-4" /> Link portal account
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Link portal account</DialogTitle>
          <DialogDescription>
            {patient.full_name} · {patient.uhid}. Only link after checking the patient&apos;s photo
            ID in person. The patient will then see this record&apos;s reports and bills.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label htmlFor={`link-mobile-${patient.id}`}>Mobile used to sign up</Label>
          <div className="flex gap-2">
            <Input
              id={`link-mobile-${patient.id}`}
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              inputMode="tel"
            />
            <Button type="button" variant="secondary" onClick={() => void search()} disabled={busy}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
              Find
            </Button>
          </div>
        </div>

        {matches && matches.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No patient login uses this mobile. Ask the patient to register first.
          </p>
        )}

        {matches && matches.length > 0 && (
          <ul className="space-y-2" aria-label="Matching portal accounts">
            {matches.map((m) => (
              <li key={m.user_id}>
                <button
                  type="button"
                  onClick={() => setSelected(m.user_id)}
                  aria-pressed={selected === m.user_id}
                  className={`w-full rounded-md border p-3 text-left text-sm ${
                    selected === m.user_id ? "border-primary" : "border-border"
                  }`}
                >
                  <span className="font-medium">{m.full_name || "Unnamed"}</span>
                  <span className="block text-xs text-muted-foreground">
                    {m.login} · {m.account_active ? "active" : "awaiting activation"}
                    {m.phone_verified ? " · phone verified" : ""}
                    {m.linked_uhids.length ? ` · owns ${m.linked_uhids.join(", ")}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {selected && (
          <div className="flex items-start gap-2">
            <Checkbox
              id={`link-id-${patient.id}`}
              checked={idChecked}
              onCheckedChange={(v) => setIdChecked(v === true)}
            />
            <Label htmlFor={`link-id-${patient.id}`} className="text-sm leading-snug">
              I checked this patient&apos;s photo ID in person and it matches {patient.full_name}.
            </Label>
          </div>
        )}

        <DialogFooter>
          <Button
            type="button"
            onClick={() => void link()}
            disabled={busy || !selected || !idChecked}
          >
            Link account
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
