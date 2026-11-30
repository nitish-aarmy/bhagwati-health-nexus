/**
 * Strict Indian mobile normaliser. Mirrors SQL `public.normalize_in_mobile()`.
 * Returns 10 digits starting 6–9, or null. Never returns an empty string, so a
 * digit-less input can never become a match-everything pattern.
 */
export function normalizeIndianMobile(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let digits = input.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

/** Login alias used for mobile-only patient accounts (never receives email). */
export function mobileAliasEmail(mobile: string): string {
  return `m${mobile}@patient.local`;
}

export function isMobileAliasEmail(email: string | null | undefined): boolean {
  return typeof email === "string" && /^m\d{10}@patient\.local$/i.test(email.trim());
}
