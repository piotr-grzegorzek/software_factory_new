/* eslint-disable @typescript-eslint/explicit-function-return-type -- one-line stubs */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as GitHub from "../../scripts/factory/github.ts";
import { publish } from "../../scripts/factory/publish.ts";
import { api, artifact, BOT, change, git, handedOver, out, RED, remoteBranches, useRepository } from "./sandbox.ts";

vi.mock("../../scripts/factory/github.ts", async (original) => {
  return (await import("./sandbox.ts")).fakeGitHub(await original<typeof GitHub>());
});

const done = { status: "done", kind: "fix", title: "Keep the sign", body: "## Summary\nDone <!-- factory:x -->" };
describe("publishing an implement run", () => {
  beforeEach(useRepository);

  it("pushes the branch, opens a draft PR with measured evidence and releases the issue", () => {
    artifact("result.json", done);
    change({ "src/a.ts": "export const a = 2;\n", "tests/b.test.ts": "// new\n" });
    publish("implement", "7", out());
    expect(remoteBranches()).toContain("refs/heads/agent/7-keep-the-sign-99");
    expect(git("log", "-1", "--format=%an", git("rev-parse", "origin/agent/7-keep-the-sign-99"))).toBe(BOT);
    expect(api.pulls[0]).toMatchObject({ title: "fix: Keep the sign (#7)", head: "agent/7-keep-the-sign-99" });
    expect(api.pulls[0]?.body).toContain("Closes #7");
    expect(api.pulls[0]?.body).toContain("The tests fail without the change");
    expect(api.pulls[0]?.body).toContain("<!-- factory:cost usd=0.5000 -->");
    expect(api.pulls[0]?.body).not.toContain("<!-- factory:x");
    expect(api.relabels).toEqual([
      { number: 50, add: ["agent"] },
      { number: 7, remove: ["agent:in-progress"] },
    ]);
  });

  it.each([
    ["the gate is red", () => artifact("evidence.json", { check: RED })],
    ["there is no change", () => artifact("change.patch", "")],
    ["the agent gave up", () => artifact("result.json", { ...done, status: "stuck" })],
    ["the agent crashed", () => artifact("result.json", "")],
    ["the result has the wrong shape", () => artifact("result.json", { status: "done" })],
  ])("hands over to a person when %s", (_name, breakIt) => {
    artifact("result.json", done);
    change({ "src/a.ts": "export const a = 2;\n" });
    breakIt();
    publish("implement", "7", out());
    expect(api.pulls).toEqual([]);
    handedOver(7);
  });

  it("passes on why a run was not started", () => {
    publish("implement", "7", out(), "PR #9 is already open for this issue.");
    expect(api.comments[0]?.body).toContain("PR #9 is already open");
    handedOver(7);
  });
});
