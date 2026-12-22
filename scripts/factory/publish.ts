#!/usr/bin/env node
// The only step with a write token, in its own job, on a clean checkout of the default branch.
// Everything in the artifact comes from the untrusted agent job: it is checked, never executed.
// Usage: publish.ts <task> <number-or-job> <artifact-directory>
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Evidence } from "./collect.ts";
import * as github from "./github.ts";
import {
  binaryProblems,
  deletedTestProblems,
  ISSUE_STATES,
  parseRawDiff,
  pathProblems,
  PolicyError,
  sanitize,
  slug,
  type Task,
  testEditProblems,
  triageOutcome,
} from "./policy.ts";
import { type Finding, parseResult, type Result, reviewVerdict } from "./results.ts";

const git = (...args: string[]): string => github.run("git", args);

class Publisher {
  readonly task: Task;
  readonly target: string;
  readonly directory: string;

  constructor(task: Task, target: string, directory: string) {
    this.task = task;
    this.target = target;
    this.directory = directory;
  }

  get number(): number {
    return Number(this.target);
  }

  read(name: string): string {
    const path = join(this.directory, name);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  }

  /** Every comment ends with the run link and its cost, so a person can check and metrics can add up. */
  footer(): string {
    const usage = JSON.parse(this.read("usage.json") || "{}") as { usd?: unknown; turns?: unknown };
    const usd = (Number(usage.usd) || 0).toFixed(4);
    const turns = Math.trunc(Number(usage.turns) || 0);
    return `\n\n<sub>[Run log](${github.env("RUN_URL")}) · $${usd} · ${turns} turns</sub>\n<!-- factory:cost usd=${usd} -->`;
  }

  say(number: number, marker: string, body: string): void {
    github.comment(number, `<!-- factory:${marker} -->\n${sanitize(body)}${this.footer()}`);
  }

  /** Applies the patch to a clean copy of `base` and refuses anything the task may not change. */
  applyPatch(base: string): string {
    if (this.read("change.patch") === "") throw new PolicyError("The run says it is done but changed no files.");
    const tree = join(mkdtempSync(join(tmpdir(), "publish-")), "tree");
    git("worktree", "add", "--quiet", "--detach", tree, base);
    const patch = resolve(this.directory, "change.patch");
    git("-C", tree, "apply", "--index", "--binary", patch);
    const diff = (...args: string[]): string => git("-C", tree, "diff", "--cached", "--no-renames", ...args);
    // --text: a NUL byte or a .gitattributes file must not hide a change from this check.
    const tests = ["--text", "--no-renames", "--diff-filter=M", "-U0"];
    // A rework builds on its own PR; "existing" tests are the ones that were there before that PR.
    const main = this.task === "rework" ? git("merge-base", "HEAD", base).trim() : base;
    const existing = git("ls-tree", "-r", "--name-only", "-z", main, "--", "tests/").split("\0");
    const changes = parseRawDiff(diff("--raw", "--abbrev=40", "-z"));
    const problems = [
      ...pathProblems(this.task, changes),
      ...binaryProblems(diff("--numstat", "-z")),
      ...deletedTestProblems(changes, existing),
      ...testEditProblems(
        git("-C", tree, "diff", "--cached", ...tests, main, "--", "tests/"),
        git("diff", ...tests, main, base, "--", "tests/"),
      ),
    ];
    if (problems.length > 0) {
      throw new PolicyError(`The change was refused and not pushed:\n\n- ${problems.join("\n- ")}`);
    }
    return tree;
  }

  /** The base comes from the agent's job, so it counts only if it really is a commit of main. */
  baseOnMain(): string {
    const base = github.env("BASE_SHA");
    try {
      if (!/^[0-9a-f]{40}$/.test(base)) throw new Error("not a commit id");
      git("merge-base", "--is-ancestor", base, "HEAD");
      return base;
    } catch {
      throw new PolicyError("The run did not start from a commit of the main branch, so nothing was pushed.");
    }
  }

  requireGreen(): Evidence {
    const evidence = JSON.parse(this.read("evidence.json") || "null") as Evidence | null;
    if (evidence?.check.ok !== true) {
      const output = evidence?.check.output ?? "no output";
      throw new PolicyError(`\`npm run check\` is red, so nothing was pushed.\n\n${codeBlock(output)}`);
    }
    return evidence;
  }

