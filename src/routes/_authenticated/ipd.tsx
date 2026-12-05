import { createFileRoute } from "@tanstack/react-router";

import { guardModuleAccess } from "@/lib/route-guards";

import { IpdPage } from "@/domains/ipd/components/IpdPage";

export const Route = createFileRoute("/_authenticated/ipd")({
  ssr: false,
  beforeLoad: guardModuleAccess("ipd"),
  component: IpdPage,
});
