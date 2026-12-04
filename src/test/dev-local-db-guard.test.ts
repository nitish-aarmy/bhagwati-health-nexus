import { describe, expect, it } from "vitest";

import { devAllowedHosts, isTrustedLocalDbRequest } from "@/lib/dev-local-db-guard";

const ok = {
  remoteAddress: "127.0.0.1",
  host: "127.0.0.1:4173",
  origin: "http://127.0.0.1:4173",
  marker: "1",
};

describe("SEC-4 /api/local-db guard", () => {
  it("allows the developer's own browser on this machine", () => {
    expect(isTrustedLocalDbRequest(ok)).toBe(true);
    expect(isTrustedLocalDbRequest({ ...ok, host: "localhost:4173", origin: undefined })).toBe(
      true,
    );
    expect(
      isTrustedLocalDbRequest({
        ...ok,
        remoteAddress: "::1",
        host: "[::1]:4173",
        origin: "http://[::1]:4173",
      }),
    ).toBe(true);
  });

  it("rejects LAN clients", () => {
    expect(isTrustedLocalDbRequest({ ...ok, remoteAddress: "192.168.1.20" })).toBe(false);
    expect(isTrustedLocalDbRequest({ ...ok, remoteAddress: undefined })).toBe(false);
  });

  it("rejects tunnels and DNS rebinding (loopback peer, foreign Host)", () => {
    expect(isTrustedLocalDbRequest({ ...ok, host: "abc.loca.lt" })).toBe(false);
    expect(isTrustedLocalDbRequest({ ...ok, host: "evil.example.com:4173" })).toBe(false);
    expect(isTrustedLocalDbRequest({ ...ok, host: undefined })).toBe(false);
  });

  it("rejects cross-site requests", () => {
    expect(isTrustedLocalDbRequest({ ...ok, origin: "https://evil.example.com" })).toBe(false);
    expect(isTrustedLocalDbRequest({ ...ok, origin: "null" })).toBe(false);
    expect(isTrustedLocalDbRequest({ ...ok, marker: undefined })).toBe(false);
  });

  it("allows no extra dev hosts unless configured", () => {
    expect(devAllowedHosts({})).toEqual([]);
    expect(devAllowedHosts({ BHN_DEV_ALLOWED_HOSTS: " a.example.com, ,b.example.com" })).toEqual([
      "a.example.com",
      "b.example.com",
    ]);
  });
});
