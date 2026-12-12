GORK_PORT ?= 7777
export GORK_PORT

APP := ui/build/Gork.app

.PHONY: run daemon ui app test build

# Start gorkd in the background, open the app, stop gorkd when the app quits.
run:
	@(cd gorkd && exec bun src/main.ts) & pid=$$!; \
	trap 'kill $$pid 2>/dev/null' EXIT INT TERM; \
	for i in $$(seq 50); do curl -sf localhost:$(GORK_PORT)/api/health >/dev/null && break; sleep 0.1; done; \
	$(MAKE) -s app && exec $(APP)/Contents/MacOS/Gork

daemon:
	cd gorkd && bun --watch src/main.ts

ui: app
	$(APP)/Contents/MacOS/Gork

# Gork.app: the bundle gives the app its icon, name and (in M3) notifications. Signed ad hoc, for this Mac only.
app:
	cd ui && swift build $(if $(RELEASE),-c release,)
	rm -rf $(APP) && mkdir -p $(APP)/Contents/MacOS $(APP)/Contents/Resources
	cp ui/Info.plist $(APP)/Contents/
	cp ui/.build/$(if $(RELEASE),release,debug)/Gork $(APP)/Contents/MacOS/
	rm -rf ui/build/Gork.iconset && $(APP)/Contents/MacOS/Gork -exportIconset ui/build/Gork.iconset
	iconutil -c icns ui/build/Gork.iconset -o $(APP)/Contents/Resources/Gork.icns
	codesign --force --sign - $(APP)
	@# Register the bundle with Launch Services so Finder, the Dock and the app switcher know its icon.
	/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f $(APP)

test:
	cd gorkd && bun test

build:
	cd gorkd && bun run build
	$(MAKE) app RELEASE=1
