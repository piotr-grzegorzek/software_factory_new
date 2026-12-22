---
name: spec
description: Turn an idea, or an issue stuck in needs-info, into issues an agent can build. Interviews you first, then records terms and decisions. Run it locally with a person, never in the factory.
disable-model-invocation: true
---

# Specify: $ARGUMENTS

The factory is only as good as its briefs. This is where a person's time is worth most. If the argument
is an issue number, start from `gh issue view <n> --comments` and its open questions.

## 1. Look before you ask

Read `GLOSSARY.md`, `docs/adr/`, `.out-of-scope/` and the code involved. Never ask for something the
repository already answers.

## 2. Interview

Ask **one question at a time**, each with the answer you would choose and why. Go on until you could
write every acceptance criterion without guessing. Cover at least:

- who needs this and what they do today;
- one concrete example with real numbers, worked through to the cent;
- the edges: zero, negative, empty, rounding at exactly half, very large;
- what must stay as it is, and what is left out on purpose;
- what would be expensive to undo later.

When an answer contradicts the code, an ADR or an earlier answer, say so straight away. When the user
uses a word differently than the glossary does, settle the word first.

## 3. Write down what was decided

Show each edit first:

- new or sharper terms in `GLOSSARY.md`;
- an ADR for a decision that is hard to reverse, surprising, and had a real alternative;
- a file in `.out-of-scope/` for what was rejected and why.

These go to `main` in their own PR **before** any issue that depends on them.

## 4. Cut it into issues

Each issue is one thin slice that works from end to end and can be tested on its own, in one PR of
roughly 200 changed lines or less. Order them so that the riskiest assumption is tested first. For each:

- title, and the goal in one sentence;
- acceptance criteria as `input → expected output`;
- out of scope;
- which other issue must be merged first, if any.

Show the whole list and let the user change it. Create the issues only after a clear yes, with the label
`needs-triage` and the headings of `.github/ISSUE_TEMPLATE/feature.yml`. Set "blocked by" between them on
GitHub; the factory waits for blockers. If the idea started as an existing issue, link the new ones there.
