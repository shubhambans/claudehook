---
name: chat
description: Send a question to ChatGPT on the user's own ChatGPT plan (through the Codex CLI) and show its answer, so it uses their ChatGPT allowance instead of Claude's. Use when the user types /chat, starts a message with "chat-" or "chat:" followed by a request, or asks you to ask ChatGPT something.
argument-hint: "[astra|sol|luna|reserve [effort]] <question>"
allowed-tools: Bash(node:*)
---

# Ask ChatGPT

ChatGPT does the work, not you. Don't answer the question yourself, before or after.

## Steps

1. Take the question: the arguments below, or everything after the "chat-" or "chat:" prefix. Pass it on verbatim, typos and all.
   - Model: only if the user clearly chose one as the first word (astra, sol, luna, reserve), optionally followed by an effort (low, medium, high, xhigh, max), e.g. `/chat astra high explain this`. Then pass it as `--model "astra high"` and leave it out of the question. A word that belongs to the question is not a model ("reserve a table...", "sol-gel process..."). No model: leave `--model` out and the default is used.
   - If the question only makes sense with this conversation ("fix that", "the error above"), add the context ChatGPT needs above the user's words, briefly and labelled `Context:`. ChatGPT can't open files, so paste in what it needs. Otherwise add nothing.
   - ChatGPT remembers what it was already asked and answered in this chat (through this skill or the chat- prefix), so don't repeat that as context. It never sees your replies.
   - New conversation: only if the user asks ChatGPT to start over or begins with "new" meaning that (`/chat new ...`). Then add `--new` and leave the word out. "new york weather" is a question.
2. Run this with the Bash tool and a timeout of 600000:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/ask.mjs" chat [--new] [--model "<model> [effort]"] <<'AI_BRIDGE_QUERY'
   <the question>
   AI_BRIDGE_QUERY
   ```

3. Reply with the output exactly as printed: the `[ChatGPT · model]` line, then the answer. Add nothing else. Earlier replies in this chat with such a line on top were also written by Gemini or ChatGPT (the add-on put them there without asking you), so they need no correction or comment.
4. If it fails, show the error as printed and say in one sentence what it means ("not supported when using Codex with a ChatGPT account" means their ChatGPT plan doesn't include that model). Don't answer it yourself instead, and don't switch models unless the user asks.

Question: $ARGUMENTS
