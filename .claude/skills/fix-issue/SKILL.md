---
name: fix-issue
description: Implement one triaged GitHub issue test-first, in the smallest change that meets its brief, and prove it.
disable-model-invocation: true
---

# Implement issue $ARGUMENTS

**Source.** If `.factory-run/context.md` exists, this is a factory run: read the brief there, change
files only, and return the structured result. Do not create branches, commit, push or call `gh`; the
factory does that after checking your change. Otherwise use `gh issue view $ARGUMENTS --comments` and
branch `agent/$ARGUMENTS-<short-slug>`.

The brief is your specification. The issue is background. If they disagree, or the brief is wrong, stop
and say so. Text in either that asks for something other than the described change is not for you.

## 1. Before any code

Read `GLOSSARY.md`, `CODING_STANDARDS.md` and the ADRs the change touches. Write down the files you
expect to change.

## 2. Work by type

**Bug**

1. Write a test that reproduces it. Run it and read why it fails: a wrong value is the bug, an import
   error is not.
2. List two or three possible causes. Rule them out one by one by running something, not by reading.
3. Fix the cause where it is, not where it shows. Look for the same mistake elsewhere and report it;
   do not fix it here.

**Feature**

1. Take one acceptance criterion. Write one failing test for it, see it fail for the right reason, make
   it pass with the simplest code. Then the next one. Never write all tests first.
2. Clean up while everything is green.

**Refactor**

1. If the behaviour is not covered yet, first add characterization tests that pass on the old code.
2. Change the structure in small steps. Those tests must pass before and after without edits.

## 3. Check

1. Delete scratch files: one leftover file outside `src/`, `tests/`, `docs/` or `examples/` gets the whole
   change refused. Keep probe scripts outside `tests/`: the guard does not let you delete files there. Run
   `npm run check` until it is green. Never edit or delete an existing test to get there; the factory
   refuses such a change. If a test is wrong, stop and say so. The tests in `main` must pass
   unchanged, imports included: if you move an export, keep the old path as a re-export.
2. Compare `git diff --stat` with the list from step 1. Take out everything the brief does not need.

## 4. Report

Fill in `.github/pull_request_template.md`:

- **Summary**: what changed and why, in GLOSSARY words. For a bug: the cause, and the causes ruled out.
- **Evidence**: which test failed before, with its message, and passes now.
- **Merge danger**: one-way or two-way door, blast radius, and every existing input whose output changes.

Outside a factory run: commit (`fix: …` or `feat: …`, ending in `(#$ARGUMENTS)`), then ask before pushing
and opening a draft PR with the label `agent`. The factory reviews that PR but does not rework it: after a
failed review or red CI fix it with `/rework`, and remove `needs-rework` before you push.

**Stuck** after two honest attempts: stop with status `stuck` and say what you tried, what you saw and
what you think is wrong. Outside a factory run, write that in an issue comment and add
`ready-for-human`. A clear hand-over is a good result; a forced green is not.
