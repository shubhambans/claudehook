// Command line: node ask.mjs <gemini|chat> [--new] [--model <name> [effort]] <query...>
// Run by Claude Code, it continues that chat's conversation with Gemini or ChatGPT (the same
// one the gemini-/chat- add-on uses); --new starts over. In a plain terminal it is a one-off.
// With no query words, the query is read from stdin.
// Examples:
//   node ask.mjs gemini what is a git rebase
//   node ask.mjs chat --model "astra high" review this plan: ...
//   node ask.mjs gemini -m hydrogen explain this

import { ask, forgetConversation, headline, normalizeProvider } from './bridge.mjs';

const argv = process.argv.slice(2);
const provider = argv.shift();
let model = null, fresh = false;
const words = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--model' || argv[i] === '-m') model = argv[++i];
  else if (argv[i] === '--new' && !words.length) fresh = true;
  else words.push(argv[i]);
}

if (!normalizeProvider(provider)) {
  process.stderr.write('Usage: node ask.mjs <gemini|chat> [--new] [--model <name> [effort]] <query>\n');
  process.exit(2);
}

let query = words.join(' ');
if (!query.trim() && !process.stdin.isTTY) {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  query = Buffer.concat(chunks).toString('utf8');
}

const chat = process.env.CLAUDE_CODE_SESSION_ID || null;
if (fresh) forgetConversation(provider, chat);
const r = await ask(provider, query, { model, chat, source: process.env.CLAUDECODE ? 'Claude Code /' + provider : 'terminal' });
if (r.ok) {
  process.stdout.write(`${headline(r)}\n\n${r.text.trim()}\n`);
} else {
  process.stderr.write(`${headline(r)} failed:\n${r.error}\n`);
  process.exit(1);
}
