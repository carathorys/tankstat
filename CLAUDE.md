@AGENTS.md

## Claude Code

`AGENTS.md`, imported above, is the guidance for every agent: change it there. Here is only what Claude Code alone needs.

- `.claude/rules` and the entries of `.claude/skills/` are links into `.agents/`: edit the files there. A new skill needs its link in `.claude/skills/`.
- A rule file loads by itself once a file named in its `paths:` is read. That does not replace reading it before you start.
- In the maintainer's sessions, no git worktree means no `EnterWorktree` either. `.claude/settings.json` turns the worktree guard of background sessions off for this (`worktree.bgIsolation: none`).
- Conversation names, in the maintainer's sessions: a hook sets the name when `/triage 80`, `/dev 80` or `/review 99` is typed. Set any other name, and a new one when the task changes, from the repository folder with `node .claude/hooks/conversation-name.mjs "<name>"`: it shows from the user's next message on. A subagent sets none, or it would rename the user's conversation.
