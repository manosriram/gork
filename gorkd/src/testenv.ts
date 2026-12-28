// Tests run turns on gorkd's own loop and see no agent CLIs unless they set them up: a dev machine may have OpenCode,
// Claude Code or Antigravity installed.
process.env.GORK_ENGINE ??= "direct";
for (const k of ["GORK_OPENCODE_PATH", "GORK_CLAUDE_PATH", "GORK_AGY_PATH"]) process.env[k] ??= "/nonexistent/gork-test-cli";
