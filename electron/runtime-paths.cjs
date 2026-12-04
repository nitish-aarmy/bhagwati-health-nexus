const fs = require("fs");
const net = require("net");
const path = require("path");

function isPortAvailable(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, host);
  });
}

async function getAvailablePort(startPort = 4173, host = "127.0.0.1", maxAttempts = 20) {
  for (let port = startPort; port < startPort + maxAttempts; port += 1) {
    if (await isPortAvailable(port, host)) return port;
  }
  return startPort;
}

function resolveAppRuntimeRoot({
  appIsPackaged = false,
  projectRoot = path.join(__dirname, ".."),
  resourcesPath = process.resourcesPath || "",
  fsImpl = fs,
} = {}) {
  const devCandidates = [
    path.join(projectRoot, "src"),
    path.join(projectRoot, "node_modules"),
    projectRoot,
  ];

  // Prefer the actual app root over nested src/node_modules directories so packaged
  // asset requests like /src/main.tsx resolve against the correct filesystem base.
  const packagedCandidates = [
    path.join(resourcesPath, "app"),
    path.join(resourcesPath, "app.asar.unpacked"),
    path.join(resourcesPath, "app.asar"),
    path.join(resourcesPath, "app", "src"),
    path.join(resourcesPath, "app", "node_modules"),
    path.join(resourcesPath, "app.asar.unpacked", "src"),
    path.join(resourcesPath, "app.asar.unpacked", "node_modules"),
    path.join(resourcesPath, "app.asar", "src"),
    path.join(resourcesPath, "app.asar", "node_modules"),
  ];

  const candidates = appIsPackaged ? packagedCandidates : [...devCandidates, ...packagedCandidates];

  for (const candidate of candidates) {
    if (fsImpl.existsSync(candidate)) {
      return candidate;
    }
  }

  return appIsPackaged ? path.join(resourcesPath, "app.asar") || projectRoot : projectRoot;
}

function hasBuiltRuntimeOutput({
  appIsPackaged = false,
  projectRoot = path.join(__dirname, ".."),
  resourcesPath = process.resourcesPath || "",
  fsImpl = fs,
} = {}) {
  const devCandidates = [
    path.join(projectRoot, "dist-electron"),
    path.join(projectRoot, ".output"),
    projectRoot,
  ];

  const packagedCandidates = [
    path.join(resourcesPath, "app", "dist-electron"),
    path.join(resourcesPath, "app", ".output"),
    path.join(resourcesPath, "app"),
    path.join(resourcesPath, "app.asar.unpacked", "dist-electron"),
    path.join(resourcesPath, "app.asar.unpacked", ".output"),
    path.join(resourcesPath, "app.asar.unpacked"),
    path.join(resourcesPath, "app.asar", "dist-electron"),
    path.join(resourcesPath, "app.asar", ".output"),
    path.join(resourcesPath, "app.asar"),
  ];

  const candidates = appIsPackaged ? packagedCandidates : [...devCandidates, ...packagedCandidates];

  for (const candidate of candidates) {
    const serverEntry = path.join(candidate, "server", "index.mjs");
    const publicDir = path.join(candidate, "public");
    const packageJson = path.join(candidate, "package.json");

    if (
      fsImpl.existsSync(serverEntry) ||
      fsImpl.existsSync(publicDir) ||
      fsImpl.existsSync(packageJson)
    ) {
      return true;
    }
  }

  return false;
}

function resolveAppOutputRoot({
  appIsPackaged = false,
  projectRoot = path.join(__dirname, ".."),
  resourcesPath = process.resourcesPath || "",
  fsImpl = fs,
} = {}) {
  const devCandidates = [
    path.join(projectRoot, "dist-electron"),
    path.join(projectRoot, ".output"),
    projectRoot,
  ];

  const packagedCandidates = [
    path.join(resourcesPath, "app", "dist-electron"),
    path.join(resourcesPath, "app", ".output"),
    path.join(resourcesPath, "app"),
    path.join(resourcesPath, "app.asar.unpacked", "dist-electron"),
    path.join(resourcesPath, "app.asar.unpacked", ".output"),
    path.join(resourcesPath, "app.asar.unpacked"),
    path.join(resourcesPath, "app.asar", "dist-electron"),
    path.join(resourcesPath, "app.asar", ".output"),
    path.join(resourcesPath, "app.asar"),
  ];

  const candidates = appIsPackaged ? packagedCandidates : [...devCandidates, ...packagedCandidates];

  for (const candidate of candidates) {
    const serverEntry = path.join(candidate, "server", "index.mjs");
    const publicDir = path.join(candidate, "public");
    const packageJson = path.join(candidate, "package.json");

    if (
      fsImpl.existsSync(serverEntry) ||
      fsImpl.existsSync(publicDir) ||
      fsImpl.existsSync(packageJson)
    ) {
      return candidate;
    }
  }

  return appIsPackaged ? path.join(resourcesPath, "app.asar") || projectRoot : projectRoot;
}

module.exports = {
  resolveAppRuntimeRoot,
  resolveAppOutputRoot,
  getAvailablePort,
  hasBuiltRuntimeOutput,
};
