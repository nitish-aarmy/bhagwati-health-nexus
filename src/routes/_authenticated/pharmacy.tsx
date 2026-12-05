import { createFileRoute } from "@tanstack/react-router";

import { guardModuleAccess } from "@/lib/route-guards";

import { PharmacyPage } from "@/domains/pharmacy/components/PharmacyPage";

export const Route = createFileRoute("/_authenticated/pharmacy")({
  ssr: false,
  beforeLoad: guardModuleAccess("pharmacy"),
  component: PharmacyPage,
});
