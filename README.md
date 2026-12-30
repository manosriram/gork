<p align="center">
  <img src="assets/logo.png" width="128" alt="Gork">
</p>
<h1 align="center">Gork</h1>
<p align="center">A personal assistant with skills you can teach it. Runs on a server at home, over your tailnet.</p>

<p align="center">
  <img src="assets/web-light.png" width="49%" alt="Gork's web page: a new job, with suggestions learned from earlier ones">
  <img src="assets/web-dark.png" width="49%" alt="Repeats, in dark">
</p>

You talk to **Gork**. It picks the skill for each request (Mail, Homelab, Concierge, Android, or your own), or you choose one with `@`. Each skill has its own instructions, tools, model and limits. In the code and the Android app a skill is still called a bot.

Gork thinks with the agent CLIs on your server (Claude Code, Antigravity, OpenCode), on your own subscriptions.

Bots can read and send email, check your calendar, work with files in Google Drive, browse and book, run commands on your machines, pay with a saved card, and read texts and files on your phone. Anything risky waits for your OK.

What bots can do:

- **Split work.** One message for several bots goes to all of them at once, and reads run in parallel.
- **Long jobs.** A live checklist (`update_plan`), a nudge when a bot keeps repeating itself, and a check of the confirmation page or Sent folder before a bot says it's done.
- **Ask you to choose.** When a wrong guess would cost money or can't be undone, a bot shows the choices as buttons (and as notification actions on Android).
- **Browse properly.** Find text on long pages, scroll, wait for spinners, handle more than one tab and JS dialogs, save downloads under the reply, upload your files to forms, type into autocomplete pickers, and look at a screenshot when the model can see pictures.
- **Read the web better.** Main content only, PDFs, JSON, reading past the cut-off, and news search with dates.
- **Mail and calendar.** Threads, attachments (saved, with their text), forwarding, folders and moving mail; free slots, answering invites, and repeating events.
- **Google Workspace** (Drive, Docs and Sheets in one skill). Find, read, save, copy, move and rename files, and move them to the trash (always asks first), and see how much storage is used and left. Write a plan or notes straight into a Google Doc, make, read and fill in Google Sheets, and make public links (always asks first). It works through Google's Drive MCP server: in Google Cloud, enable the Drive, Drive MCP, Docs and Sheets APIs, add the `drive` scope, and select "Use this client for an AI-powered agent" on the OAuth client, then connect Google in Settings → Connections.
- **Tasks.** Change, pause, resume, run now and see past runs; **watch tasks** that keep checking and tell you only when something comes true or changes; mid-run notifications, with urgent ones breaking through.
- **Remember and find.** Edit saved facts, recall older ones, and search every past chat, including what tools found.
- **Suggestions.** The home page guesses what you'll ask next from what you've asked before, at that time of day. Your default model makes the guesses, at most every six hours and only after new asks; until it has, your own frequent asks show. Incognito jobs are never read, and deleting a job, a skill or a remembered fact clears the guesses, and new ones follow a few minutes later.
- **Change Gork by asking.** "Refresh the Claude model list", "make it dark", "turn off the Mail skill", "delete that job". Deleting, disconnecting an account, installing a CLI, changing Gork itself or giving a skill more freedom asks you first. Passwords, keys and cards are only typed in Settings, never in a chat.
- **See pictures** you attach (drop files anywhere on a chat), when the model supports images (Settings → Agent CLIs → Pictures).

## Parts

| | |
|---|---|
| `server/` | The server: Bun + SQLite. Everything Gork does lives here, and it serves the web page. |
| `web/` | The web page (Vue + Tailwind), light and dark, for computers and phones. |
| `android/` | Android app (Kotlin + Compose): chat, widgets, notifications, phone tools. |

## Install

**The server**, always on. Run the same command again to update.

On Linux (a systemd service that runs as you; adding it needs root):

```sh
curl -fsSL https://raw.githubusercontent.com/manosriram/gork/main/install.sh | sudo sh
```

On a Mac (a launchd service, for your user):

```sh
curl -fsSL https://raw.githubusercontent.com/manosriram/gork/main/install.sh | sh
```

