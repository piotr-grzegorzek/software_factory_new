// The only place that talks to GitHub. Uses the gh CLI with GH_TOKEN and GH_REPO. Arguments go to
// the process as a list, never through a shell, so issue text cannot become a command.
import { execFileSync } from "node:child_process";
import { appendFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Comment } from "./policy.ts";

const MAX_OUTPUT = 64 * 1024 * 1024;

export function run(command: string, args: readonly string[], input?: string): string {
  const options = { encoding: "utf8", maxBuffer: MAX_OUTPUT, ...(input === undefined ? {} : { input }) } as const;
  return execFileSync(command, args, options);
}

function api<T>(path: string, ...args: string[]): T {
  return JSON.parse(run("gh", ["api", `repos/{owner}/{repo}/${path}`, ...args])) as T;
}

function list<T>(path: string): T[] {
  return api<T[][]>(path, "--paginate", "--slurp").flat();
}

function send(method: string, path: string, body: unknown): string {
  const args = ["api", "--method", method, `repos/{owner}/{repo}/${path}`, "--input", "-"];
  return run("gh", args, JSON.stringify(body));
}

interface ApiLabel {
  readonly name: string;
}

interface ApiIssue {
  readonly number: number;
  readonly title: string;
  readonly body: string | null;
  readonly created_at: string;
  readonly user: { readonly login: string };
  readonly author_association: string;
  readonly labels: readonly ApiLabel[];
  readonly pull_request?: unknown;
  readonly issue_dependencies_summary?: { readonly blocked_by: number };
}

export interface Issue {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly createdAt: string;
  readonly author: string;
  readonly association: string;
  readonly labels: readonly string[];
  readonly isPullRequest: boolean;
  /** Open issues this one waits for (GitHub's "blocked by" relation). */
  readonly openBlockers: number;
}

const toIssue = (issue: ApiIssue): Issue => ({
  number: issue.number,
  title: issue.title,
  body: issue.body ?? "",
  createdAt: issue.created_at,
  author: issue.user.login,
  association: issue.author_association,
  labels: issue.labels.map((label) => label.name),
  isPullRequest: issue.pull_request !== undefined,
  openBlockers: issue.issue_dependencies_summary?.blocked_by ?? 0,
});

export const getIssue = (number: number): Issue => toIssue(api<ApiIssue>(`issues/${number}`));

/** Open issues and pull requests, optionally only those with a label. */
export function openItems(label?: string): Issue[] {
  const filter = label === undefined ? "" : `&labels=${encodeURIComponent(label)}`;
  return list<ApiIssue>(`issues?state=open&per_page=100${filter}`).map(toIssue);
}

interface ApiComment {
  readonly body: string | null;
  readonly created_at: string;
  readonly user: { readonly login: string } | null;
  readonly author_association: string;
}

/** Uses REST because there a bot is `name[bot]`; GraphQL drops the suffix, so a user could pose as it. */
export function getComments(number: number): Comment[] {
  return list<ApiComment>(`issues/${number}/comments?per_page=100`).map((comment) => ({
    author: comment.user?.login ?? "",
    association: comment.author_association,
    body: comment.body ?? "",
    createdAt: comment.created_at,
  }));
}

/** What people wrote in reviews: the text of the review itself and its comments on lines. */
export function getReviewComments(number: number): Comment[] {
  interface Review extends Omit<ApiComment, "created_at"> {
    readonly submitted_at?: string;
  }
  interface LineComment extends ApiComment {
    readonly path: string;
    readonly line: number | null;
  }
  const comment = (from: Review | LineComment, body: string, createdAt: string): Comment => ({
    author: from.user?.login ?? "",
    association: from.author_association,
    body,
    createdAt,
  });
  const reviews = list<Review>(`pulls/${number}/reviews?per_page=100`).map((review) =>
    comment(review, review.body ?? "", review.submitted_at ?? ""),
  );
  const lines = list<LineComment>(`pulls/${number}/comments?per_page=100`).map((line) =>
    comment(line, `\`${line.path}:${line.line ?? "?"}\` ${line.body ?? ""}`, line.created_at),
  );
  return [...reviews.filter((review) => review.body !== ""), ...lines];
}

export interface PullRequest {
  readonly number: number;
  readonly title: string;
  readonly body: string | null;
  readonly draft: boolean;
  readonly merged_at: string | null;
  readonly created_at: string;
  readonly closed_at: string | null;
  readonly mergeable: boolean | null;
  readonly head: { readonly sha: string; readonly ref: string; readonly repo: { readonly full_name: string } | null };
  readonly base: { readonly sha: string; readonly ref: string; readonly repo: { readonly full_name: string } };
  readonly labels: readonly ApiLabel[];
}

export const getPullRequest = (number: number): PullRequest => api<PullRequest>(`pulls/${number}`);

export function pullRequests(state: "open" | "closed", pages = 1): PullRequest[] {
  const path = `pulls?state=${state}&sort=updated&direction=desc&per_page=100`;
  return Array.from({ length: pages }, (_, i) => api<PullRequest[]>(`${path}&page=${i + 1}`)).flat();
}

/** Forks can use any branch name, so a branch only counts when it lives in this repository. */
export const isOwnBranch = (pr: PullRequest): boolean => pr.head.repo?.full_name === pr.base.repo.full_name;

