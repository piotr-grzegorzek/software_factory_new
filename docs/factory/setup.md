# Setup and rollout

Do these in order. Each stage works on its own; stop where you are comfortable. `npm run factory:doctor`
shows what is still missing at any time.

## 1. Merge the factory, switched off

1. `FACTORY_ENABLED` is anything but `true`.
2. Settings → Advanced Security: turn on **Dependency graph** (off by default on forks) and Dependabot alerts.
   The `factory` check fails without the first one.
3. Merge workflows, skills, hooks and scripts in **one** PR. The skills expect the context that the new
   workflows prepare, so half of it does not work.
4. Actions tab: enable every workflow. On a fork they start disabled, and schedules only run after this.
5. Run "factory: setup labels" once.

## 2. Accounts and limits

| Setting                   | Kind     | Value                                                                                             |
| ------------------------- | -------- | ------------------------------------------------------------------------------------------------- |
| `FACTORY_APP_ID`          | variable | Id of a GitHub App installed on this repository only                                              |
| `FACTORY_APP_PRIVATE_KEY` | secret   | Its private key                                                                                   |
| `FACTORY_BOT_LOGIN`       | variable | Its login, including `[bot]`. Briefs and verdicts only count from this account                    |
| `ANTHROPIC_API_KEY`       | secret   | A key for this repository alone, from a workspace with a monthly spend limit                      |
| `FACTORY_MAX_WIP`         | variable | `1`                                                                                               |
| `FACTORY_MODEL`           | variable | Default model. Optional per role: `FACTORY_MODEL_TRIAGE`, `_IMPLEMENT`, `_REVIEW`, `_MAINTENANCE` |

App permissions: Contents, Issues and Pull requests read and write; Actions read. Nothing else: no
Administration, no Workflows. Without Workflows the App cannot push a changed workflow file at all.

Use a stronger model for implement and review than for triage. A cheap implementation that needs two reworks
and your time is not cheap.

## 3. Protect `main`

1. Check that Settings → Code and automation shows no CODEOWNERS errors. Do this **first**: a required owner
   without access blocks every PR.
2. Settings → Rules → Rulesets → Import `.github/rulesets/main.json`, then delete the older ruleset for
   `main`. It asks for one approval from a code owner and for green `check` and `factory`.

If you are the only maintainer, you cannot approve your own PRs. The ruleset lets repository admins bypass
it, only from a pull request. Use that for your own PRs and never for the factory's: approve those.

3. Settings → Advanced Security: turn on private vulnerability reporting and secret scanning with push
   protection.

## 4. First real run

Set `FACTORY_ENABLED=true` and watch one issue go through. Pick a small, real one with input → output
examples. Then check each brake once:

- [ ] Triage left one comment and one label, and the App wrote it.
- [ ] The PR is a draft, and "Verified by the factory" shows the failing test.
- [ ] Review commented with a verdict. Push a commit to the PR: `review:passed` disappears.
- [ ] The `factory` check is green. zizmor and actionlint run here for the first time.
- [ ] You cannot merge before you approve.
- [ ] An issue from an account without a role here stays untouched.
- [ ] `FACTORY_ENABLED=false` and another `needs-triage`: nothing runs.

These parts have not run on GitHub yet and are the most likely to need a fix: the sandbox packages on the
runner, the tool lists in `--permission-mode dontAsk`, and the list of allowed hosts.

## 5. Tighten

After a week of clean runs set `FACTORY_EGRESS=block`. If a run then fails on a blocked host, its summary
names the host.

Optional: acceptance tests that agents cannot see. Put them in a private repository, set the variable
`HOLDOUT_REPO` and the secret `HOLDOUT_TOKEN` (read-only, that repository only).
