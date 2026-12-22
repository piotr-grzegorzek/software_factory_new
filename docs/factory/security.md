# Security model

The repository is public. Anybody can open an issue, comment or send a pull request, and the factory reads
that text with a model that can be talked into things. So the design does not rely on the model behaving.

**Agents propose, tested code disposes.** Every task that changes something runs as two
jobs in [`factory-task.yml`](../../.github/workflows/factory-task.yml):

|            | `agent`                                                  | `publish`                                             |
| ---------- | -------------------------------------------------------- | ----------------------------------------------------- |
| Runs       | the model, `npm`, code from the change                   | `scripts/factory/publish.ts` from `main`, no model    |
| Holds      | the model key, a **read-only** GitHub token              | a write token for this repository, valid for one hour |
| Hands over | text, a patch and its evidence, all treated as untrusted | a comment, a label, or a branch with a draft PR       |

## What stops what

| Threat                                                      | What stops it                                                                                                                                                                                                      | Where                                            |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| A stranger writes instructions or a fake brief in a comment | Agents only get comments from people with a role here. Briefs and verdicts count only when the App's own account wrote them                                                                                        | `policy.ts`, `context.ts`                        |
| A stranger's issue starts work                              | Their issue waits until a maintainer adds `needs-triage` again, and triage can then never mark it `ready-for-agent` itself                                                                                         | `agent-triage.yml`, `policy.ts`                  |
| The agent is talked into changing the brakes                | Each task has a list of paths it may change. Everything else is refused before anything is pushed, and so are symlinks, binaries, and nested files that change how others are read (`.gitattributes`, `CLAUDE.md`) | `policy.ts` → `publish.ts`                       |
| The agent weakens tests to get green                        | Existing test lines may not change, the number of passing tests may not drop, and CI also runs the tests exactly as they are on `main`                                                                             | `publish.ts`, `check-test-ratchet.mjs`, `ci.yml` |
| The agent pushes to `main` or merges                        | It has no write token. The App cannot bypass the ruleset, which asks for a code owner                                                                                                                              | `factory-task.yml`, `rulesets/main.json`         |
| A PR rewrites the rules it is reviewed by                   | Review takes skills, standards and hooks from `main`, only reads the PR's files, and drops any instructions for Claude among them                                                                                  | `factory-task.yml`                               |
| A pass for old code is used for new code                    | A verdict names one commit. New commits remove `review:passed`                                                                                                                                                     | `agent-review.yml`, `publish.ts`                 |
| Costs run away                                              | Turns, dollars and minutes are limited per run, rework to 2 attempts, restarts to 2, work in progress by `FACTORY_MAX_WIP`. **Also set a monthly limit in the Claude Console**                                     | workflows, `policy.ts`                           |
| A dependency or action is taken over                        | Actions are pinned to commits, `npm ci --ignore-scripts`, updates wait 7 days, new vulnerable packages fail CI                                                                                                     | workflows, `dependabot.yml`                      |

The exception is **assist**, which answers `@claude` from a maintainer in one job. Its token can write
comments, but the model only gets tools that read files. It does not use the App's account, so its answers
never count as a brief or a verdict.

The hooks in `scripts/hooks/` and the rules in `.claude/settings.json` are for speed and for local work:
they tell an agent early what will be refused. An agent that can run `node` can get around any filter on
command text. Never treat them as the boundary.

## What is not solved

- **The model key can leak.** The agent job runs code and has internet access. Claude Code removes the key
  from the environment of the commands it starts, but that is a filter and not a wall. After a week of
  clean runs set `FACTORY_EGRESS=block`, so the job only reaches the hosts on the list. That
  stops accidents and simple leaks, not a targeted one: GitHub itself is on the list and the job has `sudo`.
  A key for this repository alone, with a spend limit, is the real protection.
- **Evidence comes from the agent's job.** Green checks and the red/green proof are measured by our script,
  but in a job where the agent ran code. They help the reviewer. The gate is CI plus a person.
- **CI runs code from the PR**, as any CI does. It has a read-only token and no secrets, but a PR could
  make its own `check` job pass. That is why a person approves, and why agents cannot touch
  `package.json` or the check scripts.
- **A person has to really read the PR.** Nothing here replaces that.
- **Holdout tests** protect against overfitting, not against an attacker: code in a PR could print them.

## MCP servers

None are configured, and `enableAllProjectMcpServers` is `false`, so a server added in a PR does not start
by itself. Before you add one:

1. Read every tool description. It goes into the model's context like any instruction.
2. Start with read-only tools and the smallest token scope. Allow tools by name, never the whole server.
3. Put anything that writes under `ask`, and leave it out of factory runs.
4. Treat what it returns as data, like an issue.

## If something looks wrong

Follow [runbook.md](runbook.md#stop-everything). Report vulnerabilities as described in
[SECURITY.md](../../SECURITY.md).
