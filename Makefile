GORK_PORT ?= 7777
export GORK_PORT

# One version for the server and the Android app; bump VERSION to release. The build number is the commit count.
VERSION := $(shell cat VERSION)
BUILD := $(shell git rev-list --count HEAD)

.PHONY: all run daemon web test evals build apk phone s25 s25-via-lab deploy clean release

# The server and its web page, on http://localhost:7777. Ctrl-C stops it.
run: web
	cd server && bun install --silent && exec bun src/main.ts

# The server alone, restarted when its code changes. For the page with live reload: `cd web && bun run dev` beside it.
daemon:
	cd server && bun --watch src/main.ts

# The web page, built into web/dist, where the server serves it from.
web:
	cd web && bun install --silent --frozen-lockfile && bun run build

test:
	cd server && bun test
	cd web && bun test src

# Behaviour evals against the live model, on a throwaway copy of ~/.gork/gork.db (approvals answered no).
# Report: server/bench/results/evals-<model>.md. `make evals MODEL=… ONLY=hi,math`
MODEL ?= gpt-6-luna
evals:
	cd server && bun bench/run.ts evals-$(MODEL) --model $(MODEL) $(if $(ONLY),--only $(ONLY),)

# Build output only: never node_modules, the databases or the Android signing key in ~/.gork.
clean:
	rm -rf web/dist server/dist android/build android/app/build android/.gradle

build: web
	cd server && bun run build

# Android app: a signed, minified release APK at android/build/gork.apk (send it to the phone with Taildrop).
KEY := $(HOME)/.gork/android-release.jks
KEYPROPS := $(HOME)/.gork/android-release.properties
apk: $(KEYPROPS)
	cd android && ./gradlew -q assembleRelease
	mkdir -p android/build && cp android/app/build/outputs/apk/release/app-release.apk android/build/gork.apk
	@echo "android/build/gork.apk"

# One-time release key, kept out of the repo. Back it up: updates must be signed with the same key.
$(KEYPROPS):
	mkdir -p $(HOME)/.gork
	umask 077; pw=$$(openssl rand -hex 24); \
	keytool -genkeypair -keystore $(KEY) -storepass $$pw -keypass $$pw -alias gork -keyalg RSA -keysize 4096 -validity 36500 -dname "CN=Gork" >/dev/null 2>&1 && \
	printf 'storeFile=%s\npassword=%s\n' "$(KEY)" "$$pw" > $(KEYPROPS)

phone: apk
	$(HOME)/Library/Android/sdk/platform-tools/adb install -r android/build/gork.apk

# Build the release APK and Taildrop it to the phone as gork.apk. The Homebrew CLI, not the Mac app's: its sandbox can't read the file.
TAILSCALE ?= /opt/homebrew/bin/tailscale
S25 ?= manos-s25-ultra
s25: apk
	$(TAILSCALE) file cp android/build/gork.apk $(S25):
	@echo "Sent gork.apk to $(S25)"

# Same, but built on the homelab and Taildropped from there, so this Mac needs no JDK or Android SDK.
# The first run installs both there. The signing key stays in ~/.gork here: it's on the homelab only while the build runs.
s25-via-lab: $(KEYPROPS)
	ssh $(HOST) 'set -e; command -v javac >/dev/null || (apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openjdk-21-jdk-headless unzip >/dev/null); \
	  [ -d /opt/android-sdk/licenses ] || (cd $$(mktemp -d) && curl -fsSLo t.zip https://dl.google.com/android/repository/commandlinetools-linux-17093898_latest.zip && unzip -q t.zip && \
	  cmdline-tools/bin/sdkmanager --sdk_root=/opt/android-sdk platforms/android-37.2 build-tools/36.0.0 >/dev/null 2>&1 </dev/null; rm -rf "$$PWD")'
	rsync -a --no-o --no-g --delete --exclude /android/build --exclude /android/app/build --exclude .gradle --exclude .kotlin --exclude local.properties .git android VERSION $(HOST):gork-android/
	tar --no-xattrs --no-mac-metadata -C $(HOME)/.gork -cf - android-release.jks android-release.properties | ssh $(HOST) 'set -e; \
	  trap "rm -f ~/.gork/android-release.jks ~/.gork/android-release.properties" EXIT; \
	  umask 077; mkdir -p ~/.gork; tar -C ~/.gork --no-same-owner -xf -; sed -i "s|^storeFile=.*|storeFile=$$HOME/.gork/android-release.jks|" ~/.gork/android-release.properties; \
	  cd gork-android/android; ANDROID_HOME=/opt/android-sdk ./gradlew -q --no-daemon assembleRelease; \
	  cp app/build/outputs/apk/release/app-release.apk gork.apk; tailscale file cp gork.apk $(S25):'
	@echo "Sent gork.apk to $(S25)"

