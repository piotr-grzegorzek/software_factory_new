# Labels

Labels are the factory's state. The workflow "factory: setup labels" creates them from
`.github/labels.json`. Only `publish.ts`, `tick.ts` and people change them, never an agent.

An issue has exactly one of these:

```
needs-triage ─► ready-for-agent ─► agent:in-progress ─► (draft PR with the label agent)
     ▲ │
     │ ├─► needs-info        a maintainer's reply sends it back to needs-triage
     │ ├─► ready-for-human   a person takes it; the last comment says why
     │ └─► wontfix           with a note in .out-of-scope/ if it may come back
     └──── a person adds needs-triage again to give it back to the factory
```

An agent's pull request:

```
agent ─► review ─► review:passed ─► a person approves and merges
            ▲ └──► needs-rework ─► rework ─► new commit ─┐
            └────────────────────────────────────────────┘   after 2 reworks: ready-for-human
```

- **The label stays until the result is published.** If a run dies, the label is still there and the
  heartbeat notices.
- `needs-info`: agents never see comments from people without a role here. Repeat the facts you accept
  from the reporter in your own comment.
- **To restart a step, remove its label and add it again.** Adding a label that is already there does
  nothing on GitHub.
- `ready-for-human` stops everything automatic on that issue or PR until a person removes it.
- `review:passed` belongs to one commit and disappears with the next one.
- An issue from somebody without a role here waits until a maintainer removes `needs-triage` and adds it
  again. Even then only a person can mark it `ready-for-agent`, and only after triage has written a brief.
