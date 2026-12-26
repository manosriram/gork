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
- **Tasks.** Change, pause, resume, run now and see past runs; **watch tasks** that keep checking and tell you only when something comes true or changes; mid-run notifications, with urgent ones breaking through.
- **Remember and find.** Edit saved facts, recall older ones, and search every past chat, including what tools found.
- **See pictures** you attach, when the model supports images (Integrations → AI model → Pictures).

## Parts

| | |
|---|---|
| `gorkd/` | The daemon: Bun + SQLite. All the agent logic lives here. |
| `ui/` | macOS app (SwiftUI). |
| `android/` | Android app (Kotlin + Compose): chat, widgets, notifications, phone tools. |

## Install

**Mac app.** Download `Gork.dmg` from the [latest release](https://github.com/manosriram/gork/releases/latest) (Apple silicon), open it and drag Gork to Applications. Its server, gorkd, is built in and keeps running when you close the app to the menu bar (⌘Q). Quit Gork from its menu bar icon to stop both; after restarting the Mac, open Gork to start it again. With [Tailscale](https://tailscale.com) on, your phone reaches it at the address in Settings → Server, where you can also point the app at another computer. The app isn't notarized: the first time, allow it in System Settings → Privacy & Security.

**Only the server**, always on, on Linux (systemd) or a Mac (launchd):

```sh
curl -fsSL https://raw.githubusercontent.com/manosriram/gork/main/install.sh | sudo sh   # Linux
curl -fsSL https://raw.githubusercontent.com/manosriram/gork/main/install.sh | sh        # Mac
```

Run it again to update. It installs Bun and gorkd, and adds a service if there isn't one. Bots browse with Chrome, Chromium or Brave, if one is installed.

**Android.** Install `gork.apk` from the same release and enter the server's Tailscale address.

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

Add a model API key (OpenCode Go) in Integrations → AI model on first launch.
