# claudehook

**Ask ChatGPT and Gemini without leaving Claude Code, on the plans you already have.** No API keys, and the answers use no Claude tokens.

![Two messages starting with both-, each answered by ChatGPT and by Gemini](docs/demo.svg)

<sub>An illustration of a real exchange, not a screen recording.</sub>

- **Save Claude for the work that needs it.** Send the quick questions to ChatGPT or Gemini.
- **Two opinions at once.** `both-` asks ChatGPT and Gemini and shows the answers together.
- **Real conversations.** They remember what you said earlier in the chat, also after you close and reopen it.
- **Private by default.** This tool keeps no log of what you ask, and never touches your logins.

## Install

You need [Node.js](https://nodejs.org) 18 or newer, a recent [Claude Code](https://code.claude.com/docs), and one or both of these:

- **For ChatGPT:** [Codex](https://developers.openai.com/codex/cli/), the app or the command line, signed in with your ChatGPT account.
- **For Gemini:** [Antigravity CLI](https://antigravity.google/docs/cli/install), signed in with `agy login`.

Then, in a terminal:

```
claude plugin marketplace add shubhambans/claudehook
claude plugin install ai-bridge@claudehook
```

Start a new Claude Code chat and type `chat- hello` or `gemini- hello`. It works in the terminal and in the Claude desktop app's Code tab.

## Use

| Type | What happens |
| --- | --- |
| `chat- <question>` | ChatGPT answers. |
| `gemini- <question>` | Gemini answers. |
| `both- <question>` | Both answer, side by side. |
| `chat-on`, `gemini-on`, `both-on` | Everything you type in this chat goes there, no prefix needed. |
| `chat-off`, `gemini-off`, `both-off` | Back to Claude. |
| `claude- <question>` | While switched on: this one message goes to Claude. |
| `chat-new`, `gemini-new`, `both-new` | Start a new conversation. Add a question to ask it right away. |
| `switch to hydrogen high` | While switched on: pick another model. `switch to gemini` and `switch to claude` work too. |
| `chat-astra <question>` | Pick a model. Add an effort with `chat-astra-high <question>`. |
| `/chat <question>`, `/gemini <question>` | Claude passes the question on, with any context it needs from your chat. This uses some Claude tokens. |

**Models.** ChatGPT: `reserve` (default), `astra`, `sol`, `luna`. Gemini: `helium`, `hydrogen`, `neon`, `carbon`, or Antigravity's own default. Which ones work depends on your plan. To change names, defaults or timeouts, copy `models.json` to `~/ai-bridge/models.json` and edit it there.

**Who sees what.** ChatGPT and Gemini see neither each other's answers nor Claude's. Use `/chat` or `/gemini` when a question depends on something Claude said.

## Privacy

- Your questions go to OpenAI or Google under your own account, and nowhere else. The author of this tool never receives them.
- To continue a conversation, the bridge keeps its id in `~/ai-bridge/conversations`. The text itself is kept by Codex and Antigravity, as with anything else you ask them.
- Want a log of every question and answer on your own computer? Create `~/ai-bridge/settings.json` containing `{ "saveHistory": true }`. They are then saved as plain text in `~/ai-bridge/history`.

## Is this allowed?

It runs OpenAI's and Google's own command-line tools, unmodified, under your own sign-in, and never reads your login. Google's [Antigravity FAQ](https://antigravity.google/docs/faq) permits running its command line this way from other tools. Don't share one account between people: that isn't permitted. Not affiliated with Anthropic, Google or OpenAI.

## Good to know

- **It can't change your files.** Gemini may only answer and search the web. ChatGPT runs read-only in an empty folder.
- **Tokens:** Claude Code itself spends a tiny amount once per chat (about $0.0001) to name it in the sidebar. The answers use none.
- **Start your message when Claude is idle.** While Claude is working, a new message joins its current reply: Claude passes `chat-` and `gemini-` questions on, which uses Claude tokens, and answers a `both-` one itself.
- **In the desktop app, sending another message before the answer comes** stops the first one, and both are answered together. In the terminal, the second message waits its turn.
- **Pictures and files** can't be sent to ChatGPT or Gemini. The bridge says so and sends nothing.
- **Slash commands and app notifications** always go to Claude, also while switched on.
- **Gemini questions** can be up to 30,000 characters.
- **A new, forked or cleared Claude chat** starts new conversations. Editing an earlier message doesn't make them forget it.

## Where it has been tested

- **Windows 11:** with real accounts, in Claude Code 2.1.354 and the version inside the Claude desktop app.
- **macOS and Linux:** [automatic tests](https://github.com/shubhambans/claudehook/actions) run the bridge with stand-ins for the two command-line tools. It hasn't been tried there with real accounts yet. If you do, please [open an issue](https://github.com/shubhambans/claudehook/issues) and say how it went.

## If something goes wrong

- **Claude answers instead:** start a new chat; open chats keep the version they started with. Check `claude plugin list`.
- **"was not found on this computer":** install the tool above, or set `AI_BRIDGE_AGY` or `AI_BRIDGE_CODEX` to its full path.
- **Gemini says you're not signed in:** run `agy login` in a terminal.
- **"not supported when using Codex with a ChatGPT account":** your ChatGPT plan doesn't include that model.
- **Update it:** `claude plugin marketplace update claudehook`, then `claude plugin update ai-bridge@claudehook`.
- **Turn it off or remove it:** `claude plugin disable ai-bridge@claudehook`, or `claude plugin uninstall ai-bridge@claudehook`.

## Also in Claude chat and the terminal

To ask from Claude chat (not only Claude Code), clone this repository and add this to `claude_desktop_config.json`:

```json
{ "mcpServers": { "ai-bridge": { "command": "node", "args": ["/full/path/to/claudehook/mcp-server.mjs"] } } }
```

There Claude passes the question on, so it uses some Claude tokens, and every question is a one-off.

In a terminal: `node ask.mjs chat --model "astra high" <question>`.

## How it works

`hooks/register.ts` is a Claude Code plugin that catches the message before a request is sent to Claude, runs `hook.mjs`, and shows the result as the reply. `bridge.mjs` runs the official command-line tools (`agy` and `codex exec`) and resumes the right conversation by its id. `ask.mjs` is the command line that the `/chat` and `/gemini` skills use, and `mcp-server.mjs` serves Claude chat. Everything the bridge writes goes to `~/ai-bridge`; set `AI_BRIDGE_HOME` to use another folder. Run the tests with `node --test`.

[MIT license](LICENSE)
