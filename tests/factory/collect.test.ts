import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { collect, testWithoutFix, usageFrom } from "../../scripts/factory/collect.ts";

const home = process.cwd();
let root = "";
const git = (...args: string[]): string => execFileSync("git", args, { encoding: "utf8", stdio: "pipe" }).trim();

afterEach(() => {
  process.chdir(home);
  vi.unstubAllEnvs();
  rmSync(join(root, "node_modules"), { force: true }); // the link only, never what it points to
  rmSync(root, { recursive: true, force: true });
});

function repository(): string {
  root = realpathSync(mkdtempSync(join(tmpdir(), "factory-collect-")));
  symlinkSync(resolve(home, "node_modules"), join(root, "node_modules"), "junction");
  process.chdir(root);
  git("init", "--quiet", "--template=");
  for (const [key, value] of Object.entries({ "user.name": "t", "user.email": "t@example.com" })) {
    git("config", key, value);
  }
  mkdirSync("src");
  mkdirSync("tests");
  writeFileSync(".gitignore", "node_modules\n.factory-run\n");
  writeFileSync("package.json", '{ "type": "module" }\n');
  writeFileSync("src/a.ts", "export const a = 1;\n");
  git("add", "--all");
  git("commit", "--quiet", "-m", "base");
  return git("rev-parse", "HEAD");
}

const testThat = (expected: number): string =>
  `import { expect, it } from "vitest";\nimport { a } from "../src/a.ts";\nit("has the value", () => expect(a).toBe(${expected}));\n`;

describe("proof that a test catches the bug", () => {
  it("runs the new tests against the old source, and leaves the working tree alone", { timeout: 60_000 }, async () => {
    const base = repository();
    writeFileSync("src/a.ts", "export const a = 2;\n");
    writeFileSync("tests/a.test.ts", testThat(2));
    const red = await testWithoutFix(base);
    writeFileSync("tests/a.test.ts", testThat(1));
    const green = await testWithoutFix(base);

    expect(red.ok).toBe(false);
    expect(red.output).toContain("has the value");
    expect(green.ok).toBe(true);
    expect(git("worktree", "list").split("\n")).toHaveLength(1);
    expect(git("status", "--porcelain")).toContain("src/a.ts");
  });
});

describe("the patch of a rework", () => {
  it("leaves out main's version of the files claude-code-action restores", { timeout: 60_000 }, async () => {
    const base = repository();
    vi.stubEnv("FACTORY_TASK", "rework");
    writeFileSync("src/a.ts", "export const a = 2;\n");
    writeFileSync("AGENTS.md", "from main\n");
    mkdirSync(".claude");
    writeFileSync(".claude/settings.json", "{}\n");
    await collect(base);
    const patch = readFileSync(".factory-run/out/change.patch", "utf8");
    expect(patch.match(/^diff --git .*$/gm)).toEqual(["diff --git a/src/a.ts b/src/a.ts"]);
  });
});

describe("usage", () => {
  it("reads cost and turns from the last result, and reports zero when there is no file", () => {
    root = mkdtempSync(join(tmpdir(), "factory-usage-"));
    const file = join(root, "execution.json");
    const result = { type: "result", total_cost_usd: 0.25, num_turns: 9 };
    writeFileSync(file, JSON.stringify([{ type: "system" }, result]));
    expect(usageFrom(file)).toEqual({ usd: 0.25, turns: 9 });
    expect(usageFrom(join(root, "missing.json"))).toEqual({ usd: 0, turns: 0 });
  });
});
