# Factory tasks

Every task answers five questions before it exists: what starts it, what it reads and writes, what it starts
next, where a person comes back in, and what stops two runs doing the same work.

All model tasks run through `factory-task.yml`: `context.ts` collects trusted input, the agent works with a
read-only token, `publish.ts` checks the result and publishes it. See [security.md](security.md).

| Task                     | Starts on                                               | Agent may                           | Publishes                                         | Then                      | A person comes back                             | No double work                           |
| ------------------------ | ------------------------------------------------------- | ----------------------------------- | ------------------------------------------------- | ------------------------- | ----------------------------------------------- | ---------------------------------------- |
| **Triage**               | label `needs-triage`; a maintainer answers `needs-info` | read, run code                      | brief + exactly one label                         | heartbeat                 | `needs-info`, `ready-for-human`, `wontfix`      | one run per issue                        |
| **Heartbeat** (no model) | label changes, closed PRs, every 30 min                 | –                                   | `agent:in-progress` on the next issue             | implement                 | hands over what is stuck                        | one run at a time; `FACTORY_MAX_WIP`     |
| **Implement**            | label `agent:in-progress`                               | change `src/`, add tests, edit docs | draft PR with measured evidence                   | review                    | stuck, red, or refused change                   | one run per issue; stops if a PR is open |
| **Review**               | agent PR opened or updated                              | read only                           | verdict for one commit + label                    | rework, or a person       | `review:passed` → approve and merge             | one run per PR, older ones are cancelled |
| **Rework**               | label `needs-rework`                                    | same as implement                   | one commit on the PR branch                       | review and CI on the push | after 2 attempts, or when it disputes a finding | one run per PR; attempts counted by code |
| **CI doctor**            | CI fails                                                | read, run code                      | one `ci-failure` issue; on agent PRs only a label | triage, or rework         | diagnosis failed                                | one open `ci-failure` issue              |
| **Maintenance**          | monthly (architecture), by hand (lint)                  | change code and the lint ratchet    | one draft PR, or one issue for a person           | review                    | merges, or decides                              | skips while a maintenance PR is open     |
| **Retro**                | Fridays                                                 | change standards and docs           | summary, at most one draft PR                     | nothing                   | reviews and merges                              | one run at a time                        |
| **Metrics** (no model)   | Mondays                                                 | –                                   | report in the metrics issue                       | nothing                   | reads it before opening the throttle            | –                                        |
| **Assist**               | `@claude` from a maintainer                             | read only                           | an answer                                         | nothing                   | asked for it                                    | one run per thread                       |

Dependencies are Dependabot's job (`.github/dependabot.yml`), not a model's.

## The heartbeat

It looks at the state on GitHub and not at the event that woke it, so a lost, late or double event does no harm.

1. **Watchdog.** Work that shows no progress for 90 minutes is restarted, twice at most, and then handed to a
   person. An implement run that ended without a PR gives its slot back.
2. **Dispatch.** Starts the oldest `ready-for-agent` issue without open blockers while there is a free slot.
   While `main` is red it starts one repair and nothing else, even when every slot is taken.
3. **Abandoned work.** An issue whose agent PR was closed without merging goes to a person.

## Settings (repository variables)

| Variable                                                        | Default         | Meaning                                                                                 |
| --------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------- |
| `FACTORY_ENABLED`                                               | unset           | Kill switch. Model tasks and the heartbeat only start when it is `true`                 |
| `FACTORY_MAX_WIP`                                               | `1`             | Issues in progress plus open agent PRs, without maintenance PRs. `0` starts nothing new |
| `FACTORY_MAX_REWORK`                                            | `2`             | Rework attempts per PR. Counts again from zero when a person sends the PR back          |
| `FACTORY_MODEL`                                                 | action default  | Model for all tasks                                                                     |
| `FACTORY_MODEL_TRIAGE`, `_IMPLEMENT`, `_REVIEW`, `_MAINTENANCE` | `FACTORY_MODEL` | Model per role. Retro uses the review model, the CI doctor the implement model          |
| `FACTORY_EGRESS`                                                | `audit`         | `block` limits the agent job to a list of hosts                                         |
| `FACTORY_APP_ID`, `FACTORY_BOT_LOGIN`                           | –               | The factory's GitHub App and its login                                                  |
| `HOLDOUT_REPO`                                                  | unset           | Private repository with hidden acceptance tests                                         |
