import { createFileRoute } from "@tanstack/react-router";

import { PageHeader } from "@/components/AppShell";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";

export const Route = createFileRoute("/_authenticated/account")({
  head: () => ({ meta: [{ title: "My account | Bhagwati Smart Hospital ERP" }] }),
  component: AccountPage,
});

function AccountPage() {
  return (
    <div>
      <PageHeader title="My account" description="Change the password you use to sign in." />
      <section className="neo max-w-md p-6">
        <ChangePasswordForm />
      </section>
    </div>
  );
}
