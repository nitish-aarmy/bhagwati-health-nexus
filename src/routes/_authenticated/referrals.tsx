import { createFileRoute } from "@tanstack/react-router";

import { guardModuleAccess } from "@/lib/route-guards";
import { validateReferralSearch } from "@/features/referral-summary/handoff";

import { ReferralsPage } from "@/domains/referrals/components/ReferralsPage";

export const Route = createFileRoute("/_authenticated/referrals")({
  ssr: false,
  beforeLoad: guardModuleAccess("referrals"),
  validateSearch: validateReferralSearch,
  component: ReferralsPage,
});
