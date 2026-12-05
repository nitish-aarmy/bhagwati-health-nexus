import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

import { BrandMark } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FirstRunAdminSetup } from "@/components/FirstRunAdminSetup";
import { userRolesTable } from "@/domains/identity/api/tables";
import {
  hydrateLocalDbFromServerDisk,
  localNeedsInitialAdmin,
  authApi,
} from "@/domains/identity/api/session";
import { mobileAliasEmail, normalizeIndianMobile } from "@/lib/mobile";
import { confirmPasswordReset, requestPasswordResetOtp } from "@/lib/password-reset";
import {
  PENDING_ACTIVATION_SIGNIN_MESSAGE,
  SIGNUP_PENDING_ACTIVATION_MESSAGE,
} from "@/lib/patient-account-link";
import { isPatientOnly } from "@/lib/roles";

export const Route = createFileRoute("/auth")({
  validateSearch: (search: Record<string, unknown>): { login?: "staff" | "patient" } =>
    search["login"] === "staff" || search["login"] === "patient" ? { login: search["login"] } : {},
  head: () => ({
    meta: [
      { title: "Staff & Patient Sign In | Bhagwati Smart Hospital ERP" },
      {
        name: "description",
        content:
          "Secure sign in for Bhagwati Hospital Daltonganj staff and patients. Role-based access with full audit logging.",
      },
      { property: "og:title", content: "Sign In | Bhagwati Smart Hospital ERP" },
      {
        property: "og:description",
        content: "Secure role-based access to the Bhagwati Hospital platform.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuthPage,
});

const staffCredentialsSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(255),
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
});

const patientSignInSchema = z.object({
  mobile: z.string().trim().min(10, "Enter a valid mobile number"),
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
});

const patientSignUpSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your full name").max(100),
  mobile: z.string().trim().min(10, "Enter a valid mobile number"),
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
});

const resetSchema = z.object({
  mobile: z.string().trim().min(10, "Enter a valid mobile number"),
  otp: z.string().trim().length(6, "OTP must be 6 digits"),
  newPassword: z.string().min(8, "Password must be at least 8 characters").max(72),
});

// Strict: 10 digits starting 6-9 (see src/lib/mobile.ts and SQL normalize_in_mobile).
const normalizeMobile = normalizeIndianMobile;

