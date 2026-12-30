// Nothing listens here, so tests never fetch the real model list.
process.env.GORK_MODELS_URL ??= "http://127.0.0.1:1";
// Tests see no agent CLIs unless they set them up (agents/fakes): a dev machine may have OpenCode, Claude Code or
// Antigravity installed.
for (const k of ["GORK_OPENCODE_PATH", "GORK_CLAUDE_PATH", "GORK_AGY_PATH"]) process.env[k] ??= "/nonexistent/gork-test-cli";
