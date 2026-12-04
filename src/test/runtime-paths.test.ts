import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import net from "node:net";
import path from "node:path";

import { isDesktopElectronRuntime } from "../bootstrap";

import {
  getAvailablePort,
  hasBuiltRuntimeOutput,
  resolveAppOutputRoot,
  resolveAppRuntimeRoot,
} from "../../electron/runtime-paths.cjs";

describe("electron packaged runtime path resolution", () => {
  it("prefers the unpacked app output when the packaged install uses the resources/app layout", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bhagwati-health-nexus-"));
    const resourcesRoot = path.join(tempRoot, "resources");
    const appRoot = path.join(resourcesRoot, "app");
    const appAsarUnpackedRoot = path.join(resourcesRoot, "app.asar.unpacked");
    const appAsarRoot = path.join(resourcesRoot, "app.asar");
    const distRoot = path.join(appRoot, "dist-electron");

    fs.mkdirSync(path.join(distRoot, "server"), { recursive: true });
    fs.mkdirSync(path.join(appRoot, "public"), { recursive: true });
    fs.mkdirSync(path.join(appAsarUnpackedRoot, "dist-electron", "server"), { recursive: true });
    fs.mkdirSync(path.join(appAsarRoot, "dist-electron", "server"), { recursive: true });

    const resolved = resolveAppOutputRoot({
      appIsPackaged: true,
      projectRoot: tempRoot,
      resourcesPath: resourcesRoot,
      fsImpl: fs,
    });

    expect(resolved).toBe(appRoot);
  });

  it("locates the packaged app root when the install includes an unpacked source tree", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bhagwati-health-nexus-source-"));
    const resourcesRoot = path.join(tempRoot, "resources");
    const appAsarRoot = path.join(resourcesRoot, "app.asar");
    const appAsarUnpackedRoot = path.join(resourcesRoot, "app.asar.unpacked");

    fs.mkdirSync(path.join(appAsarUnpackedRoot, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(appAsarUnpackedRoot, "src", "main.tsx"),
      "export default true;",
      "utf8",
    );
    fs.mkdirSync(path.join(appAsarRoot, "src"), { recursive: true });
    fs.writeFileSync(path.join(appAsarRoot, "src", "main.tsx"), "export default true;", "utf8");

    const resolved = resolveAppRuntimeRoot({
      appIsPackaged: true,
      projectRoot: tempRoot,
      resourcesPath: resourcesRoot,
      fsImpl: fs,
    });

    expect(resolved).toBe(appAsarUnpackedRoot);
  });

  it("loads Electron runtime hooks required by the packaged app shell", () => {
    const mainEntry = fs.readFileSync(path.resolve(__dirname, "../../electron/main.cjs"), "utf8");

    // Quote-agnostic: Prettier may switch ' to ".
    expect(mainEntry).toMatch(
      /const \{ app, BrowserWindow(, shell)? \} = require\(["']electron["']\)/,
    );
    expect(mainEntry).toMatch(/const http = require\(["']http["']\)/);
  });

  it("keeps the Electron 45 renderer hardening in place", () => {
    const mainEntry = fs.readFileSync(path.resolve(__dirname, "../../electron/main.cjs"), "utf8");

    expect(mainEntry).toMatch(/sandbox: true/);
    expect(mainEntry).toMatch(/nodeIntegration: false/);
    expect(mainEntry).toMatch(/setWindowOpenHandler/);
    expect(mainEntry).toMatch(/will-navigate/);
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../package.json"), "utf8"));
    const major = Number(
      String(pkg.devDependencies.electron)
        .replace(/^[^0-9]*/, "")
        .split(".")[0],
    );
    expect(major).toBeGreaterThanOrEqual(45);
  });

  it("prefers the packaged Nitro runtime before the dev Vite runtime for installed builds", () => {
    const mainEntry = fs.readFileSync(path.resolve(__dirname, "../../electron/main.cjs"), "utf8");

    expect(mainEntry).toMatch(
      /const forceDevRuntime = process\.argv\.includes\(["']--dev-runtime["']\)/,
    );
    expect(mainEntry).toContain("const shouldUseBuiltRuntime = hasBuiltServer && !forceDevRuntime");
    expect(mainEntry).toContain("if (shouldUseBuiltRuntime)");
  });

  it("detects bundled desktop output even when Electron was launched from an unpacked portable build", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bhagwati-health-nexus-portable-"));
    const resourcesRoot = path.join(tempRoot, "resources");
    const appRoot = path.join(resourcesRoot, "app");
    const distRoot = path.join(appRoot, "dist-electron");

    fs.mkdirSync(path.join(distRoot, "server"), { recursive: true });
    fs.writeFileSync(
      path.join(distRoot, "server", "index.mjs"),
      "export default { fetch() {} };",
      "utf8",
    );

    expect(
      hasBuiltRuntimeOutput({
        appIsPackaged: false,
        projectRoot: tempRoot,
        resourcesPath: resourcesRoot,
        fsImpl: fs,
      }),
    ).toBe(true);
  });

  it("handles HTML routes through the Nitro fetch handler before falling back to the template shell", () => {
    const mainEntry = fs.readFileSync(path.resolve(__dirname, "../../electron/main.cjs"), "utf8");

    expect(mainEntry).toContain("const webResponse = await fetchHandler(");
    expect(mainEntry).toContain("if (shouldServeSpaIndex(pathname, app.isPackaged))");
    expect(mainEntry.indexOf("const webResponse = await fetchHandler(")).toBeLessThan(
      mainEntry.indexOf("if (shouldServeSpaIndex(pathname, app.isPackaged))"),
    );
  });

  it("detects Electron from the desktop user agent", () => {
    const originalUserAgent = navigator.userAgent;
    const originalTsrState = (globalThis as typeof globalThis & { $_TSR?: unknown }).$_TSR;
    const originalElectronFlag = (
      window as typeof window & { electron?: { isDesktop?: boolean } | undefined }
    ).electron;

    Object.defineProperty(window.navigator, "userAgent", {
      configurable: true,
      value:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) BhawwatiHealthNexus/1.0 Chrome/123.0.0.0 Electron/26.0.0 Safari/537.36",
    });
    (window as typeof window & { electron?: { isDesktop?: boolean } | undefined }).electron =
      undefined;

    try {
      expect(isDesktopElectronRuntime()).toBe(true);
    } finally {
      Object.defineProperty(window.navigator, "userAgent", {
        configurable: true,
        value: originalUserAgent,
      });
      (window as typeof window & { electron?: { isDesktop?: boolean } | undefined }).electron =
        originalElectronFlag;
      (globalThis as typeof globalThis & { $_TSR?: unknown }).$_TSR = originalTsrState;
    }
  });

  it("detects Electron from the preload flag when the user agent is generic", () => {
    const originalUserAgent = navigator.userAgent;
    const originalElectronFlag = (
      window as typeof window & { electron?: { isDesktop?: boolean } | undefined }
    ).electron;
    const originalTsrState = (globalThis as typeof globalThis & { $_TSR?: unknown }).$_TSR;

    Object.defineProperty(window.navigator, "userAgent", {
      configurable: true,
      value:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36",
    });
    (window as typeof window & { electron?: { isDesktop?: boolean } | undefined }).electron = {
      isDesktop: true,
    };
    (globalThis as typeof globalThis & { $_TSR?: unknown }).$_TSR = { version: 1 };

    try {
      expect(isDesktopElectronRuntime()).toBe(true);
    } finally {
      Object.defineProperty(window.navigator, "userAgent", {
        configurable: true,
        value: originalUserAgent,
      });
      (window as typeof window & { electron?: { isDesktop?: boolean } | undefined }).electron =
        originalElectronFlag;
      (globalThis as typeof globalThis & { $_TSR?: unknown }).$_TSR = originalTsrState;
    }
  });

  it("includes the source tree in the packaged app so module requests like /src/main.tsx resolve", () => {
    const packageJson = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "../../package.json"), "utf8"),
    );

    expect(packageJson.build.files).toContain("src/**/*");
    expect(packageJson.build.asar).toBe(true);
    expect(packageJson.build.asarUnpack).toEqual(
      expect.arrayContaining(["dist-electron/**/*", "public/**/*", "src/**/*", "index.html"]),
    );
  });

  it("chooses a free port when the default dev port is already in use", async () => {
    const server = await new Promise<{ instance: net.Server; port: number }>((resolve) => {
      const instance = net.createServer();
      instance.listen(0, "127.0.0.1", () => {
        const address = instance.address();
        resolve({ instance, port: typeof address === "object" && address ? address.port : 0 });
      });
    });

    const occupiedPort = server.port;

    try {
      const candidate = await getAvailablePort(occupiedPort);
      expect(candidate).not.toBe(occupiedPort);
      expect(candidate).toBeGreaterThanOrEqual(occupiedPort);
    } finally {
      await new Promise((resolve, reject) => {
        server.instance.close((error?: Error) => (error ? reject(error) : resolve(undefined)));
      });
    }
  });

  it("passes the Cloudflare waitUntil context shape expected by the Nitro fetch handler", async () => {
    const serverModulePath = path.resolve(__dirname, "../../dist-electron/server/index.mjs");
    const serverModule = await import(`file://${serverModulePath}`);
    const fetchHandler = serverModule.default.fetch.bind(serverModule.default);
    const response = await fetchHandler(
      new Request("http://127.0.0.1/"),
      {
        ASSETS: {
          async fetch() {
            return new Response("asset fallback", { status: 404 });
          },
        },
      },
      { waitUntil() {} },
    );

    expect(response.status).toBeGreaterThanOrEqual(200);
    expect(response.status).toBeLessThan(500);
  });
});
