// SEC-6: password hashing for the offline/local engine.
//
// Offline mode keeps its user table in localStorage (and the dev/Electron disk
// mirror), so passwords must never be stored in clear text there. We use
// PBKDF2-HMAC-SHA256 from WebCrypto (built into browsers, Electron and Node 18+,
// no dependency) with a per-user random salt and OWASP's 2023 iteration count.
//
// Stored format: pbkdf2-sha256$<iterations>$<salt b64>$<hash b64>

export const PBKDF2_ITERATIONS = 600_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;
const PREFIX = "pbkdf2-sha256";

function subtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle) throw new Error("WebCrypto is unavailable; cannot hash passwords");
  return c.subtle;
}

function toB64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function fromB64(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await subtle().importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await subtle().deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    key,
    HASH_BITS,
  );
  return new Uint8Array(bits);
}

export function isPasswordHash(value: unknown): value is string {
  return (
    typeof value === "string" && value.startsWith(`${PREFIX}$`) && value.split("$").length === 4
  );
}

export async function hashPassword(
  password: string,
  iterations: number = PBKDF2_ITERATIONS,
): Promise<string> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(password, salt, iterations);
  return `${PREFIX}$${iterations}$${toB64(salt)}$${toB64(hash)}`;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!isPasswordHash(stored)) return false;
  const [, iterText, saltText, hashText] = stored.split("$");
  const iterations = Number(iterText);
  if (!Number.isInteger(iterations) || iterations < 1 || !saltText || !hashText) return false;
  try {
    const expected = fromB64(hashText);
    const actual = await derive(password, fromB64(saltText), iterations);
    return constantTimeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** Minimum rules for the first-run administrator password (offline mode). */
export function adminPasswordProblems(password: string): string[] {
  const problems: string[] = [];
  if (password.length < 12) problems.push("at least 12 characters");
  if (password.length > 72) problems.push("at most 72 characters");
  if (!/[a-z]/.test(password)) problems.push("a lowercase letter");
  if (!/[A-Z]/.test(password)) problems.push("an uppercase letter");
  if (!/[0-9]/.test(password)) problems.push("a digit");
  if (!/[^A-Za-z0-9]/.test(password)) problems.push("a symbol");
  return problems;
}

/** Passwords that older builds documented publicly; never acceptable. */
const KNOWN_DEFAULT_PASSWORDS = new Set(["Admin@12345", "Admin212345", "Patient@12345"]);

export function isKnownDefaultPassword(password: string): boolean {
  return KNOWN_DEFAULT_PASSWORDS.has(password);
}

/** Rules for a user-chosen or temporary password (staff and patients). */
export function newPasswordProblems(password: string): string[] {
  const problems: string[] = [];
  if (password.length < 10) problems.push("at least 10 characters");
  if (password.length > 72) problems.push("at most 72 characters");
  if (!/[A-Za-z]/.test(password)) problems.push("a letter");
  if (!/[0-9]/.test(password)) problems.push("a digit");
  if (isKnownDefaultPassword(password)) problems.push("to not be a published demo password");
  return problems;
}
