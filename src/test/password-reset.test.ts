import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GENERIC_REQUEST_MESSAGE,
  INVALID_OTP_MESSAGE,
  fast2smsSender,
  handlePasswordReset,
  normalizeMobile,
  type PasswordResetDeps,
} from "../../supabase/functions/password-reset/handler.ts";
import {
  LOCAL_RESET_MESSAGE,
  confirmPasswordReset,
  requestPasswordResetOtp,
} from "@/lib/password-reset";

function deps(overrides: Partial<PasswordResetDeps> = {}) {
  const calls = { sms: [] as Array<[string, string]>, passwords: [] as Array<[string, string]> };
  const d: PasswordResetDeps = {
    smsConfigured: true,
    requestOtp: vi.fn(async (mobile: string) => (mobile === "9876543210" ? "482913" : null)),
    verifyOtp: vi.fn(async (_m: string, otp: string) => (otp === "482913" ? "user-1" : null)),
    setPassword: vi.fn(async (id: string, pw: string) => {
      calls.passwords.push([id, pw]);
    }),
    sendSms: vi.fn(async (mobile: string, message: string) => {
      calls.sms.push([mobile, message]);
    }),
    log: vi.fn(),
    ...overrides,
  };
  return { d, calls };
}

function post(body: unknown): Request {
  return new Request("https://fn.example.invalid/password-reset", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function read(res: Response) {
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe("password-reset edge function handler (SEC-2)", () => {
  it("normalizes Indian mobiles strictly", () => {
    expect(normalizeMobile("+91 98765 43210")).toBe("9876543210");
    expect(normalizeMobile("09876543210")).toBe("9876543210");
    expect(normalizeMobile("1234567890")).toBeNull();
    expect(normalizeMobile(42)).toBeNull();
  });

  it("sends the code only by SMS and never returns it", async () => {
    const { d, calls } = deps();
    const res = await read(
      await handlePasswordReset(post({ action: "request", mobile: "9876543210" }), d),
    );
    expect(res).toEqual({ status: 200, body: { ok: true, message: GENERIC_REQUEST_MESSAGE } });
    expect(JSON.stringify(res.body)).not.toContain("482913");
    expect(calls.sms).toEqual([
      ["9876543210", "Bhagwati Hospital OTP: 482913. Valid for 10 minutes."],
    ]);
  });

  it("answers identically for unknown numbers (no account enumeration)", async () => {
    const { d, calls } = deps();
    const res = await read(
      await handlePasswordReset(post({ action: "request", mobile: "9123456780" }), d),
    );
    expect(res).toEqual({ status: 200, body: { ok: true, message: GENERIC_REQUEST_MESSAGE } });
    expect(calls.sms).toEqual([]);
  });

  it("hides SMS provider failures from the caller but logs them", async () => {
    const { d } = deps({
      sendSms: vi.fn(async () => {
        throw new Error("DLT template rejected");
      }),
    });
    const res = await read(
      await handlePasswordReset(post({ action: "request", mobile: "9876543210" }), d),
    );
    expect(res.body).toEqual({ ok: true, message: GENERIC_REQUEST_MESSAGE });
    expect(d.log).toHaveBeenCalledWith(expect.stringContaining("DLT template rejected"));
  });

  it("refuses to issue codes when SMS is not configured (no demo OTP fallback)", async () => {
    const { d } = deps({ smsConfigured: false });
    const res = await read(
      await handlePasswordReset(post({ action: "request", mobile: "9876543210" }), d),
    );
    expect(res.status).toBe(503);
    expect(d.requestOtp).not.toHaveBeenCalled();
  });

  it("resets the password only with a valid code", async () => {
    const { d, calls } = deps();
    const bad = await read(
      await handlePasswordReset(
        post({ action: "confirm", mobile: "9876543210", otp: "000000", newPassword: "newpass123" }),
        d,
      ),
    );
    expect(bad).toEqual({ status: 400, body: { ok: false, error: INVALID_OTP_MESSAGE } });
    expect(calls.passwords).toEqual([]);

    const good = await read(
      await handlePasswordReset(
        post({ action: "confirm", mobile: "9876543210", otp: "482913", newPassword: "newpass123" }),
        d,
      ),
    );
    expect(good.status).toBe(200);
    expect(calls.passwords).toEqual([["user-1", "newpass123"]]);
  });

  it("validates input before touching the database", async () => {
    const { d } = deps();
    expect(
      (
        await handlePasswordReset(
          post({
            action: "confirm",
            mobile: "9876543210",
            otp: "48291",
            newPassword: "newpass123",
          }),
          d,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await handlePasswordReset(
          post({ action: "confirm", mobile: "9876543210", otp: "482913", newPassword: "short" }),
          d,
        )
      ).status,
    ).toBe(400);
    expect(
      (await handlePasswordReset(post({ action: "request", mobile: "12345" }), d)).status,
    ).toBe(400);
    expect(
      (await handlePasswordReset(post({ action: "nope", mobile: "9876543210" }), d)).status,
    ).toBe(400);
    expect(
      (await handlePasswordReset(new Request("https://x.invalid", { method: "GET" }), d)).status,
    ).toBe(405);
    expect(d.verifyOtp).not.toHaveBeenCalled();
  });

  it("Fast2SMS sender throws on provider errors", async () => {
    const fetchOk = vi.fn(
      async () => new Response(JSON.stringify({ return: true }), { status: 200 }),
    );
    await fast2smsSender("k", "BHHOSP", fetchOk as unknown as typeof fetch)("9876543210", "hi");
    expect(fetchOk).toHaveBeenCalledOnce();
    const fetchBad = vi.fn(
      async () =>
        new Response(JSON.stringify({ return: false, message: ["Invalid key"] }), { status: 200 }),
    );
    await expect(
      fast2smsSender("k", "BHHOSP", fetchBad as unknown as typeof fetch)("9876543210", "hi"),
    ).rejects.toThrow("Invalid key");
  });
});

describe("password-reset client (SEC-2)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("local/offline mode never creates a code in the browser", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    expect(await requestPasswordResetOtp("9876543210")).toEqual({
      ok: false,
      error: LOCAL_RESET_MESSAGE,
    });
    expect(
      await confirmPasswordReset({
        mobile: "9876543210",
        otp: "123456",
        newPassword: "newpass123",
      }),
    ).toEqual({
      ok: false,
      error: LOCAL_RESET_MESSAGE,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("bhagwati.local.db.v1") ?? "").not.toMatch(/"otp":"\d{6}"/);
  });

  it("rejects invalid mobiles before any call", async () => {
    expect((await requestPasswordResetOtp("12345")).ok).toBe(false);
  });
});
