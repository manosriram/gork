# Gork — Plan

> **v2 (December 2026).** The Mac app is gone: one Bun server on the homelab runs everything and serves a web page (`web/`), and every reply runs on an agent CLI (Claude Code, Antigravity or OpenCode) with Gork's tools over MCP. The server's own model loop is deleted. What's below about the Mac app and calling models directly is history; section 9 describes the web page.

Personal agent harness, à la Grok bot. One master bot routes work to skill bots. Everything runs on your tailnet.

## 1. Stack decision

| Layer | Choice | Why |
|---|---|---|
| Backend | TypeScript on **Bun**, one server (`Bun.serve` for HTTP + WebSocket) | Always-on, runs on any machine in the tailnet. All agent logic lives here. Best ecosystem for agents (Playwright, Google APIs, MCP, model SDKs). Ships as one binary via `bun build --compile`. |
| DB | SQLite via built-in `bun:sqlite` (WAL mode) | One file, zero ops, no extra dependency. |
| Web page | **Vue + Tailwind**, built with Vite, served by the server | Works on every device on the tailnet with nothing to install. Thin client: the same HTTP API and event streams as the Android app. |
| Thinking | **Claude Code, Antigravity, OpenCode** | Your own subscriptions, and their loops instead of ours. Gork adds its tools over MCP, its skills and its approvals. |
| Android (later) | Kotlin + Jetpack Compose | Needs deep system access (SMS, notification listener, accessibility) — only native gets that. Same API as mac. |
| Browser tool | Playwright driving real Chrome, persistent profile | Auto-waiting, handles iframes and popups, keeps your logins/cookies so bookings don't hit login walls. |
| Network | Tailscale | No auth server needed: trust = tailnet identity (`tailscale whois` on each request). |

**Verdict on Swift:** keep it. Alternative considered: Tauri 2 (one UI for mac + Android). Rejected because the Android app needs native Kotlin anyway for SMS/OTP/system access, and SwiftUI gives a better mac experience. Since the client is thin (daemon does everything), writing two native UIs is cheap.

**Verdict on backend:** Bun over Rust. The work is I/O-bound (waiting on models, sites, email), so Rust's speed buys nothing; TypeScript's integrations and fast iteration do.

## 2. Architecture

```
 Web page (web/) ─────┐                      ┌─ Tools: browser, email, calendar,
 Android app (later) ─┼── HTTP/WS over ── server ─┤   reminders, shell (per machine),
                      │    tailscale        │    └─ payments vault
                      │                     ├─ Scheduler (recurring tasks)
 Other machines ──────┘  (via ssh)          ├─ Agent CLIs (claude, agy, opencode), tools over MCP
                                            └─ SQLite
```

- **Server**: single binary (`bun build --compile`). Runs on your main machine (or a homelab box).
- **Other machines**: no agent. The `shell` tool runs on the server machine; other machines on the tailnet are reached with `ssh`.

## 3. Bots

- **Master bot ("Gork")**: default chat. Has one extra tool per skill bot: `delegate(bot, task)`. Decides routing via the LLM — no hand-written router.
- **Skill bots**: user-created. A bot = `{name, avatar, persona prompt, enabled tools, model, autonomy level}`.
- Delegation runs the skill bot as a sub-conversation; result returns to master. The sub-run is visible in the skill bot's own history too.
- You can open any skill bot and chat directly.

Starter bots shipped: **Mail** (email triage/replies), **Planner** (reminders, calendar), **Concierge** (browser bookings, tickets, payments).

## 4. Autonomy

Default: **act, don't ask.** Bots execute end-to-end.
Exactly three things pause for you:
1. **Payment** — always requires approval (push notification → approve/deny, Touch ID on mac).
2. **Sending as you to a new recipient** (email/message to someone never contacted before) — configurable, on by default.
3. **Destructive ops on machines** (`rm`, deletes) — configurable.

Every action is logged in an Activity feed so autonomy is auditable, not blind.

## 5. Data model (SQLite)

