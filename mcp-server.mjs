// Local MCP server (stdio) that gives Claude chat two tools, ask_gemini and ask_chatgpt.
// Registered in Claude Desktop's claude_desktop_config.json as "ai-bridge".
// No dependencies: newline-delimited JSON-RPC 2.0 over stdin/stdout. Logs go to stderr.

import { createInterface } from 'node:readline';
import { ask, describeModels } from './bridge.mjs';

const SUPPORTED = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const models = describeModels();

const SHARED = 'Pass the request as query, verbatim (everything after the prefix), minus any model choice. If it only makes sense with earlier messages ("fix that"), add the needed context above it, labelled "Context:". Then reply with the tool\'s output exactly as returned (the [model] line and the answer) and add nothing else: do not answer the request yourself, before or after. If it fails, show the error and explain it in one sentence; do not retry with another model unless asked.';
const MODEL_RULE = 'Set model only when the user clearly chose one right after the prefix, and then leave that word out of query. A word that is part of the question is not a model choice ("carbon dating...", "hydrogen bonds...", "reserve a table..." are questions).';

const TOOLS = [
  {
    name: 'ask_gemini',
    description: `Send a request to Google Gemini on the user's own Google AI plan (Antigravity CLI on their PC) and return Gemini's answer, so it uses their Gemini allowance instead of Claude's. Use whenever the user's message starts with "gemini-", "gemini:" or "/gemini" followed by a request, or they ask you to ask Gemini. Gemini can answer and search the web; it can't read or change files. ${SHARED} ${MODEL_RULE}`,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The request for Gemini, verbatim, without the prefix or a model choice.' },
        model: { type: 'string', description: `Optional; leave out for Gemini's default model. One of ${models.gemini.models.join(', ')}, optionally followed by an effort (low, medium, high, xhigh), e.g. "hydrogen high"; or a full model id.` },
      },
      required: ['query'],
    },
  },
  {
    name: 'ask_chatgpt',
    description: `Send a request to ChatGPT on the user's own ChatGPT plan (Codex CLI on their PC) and return its answer, so it uses their ChatGPT allowance instead of Claude's. Use whenever the user's message starts with "chat-", "chat:", "/chat", "chatgpt-" or "chatgpt:" followed by a request, or they ask you to ask ChatGPT or Astra. "/chat astra ..." means model "astra". ${SHARED} ${MODEL_RULE}`,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The request for ChatGPT, verbatim, without the prefix or a model choice.' },
        model: { type: 'string', description: `Optional; leave out for the default (${models.chat.default}). One of ${models.chat.models.join(', ')}, optionally followed by an effort (low, medium, high, xhigh, max), e.g. "astra high"; or a full model id.` },
      },
      required: ['query'],
    },
  },
];

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

// Running calls, so a cancel (or Claude closing) stops the CLI instead of letting it burn plan quota.
const running = new Map();

async function callTool(id, params) {
  const name = params?.name;
  const args = params?.arguments || {};
  const provider = name === 'ask_gemini' ? 'gemini' : name === 'ask_chatgpt' ? 'chat' : null;
  if (!provider) return fail(id, -32602, `Unknown tool: ${name}`);
  if (typeof args.query !== 'string' || !args.query.trim()) {
    return reply(id, { content: [{ type: 'text', text: 'The query is empty.' }], isError: true });
  }
  const token = params?._meta?.progressToken;
  const onTick = token == null ? null : (secs) =>
    send({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: secs, message: `Waiting for ${provider === 'gemini' ? 'Gemini' : 'ChatGPT'}... ${secs}s` } });
  const ctrl = new AbortController();
  running.set(id, ctrl);
  try {
    const r = await ask(provider, args.query, { model: args.model, onTick, signal: ctrl.signal, source: 'Claude chat' });
    if (ctrl.signal.aborted) return; // cancelled: the client no longer wants a reply
    const head = `[${r.label} · ${r.modelName}]`;
    if (r.ok) reply(id, { content: [{ type: 'text', text: `${head}\n\n${r.text.trim()}` }] });
    else reply(id, { content: [{ type: 'text', text: `${head} failed:\n${r.error}` }], isError: true });
  } catch (e) {
    reply(id, { content: [{ type: 'text', text: `AI bridge error: ${e?.message || e}` }], isError: true });
  } finally {
    running.delete(id);
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return fail(null, -32700, 'Parse error'); }
  const { id, method, params } = msg;
  if (id === undefined || id === null) {
    if (method === 'notifications/cancelled') running.get(params?.requestId)?.abort();
    return; // other notifications (initialized, ...) need nothing
  }
  switch (method) {
    case 'initialize': {
      const v = SUPPORTED.includes(params?.protocolVersion) ? params.protocolVersion : SUPPORTED[0];
      return reply(id, {
        protocolVersion: v,
        capabilities: { tools: {} },
        serverInfo: { name: 'ai-bridge', version: '1.1.0' },
        instructions: 'When a message starts with "gemini-" or "/gemini", call ask_gemini; with "chat-", "/chat" or "chatgpt-", call ask_chatgpt. Show the answer as returned and do not answer it yourself.',
      });
    }
    case 'ping': return reply(id, {});
    case 'tools/list': return reply(id, { tools: TOOLS });
    case 'tools/call': callTool(id, params); return;
    case 'resources/list': return reply(id, { resources: [] });
    case 'prompts/list': return reply(id, { prompts: [] });
    default: return fail(id, -32601, `Method not found: ${method}`);
  }
});
rl.on('close', () => {
  for (const c of running.values()) c.abort(); // kills the CLI process trees
  process.exit(0);
});
process.on('uncaughtException', (e) => process.stderr.write(`ai-bridge: ${e?.stack || e}\n`));
