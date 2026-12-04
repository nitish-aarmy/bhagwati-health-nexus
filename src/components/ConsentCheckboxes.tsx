import { CONSENT_PURPOSES, type ConsentPurpose } from "@/lib/dpdp";

/** Consent tick-boxes for registration forms. Field names: consent_<purpose>. */
export function ConsentCheckboxes({
  audience,
  enforceRequired = true,
  idPrefix = "",
}: {
  audience: "patient" | "front_desk";
  /** Front desk may register an emergency patient before consent is possible. */
  enforceRequired?: boolean;
  /** Keeps ids unique when several forms are on one page. */
  idPrefix?: string;
}) {
  return (
    <fieldset className="space-y-2 rounded-xl border border-border/70 p-3">
      <legend className="px-1 text-sm font-medium">Consent (DPDP Act)</legend>
      <p className="text-xs text-muted-foreground">
        {audience === "front_desk" ? "Show or read the " : "Please read our "}
        <a href="/privacy" target="_blank" rel="noreferrer" className="underline">
          privacy notice
        </a>
        {audience === "front_desk"
          ? " to the patient, then tick only what they agree to."
          : ". You can withdraw optional consents at any time from your portal."}
      </p>
      {CONSENT_PURPOSES.map((p) => (
        <div key={p.id} className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            id={`${idPrefix}consent_${p.id}`}
            name={`consent_${p.id}`}
            aria-describedby={`${idPrefix}consent_${p.id}_desc`}
            required={enforceRequired && p.required}
            className="mt-1 size-4 accent-primary"
          />
          <div>
            <label htmlFor={`${idPrefix}consent_${p.id}`} className="font-medium">
              {p.label}
            </label>
            <span className="text-xs text-muted-foreground">
              {p.required ? " (required)" : " (optional)"}
            </span>
            <span
              id={`${idPrefix}consent_${p.id}_desc`}
              className="block text-xs text-muted-foreground"
            >
              {p.description}
            </span>
          </div>
        </div>
      ))}
    </fieldset>
  );
}

/** Purposes ticked in a submitted form. */
// eslint-disable-next-line react-refresh/only-export-components
export function consentPurposesFromForm(form: FormData): ConsentPurpose[] {
  return CONSENT_PURPOSES.filter((p) => form.get(`consent_${p.id}`) === "on").map((p) => p.id);
}
