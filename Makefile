GORK_PORT ?= 7777
export GORK_PORT

.PHONY: run daemon ui test build

# Start gorkd in the background, open the app, stop gorkd when the app quits.
run:
	@(cd gorkd && exec bun src/main.ts) & pid=$$!; \
	trap 'kill $$pid 2>/dev/null' EXIT INT TERM; \
	for i in $$(seq 50); do curl -sf localhost:$(GORK_PORT)/api/health >/dev/null && break; sleep 0.1; done; \
	cd ui && swift run

daemon:
	cd gorkd && bun --watch src/main.ts

ui:
	cd ui && swift run

test:
	cd gorkd && bun test

build:
	cd gorkd && bun run build
	cd ui && swift build -c release