  push(tree: string, message: string, branch: string): void {
    const { name, email } = github.botIdentity();
    const identity = ["-c", `user.name=${name}`, "-c", `user.email=${email}`];
    git("-C", tree, ...identity, "commit", "--quiet", "-m", message);
    git("-C", tree, "push", "--quiet", "origin", `HEAD:refs/heads/${branch}`);
  }
}

export function codeBlock(text: string): string {
  return `\`\`\`\`text\n${sanitize(text.replaceAll("````", "'''").slice(-3000))}\n\`\`\`\``;
}

/** What the factory measured itself, separate from what the agent claims in the PR text. */
export function evidenceSection(evidence: Evidence): string {
  const lines = ["## Verified by the factory", "", "- `npm run check` is green on this exact change."];
  if (evidence.withoutFix === undefined) {
    lines.push("- No red/green proof: the change does not touch both `src/` and `tests/`.");
  } else if (evidence.withoutFix.ok) {
    lines.push("- **Warning:** the tests also pass without the change to `src/`, so they do not prove it works.");
  } else {
    lines.push(
      "- The tests fail without the change to `src/` and pass with it:",
      "",
      codeBlock(evidence.withoutFix.output),
    );
  }
  return lines.join("\n");
}

export function findingsList(findings: readonly Finding[]): string {
  return findings.map((f) => `- **${f.pass}** \`${f.where}\`: ${f.problem}\n  Fix: ${f.fix}`).join("\n");
}

const field = (result: Result, name: string): string => String(result[name]);

function triage(run: Publisher, result: Result): void {
  const outcome = triageOutcome(field(result, "outcome"), github.getIssue(run.number), github.botLogin());
  const approval =
    "The author has no role here, so a maintainer decides. To approve this brief, replace `ready-for-human` " +
    "with `ready-for-agent`.";
  const comment = field(result, "comment");
  run.say(run.number, "triage", outcome === result["outcome"] ? comment : `${comment}\n\n**${approval}**`);
  github.relabel(run.number, { remove: ISSUE_STATES, add: [outcome] });
}

function implement(run: Publisher, result: Result): void {
  if (result["status"] === "stuck") throw new PolicyError(field(result, "body"));
  const evidence = run.requireGreen();
  const tree = run.applyPatch(run.baseOnMain());
  const title = `${field(result, "kind")}: ${field(result, "title").split("\n")[0]?.slice(0, 70)} (#${run.number})`;
  // The run id keeps a second attempt from colliding with a branch the first one left behind.
  const branch = `agent/${run.number}-${slug(field(result, "title"))}-${github.env("GITHUB_RUN_ID")}`;
  run.push(tree, title, branch);
  const body = `${sanitize(field(result, "body"))}\n\nCloses #${run.number}\n\n${evidenceSection(evidence)}${run.footer()}`;
  const pr = github.createDraftPullRequest({ title, body, head: branch, base: github.env("DEFAULT_BRANCH") });
  github.relabel(pr, { add: ["agent"] });
  github.relabel(run.number, { remove: ["agent:in-progress"] });
  github.report(`Opened PR #${pr} for issue #${run.number}`);
}

function review(run: Publisher, result: Result): void {
  const reviewed = github.env("HEAD_SHA");
  const pr = github.getPullRequest(run.number);
  if (pr.head.sha !== reviewed) {
    github.report("The PR moved on during the review; the run for the new commit decides.");
    return;
  }
  const { verdict, findings } = reviewVerdict(result);
  const body = `${field(result, "summary")}\n\n${findings.length > 0 ? findingsList(findings) : "No findings."}`;
  run.say(run.number, `review verdict=${verdict} sha=${reviewed}`, body);
  if (verdict === "fail") {
    github.relabel(run.number, { remove: ["review:passed", "needs-rework"], add: ["needs-rework"] });
  } else if (!pr.labels.some((label) => label.name === "needs-rework")) {
    github.relabel(run.number, { add: ["review:passed"] }); // needs-rework here means CI is red
  }
}

function rework(run: Publisher, result: Result): void {
  const pr = github.getPullRequest(run.number);
  if (pr.head.sha !== github.env("BASE_SHA") || !github.isOwnBranch(pr)) {
    throw new PolicyError("Somebody pushed to this branch during the rework, so the result was not applied.");
  }
  run.say(run.number, "rework", field(result, "body"));
  if (result["status"] === "stuck") throw new PolicyError("The rework run could not fix the findings.");
  if (run.read("change.patch") === "") {
    throw new PolicyError("The rework run disagrees with the findings and changed nothing. A person has to decide.");
  }
  run.requireGreen();
  const tree = run.applyPatch(pr.head.sha);
  // The label goes first: the push starts review and CI, and either may need to add it again.
  github.relabel(run.number, { remove: ["needs-rework", "review:passed"] });
  run.push(tree, `fix: address review on #${run.number}`, pr.head.ref);
}