/** The open pull request an implement run made for an issue, found by its branch `agent/<n>-…`. */
export function openPullRequestFor(issue: number, open: readonly PullRequest[]): PullRequest | undefined {
  return open.find((pr) => isOwnBranch(pr) && pr.head.ref.startsWith(`agent/${issue}-`));
}

export const pullRequestDiff = (number: number): string =>
  run("gh", ["api", `repos/{owner}/{repo}/pulls/${number}`, "-H", "Accept: application/vnd.github.diff"]);

interface CiRun {
  readonly id: number;
  readonly conclusion: string | null;
}

/** The newest CI run that says something. A cancelled run says nothing about the code. */
export function latestCiRun(query: string): CiRun | undefined {
  const path = `actions/workflows/ci.yml/runs?status=completed&per_page=20&${query}`;
  const decisive = ["success", "failure", "timed_out"];
  return api<{ workflow_runs: CiRun[] }>(path).workflow_runs.find((r) => decisive.includes(r.conclusion ?? ""));
}

/** Failed runs per workflow since a date. Asks for failures only: GitHub lists at most 1000 runs a query. */
export function failedRunsSince(since: string): { name: string; failed: number }[] {
  interface Answer {
    readonly workflow_runs: readonly { readonly name: string }[];
  }
  const created = encodeURIComponent(`>=${since.slice(0, 10)}`);
  const names = ["failure", "timed_out"].flatMap((status) =>
    api<Answer[]>(`actions/runs?status=${status}&per_page=100&created=${created}`, "--paginate", "--slurp")
      .flatMap((page) => page.workflow_runs)
      .map((r) => r.name),
  );
  return [...new Set(names)].map((name) => ({ name, failed: names.filter((other) => other === name).length }));
}

export const failedLog = (runId: number | string): string => run("gh", ["run", "view", String(runId), "--log-failed"]);

export const commitDate = (sha: string): string =>
  api<{ commit: { committer: { date: string } } }>(`commits/${sha}`).commit.committer.date;

/** When a label was last added, or undefined if it never was. */
export function labeledAt(number: number, label: string): string | undefined {
  interface Event {
    readonly event: string;
    readonly created_at: string;
    readonly label?: ApiLabel;
  }
  const events = list<Event>(`issues/${number}/events?per_page=100`);
  return events.filter((e) => e.event === "labeled" && e.label?.name === label).at(-1)?.created_at;
}

export function comment(number: number, body: string): void {
  send("POST", `issues/${number}/comments`, { body });
}

/** Removes before adding: only a label that was absent fires the "labeled" event the next step needs. */
export function relabel(number: number, change: { remove?: readonly string[]; add?: readonly string[] }): void {
  const present = getIssue(number).labels;
  for (const label of (change.remove ?? []).filter((name) => present.includes(name))) {
    run("gh", [
      "api",
      "--method",
      "DELETE",
      `repos/{owner}/{repo}/issues/${number}/labels/${encodeURIComponent(label)}`,
    ]);
  }
  if (change.add !== undefined && change.add.length > 0) {
    send("POST", `issues/${number}/labels`, { labels: change.add });
  }
}

export function createIssue(issue: { title: string; body: string; labels: readonly string[] }): number {
  return (JSON.parse(send("POST", "issues", issue)) as ApiIssue).number;
}

export function createDraftPullRequest(pr: { title: string; body: string; head: string; base: string }): number {
  return (JSON.parse(send("POST", "pulls", { ...pr, draft: true })) as ApiIssue).number;
}

// ---------------------------------------------------------------------------------------------

export function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`Environment variable ${name} is not set`);
  return value;
}

/** A limit from a repository variable. 0 is a valid limit; anything that is not a number is a mistake. */
export function limit(name: string, fallback: number): number {
  const value = process.env[name] ?? "";
  if (value === "") return fallback;
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be a whole number, not "${value}"`);
  return Number(value);
}

/** True when the module is the script being run. `import.meta.main` would need Node 24. */
export function isMain(url: string): boolean {
  const script = process.argv[1];
  return script !== undefined && realpathSync(script) === realpathSync(fileURLToPath(url));
}

/** The commit author GitHub links to the factory's bot account. */
export function botIdentity(): { readonly name: string; readonly email: string } {
  const name = botLogin();
  const { id } = JSON.parse(run("gh", ["api", `users/${encodeURIComponent(name)}`])) as { id: number };
  return { name, email: `${id}+${name}@users.noreply.github.com` };
}

export const botLogin = (): string => process.env["FACTORY_BOT_LOGIN"] ?? "";

/** Writes a step output. The random delimiter keeps text from adding outputs of its own. */
export function setOutput(name: string, value: string): void {
  const file = process.env["GITHUB_OUTPUT"];
  if (file === undefined) {
    process.stdout.write(`${name}=${value.slice(0, 200)}\n`);
    return;
  }
  const end = `end-${crypto.randomUUID()}`;
  appendFileSync(file, `${name}<<${end}\n${value}\n${end}\n`);
}

export function report(line: string): void {
  process.stdout.write(`${line}\n`);
  const file = process.env["GITHUB_STEP_SUMMARY"];
  if (file !== undefined) appendFileSync(file, `${line}\n\n`);
}
