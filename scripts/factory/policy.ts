// The factory's rules as pure functions. No I/O here: github.ts talks to GitHub, publish.ts and
// tick.ts apply what these functions decide. Agents propose; this code disposes.

export type Task = "triage" | "implement" | "review" | "rework" | "ci-doctor" | "maintain" | "retro";

export interface Comment {
  readonly author: string;
  /** GitHub's author_association, e.g. OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE. */
  readonly association: string;
  readonly body: string;
  readonly createdAt: string;
}

export class PolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyError";
  }
}

const TRUSTED_ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR"];

/** Markers such as `<!-- factory:triage -->` only count when the factory's own bot wrote them. */
export function isFactoryComment(comment: Comment, botLogin: string): boolean {
  return botLogin !== "" && comment.author === botLogin;
}

/** On a public repository anybody can comment. Agents only ever see comments from these people. */
export function isTrustedComment(comment: Comment, botLogin: string): boolean {
  return isFactoryComment(comment, botLogin) || TRUSTED_ASSOCIATIONS.includes(comment.association);
}

export function factoryComments(comments: readonly Comment[], botLogin: string, marker: string): Comment[] {
  return comments.filter((c) => isFactoryComment(c, botLogin) && c.body.startsWith(`<!-- factory:${marker}`));
}

/** Outsiders can ask for work, but only a maintainer can approve work for them. */
export function triageOutcome(
  outcome: string,
  issue: { readonly author: string; readonly association: string },
  botLogin: string,
): string {
  return outcome === "ready-for-agent" && !isTrustedAuthor(issue, botLogin) ? "ready-for-human" : outcome;
}

/** Whether this person's text may reach a run that no maintainer started. */
export function isTrustedAuthor(
  item: { readonly author: string; readonly association: string },
  botLogin: string,
): boolean {
  return isTrustedComment({ ...item, body: "", createdAt: "" }, botLogin);
}

/** An issue in the factory has exactly one of these. */
export const ISSUE_STATES = [
  "needs-triage",
  "needs-info",
  "ready-for-agent",
  "agent:in-progress",
  "ready-for-human",
  "wontfix",
];

/** How often something happened since the last hand-over. When a person gives work back, it counts from zero. */
export function countSinceHandOver(comments: readonly Comment[], botLogin: string, marker: string): number {
  const handedOver = comments.findLastIndex((c) => factoryComments([c], botLogin, "stuck").length > 0);
  return factoryComments(comments.slice(handedOver + 1), botLogin, marker).length;
}

/** The latest triage brief is the specification an implement run works from. */
export function latestBrief(comments: readonly Comment[], botLogin: string): Comment | undefined {
  return factoryComments(comments, botLogin, "triage").at(-1);
}

/** Agent text goes into comments we later search for markers, so it must not contain HTML comments. */
export function sanitize(text: string, maxLength = 20_000): string {
  const clean = text.replaceAll("<!--", "&lt;!--").trim();
  return clean.length <= maxLength ? clean : `${clean.slice(0, maxLength)}\n\n_(truncated)_`;
}

export function slug(title: string): string {
  const ascii = title.normalize("NFKD").replaceAll("ł", "l").replaceAll("Ł", "L");
  const words = ascii.replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const cut = words.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return cut.slice(0, 40).replace(/-+$/, "") || "change";
}

// ---------------------------------------------------------------------------------------------
// What a task may change. An allowlist: a new kind of file is protected until a human adds it here.

