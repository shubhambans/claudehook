# claudehook

Ask **Gemini** or **ChatGPT** from inside Claude Code, using the plans you already have. No API keys, and the answers use no Claude tokens.

```
chat- what's a good name for a coffee shop by the sea?
chat- something shorter

gemini-on
what should i cook tonight?
something quicker
gemini-off
```

The answer appears as a normal reply, headed by who wrote it: `[ChatGPT · gpt-reserve, medium effort · message 2 · no Claude tokens]`.

## Install

You need [Node.js](https://nodejs.org) 18 or newer, a recent [Claude Code](https://code.claude.com/docs) (tested with 2.1.354), and at least one of these:

- **For Gemini:** [Antigravity CLI](https://antigravity.google/docs/cli/install). Sign in with `agy login`.
- **For ChatGPT:** [Codex](https://developers.openai.com/codex/cli/), the app or the CLI. Sign in with your ChatGPT account.

Then, in a terminal:

```
claude plugin marketplace add shubhambans/claudehook
claude plugin install ai-bridge@claudehook
```

Start a new Claude Code chat and type `gemini- hello` or `chat- hello`. It works in the terminal and in the Claude desktop app's Code tab.

Built and tested on Windows 11. macOS and Linux are supported in the code but have not been tested.

## Use

| Type | What happens |
| --- | --- |
| `chat- <question>` | ChatGPT answers. `chat:` and `chatgpt-` work too. |
| `gemini- <question>` | Gemini answers. |
| `chat-on`, `gemini-on` | Everything you type in this chat goes there, no prefix needed. |
| `chat-off`, `gemini-off` | Back to Claude. |
| `claude- <question>` | While switched on: this one message goes to Claude. |
| `chat-new`, `gemini-new` | Start a new conversation. Add a question to ask it right away. |
| `chat-astra <question>` | Pick a model. Add an effort with `chat-astra-high <question>`. |
| `/chat <question>`, `/gemini <question>` | Claude passes the question on, with any context it needs from your chat. This uses some Claude tokens. |

**It remembers.** Each Claude Code chat has one ongoing conversation with ChatGPT and one with Gemini. They continue after you close and reopen the chat, and when you switch models. A new, forked or cleared Claude chat starts new ones. Editing an earlier message doesn't make them forget it.

**They don't see each other.** Gemini and ChatGPT see neither each other's answers nor Claude's. Use `/chat` or `/gemini` when a question depends on something Claude said.

**Models.** ChatGPT: `reserve` (default), `astra`, `sol`, `luna`. Gemini: `helium`, `hydrogen`, `neon`, `carbon`, or Antigravity's own default. Which ones work depends on your plan. To change names, defaults or timeouts, copy `models.json` to `~/ai-bridge/models.json` and edit it there.

## Good to know

- **Tokens:** Claude Code itself spends a tiny amount once per chat (about $0.0001) to name it in the sidebar. The answers use none.
- **While Claude is working,** a `chat-` or `gemini-` message joins Claude's current reply, so Claude reads it and passes it on. That uses Claude tokens.
- **In the desktop app, sending another message before the answer comes** stops the first one, and both are answered together. In the terminal, the second message waits its turn.
- **Pictures and files** can't be sent to Gemini or ChatGPT. The bridge says so and sends nothing.
- **Slash commands and app notifications** always go to Claude, also while switched on.
- **Limits:** Gemini may only answer and search the web. ChatGPT runs read-only in an empty folder. Neither can change your files. Gemini questions can be up to 30,000 characters.
- **What is saved:** every question and answer is kept as plain text on your computer in `~/ai-bridge/history`, and Antigravity and Codex keep their own copies of the conversations. Your questions go to Google or OpenAI under your own account and nowhere else. Set `AI_BRIDGE_HOME` to use another folder.

## Also in Claude chat and the terminal

To ask from Claude chat (not only Claude Code), clone this repository and add this to `claude_desktop_config.json`:

```json
{ "mcpServers": { "ai-bridge": { "command": "node", "args": ["/full/path/to/claudehook/mcp-server.mjs"] } } }
```

There Claude passes the question on, so it uses some Claude tokens, and every question is a one-off.

In a terminal: `node ask.mjs chat --model "astra high" <question>`.

## If something goes wrong

- **Claude answers instead:** start a new chat; open chats keep the version they started with. Check `claude plugin list`.
- **"was not found on this computer":** install the CLI above, or set `AI_BRIDGE_AGY` or `AI_BRIDGE_CODEX` to its full path.
- **Gemini says you're not signed in:** run `agy login` in a terminal.
- **"not supported when using Codex with a ChatGPT account":** your ChatGPT plan doesn't include that model.
- **Turn it off or remove it:** `claude plugin disable ai-bridge@claudehook`, or `claude plugin uninstall ai-bridge@claudehook`.

## How it works

`hooks/register.ts` is a Claude Code plugin that catches the message before a request is sent to Claude, runs `hook.mjs`, and shows the result as the reply. `bridge.mjs` runs the official command-line tools (`agy` and `codex exec`) and resumes the right conversation by its id, kept per chat in `~/ai-bridge/conversations`. `ask.mjs` is the command line that the `/chat` and `/gemini` skills use, and `mcp-server.mjs` serves Claude chat.

Not affiliated with Anthropic, Google or OpenAI. [MIT license](LICENSE).
