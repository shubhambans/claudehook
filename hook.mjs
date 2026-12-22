// Answers "gemini- ...", "chat- ..." and "both- ..." messages through the bridge, without Claude.
// Reads {"prompt": "...", "session_id": "..."} on stdin and prints {"decision":"block","reason":"<answer>"},
// or prints nothing (exit 0) for every other message. "has_files": true says pictures or files
// came with the message; the bridge can't send those on, so it says so instead. "earlier" lists
// messages typed just before that were stopped unanswered; they are sent along with this one.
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
//   both- <question>              ChatGPT and Gemini, side by side; also both-new, both-on, both-off
//   claude- <question>            while switched on: this one message goes to Claude
//   switch to hydrogen high       while switched on: same as gemini-on-hydrogen-high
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
// "both" is an everyday word ("both - please", "both: yes"), so its hyphen must be attached and
// nothing else counts. It always uses the default models.
const BOTH = /^\s*both-(?:(new|on)(?:\s*[.!]?\s*$|\s+)|\s+)([\s\S]*)$/i;
const OFF = /^\s*(?:gemini|chatgpt|chat|both)-off(?:\s*[.:!]?\s*$|\s*:?\s+(?=\S))/i;
// The whole message has to be this, so "switch to neon lights in the kitchen?" stays a question.
const SWITCH_TO = new RegExp(`^\\s*(?:switch|change)\\s+(?:back\\s+)?to\\s+(?:(gemini|chatgpt|chat)\\s+)?([a-z][a-z0-9.]*?)(?:[\\s-]+(${EFFORT}))?\\s*[.!]?\\s*$`, 'i');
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

let prompt = '', chat = null, hasFiles = false, earlier = [];
try {
  const input = JSON.parse(await readStdin());
  prompt = String(input.prompt || '');
  chat = input.session_id || null;
  hasFiles = !!input.has_files;
  if (Array.isArray(input.earlier)) earlier = input.earlier.map(String);
} catch { pass(); }

const { ask, describeModels, forgetConversation, getSwitch, headline, normalizeProvider, setSwitch } = await import('./bridge.mjs');
const NAMES = { gemini: 'Gemini', chat: 'ChatGPT', both: 'ChatGPT and Gemini' };
const each = (provider) => (provider === 'both' ? ['chat', 'gemini'] : [provider]);
const FREE = 'no Claude tokens';
// Only the bridge's own model names count, so "gemini-powered apps ..." is not for the bridge.
const known = (m) => m && (!m.word || describeModels()[normalizeProvider(m.name)].models.includes(m.word.toLowerCase())) ? m : null;

// Said in words while switched on: "switch to hydrogen high" is gemini-on-hydrogen-high,
// "switch to gemini" is gemini-on, "switch to claude" is chat-off.
function inCommands(text) {
  const m = text.match(SWITCH_TO);
  if (!m || !getSwitch(chat)) return text;
  const [, name, word, effort] = m;
  if (!name && !effort) {
    if (/^claude$/i.test(word)) return 'chat-off';
    if (/^both$/i.test(word) || normalizeProvider(word)) return `${normalizeProvider(word) || 'both'}-on`;
  }
  const models = describeModels();
  const provider = ['chat', 'gemini'].find((p) => (!name || normalizeProvider(name) === p) && models[p].models.includes(word.toLowerCase()));
  return provider ? [provider, 'on', word, effort].filter(Boolean).join('-') : text;
}
prompt = inCommands(prompt);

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
// What a message asks, and of whom; null when it is for Claude.
function read(text) {
  const both = text.match(BOTH);
  if (both) return { provider: 'both', model: null, query: both[2].trim(), command: both[1]?.toLowerCase(), viaSwitch: false };
  const asked = known(parts(text.match(COMMAND), ['name', 'command', 'word', 'effort', 'query']))
    || parts(text.match(PLAIN), ['name', 'query'])
    || known(parts(text.match(WITH_MODEL), ['name', 'word', 'effort', 'query']));
  if (asked) {
    return {
      provider: normalizeProvider(asked.name),
      model: asked.word ? [asked.word, asked.effort].filter(Boolean).join(' ') : null,
      query: asked.query.trim(), command: asked.command?.toLowerCase(), viaSwitch: false,
    };
  }
  const on = getSwitch(chat);
  return on && { provider: on.provider, model: on.model, query: text.trim(), viaSwitch: true };
}

const message = read(prompt);
if (!message) pass();
const { provider, model, query, command } = message;
let { viaSwitch } = message;

if (command === 'new') {
  for (const p of each(provider)) forgetConversation(p, chat);
  if (!query) answer(`[${NAMES[provider]} · new conversation · ${FREE}]\n\nStarted over. Your next ${provider}- message begins a new conversation with ${NAMES[provider]}.`);
}
if (command === 'on') {
  if (!setSwitch(chat, { provider, model })) answer(`[${NAMES[provider]} · ${FREE}]\n\nCould not switch: this chat's settings could not be saved. Keep using ${provider}- in front of your messages.`);
  viaSwitch = true;
  const models = describeModels()[provider];
  const other = models?.models.find((m) => m !== (model?.split(' ')[0].toLowerCase() || models.default));
  const pick = other ? `\n- \`switch to ${other} high\` picks another model (${models.models.join(', ')}).` : '';
  if (!query) answer(`[${NAMES[provider]} · switched on · ${FREE}]\n\nOn. Everything you type in this chat now goes to ${NAMES[provider]}${model ? ` (${model})` : ''}, no prefix needed.\n\n- \`${provider}-off\` goes back to Claude.\n- \`claude- <question>\` asks Claude just once.${pick}`);
}
if (hasFiles) answer(`[${NAMES[provider]} · not sent · ${FREE}]\n\nPictures and files can't go to ${NAMES[provider]} from here, so nothing was sent. Send the text on its own, or start the message with \`claude- \` to ask Claude.`);
if (!query) pass();

const before = earlier.map(read).filter((m) => m && m.provider === provider && m.query).map((m) => m.query);
const extra = [...(before.length ? [`answers your last ${before.length + 1} messages`] : []), ...(viaSwitch ? ['switched on'] : []), FREE];
const answers = await Promise.all(each(provider).map(async (p) => {
  const r = await ask(p, [...before, query].join('\n\n'), { model, chat, source: process.env.AI_BRIDGE_SOURCE || 'Claude Code hook' });
  const head = headline(r, ...extra);
  return r.ok ? `${head}\n\n${r.text.trim()}` : `${head} failed:\n${r.error}`;
}));
answer(answers.join('\n\n---\n\n'));
