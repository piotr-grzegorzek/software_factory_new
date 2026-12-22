/* eslint-disable @typescript-eslint/explicit-function-return-type -- one-line stubs */
// Real git repositories with a fake GitHub API, for testing the publisher. Import it in a test file and
// mock github.ts with fakeGitHub; the hooks below then run around every test of that file.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from "vitest";
import type * as GitHub from "../../scripts/factory/github.ts";

export const BOT = "my-factory[bot]";
export const api = {
  comments: [] as { number: number; body: string }[],
  relabels: [] as { number: number; remove?: readonly string[]; add?: readonly string[] }[],
  issues: [] as { title: string; labels: readonly string[] }[],
  pulls: [] as { title: string; body: string; head: string }[],
  pr: { head: { sha: "", ref: "agent/7-x", repo: { full_name: "o/r" } }, labels: [] as { name: string }[] },
  open: [] as { number: number; isPullRequest: boolean }[],
  issueAuthor: { author: "owner", association: "OWNER" },
};

/** GitHub's API replaced by the lists above; git itself stays real. */
export const fakeGitHub = (real: typeof GitHub) => ({
  ...real,
  comment: (number: number, body: string) => void api.comments.push({ number, body }),
  relabel: (number: number, change: object) => void api.relabels.push({ number, ...change }),
  createIssue: (issue: { title: string; labels: readonly string[] }) => api.issues.push(issue),
  createDraftPullRequest: (pr: { title: string; body: string; head: string }) => {
    api.pulls.push(pr);
    return 50;
  },
  getPullRequest: () => ({ ...api.pr, base: { repo: { full_name: "o/r" } } }),
  getIssue: () => api.issueAuthor,
  openItems: () => api.open,
  report: () => undefined,
  botLogin: () => BOT,
  botIdentity: () => ({ name: BOT, email: "1+bot@users.noreply.github.com" }),
});

const home = process.cwd();
let template = "";
let root = "";
export let base = "";
export const git = (...args: string[]): string => execFileSync("git", args, { encoding: "utf8", stdio: "pipe" }).trim();
export const out = (): string => join(root, "out");
export const artifact = (name: string, content: unknown): void => {
  writeFileSync(join(root, "out", name), typeof content === "string" ? content : JSON.stringify(content));
};

/** Makes the change in the working tree, saves it as the artifact's patch and takes it back. */
export function change(files: Record<string, string | null>, from = base): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(path, ".."), { recursive: true });
    if (content === null) rmSync(path);
    else writeFileSync(path, content);
  }
  git("add", "--all");
  const patch = execFileSync("git", ["diff", "--cached", "--binary", "--no-renames", from], { encoding: "utf8" });
  artifact("change.patch", patch);
  git("reset", "--quiet", "--hard", from);
}

/** Gives a test its own repository and remote. Tests that never touch git skip this. */
export function useRepository(): void {
  cpSync(template, root, { recursive: true });
  process.chdir(join(root, "work"));
  const origin = join(root, "origin.git").replaceAll("\\", "/");
  const config = readFileSync(".git/config", "utf8")
    .replace(/\tpushurl = .*\n/, "")
    .replace("ORIGIN", origin);
  writeFileSync(".git/config", config);
}

export const remoteBranches = (): string => git("ls-remote", "--heads", "origin");
export const RED = { ok: false, output: "1 failed" };
export const GREEN = { ok: true, output: "" };

/** Creating repositories is slow, so they are made once and copied for every test. */
beforeAll(() => {
  template = mkdtempSync(join(tmpdir(), "factory-template-"));
  mkdirSync(join(template, "out"));
  git("init", "--quiet", "--template=", "--bare", "--initial-branch=main", join(template, "origin.git"));
  git("init", "--quiet", "--template=", "--initial-branch=main", join(template, "work"));
  process.chdir(join(template, "work"));
  git("config", "user.name", "t");
  git("config", "user.email", "t@example.com");
  git("config", "core.autocrlf", "false");
  git("remote", "add", "origin", "ORIGIN");
  git("config", "remote.origin.pushurl", join(template, "origin.git"));
  mkdirSync("src");
  mkdirSync("tests");
  writeFileSync("src/a.ts", "export const a = 1;\n");
  writeFileSync("tests/a.test.ts", 'it("is one", () => {\n  expect(a).toBe(1);\n});\n');
  git("add", "--all");
  git("commit", "--quiet", "-m", "base");
  git("push", "--quiet", "origin", "main", "main:refs/heads/agent/7-x");
  base = git("rev-parse", "HEAD");
  process.chdir(home);
});

afterAll(() => rmSync(template, { recursive: true, force: true }));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-test-"));
  mkdirSync(join(root, "out"));
  for (const calls of [api.comments, api.relabels, api.issues, api.pulls, api.open, api.pr.labels]) calls.length = 0;
  api.pr.head.sha = base;
  api.issueAuthor = { author: "owner", association: "OWNER" };
  vi.stubEnv("RUN_URL", "https://example.com/run");
  vi.stubEnv("BASE_SHA", base);
  vi.stubEnv("HEAD_SHA", base);
  vi.stubEnv("DEFAULT_BRANCH", "main");
  vi.stubEnv("GITHUB_RUN_ID", "99");
  artifact("usage.json", { usd: 0.5, turns: 12 });
  artifact("evidence.json", { check: GREEN, withoutFix: RED });
});

afterEach(() => {
  process.chdir(home);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

export const handedOver = (number: number): void => {
  expect(api.relabels.at(-1)).toMatchObject({ number, add: ["ready-for-human"] });
  expect(api.comments.at(-1)?.body).toMatch(/^<!-- factory:stuck -->/);
};
