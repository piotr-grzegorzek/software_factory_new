#!/usr/bin/env node
// The factory's heartbeat, without an LLM: first the watchdog, then the throttle.
// It works from the state on GitHub, not from the event that started it, so running it twice or
// late is harmless. Usage: tick.ts
import { issueOfBranch } from "./context.ts";
import * as github from "./github.ts";
import {
  countSinceHandOver,
  factoryComments,
  ISSUE_STATES,
  isTrustedAuthor,
  pickIssues,
  sweep,
  type WorkItem,
} from "./policy.ts";

type Snapshot = readonly github.PullRequest[];

const minutesSince = (...dates: (string | undefined)[]): number => {
  const latest = Math.max(...dates.map((date) => (date === undefined ? 0 : Date.parse(date))));
  return Math.floor((Date.now() - latest) / 60_000);
};

function describeIssue(issue: github.Issue, open: Snapshot): WorkItem {
  const label = issue.labels.includes("agent:in-progress") ? "agent:in-progress" : "needs-triage";
  return {
    kind: "issue",
    number: issue.number,
    labels: issue.labels,
    minutes: minutesSince(github.labeledAt(issue.number, label) ?? issue.createdAt),
    progressed: github.openPullRequestFor(issue.number, open) !== undefined,
    restarts: countSinceHandOver(github.getComments(issue.number), github.botLogin(), "watchdog"),
  };
}

function describePullRequest(issue: github.Issue, pr: github.PullRequest): WorkItem {
  const comments = github.getComments(issue.number);
  const reviews = factoryComments(comments, github.botLogin(), "review verdict=");
  const label = issue.labels.includes("needs-rework") ? "needs-rework" : "agent";
  return {
    kind: "pr",
    number: issue.number,
    labels: issue.labels,
    minutes: minutesSince(github.labeledAt(issue.number, label), github.commitDate(pr.head.sha)),
    progressed: reviews.some((comment) => comment.body.includes(`sha=${pr.head.sha}`)),
    restarts: countSinceHandOver(comments, github.botLogin(), "watchdog"),
  };
}

function handOver(number: number, remove: readonly string[], reason: string): void {
  github.comment(number, `<!-- factory:stuck -->\n${reason} Handing over to a person.`);
  github.relabel(number, { remove, add: ["ready-for-human"] });
  github.report(`#${number}: handed over. ${reason}`);
}

function act(item: WorkItem): void {
  const decision = sweep(item);
  if (decision.action === "hand-over") handOver(item.number, decision.remove, decision.reason);
  if (decision.action !== "restart") return;
  github.comment(item.number, `<!-- factory:watchdog -->\n${decision.reason} Restarting it.`);
  github.relabel(item.number, { remove: [decision.label], add: [decision.label] });
  github.report(`#${item.number}: restarted ${decision.label}`);
}

function watchdog(items: readonly github.Issue[], open: Snapshot): void {
  // An outsider's issue stays in needs-triage until a maintainer decides to start it. Once it is in
  // progress somebody approved it, and it takes a slot like any other.
  const isWaiting = (item: github.Issue): boolean =>
    item.labels.includes("agent:in-progress") ||
    (item.labels.includes("needs-triage") && isTrustedAuthor(item, github.botLogin()));
  for (const item of items) {
    const pr = open.find((candidate) => candidate.number === item.number);
    if (pr !== undefined && item.labels.includes("agent") && github.isOwnBranch(pr)) {
      act(describePullRequest(item, pr));
    } else if (pr === undefined && isWaiting(item)) {
      act(describeIssue(item, open));
    }
  }
}

const WEEK = 7 * 24 * 60;

/** A closed, unmerged agent PR sends its issue back to a person instead of leaving it without a label. */
function abandoned(items: readonly github.Issue[], open: Snapshot): void {
  const candidates = github
    .pullRequests("closed")
    .filter((pr) => pr.merged_at === null && github.isOwnBranch(pr) && minutesSince(pr.closed_at ?? undefined) < WEEK);
  for (const pr of candidates) {
    const issue = items.find((item) => !item.isPullRequest && item.number === issueOfBranch(pr.head.ref));
    if (issue === undefined || issue.labels.some((label) => ISSUE_STATES.includes(label))) continue;
    if (github.openPullRequestFor(issue.number, open) !== undefined) continue;
    const reason = `PR #${pr.number} was closed without merging.`;
    // Said once: a person who then removes the label on purpose is not asked again.
    const told = factoryComments(github.getComments(issue.number), github.botLogin(), "stuck");
    if (!told.some((comment) => comment.body.includes(reason))) handOver(issue.number, [], reason);
  }
}

function dispatch(items: readonly github.Issue[], open: Snapshot): void {
  const issues = items.filter((item) => !item.isPullRequest);
  const agentPrs = items.filter((item) => item.isPullRequest && item.labels.includes("agent"));
  const main = github.latestCiRun(`branch=${github.env("DEFAULT_BRANCH")}&event=push`);
  const capacity = {
    maxWip: github.limit("FACTORY_MAX_WIP", 1),
    inProgress: issues.filter((item) => item.labels.includes("agent:in-progress")).length,
    // Nightly maintenance has its own limit of one open PR and must not block feature work.
    openAgentPrs: agentPrs.filter((item) => !item.labels.includes("factory:maintenance")).length,
    mainIsGreen: main === undefined || main.conclusion === "success",
    repairRunning: issues.some(
      (item) =>
        item.labels.includes("ci-failure") &&
        (item.labels.includes("agent:in-progress") || github.openPullRequestFor(item.number, open) !== undefined),
    ),
  };
  const waiting = issues.filter((item) => item.labels.includes("ready-for-agent"));
  const ready = waiting.filter((item) => item.openBlockers === 0);
  const blocked = waiting.filter((item) => item.openBlockers > 0);
  const numbers = (list: readonly number[]): string => list.map((n) => `#${n}`).join(", ") || "none";
  const picked = pickIssues(ready, capacity);
  github.report(
    `Waiting: ${ready.length}, blocked by other issues: ${numbers(blocked.map((item) => item.number))}, in progress: ${capacity.inProgress}, open agent PRs: ${capacity.openAgentPrs}, ` +
      `limit: ${capacity.maxWip}, main: ${capacity.mainIsGreen ? "green" : "RED, only repairs start"}, ` +
      `starting: ${numbers(picked)}`,
  );
  for (const number of picked) {
    github.relabel(number, { remove: ["ready-for-agent"], add: ["agent:in-progress"] });
  }
}

export function tick(): void {
  const open = github.pullRequests("open");
  const items = github.openItems();
  watchdog(items, open);
  abandoned(items, open);
  dispatch(github.openItems(), open); // read again: the watchdog may have changed labels
}

if (github.isMain(import.meta.url)) tick();
