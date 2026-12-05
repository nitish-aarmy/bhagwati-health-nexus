import js from "@eslint/js";
import eslintPluginPrettier from "eslint-plugin-prettier/recommended";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist",
      "dist-*",
      ".output",
      ".vinxi",
      ".wrangler",
      ".data",
      "release*",
      "final-delivery-*",
      "playwright-report",
      "test-results",
      "coverage",
      "src/routeTree.gen.ts",
      // Vendored agent skills (installed by the skills CLI, not app code).
      ".agents",
    ],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "server-only",
              message:
                "TanStack Start does not use the Next.js `server-only` package. Rename the module to `*.server.ts` or mark it with `@tanstack/react-start/server-only`.",
            },
          ],
        },
      ],
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
  {
    // Phase 1 data-access boundary: screens, components and hooks never talk to the
    // database client directly; they call src/domains/<domain>/api instead.
    // (Also enforced by src/test/data-access-boundary.test.ts.)
    files: [
      "src/routes/**/*.{ts,tsx}",
      "src/components/**/*.{ts,tsx}",
      "src/hooks/**/*.{ts,tsx}",
      "src/features/**/*.{ts,tsx}",
      "src/domains/*/components/**/*.{ts,tsx}",
      "src/domains/*/hooks/**/*.{ts,tsx}",
      "src/domains/*/lib/**/*.{ts,tsx}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "server-only",
              message:
                "TanStack Start does not use the Next.js `server-only` package. Rename the module to `*.server.ts` or mark it with `@tanstack/react-start/server-only`.",
            },
            {
              name: "@/integrations/supabase/client",
              message:
                "UI code must not call the database client directly. Use (or add) a function in src/domains/<domain>/api.",
            },
          ],
          patterns: [
            {
              group: ["**/integrations/supabase/client", "**/integrations/supabase/client.server"],
              message:
                "UI code must not call the database client directly. Use (or add) a function in src/domains/<domain>/api.",
            },
          ],
        },
      ],
    },
  },
  eslintPluginPrettier,
);
