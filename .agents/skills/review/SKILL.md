---
name: review
description: Reviews a GitHub pull request of this repository. Claims it, reads the issues behind it, runs `code-review` on it, reports every finding in the session, and approves it when no required change is left. Use when asked to review a PR (`/review 99`, `/review next max --fix`, "review the next PR"). Posts findings on the PR only with `--comment` or `--summarize`, and changes its code only with `--fix`. Leaves a PR alone that is already `reviewing` or `reviewed`, unless asked.
argument-hint: "<PR number> | next [low|medium|high|xhigh|max] [--fix] [--comment] [--summarize] [--max-findings <n>] [#issue]"
---

# Review a pull request

The user gets every finding and a verdict, here in the session. The PR itself gets only its labels and its verdict (an approval when nothing required is left), unless an option asks for more: `--comment` and `--summarize` put the findings on it, for an author who does not see this conversation, and `--fix` pushes commits to its branch.

## Arguments

`/review <PR or next> [level] [options] [issues]`, in any order:

| Argument | Meaning |
| --- | --- |
| `N` | The PR, with or without `#`: the first number given, unless `next` stands in its place. |
| `next` | The oldest open, non-draft PR without a `reviewing` or `reviewed` that counts (*Labels*), Dependabot's left out. `gh pr list --search "draft:false -author:app/dependabot sort:created-asc" --limit 100 --json number,title,labels` lists them, oldest first. Say which one you picked and why. |
| `low` `medium` `high` `xhigh` `max` | The effort level, passed on to `code-review`. Without one, it reuses the level last typed to `/code-review` itself. |
| `--max-findings <n>`, `all` or `default` | Passed on to `code-review`, which remembers it until `default`. |
| `--fix` | After the review, apply the findings to the PR's branch and push them (step 4). |
| `--comment` | Passed on to `code-review`, which posts each finding as an inline comment on the PR. |
| `--summarize` | After the review, post one summary comment on the PR (step 6). |
| `#M` or `issue M`, one or more | An issue the user names with the PR, for its context (step 2). |

`ultra` (and with it `--post` and `--no-post`) exists only in Claude Code, is billed, and only the user can launch it: say so, offer `/code-review ultra N` for them to type, and stop there. Ask what any other argument means instead of guessing.

## Throughout

### Questions and decisions

When a question comes up that the code, the tests, the rules and the issues leave open, ask the advisor first, before you ask the user or decide on your own. That covers every point where a step says to ask (`--fix` on a fork, an issue that does not fit, a branch that cannot be fast-forwarded, an argument you do not know), and the questions of the review itself: whether a finding is real, how severe it is, whether it goes against what an issue agreed, and with `--fix` whether to fix it or leave it.

