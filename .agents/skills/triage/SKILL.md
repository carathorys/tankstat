---
name: triage
description: Triages a GitHub issue of this repository without fixing it. Claims the issue, reproduces it, finds the cause, puts every open decision to the user (a UI question with a clickable mockup, a process question with diagrams) and posts a short plan on the issue that another agent can implement. Use when asked to triage, analyse or investigate an issue (`/triage 80`, "triage the next untriaged issue"), or whether an earlier plan still holds ("has #80 drifted since its triage?"). Never implements the fix.
argument-hint: "[<issue number> | next] [base branch]"
---

# Triage an issue

A triage ends with a comment on the issue, the handoff: what happens, why, and a plan that anyone, human or agent, can build from without working it out again. What the fix needs goes there, and only that: `dev` starts from the issue alone, and refuses one that is not `triaged`.

The argument is an issue number, or `next`: the oldest open issue without a `triaged`, `triaging` or `in progress` that counts (*Labels*). `gh issue list --search "sort:created-asc" --limit 100 --json number,title,labels` lists them, oldest first. Say which one you picked and why. What follows may name the branch to start from (step 1).

## Throughout

### Questions and decisions

A decision point is any place where the fix could go more than one reasonable way and the code, AGENTS.md, the rules and the issue do not settle it. Examples: what the app should do (a behaviour, a wording, a default), which reading of a vague issue is meant, what is in scope and what becomes an issue of its own, a trade-off the user would notice (a migration, a setting, a breaking change). Ask the advisor first, then the user: the decision is the user's, not yours and not the advisor's. Technical choices that the code's conventions already make (where a helper lives, which test layer) are no decision points: follow the conventions.

