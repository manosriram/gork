# Plan: models run by agent CLIs (OpenCode, Claude Code, Antigravity), the way T3 Code does it

> **Status (v2, December 2026):** Completed and superseded. The direct `llm.ts` model loop and the Mac app have been removed; every reply now runs through an agent CLI (`opencode`, `claude`, or `agy`) with Gork's tools served over loopback MCP, and `agents/opencode.ts` waits for `GET /api/mcp` readiness before sending prompts. See [README.md](README.md) for current setup.

Today the server runs every turn itself: `llm.ts` calls OpenCode Go's HTTP API, and `reply()` loops over model calls and
tool calls. This plan moves turns onto **agent CLIs that run their own loop**, each driven over its native protocol,
the way T3 Code drives them. Gork's tools reach every CLI as one MCP server that Gork serves.

## Phases

| Phase | One line | Status |
|---|---|---|
| 0. Spike | Drive `opencode serve`, `claude` stream-json and `agy acp` by hand; record what works (below). | Done |
| 1. Shared setup | `reply()` keeps one setup (tools, guides, history, tool running, saving) and picks a loop: direct or agent. | Done |
| 2. MCP server | `POST /mcp/:token` on the loopback listener serves the turn's tools (`tools/list`, `tools/call` → the same `exec()`). | Done |
| 3. Engines | `agents/opencode.ts`, `agents/claude.ts`, `agents/acp.ts`: start, stream, stop, resume; one event shape out. | Done |
| 4. Agent loop | Seed new sessions from the chat, stream text and steps, map permissions to approvals, save like today. | Done |
| 5. Models & settings | Namespaced model ids, engine status in `/api/settings`, key gate only for OpenCode Go, `native_tools` per skill. | Done |
| 6. OpenCode Go on `opencode serve` | OpenCode Go models run through `opencode serve` when the CLI is installed; the direct loop stays as the fallback. | Done |
| 7. Apps | Mac: models labelled by CLI, CLI status rows and the OpenCode switch, "Its own tools" per skill. Android has no model picker, so it is unchanged. | Done (Mac) |
| 8. Tests & docs | One fake CLI speaking all three protocols in `bun test`; live checks against the real CLIs; README section. | Done |

## How T3 Code does it (T3 Code 0.1.18 on this server)

| CLI | Protocol | How T3 starts it |
|---|---|---|
| Claude Code | stream-json control protocol over stdio (the Claude Agent SDK's wire protocol) | `claude --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompt-tool=stdio --model=… --resume=… --allowedTools=mcp__t3-code__* …`, one process per thread |
| Antigravity | ACP over stdio | `agy acp --gemini-dir … --app-data-dir …` after checking `agy acp --help` |
| OpenCode | `opencode serve` HTTP + SSE | `opencode serve --hostname=127.0.0.1 --port=…` with `OPENCODE_CONFIG_CONTENT` (the `@opencode-ai/sdk` `createOpencodeServer`) |

## Spike findings (Phase 0)

**OpenCode 2.6.7 (`opencode serve`)**
- API is under `/api` (v2), basic auth `opencode:<OPENCODE_SERVER_PASSWORD>`, location via `x-opencode-directory`.
- `POST /api/session {agent, model:{id, providerID}, location:{directory}}` → `POST /api/session/:id/prompt {text}` (flat body; the published SDK's `{prompt:{text}}` is rejected).
- Events on `GET /api/event` (SSE): `session.text.delta`, `session.tool.called|success|failed`, `session.step.*`,
  `session.execution.succeeded|failed`, `permission.asked`. Stop: `POST /api/session/:id/interrupt`.
- A per-directory `opencode.json` scopes both the MCP server URL and a custom agent (prompt, `tools: {"*": false, "gork_*": true}`), so each Gork session gets its own folder and token.
- MCP tools appear as `gork_<tool>`. OpenCode Go is the `opencode-go` integration, enabled by `OPENCODE_API_KEY`.

**Claude Code 2.1.358 (stream-json)**
- `--mcp-config '{"mcpServers":{"gork":{"type":"http","url":…}}}' --strict-mcp-config --tools "" --allowedTools mcp__gork__*` leaves only Gork's tools. No in-band MCP needed.
- Send `control_request {subtype:"initialize"}`, then `user` lines; read `stream_event` text deltas, `assistant`/`user` tool blocks, `result` (with `session_id` for `--resume`). `can_use_tool` asks come as `control_request`; stop is `control_request {subtype:"interrupt"}`.
- The Agent SDK package pulls a ~380 MB platform binary, so the server speaks the protocol directly against the installed `claude`.
- ~1.3 s to first token on a warm process.

**Antigravity 1.6.4 (`agy acp`)**
- `mcpCapabilities.http: true`, `loadSession: true`, images in prompts.
- System prompt: `session/new` `_meta.antigravity.systemPrompt.append`. Models: `session/set_model {sessionId, modelId}`; ids from `agy models`.
- Calls to Gork's MCP tools arrive as `call_mcp_tool` with a `session/request_permission` first; built-in reads (`read_file`) run without asking, so Gork runs agy with `--sandbox` unless the skill may use its own tools.
- Before its first MCP call, agy reads the tool's schema from `~/.gemini/antigravity-cli/mcp/gork/<tool>.json`; Gork hides those reads.
- `session/new` takes ~3.5 s cold.

## Design

```text
runTurn(bot) → reply(): one setup (tools, guides, history, exec, save)
   ├─ direct loop   (llm.ts; incognito, no CLI, or engine=direct)
   └─ agent loop    (agents/turn.ts)
        engines: opencode (OpenCode Go models) · claude-code:<model> · agy:<model>
        each turn: token → this turn's tools; CLI calls POST /mcp/:token → exec() → steps, approvals, records
```

- **Model ids:** plain ids stay OpenCode Go; `claude-code:<model>` and `agy:<model>` pick a CLI. No db migration.
- **Sessions:** one CLI session per chat, saved on the conversation (`agent_session`). A new session is seeded with
  the chat's summary and recent messages; a live one gets only the new message plus the time.
- **Built-in CLI tools:** off unless the skill's `native_tools` is on. With it on, `auto_mode` allows them; otherwise
  each one is an approval card; in scheduled runs they are denied before reaching `approvals` (which says yes to
  everything unattended, `shell.ts`).
- **What stays on the direct API:** incognito chats (nothing may be stored by the CLI), chat titles, skill/task drafts,
  summaries, and OpenCode Go when the `opencode` CLI isn't installed.

## Checked live (this server)

With a throwaway server: Claude Code (`claude-code:haiku`) and Antigravity (`agy:gemini-4-neon-low`) each saved a fact
through Gork's `remember` over MCP, kept their session for the next message, and resumed it after the server restarted
(`--resume`, `session/load`). OpenCode ran the same through `opencode serve` against an OpenAI-compatible stand-in
(OpenCode's free models were rate-limited), with only Gork's 57 tools offered and pictures arriving as `image_url`
parts. Claude Code's own tools ran in Auto mode and raised an approval card without it.

## Risks
- Claude's stream-json protocol is undocumented; it is kept in one file and tested with a fake CLI.
- `opencode serve` 2.x's API differs from the published SDK; the client is ~200 lines of fetch, in one file.
- The service user (`gork` on Linux) needs the CLIs installed and signed in for itself.
- Agent sessions keep their own context; Gork's db stays the source of truth for the apps and for re-seeding.
