---
name: factory-doctor
description: Check that this machine and the factory on GitHub are set up as documented, and end with one clear line. Use after setup, after changing settings, or when the factory seems stuck.
disable-model-invocation: true
---

# Check the factory

Read-only. Report problems; do not fix settings yourself.

1. Run `npm run check` and `npm run factory:doctor`. The second one asks GitHub for rules, workflows,
   variables, labels and the **names** of secrets, never their values, and needs a maintainer's `gh` login.
2. If the factory seems stuck, also look at:
   - `gh run list --limit 20`: red or missing runs of "factory: heartbeat";
   - `gh issue list --label ready-for-human` and `gh pr list --label agent`: what is waiting for a person.
     With `FACTORY_MAX_WIP=1`, one open agent PR stops all new work. That is intended.
3. For each problem give one line: what is wrong → what the user has to click or run. Point to
   `docs/factory/runbook.md` when a procedure is there.

End with exactly one line, the last one printed by the doctor: `Factory ready.` or
`Factory NOT ready: …`. If something could not be checked, it is not ready.
