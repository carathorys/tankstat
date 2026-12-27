# Several pull requests for one issue

One PR is the default. Several are for separate parts that are divided between agents, and for increments that the handoff or the user wants reviewed and merged one by one. They are stacked, so that it is clear that each builds on the one before.

- **Branches.** The first starts from the base, each next one from the previous PR's branch, and its PR targets that branch (`gh pr create --base <previous branch>`). Name them as a series: `feature/<series>/01-<topic>`, `02-...`.
- **Titles and descriptions.** Titles end in `(N/total)`; when the plan grows, correct the total in the earlier titles too, and say why. Each description names the PRs below and above it. Only the last one says `Closes #N`, the others `Part of #N`.
- **Each PR on its own** follows the skill: raised with its first push, a draft with `WIP` while it is worked on, ready when its part is done. Go on to the next one without stopping to report. The `in progress` claim comes off when the last one is ready.
- **A change to a lower PR** (a review fix, a solved conflict) is carried up into the ones above it by merging, never by a rebase or a force push. Check for conflicts from the bottom up.
- **After a merge:** when a lower PR is merged and GitHub has not retargeted the next one, `gh pr edit M --base <the branch it was merged into>`.
