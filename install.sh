#!/bin/sh
# Installs or updates Gork, the server with its web page, and keeps it running:
#   curl -fsSL https://raw.githubusercontent.com/manosriram/gork/main/install.sh | sh
# Linux: a systemd service called gork, with its own user; code in /opt/gork, data in /var/lib/gork (the same as `make deploy`).
# macOS: a launchd agent for you; code in ~/.gork/server, data in ~/.gork.
# Gork is one file. A service that's already there keeps its settings, and is restarted on the new version.
# GORK_VERSION=0.14.4 picks a version (default: the latest release); GORK_PORT=7790 a port for a new service (default: 7777).
set -eu

say() { printf '%s\n' "$*"; }
die() { printf 'gork: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "needs $1. Install it and run this again."; }
answers() { curl -fs -m 3 "http://127.0.0.1:$1/api/health" >/dev/null 2>&1; }

# Gork, one file with everything in it, as $1/gork. The new one is complete before it replaces the old one.
get_gork() {
  mkdir -p "$1"
  if [ "$(uname -s) $(uname -m)" = "Linux x86_64" ]; then
    say "Downloading Gork $version..."
    curl -fsSL "https://github.com/$repo/releases/download/v$version/gork.tar.gz" -o "$tmp/gork.tar.gz" ||
      die "couldn't download version $version. Versions before 0.15 have their own installer: https://raw.githubusercontent.com/$repo/v$version/install.sh"
    tar -xzOf "$tmp/gork.tar.gz" gork > "$1/gork.new"
  else
    build_gork
    cp "$tmp/gork" "$1/gork.new"
  fi
  chmod 755 "$1/gork.new"
  mv -f "$1/gork.new" "$1/gork"
}

# Releases have it for 64-bit Intel and AMD Linux. Anywhere else it's built here, with a Bun that's gone afterwards.
build_gork() {
  need unzip; need bash
  say "Building Gork $version for this computer. It takes a few minutes..."
  curl -fsSL "https://github.com/$repo/archive/refs/tags/v$version.tar.gz" -o "$tmp/src.tar.gz" || die "couldn't download version $version"
  mkdir "$tmp/x" && tar -xzf "$tmp/src.tar.gz" -C "$tmp/x" --strip-components 1
  [ -f "$tmp/x/server/build.ts" ] || die "versions before 0.15 have their own installer: https://raw.githubusercontent.com/$repo/v$version/install.sh"
  curl -fsSL https://bun.sh/install -o "$tmp/bun.sh"
  env -u SHELL BUN_INSTALL="$tmp/bun" bash "$tmp/bun.sh" >/dev/null # SHELL is unset so it leaves your shell's startup files alone
  export BUN_INSTALL_CACHE_DIR="$tmp/cache"
  bun=$tmp/bun/bin/bun
  (cd "$tmp/x/web" && "$bun" install --silent --frozen-lockfile && "$bun" --bun x vite build >/dev/null)
  (cd "$tmp/x/server" && "$bun" install --silent --production --frozen-lockfile && "$bun" build.ts "" "$tmp/gork" >/dev/null)
}

# What versions before 0.15 left in $1: the source they ran from.
tidy() { (cd "$1" && rm -rf src node_modules web package.json bun.lock VERSION BUILD); }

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
  get_gork /opt/gork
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
ExecStart=/opt/gork/gork
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
  else
    sed -i 's|^ExecStart=.*/opt/gork/src/main\.ts$|ExecStart=/opt/gork/gork|' $unit # from before 0.15
  fi
  systemctl daemon-reload
  systemctl enable -q gork
  systemctl restart gork
  wait_for "$port" "journalctl -u gork"
  if systemctl cat gork | grep -q "^ExecStart=.*/src/main"; then
    say "But your gork service still starts the old version's source. Change its ExecStart to /opt/gork/gork and restart it."
  else
    tidy /opt/gork
  fi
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
  get_gork "$HOME/.gork/server"
  if [ -e "$plist" ]; then
    # From before 0.15 it runs the source: point it at the binary, and have launchd read it again.
    case $(plutil -extract ProgramArguments json -o - "$plist") in *main.ts*)
      plutil -replace ProgramArguments -json "[\"$HOME/.gork/server/gork\"]" "$plist"
      launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
      i=0; while launchctl print "gui/$(id -u)/$label" >/dev/null 2>&1 && [ $i -lt 30 ]; do i=$((i + 1)); sleep 1; done ;;
    esac
  fi
  [ -e "$plist" ] || cat > "$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array><string>$HOME/.gork/server/gork</string></array>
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
  tidy "$HOME/.gork/server"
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
