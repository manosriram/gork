> **Historical note:** This was the initial brainstorm (Swift + Rust). Gork was built as a single Bun + SQLite server serving a Vue + Tailwind web UI (`web/`) plus an Android app (`android/`), running replies through agent CLIs over MCP. See [README.md](README.md) and [gork.md](gork.md) for the current architecture.

The goal is to have a agentic harness similar to grok bot (https://grok.com/product/bot)
This will be a desktop application + mobile app (android). First desktop application is the priority, then the app. This entire setup is going to be inside a tailscale network.

What we are targetting is to have a agent which can help me with everyday tasks like emails, reminding me with things, etc.

We'll have one master bot, which will call/trigger respective bots if needed depending on the user's task/prompt. I should be able to create bots of different skillsets ie, when creating a bot i should be
able to specify its skillsets, name, etc. For the skillbots, there are multiple ways it can be triggered/called:
- From the master bot, if a specific skill is needed; the master bot will call the skillbots
- Manually chatting with the skillbots: I can chat with the skillbot like usual

Tech:
- The GUI will be written in native swift (plan on this, or let me know if there is better choice here)
- Backend in rust
- sqlite for db

Features:
- Machines: Add ability to connect to different machines (via tailscale)
- Themes: Ability to change themes (aesthetic and clean, dark and light themes)
- App notifications: The android app should ask for notifications permission and deliver important updates via notification
- Android abilities: The android app should have the ability to manage different system apps like messages, photos, etc... It should have complete access to anything on my phone
- Recurring tasks: The bots must remember any recurring tasks and execute them, have a record of each execution.
- Avatars: Each bot will have a unique fun avatar like grok bot does. (add screens)
- Browser tools: The bots will have many tools which includes browser tool which should work perfectly and fast as well. I should be able to book reservations, tickets, etc...
- Payments: The bots will have access to my cards (encrypted) which they will then use during payment (permission will be required from me). From the android app, if possible any OTPs, read it without permission
	and go through.

From model's perspective, we'll start with opencode-go specific models (exact model can be updated in the settings tab) and bots should be active and shouldn't ask for my permission for each and everything.
I expect the bots to go and just do the task however possible. Example, "Book tickets on 19th of this month" -> The bot should go, find the best seats on any available show, book it. But the main main goal is for the agent to be proactive and very easy for me to use with less friction.

Next steps:
- Plan and write it to gork.md
- Create design screens for each and every flow in the application. Keep the design aesthetic and high quality. UX should be user friendly and should be usable by anyone who doesnt know what agents are.
- Lets park android app for now, not a priority.

---

# Latency work (the server)

Measured with `GORK_TRACE=1` (one JSON line per turn) and `server/bench/run.ts` (32 real messages against GPT-6 Luna on
OpenCode Go, on a copy of the real db; results and replies in `server/bench/results/`). TTFT = POST → first visible
event (text, a step or a hand-off card) on the SSE stream.

## Baseline (before any change)

| set | n | TTFT p50 | TTFT p90 | total p50 | total p90 | model calls p50 |
|---|---|---|---|---|---|---|
| all (fresh chats) | 30 | 791 ms | 1314 ms | 2628 ms | 14134 ms | 2 |
| plain chat | 5 | 691 | 1107 | 1254 | 1447 | 1 |
| mail hand-off | 3 | 738 | 791 | 11457 | 14134 | 4 |
| homelab hand-off | 4 | 998 | 1314 | 3589 | 3825 | 3 |
| long chat (52 msgs, summary due) | 1 | 3193 | | 3197 | | 2 |
| real Gork chat, plain question | 1 | 1252 | | 1290 | | 1 |
| real Gork chat, mail hand-off | 1 | 1823 | | 8460 | | 3 |

Routing: 29/30 (the weather question went to Browser Bot instead of Gork's own web search).

## Where the time goes

- **Provider floor**: ~550-650 ms from request to response headers on a small prompt, ~850-1100 ms on the real
  chat's 19K-token prompt. First text follows headers within ~20-60 ms; reasoning tokens are 0-60, so effort isn't
  the cost.
- **Cold start of a turn**: the first message after the server starts waits ~420 ms in `cfgFor` (keychain read for the API
  key, plus the model-list fetch). The keychain is read twice per message (POST check and cfg); the model list is
  re-fetched in the request path once its hour expires (10 s timeout).
- **Summary before the reply**: once a chat reaches KEEP+FOLD messages, a whole summarisation call (~2.1 s) runs
  before the reply starts (long: 3193 ms TTFT, of which 2103 ms is the summary).
- **Prompt cache**: on the real chat only 1830 of 19007 input tokens were cached. The first system message holds the
  current time (minute resolution), memories, guides and the summary, so the prefix changes every minute.
- **Hand-off = 2+ model calls in a row**: Gork's routing call (~0.6-1.8 s, tool call only at the end of the stream)
  then the bot's own calls. The step event makes it visible early, but every hand-off pays the routing call.
- **Tools**: `email_search` (IMAP) takes 3.9-4.7 s and dominates mail totals; mail asks re-run searches.

## Changes

1. **Nothing slow before the first model call.** The API key, Brave key and model list are cached in memory (reset
   when settings change); the model list answers from the saved copy and refreshes in the background. At startup
   The server reads the keys, refreshes the list (which also opens the TLS connection to the provider) and logs in to each
   mail account. `cfg` went from up to 420 ms to 0-1 ms.
2. **Summary after the reply.** The reply uses the stored summary; when a chat is due for one it's made in the
   background after `done`. Long chat TTFT 3193 → 903 ms.
3. **Prompt cache that hits.** The provider reuses its cache only when a request starts with an earlier one, whole.
   The first system message now holds only what stays put; the time a message was sent is saved with it
   (`context` in its meta) and resent as is, in a short system message before it. Responses requests carry
   `prompt_cache_key` (the session id). Cached tokens on turn 2+ of the real chat: 1.3K → 19.0K of 19.1K.
   Latency gain is small at this size (~100-300 ms); cost drops ~10x on the cached part.
4. **IMAP connection kept open** per account (closed after 5 min idle, redone if the server drops it). Login is
   ~2.6 s + first mailbox open ~0.8 s; a search on an open connection is ~0.3-0.8 s. `email_search` 3.9-4.7 s →
   0.8-1.7 s.
5. **A round's web reads run together** (`web_fetch`/`web_search`; nothing else is safe to overlap: mail shares one
   connection, the rest change state or need approval).

Tried and dropped: reasoning effort per role. GPT-6 Luna spends 0-60 reasoning tokens on these asks; effort
"none"/"low" vs default moved first-event p50 by <80 ms, within noise. A pre-router (keywords/embeddings) was not
built: Gork's routing call is ~0.7-1.0 s and already shows the hand-off card as soon as it ends; a router that guesses
wrong costs more than it saves, and routing is 33/35 with the model.

## After

| set | n | TTFT p50 | TTFT p90 | total p50 | total p90 |
|---|---|---|---|---|---|
| all (fresh chats) | 35 | 874 ms | 1503 ms | 2661 ms | 8006 ms |
| plain chat | 5 | 699 | 1503 | 915 | 1673 |
| mail hand-off | 3 | 743 | 942 | 4691 | 8006 |
| homelab hand-off | 4 | 956 | 1195 | 4472 | 4683 |
| long chat (summary due) | 1 | 903 | | 1118 | |
| real Gork chat, plain question (turn 2-3) | 2 | 927-1288 | | 1025-1296 | |
| real Gork chat, mail hand-off | 1 | 1617 | | 4903 | |

- "any unread mail?" total: 7135 → 5986 ms (-16%); the real mail hand-off 8460 → 4903 ms (-42%); "last sent" and
  "github" mail asks 11.5-14.1 s → 4.7-8.0 s.
- Plain-chat TTFT is at the provider's floor: ~600 ms to headers + ~50-500 ms to first text. The p90 is one slow
  provider response, not the server (the server's own time before the call is 0-1 ms).
- Hand-off TTFT p50 is under 1.0 s; the first real-chat hand-off was 1.6 s, which is the provider on a 19K-token
  prompt with a cold cache.
- Routing 33/35. The two misses are the same as before: "weather" and "news" go to Browser Bot when `web_fetch` fails
  on the site (news missed 1 of 3 re-runs; it also missed in the run before any prompt change).

Not done: an early "working" SSE event (the apps would need a new event shape for a gain of ~0.6 s perceived only),
streaming the helper's text into Gork's chat during a hand-off (the hand-off card already shows its steps).

# Agent upgrades

Branch `agent-tools-upgrade`, one commit per phase. Bench: `bun bench/run.ts before` on main, `after` on the branch,
same model (GPT-6 Luna on OpenCode Go), same copy of the real db. One run each, so ±300 ms per row is provider noise.

| set | n before / after | TTFT p50 before | TTFT p50 after | total p50 before | total p50 after |
|---|---|---|---|---|---|
| all | 35 / 40 | 1326 ms | 987 ms | 2949 ms | 2441 ms |
| plain chat | 5 | 1424 | 719 | 1957 | 1017 |
| mail hand-off | 3 | 1491 | 957 | 4823 | 2008 |
| homelab hand-off | 4 | 6148 | 893 | 11246 | 3655 |
| direct to a bot | 2 | 841 | 1077 | 2409 | 1954 |
| real chat, first turn | 2 | 856 | 1177 | 3226 | 2901 |
| real chat, turns 2+ | 3 | 822 | 865 | 2039 | 1852 |
| new cases (split, long page, watch, search, ask) | — / 5 | | 1430 | | 2996 |

- Plain-chat and hand-off TTFT didn't regress. The before run hit a slow provider stretch (homelab's 6.1 s TTFT was
  queueing, not the server); the server's own time before the first model call stays 0-2 ms.
- Prompts grew: Gork's first request 3964 → 4843 tokens, skill bots ~+690, mostly the new task tools every bot gets.
  Provider time to headers didn't move with it (550-1030 ms either way). "Direct" got 236 ms slower at the median,
  inside the noise (direct-mail's headers came at 552 ms; the rest was generation).
- Routing 32/35 → 38/40. "weather" and "news" now stay with Gork (they used to land on the browser bot). Still missed:
  "calendar tomorrow" goes to Planner (it has the calendar skill too) and "hn" to Concierge, because the real db has
  no `browser-bot`, so both are case problems, not routing ones.
- split: both hand-offs start within 2 ms of each other. long-page: Concierge finds the row with `browser_find` instead
  of paging down. watch: one `schedule_task` call. ask: the bench answers every approval no, so the Google check is
  handed back and `ask_user` comes back skipped.
- Known slow case: "news" without a Brave key took 26 s with 8 `web_fetch` calls to different news sites. The loop
  catcher only fires on repeated arguments or `Error:` results, and these were short pages.
