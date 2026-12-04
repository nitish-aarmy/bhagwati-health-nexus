const fs = require("fs/promises");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");
const { pathToFileURL } = require("url");
const { app, BrowserWindow, shell } = require("electron");
const {
  resolveAppOutputRoot,
  resolveAppRuntimeRoot,
  getAvailablePort,
  hasBuiltRuntimeOutput,
} = require("./runtime-paths.cjs");
const {
  isFilesystemAssetRequest,
  shouldServeSpaIndex,
  normalizeBuiltHtmlTemplate,
  readPackagedHtmlShell,
} = require("./route-fallback.cjs");

let viteProcess = null;
let localServer = null;
let mainWindow = null;

// The packaged renderer loads the app from http://127.0.0.1:<port>. Because
// localStorage (which backs the entire local database, auth session and saved
// drafts) is scoped per-origin INCLUDING the port, the server MUST listen on a
// stable, deterministic port across launches. A random port would make every
// restart look like a brand-new browser with empty storage — patients,
// discharge drafts and the sign-in session would all appear to "disappear".
const PREFERRED_SERVER_PORTS = [4173, 4174, 4175, 4176, 4177, 4178, 4179, 4180];

async function listenOnStablePort(server) {
  let lastError = null;
  for (const port of PREFERRED_SERVER_PORTS) {
    try {
      await new Promise((resolve, reject) => {
        const onError = (error) => {
          server.removeListener("listening", onListening);
          reject(error);
        };
        const onListening = () => {
          server.removeListener("error", onError);
          resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(port, "127.0.0.1");
      });
      const address = server.address();
      return typeof address === "object" && address ? address.port : port;
    } catch (error) {
      lastError = error;
      // Port busy (e.g. a previous instance still shutting down); try the next.
    }
  }
  throw lastError || new Error("Unable to bind a stable local port for Bhagwati Health Nexus.");
}

function resolveProjectSourceRoot() {
  const projectRoot = resolveAppRuntimeRoot({
    appIsPackaged: app.isPackaged,
    projectRoot: path.join(__dirname, ".."),
    resourcesPath: process.resourcesPath,
    fsImpl: require("fs"),
  });
  return path.join(projectRoot, "src");
}

function stopViteServer() {
  if (viteProcess && !viteProcess.killed) {
    viteProcess.kill("SIGTERM");
    viteProcess = null;
  }
}

async function startViteDevServer() {
  const projectRoot = resolveAppRuntimeRoot({
    appIsPackaged: app.isPackaged,
    projectRoot: path.join(__dirname, ".."),
    resourcesPath: process.resourcesPath,
    fsImpl: require("fs"),
  });
  const port = await getAvailablePort(4173);
  const localVitePath = path.join(
    projectRoot,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "vite.cmd" : "vite",
  );
  const useLocalBinary = require("fs").existsSync(localVitePath);

  return new Promise((resolve, reject) => {
    const spawnTarget = useLocalBinary
      ? localVitePath
      : process.platform === "win32"
        ? "npx.cmd"
        : "npx";
    const spawnArgs = useLocalBinary
      ? ["--host", "127.0.0.1", "--port", String(port)]
      : ["vite", "dev", "--host", "127.0.0.1", "--port", String(port)];

    const child = spawn(spawnTarget, spawnArgs, {
      cwd: projectRoot,
      env: {
        ...process.env,
        BROWSER: "none",
        FORCE_COLOR: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
      // Node 20.12+/22 (Electron 30+) refuse to spawn .cmd files without a
      // shell on Windows (CVE-2024-27980). Arguments here are fixed, not user input.
      shell: process.platform === "win32",
    });

    viteProcess = child;
    let settled = false;

    const finish = (callback, value) => {
      if (!settled) {
        settled = true;
        callback(value);
      }
    };

    const handleOutput = (chunk) => {
      const text = chunk.toString();
      process.stdout.write(`[vite] ${text}`);
      const match =
        text.match(/https?:\/\/127\.0\.0\.1:(\d+)/i) || text.match(/https?:\/\/localhost:(\d+)/i);
      if (match) {
        finish(resolve, Number(match[1]));
      }
    };

    child.stdout.on("data", handleOutput);
    child.stderr.on("data", handleOutput);

    child.on("error", (error) => {
      finish(reject, error);
    });

    child.on("exit", (code) => {
      if (!settled && code !== 0) {
        finish(reject, new Error(`Vite dev server exited with code ${code}`));
      }
    });
  });
}

async function startLocalServer() {
  const outputRoot = resolveAppOutputRoot({
    appIsPackaged: app.isPackaged,
    projectRoot: path.join(__dirname, ".."),
    resourcesPath: process.resourcesPath,
  });
  const appRuntimeRoot = resolveAppRuntimeRoot({
    appIsPackaged: app.isPackaged,
    projectRoot: path.join(__dirname, ".."),
    resourcesPath: process.resourcesPath,
    fsImpl: require("fs"),
  });
  const serverModuleCandidates = [
    path.join(outputRoot, "server", "index.mjs"),
    path.join(outputRoot, "dist-electron", "server", "index.mjs"),
    path.join(outputRoot, ".output", "server", "index.mjs"),
    path.join(outputRoot, "..", "app.asar.unpacked", "dist-electron", "server", "index.mjs"),
    path.join(outputRoot, "..", "app.asar.unpacked", "server", "index.mjs"),
    path.join(outputRoot, "..", "app.asar", "dist-electron", "server", "index.mjs"),
  ].filter((candidate) => require("fs").existsSync(candidate));
  const serverModulePath = serverModuleCandidates[0];
  if (!serverModulePath) {
    throw new Error(`Unable to locate Nitro server bundle in packaged app output: ${outputRoot}`);
  }
  const serverModule = await import(pathToFileURL(serverModulePath).href);
  const fetchHandler = serverModule.default.fetch.bind(serverModule.default);
  const publicRootCandidates = [
    path.join(outputRoot, "public"),
    path.join(outputRoot, "..", "public"),
    path.join(outputRoot, ".output", "public"),
    path.join(outputRoot, "dist-electron", "public"),
    path.join(appRuntimeRoot, "public"),
    path.join(appRuntimeRoot, "dist-electron", "public"),
    path.join(appRuntimeRoot, ".output", "public"),
  ].filter((candidate) => require("fs").existsSync(candidate));
  const publicRoot =
    publicRootCandidates[0] ||
    path.join(outputRoot, "public") ||
    path.join(appRuntimeRoot, "public");

  async function serveAsset(request) {
    if (request.method !== "GET" && request.method !== "HEAD") return null;

    const pathname = new URL(request.url || "/", "http://127.0.0.1").pathname;
    if (pathname.includes("..")) return null;
    if (!isFilesystemAssetRequest(pathname, app.isPackaged)) return null;

    const candidateRoots = Array.from(
      new Set([
        publicRoot,
        path.join(outputRoot, "public"),
        outputRoot,
        appRuntimeRoot,
        path.join(appRuntimeRoot, "public"),
        path.join(appRuntimeRoot, "dist-electron"),
        path.join(appRuntimeRoot, ".output"),
        path.join(outputRoot, "dist-electron"),
      ]),
    );
    const assetCandidates = [];

    if (pathname !== "/") {
      const relativePath = pathname.replace(/^\/+/, "");
      for (const candidateRoot of candidateRoots) {
        const candidate = path.resolve(candidateRoot, relativePath);
        const safeBase = path.resolve(candidateRoot);
        if (candidate.startsWith(safeBase) && candidate !== safeBase) {
          assetCandidates.push(candidate);
        }
      }
    }

    for (const assetPath of assetCandidates) {
      try {
        const asset = await fs.readFile(assetPath);
        const extension = path.extname(assetPath).toLowerCase();
        const contentTypes = {
          ".css": "text/css; charset=utf-8",
          ".html": "text/html; charset=utf-8",
          ".js": "text/javascript; charset=utf-8",
          ".mjs": "text/javascript; charset=utf-8",
          ".ts": "text/javascript; charset=utf-8",
          ".tsx": "text/javascript; charset=utf-8",
          ".json": "application/json; charset=utf-8",
          ".map": "application/json; charset=utf-8",
          ".png": "image/png",
          ".svg": "image/svg+xml",
          ".woff": "font/woff",
          ".woff2": "font/woff2",
        };
        return new Response(asset, {
          status: 200,
          headers: {
            "content-type": contentTypes[extension] || "application/octet-stream",
            "cache-control": "no-cache",
          },
        });
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }

    return null;
  }

  const env = {
    ASSETS: {
      async fetch(request) {
        return serveAsset(request);
      },
    },
  };

  const server = http.createServer(async (request, response) => {
    try {
      const pathname = new URL(request.url || "/", "http://127.0.0.1").pathname;
      if (pathname !== "/" && pathname.includes("..")) {
        response.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
        response.end("Invalid asset request.");
        return;
      }

      const assetResponse = await serveAsset(request);
      if (assetResponse) {
        response.writeHead(assetResponse.status, Object.fromEntries(assetResponse.headers));
        response.end(Buffer.from(await assetResponse.arrayBuffer()));
        return;
      }

      const host = request.headers.host || "127.0.0.1";
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) {
        if (value) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
      }

      if (app.isPackaged && shouldServeSpaIndex(pathname, true)) {
        const indexCandidates = [
          path.join(outputRoot, "public", "index.html"),
          path.join(outputRoot, "..", "public", "index.html"),
          path.join(outputRoot, "dist-electron", "public", "index.html"),
          path.join(outputRoot, "public", "index.html"),
          path.join(appRuntimeRoot, "public", "index.html"),
          path.join(appRuntimeRoot, "dist-electron", "public", "index.html"),
          path.join(outputRoot, "index.html"),
          path.join(outputRoot, "..", "index.html"),
          path.join(appRuntimeRoot, "index.html"),
        ];

        const packagedShell = readPackagedHtmlShell("", indexCandidates, publicRoot, true);
        if (packagedShell) {
          response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          response.end(Buffer.from(packagedShell, "utf-8"));
          return;
        }
      }

      const webResponse = await fetchHandler(
        new Request(`http://${host}${request.url}`, {
          method: request.method,
          headers,
          body: request.method === "GET" || request.method === "HEAD" ? undefined : body,
        }),
        env,
        {
          waitUntil() {},
        },
      );

      if (webResponse.status < 400) {
        console.log(`[server] ${request.method} ${request.url} -> ${webResponse.status}`);
        const contentType = webResponse.headers.get("content-type") || "";
        const rawText = await webResponse.text();
        const finalBody = contentType.includes("text/html")
          ? normalizeBuiltHtmlTemplate(rawText, publicRoot, app.isPackaged)
          : rawText;

        response.writeHead(webResponse.status, Object.fromEntries(webResponse.headers));
        response.end(Buffer.from(finalBody, "utf-8"));
        return;
      }

      if (shouldServeSpaIndex(pathname, app.isPackaged)) {
        const indexCandidates = app.isPackaged
          ? [
              path.join(outputRoot, "public", "index.html"),
              path.join(outputRoot, "..", "public", "index.html"),
              path.join(outputRoot, "dist-electron", "public", "index.html"),
              path.join(appRuntimeRoot, "public", "index.html"),
            ]
          : [
              path.join(appRuntimeRoot, "index.html"),
              path.join(appRuntimeRoot, "public", "index.html"),
              path.join(outputRoot, "index.html"),
              path.join(outputRoot, "..", "index.html"),
              path.join(outputRoot, "public", "index.html"),
              path.join(outputRoot, "..", "public", "index.html"),
            ];

        for (const indexPath of indexCandidates) {
          try {
            const candidate = await fs.readFile(indexPath);
            const htmlText = normalizeBuiltHtmlTemplate(
              candidate.toString("utf-8"),
              publicRoot,
              app.isPackaged,
            );
            response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
            response.end(Buffer.from(htmlText, "utf-8"));
            return;
          } catch (error) {
            if (error && error.code !== "ENOENT") {
              throw error;
            }
          }
        }
      }

      console.log(`[server] ${request.method} ${request.url} -> ${webResponse.status}`);
      response.writeHead(webResponse.status, Object.fromEntries(webResponse.headers));
      response.end(Buffer.from(await webResponse.arrayBuffer()));
    } catch (error) {
      console.error(error);
      response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      response.end("Bhagwati Health Nexus could not start.");
    }
  });

  const boundPort = await listenOnStablePort(server);
  return { server, port: boundPort };
}

async function createWindow() {
  let url = "http://127.0.0.1:4173/";
  const outputRoot = resolveAppOutputRoot({
    appIsPackaged: app.isPackaged,
    projectRoot: path.join(__dirname, ".."),
    resourcesPath: process.resourcesPath,
  });
  const hasBuiltServer = hasBuiltRuntimeOutput({
    appIsPackaged: app.isPackaged,
    projectRoot: path.join(__dirname, ".."),
    resourcesPath: process.resourcesPath,
    fsImpl: require("fs"),
  });
  const packagedRuntimeRoot = resolveAppRuntimeRoot({
    appIsPackaged: true,
    projectRoot: path.join(__dirname, ".."),
    resourcesPath: process.resourcesPath,
    fsImpl: require("fs"),
  });
  const packagedRuntimeHasVite = packagedRuntimeRoot
    ? require("fs").existsSync(path.join(packagedRuntimeRoot, "node_modules", "vite"))
    : false;
  const forceDevRuntime = process.argv.includes("--dev-runtime");
  const shouldUseBuiltRuntime = hasBuiltServer && !forceDevRuntime;

  if (shouldUseBuiltRuntime) {
    if (!localServer) {
      localServer = await startLocalServer();
    }
    url = `http://127.0.0.1:${localServer.port}${process.argv.includes("--open-referrals") ? "/referrals" : "/"}`;
  } else {
    const port = await startViteDevServer();
    url = `http://127.0.0.1:${port}${process.argv.includes("--open-referrals") ? "/referrals" : "/"}`;
  }

  const gotTheLock = app.requestSingleInstanceLock();
  if (!gotTheLock) {
    app.quit();
    return;
  }

  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Electron 35+: console-message passes one details object.
  mainWindow.webContents.on("console-message", (details) => {
    console.log(`[renderer] ${details.message}`);
  });
  // Only the bundled app may load in this window; external links open in the
  // system browser, and pop-ups (except about:blank print windows) are refused.
  const appOrigin = new URL(url).origin;
  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (target === "about:blank" || target.startsWith(appOrigin)) return { action: "allow" };
    if (/^https?:\/\//i.test(target)) void shell.openExternal(target);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, target) => {
    if (!target.startsWith(appOrigin)) event.preventDefault();
  });
  mainWindow.webContents.on(
    "did-fail-load",
    (_event, errorCode, errorDescription, validatedURL) => {
      console.error(`[renderer] load failed ${errorCode}: ${errorDescription} (${validatedURL})`);
    },
  );
  mainWindow.webContents.on("did-finish-load", () => {
    console.log("[renderer] load finished");
  });
  mainWindow.on("closed", () => {
    if (localServer) {
      const closeTarget = localServer.server || localServer;
      if (closeTarget && typeof closeTarget.close === "function") {
        closeTarget.close();
      }
      localServer = null;
    }
    stopViteServer();
  });

  mainWindow.loadURL(url);
}

app
  .whenReady()
  .then(createWindow)
  .catch((error) => {
    console.error("Failed to start Bhagwati Health Nexus:", error);
    app.quit();
  });

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