/** One open ci-failure issue at a time: a later failure is added to it. */
function reportRedMain(run: Publisher, title: string, body: string, next: string): void {
  const open = github.openItems("ci-failure").find((item) => !item.isPullRequest);
  if (open !== undefined) return run.say(open.number, "ci-doctor", `${title}\n\n${body}`);
  github.createIssue({ title, body: `${sanitize(body)}${run.footer()}`, labels: ["ci-failure", next] });
}

function ciDoctor(run: Publisher, result: Result): void {
  const sha = github.env("HEAD_SHA").slice(0, 7);
  const title = `CI failing on main: ${field(result, "title").slice(0, 80)} (${sha})`;
  const body = `Classification: **${field(result, "classification")}**\n\n${field(result, "body")}`;
  reportRedMain(run, title, body, "needs-triage");
}

function proposeChange(run: Publisher, result: Result, labels: readonly string[]): void {
  run.requireGreen();
  const tree = run.applyPatch(run.baseOnMain());
  const title = `chore: ${field(result, "title").slice(0, 70)}`;
  const branch = `agent/${run.task}-${slug(field(result, "title"))}-${github.env("GITHUB_RUN_ID")}`;
  run.push(tree, title, branch);
  const body = sanitize(field(result, "body")) + run.footer();
  const pr = github.createDraftPullRequest({ title, body, head: branch, base: github.env("DEFAULT_BRANCH") });
  github.relabel(pr, { add: labels });
}

function maintain(run: Publisher, result: Result): void {
  if (result["status"] === "nothing") return github.report(field(result, "body"));
  if (result["status"] === "change") return proposeChange(run, result, ["factory:maintenance", "agent"]);
  const body = sanitize(field(result, "body")) + run.footer();
  github.createIssue({ title: field(result, "title").slice(0, 100), body, labels: ["ready-for-human"] });
}

function standingIssue(label: string, title: string): number {
  const open = github.openItems(label).find((item) => !item.isPullRequest);
  return (
    open?.number ?? github.createIssue({ title, body: "Weekly summaries are added as comments.", labels: [label] })
  );
}

function retro(run: Publisher, result: Result): void {
  run.say(standingIssue("factory:retro", "Factory retro"), "retro", field(result, "body"));
  if (result["status"] === "change") proposeChange(run, result, ["factory:retro"]);
}

const TASKS: Readonly<Record<Task, (run: Publisher, result: Result) => void>> = {
  triage,
  implement,
  review,
  rework,
  "ci-doctor": ciDoctor,
  maintain,
  retro,
};

/** Any failure ends in a comment and `ready-for-human`, so nothing waits forever without anybody knowing. */
function handOver(run: Publisher, reason: string): void {
  if (["maintain", "retro"].includes(run.task)) throw new PolicyError(reason);
  if (run.task === "ci-doctor") {
    const body = `CI is red on main and the diagnosis run failed: ${reason}`;
    return reportRedMain(run, "CI failing on main (no diagnosis)", body, "ready-for-human");
  }
  run.say(run.number, "stuck", `The ${run.task} run handed this to a person.\n\n${reason}`);
  const waiting = ["needs-triage", "ready-for-agent", "agent:in-progress", "needs-rework", "review:passed"];
  github.relabel(run.number, { remove: waiting, add: ["ready-for-human"] });
}

export function publish(task: Task, target: string, directory: string, stop = ""): void {
  const run = new Publisher(task, target, directory);
  try {
    if (stop !== "") throw new PolicyError(stop);
    TASKS[task](run, parseResult(task, run.read("result.json")));
  } catch (error) {
    handOver(run, error instanceof PolicyError ? error.message : `Unexpected error: ${String(error)}`);
    if (!(error instanceof PolicyError)) throw error;
  }
}

function main([task = "", target, directory]: readonly string[]): void {
  if (!(task in TASKS) || target === undefined || directory === undefined) {
    throw new Error("usage: publish.ts <task> <number-or-job> <artifact-directory>");
  }
  publish(task as Task, target, directory, process.env["STOP_REASON"]);
}

if (github.isMain(import.meta.url)) main(process.argv.slice(2));
