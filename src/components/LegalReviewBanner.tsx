import { AlertTriangle } from "lucide-react";

/** DPDP-1: marks draft legal text until counsel signs it off. */
export function LegalReviewBanner({ className = "" }: { className?: string }) {
  return (
    <p
      role="note"
      aria-label="Needs legal review"
      className={`flex items-start gap-2 rounded-lg border border-amber-400/70 bg-amber-50 px-3 py-2 text-xs text-amber-900 ${className}`}
    >
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
      <span>
        <strong>Draft — needs legal review.</strong> This privacy wording is a starting point and
        has not yet been approved by the hospital&apos;s legal adviser.
      </span>
    </p>
  );
}
