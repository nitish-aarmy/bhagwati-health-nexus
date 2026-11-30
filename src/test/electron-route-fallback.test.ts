import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  isFilesystemAssetRequest,
  shouldServeSpaIndex,
  normalizeBuiltHtmlTemplate,
  readPackagedHtmlShell,
} from "../../electron/route-fallback.cjs";
import { getMountTarget } from "../bootstrap";

describe("Electron SPA fallback", () => {
  it("serves the app shell for authenticated routes like /patients", () => {
    expect(shouldServeSpaIndex("/patients")).toBe(true);
    expect(shouldServeSpaIndex("/dashboard")).toBe(true);
  });

  it("does not hijack API or asset requests", () => {
    expect(shouldServeSpaIndex("/api/something")).toBe(false);
    expect(shouldServeSpaIndex("/assets/logo.png")).toBe(false);
    expect(shouldServeSpaIndex("/src/main.tsx")).toBe(false);
  });

  it("treats source and module file requests as filesystem assets in development", () => {
    expect(isFilesystemAssetRequest("/src/main.tsx")).toBe(true);
    expect(isFilesystemAssetRequest("/@vite/client")).toBe(true);
    expect(isFilesystemAssetRequest("/assets/logo.png")).toBe(true);
  });

  it("blocks stale source requests in the packaged app", () => {
    expect(isFilesystemAssetRequest("/src/main.tsx", true)).toBe(false);
    expect(isFilesystemAssetRequest("/@vite/client", true)).toBe(false);
    expect(shouldServeSpaIndex("/src/main.tsx", true)).toBe(false);
  });

  it("rewrites stale source-template HTML to the built asset bundle in packaged mode", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "bhagwati-html-"));
    fs.writeFileSync(path.join(tempDir, "styles.css"), "body { color: red; }");
    fs.writeFileSync(path.join(tempDir, "index-abc123.js"), 'console.log("app")');

    const html =
      '<!doctype html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>';
    const normalized = normalizeBuiltHtmlTemplate(html, tempDir, true);

    expect(normalized).toContain("/assets/index-abc123.js");
    expect(normalized).not.toContain("/src/main.tsx");
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("rewrites TanStack dev virtual-module HTML to the built asset bundle in packaged mode", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "bhagwati-html-virtual-"));
    fs.writeFileSync(path.join(tempDir, "styles.css"), "body { color: red; }");
    fs.writeFileSync(path.join(tempDir, "index-virtual123.js"), 'console.log("virtual app")');

    const html =
      '<!doctype html><html><head><link rel="stylesheet" href="/@tanstack-start/styles.css?routes=__root__%2C%2F" /></head><body><div id="root"></div><script type="module" src="/@id/virtual:tanstack-start-dev-client-entry"></script></body></html>';
    const normalized = normalizeBuiltHtmlTemplate(html, tempDir, true);

    expect(normalized).toContain("/assets/index-virtual123.js");
    expect(normalized).not.toContain("/@id/virtual:tanstack-start-dev-client-entry");
    expect(normalized).not.toContain("/@tanstack-start/styles.css");
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("finds built assets in nested packaged public output directories", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "bhagwati-html-nested-"));
    const publicDir = path.join(tempDir, "public");
    const assetsDir = path.join(publicDir, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(path.join(assetsDir, "styles.css"), "body { color: red; }");
    fs.writeFileSync(path.join(assetsDir, "index-xyz789.js"), 'console.log("nested app")');

    const html =
      '<!doctype html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>';
    const normalized = normalizeBuiltHtmlTemplate(html, tempDir, true);

    expect(normalized).toContain("/assets/index-xyz789.js");
    expect(normalized).not.toContain("/src/main.tsx");
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("finds packaged dist-electron public assets when the supplied root is the dist-electron directory", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "bhagwati-html-dist-"));
    const assetsDir = path.join(tempDir, "public", "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(path.join(assetsDir, "styles.css"), "body { color: red; }");
    fs.writeFileSync(path.join(assetsDir, "index-dist-456.js"), 'console.log("dist app")');

    const html =
      '<!doctype html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>';
    const normalized = normalizeBuiltHtmlTemplate(html, tempDir, true);

    expect(normalized).toContain("/assets/index-dist-456.js");
    expect(normalized).not.toContain("/src/main.tsx");
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("prefers the packaged app shell over stale SSR HTML when a built index is present", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "bhagwati-html-shell-"));
    const publicDir = path.join(tempDir, "public");
    const assetsDir = path.join(publicDir, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(path.join(assetsDir, "index-shell-123.js"), 'console.log("shell app")');
    fs.writeFileSync(
      path.join(publicDir, "index.html"),
      '<!doctype html><html><body><div id="root"></div><script type="module" src="/assets/index-shell-123.js"></script></body></html>',
    );

    const staleHtml =
      '<!doctype html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>';
    const packagedShell = readPackagedHtmlShell(
      staleHtml,
      [path.join(publicDir, "index.html")],
      publicDir,
      true,
    );

    expect(packagedShell).toContain("/assets/index-shell-123.js");
    expect(packagedShell).not.toContain("/src/main.tsx");
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("uses the desktop mount only in Electron and preserves Start hydration for the web", () => {
    const clientEntry = fs.readFileSync(path.resolve(__dirname, "../client.tsx"), "utf8");

    expect(clientEntry).toContain("if (isDesktopElectronRuntime())");
    expect(clientEntry).toContain("mountClientApp()");
    expect(clientEntry).toContain("hydrateRoot(");
    expect(clientEntry).toContain("<StartClient />");
  });

  it("mounts into the actual app element instead of the whole document", () => {
    const originalDocument = globalThis.document;
    const appRoot = { id: "root" } as HTMLElement;
    const body = { appendChild: () => undefined } as unknown as HTMLBodyElement;

    Object.defineProperty(globalThis, "document", {
      value: {
        body,
        getElementById: (id: string) => (id === "root" ? appRoot : null),
      },
      configurable: true,
    });

    expect(getMountTarget()).toBe(appRoot);

    Object.defineProperty(globalThis, "document", {
      value: originalDocument,
      configurable: true,
    });
  });
});
