// Lint ratchet: .factory/lint-ratchet.json lists the rules we want ("rules") and the ones not
// enforced yet ("pending"). The nightly maintenance task promotes ONE pending rule per run:
// it fixes the violations, removes the rule from "pending" and opens a small PR.
// The pending list may only ever shrink (scripts/check-ratchets.mjs enforces this in CI).
import js from "@eslint/js";
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import tseslint from "typescript-eslint";

const ratchet = JSON.parse(readFileSync(new URL("./.factory/lint-ratchet.json", import.meta.url), "utf8"));
const ratchetRules = Object.fromEntries(
  Object.entries(ratchet.rules).filter(([rule]) => !ratchet.pending.includes(rule)),
);

const PURE = "Domain code is pure. Do I/O in src/cli.ts (ADR 0003).";

export default tseslint.config(
  { ignores: ["node_modules", "coverage", "holdout", ".factory-run"] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ["**/*.ts"],
    rules: {
      ...ratchetRules,
      "no-console": "error",
      eqeqeq: "error",
    },
  },
  {
    // Architecture boundary (ADR 0003): the domain does no I/O. Only the CLI may.
    files: ["src/**/*.{ts,mts,cts,js,mjs,cjs}"],
    ignores: ["src/cli.ts"],
    rules: {
      "no-restricted-imports": ["error", { paths: builtinModules, patterns: [{ group: ["node:*"], message: PURE }] }],
      "no-restricted-globals": ["error", ...["process", "fetch", "require"].map((name) => ({ name, message: PURE }))],
      "no-restricted-syntax": ["error", { selector: "ImportExpression", message: PURE }],
    },
  },
  {
    // Product code cannot switch rules off in a comment; that would go around the ratchet.
    files: ["src/**/*.{ts,mts,cts,js,mjs,cjs}"],
    linterOptions: { noInlineConfig: true },
  },
  {
    // A describe block is a list of tests, not a function to keep short.
    files: ["tests/**/*.ts"],
    rules: { "max-lines-per-function": "off" },
  },
  {
    files: ["**/*.mjs"],
    languageOptions: {
      globals: { process: "readonly", console: "readonly", URL: "readonly", fetch: "readonly" },
    },
    rules: { "no-console": "off" },
  },
);
