#!/bin/sh
# Installs or updates Gork, the server with its web page, and keeps it running:
#   curl -fsSL https://raw.githubusercontent.com/manosriram/gork/main/install.sh | sh
# Linux: a systemd service called gork, with its own user; code in /opt/gork, data in /var/lib/gork (the same as `make deploy`).
# macOS: a launchd agent for you; code in ~/.gork/server, data in ~/.gork.
# A service that's already there is kept as it is, and restarted on the new version.
# GORK_VERSION=0.14.4 picks a version (default: the latest release); GORK_PORT=7790 a port for a new service (default: 7777).
set -eu

say() { printf '%s\n' "$*"; }
die() { printf 'gork: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "needs $1. Install it and run this again."; }
answers() { curl -fs -m 3 "http://127.0.0.1:$1/api/health" >/dev/null 2>&1; }

# Bun in $1/bin, unless it's there. SHELL is unset so its installer leaves your shell's startup files alone.
get_bun() {
  [ -x "$1/bin/bun" ] && return
  need unzip; need bash
  say "Installing Bun..."
  curl -fsSL https://bun.sh/install -o "$tmp/bun.sh"
  env -u SHELL BUN_INSTALL="$1" bash "$tmp/bun.sh" >/dev/null
}

# Gork's code into $1, with the Bun at $2. The new copy is complete before it replaces the old one.
get_gork() {
  say "Downloading Gork $version..."
  curl -fsSL "https://github.com/$repo/archive/refs/tags/v$version.tar.gz" -o "$tmp/gork.tar.gz" || die "couldn't download version $version"
  mkdir "$tmp/x" && tar -xzf "$tmp/gork.tar.gz" -C "$tmp/x" --strip-components 1
  rm -rf "$1.new" && mkdir -p "$1.new"
  code=$tmp/x/server; [ -d "$code" ] || code=$tmp/x/gorkd # its name before 0.15
  cp -R "$code/src" "$code/package.json" "$code/bun.lock" "$tmp/x/VERSION" "$1.new/"
  # The web page comes built with the release; versions from before it existed have none.
  if curl -fsSL "https://github.com/$repo/releases/download/v$version/gork-web.tar.gz" -o "$tmp/web.tar.gz" 2>/dev/null; then
    mkdir "$1.new/web" && tar -xzf "$tmp/web.tar.gz" -C "$1.new/web"
  elif [ -d "$tmp/x/web" ]; then
    die "couldn't download version $version's web page. Try again in a few minutes."
  fi
  (cd "$1.new" && "$2" install --silent --production --frozen-lockfile)
  rm -rf "$1" && mv "$1.new" "$1"
}

wait_for() {
  i=0
  until answers "$1"; do
    i=$((i + 1)); [ $i -lt 90 ] || die "Gork didn't start. Its log: $2"
    sleep 1
  done
  say "Gork $version is running. Open http://localhost:$1 on this computer."
  command -v tailscale >/dev/null 2>&1 || [ -d /Applications/Tailscale.app ] || say "Install Tailscale to reach it from your phone and other computers."
  say "Log: $2"
}

linux() {
  [ "$(id -u)" = 0 ] || die "run it as root: curl -fsSL https://raw.githubusercontent.com/$repo/main/install.sh | sudo sh"
  [ -d /run/systemd/system ] || die "needs systemd"
  unit=/etc/systemd/system/gork.service
  if [ -e $unit ]; then
    port=$(systemctl show gork -p Environment --value | tr ' ' '\n' | sed -n 's/^GORK_PORT=//p'); port=${port:-7777}
  else
    answers "$port" && die "something already answers on port $port. Set GORK_PORT to another one."
  fi
  get_bun /usr/local
  get_gork /opt/gork /usr/local/bin/bun
  id gork >/dev/null 2>&1 || useradd --system --home-dir /var/lib/gork --create-home --shell /usr/sbin/nologin gork
  if [ ! -e $unit ]; then
    cat > $unit <<EOF
[Unit]
Description=Gork daemon
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
User=gork
Environment=GORK_DATA=/var/lib/gork GORK_PORT=$port
WorkingDirectory=/var/lib/gork
ExecStart=/usr/local/bin/bun /opt/gork/src/main.ts
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
  fi
  systemctl enable -q gork
  systemctl restart gork
  wait_for "$port" "journalctl -u gork"
}

mac() {
  [ "$(id -u)" != 0 ] || die "run it as yourself, without sudo"
  label=app.gork log=$HOME/Library/Logs/gork.log
  # Installed before 0.15: that agent keeps its name and log.
  old=app.gork.gorkd
  [ ! -e "$HOME/Library/LaunchAgents/$old.plist" ] || { label=$old; log=$HOME/Library/Logs/gorkd.log; }
  plist=$HOME/Library/LaunchAgents/$label.plist
  if [ -e "$plist" ]; then
    port=$(plutil -extract EnvironmentVariables.GORK_PORT raw "$plist")
  else
    # The old Mac app's own server may have the port: this one takes over from it below.
    launchctl print "gui/$(id -u)/app.gork.server" >/dev/null 2>&1 || ! answers "$port" || die "something already answers on port $port. Stop it and run this again."
  fi
  mkdir -p "$HOME/.gork" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
  get_bun "$HOME/.gork/bun"
  get_gork "$HOME/.gork/server" "$HOME/.gork/bun/bin/bun"
  [ -e "$plist" ] || cat > "$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array><string>$HOME/.gork/bun/bin/bun</string><string>$HOME/.gork/server/src/main.ts</string></array>
  <key>EnvironmentVariables</key><dict>
    <key>GORK_PORT</key><string>$port</string>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>WorkingDirectory</key><string>$HOME</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$log</string>
  <key>StandardErrorPath</key><string>$log</string>
</dict></plist>
EOF
  launchctl bootout "gui/$(id -u)/app.gork.server" 2>/dev/null || true # the app starts it no more, now that the plist is there
  launchctl print "gui/$(id -u)/$label" >/dev/null 2>&1 || launchctl bootstrap "gui/$(id -u)" "$plist"
  launchctl kickstart -k "gui/$(id -u)/$label"
  sleep 1
  wait_for "$port" "$log"
}

main() {
  repo=manosriram/gork
  port=${GORK_PORT:-7777}
  need curl; need tar
  version=${GORK_VERSION:-$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$repo/releases/latest" | sed 's|.*/tag/||')}
  version=${version#v}
  case $version in [0-9]*) ;; *) die "couldn't find the latest release" ;; esac
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  case $(uname -s) in Linux) linux ;; Darwin) mac ;; *) die "only Linux and macOS" ;; esac
}
main # last, so a download cut short runs nothing