```
bots(id, name, avatar, persona, model, tools_json, autonomy, created_at)
conversations(id, bot_id, title, created_at)
messages(id, conversation_id, role, content, tool_calls_json, created_at)
tasks(id, bot_id, prompt, schedule_cron, next_run_at, enabled, created_at)
task_runs(id, task_id, started_at, finished_at, status, summary, conversation_id)
cards(id, label, last4, brand, ciphertext, nonce)       -- AES-256-GCM
approvals(id, bot_id, kind, payload_json, status, created_at, decided_at)
activity(id, bot_id, kind, summary, created_at)
settings(key, value)
```

## 6. Features

| Feature | Implementation |
|---|---|
| **Recurring tasks** | Bot creates them via `schedule_task(prompt, cron)` tool when you say "every Monday…". Scheduler loop in the server picks due rows, runs bot, writes `task_runs`. Each run links to its full conversation. |
| **Reminders** | Same scheduler, one-shot. Delivered as native notification. |
| **Email** | Any number of accounts over IMAP/SMTP (`imapflow`, `nodemailer`, `mailparser`): Gmail, iCloud, Fastmail, Yahoo presets with app passwords, or any custom server. Passwords in the keychain. Tools: `email_search`, `email_read`, `email_draft`, `email_send`, `email_update` (read/unread/archive/trash). |
| **Browser** | Playwright + real Chrome (`launchPersistentContext`), headed when you want to watch. Captchas hand off to you ("Take over"). Tools: `navigate`, `snapshot` (accessibility tree, not screenshots — faster & cheaper), `click`, `type`, `screenshot` (fallback). Live view streamed to the app. |
| **Payments** | Cards encrypted with AES-256-GCM (WebCrypto, built into Bun); key in macOS Keychain when the server runs on a Mac, a `0600` key file on Linux (Android Keystore later). Bot calls `request_payment(card, amount, merchant)` → approval → card decrypted only into the browser fill, never into the LLM context. |
| **OTP (Android, later)** | SMS read + notification listener → OTP forwarded to the server, auto-filled. No prompt. |
| **Shell** | `shell` tool on the server machine; `ssh` for other tailnet machines. Read-only commands run directly, others need approval. |
| **Themes** | Light / Dark / System + 4 accent colors. SwiftUI environment-based. |
| **Avatars** | Generated per bot: shape + color + face set (SVG, deterministic from seed). Re-roll button. |
| **Models** | Settings: pick a provider (only OpenCode Go for now) and a model from its live list (`/zen/go/v1/models`, cached 1h, last good list kept in the db); each bot can override the model. Only chat models with tools on the chat-completions API are offered, since that's what the server speaks (plain `fetch` + SSE, no SDK). Switching models warns that chats are re-sent as fresh context. API key stored with `Bun.secrets` (OS keychain), or `GORK_API_KEY` env on headless machines. |

## 7. Security notes

- The server binds only to the tailscale interface. Requests checked via `tailscale whois`.
- Card numbers never enter prompts/logs. LLM sees `card:visa-4242` handles only.
- Secrets (API keys, OAuth tokens) in Keychain on Mac / `0600` secrets file on Linux, not SQLite.
- Kill switch: one toggle pauses all bots and scheduled tasks.

## 8. Milestones

1. **M1 – Core**: the server + SQLite + master bot chat + model settings. Mac app: chat, bots list. ✅ (`server/`, `ui/`)
2. **M2 – Skill bots**: create/edit bots, avatars, delegation, direct chat. ✅
3. **M3 – Tasks**: scheduler, recurring tasks, reminders, run history, notifications. ✅
   Every bot gets `schedule_task` / `list_tasks` / `cancel_task`. A task is `remind` (just notify, no model call) or `run` (a bot does it in a fresh chat). Schedules are 5-field cron (`Bun.cron.parse`, local time) or a one-time `at`. The scheduler sets a task's next run time before running it, so a task never fires twice; runs missed while the server was off collapse into one; failed runs retry after 2, 10 and 30 minutes; runs cut off by a crash are re-run. The app follows `/api/events` and posts Mac notifications (needs the `make app` bundle).
