import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { BrandMark } from "@/components/AppShell";
import { LegalReviewBanner } from "@/components/LegalReviewBanner";
import { Button } from "@/components/ui/button";
import { CONSENT_PURPOSES, PRIVACY_NOTICE_VERSION } from "@/lib/dpdp";

const TITLE = "Privacy notice — Bhagwati Hospital, Daltonganj";
const DESCRIPTION =
  "How Bhagwati Hospital collects, uses, keeps and protects your personal data, and how to use your rights under the Digital Personal Data Protection Act, 2023.";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
    ],
  }),
  component: PrivacyNoticePage,
});

// DPDP-1: *** NEEDS LEGAL REVIEW *** — every [bracketed] item must be filled in
// and the whole text approved by counsel before go-live. Bump
// PRIVACY_NOTICE_VERSION in src/lib/dpdp.ts whenever this text changes.
function PrivacyNoticePage() {
  return (
    <div className="min-h-screen bg-background">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-4 py-6 lg:px-8">
        <Link to="/">
          <BrandMark />
        </Link>
        <Button asChild variant="outline" size="sm">
          <Link to="/auth">Patient login</Link>
        </Button>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-4 pb-20 lg:px-8">
        <div>
          <h1 className="font-display text-3xl font-semibold lg:text-4xl">Privacy notice</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Version {PRIVACY_NOTICE_VERSION} · Bhagwati Hospital, Daltonganj (the &quot;data
            fiduciary&quot;)
          </p>
        </div>
        <LegalReviewBanner />

        <Section title="1. What we collect">
          <p>
            Identity and contact details (name, age or date of birth, gender, mobile, address,
            emergency contact), your health information (symptoms, diagnoses, test results,
            prescriptions, admissions, nursing and doctor notes), billing and payment records, and
            basic account and security logs (who opened or changed a record and when).
          </p>
        </Section>

        <Section title="2. Why we use it (purposes)">
          <ul className="list-disc space-y-2 pl-5">
            {CONSENT_PURPOSES.map((p) => (
              <li key={p.id}>
                <strong>{p.label}</strong> {p.required ? "(needed to treat you)" : "(optional)"} —{" "}
                {p.description}
              </li>
            ))}
          </ul>
          <p>
            In a medical emergency we may process your data to treat you before we can ask for
            consent, as the law allows.
          </p>
        </Section>

        <Section title="3. Who sees it">
          <p>
            Only hospital staff whose job needs it (each role sees only its own modules), the
            doctors you are referred to if you agree, and service providers who host our systems
            under contract. We do not sell your data.
          </p>
        </Section>

        <Section title="4. How long we keep it">
          <p>
            Medical and billing records are kept for as long as Indian law requires [legal review:
            confirm periods, e.g. IPD records at least 3 years under the Indian Medical Council
            Regulations, longer for medico-legal cases and tax records]. Optional contact and
            marketing data is removed when you withdraw consent or ask us to erase it.
          </p>
        </Section>

        <Section title="5. Your rights">
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <strong>Access</strong> — download a copy of your data from the patient portal (
              <em>Your data &amp; privacy</em>), or ask at the front desk.
            </li>
            <li>
              <strong>Correction</strong> and <strong>erasure</strong> — send a request from the
              portal or at the front desk. Records the law requires us to keep cannot be erased; we
              will tell you what was removed and what was kept.
            </li>
            <li>
              <strong>Withdraw consent</strong> — at any time from the portal, as easily as you gave
              it. Withdrawal does not undo processing already done.
            </li>
            <li>
              <strong>Nominate</strong> someone to act for you if you are unable to [legal review:
              process to be defined].
            </li>
            <li>
              <strong>Complain</strong> — to our Grievance Officer first, then to the Data
              Protection Board of India.
            </li>
          </ul>
        </Section>

        <Section title="6. Grievance officer">
          <p>
            [Name], Bhagwati Hospital, [address], Daltonganj, Jharkhand · [email] · [phone]. We aim
            to reply within [legal review: confirm timeline].
          </p>
        </Section>

        <Section title="7. Children">
          <p>
            For patients under 18, a parent or lawful guardian gives consent on their behalf [legal
            review: verifiable parental consent process].
          </p>
        </Section>
      </main>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="neo space-y-3 p-5 text-sm leading-relaxed">
      <h2 className="font-display text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}
