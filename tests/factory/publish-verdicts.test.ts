import { writeFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as GitHub from "../../scripts/factory/github.ts";
import { evidenceSection, publish } from "../../scripts/factory/publish.ts";
import { api, artifact, base, change, git, GREEN, handedOver, out, useRepository } from "./sandbox.ts";

vi.mock("../../scripts/factory/github.ts", async (original) => {
  return (await import("./sandbox.ts")).fakeGitHub(await original<typeof GitHub>());
});

describe("publishing a review", () => {
  const finding = { pass: "spec", where: "src/a.ts:1", problem: "wrong sign", fix: "negate" };

  it("sends a failed PR to rework, removing the label first so the event fires again", () => {
    artifact("result.json", { verdict: "fail", summary: "No.", findings: [finding] });
    publish("review", "50", out());
    expect(api.comments[0]?.body).toMatch(new RegExp(`^<!-- factory:review verdict=fail sha=${base} -->`));
    expect(api.relabels).toEqual([{ number: 50, remove: ["review:passed", "needs-rework"], add: ["needs-rework"] }]);
  });

  it("does not let a pass hide findings", () => {
    artifact("result.json", { verdict: "pass", summary: "Fine.", findings: [finding] });
    publish("review", "50", out());
    expect(api.relabels[0]?.add).toEqual(["needs-rework"]);
  });

  it("does not mark a PR as passed while CI has sent it to rework", () => {
    api.pr.labels.push({ name: "needs-rework" });
    artifact("result.json", { verdict: "pass", summary: "Fine.", findings: [] });
    publish("review", "50", out());
    expect(api.relabels).toEqual([]);
  });

  it("drops a verdict about a commit that is no longer the head", () => {
    api.pr.head.sha = "f".repeat(40);
    artifact("result.json", { verdict: "pass", summary: "Fine.", findings: [] });
    publish("review", "50", out());
    expect(api.comments).toEqual([]);
  });
});

describe("publishing a rework", () => {
  beforeEach(() => {
    useRepository();
    artifact("result.json", { status: "done", body: "Fixed." });
  });

  it("pushes a new commit to the PR branch and counts the attempt", () => {
    change({ "src/a.ts": "export const a = 3;\n" });
    publish("rework", "50", out());
    expect(api.comments[0]?.body).toMatch(/^<!-- factory:rework -->/);
    expect(api.relabels).toEqual([{ number: 50, remove: ["needs-rework", "review:passed"] }]);
    expect(git("rev-parse", "origin/agent/7-x")).not.toBe(base);
  });

  it("may correct a test this PR added, but not one that main already had", () => {
    git("switch", "--quiet", "-c", "pr");
    writeFileSync("tests/new.test.ts", 'it("is new", () => {\n  expect(a).toBe(99);\n});\n');
    git("add", "--all");
    git("commit", "--quiet", "-m", "PR");
    git("push", "--quiet", "origin", "HEAD:refs/heads/agent/7-x");
    const head = git("rev-parse", "HEAD");
    api.pr.head.sha = head;
    vi.stubEnv("BASE_SHA", head);

    change({ "tests/a.test.ts": 'it("is one", () => {\n  expect(a).toBe(2);\n});\n' }, head);
    git("switch", "--quiet", "main");
    publish("rework", "50", out());
    handedOver(50);

    git("switch", "--quiet", "pr");
    change({ "tests/new.test.ts": 'it("is new", () => {\n  expect(a).toBe(1);\n});\n' }, head);
    git("switch", "--quiet", "main");
    publish("rework", "50", out());
    expect(git("show", "origin/agent/7-x:tests/new.test.ts")).toContain("toBe(1)");
  });

  it("notices an emptied test from main even when the PR added a similar one above it", () => {
    const isOne = (name: string): string => `it("${name}", () => {\n  expect(a).toBe(1);\n});\n`;
    git("switch", "--quiet", "-c", "pr");
    writeFileSync("tests/a.test.ts", isOne("is new") + isOne("is one"));
    git("add", "--all");
    git("commit", "--quiet", "-m", "PR");
    const head = git("rev-parse", "HEAD");
    api.pr.head.sha = head;
    vi.stubEnv("BASE_SHA", head);
    change({ "tests/a.test.ts": `${isOne("is new")}it("is one", () => {\n});\n` }, head);
    git("switch", "--quiet", "main");
    publish("rework", "50", out());
    handedOver(50);
  });

  it("hands over when the run disputes the findings and changes nothing", () => {
    publish("rework", "50", out());
    handedOver(50);
  });

  it("does not overwrite a commit somebody pushed in the meantime", () => {
    api.pr.head.sha = "f".repeat(40);
    change({ "src/a.ts": "export const a = 3;\n" });
    publish("rework", "50", out());
    expect(git("ls-remote", "origin", "refs/heads/agent/7-x")).toContain(base);
    handedOver(50);
  });
});

describe("publishing a triage", () => {
  it("sets exactly one state label", () => {
    artifact("result.json", { outcome: "ready-for-agent", comment: "Brief" });
    publish("triage", "7", out());
    expect(api.relabels[0]?.add).toEqual(["ready-for-agent"]);
    expect(api.relabels[0]?.remove).toContain("needs-info");
  });

  it("never approves work an outsider asked for without a maintainer", () => {
    api.issueAuthor = { author: "mallory", association: "NONE" };
    artifact("result.json", { outcome: "ready-for-agent", comment: "Brief" });
    publish("triage", "7", out());
    expect(api.relabels[0]?.add).toEqual(["ready-for-human"]);
    expect(api.comments[0]?.body).toContain("a maintainer decides");
  });
});

describe("publishing a CI diagnosis", () => {
  const diagnosis = { classification: "regression", title: "npm run check", body: "First error" };

  it("files one issue, and adds later failures to it, also when the diagnosis itself failed", () => {
    artifact("result.json", diagnosis);
    publish("ci-doctor", "123", out());
    expect(api.issues).toMatchObject([{ labels: ["ci-failure", "needs-triage"] }]);

    api.open.push({ number: 5, isPullRequest: false });
    publish("ci-doctor", "124", out());
    artifact("result.json", "");
    publish("ci-doctor", "125", out());
    expect(api.issues).toHaveLength(1);
    expect(api.comments.map((comment) => comment.number)).toEqual([5, 5]);
  });
});

describe("evidence", () => {
  it("warns when the tests pass without the change", () => {
    expect(evidenceSection({ check: GREEN, withoutFix: GREEN })).toContain("Warning");
  });
});
