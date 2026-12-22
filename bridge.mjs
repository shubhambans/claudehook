// Shared core: send a query to Gemini (Antigravity CLI, your Google AI plan)
// or ChatGPT (Codex CLI, your ChatGPT plan) and return the answer.
// Used by ask.mjs (Claude Code /gemini and /chat, or a terminal) and by
// mcp-server.mjs (Claude chat). Models and defaults live in models.json.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, appendFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// Everything the bridge writes goes here, outside the code: an update replaces the code's folder.
// hooks/register.ts works out the same folder.
const DATA = process.env.AI_BRIDGE_HOME || join(homedir(), 'ai-bridge');
// Both CLIs run in this empty folder, so they never start inside a project.
const WORKDIR = join(DATA, 'workspace');
const WINDOWS = process.platform === 'win32';
// Apps on macOS and Linux often start with a short PATH that leaves out where agy, codex and the
// node that an npm-installed codex needs usually are, so those folders are searched as well.
const PATH = WINDOWS ? null : [process.env.PATH, dirname(process.execPath),
  join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(delimiter);
const EFFORTS = { low: 'low', light: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' };
// Gemini gets the prompt on its command line, which Windows caps at 32,767 characters.
const MAX_GEMINI_CHARS = 30000;
// Gemini may answer and search the web, nothing else: every other tool (files,
// commands, subagents, messages) is refused. Scoped read rules don't match on
// Windows (tested with agy 1.6.1), so file reading is off too.
const GEMINI_SETTINGS = JSON.stringify({ toolPermission: 'strict', permissions: { allow: ['search_web'] } });

const PROVIDERS = { gemini: 'gemini', g: 'gemini', chat: 'chat', chatgpt: 'chat', gpt: 'chat', codex: 'chat' };

export function normalizeProvider(name) {
  return PROVIDERS[String(name || '').toLowerCase()] || null;
}

function loadModels() {
  const own = join(DATA, 'models.json'); // your own copy wins over the one that comes with the code
  return JSON.parse(readFileSync(existsSync(own) ? own : join(HERE, 'models.json'), 'utf8'));
}

function isRawSlug(provider, word) {
  return provider === 'chat' ? /^gpt-[\w.-]+$/i.test(word) : /^gemini-[\w.-]+$/i.test(word);
}

// The query is never scanned for model words ("carbon dating", "reserve a table"
// are questions). A model is chosen only through `model`: a short name from
// models.json ("astra"), optionally with an effort ("astra high"), or a full id.
export function parseQuery(provider, raw, model) {
  const cfg = loadModels()[provider];
  const query = String(raw || '').trim();
  let key = null, effort = null, slug = null;

  const m = String(model || '').trim();
  if (m) {
    const [word, ...rest] = m.split(/\s+/);
    const lw = word.toLowerCase();
    if (cfg.models[lw]) key = lw;
    else if (isRawSlug(provider, lw)) slug = word;
    else throw new Error(`Unknown ${cfg.label} model "${m}". Known: ${Object.keys(cfg.models).join(', ')}, or a full model id.`);
    if (rest.length) {
      effort = EFFORTS[rest.join(' ').toLowerCase()];
      if (!effort) throw new Error(`Unknown effort "${rest.join(' ')}". Use low, medium, high, xhigh or max.`);
    }
  }

  if (!slug) {
    const k = key || cfg.default;
    if (k) {
      const def = cfg.models[k];
      effort = effort || def.effort;
      slug = def.slug.replace('{effort}', effort);
    }
  }
  if (provider === 'chat') effort = effort || 'medium';

  let modelName;
  if (!slug) modelName = 'default model';
  else if (provider === 'chat') modelName = `${slug}, ${effort} effort`;
  else modelName = slug;

  return { provider, label: cfg.label, slug, effort, modelName, query, timeoutSeconds: cfg.timeoutSeconds };
}

// ---------- finding the CLIs ----------

function findAgy() {
  if (process.env.AI_BRIDGE_AGY && existsSync(process.env.AI_BRIDGE_AGY)) return process.env.AI_BRIDGE_AGY;
  if (!WINDOWS) return 'agy';
  const p = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'agy', 'bin', 'agy.exe');
  return existsSync(p) ? p : 'agy';
}

function findCodex() {
  if (process.env.AI_BRIDGE_CODEX && existsSync(process.env.AI_BRIDGE_CODEX)) return process.env.AI_BRIDGE_CODEX;
  // The Codex app records where its current codex is in config.toml; on Windows the folder changes with every update.
  try {
    const toml = readFileSync(join(homedir(), '.codex', 'config.toml'), 'utf8');
    const m = toml.match(/CODEX_CLI_PATH\s*=\s*['"]([^'"]+codex(?:\.exe)?)['"]/i);
    if (m && existsSync(m[1])) return m[1];
  } catch {}
  if (!WINDOWS) {
    if (PATH.split(delimiter).some((d) => existsSync(join(d, 'codex')))) return 'codex';
    // The Mac app keeps its own codex inside itself and doesn't put it on the PATH.
    return ['/Applications', join(homedir(), 'Applications')]
      .map((d) => join(d, 'Codex.app', 'Contents', 'Resources', 'codex')).find((p) => existsSync(p)) || 'codex';
  }
  try {
    const r = spawnSync('powershell', ['-NoProfile', '-Command', '(Get-AppxPackage OpenAI.Codex | Select-Object -First 1).InstallLocation'], { encoding: 'utf8', windowsHide: true });
    const loc = (r.stdout || '').trim();
    if (loc) {
      const p = join(loc, 'app', 'resources', 'codex.exe');
      if (existsSync(p)) return p;
    }
  } catch {}
  return 'codex';
}

// ---------- remembering conversations ----------

// One small file per Claude chat, conversations/<Claude chat id>.json, holding the ids that
// Gemini and ChatGPT gave their side of it: { "gemini": { "id": "...", "messages": 3 }, ... }.
// The next message in that Claude chat resumes those ids, so Gemini and ChatGPT still have
// everything said to them before. The text itself stays in their own CLIs' storage.
// While the chat is switched over (chat-on, gemini-on), the file also has
// "on": { "provider": "chat", "model": "astra high" or null }.
const CONVERSATIONS = join(DATA, 'conversations');

function conversationFile(chat) {
  return /^[\w-]{8,100}$/.test(String(chat || '')) ? join(CONVERSATIONS, `${chat}.json`) : null;
}

function readConversations(chat) {
  try { return JSON.parse(readFileSync(conversationFile(chat), 'utf8')) || {}; } catch { return {}; }
}

function saveConversation(chat, provider, entry) {
  const file = conversationFile(chat);
  if (!file) return false;
  const all = readConversations(chat);
  if (entry) all[provider] = entry; else delete all[provider];
  try {
    mkdirSync(CONVERSATIONS, { recursive: true });
    writeFileSync(file, JSON.stringify(all, null, 2) + '\n', 'utf8');
    return true;
  } catch (e) { process.stderr.write(`ai-bridge: could not save the conversation: ${e.message}\n`); }
  return false;
}

// The next message to this provider in this Claude chat starts a new conversation.
export function forgetConversation(provider, chat) {
  const prov = normalizeProvider(provider);
  if (prov && readConversations(chat)[prov]) saveConversation(chat, prov, null);
}

// The switch: which provider answers this Claude chat's messages that have no prefix.
export function getSwitch(chat) { return readConversations(chat).on || null; }
// to: { provider, model } or null for off. Returns false if it could not be saved.
export function setSwitch(chat, to) { return saveConversation(chat, 'on', to); }

// ---------- running ----------

function run(cmd, args, { input, timeoutSeconds, onTick, signal }) {
  return new Promise((resolve) => {
    mkdirSync(WORKDIR, { recursive: true });
    if (signal?.aborted) return resolve({ code: -1, stdout: '', stderr: '', timedOut: false, cancelled: true });
    let child;
    try {
      child = spawn(cmd, args, {
        cwd: WORKDIR,
        stdio: [input == null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        windowsHide: true,
        detached: !WINDOWS, // its own process group, so killTree can stop the helpers too
        env: { ...process.env, ...(PATH ? { PATH } : {}), NO_COLOR: '1' },
      });
    } catch (e) {
      return resolve({ code: -1, stdout: '', stderr: String(e?.message || e), timedOut: false, cancelled: false });
    }
    let stdout = '', stderr = '', timedOut = false, cancelled = false, done = false, missing = false;
    // Kill the whole process tree; both CLIs start helpers of their own.
    const killTree = () => {
      if (done || !child.pid) return;
      if (WINDOWS) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    };
    const onAbort = () => { cancelled = true; killTree(); };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    if (input != null) { child.stdin.on('error', () => {}); child.stdin.end(input); }
    const started = Date.now();
    const tick = onTick ? setInterval(() => onTick(Math.round((Date.now() - started) / 1000)), 10000) : null;
    const timer = setTimeout(() => { timedOut = true; killTree(); }, timeoutSeconds * 1000);
    child.on('error', (e) => { missing = e.code === 'ENOENT'; stderr += `\n${e.message}`; });
    child.on('close', (code) => {
      done = true;
      clearTimeout(timer);
      if (tick) clearInterval(tick);
      signal?.removeEventListener('abort', onAbort);
      resolve({ code, stdout, stderr, timedOut, cancelled, missing });
    });
  });
}

async function runGemini(p, opts) {
  if (p.query.length > MAX_GEMINI_CHARS) {
    return { ok: false, error: `The request is ${p.query.length.toLocaleString()} characters; Gemini through this bridge takes at most ${MAX_GEMINI_CHARS.toLocaleString()}. Shorten it or send it in parts.` };
  }
  const args = ['-p', p.query, '--output-format', 'json', '--print-timeout', `${p.timeoutSeconds}s`,
    '--disable-slash-commands', '--settings', GEMINI_SETTINGS];
  if (p.slug) args.push('--model', p.slug);
  if (p.resume) args.push('--conversation', p.resume);
  const r = await run(findAgy(), args, { ...opts, timeoutSeconds: p.timeoutSeconds + 15 });
  if (r.missing) return { ok: false, error: 'Antigravity CLI (agy) was not found on this computer. Install it, run "agy login" in a terminal, and try again. If it is installed somewhere unusual, set AI_BRIDGE_AGY to its full path.' };
  if (r.cancelled) return { ok: false, error: 'Cancelled.' };
  if (r.timedOut) return { ok: false, error: `Gemini took longer than ${p.timeoutSeconds} seconds and was stopped.` };

  let obj = null;
  for (const line of r.stdout.trim().split(/\r?\n/).reverse()) {
    try { const o = JSON.parse(line); if (o && typeof o === 'object' && 'status' in o) { obj = o; break; } } catch {}
  }
  const id = obj?.conversation_id || null;
  if (obj && obj.status === 'SUCCESS' && typeof obj.response === 'string' && obj.response.trim()) return { ok: true, text: obj.response, id };

  const blocked = r.stderr.match(/required the "([\w-]+)" permission/);
  if (blocked) {
    // The question is in the conversation, so "just tell me in text" can follow it: keep the id.
    return { ok: false, id, error: `Gemini tried to use its "${blocked[1]}" tool, which the bridge blocks (it may only answer and search the web), so it stopped without an answer. Ask for the answer in text instead.` };
  }
  const e = obj?.error;
  const why = (e && (e.message || (typeof e === 'string' ? e : JSON.stringify(e)))) || r.stderr.trim() || (obj && obj.status) || r.stdout.trim() || `agy exited with code ${r.code}`;
  return { ok: false, error: why, gone: !!p.resume && /conversation \S+ not found/i.test(why) };
}

async function runChat(p, opts) {
  const out = mkdtempSync(join(tmpdir(), 'ai-bridge-'));
  const outFile = join(out, 'answer.md');
  // --ignore-user-config: skip the Codex app's own MCP servers and plugins (computer use,
  // browser, trading) and its default model; login still comes from ~/.codex.
  // A one-off question is --ephemeral; one that belongs to a Claude chat is kept by Codex
  // (~/.codex/sessions) so it can be resumed. "resume" has no -s of its own, so every
  // flag goes before it: read-only holds for resumed messages too (checked in Codex's log).
  const args = [
    'exec', '--ignore-user-config', '--skip-git-repo-check',
    '-s', 'read-only', '-C', WORKDIR, '--color', 'never',
    '-m', p.slug, '-c', `model_reasoning_effort=${p.effort}`, '-c', 'approval_policy="never"',
    '--json', '-o', outFile,
    ...(p.keep ? [] : ['--ephemeral']),
    ...(p.resume ? ['resume', p.resume] : []),
    '-',
  ];
  const r = await run(findCodex(), args, { ...opts, input: p.query, timeoutSeconds: p.timeoutSeconds });
  let text = null;
  try { text = readFileSync(outFile, 'utf8'); } catch {}
  rmSync(out, { recursive: true, force: true });
  if (r.missing) return { ok: false, error: 'Codex was not found on this computer. Install the Codex app or CLI, sign in with your ChatGPT account, and try again. If it is installed somewhere unusual, set AI_BRIDGE_CODEX to its full path.' };
  if (r.cancelled) return { ok: false, error: 'Cancelled.' };
  if (r.timedOut) return { ok: false, error: `ChatGPT took longer than ${p.timeoutSeconds} seconds and was stopped.` };
  const events = r.stdout.split(/\r?\n/).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const id = events.find((e) => e.type === 'thread.started')?.thread_id || null;
  if (r.code === 0 && text && text.trim()) return { ok: true, text, id };
  const errors = [...new Set(events.filter((e) => e.type === 'error' || e.type === 'turn.failed').map((e) => e.message || e.error?.message).filter(Boolean))];
  const why = errors.length ? errors.join('\n') : r.stderr.trim().split(/\r?\n/).slice(-12).join('\n') || `codex exited with code ${r.code}`;
  return { ok: false, error: why, gone: !!p.resume && /no rollout found/i.test(why) };
}

// Off unless settings.json in the data folder says { "saveHistory": true }.
function savesHistory() {
  try { return JSON.parse(readFileSync(join(DATA, 'settings.json'), 'utf8').replace(/^\uFEFF/, '')).saveHistory === true; }
  catch { return false; }
}

// With saveHistory on, every question and answer is appended to history/YYYY-MM-DD.jsonl in
// the data folder, one JSON object per line. Never throws.
function logExchange(p, r, source) {
  if (!savesHistory()) return;
  try {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const dir = join(DATA, 'history');
    mkdirSync(dir, { recursive: true });
    const entry = {
      time: now.toISOString(), to: p.label, model: p.modelName, source: source || 'unknown',
      question: p.query, ok: !!r.ok, ...(r.ok ? { answer: r.text.trim() } : { error: r.error }),
    };
    appendFileSync(join(dir, `${day}.jsonl`), JSON.stringify(entry) + '\n', 'utf8');
  } catch {}
}

// provider: "gemini" or "chat" (aliases allowed). Returns { ok, label, modelName, text | error }.
// model: optional short name ("astra", "hydrogen high") or full id. signal: AbortSignal to cancel.
// source: where the request came from, for the history log.
// chat: the Claude chat this belongs to (its session id). With it, the message continues the
// conversation that chat already has with this provider; without it, it is a one-off.
// Also returns messageNumber (its place in that conversation) and startedOver (true when the
// earlier conversation was gone, so this message began a new one).
export async function ask(provider, rawQuery, { model, onTick, signal, source, chat } = {}) {
  const prov = normalizeProvider(provider);
  if (!prov) return { ok: false, label: 'AI bridge', modelName: '-', error: `Unknown provider "${provider}". Use gemini or chat.` };
  let p;
  try { p = parseQuery(prov, rawQuery, model); }
  catch (e) { return { ok: false, label: loadModels()[prov].label, modelName: '-', error: e.message }; }
  if (!p.query) return { ok: false, label: p.label, modelName: p.modelName, error: 'The query is empty.' };
  const send = prov === 'gemini' ? runGemini : runChat;
  const keep = !!conversationFile(chat);
  let before = keep ? readConversations(chat)[prov] : null;
  let r = await send({ ...p, keep, resume: before?.id }, { onTick, signal });
  let startedOver = false;
  if (r.gone) {
    startedOver = true;
    before = null;
    r = await send({ ...p, keep }, { onTick, signal });
  }
  const messageNumber = (before?.messages || 0) + 1;
  if (keep && r.id) saveConversation(chat, prov, { id: r.id, messages: messageNumber });
  if (!(r.error === 'Cancelled.')) logExchange(p, r, source);
  return { ...r, label: p.label, modelName: p.modelName, messageNumber, startedOver };
}

// The line above every answer: "[ChatGPT · gpt-reserve, medium effort · message 2]".
export function headline(r, ...extra) {
  const parts = [r.label, r.modelName];
  if (r.startedOver) parts.push('earlier messages were gone, started over');
  else if (r.messageNumber > 1) parts.push(`message ${r.messageNumber}`);
  return `[${[...parts, ...extra].join(' · ')}]`;
}

export function describeModels() {
  const all = loadModels();
  return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, { default: v.default, models: Object.keys(v.models) }]));
}
