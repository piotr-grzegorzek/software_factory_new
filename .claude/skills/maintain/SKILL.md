---
name: maintain
description: One small maintenance step. The argument is the job - lint-ratchet or architecture.
disable-model-invocation: true
---

# Maintenance job: $ARGUMENTS

**Source.** If `.factory-run/context.md` exists, this is a factory run: the job and the open issues are
there. Change files only and return the structured result; do not commit, push or call `gh`. Otherwise
work on a branch `agent/maint-<short-slug>` and ask before pushing or creating anything.

Do one small thing, or nothing. "Nothing" is a normal result. Dependencies are not part of this:
Dependabot updates them.

## lint-ratchet

1. Take the rule named in the context, or else the first one in `pending` in `.factory/lint-ratchet.json`.
   No pending rule: status `nothing`.
2. Remove it from `pending` and run `npm run lint`. Count the violations.
3. Fix them in the simplest way that keeps behaviour identical. No `eslint-disable`, no edits to existing
   test lines.
4. If that takes more than about 150 changed lines, changes behaviour, or needs edits in `scripts/` or in
   existing test lines, undo it. Return status `issue` with the rule name in the title, the count, and what
   the obstacle is.
5. `npm run check` must be green. Evidence in the PR body: violations before → 0.

## architecture

1. Look at the code that changes most (`git log --format= --name-only -100 | sort | uniq -c | sort -rn`).
   Problems in code nobody touches can wait.
2. Look for: logic in two places, modules that only forward calls, knowledge that leaks across ADR 0003's
   boundary, names that disagree with `GLOSSARY.md`, tests that check internals.
3. Return status `issue` with at most five candidates, best first: where, what it makes harder, and the
   smallest first step. Leave out anything an open issue already covers. No good candidate: `nothing`.
