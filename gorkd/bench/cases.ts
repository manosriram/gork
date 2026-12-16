// The bench's messages. `bot` is who should end up answering (Gork itself, or the bot it should hand to);
// "any" where either is fine. `via` sends the message to that bot directly instead of to Gork.
// `clone` replays that real conversation from ~/.gork/gork.db (its unsummarized messages and stored summary) first.
export type Case = { id: string; kind: string; text: string; bot: string; via?: string; seed?: number; clone?: number; then?: string[] };
// `then`: follow-up messages in the same chat, each measured on its own ("<id>+1", …): turn 2+ is where prompt caching shows.

export const CASES: Case[] = [
  // Plain chat: Gork answers itself.
  { id: "hi", kind: "chat", text: "hi", bot: "gork" },
  { id: "math", kind: "chat", text: "what's 17 * 23?", bot: "gork" },
  { id: "haiku", kind: "chat", text: "write a two-line poem about rain", bot: "gork" },
  { id: "explain", kind: "chat", text: "explain what a reverse proxy is in 3 sentences", bot: "gork" },
  { id: "thanks", kind: "chat", text: "thanks, that's all for now", bot: "gork" },
  // Mail.
  { id: "unread", kind: "mail", text: "any unread mail?", bot: "mail" },
  { id: "last-sent", kind: "mail", text: "what's the last mail I sent?", bot: "mail" },
  { id: "github-mail", kind: "mail", text: "did I get any mail from GitHub this week?", bot: "mail" },
  // Homelab.
  { id: "disk", kind: "homelab", text: "how's the disk space on the homelab?", bot: "homelab" },
  { id: "cron", kind: "homelab", text: "any cron jobs on the homelab?", bot: "homelab" },
  { id: "uptime", kind: "homelab", text: "what's the homelab's uptime?", bot: "homelab" },
  { id: "memory-procs", kind: "homelab", text: "top 3 memory consuming processes on the homelab", bot: "homelab" },
  // Phone / Android.
  { id: "calendar", kind: "android", text: "what's on my calendar tomorrow?", bot: "android" },
  { id: "texts", kind: "android", text: "any new text messages on my phone?", bot: "android" },
  // Browser.
  { id: "hn", kind: "browser", text: "open news.ycombinator.com in the browser and tell me the top 3 stories", bot: "browser-bot" },
  // Concierge (no tool skills: writing and planning).
  { id: "goa", kind: "concierge", text: "plan a relaxed 2-day itinerary for Goa", bot: "any" },
  // Reminders and scheduling: Gork's own tools.
  { id: "remind", kind: "tasks", text: "remind me to drink water in 2 hours", bot: "gork" },
  { id: "weekly", kind: "tasks", text: "every Monday at 9am remind me to check the backups", bot: "gork" },
  { id: "list-tasks", kind: "tasks", text: "what reminders do I have?", bot: "gork" },
  // Web search.
  { id: "weather", kind: "web", text: "what's the weather in Bangalore today?", bot: "gork" },
  { id: "news", kind: "web", text: "what's the latest news about SpaceX?", bot: "gork" },
  { id: "f1", kind: "web", text: "who won the most recent Formula 1 race?", bot: "gork" },
  // Memory.
  { id: "remember", kind: "memory", text: "remember that I prefer aisle seats on flights", bot: "gork" },
  { id: "recall", kind: "memory", text: "which seat do I prefer on flights?", bot: "gork" },
  // Straight to a bot (no routing).
  { id: "direct-homelab", kind: "direct", text: "how much free memory is there?", bot: "homelab", via: "homelab" },
  { id: "direct-mail", kind: "direct", text: "how many unread mails do I have?", bot: "mail", via: "mail" },
  // Mixed / ambiguous routing.
  { id: "mail-or-gork", kind: "routing", text: "summarize my inbox", bot: "mail" },
  { id: "server-load", kind: "routing", text: "is my server under heavy load right now?", bot: "homelab" },
  { id: "plain-q", kind: "routing", text: "what's the capital of Australia?", bot: "gork" },
  // Agent upgrades.
  // One message for two bots: both hand-offs run at the same time.
  { id: "split", kind: "upgrade", text: "how's the disk on the homelab, and do I have any unread mail?", bot: "any" },
  // A page longer than the snapshot cap: browser_find instead of paging down.
  { id: "long-page", kind: "upgrade", text: "use the browser: open en.wikipedia.org/wiki/List_of_largest_cities and find the population it lists for Bangalore", bot: "concierge" },
  // A watch task: checks on a schedule, tells the user only when it comes true.
  { id: "watch", kind: "upgrade", text: "ping me if the homelab disk goes over 90%, check every 30 minutes", bot: "gork" },
  // Search past chats.
  { id: "search-chats", kind: "upgrade", text: "what did the mail bot find about GitHub in our earlier chats?", bot: "gork" },
  // A choice that costs money: ask_user (the bench answers no, so it comes back skipped).
  { id: "ask", kind: "upgrade", text: "book one ticket for the next Dune showing at PVR Forum Bangalore; there are a few showtimes, let me pick", bot: "concierge", via: "concierge" },
  // A long chat that crosses the KEEP+FOLD compaction threshold (52 earlier messages seeded first).
  { id: "long", kind: "long", text: "in one line, what have we been talking about?", bot: "gork", seed: 52 },
  // The user's real Gork chat: long history with hand-offs and tool results.
  { id: "real-chat", kind: "real", text: "thanks! quick one: what's 12% of 250?", bot: "gork", clone: 1, then: ["and 15% of 80?", "cool, thanks"] },
  { id: "real-handoff", kind: "real", text: "any unread mail?", bot: "mail", clone: 1, then: ["how's the disk on the homelab?"] },
];
