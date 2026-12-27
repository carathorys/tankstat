---
name: triage
description: Triages a GitHub issue of this repository without fixing it. Claims the issue, reproduces it, finds the cause, puts every open decision to the user (a UI question with a clickable mockup, a process question with diagrams) and posts a plan on the issue that another agent can implement. Use when asked to triage, analyse or investigate an issue (`/triage 80`, "triage the next untriaged issue"). Never implements the fix.
argument-hint: "<issue number> | next [base branch]"
---

# Triage an issue

A triage ends with a comment on the issue, the handoff: what happens, why, and a plan that anyone, human or agent, can build from without working it out again. Everything you learn goes there: `dev` starts from the issue alone, and refuses one that is not `triaged`.

The argument is an issue number, or `next`: the oldest open issue with neither `triaged` nor `triaging` (`gh issue list --search "-label:triaged -label:triaging sort:created-asc" --limit 1`). Say which one you picked and why. What follows may name the branch to start from (step 1).

## Throughout

### Questions and decisions

A decision point is any place where the fix could go more than one reasonable way and the code, CLAUDE.md, the rules and the issue do not settle it. Examples: what the app should do (a behaviour, a wording, a default), which reading of a vague issue is meant, what is in scope and what becomes an issue of its own, a trade-off the user would notice (a migration, a setting, a breaking change). Ask the advisor first, then the user: the decision is the user's, not yours and not the advisor's. Technical choices that the code's conventions already make (where a helper lives, which test layer) are no decision points; follow the conventions and say so in the plan.

