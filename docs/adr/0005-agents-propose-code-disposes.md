# ADR 0005: Agents propose, tested code disposes

- Status: proposed
- Date: 2026-12-22

## Context

Agents read text that anybody on the internet can write. Until now each agent run held a GitHub token that
could push, label, comment and merge, and the rules were instructions in a prompt plus filters on command
text. One successful prompt injection, or one honest mistake, had the full power of that token.

## Decision

Split every task into two jobs. The model runs with a read-only token and returns data: a structured result
and a patch. A second job without a model runs `scripts/factory/publish.ts` from `main`, checks that data
against fixed rules, and is the only one with a write token.

We considered keeping one job with stricter hooks and tool lists. An agent that can run `node` can get around
both, so they cannot be the boundary.

## Consequences

- Rules about paths, tests, labels and attempts are ordinary code with tests, not sentences in a skill.
- A new kind of file is refused until a person adds it to the list for that task.
- Agents cannot ask GitHub for more: everything they need must be collected by `context.ts` first.
- Each task takes about a minute longer.
- The agent job still holds the model key and can reach the internet (see `docs/factory/security.md`).
