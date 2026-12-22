// Runs hook.mjs the way the Claude Code add-on does, with stand-ins for the Gemini and ChatGPT
// command-line tools, so no account is needed: node --test
//
// The stand-ins are scripts, which Windows can't start directly, so the tests that need an answer
// are skipped there. Nothing here covers Claude Code loading the add-on or the real tools.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hook.mjs', import.meta.url));
const CHAT = 'test-chat-0001';
const answers = { skip: process.platform === 'win32' && 'the stand-ins need macOS or Linux' };

const AGY = `#!/usr/bin/env node
const fs = require('fs'), a = process.argv.slice(2), after = (f) => a[a.indexOf(f) + 1];
fs.appendFileSync(process.env.HOME + '/agy.log', JSON.stringify(a) + '\\n');
console.log(JSON.stringify({ status: 'SUCCESS', response: 'Gemini heard: ' + after('-p'),
  conversation_id: a.includes('--conversation') ? after('--conversation') : 'gemini-conversation' }));
`;
const CODEX = `#!/usr/bin/env node
const fs = require('fs'), a = process.argv.slice(2);
const q = fs.readFileSync(0, 'utf8');
fs.appendFileSync(process.env.HOME + '/codex.log', JSON.stringify(a) + '\\n');
if (q.includes('HANG')) {
  const helper = require('child_process').spawn('sleep', ['300'], { stdio: 'ignore' });
  fs.writeFileSync(process.env.HOME + '/helper.pid', String(helper.pid));
  setTimeout(() => {}, 300000);
} else {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: a.includes('resume') ? a[a.indexOf('resume') + 1] : 'chatgpt-conversation' }));
  fs.writeFileSync(a[a.indexOf('-o') + 1], 'ChatGPT heard: ' + q);
}
`;

// A new home folder with the tools in ~/.local/bin, and the short PATH an app gets when it is not
// started from a terminal: the bridge has to find the tools, and node for them, by itself.
function computer({ agy = true, codex = true, app = false, settings, models } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'bridge-test-'));
  const bin = join(home, '.local', 'bin'), data = join(home, 'data');
  mkdirSync(bin, { recursive: true });
  mkdirSync(data);
  for (const [name, code] of [['agy', agy && AGY], ['codex', codex && CODEX]]) {
    if (code) { writeFileSync(join(bin, name), code); chmodSync(join(bin, name), 0o755); }
  }
  if (app) {
    const inside = join(home, 'Applications', 'Codex.app', 'Contents', 'Resources');
    mkdirSync(inside, { recursive: true });
    writeFileSync(join(inside, 'codex'), CODEX);
    chmodSync(join(inside, 'codex'), 0o755);
  }
  if (settings) writeFileSync(join(data, 'settings.json'), JSON.stringify(settings));
  if (models) writeFileSync(join(data, 'models.json'), JSON.stringify(models));
  const env = process.platform === 'win32'
    ? { ...process.env, AI_BRIDGE_HOME: data }
    : { HOME: home, PATH: '/usr/bin:/bin', TMPDIR: tmpdir(), AI_BRIDGE_HOME: data };
  return {
    data,
    calls: (tool) => readFileSync(join(home, `${tool}.log`), 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
    helper: () => Number(readFileSync(join(home, 'helper.pid'), 'utf8')),
    // The reply shown in the chat, or null when the message goes to Claude.
    say: (prompt, more = {}) => new Promise((resolve, reject) => {
      const c = spawn(process.execPath, [HOOK], { env, stdio: ['pipe', 'pipe', 'inherit'] });
      let out = '';
      c.stdout.on('data', (d) => (out += d));
      c.on('error', reject);
      c.on('close', (code) => (code ? reject(new Error(`hook.mjs exited with ${code}`)) : resolve(out ? JSON.parse(out).reason : null)));
      c.stdin.end(JSON.stringify({ prompt, session_id: CHAT, ...more }));
    }),
  };
}

test('ordinary messages go to Claude', async () => {
  const pc = computer();
  const messages = ['hello', 'both - please', 'both: yes, and add tests', 'both-sides are fine', 'both-on-astra hi',
    'both of them', 'chat-one two', 'gemini-powered apps are fun', 'chat-off what is 2+2', 'claude- hi'];
  const replies = await Promise.all(messages.map((m) => pc.say(m)));
  messages.forEach((m, i) => assert.equal(replies[i], null, m));
});

test('the switch turns on and off, and claude- still reaches Claude', async () => {
  const pc = computer();
  for (const [name, on] of [['chat', 'ChatGPT'], ['gemini', 'Gemini'], ['both', 'ChatGPT and Gemini']]) {
    assert.match(await pc.say(`${name}-on`), new RegExp(`^\\[${on} · switched on`));
    assert.equal(await pc.say('claude- hi'), null);
    assert.match(await pc.say('look at this', { has_files: true }), new RegExp(`^\\[${on} · not sent`));
    assert.match(await pc.say(`${name}-off`), new RegExp(`^\\[${on} · switched off`));
    assert.equal(await pc.say('hi'), null);
  }
});

