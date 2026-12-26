GORK_PORT ?= 7777
export GORK_PORT

APP := ui/build/Gork.app
GORKD := $(APP)/Contents/Resources/gorkd
# One version for gorkd, the Mac app and the Android app; bump VERSION to release. The build number is the commit count.
VERSION := $(shell cat VERSION)
BUILD := $(shell git rev-list --count HEAD)

# The installed app's gorkd outlives the app: stop it, to free the port or to have the app start the new build's.
STOP_APP_GORKD = @launchctl bootout gui/$$(id -u)/app.gork.server 2>/dev/null || true

.PHONY: all run daemon ui app dmg install test evals build apk phone s25 s25-via-lab deploy clean release

# Build the app, start gorkd in the background, open the app. Quitting the app or pressing Ctrl-C stops gorkd too.
# (No `exec` for the app: the shell has to stay around to run the cleanup trap.)
run: app
	$(STOP_APP_GORKD)
	@(cd gorkd && exec bun src/main.ts) & pid=$$!; \
	trap 'kill $$pid 2>/dev/null; wait $$pid 2>/dev/null' EXIT; \
	trap 'exit 130' INT TERM HUP; \
	for i in $$(seq 50); do curl -sf localhost:$(GORK_PORT)/api/health >/dev/null && break; sleep 0.1; done; \
	$(APP)/Contents/MacOS/Gork

daemon:
	$(STOP_APP_GORKD)
	cd gorkd && bun --watch src/main.ts

ui: app
	$(STOP_APP_GORKD)
	$(APP)/Contents/MacOS/Gork

# Gork.app: the bundle gives the app its icon, name and (in M3) notifications. Signed ad hoc, for this Mac only.
app:
	cd ui && swift build $(if $(RELEASE),-c release,)
	rm -rf $(APP) && mkdir -p $(APP)/Contents/MacOS $(APP)/Contents/Resources
	cp ui/Info.plist $(APP)/Contents/
	mkdir -p $(APP)/Contents/Resources/Fonts && cp ui/Fonts/*.ttf $(APP)/Contents/Resources/Fonts/
	mkdir -p $(APP)/Contents/Resources/Avatars && cp ui/Resources/Avatars/*.png $(APP)/Contents/Resources/Avatars/
	plutil -insert CFBundleShortVersionString -string $(VERSION) $(APP)/Contents/Info.plist
	plutil -insert CFBundleVersion -string $(BUILD) $(APP)/Contents/Info.plist
	cp ui/.build/$(if $(RELEASE),release,debug)/Gork $(APP)/Contents/MacOS/
	@# gorkd rides along, as source with its own Bun: playwright-core can't be compiled into a binary. LocalServer.swift runs it.
	mkdir -p $(GORKD) && rsync -a --exclude '*.test.ts' gorkd/src gorkd/package.json gorkd/bun.lock VERSION $(GORKD)/ && echo $(BUILD) > $(GORKD)/BUILD
	cp "$$(realpath "$$(command -v bun)")" $(GORKD)/bun && cd $(GORKD) && ./bun install --silent --production --frozen-lockfile
	rm -rf ui/build/Gork.iconset && $(APP)/Contents/MacOS/Gork -exportIconset ui/build/Gork.iconset
	iconutil -c icns ui/build/Gork.iconset -o $(APP)/Contents/Resources/Gork.icns
	codesign --force --sign - $(APP)
	@# Register the bundle with Launch Services so Finder, the Dock and the app switcher know its icon.
	/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f $(APP)

# ui/build/Gork.dmg for the releases page: the app next to an Applications shortcut to drag it onto.
dmg:
	$(MAKE) app RELEASE=1
	rm -rf ui/build/dmg ui/build/Gork.dmg && mkdir -p ui/build/dmg
	cp -R $(APP) ui/build/dmg/ && ln -s /Applications ui/build/dmg/Applications
	hdiutil create -quiet -volname Gork -srcfolder ui/build/dmg -format UDZO ui/build/Gork.dmg
	rm -rf ui/build/dmg

# Release build of Gork.app into /Applications, so it opens from Launchpad, Spotlight and the Dock.
install:
	$(MAKE) app RELEASE=1
	$(STOP_APP_GORKD)
	rm -rf /Applications/Gork.app && cp -R $(APP) /Applications/
	/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f /Applications/Gork.app
	@# Notification Center caches app icons; restart it so notifications show the current one.
	killall usernoted NotificationCenter 2>/dev/null || true

test:
	cd gorkd && bun test
	cd ui && swift test

# Behaviour evals against the live model, on a throwaway copy of ~/.gork/gork.db (approvals answered no).
# Report: gorkd/bench/results/evals-<model>.md. `make evals MODEL=… ONLY=hi,math`
MODEL ?= gpt-6-luna
evals:
	cd gorkd && bun bench/run.ts evals-$(MODEL) --model $(MODEL) $(if $(ONLY),--only $(ONLY),)

# Build output only: never node_modules, the databases or the Android signing key in ~/.gork.
clean:
	rm -rf ui/.build ui/build gorkd/dist android/build android/app/build android/.gradle

build:
	cd gorkd && bun run build
	$(MAKE) app RELEASE=1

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

# gorkd on the homelab as the `gork` systemd service (its own user, code in /opt/gork, data in /var/lib/gork). Needs root over ssh.
# The gork user gets passwordless root (sudoers.d/gork), so bots can manage the box; Auto mode runs sudo without asking.
# ponytail: runs the source with bun, not `bun build --compile`: playwright-core can't be bundled into a binary.
# Gork listens on 7790 there: agenthq already has 7777, and 7778 is taken.
HOST ?= homelab
deploy:
	ssh $(HOST) 'command -v bun >/dev/null || (curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash >/dev/null)'
	rsync -a --delete --exclude '*.test.ts' gorkd/src gorkd/package.json gorkd/bun.lock VERSION $(HOST):/opt/gork/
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

# Release HEAD as v<VERSION>; bump VERSION first. Gork.dmg is built here (GitHub is short of Macs) and goes on a draft release;
# the tag has CI add gork.apk and publish it. Refuses with uncommitted changes: they'd be in the dmg but not in the tag.
# If it stops after the tag is pushed, run the last line by hand.
release:
	@[ -z "$$(git status --porcelain)" ] || { echo "Commit or stash your changes first:"; git status --short; exit 1; }
	@git fetch -q --tags origin
	@! git rev-parse -q --verify refs/tags/v$(VERSION) >/dev/null || { echo "v$(VERSION) is already tagged: bump VERSION first"; exit 1; }
	@gh auth status >/dev/null || exit 1
	$(MAKE) test
	$(MAKE) dmg
	git tag -a v$(VERSION) -m "Gork $(VERSION)"
	git push origin v$(VERSION)
	gh release create v$(VERSION) ui/build/Gork.dmg --draft --verify-tag --title v$(VERSION) --generate-notes

# Ship everywhere: homelab gorkd, the Mac app, and the APK to the S25.
all: deploy install s25