Everything is in `~/.gork`: the program in `~/.gork/server`, and your chats, files, settings and Gork's browser profile. An older Linux install, with its data in `/var/lib/gork`, is copied there on the first update; the old copy stays until you delete it. Gork is one file, with its web page inside; the script puts it in place and adds the service if there isn't one. Releases have it for 64-bit Intel and AMD Linux (`gork.tar.gz`); on a Mac or an ARM box the script builds it there, which takes a few minutes. Bots browse with Chrome, Chromium or Brave, if one is installed.

**Open it** at `http://localhost:7777` on the server. With [Tailscale](https://tailscale.com) on, your other devices reach it at `http://<server>:7777`; only devices of your own Tailscale account get in. For HTTPS (browser notifications need it), put `tailscale serve` in front. If you give Gork a name of your own, add it to `GORK_HOSTS`.

**Set up an agent CLI** under Settings → Agent CLIs: the page shows which ones are there, signed in and answering, installs a missing one, and gives you the command to sign in.

**Android.** Install `gork.apk` from the [latest release](https://github.com/manosriram/gork/releases/latest) and type the address shown in Settings → Connections → Android phone.

## Claude Code, Antigravity and OpenCode

Every reply runs on an agent CLI installed on the server, the way [T3 Code](https://github.com/pingdotgg/t3code) runs them. They keep Gork's tools: the server serves them to the CLI over MCP on a loopback-only address, so mail, calendar, browser, memory and approvals work the same on each. You need at least one.

| CLI | Signing in | Models | How the server talks to it |
|---|---|---|---|
| [Claude Code](https://docs.claude.com/en/docs/claude-code) | `claude auth login` | `claude-code:opus`, `claude-code:sonnet`, `claude-code:haiku` and more | `claude` in stream-json mode |
| Antigravity | `agy login --no-browser` | `agy:<model>`, as `agy models` lists them | `agy acp` (Agent Client Protocol) |
| [OpenCode](https://opencode.ai) (2.0 or newer) | Your OpenCode Go key, in Settings | Your OpenCode Go models | `opencode serve` (HTTP) |

- **Installing.** Settings → Agent CLIs has an Install button for each: it runs the maker's own script as the server's user and shows its output. Settings gives the exact sign-in command, with the right user in it.
- **Picking one.** Choose the default under "New jobs run on", or a skill's own on its page. Claude Code and Antigravity use your subscription, not an API key.
- **Incognito** jobs always run on OpenCode Go, and OpenCode's session is deleted with them.
- **Restarts.** A job that was waiting for your yes when the server restarted says so, with a button to try again. A question can still be answered. Interrupted watch checks run again automatically; other interrupted repeats are marked failed so you can run them again if needed.
- **Tool readiness.** Before prompting OpenCode, Gork waits for its MCP tools to connect (and rejects replies that leak raw tool-call markup instead of running tools).
- **The CLI's own tools** (files, shell, web) are off. Turn on *Its own tools* on a skill's page to allow them: each use asks you first unless the skill is in Auto mode, and scheduled runs never get them.
- **Where.** The service runs as you, and uses the CLIs you installed and signed in to. The server looks on `PATH`, then in `~/.local/bin`, `~/.<cli>/bin`, `/opt/homebrew/bin` and `/usr/local/bin`; `GORK_OPENCODE_PATH`, `GORK_CLAUDE_PATH` and `GORK_AGY_PATH` point at one elsewhere. Each chat gets a working folder under `~/.gork/agents/`.

## Run from source

Needs [Bun](https://bun.sh).

```sh
(cd server && bun install)   # once
make run        # build the web page and start the server, on http://localhost:7777
make daemon     # the server alone, restarted on changes; `cd web && bun run dev` beside it reloads the page live
make apk        # signed Android APK at android/build/gork.apk
make build      # Gork as one file with its web page inside, at server/dist/gork
make deploy     # run that file on the homelab as a systemd service
make test       # the server's and the web page's tests
make evals      # behaviour evals against the live model (MODEL=gpt-6-luna), report in server/bench/results/
```

Then sign in to an agent CLI, or add an OpenCode Go key, in Settings → Agent CLIs.
