import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const candidates = [
  path.join(projectRoot, ".output"),
  path.join(projectRoot, "dist-electron"),
  projectRoot,
];

const outputRoot =
  candidates.find(
    (candidate) =>
      existsSync(path.join(candidate, "server", "index.mjs")) ||
      existsSync(path.join(candidate, "public")),
  ) || path.join(projectRoot, ".output");

const serverModulePath = path.join(outputRoot, "server", "index.mjs");
const publicRoot = existsSync(path.join(outputRoot, "public"))
  ? path.join(outputRoot, "public")
  : path.join(outputRoot, ".output", "public");

const port = Number(process.env.PORT || "4173");
const host = process.env.HOST || "0.0.0.0";

async function serveAsset(request) {
  if (request.method !== "GET" && request.method !== "HEAD") return null;

  const pathname = new URL(request.url || "/", "http://127.0.0.1").pathname;
  if (pathname.includes("..")) return null;
  if (pathname.startsWith("/src/") || pathname.startsWith("/@")) return null;

  if (pathname === "/" || pathname === "/index.html") {
    const indexPath = path.join(publicRoot, "index.html");
    try {
      const html = await fs.readFile(indexPath);
      return new Response(html, {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-cache",
        },
      });
    } catch {
      // fall through to the Nitro app fetch for prerendered route handling
    }
  }

  const relativePath = pathname.replace(/^\/+/, "");
  const candidatePath = path.resolve(publicRoot, relativePath);
  const safeBase = path.resolve(publicRoot);

  if (!candidatePath.startsWith(safeBase) || candidatePath === safeBase) {
    return null;
  }

  try {
    const asset = await fs.readFile(candidatePath);
    const contentType =
      {
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".ico": "image/x-icon",
        ".woff": "font/woff",
        ".woff2": "font/woff2",
      }[path.extname(candidatePath).toLowerCase()] || "application/octet-stream";

    return new Response(asset, {
      status: 200,
      headers: {
        "content-type": contentType,
        "cache-control": "no-cache",
      },
    });
  } catch {
    return null;
  }
}

const serverModule = await import(pathToFileURL(serverModulePath).href);
const fetcher =
  serverModule.default?.fetch?.bind(serverModule.default) ||
  serverModule.fetch?.bind(serverModule) ||
  (() => new Response("Built app server unavailable", { status: 500 }));

const server = http.createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url || "/", "http://127.0.0.1").pathname;
    const assetResponse = await serveAsset(request);
    if (assetResponse) {
      response.writeHead(assetResponse.status, Object.fromEntries(assetResponse.headers));
      response.end(Buffer.from(await assetResponse.arrayBuffer()));
      return;
    }

    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (value) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }

    const bodyChunks = [];
    for await (const chunk of request) bodyChunks.push(chunk);
    const body = bodyChunks.length > 0 ? Buffer.concat(bodyChunks) : undefined;

    const webRequest = new Request(`http://${request.headers.host || "127.0.0.1"}${request.url}`, {
      method: request.method,
      headers,
      body: request.method === "GET" || request.method === "HEAD" ? undefined : body,
    });

    let webResponse = await fetcher(
      webRequest,
      {
        ASSETS: {
          async fetch(req) {
            const assetResponse = await serveAsset(req);
            if (assetResponse) return assetResponse;
            return new Response(null, { status: 404 });
          },
        },
      },
      {
        waitUntil() {},
      },
    );

    if (webResponse.status === 404 && (pathname === "/" || pathname === "/index.html")) {
      const indexPath = path.join(publicRoot, "index.html");
      try {
        const html = await fs.readFile(indexPath);
        webResponse = new Response(html, {
          status: 200,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-cache",
          },
        });
      } catch {
        // keep the original 404 if there is no HTML shell to serve
      }
    }

    response.writeHead(webResponse.status, Object.fromEntries(webResponse.headers));
    response.end(Buffer.from(await webResponse.arrayBuffer()));
  } catch (error) {
    console.error("[serve-built] failed to serve request:", error);
    response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    response.end("Application server failed to start.");
  }
});

server.listen(port, host, () => {
  console.log(
    `Bhagwati Health Nexus is running at http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${port}/`,
  );
  if (host === "0.0.0.0") {
    console.log(`Network host: http://<your-ip>:${port}/`);
  }
});