const CODE = [/^src\//, /^tests\/(?!\.baseline\.json$)/, /^docs\/(?!factory\/)/, /^examples\//, /^GLOSSARY\.md$/];
const ALLOWED_PATHS: Readonly<Partial<Record<Task, readonly RegExp[]>>> = {
  implement: [...CODE, /^README\.md$/],
  rework: [...CODE, /^README\.md$/],
  maintain: [...CODE, /^\.factory\/lint-ratchet\.json$/],
  retro: [/^docs\//, /^GLOSSARY\.md$/, /^CODING_STANDARDS\.md$/, /^AGENTS\.md$/],
};

/** Nested files that change how git, GitHub, lint or Claude Code read files, or whether they do at all. */
const HIDDEN_RULES = /\/(\.|(node_modules|__generated__)\/|(CLAUDE(\.local)?|AGENTS)\.md$)/i;

export interface FileChange {
  /** A, M, D, T … from `git diff --raw`. */
  readonly status: string;
  /** File mode after the change, e.g. 100644 or 120000 (symlink). */
  readonly mode: string;
  readonly path: string;
}

/** Reads `git diff --cached --raw --no-renames -z`. NUL separators keep odd file names intact. */
export function parseRawDiff(raw: string): FileChange[] {
  const parts = raw.split("\0").filter((part) => part !== "");
  const changes: FileChange[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [, mode = "", , , status = ""] = (parts[i] ?? "").split(" ");
    changes.push({ status: status.slice(0, 1), mode, path: parts[i + 1] ?? "" });
  }
  return changes;
}

export function pathProblems(task: Task, changes: readonly FileChange[]): string[] {
  const allowed = ALLOWED_PATHS[task] ?? [];
  return changes.flatMap((change) => {
    if (!allowed.some((pattern) => pattern.test(change.path))) {
      return [`\`${change.path}\` is outside what the ${task} task may change`];
    }
    if (!["100644", "000000"].includes(change.mode)) {
      return [`\`${change.path}\` has file mode ${change.mode}; only regular files are allowed`];
    }
    return HIDDEN_RULES.test(change.path) ? [`\`${change.path}\` can change how other files are read`] : [];
  });
}

function removedTestLines(diff: string): string[] {
  return diff
    .split("\n")
    .filter((line) => line.startsWith("-") && !line.startsWith("--- "))
    .map((line) => line.slice(1).trim())
    .filter((line) => line !== "" && !/^(import\b|\/\/|\/?\*|\}? from )/.test(line));
}

/**
 * "Never edit or delete existing tests." Lines may be added; the only lines that may disappear from
 * an existing test file are blank lines, imports and comments. Expects `git diff --text -U0 -- tests/`
 * from main to the result. For a rework, `already` is the same diff from main to the PR as it was: what a
 * person changed there before is not the agent's doing.
 */
export function testEditProblems(diff: string, already = ""): string[] {
  const removed = removedTestLines(diff);
  for (const line of removedTestLines(already)) {
    const at = removed.indexOf(line);
    if (at !== -1) removed.splice(at, 1);
  }
  return removed.length === 0 ? [] : [`existing test lines were changed or removed, e.g. \`${removed[0]}\``];
}

export function deletedTestProblems(changes: readonly FileChange[], existing: readonly string[]): string[] {
  return changes
    .filter((change) => change.status === "D" && existing.includes(change.path))
    .map((change) => `\`${change.path}\` was deleted`);
}

/** Reads `git diff --numstat -z`. Binary content shows as "-" and cannot be reviewed as text. */
export function binaryProblems(numstat: string): string[] {
  const binary = numstat.split("\0").filter((line) => line.startsWith("-\t-\t"));
  return binary.map((line) => `\`${line.slice(4)}\` is not a text file`);
}

// ---------------------------------------------------------------------------------------------
// The watchdog. Events get lost (cancelled runs, outages, crashed jobs); time does not.

export interface WorkItem {
  readonly kind: "issue" | "pr";
  readonly number: number;
  readonly labels: readonly string[];
  /** Minutes since the item entered its current state. */
  readonly minutes: number;
  /** Issues: an open agent PR exists for it. PRs: the current head commit has a review verdict. */
  readonly progressed: boolean;
  /** How often the watchdog already restarted this item. */
  readonly restarts: number;
}

export type Sweep =
  | { readonly action: "none" }
  | { readonly action: "restart"; readonly label: string; readonly reason: string }
  | { readonly action: "hand-over"; readonly remove: readonly string[]; readonly reason: string };

const STALE_MINUTES = 90;
const MAX_RESTARTS = 2;

/** The label whose "labeled" event starts the step this item is waiting for, if it is waiting. */
function waitingFor(item: WorkItem): string | undefined {
  if (item.labels.includes("ready-for-human")) return undefined;
  if (item.kind === "issue") return item.labels.includes("needs-triage") ? "needs-triage" : undefined;
  if (!item.labels.includes("agent")) return undefined;
  if (item.labels.includes("needs-rework")) return "needs-rework";
  return item.progressed ? undefined : "agent";
}

export function sweep(item: WorkItem): Sweep {
  if (item.minutes < STALE_MINUTES) return { action: "none" };
  if (item.kind === "issue" && item.labels.includes("agent:in-progress") && !item.progressed) {
    const reason = "The implement run ended without a pull request.";
    return { action: "hand-over", remove: ["agent:in-progress"], reason };
  }
  const label = waitingFor(item);
  if (label === undefined) return { action: "none" };
  if (item.restarts >= MAX_RESTARTS) {
    const reason = `Still waiting on \`${label}\` after ${MAX_RESTARTS} restarts.`;
    return { action: "hand-over", remove: label === "agent" ? [] : [label], reason };
  }
  return { action: "restart", label, reason: `No progress on \`${label}\` for ${item.minutes} minutes.` };
}

// ---------------------------------------------------------------------------------------------
// The throttle.

export interface Capacity {
  readonly maxWip: number;
  readonly inProgress: number;
  readonly openAgentPrs: number;
  readonly mainIsGreen: boolean;
  /** Somebody or something is already working on an open ci-failure issue. */
  readonly repairRunning: boolean;
}

export interface ReadyIssue {
  readonly number: number;
  readonly createdAt: string;
  readonly labels: readonly string[];
}

/**
 * Oldest first, repairs of main before anything else. While main is red only one repair starts, even
 * when all slots are taken: the PRs that hold them cannot be merged until main is green again.
 */
export function pickIssues(ready: readonly ReadyIssue[], capacity: Capacity): number[] {
  if (capacity.maxWip === 0) return [];
  const isRepair = (issue: ReadyIssue): boolean => issue.labels.includes("ci-failure");
  const free = Math.max(0, capacity.maxWip - capacity.inProgress - capacity.openAgentPrs);
  const slots = capacity.mainIsGreen ? free : capacity.repairRunning ? 0 : 1;
  return ready
    .filter((issue) => capacity.mainIsGreen || isRepair(issue))
    .toSorted((a, b) => Number(isRepair(b)) - Number(isRepair(a)) || a.createdAt.localeCompare(b.createdAt))
    .slice(0, slots)
    .map((issue) => issue.number);
}
