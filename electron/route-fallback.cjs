const fs = require("fs");
const path = require("path");

function isFilesystemAssetRequest(pathname = "/", isPackaged = false) {
  if (!pathname || pathname === "") {
    return false;
  }

  if (pathname.startsWith("/api") || pathname.startsWith("/_")) {
    return false;
  }

  if (pathname.includes("..")) {
    return false;
  }

  const isSourceModuleRequest =
    pathname.startsWith("/@") ||
    pathname.startsWith("/src/") ||
    pathname.startsWith("/node_modules/");

  if (isPackaged && isSourceModuleRequest) {
    return false;
  }

  if (
    isSourceModuleRequest ||
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/public/") ||
    pathname.startsWith("/favicon")
  ) {
    return true;
  }

  const hasFileExtension = /\.[a-z0-9]+$/i.test(pathname);
  return hasFileExtension;
}

function shouldServeSpaIndex(pathname = "/", isPackaged = false) {
  if (!pathname || pathname === "") {
    return true;
  }

  if (pathname.startsWith("/api") || pathname.startsWith("/_")) {
    return false;
  }

  const isStaleSourceRequest =
    isPackaged &&
    (pathname.startsWith("/@") ||
      pathname.startsWith("/src/") ||
      pathname.startsWith("/node_modules/"));

  if (isStaleSourceRequest || isFilesystemAssetRequest(pathname, isPackaged)) {
    return false;
  }

  return true;
}

function resolveAssetRoot(assetRoot = "") {
  const seen = new Set();
  const candidates = [];

  const pushCandidate = (candidate) => {
    if (!candidate) {
      return;
    }

    const normalized = path.resolve(candidate);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      candidates.push(normalized);
    }
  };

  const maybeAddRootVariants = (root) => {
    if (!root) {
      return;
    }

    pushCandidate(root);
    pushCandidate(path.join(root, "assets"));
    pushCandidate(path.join(root, "public"));
    pushCandidate(path.join(root, "public", "assets"));
    pushCandidate(path.join(root, "dist-electron"));
    pushCandidate(path.join(root, "dist-electron", "public"));
    pushCandidate(path.join(root, "dist-electron", "public", "assets"));
    pushCandidate(path.join(root, ".output"));
    pushCandidate(path.join(root, ".output", "public"));
    pushCandidate(path.join(root, ".output", "public", "assets"));

    const parent = path.dirname(root);
    if (parent && parent !== root) {
      pushCandidate(path.join(parent, "public"));
      pushCandidate(path.join(parent, "public", "assets"));
      pushCandidate(path.join(parent, "dist-electron"));
      pushCandidate(path.join(parent, "dist-electron", "public"));
      pushCandidate(path.join(parent, "dist-electron", "public", "assets"));
      pushCandidate(path.join(parent, ".output"));
      pushCandidate(path.join(parent, ".output", "public"));
      pushCandidate(path.join(parent, ".output", "public", "assets"));
    }
  };

  maybeAddRootVariants(assetRoot);

  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) {
      continue;
    }

    let assetDir = candidate;
    if (fs.statSync(candidate).isDirectory()) {
      const entries = fs.readdirSync(candidate, { withFileTypes: true });
      const containsAssets = entries.some(
        (entry) => entry.isDirectory() && entry.name === "assets",
      );
      assetDir = containsAssets ? path.join(candidate, "assets") : candidate;
    }

    if (!fs.existsSync(assetDir)) {
      continue;
    }

    const assetEntries = fs.readdirSync(assetDir, { withFileTypes: true });
    const hasBundleAssets = assetEntries.some((entry) => {
      if (entry.name.startsWith(".")) {
        return false;
      }
      return /\.(js|css)$/i.test(entry.name);
    });

    if (hasBundleAssets) {
      return assetDir;
    }
  }

  return assetRoot || "";
}