function AuthPage() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<"signin" | "signup" | "reset">("signin");
  const [loading, setLoading] = useState(false);
  const [signInMode, setSignInMode] = useState<"mobile" | "email">("mobile");
  const [signInMobile, setSignInMobile] = useState("");
  const [signInEmail, setSignInEmail] = useState("");
  const [signUpMobile, setSignUpMobile] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [resetMobile, setResetMobile] = useState("");
  const [resetOtp, setResetOtp] = useState("");
  const [resetNewPassword, setResetNewPassword] = useState("");
  const [resetConfirmPassword, setResetConfirmPassword] = useState("");
  const [otpSending, setOtpSending] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  // SEC-6: offline mode with no administrator yet -> first-run setup.
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);

  useEffect(() => {
    let active = true;
    void hydrateLocalDbFromServerDisk().then(() => {
      if (active) setNeedsAdminSetup(localNeedsInitialAdmin());
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const login = params.get("login");
    if (login === "staff") setSignInMode("email");
    if (login === "patient") setSignInMode("mobile");
  }, []);

  async function resolveLandingPath(userId: string): Promise<"/portal" | "/dashboard"> {
    const { data: roles } = await userRolesTable().select("role").eq("user_id", userId);
    const roleList = (roles ?? []).map((row) => row.role);
    return isPatientOnly(roleList) || roleList.length === 0 ? "/portal" : "/dashboard";
  }

  useEffect(() => {
    void authApi()
      .getSession()
      .then(({ data }) => {
        if (!data.session) return;
        void resolveLandingPath(data.session.user.id).then((to) => {
          void navigate({ to });
        });
      });
  }, [navigate]);

  async function handleSignIn(event: React.FormEvent) {
    event.preventDefault();

    let authIdentifier = "";
    if (signInMode === "mobile") {
      const parsed = patientSignInSchema.safeParse({ mobile: signInMobile, password });
      if (!parsed.success) {
        toast.error(parsed.error.issues[0]!.message);
        return;
      }
      const normalized = normalizeMobile(parsed.data.mobile);
      if (!normalized) {
        toast.error("Enter a valid 10-digit mobile number");
        return;
      }
      authIdentifier = normalized;
    } else {
      const parsed = staffCredentialsSchema.safeParse({ email: signInEmail, password });
      if (!parsed.success) {
        toast.error(parsed.error.issues[0]!.message);
        return;
      }
      authIdentifier = parsed.data.email;
    }

    setLoading(true);
    const { error } = await authApi().signInWithPassword({
      email: authIdentifier,
      password,
    });
    setLoading(false);
    if (error) {
      const notConfirmed = /email not confirmed/i.test(error.message ?? "");
      toast.error(
        notConfirmed && signInMode === "mobile" ? PENDING_ACTIVATION_SIGNIN_MESSAGE : error.message,
      );
      return;
    }
    toast.success("Signed in securely");
    const { data: auth } = await authApi().getUser();
    if (!auth.user) return;
    const to = await resolveLandingPath(auth.user.id);
    void navigate({ to });
  }

  async function handleSignUp(event: React.FormEvent) {
    event.preventDefault();
    const parsed = patientSignUpSchema.safeParse({
      fullName,
      mobile: signUpMobile,
      password,
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]!.message);
      return;
    }

    const normalized = normalizeMobile(parsed.data.mobile);
    if (!normalized) {
      toast.error("Enter a valid 10-digit mobile number");
      return;
    }

    setLoading(true);
    const { data, error } = await authApi().signUp({
      // Mobile-alias login. The mobile is NOT verified here: the database
      // never links it to an existing hospital record (SEC-1).
      email: mobileAliasEmail(normalized),
      password: parsed.data.password,
      options: {
        emailRedirectTo: window.location.origin,
        data: { full_name: parsed.data.fullName, mobile: normalized },
      },
    });
    setLoading(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    if (!data.session) {
      // "Confirm email" is on in Supabase Auth and this alias email cannot
      // receive mail: the front desk activates it when linking (staff_link_patient_account).
      toast.success(SIGNUP_PENDING_ACTIVATION_MESSAGE, { duration: 12000 });
      setActiveTab("signin");
      return;
    }
    const { data: auth } = await authApi().getUser();
    if (!auth.user) return;
    const to = await resolveLandingPath(auth.user.id);
    void navigate({ to });
  }

  async function handleSendOtp() {
    const normalized = normalizeMobile(resetMobile);
    if (!normalized) {
      toast.error("Enter a valid 10-digit mobile number");
      return;
    }

    setOtpSending(true);
    // SEC-2: the server creates and sends the OTP; it is never shown here.
    const result = await requestPasswordResetOtp(normalized);
    setOtpSending(false);
    if (!result.ok) {
      toast.error(result.error || "Unable to send OTP");
      return;
    }
    toast.success(result.message || "OTP sent if an account exists for this number");
  }

  async function handleResetPassword(event: React.FormEvent) {
    event.preventDefault();
    const parsed = resetSchema.safeParse({
      mobile: resetMobile,
      otp: resetOtp,
      newPassword: resetNewPassword,
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]!.message);
      return;
    }

    if (resetNewPassword !== resetConfirmPassword) {
      toast.error("Confirm password does not match");
      return;
    }

    setResettingPassword(true);
    const result = await confirmPasswordReset({
      mobile: parsed.data.mobile,
      otp: parsed.data.otp,
      newPassword: parsed.data.newPassword,
    });
    setResettingPassword(false);

    if (!result.ok) {
      toast.error(result.error || "Unable to reset password");
      return;
    }

    toast.success("Password reset successful. Please sign in.");
    setResetOtp("");
    setResetNewPassword("");
    setResetConfirmPassword("");
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="hidden flex-col justify-between brand-gradient p-12 text-primary-foreground lg:flex">
        <BrandMark />
        <div className="max-w-md">
          <h1 className="font-display text-4xl font-semibold leading-tight">
            One Hospital.
            <br />
            One Secure Platform.
          </h1>
          <p className="mt-4 text-sm opacity-90">
            ERP, EMR and CRM for Bhagwati Hospital, Daltonganj — registration, OPD queues,
            pathology, billing, follow-ups and the patient portal on a single audited backend.
          </p>
          <p className="mt-2 text-xs opacity-80">
            Separate workspaces for hospital staff and patients. One shared data spine keeps both in
            sync.
          </p>
        </div>
        <p className="flex items-center gap-2 text-xs opacity-80">
          <ShieldCheck className="size-4" /> Every action is written to an append-only audit trail.
        </p>
      </div>

      <div className="flex items-center justify-center p-6">
        <div className="neo w-full max-w-md p-8">
          <div className="mb-6 lg:hidden">
            <BrandMark />
          </div>
          {needsAdminSetup ? (
            <FirstRunAdminSetup
              onCreated={() => {
                setNeedsAdminSetup(false);
                void navigate({ to: "/dashboard" });
              }}
            />
          ) : (
            <Tabs
              value={activeTab}
              onValueChange={(value) => setActiveTab(value as "signin" | "signup" | "reset")}
            >
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="signin">Sign in</TabsTrigger>
                <TabsTrigger value="signup">Register</TabsTrigger>
                <TabsTrigger value="reset">Reset Password</TabsTrigger>
              </TabsList>

              <TabsContent value="signin">
                <form className="space-y-4 pt-4" onSubmit={handleSignIn}>
                  <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/50 p-1">
                    <button
                      type="button"
                      className={`rounded-md px-3 py-1.5 text-sm ${
                        signInMode === "mobile"
                          ? "bg-background shadow-sm"
                          : "text-muted-foreground"
                      }`}
                      onClick={() => setSignInMode("mobile")}
                    >
                      Patient mobile
                    </button>
                    <button
                      type="button"
                      className={`rounded-md px-3 py-1.5 text-sm ${
                        signInMode === "email" ? "bg-background shadow-sm" : "text-muted-foreground"
                      }`}
                      onClick={() => setSignInMode("email")}
                    >
                      Staff email
                    </button>
                  </div>

                  {signInMode === "mobile" ? (
                    <div className="space-y-2">
                      <Label htmlFor="signin-mobile">Mobile number</Label>
                      <Input
                        id="signin-mobile"
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        value={signInMobile}
                        onChange={(e) => setSignInMobile(e.target.value)}
                        placeholder="10-digit mobile"
                      />
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Label htmlFor="signin-email">Email</Label>
                      <Input
                        id="signin-email"
                        type="email"
                        autoComplete="email"
                        value={signInEmail}
                        onChange={(e) => setSignInEmail(e.target.value)}
                        placeholder="you@bhagwatihospital.in"
                      />
                    </div>
                  )}
                  <div className="space-y-2">
                    <Label htmlFor="signin-password">Password</Label>
                    <Input
                      id="signin-password"
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                  <Button type="submit" className="w-full" disabled={loading}>
                    {loading && <Loader2 className="size-4 animate-spin" />} Sign in
                  </Button>
                </form>
              </TabsContent>

              <TabsContent value="signup">
                <form className="space-y-4 pt-4" onSubmit={handleSignUp}>
                  <div className="space-y-2">
                    <Label htmlFor="signup-name">Full name</Label>
                    <Input
                      id="signup-name"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Rahul Kumar"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="signup-mobile">Mobile number</Label>
                    <Input
                      id="signup-mobile"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={signUpMobile}
                      onChange={(e) => setSignUpMobile(e.target.value)}
                      placeholder="10-digit mobile"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="signup-password">Password</Label>
                    <Input
                      id="signup-password"
                      type="password"
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                  <Button type="submit" className="w-full" disabled={loading}>
                    {loading && <Loader2 className="size-4 animate-spin" />} Create account
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    Patient registration is mobile-first. Staff roles continue to be controlled by
                    the Administration module.
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Already a Bhagwati Hospital patient? Your past visits, reports and bills appear
                    after the front desk checks your photo ID and links your account.
                  </p>
                  <p className="text-xs text-muted-foreground">
                    By creating an account you confirm you have read our{" "}
                    <Link to="/privacy" className="underline">
                      privacy notice
                    </Link>
                    . You choose your consents when you complete your profile.
                  </p>
                </form>
              </TabsContent>

              <TabsContent value="reset">
                <form className="space-y-4 pt-4" onSubmit={handleResetPassword}>
                  <div className="space-y-2">
                    <Label htmlFor="reset-mobile">Registered mobile number</Label>
                    <Input
                      id="reset-mobile"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={resetMobile}
                      onChange={(e) => setResetMobile(e.target.value)}
                      placeholder="10-digit mobile"
                    />
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    onClick={handleSendOtp}
                    disabled={otpSending}
                  >
                    {otpSending && <Loader2 className="size-4 animate-spin" />} Send OTP
                  </Button>

                  <div className="space-y-2">
                    <Label htmlFor="reset-otp">OTP</Label>
                    <Input
                      id="reset-otp"
                      type="tel"
                      inputMode="numeric"
                      value={resetOtp}
                      onChange={(e) => setResetOtp(e.target.value)}
                      placeholder="6-digit OTP"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="reset-new-password">New password</Label>
                    <Input
                      id="reset-new-password"
                      type="password"
                      autoComplete="new-password"
                      value={resetNewPassword}
                      onChange={(e) => setResetNewPassword(e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="reset-confirm-password">Confirm new password</Label>
                    <Input
                      id="reset-confirm-password"
                      type="password"
                      autoComplete="new-password"
                      value={resetConfirmPassword}
                      onChange={(e) => setResetConfirmPassword(e.target.value)}
                    />
                  </div>

                  <Button type="submit" className="w-full" disabled={resettingPassword}>
                    {resettingPassword && <Loader2 className="size-4 animate-spin" />} Reset
                    password
                  </Button>
                </form>
              </TabsContent>
            </Tabs>
          )}
        </div>
      </div>
    </div>
  );
}