Ask so that the question stands on its own, since the user may see only the dialog: what you found (file:line, commits, the issue's words, a reproduction or test output), every option with what it leads to (behaviour, size, risks), the advisor's view, and your recommendation first, marked *(Recommended)*. The user can always take a path of their own; say so when the options are not exhaustive.

### UI and process questions

A question about the UI (a layout, a control, a dialog, a flow, a wording on screen, a state such as empty, loading, error or offline) is always asked with a clickable mockup of the options. A question about a process (how something moves through the app or the server, such as a sign-in, the offline sync, a backup or an import, or the order of its steps) is asked with diagrams made beforehand. Read [references/mockups-and-diagrams.md](references/mockups-and-diagrams.md) before you build either.

A UI question is not done when the user picks an option. Each choice opens the next questions (the states, the wording, the phone layout, keyboard and screen reader, edge cases): ask them in a new round, on a fresh page that shows only this round's questions, and ask every time whether the UI is settled or there is more to change. It is settled when the user says so in so many words ("done", "that's it", "settled"). Silence, a choice on its own, or "looks good" followed by a further remark is not that.

Until then the triage is not finished: the issue keeps `triaging` and gets neither `triaged` nor a handoff. If the user goes away, the work waits; tell them where it stands and which question is open.

### The advisor

Ask it once you have the facts and the cause, before the plan; before a question goes to the user; when a reproduction does something you did not expect or you are stuck; and before you post the handoff. Each call sends it the whole session, so what the code, the rules or the issue already settle needs none.

Weigh its advice. When it contradicts what you found (in the code, a test, an issue), say so in a further call instead of switching silently. Without an advisor, or when it fails, tell the user once and go on with your own judgement; what is the user's to decide still goes to the user.

### Ground rules

- **One checkout.** Work in the repository folder itself: no `git worktree` and no other copy of the repository unless the user asks for one. One agent works here at a time, and the LSP indexes only this folder.
- **No source file changes.** Probes live in a scratch folder outside the repository, or are deleted before you finish. They are never committed.
- **Few tests.** Only those the reproduction needs, never the full suite.
- **The machine's limits:** Vitest with `--maxWorkers=4`, one `dotnet test` process at a time.
- **An app you start by hand** gets data of its own in a scratch folder: database, uploads, photos, backups, exports, keys and settings file (`scripts/test-e2e.sh` shows the variables). Without them, also with `mise run dev:api`, it opens the developer's own database and migrates it.
- **Facts over guesses.** A claim without a file:line reference or a reproduction is marked as such.

## 1. The gate, the branch, the claim

`gh issue view N --json number,title,state,labels,body,comments` (outside a terminal, `--comments` prints the comments without the issue's own text).

- **Closed:** stop at once. Tell the user, and do nothing else.
- **`triaging`:** another agent is on the issue, or was and stopped. Tell the user what you find of its work and how old it is (the latest comments, `gh issue view N --comments`), and ask whether to take it over or leave it.
- **`triaged`,** with or without `in progress`: it has a handoff already, and `dev` may be building from it. Tell the user, and ask whether to check the handoff against its base branch as it is now, to triage the issue again, or to leave it. A check needs no claim: it leaves the labels alone and ends with a short comment (what moved, what still holds).

When the user's words already say which ("take over #80", "has #80 drifted since its triage?"), go on without asking.

**The branch to start from** (the base) comes from the user's words, otherwise from the issue: its text, or the *Base branch* line of its handoff. A PR's number stands for its branch. When neither names one, or the one named is gone from the remote, ask the user before anything else, the claim included, and together with any question from the gate: the latest `main`, the branch of an open PR that the issue builds on (`gh pr list`), or another they name. Never assume one, not even `main`. When the user's words and the issue differ, the user's words win; say so. An older handoff's *Checked against* only says what was read, not where to start.

Claim it as soon as the gate passes and the branch is settled, before any analysis, so that no other agent starts on it meanwhile: `gh issue edit N --add-label triaging` (with `--remove-label triaged` on a new triage, or `dev` could start from the old handoff). The label stays on while a question waits, and comes off when `triaged` goes on (step 8). If you give the triage up, take it off and say so on the issue.

## 2. Read everything

The issue with every comment, every linked issue, PR and external page, and the files it names. Restate the problem in one paragraph before you turn to the code.

When another open issue describes the same problem, go on with the one that has the better discussion: claim that one too (step 1 holds for it as well), and its handoff carries what only the other one says.

## 3. Find the code

Map where the behaviour lives (file:line). What counts is the base branch as it is on the remote now, and the checkout is often on another one: `git fetch origin <base>`, then `git diff HEAD origin/<base> -- <files>` shows whether the files you read differ there. Check CLAUDE.md and the `.claude/rules/` file of each area for its rules and conventions.

## 4. Reproduce it

Prefer evidence to reasoning: a throwaway unit test or probe, a run in a real browser (Playwright), a request against a running server. Say plainly whether the problem is **confirmed**, **partly reproduced** or **not reproduced**, and what you ran.

## 5. Find the cause

Explain the mechanism with file:line references and the evidence. When the issue's description turns out wrong or incomplete, say so and correct the title.

## 6. Plan the fix

First settle every decision point, and every UI question until the user says it is settled; the plan builds on their answers. Draft the plan while the UI questions are still open, and let the advisor look for gaps in it then: one found after the user called the UI settled opens it again.

Then the plan: numbered steps, each with an acceptance criterion; the tests to add (unit, integration, real browser; a new or changed user flow always names its Playwright test in `src/frontend/tankstat-react/e2e`); the docs to update; what is out of scope; related issues.

## 7. Write the handoff

A separate bug found on the way is not fixed here. File it first, with what you know, so that the handoff can name it: `gh issue create --label bug --title ... --body-file <file>`.

The handoff is a comment on the issue (`gh issue comment N --body-file <file>`). After a new triage its first line says that it replaces the earlier one. It holds, in this order:

1. **Base branch:** its name and the commit it was checked at (`git rev-parse --short origin/<base>`), what has to be merged first, and how many PRs when it is not one;
2. the problem in one paragraph;
3. the verified facts, in a table when there are several cases;
4. the code map;
5. the decisions: each question, its options, and what the user chose, in their words where they added any. Say that it was the user's choice: `dev` follows it and never reopens it. The settled UI and the settled process belong here, written so that the page is not needed, with its link for reference ([what each holds](references/mockups-and-diagrams.md#what-to-write-down));
6. the plan with its acceptance criteria, and the tests;
7. how to reproduce it: commands and scripts verbatim, in a `<details>` block when long;
8. the pitfalls you hit, and related issues.

## 8. Labels and other issues

- `gh issue edit N --add-label triaged --remove-label triaging` once the handoff is posted: the issue is ready for `dev`, and the claim is released.
- The duplicate M (step 2) is closed once the handoff stands on N, the issue that is kept: `gh issue close M --duplicate-of N`, `gh issue edit M --add-label duplicate --remove-label triaging`.

## 9. Report

In chat, briefly: the base branch, the cause, the decisions the user took, the plan, the link to the comment, and that no code was changed.

## Tools in any agent

This skill works in any coding agent that reads `SKILL.md` files (Claude Code from `.claude/skills/`, others from `.agents/skills/`, the same files). Where it names a capability, use your agent's equivalent:

- **The advisor:** a second opinion from a stronger reviewer that sees the whole session (Claude Code: the `advisor` tool; elsewhere a reviewer model or subagent, given the task, what you found and the question).
- **Asking the user:** Claude Code's `AskUserQuestion`; elsewhere a message with numbered options, then wait for the answer.
- **A mockup or diagram page:** in Claude Code an artifact, after reading the design and diagram guidance your session offers with it; elsewhere an HTML file in a scratch folder outside the repository, its path given to the user.
- **Code lookups:** the LSP where your agent has one (Claude Code: the `LSP` tool, loaded through `ToolSearch` when it is deferred), grep otherwise.
- **The project's rules** hold in every agent: CLAUDE.md from *Toolchain and commands* on, the `.claude/rules/` file of each area, and the attribution lines CLAUDE.md names (your own tool's line in place of "Generated with Claude Code").