# Gork on the homelab as the `gork` systemd service (its own user, code in /opt/gork, data in /var/lib/gork). Needs root over ssh.
# The gork user gets passwordless root (sudoers.d/gork), so bots can manage the box; Auto mode runs sudo without asking.
# ponytail: runs the source with bun, not `bun build --compile`: playwright-core can't be bundled into a binary.
# Gork listens on 7790 there: agenthq already has 7777, and 7778 is taken.
HOST ?= homelab
deploy: web
	ssh $(HOST) 'command -v bun >/dev/null || (curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash >/dev/null)'
	rsync -a --delete --exclude '*.test.ts' server/src server/package.json server/bun.lock VERSION $(HOST):/opt/gork/
	rsync -a --delete web/dist/ $(HOST):/opt/gork/web/
	echo $(BUILD) | ssh $(HOST) 'cat > /opt/gork/BUILD'
	scp -q deploy/gork.service $(HOST):/etc/systemd/system/gork.service
	ssh $(HOST) 'set -e; cd /opt/gork && bun install --silent --production --frozen-lockfile; \
	  id gork >/dev/null 2>&1 || useradd --system --home-dir /var/lib/gork --create-home --shell /usr/sbin/nologin gork; \
	  echo "gork ALL=(ALL) NOPASSWD: ALL" > /etc/sudoers.d/gork.new && chmod 440 /etc/sudoers.d/gork.new && visudo -cqf /etc/sudoers.d/gork.new && mv /etc/sudoers.d/gork.new /etc/sudoers.d/gork; \
	  command -v chromium >/dev/null || (apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq chromium >/dev/null); \
	  for c in vips gs img2pdf ffmpeg qrencode zbarimg yt-dlp python3; do command -v $$c >/dev/null || missing=1; done; \
	  [ -z "$$missing" ] || (apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq libvips-tools ghostscript img2pdf ffmpeg qrencode zbar-tools yt-dlp python3 >/dev/null); \
	  systemctl daemon-reload; systemctl enable -q gork; systemctl restart gork; \
	  for i in $$(seq 30); do curl -sf localhost:7790/api/health >/dev/null && break; sleep 1; done; \
	  systemctl is-active gork; journalctl -u gork -n 2 --no-pager -o cat'

# Release HEAD as v<VERSION>; bump VERSION first. The tag has CI build gork.apk and the web page and publish the release.
release:
	@[ -z "$$(git status --porcelain)" ] || { echo "Commit or stash your changes first:"; git status --short; exit 1; }
	@git fetch -q --tags origin
	@! git rev-parse -q --verify refs/tags/v$(VERSION) >/dev/null || { echo "v$(VERSION) is already tagged: bump VERSION first"; exit 1; }
	$(MAKE) test web
	git tag -a v$(VERSION) -m "Gork $(VERSION)"
	git push origin v$(VERSION)

# Ship everywhere: the homelab's server with its web page, and the APK to the S25.
all: deploy s25