function normalizeBuiltHtmlTemplate(html = "", assetRoot = "", isPackaged = false) {
  if (!html || !isPackaged) {
    return html;
  }

  const resolvedAssetRoot = resolveAssetRoot(assetRoot);
  if (!resolvedAssetRoot || !fs.existsSync(resolvedAssetRoot)) {
    return html;
  }

  const files = fs.readdirSync(resolvedAssetRoot).filter((entry) => !entry.startsWith("."));
  const cssFiles = files.filter((file) => file.endsWith(".css")).sort();
  const jsFiles = files.filter((file) => file.endsWith(".js") && !file.endsWith(".map")).sort();
  const entryFile = jsFiles.find((file) => /^index[-.]/.test(file)) || jsFiles[0];

  if (!entryFile) {
    return html;
  }

  const cssMarkup = cssFiles
    .map((file) => `    <link rel="stylesheet" href="/assets/${file}" />`)
    .join("\n");
  const scriptMarkup = `    <script type="module" src="/assets/${entryFile}"></script>`;

  const staleScriptPatterns = [
    /<script\b[^>]*src=["']\/(?:src|@)[^"']+["'][^>]*><\/script>/i,
    /<script\b[^>]*src=["']\/(?:src|@)[^"']+["'][^>]*\/>/i,
    /<script\b[^>]*src=["']\/(?:src|@)[^"']+["'][^>]*>/i,
  ];

  let normalizedHtml = html;

  for (const pattern of staleScriptPatterns) {
    if (pattern.test(normalizedHtml)) {
      normalizedHtml = normalizedHtml.replace(pattern, scriptMarkup);
    }
  }

  const staleLinkPattern = /<link\b[^>]*href=["']\/@tanstack-start\/styles\.css[^"']*["'][^>]*>/i;
  if (staleLinkPattern.test(normalizedHtml)) {
    normalizedHtml = normalizedHtml.replace(staleLinkPattern, "");
  }

  if (!normalizedHtml.includes("/assets/")) {
    normalizedHtml = normalizedHtml.replace(/<body[^>]*>/i, (match) => `${match}\n${scriptMarkup}`);
  }

  if (!normalizedHtml.includes("/assets/") && cssFiles.length > 0) {
    normalizedHtml = normalizedHtml.replace(/<body[^>]*>/i, (match) => `${match}\n${cssMarkup}`);
  }

  return normalizedHtml
    .replace(
      /<script\b[^>]*type=["']module["'][^>]*src=["']\/assets\/[^"']+["'][^>]*><\/script>/i,
      scriptMarkup,
    )
    .replace(
      /<script\b[^>]*type=["']module["'][^>]*src=["']\/assets\/[^"']+["'][^>]*\/>/i,
      scriptMarkup,
    )
    .replace(/<script\b[^>]*src=["']\/assets\/[^"']+["'][^>]*>/i, scriptMarkup)
    .replace(
      /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']\/assets\/[^"']+["'][^>]*>/i,
      cssFiles.length > 0 ? cssMarkup.split("\n")[0] : "",
    );
}

function readPackagedHtmlShell(
  fallbackHtml = "",
  indexCandidates = [],
  assetRoot = "",
  isPackaged = false,
) {
  if (!isPackaged) {
    return fallbackHtml;
  }

  const candidateList = Array.isArray(indexCandidates) ? indexCandidates.filter(Boolean) : [];

  for (const candidatePath of candidateList) {
    if (!candidatePath || !fs.existsSync(candidatePath)) {
      continue;
    }

    try {
      const fileContents = fs.readFileSync(candidatePath, "utf-8");
      return normalizeBuiltHtmlTemplate(
        fileContents,
        assetRoot || path.dirname(candidatePath),
        true,
      );
    } catch (error) {
      if (error && error.code !== "ENOENT") {
        throw error;
      }
    }
  }

  return normalizeBuiltHtmlTemplate(fallbackHtml, assetRoot, true);
}

module.exports = {
  isFilesystemAssetRequest,
  shouldServeSpaIndex,
  normalizeBuiltHtmlTemplate,
  readPackagedHtmlShell,
};
