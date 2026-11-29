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

import { handleSmsOtpPayload } from "./src/lib/sms-otp.ts";

const LOCAL_DB_FILE = path.resolve(process.cwd(), ".data", "bhagwati-hospital-db.json");

const devHospitalServerPlugin = (): Plugin => ({
  name: "dev-hospital-server-routes",
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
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
            req.on("data", (chunk) => {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            });
            req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
            req.on("error", reject);
          });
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

      if (req.method !== "POST" || req.url !== "/api/sms/otp") {
        return next();
      }

      const rawBody = await new Promise<string>((resolve, reject) => {
        const chunks: Buffer[] = [];
        req.on("data", (chunk) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
        req.on("error", reject);
      });

      const requestBody = rawBody ? JSON.parse(rawBody) : {};
      const response = await handleSmsOtpPayload(requestBody, process.env);
      res.statusCode = response.status;
      response.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });
      res.end(await response.text());
    });
  },
});

export default defineConfig({
  vite: {
    server: {
      // Required for dynamic tunnel domains (localhost.run/localtunnel/etc.) in development.
      allowedHosts: true,
    },
    plugins: [devHospitalServerPlugin()],
  },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});
