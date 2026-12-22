import { describe, expect, it } from "vitest";
import { diagnose, type Snapshot, verdict } from "../../scripts/factory/doctor.ts";
import type { PullRequest } from "../../scripts/factory/github.ts";
import type { Comment } from "../../scripts/factory/policy.ts";
import { costOf, describe as factsOf, median, renderReport } from "../../scripts/factory/metrics.ts";

const BOT = "my-factory[bot]";

const HEALTHY: Snapshot = {
  rules: [
    { type: "non_fast_forward" },
    { type: "pull_request", parameters: { required_approving_review_count: 1, require_code_owner_review: true } },
    {
      type: "required_status_checks",
      parameters: { required_status_checks: [{ context: "check" }, { context: "factory" }] },
    },
  ],
  codeownersErrors: 0,
  workflows: [{ name: "CI", state: "active" }],
  scheduledRuns: 3,
  variables: { FACTORY_APP_ID: "1", FACTORY_BOT_LOGIN: BOT, FACTORY_MAX_WIP: "1" },
  secretNames: ["ANTHROPIC_API_KEY", "FACTORY_APP_PRIVATE_KEY"],
  labels: ["agent"],
  wantedLabels: ["agent"],
  unpinnedActions: [],
  dependencyGraph: true,
  nodeMajor: 22,
  dependenciesInstalled: true,
};

const failing = (change: Partial<Snapshot>): string[] =>
  diagnose({ ...HEALTHY, ...change })
    .filter((check) => check.ok !== true)
    .map((check) => check.name);

describe("factory doctor", () => {
  it("ends with one clear line when everything is in place", () => {
    expect(verdict(diagnose(HEALTHY))).toBe("Factory ready.");
  });

  it("notices that main has no rules at all", () => {
    expect(failing({ rules: [] })).toHaveLength(4);
  });

  it("notices disabled workflows, dead schedules and invalid code owners", () => {
    const workflows = [{ name: "factory: heartbeat", state: "disabled_fork" }];
    expect(failing({ workflows, scheduledRuns: 0, codeownersErrors: 8 })).toEqual([
      "CODEOWNERS names people with write access",
      "every workflow is enabled",
      "scheduled workflows really run",
    ]);
  });

  it("never says ready about something it could not check", () => {
    const checks = diagnose({ ...HEALTHY, secretNames: null });
    expect(verdict(checks)).toBe("Factory NOT confirmed: 1 could not be checked with this login.");
  });
});

describe("factory metrics", () => {
  const comment = (author: string, body: string): Comment => ({ author, association: "NONE", body, createdAt: "" });
  const pr = {
    created_at: "2026-12-01T00:00:00Z",
    closed_at: "2026-12-01T06:00:00Z",
    merged_at: "2026-12-01T06:00:00Z",
    body: "<!-- factory:cost usd=1.5000 -->",
  } as PullRequest;

  it("counts reviews, rework and cost only from the factory's bot", () => {
    const facts = factsOf(
      pr,
      [
        comment(BOT, "<!-- factory:review verdict=fail sha=a -->\n<!-- factory:cost usd=0.2500 -->"),
        comment(BOT, "<!-- factory:rework -->"),
        comment(BOT, "<!-- factory:review verdict=pass sha=b -->"),
        comment("my-factory", "<!-- factory:review verdict=fail -->\n<!-- factory:cost usd=999 -->"),
      ],
      BOT,
    );
    expect(facts).toMatchObject({ reviews: 2, failedReviews: 1, reworks: 1, usd: 1.75, hoursToMerge: 6 });
  });

  it("reports without dividing by zero when nothing happened yet", () => {
    const report = renderReport(28, [], [], 2);
    expect(report).not.toContain("NaN");
    expect(report).toContain("| Waiting for a person now | 2 |");
    expect(costOf([])).toBe(0);
    expect(median([])).toBeUndefined();
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});
