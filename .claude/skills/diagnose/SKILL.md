---
name: diagnose
description: Find the real cause of a bug together with a person - reproduce it, rule out hypotheses with evidence, fix it minimally and prove the test catches it. For local use on hard bugs or issues labeled ready-for-human.
---

# Diagnose: $ARGUMENTS

Do not change product code before step 4. A plausible explanation is not a cause.

1. **Reproduce.** Get to one command that fails every time, and make it as small as you can. If you cannot
   reproduce it, say what you tried and ask for the exact input. Stop there.
2. **State the gap.** Expected (quote the glossary, ADR, test or contract that says so), actual, and since
   when. `git log -S'<text>' -- src/` or `git bisect run <command>` finds the commit. If an earlier fix was
   reverted, find out why before you repeat it.
3. **Hypotheses.** List three to five possible causes, most likely first. For each, write what you would
   see if it were true, then run something that can prove it wrong. Keep the list with the results.
4. **Fix the cause.** First a test that fails because of the bug, then the smallest change that makes it
   pass.
5. **Prove it.** Take the fix out (`git stash push -- src/`), see the test fail with the right message, and
   put it back (`git stash pop`). Then run `npm run check`.
6. **Look around.** Search for the same mistake elsewhere. List what you find; do not fix it in this change.

Finish with: the cause in one sentence, the hypotheses ruled out and how, the proof, every existing input
whose output changes, and what would have caught this earlier. If the fix changes rounding, VAT or the money
format, stop before step 4 and let the owner decide.
