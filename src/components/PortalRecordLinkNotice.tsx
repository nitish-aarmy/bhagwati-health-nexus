import { useState } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  claimMyPatientRecord,
  isPhoneOtpClaimEnabled,
  sendPhoneVerificationOtp,
  verifyPhoneOtp,
} from "@/lib/patient-account-link";

type Props = { defaultMobile: string | null; onLinked: () => void };

/**
 * Shown on a self-registered (empty) portal record. Past hospital records are
 * linked only by the front desk after an ID check, or - when Supabase phone
 * auth is configured - by the patient after an SMS OTP (SEC-1).
 */
export function PortalRecordLinkNotice({ defaultMobile, onLinked }: Props) {
  const otpEnabled = isPhoneOtpClaimEnabled();
  const [mobile, setMobile] = useState(defaultMobile ?? "");
  const [otp, setOtp] = useState("");
  const [uhid, setUhid] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="neo mb-6 p-5" aria-label="Link hospital records">
      <h2 className="flex items-center gap-2 font-display text-base font-semibold">
        <ShieldCheck className="size-4" /> Past hospital records
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        For your privacy, earlier visits, reports and bills are shown only after we confirm it is
        you. Visit the front desk with a photo ID and ask them to link your portal account.
      </p>

      {otpEnabled && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="claim-mobile">Mobile registered at the hospital</Label>
            <Input
              id="claim-mobile"
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              inputMode="tel"
            />
          </div>
          <div className="flex items-end">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await sendPhoneVerificationOtp(mobile);
                  setOtpSent(true);
                  toast.success("OTP sent by SMS");
                })
              }
            >
              {busy && <Loader2 className="size-4 animate-spin" />} Send OTP
            </Button>
          </div>
          {otpSent && (
            <>
              <div className="space-y-1">
                <Label htmlFor="claim-otp">OTP</Label>
                <Input
                  id="claim-otp"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  inputMode="numeric"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="claim-uhid">UHID (only if asked)</Label>
                <Input id="claim-uhid" value={uhid} onChange={(e) => setUhid(e.target.value)} />
              </div>
              <Button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await verifyPhoneOtp(mobile, otp);
                    await claimMyPatientRecord(uhid);
                    toast.success("Hospital records linked");
                    onLinked();
                  })
                }
              >
                Verify and link
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
