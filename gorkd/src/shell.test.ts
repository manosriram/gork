import { expect, test } from "bun:test";
import { runTurn } from "./agent";
import { openDb } from "./db";
import type { ChatFn } from "./llm";
import { approvals, isReadOnly, runShell } from "./shell";
import { events, type GorkEvent } from "./tasks";

test("read-only commands run without asking; anything that changes or leaks needs a yes", () => {
  for (const c of [
    "df -h",
    "vm_stat",
    "top -l 1 | head -n 12",
    "ps aux | sort -nrk 4 | head -5",
    "git status",
    "git branch -a",
    "brew outdated",
    "docker ps",
    "find . -name '*.log'",
    "ping -c 3 homelab",
    "ssh homelab df -h",
    "ssh homelab 'free -m'",
  ])
    expect([c, isReadOnly(c)]).toEqual([c, true]);
  for (const c of [
    "rm -rf ~/Downloads",
    "brew upgrade",
    "git push",
    "git branch -D main",
    "find . -delete",
    "find . -exec rm {} ;",
    "ls > out.txt",
    "ls; rm x",
    "ls && rm x",
    "cat $(echo x)",
    "echo $GH_TOKEN",
    "cat ~/.ssh/id_ed25519",
    "cat .env",
    "ping homelab", // never ends without -c
    "sysctl -w kern.x=1",
    "docker rm web",
    "ssh -i key homelab df",
    "ssh homelab 'rm -rf /tmp/x'",
    "ssh homelab ssh other df",
    "kill 123",
    "curl https://example.com",
    "",
  ])
    expect([c, isReadOnly(c)]).toEqual([c, false]);
});

test("a timed-out command is stopped with its whole pipeline", async () => {
  const t0 = Date.now();
  const r = await runShell("sleep 30 | cat", 0.3);
  expect(Date.now() - t0).toBeLessThan(5000);
  expect(r.exit_code).toBeNull();
  expect(r.output).toContain("stopped after 0.3s");
  expect(Bun.spawnSync(["pgrep", "-f", "sleep 30"]).stdout.toString().trim()).toBe("");
});

test("output is capped and gork secrets aren't passed to commands", async () => {
  process.env.GORK_API_KEY = "sk-secret";
  try {
    expect((await runShell("env")).output).not.toContain("sk-secret");
  } finally {
    delete process.env.GORK_API_KEY;
  }
  const big = await runShell("yes | head -c 50000");
  expect(big.output.length).toBeLessThan(13_000);
  expect(big.output).toContain("characters cut");
});

/** A model that runs `command`, then answers with the tool result it got. */
const shellModel = (command: string): ChatFn =>
  async function* (_c, messages) {
    const last = messages.at(-1)!;
    if (last.role === "tool") return void (yield { text: `Result: ${last.content}` });
    yield { toolCalls: [{ id: "s1", name: "shell", arguments: JSON.stringify({ command, reason: "Testing" }) }] };
  };
const cfgFor = async () => ({ baseUrl: "", apiKey: "", model: "" });

test("only bots with the machines skill get the shell tool; Homelab is seeded once", () => {
  const path = `${Bun.spawnSync(["mktemp", "-d"]).stdout.toString().trim()}/gork.db`;
  const db = openDb(path);
  expect(db.bot("homelab")!.skills).toEqual(["machines"]);
  expect(db.bot("mail")!.skills).not.toContain("machines");
  db.deleteBot("homelab");
  db.raw.close();
  expect(openDb(path).bot("homelab")).toBeNull(); // deleting it sticks
});

test("a read-only command runs straight away and its card is saved on the reply", async () => {
  const db = openDb(":memory:");
  const convo = db.createConversation("homelab");
  db.addMessage(convo.id, "user", "say hi");
  const sent: any[] = [];
  const { message } = await runTurn({ db, chat: shellModel("echo hi"), cfgFor, bot: db.bot("homelab")!, conversationId: convo.id, send: (e) => sent.push(e) });
  expect(message!.content).toBe("Result: exit code: 0\nhi");
  expect(message!.shell).toEqual([{ id: "s1", command: "echo hi", reason: "Testing", status: "done", exit_code: 0, output: "hi" }]);
  expect(sent.filter((e) => e.shell).map((e) => e.shell.status)).toEqual(["running", "done"]);
  expect(approvals.list()).toEqual([]);
});

test("a command that changes things waits for approval: approve runs it, deny doesn't", async () => {
  const dir = Bun.spawnSync(["mktemp", "-d"]).stdout.toString().trim();
  for (const approve of [true, false]) {
    const db = openDb(":memory:");
    const convo = db.createConversation("homelab");
    db.addMessage(convo.id, "user", "make a file");
    const seen: GorkEvent[] = [];
    const off = events.on((e) => seen.push(e));
    const file = `${dir}/made-${approve}`;
    const turn = runTurn({ db, chat: shellModel(`touch ${file}`), cfgFor, bot: db.bot("homelab")!, conversationId: convo.id, send: () => {} });

    while (!approvals.list().length) await Bun.sleep(5);
    const [a] = approvals.list();
    expect(a).toMatchObject({ bot_id: "homelab", command: `touch ${file}`, reason: "Testing", conversation_id: convo.id });
    expect(await Bun.file(file).exists()).toBe(false); // nothing runs before the answer
    expect(approvals.answer(a.id, approve)).toBe(true);
    expect(approvals.answer(a.id, approve)).toBe(false); // already answered

    const { message } = await turn;
    off();
    expect(await Bun.file(file).exists()).toBe(approve);
    expect(message!.shell![0].status).toBe(approve ? "done" : "denied");
    expect(seen.map((e) => e.type)).toEqual(["approval", "approval_done"]);
  }
  Bun.spawnSync(["rm", "-rf", dir]);
});

test("sudo is refused without asking", async () => {
  const db = openDb(":memory:");
  const convo = db.createConversation("homelab");
  db.addMessage(convo.id, "user", "update");
  const { message } = await runTurn({ db, chat: shellModel("sudo softwareupdate -i -a"), cfgFor, bot: db.bot("homelab")!, conversationId: convo.id, send: () => {} });
  expect(message!.content).toContain("can't use sudo");
  expect(approvals.list()).toEqual([]);
});

test("approval API: answer once, then 404", async () => {
  const { createServer } = await import("./main");
  const srv = createServer(openDb(":memory:"), { hostname: "127.0.0.1", port: 0, chat: shellModel("x"), scheduler: false });
  const { approval, answer } = approvals.request({ bot_id: "homelab", bot_name: "Homelab", command: "brew upgrade", reason: "Update", conversation_id: 1 });
  try {
    const url = `http://127.0.0.1:${srv.port}/api/approvals`;
    expect((await (await fetch(url)).json()).map((a: any) => a.id)).toEqual([approval.id]);
    const post = (body: unknown) => fetch(`${url}/${approval.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await post({ approve: "yes" })).status).toBe(400);
    expect((await post({ approve: false })).status).toBe(200);
    expect(await answer).toBe(false);
    expect((await post({ approve: true })).status).toBe(404);
  } finally {
    srv.stop(true);
  }
});
