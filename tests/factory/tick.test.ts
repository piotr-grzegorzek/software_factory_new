/* eslint-disable @typescript-eslint/explicit-function-return-type -- one-line stubs */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as GitHub from "../../scripts/factory/github.ts";
import { tick } from "../../scripts/factory/tick.ts";

const BOT = "my-factory[bot]";
const NOW = Date.parse("2026-12-01T12:00:00Z");
const minutesAgo = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString();

const state = vi.hoisted(() => ({
  items: [] as object[],
  open: [] as object[],
  comments: [] as object[],
  labeledAt: "",
  main: "success",
  closed: [] as object[],
  relabels: [] as unknown[],
  said: [] as string[],
}));

vi.mock("../../scripts/factory/github.ts", async (original) => ({
  ...(await original<typeof GitHub>()),
  openItems: () => state.items,
  pullRequests: (which: string) => (which === "open" ? state.open : state.closed),
  getComments: () => state.comments,
  labeledAt: () => state.labeledAt,
  commitDate: () => state.labeledAt,
  latestCiRun: () => ({ id: 1, conclusion: state.main }),
  botLogin: () => BOT,
  comment: (_number: number, body: string) => void state.said.push(body),
  relabel: (number: number, change: object) => void state.relabels.push({ number, ...change }),
  report: () => undefined,
}));

const issue = (number: number, labels: string[], more: object = {}): object => ({
  number,
  labels,
  createdAt: minutesAgo(5000 - number),
  author: "owner",
  association: "OWNER",
  isPullRequest: false,
  openBlockers: 0,
  ...more,
});

const pullRequest = (number: number, ref: string, more: object = {}): object => ({
  number,
  head: { sha: "abc", ref, repo: { full_name: "o/r" } },
  base: { repo: { full_name: "o/r" } },
  merged_at: null,
  ...more,
});

const start = (number: number): object => ({ number, remove: ["ready-for-agent"], add: ["agent:in-progress"] });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.stubEnv("DEFAULT_BRANCH", "main");
  vi.stubEnv("FACTORY_MAX_WIP", "1");
  Object.assign(state, { items: [], open: [], closed: [], comments: [], relabels: [], said: [], main: "success" });
  state.labeledAt = minutesAgo(5);
});

describe("dispatch", () => {
  it("starts the oldest ready issue and respects the limit", () => {
    state.items = [issue(8, ["ready-for-agent"]), issue(3, ["ready-for-agent"])];
    tick();
    expect(state.relabels).toEqual([start(3)]);
  });

  it("does not start an issue that still waits for another one", () => {
    state.items = [issue(3, ["ready-for-agent"], { openBlockers: 1 }), issue(8, ["ready-for-agent"])];
    tick();
    expect(state.relabels).toEqual([start(8)]);
  });

  it("starts nothing while an agent PR waits for its human, but ignores maintenance PRs", () => {
    const ready = issue(3, ["ready-for-agent"]);
    state.items = [ready, issue(9, ["agent", "review:passed", "ready-for-human"], { isPullRequest: true })];
    tick();
    expect(state.relabels).toEqual([]);
    state.items = [ready, issue(9, ["agent", "factory:maintenance", "ready-for-human"], { isPullRequest: true })];
    tick();
    expect(state.relabels).toEqual([start(3)]);
  });

  it("starts only the repair while main is red, even when a PR holds the only slot", () => {
    state.main = "failure";
    state.items = [
      issue(3, ["ready-for-agent"]),
      issue(8, ["ready-for-agent", "ci-failure"]),
      issue(9, ["agent", "review:passed", "ready-for-human"], { isPullRequest: true }),
    ];
    tick();
    expect(state.relabels).toEqual([start(8)]);
  });
});

describe("a limit of zero", () => {
  it("lets open work finish without starting anything", () => {
    vi.stubEnv("FACTORY_MAX_WIP", "0");
    state.items = [issue(3, ["ready-for-agent"])];
    tick();
    expect(state.relabels).toEqual([]);
  });

  it("does not guess when the limit is not a number", () => {
    vi.stubEnv("FACTORY_MAX_WIP", "two");
    expect(() => tick()).toThrow("FACTORY_MAX_WIP must be a whole number");
  });
});

describe("watchdog", () => {
  it("frees the slot of an implement run that died without a pull request", () => {
    state.labeledAt = minutesAgo(120);
    state.items = [issue(3, ["agent:in-progress"])];
    tick();
    expect(state.relabels).toEqual([{ number: 3, remove: ["agent:in-progress"], add: ["ready-for-human"] }]);
    expect(state.said[0]).toMatch(/^<!-- factory:stuck -->/);
  });

  it("also frees the slot when an outsider wrote the issue, because somebody approved it", () => {
    state.labeledAt = minutesAgo(120);
    state.items = [issue(3, ["agent:in-progress"], { author: "stranger", association: "NONE" })];
    tick();
    expect(state.relabels).toEqual([{ number: 3, remove: ["agent:in-progress"], add: ["ready-for-human"] }]);
  });

  it("does not take a branch of a fork for the factory's own work", () => {
    state.labeledAt = minutesAgo(120);
    state.items = [issue(3, ["agent:in-progress"])];
    const fork = { head: { sha: "x", ref: "agent/3-fake", repo: { full_name: "evil/r" } } };
    state.open = [pullRequest(9, "agent/3-fake", fork)];
    tick();
    expect(state.relabels).toHaveLength(1);
  });

  it("restarts a lost review, but never an outsider's triage", () => {
    state.labeledAt = minutesAgo(120);
    state.open = [pullRequest(9, "agent/3-x")];
    state.items = [
      issue(9, ["agent"], { isPullRequest: true }),
      issue(4, ["needs-triage"], { author: "stranger", association: "NONE" }),
    ];
    tick();
    expect(state.relabels).toEqual([{ number: 9, remove: ["agent"], add: ["agent"] }]);
  });

  it("leaves a reviewed commit alone and ignores a verdict written by somebody else", () => {
    state.labeledAt = minutesAgo(120);
    state.open = [pullRequest(9, "agent/3-x")];
    state.items = [issue(9, ["agent"], { isPullRequest: true })];
    const verdict = { body: "<!-- factory:review verdict=pass sha=abc -->", createdAt: "", association: "NONE" };
    state.comments = [{ ...verdict, author: BOT }];
    tick();
    expect(state.relabels).toEqual([]);
    state.comments = [{ ...verdict, author: "my-factory" }];
    tick();
    expect(state.relabels).toHaveLength(1);
  });
});

describe("a closed agent pull request", () => {
  const closed = (more: object = {}): object => pullRequest(9, "agent/3-x", { closed_at: minutesAgo(60), ...more });

  it("sends its issue back to a person on any later tick, so a lost event does no harm", () => {
    state.items = [issue(3, [])];
    state.closed = [closed()];
    tick();
    expect(state.relabels).toEqual([{ number: 3, remove: [], add: ["ready-for-human"] }]);
    expect(state.said[0]).toContain("PR #9 was closed without merging.");
  });

  it("says so once, and leaves an issue alone that has moved on", () => {
    state.closed = [closed()];
    state.items = [issue(3, ["needs-info"])];
    tick();
    state.items = [issue(3, [])];
    state.comments = [
      {
        author: BOT,
        association: "NONE",
        createdAt: "",
        body: "<!-- factory:stuck -->\nPR #9 was closed without merging.",
      },
    ];
    tick();
    state.comments = [];
    state.closed = [closed({ merged_at: minutesAgo(60) }), closed({ closed_at: minutesAgo(60 * 24 * 30) })];
    tick();
    expect(state.relabels).toEqual([]);
  });
});
