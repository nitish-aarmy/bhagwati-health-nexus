// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import type { Plugin } from "vite";

import {
  LOCAL_DB_HEADER,
  LOCAL_DB_MAX_BYTES,
  devAllowedHosts,
  isTrustedLocalDbRequest,
} from "./src/lib/dev-local-db-guard.ts";

const LOCAL_DB_FILE = path.resolve(process.cwd(), ".data", "bhagwati-hospital-db.json");

const devHospitalServerPlugin = (): Plugin => ({
  name: "dev-hospital-server-routes",
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      // SEC-4: the local DB endpoint only answers this machine's own browser.
      if (req.url === "/api/local-db") {
        const header = req.headers[LOCAL_DB_HEADER];
        const trusted = isTrustedLocalDbRequest({
          remoteAddress: req.socket.remoteAddress,
          host: req.headers.host,
          origin: req.headers.origin,
          marker: Array.isArray(header) ? header[0] : header,
        });
        if (!trusted) {
          res.statusCode = 403;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ ok: false, error: "Forbidden" }));
          return;
        }
      }

      if (req.url === "/api/local-db" && req.method === "GET") {
        try {
          if (fs.existsSync(LOCAL_DB_FILE)) {
            const raw = fs.readFileSync(LOCAL_DB_FILE, "utf-8");
            res.statusCode = 200;
            res.setHeader("content-type", "application/json; charset=utf-8");
            res.end(raw);
            return;
          }
          res.statusCode = 404;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ ok: false, notFound: true }));
          return;
        } catch (error) {
          res.statusCode = 500;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      if (req.url === "/api/local-db" && req.method === "POST") {
        try {
          const rawBody = await new Promise<string>((resolve, reject) => {
            const chunks: Buffer[] = [];
            let size = 0;
            req.on("data", (chunk) => {
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              size += buf.length;
              if (size > LOCAL_DB_MAX_BYTES) {
                reject(new Error("Payload too large"));
                req.destroy();
                return;
              }
              chunks.push(buf);
            });
            req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
            req.on("error", reject);
          });
          const parsed = JSON.parse(rawBody) as { tables?: unknown } | null;
          if (!parsed || typeof parsed !== "object" || typeof parsed.tables !== "object") {
            res.statusCode = 400;
            res.setHeader("content-type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ ok: false, error: "Invalid local DB payload" }));
            return;
          }
          fs.mkdirSync(path.dirname(LOCAL_DB_FILE), { recursive: true });
          fs.writeFileSync(LOCAL_DB_FILE, rawBody, "utf-8");
          res.statusCode = 200;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ ok: true }));
          return;
        } catch (error) {
          res.statusCode = 500;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      return next();
    });
  },
});

export default defineConfig({
  vite: {
    server: {
      // SEC-4: no wildcard. Vite allows localhost/IPs by default; add a tunnel
      // host for a UI demo with BHN_DEV_ALLOWED_HOSTS=host1,host2 (never with
      // real patient data). /api/local-db refuses non-localhost hosts anyway.
      allowedHosts: devAllowedHosts(process.env),
    },
    plugins: [devHospitalServerPlugin()],
  },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});
