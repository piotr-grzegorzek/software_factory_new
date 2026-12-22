#!/usr/bin/env node
// Is this factory set up the way its documentation says? Read-only; run it as a maintainer:
//   npm run factory:doctor
// It ends with exactly one line: "Factory ready." or "Factory NOT ready: …".
// For secrets it reads only the names; GitHub never returns their values.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isMain, run } from "./github.ts";

export interface Check {
  readonly name: string;
  /** undefined: could not be checked with this login. */
  readonly ok: boolean | undefined;
  readonly fix: string;
}

interface Rule {
  readonly type: string;
  readonly parameters?: Readonly<Record<string, unknown>>;
}

/** Everything the doctor looks at. `null` means GitHub did not let us read it. */
export interface Snapshot {
  readonly rules: readonly Rule[] | null;
  readonly codeownersErrors: number | null;
  readonly workflows: readonly { readonly name: string; readonly state: string }[] | null;
  readonly scheduledRuns: number | null;
  readonly variables: Readonly<Record<string, string>> | null;
  readonly secretNames: readonly string[] | null;
  readonly labels: readonly string[] | null;
  readonly wantedLabels: readonly string[];
  readonly unpinnedActions: readonly string[];
  /** GitHub answers with an error when the graph is off, so there is no "could not check" here. */
  readonly dependencyGraph: boolean;
  readonly nodeMajor: number;
  readonly dependenciesInstalled: boolean;
}

function unless<T>(value: T | null, test: (value: T) => boolean): boolean | undefined {
  return value === null ? undefined : test(value);
}

const missing = (wanted: readonly string[], present: readonly string[] | null): string[] =>
  wanted.filter((name) => !(present ?? []).includes(name));

function ruleChecks(rules: Snapshot["rules"]): Check[] {
  const parameter = (type: string, name: string): unknown => rules?.find((r) => r.type === type)?.parameters?.[name];
  const required = parameter("required_status_checks", "required_status_checks") as { context: string }[] | undefined;
  const contexts = required?.map((entry) => entry.context) ?? [];
  const check = (name: string, ok: boolean): Check => ({
    name,
    ok: unless(rules, () => ok),
    fix: "Settings > Rules > Rulesets: import .github/rulesets/main.json",
  });
  return [
    check(
      "main needs an approving review",
      Number(parameter("pull_request", "required_approving_review_count") ?? 0) >= 1,
    ),
    check("main needs a code owner's review", parameter("pull_request", "require_code_owner_review") === true),
    check("main needs green `check` and `factory`", missing(["check", "factory"], contexts).length === 0),
    check("main cannot be force-pushed", rules?.some((r) => r.type === "non_fast_forward") === true),
  ];
}

function repositoryChecks(s: Snapshot): Check[] {
  const variables = missing(["FACTORY_APP_ID", "FACTORY_BOT_LOGIN", "FACTORY_MAX_WIP"], Object.keys(s.variables ?? {}));
  const secrets = missing(["ANTHROPIC_API_KEY", "FACTORY_APP_PRIVATE_KEY"], s.secretNames);
  const labels = missing(s.wantedLabels, s.labels);
  const disabled = (s.workflows ?? []).filter((workflow) => workflow.state !== "active").map((w) => w.name);
  return [
    {
      name: "CODEOWNERS names people with write access",
      ok: unless(s.codeownersErrors, (errors) => errors === 0),
      fix: "Fix the owners in .github/CODEOWNERS",
    },
    {
      name: "every workflow is enabled",
      ok: unless(s.workflows, () => disabled.length === 0),
      fix: `Enable in the Actions tab: ${disabled.join(", ")}`,
    },
    {
      name: "scheduled workflows really run",
      ok: unless(s.scheduledRuns, (count) => count > 0),
      fix: "A fork runs no schedules until its workflows are enabled. If that does not help, detach the fork",
    },
    {
      name: "repository variables are set",
      ok: unless(s.variables, () => variables.length === 0),
      fix: `Set: ${variables.join(", ")}`,
    },
    {
      name: "repository secrets are set",
      ok: unless(s.secretNames, () => secrets.length === 0),
      fix: `Set: ${secrets.join(", ")}`,
    },
    {
      name: "labels exist",
      ok: unless(s.labels, () => labels.length === 0),
      fix: `Run the setup-labels workflow. Missing: ${labels.join(", ")}`,
    },
  ];
}

