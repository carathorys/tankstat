// Names this Claude Code conversation after its task: "[TankStat] TRIAGE #80", "[TankStat] DEV #80", "[TankStat] REVIEW #99", or
// "[TankStat]" and a few words for other work. An agent cannot rename its conversation; only a hook can, when a message arrives. So
// this file is both:
//
//   the UserPromptSubmit hook of .claude/settings.json: a typed /triage, /dev or /review names the conversation at once
//   node .claude/hooks/conversation-name.mjs "TRIAGE #80": the agent leaves any other name, and the next message puts it on
//
// It must never hold a message back, hence the "|| true" in the settings.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const title = (name) => `[TankStat] ${name}`
// Where a name waits: beside this file, which git ignores (*.local).
const waiting = (session) => join(import.meta.dirname, `conversation-name.${session}.local`)

/** The task of a typed command, read as the skills read it: `next` when it stands first, otherwise the first number. */
function typedTask(prompt) {
  const [, skill, given] = /^\s*\/(triage|dev|review)\s+(.+)/s.exec(prompt) ?? []
  if (!skill) return undefined
  const words = given.replace(/--max-findings[\s=]+\S+/g, '')
  if (/^\s*(?:(?:-\S+|low|medium|high|xhigh|max)\s+)*next\b/i.test(words)) return `${skill.toUpperCase()} next`
  // 80, #80, (#80), tankstat#80 or a link to it, but not the 0 of feature/0.16
  const number = /(?:^|\s)(?:\S*#|\S*\/(?:issues|pull)\/|[^\w\s]*)(\d+)\b(?!\.\d)/.exec(words)?.[1]
  return number && `${skill.toUpperCase()} #${number}`
}

const given = process.argv.slice(2).join(' ').replace('[TankStat]', '').replace(/[\s\p{Cc}]+/gu, ' ').trim()
if (given) {
  const session = process.env.CLAUDE_CODE_SESSION_ID
  if (!session) throw new Error('Not in a Claude Code conversation: tell the user the name instead.')
  writeFileSync(waiting(session), title(given))
  console.log(`From the next message on, this conversation is called: ${title(given)}`)
} else {
  const { prompt, session_id: session, session_title: current } = JSON.parse(readFileSync(0, 'utf8'))
  const task = typedTask(prompt)
  let name = task && title(task)
  if (existsSync(waiting(session))) {
    name ??= readFileSync(waiting(session), 'utf8')
    rmSync(waiting(session))
  }
  if (name && name !== current) {
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', sessionTitle: name } }))
  }
}
