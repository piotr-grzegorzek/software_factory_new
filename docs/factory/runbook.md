# Runbook

For the person on call for the factory. Commands need a maintainer's `gh` login and are for people, not agents.
They are written for Git Bash.

## Every day, five minutes

1. Open PRs with `review:passed`: read, **Ready for review**, approve, squash-merge. To send one back, write
   what is wrong (a review, line comments or a plain comment all reach the agent), then add `needs-rework`. One open agent PR blocks new work when
   `FACTORY_MAX_WIP` is 1, so your review is the speed of the factory.
2. Open `ready-for-human`: the last comment says why it is there and links the run.
3. Open `needs-info`: a reply from a maintainer sends the issue back to triage by itself. The agent does not
   see comments from people without a role here, so repeat the facts you accept in your own words.

Every Monday read the "Factory metrics" issue, every Friday the "Factory retro" issue.

## Stop everything

1. Stop new runs. This does **not** stop runs that have already started:

   ```sh
   gh variable set FACTORY_ENABLED --body false
   ```

2. Cancel what is running (Actions → filter "in progress" → Cancel), or:

   ```sh
   gh run list --status in_progress --json databaseId,workflowName --jq '.[] | select(.workflowName | startswith("factory:")) | .databaseId' | xargs -r -n1 gh run cancel
   ```

3. If you suspect abuse, rotate the keys too (below).

## Start again

`gh variable set FACTORY_ENABLED --body true`, then Actions → "factory: heartbeat" → Run workflow. The
heartbeat works from the labels: runs that died are restarted, or handed to you, after 90 minutes. It does not
catch up on events that left no label:

- CI failed on `main` or on an agent PR meanwhile: re-run that CI run, which wakes the CI doctor.
- You answered a `needs-info` issue meanwhile: replace that label with `needs-triage`.

## Something is stuck

| What you see                                      | Why                                                        | What to do                                                                                            |
| ------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `ready-for-agent`, but nothing starts             | WIP limit, red `main`, or an open blocker                  | The last heartbeat run says which one                                                                 |
| An issue got `ready-for-human` after a crash      | The run died without a result                              | Open the run link. To try again: remove the label and add `needs-triage`                              |
| A PR got `ready-for-human`                        | Two reworks failed, or the agent disputes a finding        | Write your decision on the PR, remove `ready-for-human`, add `needs-rework`. It gets two new attempts |
| "The change was refused and not pushed"           | The agent touched a protected file or an existing test     | If the change is right, make it in a PR of your own, not on the factory's PR                          |
| The `factory` check fails on every PR             | The dependency graph is off                                | Settings → Advanced Security → Dependency graph                                                       |
| Nothing scheduled ever runs                       | GitHub disables schedules on forks and after 60 quiet days | Actions tab → enable each workflow; `npm run factory:doctor`                                          |
| Every run fails in the agent step within a minute | Missing or empty model key, or the spend limit is reached  | Check the key and the limit in the Claude Console                                                     |

## Undo a bad merge

Open the merged PR → **Revert**, and merge that. Then reopen the issue, write there in a comment **why** you
reverted, and add `needs-triage`. Triage reads the issue and the git log, not the revert PR, and sends a revert
without a reason back to you. Then ask whether a check
could have caught it, and add that check.

## Main is red

The CI doctor files one `ci-failure` issue and nothing else starts until `main` is green. If the cause is
clear, revert; that is almost always faster than a repair. After a revert, close the `ci-failure` issue: while it
is open, a later failure is only added to it and starts no repair.

## Rotate the keys

If you suspect abuse, first cut off the access, then replace the key.

- **GitHub App:** your account → Settings → Applications → the App → **Suspend**. Then in the App's settings
  generate a new key (GitHub does not let you delete the only one) → delete the old key →
  `gh secret set FACTORY_APP_PRIVATE_KEY < new-key.pem` → delete the file → unsuspend.
- **Model key:** Claude Console → disable the old key → create one with a spend limit →
  `gh secret set ANTHROPIC_API_KEY` (it asks for the value, so the key stays out of your shell history).

Afterwards look for what you did not do: `git fetch --all && git log --all --author='\[bot\]'`, open PRs, and the App's recent
deliveries.

## Change the factory itself

Agents cannot change `.github/`, `.claude/settings.json`, `scripts/` or the ratchets. A person does, in a PR.
A new workflow file only takes effect on `main`, so try it with one issue after merging and watch the run.

To give the factory more: raise `FACTORY_MAX_WIP` by one only when two weeks of metrics are steady, and
`ready-for-human` is empty.