export function diagnose(s: Snapshot): Check[] {
  return [
    ...ruleChecks(s.rules),
    ...repositoryChecks(s),
    {
      name: "the dependency graph is on",
      ok: s.dependencyGraph,
      fix: "Settings > Advanced Security: turn on Dependency graph (off on forks). The `factory` check needs it",
    },
    {
      name: "actions are pinned to a commit",
      ok: s.unpinnedActions.length === 0,
      fix: `Pin to a full SHA: ${s.unpinnedActions.join(", ")}`,
    },
    { name: "Node 22 or newer", ok: s.nodeMajor >= 22, fix: "Install Node 22 or newer" },
    { name: "dependencies are installed", ok: s.dependenciesInstalled, fix: "Run `npm ci`" },
  ];
}

export function verdict(checks: readonly Check[]): string {
  const failed = checks.filter((check) => check.ok === false);
  const unknown = checks.filter((check) => check.ok === undefined);
  if (failed.length > 0) return `Factory NOT ready: ${failed.length} to fix, first: ${failed[0]?.name}.`;
  if (unknown.length > 0) return `Factory NOT confirmed: ${unknown.length} could not be checked with this login.`;
  return "Factory ready.";
}

/** A question to GitHub; null when the answer is not available to this login. */
function ask<A, T>(path: string, pick: (answer: A) => T): T | null {
  try {
    return pick(JSON.parse(run("gh", ["api", `repos/{owner}/{repo}/${path}`])) as A);
  } catch {
    return null;
  }
}

function unpinnedActions(directory = ".github/workflows"): string[] {
  const uses = readdirSync(directory).flatMap((file) => {
    const text = readFileSync(`${directory}/${file}`, "utf8");
    return [...text.matchAll(/uses:\s*([\w-]+\/[\w./-]+@(\S+))/g)];
  });
  return [...new Set(uses.filter((match) => !/^[0-9a-f]{40}$/.test(match[2] ?? "")).map((match) => match[1] ?? ""))];
}

interface Named {
  readonly name: string;
}

function observe(): Snapshot {
  const names = (list: readonly Named[]): string[] => list.map((entry) => entry.name);
  return {
    rules: ask("rules/branches/main", (rules: Rule[]) => rules),
    codeownersErrors: ask("codeowners/errors", (answer: { errors: unknown[] }) => answer.errors.length),
    workflows: ask(
      "actions/workflows?per_page=100",
      (answer: { workflows: { name: string; state: string }[] }) => answer.workflows,
    ),
    scheduledRuns: ask(
      "actions/runs?event=schedule&per_page=1",
      (answer: { total_count: number }) => answer.total_count,
    ),
    variables: ask("actions/variables?per_page=30", (answer: { variables: (Named & { value: string })[] }) =>
      Object.fromEntries(answer.variables.map((variable) => [variable.name, variable.value])),
    ),
    secretNames: ask("actions/secrets?per_page=100", (answer: { secrets: Named[] }) => names(answer.secrets)),
    labels: ask("labels?per_page=100", names),
    wantedLabels: names(JSON.parse(readFileSync(".github/labels.json", "utf8")) as Named[]),
    unpinnedActions: unpinnedActions(),
    dependencyGraph: ask("dependency-graph/compare/main...main", () => true) === true,
    nodeMajor: Number(process.versions.node.split(".")[0]),
    dependenciesInstalled: existsSync("node_modules"),
  };
}

function render(check: Check): string {
  if (check.ok === undefined) return `?     ${check.name}`;
  return check.ok ? `ok    ${check.name}` : `FIX   ${check.name}\n      ${check.fix}`;
}

function main(): void {
  const snapshot = observe();
  const checks = diagnose(snapshot);
  const enabled = snapshot.variables?.["FACTORY_ENABLED"] === "true";
  const output = [...checks.map(render), "", `Kill switch: the factory is ${enabled ? "ON" : "OFF"}.`, verdict(checks)];
  process.stdout.write(`${output.join("\n")}\n`);
  process.exitCode = checks.every((check) => check.ok === true) ? 0 : 1;
}

if (isMain(import.meta.url)) main();
