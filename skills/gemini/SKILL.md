---
name: gemini
description: Send a question to Gemini on the user's own Google AI plan (through the Antigravity CLI) and show its answer, so it uses their Gemini allowance instead of Claude's. Use when the user types /gemini, starts a message with "gemini-" or "gemini:" followed by a request, or asks you to ask Gemini something.
argument-hint: "[helium|hydrogen|neon|carbon [effort]] <question>"
allowed-tools: Bash(node:*)
---

# Ask Gemini

Gemini does the work, not you. Don't answer the question yourself, before or after. Gemini can answer and search the web; it can't read or change files.

## Steps

1. Take the question: the arguments below, or everything after the "gemini-" or "gemini:" prefix. Pass it on verbatim, typos and all.
   - Model: only if the user clearly chose one as the first word (helium, hydrogen, neon, carbon), optionally followed by an effort (low, medium, high, xhigh), e.g. `/gemini hydrogen high explain this`. Then pass it as `--model "hydrogen high"` and leave it out of the question. A word that belongs to the question is not a model ("carbon dating...", "hydrogen bonds..."). No model: leave `--model` out and the default is used.
   - If the question only makes sense with this conversation ("fix that", "the error above"), add the context Gemini needs above the user's words, briefly and labelled `Context:`. Gemini can't open files, so paste in what it needs. Otherwise add nothing.
   - Gemini remembers what it was already asked and answered in this chat (through this skill or the gemini- prefix), so don't repeat that as context. It never sees your replies.
   - New conversation: only if the user asks Gemini to start over or begins with "new" meaning that (`/gemini new ...`). Then add `--new` and leave the word out. "new york weather" is a question.
2. Run this with the Bash tool and a timeout of 600000:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/ask.mjs" gemini [--new] [--model "<model> [effort]"] <<'AI_BRIDGE_QUERY'
   <the question>
   AI_BRIDGE_QUERY
   ```

3. Reply with the output exactly as printed: the `[Gemini · model]` line, then the answer. Add nothing else. Earlier replies in this chat with such a line on top were also written by Gemini or ChatGPT (the add-on put them there without asking you), so they need no correction or comment.
4. If it fails, show the error as printed and say in one sentence what it means (for example, not signed in: they run `agy login` in a terminal). Don't answer it yourself instead, and don't switch models unless the user asks.

Question: $ARGUMENTS