test('"switch to ..." changes the model while switched on, and only then', async () => {
  const pc = computer();
  assert.equal(await pc.say('switch to gemini hydrogen high'), null);
  assert.match(await pc.say('gemini-on'), /`switch to helium high` picks another model \(helium, hydrogen, neon, carbon\)/);
  assert.match(await pc.say('switch to gemini hydrogen high'), /now goes to Gemini \(hydrogen high\)/);
  assert.match(await pc.say('Switch to astra.'), /now goes to ChatGPT \(astra\)/);
  assert.match(await pc.say('change to both'), /now goes to ChatGPT and Gemini,/);
  assert.match(await pc.say('switch to gemini'), /now goes to Gemini,/);
  assert.match(await pc.say('switch to hydrogen or neon?', { has_files: true }), /not sent/, 'a question stays a question');
  assert.match(await pc.say('switch back to claude'), /switched off/);
  assert.equal(await pc.say('switch to gemini'), null);
});

test('answers, and continues the same conversation', answers, async () => {
  const pc = computer();
  assert.match(await pc.say('chat- one'), /^\[ChatGPT · .*no Claude tokens\]\n\nChatGPT heard: one$/);
  assert.match(await pc.say('chat- two'), /message 2/);
  assert.match(await pc.say('gemini- one'), /^\[Gemini · .*no Claude tokens\]\n\nGemini heard: one$/);
  assert.match(await pc.say('gemini- two'), /message 2/);
  const codex = pc.calls('codex'), agy = pc.calls('agy');
  assert.ok(!codex[0].includes('resume') && codex[1].join(' ').includes('resume chatgpt-conversation'));
  assert.ok(!agy[0].includes('--conversation') && agy[1].join(' ').includes('--conversation gemini-conversation'));
  assert.ok(codex.every((a) => a.join(' ').includes('-s read-only')), 'ChatGPT is always read-only');
  assert.ok(agy.every((a) => a.join(' ').includes('"toolPermission":"strict"')), 'Gemini is always restricted');
});

test('both- asks both, and each keeps its own conversation', answers, async () => {
  const pc = computer();
  const first = await pc.say('both- one');
  assert.match(first, /^\[ChatGPT · [^\]]*\]\n\nChatGPT heard: one\n\n---\n\n\[Gemini · [^\]]*\]\n\nGemini heard: one$/);
  assert.equal((await pc.say('both- two')).match(/message 2/g).length, 2);
  assert.match(await pc.say('chat- three'), /message 3/);
  await pc.say('both-new');
  assert.doesNotMatch(await pc.say('both- four'), /message/);
  await pc.say('both-on');
  assert.equal((await pc.say('five')).match(/switched on/g).length, 2);
});

test('both- still answers when one tool is missing', answers, async () => {
  assert.match(await computer({ agy: false }).say('both- hi'), /ChatGPT heard: hi\n\n---\n\n\[Gemini · .*failed:\nAntigravity CLI \(agy\) was not found/);
  assert.match(await computer({ codex: false }).say('both- hi'), /failed:\nCodex was not found[\s\S]*---\n\n\[Gemini · [^\]]*\]\n\nGemini heard: hi/);
});

test('ChatGPT is found inside the Codex app when there is no codex command', answers, async () => {
  assert.match(await computer({ codex: false, app: true }).say('chat- hi'), /ChatGPT heard: hi$/);
});

test('a message stopped before its answer is sent along with the next one', answers, async () => {
  const pc = computer();
  assert.match(await pc.say('chat- 8?', { earlier: ['chat- What is 2+'] }), /answers your last 2 messages.*\n\nChatGPT heard: What is 2\+\n\n8\?$/);
  assert.equal((await pc.say('both- b', { earlier: ['both- a'] })).match(/answers your last 2 messages/g).length, 2);
});

test('questions and answers are saved only when asked for', answers, async () => {
  const off = computer();
  await off.say('both- private');
  assert.ok(!existsSync(join(off.data, 'history')));
  const on = computer({ settings: { saveHistory: true } });
  await on.say('both- keep this');
  const [day] = readdirSync(join(on.data, 'history'));
  const lines = readFileSync(join(on.data, 'history', day), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => [l.to, l.question]).sort(), [['ChatGPT', 'keep this'], ['Gemini', 'keep this']]);
});

test('a tool that takes too long is stopped, helpers included', answers, async () => {
  const pc = computer({ models: { chat: { label: 'ChatGPT', default: 'x', timeoutSeconds: 2, models: { x: { slug: 'gpt-x', effort: 'low' } } }, gemini: { label: 'Gemini', default: null, timeoutSeconds: 9, models: {} } } });
  assert.match(await pc.say('chat- HANG'), /took longer than 2 seconds and was stopped/);
  await new Promise((r) => setTimeout(r, 300));
  assert.throws(() => process.kill(pc.helper(), 0), { code: 'ESRCH' });
});
