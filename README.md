<p align="center">
  <img src="assets/logo.png" width="128" alt="Gork">
</p>
<h1 align="center">Gork</h1>
<p align="center">A personal assistant with skills you can teach it. Runs on your own machines, over your tailnet.</p>

<p align="center">

https://github.com/user-attachments/assets/400d56aa-626f-43df-8c41-4e6f4d88b227

Gork plans a live weather-aware Tokyo trip, drafts and saves a new Packing skill with approval, opens Incognito mode, and toggles light and dark themes
  
---

You talk to **Gork**. It picks the skill for each request (Mail, Homelab, Concierge, Android, or your own), or you choose one with `@`. Each skill has its own instructions, tools, model and limits. In the code and the Android app a skill is still called a bot.

Bots can read and send email, check your calendar, work with files in Google Drive, browse and book, run commands on your machines, pay with a saved card, and read texts and files on your phone. Anything risky waits for your OK.

What bots can do:

- **Split work.** One message for several bots goes to all of them at once, and reads run in parallel.
- **Long jobs.** A live checklist (`update_plan`), a nudge when a bot keeps repeating itself, and a check of the confirmation page or Sent folder before a bot says it's done.
- **Ask you to choose.** When a wrong guess would cost money or can't be undone, a bot shows the choices as buttons (and as notification actions on Android).
- **Browse properly.** Find text on long pages, scroll, wait for spinners, handle more than one tab and JS dialogs, save downloads under the reply, upload your files to forms, type into autocomplete pickers, and look at a screenshot when the model can see pictures.
- **Read the web better.** Main content only, PDFs, JSON, reading past the cut-off, and news search with dates.
- **Mail and calendar.** Threads, attachments (saved, with their text), forwarding, folders and moving mail; free slots, answering invites, and repeating events.
- **Google Workspace** (Drive, Docs and Sheets in one skill). Find, read, save, copy, move and rename files, and move them to the trash (always asks first), and see how much storage is used and left. Write a plan or notes straight into a Google Doc, make, read and fill in Google Sheets, and make public links (always asks first). It works through Google's Drive MCP server: in Google Cloud, enable the Drive, Drive MCP, Docs and Sheets APIs, add the `drive` scope, and select "Use this client for an AI-powered agent" on the OAuth client, then click Connect Google.
- **Repeats.** Say what should happen and when; change, pause, resume, run now and see past runs; **watch tasks** that keep checking and tell you only when something comes true or changes; mid-run notifications, with urgent ones breaking through.
- **Remember and find.** Edit saved facts, recall older ones, and search every past chat, including what tools found.
- **See pictures** you attach, when the model supports images (Settings → AI model → Pictures).

## Parts

| | |
|---|---|
| `gorkd/` | The daemon: Bun + SQLite. All the agent logic lives here. |
| `ui/` | macOS app (SwiftUI). |
| `android/` | Android app (Kotlin + Compose): chat, widgets, notifications, phone tools. |

## Install

**Mac app.** Download `Gork.dmg` from the [latest release](https://github.com/manosriram/gork/releases/latest) (Apple silicon), open it and drag Gork to Applications. Its server, gorkd, is built in and keeps running when you quit the app; after restarting the Mac, open Gork to start it again. With [Tailscale](https://tailscale.com) on, your phone reaches it at the address in Settings → Remote access, where you can also point the app at another computer. The app isn't notarized: the first time, allow it in System Settings → Privacy & Security.

**Only the server**, always on. Run the same command again to update.

On a Mac (a launchd service, for your user):

```sh
curl -fsSL https://raw.githubusercontent.com/manosriram/gork/main/install.sh | sh
```

On Linux (a systemd service, so it needs root):

```sh
curl -fsSL https://raw.githubusercontent.com/manosriram/gork/main/install.sh | sudo sh
```

It installs Bun and gorkd, and adds the service if there isn't one. Bots browse with Chrome, Chromium or Brave, if one is installed.

**Android.** Install `gork.apk` from the same release and enter the server's Tailscale address.

## Claude Code, Antigravity and OpenCode

Gork can think with the agent CLIs installed on the server, the way [T3 Code](https://github.com/pingdotgg/t3code) runs them. They keep Gork's tools: gorkd serves them to the CLI over MCP on a loopback-only address, so mail, calendar, browser, memory and approvals work the same.

| CLI | Install on the server | Models | How gorkd talks to it |
|---|---|---|---|
| [OpenCode](https://opencode.ai) | `curl -fsSL https://opencode.ai/install \| bash` (2.0 or newer) | Your OpenCode Go models, as before | `opencode serve` (HTTP), with your OpenCode Go key |
| [Claude Code](https://docs.claude.com/en/docs/claude-code) | `curl -fsSL https://claude.ai/install.sh \| bash`, then run `claude` once to sign in | `claude-code:opus`, `claude-code:sonnet`, `claude-code:haiku` | `claude` in stream-json mode |
| Antigravity | its `agy` CLI, signed in | `agy:<model>`, as `agy models` lists them | `agy acp` (Agent Client Protocol) |

- **Picking one.** Ready CLIs show under Settings → AI model, and their models are in every model list (the default, or one skill's own). A skill on Claude Code or Antigravity uses your subscription there, not an API key.
- **OpenCode Go** models run on `opencode serve` once OpenCode is installed; turn that off under Settings → AI model to have gorkd call OpenCode Go's API itself, as it did before. Incognito chats always do, so no CLI keeps a copy of them.
- **The CLI's own tools** (files, shell, web) are off. Turn on *Its own tools* on a skill's page to allow them: each use asks you first unless the skill is in Auto mode, and scheduled runs never get them.
- **Where.** The service runs as its own user, and the CLIs must be installed and signed in as that user: on Linux that's `gork` (`sudo -u gork -H bash`, home `/var/lib/gork`); on a Mac, you. gorkd looks on `PATH`, then in `~/.local/bin`, `~/.<cli>/bin`, `/opt/homebrew/bin` and `/usr/local/bin`; `GORK_OPENCODE_PATH`, `GORK_CLAUDE_PATH` and `GORK_AGY_PATH` point at one elsewhere. Each chat gets a working folder under `<data>/agents/`.

## Run from source

Needs [Bun](https://bun.sh), and Xcode for the Mac app.

```sh
(cd gorkd && bun install)   # once
make run        # build the Mac app, start gorkd, open the app
make install    # put Gork.app in /Applications
make apk        # signed Android APK at android/build/gork.apk
make deploy     # run gorkd on the homelab as a systemd service
make test       # gorkd tests
make evals      # behaviour evals against the live model (MODEL=gpt-6-luna), report in gorkd/bench/results/
```

Add a model API key (OpenCode Go) in Settings → AI model on first launch.