4. **M4 – Shell + approvals** ✅: a `shell` tool on the machine the server runs on, for bots with the `machines` skill. Other machines are reached with plain `ssh <tailnet host> …`, so there's no per-machine agent. Read-only commands (`df`, `ps`, `top -l 1`, `vm_stat`, `ls`, `cat`, `git status`…) run directly; anything else waits for an approval card in the app. Every command has a timeout and an output cap, runs as the user, never `sudo`. The approval flow built here is reused by email, browser and payments.
   Built in `server/src/shell.ts`. Pipes are fine when every part reads only; `; & > < $ \` ( )` or a path to keys (`.ssh`, `.env`, `.aws`…) always ask. `sudo` is refused outright. A bot set to "ask" gets an approval card even for read-only commands. Commands run with `/bin/sh -c` in `$HOME`, no stdin, `GORK_*` env vars removed, 60s default timeout (max 600) that kills the whole process group, output capped at 12k characters. Pending approvals live in memory and expire as "no" after an hour. API: `GET /api/approvals`, `POST /api/approvals/:id {approve}`, plus `approval` / `approval_done` on `/api/events`. Gork always has the shell tool and does small things itself; it delegates only to bots that exist and never creates any. Other bots get it with the Shell skill. Each bot (Gork too) has an **Auto mode** switch: no approvals, except reading key files; sudo is still refused. The app shows a command card in chat (Run it / Don't run while waiting, output after), a "Needs you" list in the Today panel, and a notification.
5. **M5 – Email + Calendar**. Email ✅: multiple accounts (Settings › Email), checked on connect; Gork and bots with the Email skill get the tools. Sending asks first unless Auto mode is on and every recipient is someone you have written to before; moving to Trash asks unless Auto mode; drafts and read/archive never ask. Calendar ✅: Google Calendar via the user's own OAuth "Desktop app" client (Settings › Google, client ID/secret and refresh tokens in the keychain), PKCE sign-in redirected to the server's `/api/google/callback`, several accounts. Tools: `calendar_events`, `calendar_busy`, `calendar_create`, `calendar_update`, `calendar_delete`; inviting guests and deleting ask unless Auto mode. Samsung Calendar shows these via the phone's Google sync; Samsung-only calendars wait for the Android app (M9). ponytail: the redirect goes to the server address the app uses, so signing in from another machine waits for remote access (M8).
6. **M6 – Browser** ✅: Playwright drives a real browser (Chrome, else Brave, else Playwright Chromium; `GORK_BROWSER_PATH` overrides) with its own profile in `~/.gork/chrome`, so logins stick. One tab per chat; bots read pages as accessibility snapshots with element refs. Clicks that pay always ask, even in Auto mode; other consequential ones (book, send, delete…) ask unless Auto mode. Logins and captchas hand off with `browser_ask_user` ("I'm done"). The app shows the latest screenshot beside the chat. Idle browser closes after 15 min. Every bot also has `web_search` (Brave Search API, key in Settings), `web_fetch` (page as text, no local addresses) and `remember`/`forget` (facts shown to every chat, editable in Settings › Memory). Gork only hands off when the helper has the skills the task needs.
7. **M7 – Payments** ✅: cards are added in Settings › Cards (Mac or phone). The server seals number, CVC, expiry and name together with AES-256-GCM; the 256-bit key lives in the keychain (macOS) or the 0600 secrets file (Linux), never in the db. `GET/POST /api/cards`, `DELETE /api/cards/:id` only ever return label, brand, last 4 and expiry. Bots with Browser + Payments get `browser_pay(card, amount, merchant, field refs)`: it always asks (Auto mode too; Touch ID on the Mac, fingerprint on the phone), then opens the card and types it straight into the page and clicks pay. The model only sees handles like `visa-4242`, and typed card numbers and CVCs are blanked out of every later page snapshot. Bank OTPs go through `phone_otp` or `browser_ask_user`. Code: `server/src/payments.ts`, `browser.ts`.
8. **M8 – Remote access** ✅: the server keeps its `127.0.0.1` listener and, when Tailscale is running (and `GORK_REMOTE` isn't `0`), also listens on this machine's tailnet IP. Every request there is checked with `tailscale whois`: only devices owned by the same Tailscale user get in (others get 403; 1-minute cache per IP). `GET /api/remote` reports the address; the Mac app shows it in Settings › Gork server. Live updates for other devices use the existing `/api/events` stream. Google sign-in still has to start on the server machine (Google only redirects a desktop sign-in back to loopback). On Linux without a display the browser runs headless and a system Chromium is found automatically. ponytail: plain HTTP inside the tailnet (WireGuard already encrypts it); `tailscale serve` HTTPS if a client ever needs it. `make deploy` installs it on the homelab with `install.sh`, as the `gork` systemd service: one binary, `~/.gork/server/gork`, with Bun, playwright-core and the web page inside (`server/build.ts`). It runs as your account there (`RUN_AS=`), with data and a 0600 `secrets.json` in `~/.gork` (no keyring on a headless box, so `server/src/secrets.ts` uses a file off macOS), Chromium from apt, port 7790 there (agenthq has 7777).
9. **M9 – Android** ✅ in `android/` (Kotlin + Compose, design B). Onboarding: welcome → connect (tailnet address) → phone access (each permission optional, re-checked live, also in Settings). Chat with the bot strip and per-bot background, markdown replies, expandable steps, chat history and New chat, suggestions on an empty chat, approvals with fingerprint (a phone without a screen lock just taps), Tasks (pause, run now, delete, last run), bots: "+" at the end of the strip makes one, a long press edits or deletes it (avatar, name, persona, skills, how much to ask; model stays a Mac setting), Settings (with Cards), light/dark. `make apk` (signed release, key in `~/.gork`) / `make phone`. Notifications: a foreground service (`EventService`, special-use type, restarts on boot/update) keeps `/api/events?client=phone` open and posts approvals (skipped while the app is on screen, cleared when answered anywhere) and finished tasks. **Phone tools** (`server/src/phone.ts`): the server sends `phone_request` on that stream and the app answers `POST /api/phone/:id`, so no inbound connection to the phone. Gork and bots with the Phone skill get `phone_messages`, `phone_notifications` (a notification listener keeps the last 300, in memory), `phone_contacts`, `phone_calendar` (every calendar on the phone, Samsung too), `phone_send_sms` (always asks); bots with Browser also get `phone_otp`, which waits for a code by SMS. Android 15 hides OTPs inside other apps' notifications from listeners, so codes come from SMS. `phone_files` finds photos, videos, PDFs and documents by name, folder (Camera, Screenshots, Download, WhatsApp…), type and date, through MediaStore with "All files access" (Photos & files in Phone access); `phone_file_get` copies one (up to 20 MB) to `~/.gork/files/`, where `email_send`/`email_draft` can attach it (`attachments`: the `/api/files/…` links; only files in that folder, 20 MB total, and sending with attachments always asks, Auto mode too) and gives the bot a `/api/files/<name>` link that both apps open on the gork server; small text files come back as text too. PDFs are read on the phone with Android 15's own `PdfRenderer` text extraction (no library): `phone_file_get` returns up to 30 pages of text, and `phone_files contains=…` searches inside the newest 300 PDFs/text files (first 5 pages), best word matches first, with a snippet. ponytail: one long-lived connection over Tailscale, no FCM; content search reads files each time (index them if it gets slow); scanned PDFs have no text (no OCR); bots can't see inside photos (the default model is text-only). **Widgets** (`Widgets.kt`, Glance): Ask Gork 4×1 (with a reminder shortcut), Needs you 4×2 (Don't answers in place, Approve opens the app for the fingerprint), Up next 2×2 (wider shows more), Bots 2×2 or 4×1, Today 4×3. They load from the server on update; `EventService` refreshes them on every approval or task event, Android every 30 min. Taps open the app through `gork://chat/<bot>?new=1&text=…`, `gork://tasks`, `gork://approve/<id>`. Designs on the "Android widgets" page of the design canvas.

**Versions**: one `VERSION` file (semver) for the server and the Android app; the build number is the git commit count. Gradle stamps both into the APK, the server's binary has both baked in, and the server reports them on `/api/health`.

## 9. Screens (web)

New job (home) · Job (messages, steps, approvals, details, live browser) · Repeats (schedules, quiet checks, run history; stable order when toggled) · Skills (list and editor, changed by hand or by talking) · Settings (Agent CLIs, Connections, Memory, and This device with a light/dark toggle and browser notifications). Down to phone width.
