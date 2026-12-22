import type { EngineInterface, Register, TurnStepResult } from 'claude-code'

// Answers "gemini- ...", "chat- ..." and "both- ..." messages with Gemini or ChatGPT, through
// hook.mjs, in place of Claude's reply: the turn's model
// request is never sent, so it uses no Claude tokens, and the answer shows as an
// ordinary reply (not the red "A hook blocked your prompt" card a settings hook gets).
//
// hook.mjs makes the final call on what counts ("chat-astra ..." does, "chat-hello ..."
// does not); a message it passes on goes to Claude as usual.
//
// After "chat-on" or "gemini-on", every message the person types in that chat is
// answered this way, prefix or not, until "chat-off". hook.mjs keeps that switch in
// conversations/<chat id>.json.

// Where Node.js usually is, for apps that start without the terminal's PATH.
const NODES = ['node', 'C:/Program Files/nodejs/node.exe', '/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']
const LOOKS_LIKE_OURS = /^\s*(?:(?:gemini|chatgpt|chat)(?:\s*[-:]\s|-[a-z])|both-(?:\s|(?:new|on|off)\b))/i
// While switched on, these still go to Claude: "claude- ...", slash commands, and messages the
// app writes itself in the person's name (<ci-monitor-event>, <task-notification>, ...).
const FOR_CLAUDE = /^(?:claude\s*[-:]\s|\/[a-z]|<[a-z]+(?:-[a-z]+)+[\s>])/i
const FROM_THE_PERSON = new Set(['composer', 'bridge', 'sdk'])
const TEN_MINUTES = 600_000
// The desktop app stops a running answer when the person sends another message, which then
// starts at once. One that starts later than this came after a plain Stop.
const RIGHT_AFTER_MS = 2_000
// The app can put notes for Claude in front of a message ("An MCP server did not start",
// the no-folder note on a session's first message), so they are left out before matching.
const NOTE = /<system-reminder>[\s\S]*?<\/system-reminder>/g
const typed = (text: string) => text.replace(NOTE, '').trim()
const WHO_WROTE_IT =
  'Note from the AI bridge add-on: replies in this conversation that start with "[Gemini · …]" or ' +
  '"[ChatGPT · …]" were written by Gemini or ChatGPT on the user\'s own plans, not by you. The add-on ' +
  'answered those messages itself (the ones starting with gemini-, chat- or both-, or every message while the ' +
  'user had it switched on) and made no request to you. Treat them as Gemini\'s or ChatGPT\'s answers.'

let foundNode: string | undefined
async function findNode($: EngineInterface): Promise<string> {
  for (const node of foundNode ? [] : NODES) {
    try {
      if ((await $.process.run([node, '--version'])).exitCode === 0) { foundNode = node; break }
    } catch { /* not there: try the next one */ }
  }
  if (!foundNode) throw new Error('Node.js was not found. Install it from https://nodejs.org and start a new chat.')
  return foundNode
}

// The folder bridge.mjs writes to (DATA there).
async function dataFolder($: EngineInterface): Promise<string> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  return (await $.env.get('AI_BRIDGE_HOME')) ?? `${home}/ai-bridge`
}

async function isSwitchedOn($: EngineInterface): Promise<boolean> {
  try {
    return !!JSON.parse(await $.fs.read(`${await dataFolder($)}/conversations/${await $.session.id()}.json`)).on
  } catch {
    return false // no file: nothing was ever asked in this chat
  }
}

export const register: Register = on => {
  // Messages the person typed that may be ours, from prompt.submit until their turn starts:
  // the text, and whether pictures or files came with it.
  const submitted = new Map<string, boolean>()
  // The same, by the turn each one started.
  const asked = new Map<string, { text: string; hasFiles: boolean }>()
  // Claude reads the add-on's replies as its own on its next turn: the first message
  // Claude gets after one carries a note, unseen by the person, saying who wrote them.
  let isUnexplained = false
  // Questions stopped before their answer came, sent along with the message that stopped them.
  let unanswered: string[] = []
  let stoppedAt = 0

  on('prompt.submit', async ($, e, next) => {
    const text = typed(e.text)
    const hasFiles = !!e.attachments?.length
    const mayBeOurs = FROM_THE_PERSON.has(e.origin.kind) && !e.isMeta && !e.command &&
      (text !== '' || hasFiles) && !FOR_CLAUDE.test(text)
    if (mayBeOurs) submitted.set(text, hasFiles)
    if (!isUnexplained || LOOKS_LIKE_OURS.test(text) || (mayBeOurs && (await isSwitchedOn($)))) return next(e)
    isUnexplained = false
    return next({ ...e, context: [...(e.context ?? []), WHO_WROTE_IT] })
  })

  // Only a message that starts a turn is answered here. One sent while Claude is
  // working joins Claude's running turn (no turn.start), so Claude reads it and the
  // gemini/chat skills hand it on. Holding it back instead was tried on 2026-12-19:
  // Claude Code then shows the red "hook blocked your prompt" card anyway. One sent
  // while Gemini or ChatGPT is answering waits and starts a turn of its own.

  on('turn.start', ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const text = typed(e.text)
    const hasFiles = submitted.get(text)
    submitted.delete(text)
    if (hasFiles !== undefined || LOOKS_LIKE_OURS.test(text)) asked.set(e.turnId, { text, hasFiles: !!hasFiles })
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const message = e.agentId === undefined && e.index === 0 ? asked.get(e.turnId) : undefined
    asked.delete(e.turnId)
    const earlier = e.agentId === undefined && Date.now() - stoppedAt < RIGHT_AFTER_MS ? unanswered : []
    if (e.agentId === undefined) unanswered = []
    if (!message || !(LOOKS_LIKE_OURS.test(message.text) || (await isSwitchedOn($)))) return yield* next(e)

    let reply: string | undefined
    try {
      const ran = await $.process.run([await findNode($), `${$.plugin.root}/hook.mjs`], {
        // The chat's id lets hook.mjs continue what this chat already said to Gemini or ChatGPT.
        stdin: JSON.stringify({ prompt: message.text, session_id: await $.session.id(), has_files: message.hasFiles, earlier }),
        env: { AI_BRIDGE_SOURCE: 'Claude Code' },
        timeoutMs: TEN_MINUTES,
      })
      const out = ran.stdout.trim()
      if (!out) return yield* next(e) // not one of ours after all: Claude answers
      reply = String(JSON.parse(out).reason ?? '').trim()
      if (!reply) reply = `[AI bridge] got no answer.${ran.stderr ? `\n\n${ran.stderr.trim()}` : ''}`
    } catch (err) {
      if (next.signal.aborted) {
        unanswered = [...earlier, message.text]
        stoppedAt = Date.now()
        reply = '[AI bridge · stopped before the answer came]'
      } else {
        reply = `[AI bridge] failed: ${err instanceof Error ? err.message : String(err)}`
      }
    }

    isUnexplained = true
    yield { kind: 'text', index: 0, text: reply }
    yield { kind: 'stop', stopReason: 'end_turn', usage: null }
    const result: TurnStepResult = {
      turnId: e.turnId, index: e.index, answer: reply, toolUses: [], stopReason: 'end_turn', usage: null,
    }
    return result
  })
}
