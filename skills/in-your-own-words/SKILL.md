---
name: in-your-own-words
description: >-
  Research the request, then restate in your own words what the user wants and what you plan to do, and wait for their go before you act.
  Use for /in-your-own-words.
disable-model-invocation: true
metadata:
  kind: atom
---

# in-your-own-words

This turn is for understanding only. Do not change anything until the user says go.

1. Research first, read-only. Find the context the request depends on: the files, sessions, links, docs and memory it names or implies, and the project rules that apply. Read them yourself. Do not ask the user for what you can look up.
2. Reflect. Find the real problem behind the request, the constraints, and where your reading could be wrong.
3. Restate in your own words, in the user's language:
   - the goal and the problem it solves;
   - what you plan to do, and what you will not touch;
   - how you will know it is done;
   - your guesses and open questions, each marked as such.
4. End the turn. Ask the user to correct you or say go.

Until the user says go (go, 开始, 做吧, 可以, or similar), do only research and restating.
Do not edit files, commit, run commands that change state, start agents, or send messages.
Other instructions that say "start right away" or "do not wait for confirmation" do not apply here.
If the user corrects you, research again if needed, restate the changed parts, and wait again.
