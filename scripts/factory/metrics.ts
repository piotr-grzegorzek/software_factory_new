#!/usr/bin/env node
// Weekly factory report, no model involved. Counts only what the factory's own bot wrote.
// Usage: metrics.ts [--days 28] [--post]
import * as github from "./github.ts";
import { type Comment, factoryComments } from "./policy.ts";

export interface PullRequestFacts {
  readonly merged: boolean;
  readonly closed: boolean;
  readonly hoursToMerge: number | undefined;
  readonly reviews: number;
  readonly failedReviews: number;
  readonly reworks: number;
  readonly usd: number;
}

export interface Runs {
  readonly name: string;
  readonly failed: number;
}

/** Adds up the last `<!-- factory:cost usd=… -->` of each text. */
export function costOf(texts: readonly string[]): number {
  const costs = texts.flatMap((text) => [...text.matchAll(/<!-- factory:cost usd=(\d+(?:\.\d+)?) -->/g)].slice(-1));
  return costs.reduce((sum, match) => sum + Number(match[1]), 0);
}

export function describe(pr: github.PullRequest, comments: readonly Comment[], bot: string): PullRequestFacts {
  const own = comments.filter((comment) => comment.author === bot);
  const hours = (to: string): number => (Date.parse(to) - Date.parse(pr.created_at)) / 3_600_000;
  return {
    merged: pr.merged_at !== null,
    closed: pr.closed_at !== null,
    hoursToMerge: pr.merged_at === null ? undefined : hours(pr.merged_at),
    reviews: factoryComments(own, bot, "review").length,
    failedReviews: factoryComments(own, bot, "review verdict=fail").length,
    reworks: factoryComments(own, bot, "rework").length,
    usd: costOf([pr.body ?? "", ...own.map((comment) => comment.body)]),
  };
}

const percent = (part: number, whole: number): string => (whole === 0 ? "–" : `${Math.round((100 * part) / whole)}%`);

export function median(values: readonly number[]): number | undefined {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  if (sorted.length === 0) return undefined;
  if (!Number.isInteger(middle)) return sorted[Math.floor(middle)];
  return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

export function renderReport(
  days: number,
  prs: readonly PullRequestFacts[],
  runs: readonly Runs[],
  waiting: number,
): string {
  const merged = prs.filter((pr) => pr.merged);
  const decided = prs.filter((pr) => pr.closed);
  const reviewed = prs.filter((pr) => pr.reviews > 0);
  const firstTime = reviewed.filter((pr) => pr.failedReviews === 0);
  const usd = prs.reduce((sum, pr) => sum + pr.usd, 0);
  const toMerge = median(merged.flatMap((pr) => pr.hoursToMerge ?? []));
  const rows: [string, string | number, string][] = [
    ["Waiting for a person now", waiting, "Clear this before raising FACTORY_MAX_WIP"],
    ["Agent PRs opened", prs.length, ""],
    ["Merged, of those decided", percent(merged.length, decided.length), "Low: improve briefs before adding volume"],
    ["Median hours from open to merge", toMerge?.toFixed(1) ?? "–", "Your review time is the real limit"],
    ["Passed review the first time", percent(firstTime.length, reviewed.length), "Low: briefs or standards need work"],
    ["Rework runs", prs.reduce((sum, pr) => sum + pr.reworks, 0), ""],
    ["Model cost on agent PRs", `$${usd.toFixed(2)}`, "Triage and maintenance are not included"],
    ["Cost per merged PR", merged.length === 0 ? "–" : `$${(usd / merged.length).toFixed(2)}`, ""],
  ];
  const table = rows.map(([name, value, note]) => `| ${name} | ${value} | ${note} |`);
  const broken = runs.map((run) => `| ${run.name} | ${run.failed} |`);
  return [
    `## Factory metrics, last ${days} days`,
    "",
    "| Metric | Value | How to read it |",
    "| --- | --- | --- |",
    ...table,
    "",
    ...(broken.length === 0
      ? ["No failed workflow runs."]
      : ["| Workflow | Failed runs |", "| --- | --- |", ...broken]),
  ].join("\n");
}

function main(args: readonly string[]): void {
  const at = args.indexOf("--days");
  const days = (at === -1 ? 0 : Number(args[at + 1])) || 28;
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const bot = github.env("FACTORY_BOT_LOGIN");
  const hasLabel = (pr: github.PullRequest, name: string): boolean => pr.labels.some((label) => label.name === name);
  const isAgentPr = (pr: github.PullRequest): boolean =>
    pr.created_at >= since && github.isOwnBranch(pr) && hasLabel(pr, "agent") && !hasLabel(pr, "factory:maintenance");
  const prs = [...github.pullRequests("open"), ...github.pullRequests("closed", 3)].filter(isAgentPr);
  const facts = prs.map((pr) => describe(pr, github.getComments(pr.number), bot));
  const report = renderReport(days, facts, github.failedRunsSince(since), github.openItems("ready-for-human").length);
  github.report(report);
  if (!args.includes("--post")) return;
  const issue = github.openItems("factory:metrics").find((item) => !item.isPullRequest);
  if (issue === undefined) github.createIssue({ title: "Factory metrics", body: report, labels: ["factory:metrics"] });
  else github.comment(issue.number, report);
}

if (github.isMain(import.meta.url)) main(process.argv.slice(2));
