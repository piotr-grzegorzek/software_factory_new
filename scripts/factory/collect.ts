#!/usr/bin/env node
// Runs after the agent, still in the untrusted job. Turns the working tree into a patch and gathers
// evidence that does not depend on what the agent says: does the gate pass, and do the new tests
// really fail without the change? Usage: collect.ts <base-sha>
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isMain, run } from "./github.ts";

const OUT = ".factory-run/out";

export interface CommandResult {
  readonly ok: boolean;
  readonly output: string;
}

export interface Evidence {
  /** `npm run check` on the changed tree. */
  readonly check: CommandResult;
  /** The new tests against the old source. `ok: false` is what we hope for: red before green. */
  readonly withoutFix?: CommandResult;
}

function execute(command: string, cwd: string): Promise<CommandResult> {
  return new Promise((done) => {
    const child = spawn(command, { cwd, shell: true, env: { ...process.env, NO_COLOR: "1", CI: "1" } });
    let output = "";
    const keep = (chunk: Buffer): void => {
      output = (output + chunk.toString()).slice(-6000);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("close", (code) => done({ ok: code === 0, output: output.trim() }));
  });
}

/** Old source, new tests: a copy of the base commit with only tests/ taken from the change. */
export async function testWithoutFix(base: string): Promise<CommandResult> {
  const directory = join(mkdtempSync(join(tmpdir(), "factory-")), "base");
  try {
    run("git", ["worktree", "add", "--quiet", "--detach", directory, base]);
    rmSync(join(directory, "tests"), { recursive: true, force: true });
    cpSync("tests", join(directory, "tests"), { recursive: true });
    symlinkSync(resolve("node_modules"), join(directory, "node_modules"), "junction");
    return await execute("npx vitest run", directory);
  } finally {
    rmSync(join(directory, "node_modules"), { force: true });
    run("git", ["worktree", "remove", "--force", directory]);
  }
}

export async function gatherEvidence(base: string, changed: readonly string[]): Promise<Evidence> {
  const touchesTests = changed.some((path) => path.startsWith("tests/"));
  const touchesSource = changed.some((path) => path.startsWith("src/"));
  const [check, withoutFix] = await Promise.all([
    execute("npm run check", process.cwd()),
    touchesTests && touchesSource ? testWithoutFix(base) : undefined,
  ]);
  return withoutFix === undefined ? { check } : { check, withoutFix };
}

interface Usage {
  readonly usd: number;
  readonly turns: number;
}

/** Cost and turns from the action's execution file. The file itself is never uploaded: it holds full logs. */
export function usageFrom(executionFile: string | undefined): Usage {
  if (executionFile === undefined || !existsSync(executionFile)) return { usd: 0, turns: 0 };
  interface Message {
    readonly type?: string;
    readonly total_cost_usd?: number;
    readonly num_turns?: number;
  }
  const messages = JSON.parse(readFileSync(executionFile, "utf8")) as Message[];
  const last = messages.filter((message) => message.type === "result").at(-1);
  return { usd: last?.total_cost_usd ?? 0, turns: last?.num_turns ?? 0 };
}

/**
 * On pull request events claude-code-action puts main's version of these files in the working tree.
 * Rework may not change them anyway, so they stay out of its patch instead of getting it refused.
 */
function restoredByTheAction(): string[] {
  if (process.env["FACTORY_TASK"] !== "rework") return [];
  const paths = [".claude", ".claude.json", ".mcp.json", ".husky", ".gitmodules", ".ripgreprc"];
  return [...paths, "AGENTS.md", "CLAUDE.md", "CLAUDE.local.md"].map((path) => `:(exclude)${path}`);
}

export async function collect(base: string): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/result.json`, process.env["STRUCTURED_OUTPUT"] ?? "");
  writeFileSync(`${OUT}/usage.json`, JSON.stringify(usageFrom(process.env["EXECUTION_FILE"])));
  run("git", ["add", "--all", "--", ".", ...restoredByTheAction()]);
  const changed = run("git", ["diff", "--cached", "--name-only", "-z", base]).split("\0").filter(Boolean);
  if (changed.length === 0) return;
  writeFileSync(`${OUT}/change.patch`, run("git", ["diff", "--cached", "--binary", "--no-renames", base]));
  writeFileSync(`${OUT}/evidence.json`, JSON.stringify(await gatherEvidence(base, changed)));
}

if (isMain(import.meta.url)) await collect(process.argv[2] ?? "HEAD");