Ask so that the question stands on its own, since the user may see only the dialog: what you found (file:line, commits, the issue's words, a reproduction or test output), every option with what it leads to (behaviour, size, risks), the advisor's view, and your recommendation first, marked *(Recommended)*. The user can always take a path of their own; say so when the options are not exhaustive.

### UI and process questions

A question about the UI (a layout, a control, a dialog, a flow, a wording on screen, a state such as empty, loading, error or offline) is always asked with a clickable mockup of the options. A question about a process (how something moves through the app or the server, such as a sign-in, the offline sync, a backup or an import, or the order of its steps) is asked with diagrams made beforehand. Read [references/mockups-and-diagrams.md](references/mockups-and-diagrams.md) before you build either.

A UI question is not done when the user picks an option. Each choice opens the next questions (the states, the wording, the phone layout, keyboard and screen reader, edge cases): ask them in a new round, on a fresh page that shows only this round's questions, and ask every time whether the UI is settled or there is more to change. It is settled when the user says so in so many words ("done", "that's it", "settled"). Silence, a choice on its own, or "looks good" followed by a further remark is not that.

Until then the triage is not finished: the issue keeps `triaging` and gets neither `triaged` nor a handoff. If the user goes away, the work waits; tell them where it stands and which question is open.

### The advisor

Ask it once you have the facts and the cause, before the plan; before a question goes to the user, unless only they can answer it (the branch to start from, the checkout, another agent's claim, a label); when a reproduction does something you did not expect or you are stuck; and before you post the handoff. Each call sends it the whole session, so what the code, the rules or the issue already settle needs none.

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
- **No source file changes.** Probes live in a scratch folder outside the repository, or are deleted before you finish. They are never committed.
- **Few tests.** Only those the reproduction needs, never the full suite.
- **Simple records.** What goes on GitHub (a handoff, a comment, a new issue, a PR's description) is as short as it can be and holds only the facts that matter: what happens and when, why, what was decided, what is to be done, how to check it. No line references, no code map, no description of how the code looks today: it may change before the next session reads it. Write such evidence down only when the user asks for it; here in the session it is welcome.
- **The machine's limits:** Vitest with `--maxWorkers=4`, one `dotnet test` process at a time.
- **An app you start by hand** gets data of its own in a scratch folder: database, uploads, photos, backups, exports, keys and settings file (`scripts/test-e2e.sh` shows the variables). Without them, also with `mise run dev:api`, it opens the developer's own database and migrates it.
- **Facts over guesses.** Say of each claim how you know it: reproduced, read in the code, or not checked.

## 1. The gate, the branch, the claim

First name the conversation `[TankStat] TRIAGE #N`, so that the user finds it by its issue (*Tools in any agent*).

`gh issue view N --json number,title,state,author,labels,body,comments` (outside a terminal, `--comments` prints the comments without the issue's own text). First check who set the workflow's labels on it, closed or not (*Labels*).

- **Closed:** stop at once. Tell the user, and do nothing else.
- **`triaging`:** another agent is on the issue, or was and stopped. Tell the user what you find of its work and how old it is (the latest comments, `gh issue view N --comments`), and ask whether to take it over or leave it.
- **`triaged` or `in progress`:** as a rule it has a handoff already, and `dev` may be building from it. Tell the user, and ask whether to check the handoff against its base branch as it is now (an older one against the branch in its *Checked against*), to triage the issue again, or to leave it. A check needs no claim: it leaves the labels alone and ends with a short comment (what no longer holds, or that all of it still does).

When the user's words already say which ("take over #80", "has #80 drifted since its triage?"), go on without asking.

**The branch to start from** (the base) comes from the user's words, otherwise from the issue: the *Base branch* line of its handoff, or else its text, each only when the person who wrote it may write here (*Labels*). A PR's number, also in "builds on #352", stands for that PR's branch. When neither names one, when the one named is gone from the remote (`git fetch origin <base>` fails; `gh pr list --state all --head <base>` says what became of it), or when the handoff waits for a merge that has not happened, ask the user before anything else, the claim included, and together with any question from the gate: the latest `main`, the branch of an open PR that the issue builds on (`gh pr list`), or another they name. Never assume one, not even `main`. When the user's words and the issue differ, the user's words win; say so. An older handoff's *Checked against* only says what was read, not where to start.

**The checkout.** A triage reads and runs the base branch's code, so the repository folder has to be on that branch, without uncommitted changes. When `git status -sb` shows something else, ask the user before you touch it, together with the questions above: switch there, and back when you are done (recommended), or stay and only compare; the reproduction then runs on other code, and the handoff has to say so.

Claim it as soon as the gate passes and both are settled, before any analysis, so that no other agent starts on it meanwhile: `gh issue edit N --add-label triaging` (with `--remove-label triaged` on a new triage, or `dev` could start from the old handoff). The label stays on while a question waits, and comes off when `triaged` goes on (step 8). If you give the triage up, take it off, put the checkout back (step 3) and say so on the issue.

## 2. Read everything

The issue with every comment, and every linked issue, PR and external page. Restate the problem in one paragraph before you turn to the code.

When another open issue describes the same problem, go on with the one that has the better discussion: claim that one too (step 1 holds for it as well), and its handoff carries what only the other one says.

## 3. Find the code

Read and run the base branch as it is on the remote now (`git fetch origin <base>`):

- The checkout is on it already: `git merge --ff-only origin/<base>`.
- The user agreed to a switch (step 1): `git switch --detach origin/<base>`. Note the branch the checkout was on: it goes back there when you are done, also after a mere check of a handoff.
- It stays on another branch: `git diff HEAD origin/<base> -- <files>` shows where the files you read differ from the base.

`mise run install` when the lockfiles changed since the last install.

Find where the behaviour lives, beginning with the files the issue names, and check AGENTS.md and the `.agents/rules/` file of each area for its rules and conventions.

## 4. Reproduce it

Prefer evidence to reasoning: a throwaway unit test or probe, a run in a real browser (Playwright), a request against a running server. Say plainly whether the problem is **confirmed**, **partly reproduced** or **not reproduced**, and what you ran.

## 5. Find the cause

Explain the mechanism and the evidence for it, in the session with file:line references. When the issue's description turns out wrong or incomplete, say so and correct the title.

## 6. Plan the fix

First settle every decision point, and every UI question until the user says it is settled; the plan builds on their answers. Draft the plan while the UI questions are still open, and let the advisor look for gaps in it then. Most have been a case beside the main one (a refusal, nothing found, no connection, a second try) or a text nobody had approved. One found after the user called the UI settled opens it again.

Then the plan: numbered steps, each with an acceptance criterion; the cases to test and in which layer (unit, integration, real browser; a new or changed user flow always gets a Playwright test in `src/frontend/tankstat-react/e2e`); the docs to update; what is out of scope; related issues. It says what must be true afterwards, not how the code is to be written: a way to do it belongs in it only when you tried it or the user chose it. When many places need the same change, it gives the rule that finds them, not a list.

## 7. Write the handoff

A separate bug found on the way is not fixed here. File it first, so that the handoff can name it: `gh issue create --label bug --title ... --body-file <file>`.

The handoff is a comment on the issue (`gh issue comment N --body-file <file>`). After a new triage its first line says that it replaces the earlier one. It holds, in this order and each as short as it can be (*Simple records*), a point with nothing in it left out:

1. **Base branch:** its name and the commit it was checked at (`git rev-parse --short origin/<base>`), what has to be merged into it before the work can start, if anything, and the number of PRs when the plan takes more than one;
2. the problem and its cause, in one paragraph;
3. the facts the plan rests on, with how each is known: what you ran and what came out, what you only read, what was not tried;
4. the decisions, numbered: each question and what the user chose, in their words where they added any. Say that it was the user's choice: `dev` follows it and never reopens it. The settled UI and the settled process belong here, written so that the page is not needed, with its link for reference if it has one ([what each holds](references/mockups-and-diagrams.md#what-to-write-down));
5. the plan with its acceptance criteria, and the cases to test;
6. how to reproduce it: the steps or commands, a script only when there is no shorter way (in a `<details>` block);
7. the pitfalls the code does not show, and related issues.

## 8. Labels and other issues

- `gh issue edit N --add-label triaged --remove-label triaging` once the handoff is posted: the issue is ready for `dev`, and the claim is released.
- The duplicate M (step 2) is closed once the handoff stands on N, the issue that is kept: `gh issue close M --duplicate-of N`, `gh issue edit M --add-label duplicate --remove-label triaging`.

## 9. Report

Put the checkout back if you switched it (step 3). Then in chat, briefly: the base branch, the cause, the decisions the user took, the plan, the link to the comment, and that no code was changed.

## Tools in any agent

This skill works in any coding agent that reads `SKILL.md` files from `.agents/skills/` (Claude Code does through links in `.claude/skills/`). Where it names a capability, use your agent's equivalent:

- **The advisor:** a second opinion from a stronger reviewer that sees the whole session (Claude Code: the `advisor` tool; elsewhere a reviewer model or subagent, given the task, what you found and the question).
- **Asking the user:** Claude Code's `AskUserQuestion`; elsewhere a message with numbered options, then wait for the answer.
- **The conversation's name:** in Claude Code a hook has set it when the user typed the command with the number; otherwise (you found the number yourself, or the user asked in words) run `node .claude/hooks/conversation-name.mjs "<name>"`. Elsewhere rename the conversation if your agent can, or tell the user the name.
- **A mockup or diagram page:** in Claude Code an artifact, after reading the design and diagram guidance your session offers with it; elsewhere an HTML file in a scratch folder outside the repository, its path given to the user.
- **Code lookups:** the LSP where your agent has one (Claude Code: the `LSP` tool, loaded through `ToolSearch` when it is deferred), grep otherwise.
- **The project's rules** hold in every agent: AGENTS.md, the `.agents/rules/` file of each area, and the attribution lines AGENTS.md names (your own tool's line in place of "Generated with Claude Code").