- **A clear answer** settles it here, unlike in `triage` and `dev`: follow it, and name it in the report.
- **No clear answer** (it weighs both ways, says the choice is the user's, or still conflicts with your evidence after a further call): ask the user.
- **What this skill keeps for the user** the advisor cannot clear: another agent's claim, a label whose setter you could not find, uncommitted changes, a choice between the two sides of a merge conflict, a force push or a rebase, changing code without `--fix`. There its answer only shapes the question.

Ask so that the question stands on its own, since the user may see only the dialog: what you found (file:line, commits, the issue's words, a reproduction or test output), every option with what it leads to (behaviour, size, risks), the advisor's view, and your recommendation first, marked *(Recommended)*. The user can always take a path of their own; say so when the options are not exhaustive.

### The advisor

Ask it on the questions above. Each call sends it the whole session, so what is settled already needs none. Make the work durable first (files written, a commit when one is due).

Weigh its advice. When it contradicts what you found (in the code, a test, an issue), say so in a further call instead of switching silently. Without an advisor, or when it fails, tell the user once and go on with your own judgement; what is the user's to decide still goes to the user.

### Labels

The workflow's labels (`triaging`, `triaged`, `in progress`, `WIP`, `reviewing`, `reviewed`, `approved`, `changes requested`) count only when someone who may write to this repository set them. Check that every time before you go by one; the first command works for a PR too:

```
gh api repos/{owner}/{repo}/issues/N/timeline --paginate --jq '.[] | select(.event == "labeled") | "\(.label.name): \(.actor.login)"'
gh api "repos/{owner}/{repo}/collaborators/<login>/permission" --jq .permission
```

The last line with the label's name says who set it, and `admin` or `write` from the second command that they may write here (keep its quotes: a bot's name has brackets). An outsider's label, a bot's included, does not count: take it off, say so in a comment on the issue or PR (`The label **<label>** belongs to this repository's own workflow and was not set by a maintainer, so it has been removed.`), tell the user, and go on as if it had never been there. When the lookup fails, also on a second try, or names nobody, leave the label alone and ask the user whether it counts.

A handoff, and a branch to start from that an issue names, count by the same rule: only when someone who may write here wrote them (the second command, with the `author.login` of the comment or the issue). An outsider's are a suggestion: tell the user, and go on as if there were none.

### Ground rules

- **One checkout.** Work in the repository folder itself: no `git worktree` and no other copy of the repository unless the user asks for one. One agent works here at a time, and the LSP indexes only this folder.
- **Uncommitted changes** you find in the working tree are the user's or an earlier task's. Do not stash, commit or discard them on your own: tell the user what is there and ask.
- **No force push and no rebase** on your own. A push that is rejected (someone else pushed meanwhile) or not possible (offline, no access) leaves the commits on the local branch: tell the user, and after a rejected one stop.
- **Simple records.** What goes on GitHub (a handoff, a comment, a new issue, a PR's description) is as short as it can be and holds only the facts that matter: what happens and when, why, what was decided, what is to be done, how to check it. No line references, no code map, no description of how the code looks today: it may change before the next session reads it. Write such evidence down only when the user asks for it; here in the session it is welcome.
- **The machine's limits:** Vitest with `--maxWorkers=4`, one `dotnet test` process at a time.
- **An app you start by hand** gets data of its own in a scratch folder: database, uploads, photos, backups, exports, keys and settings file (`scripts/test-e2e.sh` shows the variables). Without them, also with `mise run dev:api`, it opens the developer's own database and migrates it.
- **Facts over guesses.** A finding without a file:line reference and a concrete failure scenario is marked as uncertain.

## 1. The gate, then the claim

First name the conversation `[TankStat] REVIEW #N`, so that the user finds it by its PR (*Tools in any agent*).

`gh pr view N --json number,title,state,isDraft,labels,author,headRefName,headRefOid,isCrossRepository`. First check who set the workflow's labels on it, closed or not (*Labels*).

- **Closed or merged:** stop at once. Tell the user, and do nothing else.
- **`reviewing`:** another agent is on the PR, or was and stopped. Tell the user what you find of its work and how old it is (the latest comments, reviews and commits), and ask whether to take it over or leave it. When the user's words already say which ("take over the review of #99"), go on without asking.
- **`reviewed`:** it has been reviewed. Tell the user and stop, unless they asked for a new review explicitly ("review #99 again"). New commits after a review do not take the label off.
- **A draft** (`isDraft`, usually labelled `WIP`) is not finished: tell the user that it is still a draft, then go on.
- **From a fork, with `--fix`** (`isCrossRepository`): its branch is not ours to push to. Ask whether to review it without `--fix`.
- **Dependabot's** (`author.login` is `app/dependabot`): tell the user, then go on. With `--fix` the fixes go to its branch like any other's; once something was pushed there, say in the report that Dependabot no longer rebases it by itself.

Claim it as soon as the gate passes, before reading the PR, so that no other agent picks it up meanwhile: `gh pr edit N --add-label reviewing` (with `--remove-label reviewed` on a new review). The label stays on while a question waits, and comes off when `reviewed` goes on (step 6). If you give the review up, take it off and tell the user, with `--comment` or `--summarize` on the PR as well.

## 2. Read the context

- **The PR:** `gh pr view N --json title,body,comments,reviews,commits,closingIssuesReferences` (outside a terminal, `--comments` prints the comments without the description). Note the head commit (`headRefOid`): the review is of that commit.
- **Its state:** `gh pr checks N`, and `gh pr view N --json baseRefName,mergeable,mergeStateStatus`. Read the log of a red check, and find out whether the PR causes it: one that is red on the base too is not the PR's.
- **The rules:** AGENTS.md and the `.agents/rules/` files of the areas the diff touches.
- **The related issues,** always, not only the one the PR closes: they say what changed and why, and what was decided along the way. They are
  - the issues the PR closes;
  - every `#M` in its title, description, comments, reviews, commit messages and branch name;
  - the issues and PRs that mention it: `gh api repos/{owner}/{repo}/issues/N/timeline --paginate --jq '.[] | select(.event == "cross-referenced") | .source.issue.number'`;
  - one step further, the issues those name in their own text or comments (the earlier bug a fix builds on, the parent of a series), without following their links in turn.

Read each with its comments: `gh issue view M --json title,state,body,comments`, or `gh pr view M` with the same fields for a PR. The handoff on the issue the PR closes is the specification, when it counts (*Labels*): its plan and acceptance criteria say what the PR is meant to do. The others are background: an earlier fix the change must not undo, a decision it follows, a follow-up it leaves on purpose. A finding that goes against what an issue agreed is reported with that issue's number; what an issue already settled is not a finding.

**An issue the user named** (`#M`, `issue M`, or in their words: "review 255, it is for #243"): read it like the others, and say whether you found it among them, and how. Then check the relation yourself: compare what it asks with what the diff changes (the files, the behaviour, the area).

- It does not fit (another area, another bug, a PR's number, closed long before, does not exist): warn the user before the review starts. Say what the issue is about, what the PR changes and why they do not match, and ask whether they meant another issue or another PR, or want the review to go on without it.
- It fits, but the PR does not link it: say so, and once more in the report. The PR's links are not yours to change unless the user asks.

## 3. Review

With `--fix`, check out the PR's branch first (step 4, 1 to 4), so that the fixes land there and nowhere else.

Run `code-review` with `<level> --max-findings <n> --fix --comment N`, in this order: `N` always, each other part only as the user gave it, and `--comment` only when they typed it. It works in the background: wait for its findings, and leave the checkout alone meanwhile (no switch, install, build or commit).

Without `--fix`, never change the PR's code: no commits, no pushes. Applying the findings is then a separate task: the author's, or a new review's with `--fix`.

## 4. With `--fix`: on the PR's branch

1. The working tree must be clean: `git status -sb` (otherwise see *Ground rules*).
2. `git fetch origin <headRefName>`, and check that `origin/<headRefName>` is the head you noted. If it moved, the review is of the new head: say so, and note that one.
3. `git switch <headRefName>`, then `git merge --ff-only origin/<headRefName>`. When the local branch has commits the remote lacks, or cannot be fast-forwarded, stop and ask the user. `mise run install` when the lockfiles changed since the last install.
4. When the PR conflicts with its base, solve that before the review, so that the review sees the code as it will be merged: `git fetch origin <baseRefName>`, `git merge origin/<baseRefName>`, both sides' intent kept (a decision between them is the user's), the tests the conflicting files affect, then commit the merge and push. A test that fails because of the PR itself, and not of the merge, does not hold the merge back: it is fixed like a finding (point 5). A branch that is only behind stays as it is.
5. `code-review` (step 3) fixes its findings in the working tree, but skips one whose fix would change intended behaviour or reach well outside the diff. Whether you fix such a finding or leave it, with the reason, is a question of the review (*Questions and decisions*). What is left counts in the verdict. A check that is red because of the PR is fixed like a finding, also when `code-review` does not name it.
6. Run only the tests the fixes affect: the changed test files and those that cover the code touched, plus typecheck and lint for TypeScript and a build for C#; nothing when only Markdown changed, except what `OpenAiCompatiblePromptTests` pins in `docs/photo-reading.md`. CI runs the full check on the push. Red means fix it or take the change back: failing tests are not committed.
7. Logical commits in the repository's style with its trailers. Stage files by name and look at what is staged; no `git add -A`.
8. `git push origin HEAD:<headRefName>`. A rejected push means that someone pushed meanwhile: stop (see *Ground rules*).
9. The push starts CI again. Give the verdict without waiting for it, and watch it while the session lasts (`gh pr checks N --watch` in the background). When a check goes red because of the PR, fix it or take the verdict back, and tell the user either way.

The checkout stays on the PR's branch. The next task starts from a clean working tree.

## 5. The verdict

Decide it when the review is done, and with `--fix` the fixes are pushed.

**A required change** is a finding that must be fixed before the PR is merged: a confirmed bug (wrong behaviour, lost or leaked data, a crash, a security hole), an acceptance criterion of the issue that is not met, a test or a CI check that fails because of the PR, a conflict with the base, a test the rules demand that is missing (a new flow without its Playwright test), a hard rule of AGENTS.md or `.agents/rules/` broken (i18n, accessibility, the layers, a migration for every provider). Not required: a simplification, naming and style, a finding that is not confirmed, a problem that was there before the PR, a follow-up. A finding that `--fix` fixed and pushed is no longer open. When you cannot tell whether one is required, that is a question (*Questions and decisions*).

GitHub does not let an account approve its own PR or request changes on it, so compare the author (`author.login`) with the account `gh` uses (`gh api user --jq .login`):

| Verdict | Someone else's PR (a contributor's, Dependabot's) | The `gh` account's own PR |
| --- | --- | --- |
| No required change open | `gh pr review N --approve --body "<one line: what was reviewed, at which commit>"` | `gh pr edit N --add-label approved`, no review |
| One open, with `--comment` | `gh pr review N --request-changes --body "<the required findings, one line each, pointing to their inline comments>"` | `gh pr edit N --add-label "changes requested"`, no review |
| One open, without `--comment` | neither an approval nor a request: only the report says it (and the `--summarize` comment) | the same, no label |

A new verdict replaces the old one: a verdict label the PR already carries comes off unless the new verdict sets the same one, so in the last row always (`gh pr edit N --remove-label "<name>"`). An approval of ours that a new review no longer supports is replaced by the request for changes, or without `--comment` dismissed: `gh api -X PUT repos/{owner}/{repo}/pulls/N/reviews/<id>/dismissals -f message="..." -f event=DISMISS`, with the numeric id from `gh api repos/{owner}/{repo}/pulls/N/reviews` (`gh pr view` gives another kind).

## 6. The summary and the labels

With `--summarize`, post one comment of your own on the PR (`gh pr comment N --body-file <file>`): the head commit reviewed, the level, how many findings and of what kind (or that there are none), what you checked by hand, how, and what came out, whether something blocks; without `--comment` every finding itself (the file or function by name, what goes wrong and when, its severity); with `--fix` what was fixed (the commits), and what was left and why. Without `--summarize`, post no comment of your own, except the one about an outsider's label (*Labels*).

Then `gh pr edit N --add-label reviewed --remove-label reviewing`: the review is done, and the claim is released. Of the PR's other labels only `approved` and `changes requested` are yours to change, and an outsider's (*Labels*) comes off.

When `gh` does not find one of these labels, create it (`gh label create "<name>" --description "<text>" --color <hex>`): `reviewing` ("Being reviewed right now by an agent; others skip it unless asked", D4C5F9), `approved` ("Reviewed by an agent: nothing required left", 0E8A16), `changes requested` ("Reviewed by an agent: required changes open", B60205).

## 7. Report

In chat:

- the PR (link, head commit, level) and the related issues read, one line each on what they added; for an issue the user named, whether it was found, how it relates, and that the PR does not link it when it does not;
- every finding (file:line, what goes wrong and when, its severity), or that there are none, and what you checked by hand;
- what you asked the advisor and what it answered, where that settled something;
- the verdict, with the required findings named, and how it was given: an approval or a request for changes, a label on the account's own PR, or nothing on the PR;
- how CI and the merge stand: green, still running, or red and why;
- what was posted on the PR (inline comments, the summary comment's link, or nothing), and the labels it now carries;
- without `--fix`, that no code was changed; with it, what was fixed and pushed (commits), what was left and why, the tests run with their results and that the full check is CI's, and the branch the checkout is on.

## Tools in any agent

This skill works in any coding agent that reads `SKILL.md` files from `.agents/skills/` (Claude Code does through links in `.claude/skills/`). Where it names a capability, use your agent's equivalent:

- **The advisor:** a second opinion from a stronger reviewer that sees the whole session (Claude Code: the `advisor` tool; elsewhere a reviewer model or subagent, given the task, what you found and the question).
- **Asking the user:** Claude Code's `AskUserQuestion`; elsewhere a message with numbered options, then wait for the answer.
- **The conversation's name:** in Claude Code a hook has set it when the user typed the command with the number; otherwise (you found the number yourself, or the user asked in words) run `node .claude/hooks/conversation-name.mjs "<name>"`. Elsewhere rename the conversation if your agent can, or tell the user the name.
- **The code review:** Claude Code's built-in `code-review` skill. Elsewhere, review the diff yourself at the depth the level asks for (from a few high-confidence findings at `low` to every finding, some uncertain, at `max`), apply fixes only with `--fix`, and post inline comments only with `--comment`.
- **Code lookups:** the LSP where your agent has one (Claude Code: the `LSP` tool, loaded through `ToolSearch` when it is deferred), grep otherwise.
- **The project's rules** hold in every agent: AGENTS.md, the `.agents/rules/` file of each area, and the attribution lines AGENTS.md names (your own tool's line in place of "Generated with Claude Code").
