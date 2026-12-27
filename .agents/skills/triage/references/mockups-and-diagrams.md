# Mockups and diagrams that go with a question

How to build the page for a question about the UI or about a process, in `triage` and in `dev`. When a UI question counts as settled is said in the skill itself.

## The page

- One self-contained HTML page that the user opens and clicks through, its file outside the repository (*Tools in any agent* in the skill says how to publish it).
- Every round has a fresh page, republished over the last one so that its link or path stays the same. It shows only this round's questions: nothing that is settled, no option that was turned down, no list of all the texts. This is the maintainer's decision: a page that keeps the earlier rounds hides the new questions.
- The options are named exactly as in the question (*A*, *B*, ...). A short note under each says what it changes and what it costs.
- The question gives the link or path, the options by these names, and your recommendation first. It also says that the user can take a path of their own: describe it, or ask for a change to an option ("B, but the button on the left").

## A UI question: a clickable mockup

- Each option is a mockup to click through, switched by tabs or a toggle. Buttons, menus, dialogs and steps react to clicks, so that the flow can be tried and not only looked at.
- It looks like the app: the theme's colours in the light and the dark scheme, the real English strings (from `en.json`, or the proposed ones, marked as new and with their Hungarian beside them), a phone and a desktop width (a switch, or side by side).
- It covers the states that matter to the question, and follows the touch-target and accessibility rules of `.agents/rules/frontend.md`.

## A process question: diagrams

A process is a user flow across pages, sign-in and sessions, offline sync and its outbox, a backup or restore, the setup, a notification's way from producer to bell, a scheduled job, an import, or the order of steps in one of them. The diagrams come before the question, so that the user can understand the problem in depth and not only pick an answer. They share one page with the mockup when there is one.

- **Choose the diagrams that explain it:** a flow chart for steps and branches; a sequence diagram for who calls whom and in what order (browser, service worker, API, database, an outside provider); a state diagram for the states of an entity or a connection; a timeline for what happens when (timers, retries, a restart); a data-flow picture for where data is kept and copied. As many as the question needs, and none that only repeats another.
- **Today's behaviour first,** from the code and the reproduction, with the place where it goes wrong marked. Then each option as a diagram of its own, with the steps it adds, removes or moves made visible, and the cases that decide between them (offline, two devices, a failure halfway, a restart).
- **A clickable walk-through** when the process has choices or steps a person takes: next and back, a choice at each branch, the path taken highlighted on the diagram, so that each option can be tried from start to end. The rules of a mockup above hold for it too.
- **Then ask,** as for any decision point, and ask in a new round what the answer leaves open.

## What to write down

The page shows only the last round, so the text has to carry all that was settled, in as few words as that takes: the handoff in triage, the PR's description and the comment on the issue in dev. Give the page's link for reference, and say when it is private to the user.

- **The settled UI,** precise enough to build without the mockup: the layout at both sizes, every string (the English and the Hungarian to add), the states, the interactions, the accessibility.
- **The settled process** as a Mermaid diagram (GitHub draws a `mermaid` code block in a comment), with the steps described in words beside it.
