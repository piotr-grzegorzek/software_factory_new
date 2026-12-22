---
name: rework
description: Fix exactly what the latest review or a failed CI run reported on one pull request, and nothing else.
disable-model-invocation: true
---

# Rework PR $ARGUMENTS

**Source.** If `.factory-run/context.md` exists, this is a factory run: the findings, the failed CI log
and the specification are there and the PR is already checked out. Change files only and return the
structured result; do not commit, push or call `gh`. Otherwise use `gh pr view $ARGUMENTS --comments` (reviews included),
`gh pr checks $ARGUMENTS` and `gh pr checkout $ARGUMENTS`.

1. Make the work list: what a maintainer asked for (that comes first), every finding in the latest failed
   review, and the first real error in the CI log.
2. For each item, check that it is true before you change anything. Reproduce it with a test or a command.
   - True: add the missing test if there is none, then make the smallest fix.
   - Wrong: change nothing for it, and explain why with evidence.
3. Fix only those items. No refactoring, renaming or other improvements.
4. Never weaken, skip or delete a test. Tests that this PR added may be corrected; the factory refuses
   changes to lines that were in `main` before, and those tests must pass unchanged, imports included.
5. Delete scratch files, then run `npm run check` until it is green.
6. Report each item: what it was → what you did, or why not.

If an item needs a decision that is not in the specification, or it is still red after two honest
attempts, stop with status `stuck` and say what a person has to decide.

Outside a factory run: commit `fix: address review on #$ARGUMENTS`, then ask before pushing, commenting
(start with `<!-- factory:rework -->`) and removing `needs-rework`.
