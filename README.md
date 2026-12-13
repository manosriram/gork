<p align="center">
  <img src="assets/logo.png" width="128" alt="Gork">
</p>
<h1 align="center">gork</h1>
<p align="center">A personal assistant with a team of bots. Runs on your own machines, over your tailnet.</p>

---

You talk to **Gork**. It hands each request to the bot that owns it (Mail, Homelab, Concierge, Android, or your own) and gives you a short summary.

Bots can read and send email, check your calendar, browse and book, run commands on your machines, pay with a saved card, and read texts and files on your phone. Anything risky waits for your OK.

## Parts

| | |
|---|---|
| `gorkd/` | The daemon: Bun + SQLite. All the agent logic lives here. |
| `ui/` | macOS app (SwiftUI). |
| `android/` | Android app (Kotlin + Compose): chat, widgets, notifications, phone tools. |

## Run

```sh
make run        # build the Mac app, start gorkd, open the app
make install    # put Gork.app in /Applications
make apk        # signed Android APK at android/build/gork.apk
make deploy     # run gorkd on the homelab as a systemd service
make test       # gorkd tests
```

Add a model API key (OpenCode Go) in Settings on first launch.
