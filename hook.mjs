// Answers "gemini- ..." and "chat- ..." messages through the bridge, without Claude.
// Reads {"prompt": "...", "session_id": "..."} on stdin and prints {"decision":"block","reason":"<answer>"},
// or prints nothing (exit 0) for every other message. "has_files": true says pictures or files
// came with the message; the bridge can't send those on, so it says so instead.
//
// The Claude Code add-on (hooks/register.ts) runs this and shows the reason as a normal
// reply. It also still works as a UserPromptSubmit settings hook, where Claude Code
// shows the reason in a red "A hook blocked your prompt" card instead.
//
//   gemini- <question>            Gemini, default model
//   gemini-hydrogen-high <q>      Gemini Hydrogen, high effort
//   chat: <question>              ChatGPT, default model
//   chat-astra <question>         ChatGPT, Astra
//   chat-new <question>           ChatGPT, forgetting what was said to it before in this chat
//   chat-new                      only forget; also chat-new-astra-high <question>
//   chat-on                       from now on every message in this chat goes to ChatGPT, no prefix
//                                 needed; also chat-on <question>, chat-on-astra-high
//   chat-off                      back to Claude (gemini-off does the same)
//   claude- <question>            while switched on: this one message goes to Claude
//
// Messages with the same session_id continue one conversation per provider.
//
// "/gemini" and "/chat" are left to the Claude Code skills (Claude reads them, so they cost tokens).

const EFFORT = '(?:low|light|medium|high|xhigh|max)';
// prefix, then "-" or ":" and whitespace, then the question
const PLAIN = /^\s*(gemini|chatgpt|chat)\s*[-:]\s+([\s\S]+)$/i;
// prefix-model[-effort], then whitespace or ":", then the question
const WITH_MODEL = new RegExp(`^\\s*(gemini|chatgpt|chat)-([a-z][a-z0-9.]*)(?:-(${EFFORT}))?\\s*:?\\s+([\\s\\S]+)$`, 'i');

// prefix-new or prefix-on, [-model[-effort]], then the question, if any
const COMMAND = new RegExp(`^\\s*(gemini|chatgpt|chat)-(new|on)(?:-([a-z][a-z0-9.]*)(?:-(${EFFORT}))?)?(?:\\s*[.!]?\\s*$|\\s*:\\s*|\\s+)([\\s\\S]*)$`, 'i');
const OFF = /^\s*(?:gemini|chatgpt|chat)-off(?:\s*[.:!]?\s*$|\s*:?\s+(?=\S))/i;
const FOR_CLAUDE = /^\s*claude\s*[-:]\s/i;

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

function pass() { process.exit(0); }

function answer(reason) {
  process.stdout.write(JSON.stringify({ decision: 'block', reason }));
  process.exit(0);
}

let prompt = '', chat = null, hasFiles = false;
try {
  const input = JSON.parse(await readStdin());
  prompt = String(input.prompt || '');
  chat = input.session_id || null;
  hasFiles = !!input.has_files;
} catch { pass(); }

const { ask, describeModels, forgetConversation, getSwitch, headline, normalizeProvider, setSwitch } = await import('./bridge.mjs');
const NAMES = { gemini: 'Gemini', chat: 'ChatGPT' };
const FREE = 'no Claude tokens';
// Only the bridge's own model names count, so "gemini-powered apps ..." is not for the bridge.
const known = (m) => m && (!m.word || describeModels()[normalizeProvider(m.name)].models.includes(m.word.toLowerCase())) ? m : null;

if (FOR_CLAUDE.test(prompt)) pass();

const off = prompt.match(OFF);
if (off) {
  const was = getSwitch(chat);
  if (was) setSwitch(chat, null);
  if (prompt.slice(off[0].length).trim()) pass(); // "chat-off <question>": Claude gets the question
  answer(was
    ? `[${NAMES[was.provider]} · switched off · ${FREE}]\n\nOff. Your messages in this chat go to Claude again.`
    : `[AI bridge · ${FREE}]\n\nIt was already off. Your messages in this chat go to Claude.`);
}

const parts = (m, keys) => m && Object.fromEntries(keys.map((k, i) => [k, m[i + 1]]));
const asked = known(parts(prompt.match(COMMAND), ['name', 'command', 'word', 'effort', 'query']))
  || parts(prompt.match(PLAIN), ['name', 'query'])
  || known(parts(prompt.match(WITH_MODEL), ['name', 'word', 'effort', 'query']));

let provider, model, query, viaSwitch = false;
if (asked) {
  provider = normalizeProvider(asked.name);
  model = asked.word ? [asked.word, asked.effort].filter(Boolean).join(' ') : null;
  query = asked.query.trim();
} else {
  const on = getSwitch(chat);
  if (!on) pass();
  ({ provider, model } = on);
  query = prompt.trim();
  viaSwitch = true;
}

const command = asked?.command?.toLowerCase();
if (command === 'new') {
  forgetConversation(provider, chat);
  if (!query) answer(`[${NAMES[provider]} · new conversation · ${FREE}]\n\nStarted over. Your next ${provider}- message begins a new conversation with ${NAMES[provider]}.`);
}
if (command === 'on') {
  if (!setSwitch(chat, { provider, model })) answer(`[${NAMES[provider]} · ${FREE}]\n\nCould not switch: this chat's settings could not be saved. Keep using ${provider}- in front of your messages.`);
  viaSwitch = true;
  if (!query) answer(`[${NAMES[provider]} · switched on · ${FREE}]\n\nOn. Everything you type in this chat now goes to ${NAMES[provider]}${model ? ` (${model})` : ''}, no prefix needed.\n\n- \`${provider}-off\` goes back to Claude.\n- \`claude- <question>\` asks Claude just once.`);
}
if (hasFiles) answer(`[${NAMES[provider]} · not sent · ${FREE}]\n\nPictures and files can't go to ${NAMES[provider]} from here, so nothing was sent. Send the text on its own, or start the message with \`claude- \` to ask Claude.`);
if (!query) pass();

const r = await ask(provider, query, { model, chat, source: process.env.AI_BRIDGE_SOURCE || 'Claude Code hook' });
const head = headline(r, ...(viaSwitch ? ['switched on', FREE] : [FREE]));
answer(r.ok ? `${head}\n\n${r.text.trim()}` : `${head} failed:\n${r.error}`);
