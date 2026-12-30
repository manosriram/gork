#!/bin/sh
# Installs or updates Gork, the server with its web page, and keeps it running:
#   curl -fsSL https://raw.githubusercontent.com/manosriram/gork/main/install.sh | sh
# Everything is in ~/.gork: the program in ~/.gork/server, and your data.
# Linux: a systemd service called gork that runs as you (GORK_USER picks another account). An older install's data is copied over.
# macOS: a launchd agent for you.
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
  if [ -n "${GORK_FILE:-}" ]; then
    cp "$GORK_FILE" "$1/gork.new" # one you built (make deploy)
  elif [ "$(uname -s) $(uname -m)" = "Linux x86_64" ]; then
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

up() { i=0; until answers "$1"; do i=$((i + 1)); [ $i -lt 90 ] || return 1; sleep 1; done; }
wait_for() {
  up "$1" || die "Gork didn't start. Its log: $2"
  say "Gork $version is running. Open http://localhost:$1 on this computer."
  command -v tailscale >/dev/null 2>&1 || [ -d /Applications/Tailscale.app ] || say "Install Tailscale to reach it from your phone and other computers."
  say "Log: $2"
}

linux() {
  [ "$(id -u)" = 0 ] || die "run it with sudo: curl -fsSL https://raw.githubusercontent.com/$repo/main/install.sh | sudo sh"
  [ -d /run/systemd/system ] || die "needs systemd"
  unit=/etc/systemd/system/gork.service
  me=${GORK_USER:-${SUDO_USER:-root}} old='' data=''
  if [ -e $unit ]; then
    port=$(setting GORK_PORT); port=${port:-7777}
    case $(sed -n 's/^ExecStart=//p' $unit) in
      */.gork/server/gork*) me=$(systemctl show gork -p User --value); me=${me:-root} ;; # it stays with its account
      "/usr/local/bin/bun /opt/gork/src/main.ts" | /opt/gork/gork) old=1 data=$(setting GORK_DATA) ;;
      *) die "your gork service has a start command of its own. Move $unit away and run this again." ;;
    esac
  else
    answers "$port" && die "something already answers on port $port. Set GORK_PORT to another one."
  fi
  home=$(getent passwd "$me" | cut -d: -f6)
  [ -n "$home" ] && [ -d "$home" ] || die "there's no account $me with a home folder here. Set GORK_USER to yours."
  dir=$home/.gork
  # An older install's data, in the gork account's folder. It's copied, so the old one is there to go back to.
  [ "$data" != "$dir" ] && [ -e "$data/gork.db" ] || data=''
  if [ -n "$data" ]; then
    [ ! -e "$dir/gork.db" ] || die "both $data and $dir have Gork data. Move the one you don't want away and run this again."
    [ $(($(du -sk "$data" | cut -f1) + 300000)) -lt "$(df -Pk "$home" | awk 'NR == 2 { print $4 }')" ] || die "there isn't room in $home to copy Gork's data from $data"
  fi
  mkdir -p "$dir"
  chmod 700 "$dir"
  get_gork "$dir/server"
  [ -z "$data" ] || copy_data
  chown -R "$me:$(id -gn "$me")" "$dir"
  if [ -n "$old" ]; then
    cp -p $unit "$tmp/unit"
    sed -i -e '/^#.*\/var\/lib\/gork/d' -e '/^User=/d' -e "s|^\[Service\]\$|&\nUser=$me|" -e '/^Environment=/s/ *GORK_DATA=[^ ]*//' -e 's/^Environment= */Environment=/' -e '/^Environment=$/d' \
      -e 's|^WorkingDirectory=.*|WorkingDirectory=~|' -e "s|^ExecStart=.*|ExecStart=$start|" $unit
  elif [ ! -e $unit ]; then
    cat > $unit <<EOF
[Unit]
Description=Gork
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
User=$me
Environment=GORK_PORT=$port${GORK_BROWSER_LOCALE:+ GORK_BROWSER_LOCALE=$GORK_BROWSER_LOCALE}
WorkingDirectory=~
ExecStart=$start
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
  fi
  systemctl daemon-reload
  systemctl enable -q gork
  systemctl restart gork
  if [ -n "$old" ] && ! up "$port"; then
    systemctl stop gork
    cp -p "$tmp/unit" $unit
    [ -z "$data" ] || rm -f "$dir"/gork.db*
    systemctl daemon-reload
    systemctl start gork
    die "the new version didn't start, so the old one is back. Its log: journalctl -u gork"
  fi
  wait_for "$port" "journalctl -u gork"
  say "It runs as $me, with everything in $dir."
  [ -n "$old" ] || return 0
  (cd /opt/gork && rm -rf gork src node_modules web package.json bun.lock VERSION BUILD) && rmdir /opt/gork 2>/dev/null || true
  say "Agent CLIs must be signed in as $me: see Settings, Agent CLIs."
  [ -z "$data" ] || say "The old copy of your data is still in $data. Delete it when you've checked the new one."
}

# Started through a shell, which systemd may run where it may not run a program in a home folder (SELinux).
start="/bin/sh -c 'exec \"\$\$HOME/.gork/server/gork\"'"
setting() { systemctl show gork -p Environment --value | tr ' ' '\n' | sed -n "s/^$1=//p"; }

# $data into $dir, with Gork stopped. The database goes last: without it the copy isn't done, and is made again next time.
copy_data() {
  say "Copying your data to $dir..."
  new=$dir/.copying
  rm -rf "$new" && mkdir "$new"
  systemctl stop gork
  if ! cp -a "$data"/* "$new/"; then
    rm -rf "$new"
    systemctl start gork
    die "couldn't copy $data. Nothing was changed."
  fi
  rm -f "$new"/chrome/Singleton* # the old browser's locks
  for f in "$new"/* "$new"/gork.db; do
    n=$dir/${f##*/}
    [ -e "$f" ] || continue
    case $f in */gork.db) [ "$(ls "$new")" = gork.db ] || continue ;; esac
    [ ! -e "$n" ] || { rm -rf "$n.before" && mv "$n" "$n.before"; }
    mv "$f" "$n"
  done
  rmdir "$new"
}

mac() {
  [ "$(id -u)" != 0 ] || die "run it as yourself, without sudo"
  label=app.gork log=$HOME/.gork/gork.log
  # Installed before 0.15: that agent keeps its name, and its log in ~/Library/Logs.
  old=app.gork.gorkd
  [ ! -e "$HOME/Library/LaunchAgents/$old.plist" ] || { label=$old; log=$HOME/Library/Logs/gorkd.log; }
  plist=$HOME/Library/LaunchAgents/$label.plist
  if [ -e "$plist" ]; then
    port=$(plutil -extract EnvironmentVariables.GORK_PORT raw "$plist")
  else
    # The old Mac app's own server may have the port: this one takes over from it below.
    launchctl print "gui/$(id -u)/app.gork.server" >/dev/null 2>&1 || ! answers "$port" || die "something already answers on port $port. Stop it and run this again."
  fi
  mkdir -p "$HOME/.gork" "$HOME/Library/LaunchAgents"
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
  (cd "$HOME/.gork/server" && rm -rf src node_modules web package.json bun.lock VERSION BUILD) # what versions before 0.15 ran from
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
