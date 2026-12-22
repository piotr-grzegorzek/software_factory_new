// What each task must return. The workflow passes the schema to Claude Code (--json-schema) and
// publish.ts checks the answer again, because the agent job is untrusted.
import { PolicyError, type Task } from "./policy.ts";

type Field =
  | { readonly type: "string"; readonly enum?: readonly string[]; readonly description?: string }
  | { readonly type: "array"; readonly items: Schema; readonly description?: string };

export interface Schema {
  readonly type: "object";
  readonly properties: Readonly<Record<string, Field>>;
  readonly required: readonly string[];
  readonly additionalProperties: false;
}

const text = (description: string): Field => ({ type: "string", description });
const choice = (...values: string[]): Field => ({ type: "string", enum: values });
const object = (properties: Record<string, Field>): Schema => {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
};

export const SCHEMAS: Readonly<Record<Task, Schema>> = {
  triage: object({
    outcome: choice("ready-for-agent", "needs-info", "ready-for-human", "wontfix"),
    comment: text("The full triage comment in Markdown: outcome and reason, brief, repro."),
  }),
  implement: object({
    status: choice("done", "stuck"),
    title: text("PR title, at most 70 characters, without the issue number."),
    kind: choice("fix", "feat", "refactor", "docs", "test"),
    body: text("PR body with the headings Summary, Evidence and Merge danger. If stuck: what was tried and why."),
  }),
  review: object({
    verdict: choice("pass", "fail"),
    summary: text("Two or three sentences: what was checked and the overall judgement."),
    findings: {
      type: "array",
      description: "Only real problems. Empty when the verdict is pass.",
      items: object({
        pass: choice("standards", "spec"),
        where: text("file:line"),
        problem: text("What goes wrong, for which input."),
        fix: text("The smallest change that solves it."),
      }),
    },
  }),
  rework: object({
    status: choice("done", "stuck"),
    body: text("Each finding and what was done about it, or why not."),
  }),
  "ci-doctor": object({
    classification: choice("regression", "flaky", "environment"),
    title: text("Failing step in a few words."),
    body: text("First error, exact repro command, suspected commit and why, acceptance criteria for the fix."),
  }),
  maintain: object({
    status: choice("change", "issue", "nothing"),
    title: text("PR or issue title, at most 70 characters."),
    body: text("PR body, issue body, or why there was nothing to do."),
  }),
  retro: object({
    status: choice("change", "nothing"),
    title: text("PR title, at most 70 characters. Empty when nothing changed."),
    body: text("What was reviewed, the patterns with links, and each proposed change or why there is none."),
  }),
};

export type Result = Readonly<Record<string, unknown>>;

function problemsWith(schema: Schema, value: unknown, at: string): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [`${at} is not an object`];
  const record = value as Record<string, unknown>;
  const unknown = Object.keys(record).filter((key) => !(key in schema.properties));
  return [
    ...unknown.map((key) => `${at}.${key} is not expected`),
    ...Object.entries(schema.properties).flatMap(([key, field]) => fieldProblems(field, record[key], `${at}.${key}`)),
  ];
}

function fieldProblems(field: Field, value: unknown, at: string): string[] {
  if (field.type === "array") {
    if (!Array.isArray(value)) return [`${at} is not a list`];
    return value.flatMap((item, i) => problemsWith(field.items, item, `${at}[${i}]`));
  }
  if (typeof value !== "string") return [`${at} is not text`];
  return field.enum === undefined || field.enum.includes(value) ? [] : [`${at} has an unknown value`];
}

export function parseResult(task: Task, json: string): Result {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new PolicyError("The agent left no structured result.");
  }
  const problems = problemsWith(SCHEMAS[task], value, "result");
  if (problems.length > 0) throw new PolicyError(`The agent's result is not valid: ${problems.join("; ")}`);
  return value as Result;
}

export interface Finding {
  readonly pass: string;
  readonly where: string;
  readonly problem: string;
  readonly fix: string;
}

/** A verdict must agree with its findings: a fail needs a reason, and a pass cannot hide problems. */
export function reviewVerdict(result: Result): { verdict: "pass" | "fail"; findings: readonly Finding[] } {
  const findings = result["findings"] as readonly Finding[];
  if (result["verdict"] === "fail" && findings.length === 0) {
    throw new PolicyError("The review failed the PR without naming a problem.");
  }
  return { verdict: findings.length > 0 ? "fail" : "pass", findings };
}
