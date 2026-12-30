import { expect, test } from "bun:test";
import { runTurn } from "./agent";
import { openDb, validateBot } from "./db";
import { scripted, type ChatFn } from "./agents/fakes/scripted";
import { approvals, isReadOnly, runShell, unattended } from "./shell";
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

/** A fresh db with one helper bot that has the Shell skill. */
const withShellBot = (extra: Record<string, unknown> = {}) => {
  const db = openDb(":memory:", { starters: true });
  const bot = db.createBot({ name: "Box", persona: "You run commands.", tone: "#A6F0D6", shape: "egg", mood: "starry", character: "none", skills: ["machines"], autonomy: "balanced", auto_mode: false, model: null, ...extra } as any);
  return { db, bot };
};

test("no bots are created behind the user's back; Shell-skill bots get the shell tool, Gork routes to them and others don't get it", async () => {
  const db = openDb(":memory:", { starters: true });
  expect(db.bots().map((b) => b.id).sort()).toEqual(["android", "concierge", "gork", "homelab", "mail"]);
  const tools: Record<string, string[]> = {};
  const chat: ChatFn = async function* (_c, _m, t) {
    tools.last = (t ?? []).map((x) => x.function.name);
    yield { text: "ok" };
  };
  for (const id of ["gork", "homelab", "mail"]) {
    const convo = db.createConversation(id);
    db.addMessage(convo.id, "user", "hi");
    await runTurn({ db, engine: scripted(chat), bot: db.bot(id)!, conversationId: convo.id, send: () => {} });
    tools[id] = tools.last;
  }
  expect(tools.homelab).toContain("shell");
  expect(tools.gork).not.toContain("shell"); // Homelab has Machines, so that work is Homelab's
  expect(tools.gork).toContain("delegate");
  expect(tools.mail).not.toContain("shell");
  expect(db.bots()).toHaveLength(5);
});

test("Gork is told to use the bots that have the skill, and only the bots that exist", async () => {
  const db = openDb(":memory:", { starters: true });
  let system = "";
  const chat: ChatFn = async function* (_c, messages) {
    system = String(messages[0].content);
    yield { text: "ok" };
  };
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "hi");
  await runTurn({ db, engine: scripted(chat), bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  expect(system).toContain("delegate to that bot right away");
  expect(system).toContain("don't create or suggest new bots unless the user asks");
});

test("auto mode runs changing commands without asking, but key files still need a yes", async () => {
  const dir = Bun.spawnSync(["mktemp", "-d"]).stdout.toString().trim();
  const { db, bot } = withShellBot({ auto_mode: true });
  expect(bot.auto_mode).toBe(true);
  const convo = db.createConversation(bot.id);
  db.addMessage(convo.id, "user", "make a file");
  const { message } = await runTurn({ db, engine: scripted(shellModel(`touch ${dir}/auto`)), bot, conversationId: convo.id, send: () => {} });
  expect(message!.shell![0].status).toBe("done");
  expect(await Bun.file(`${dir}/auto`).exists()).toBe(true);

  const c2 = db.createConversation(bot.id);
  db.addMessage(c2.id, "user", "show my key");
  const turn = runTurn({ db, engine: scripted(shellModel("cat ~/.ssh/id_ed25519.pub")), bot, conversationId: c2.id, send: () => {} });
  while (!approvals.list().length) await Bun.sleep(5);
  approvals.answer(approvals.list()[0].id, false);
  expect((await turn).message!.shell![0].status).toBe("denied");
  Bun.spawnSync(["rm", "-rf", dir]);
});

test("turning on auto mode mid-reply OKs the command waiting on you, and the next one doesn't ask", async () => {
  const dir = Bun.spawnSync(["mktemp", "-d"]).stdout.toString().trim();
  const { db, bot } = withShellBot();
  const convo = db.createConversation(bot.id);
  db.addMessage(convo.id, "user", "make a file");
  const turn = runTurn({ db, engine: scripted(shellModel(`touch ${dir}/a`)), bot, conversationId: convo.id, send: () => {} });
  while (!approvals.list().length) await Bun.sleep(5);
  db.updateBot(bot.id, { auto_mode: true }); // what PUT /api/bots/:id does
  approvals.autoApprove(bot.id);
  expect((await turn).message!.shell![0].status).toBe("done");
  expect(await Bun.file(`${dir}/a`).exists()).toBe(true);

  // A reply that started before the switch (it holds the old settings) no longer asks.
  const c2 = db.createConversation(bot.id);
  db.addMessage(c2.id, "user", "another");
  const r = await runTurn({ db, engine: scripted(shellModel(`touch ${dir}/b`)), bot, conversationId: c2.id, send: () => {} });
  expect(r.message!.shell![0].status).toBe("done");

  // Key files still ask, even when auto mode comes on while they wait.
  const c3 = db.createConversation(bot.id);
  db.addMessage(c3.id, "user", "show my key");
  const t3 = runTurn({ db, engine: scripted(shellModel("cat ~/.ssh/id_ed25519.pub")), bot, conversationId: c3.id, send: () => {} });
  while (!approvals.list().length) await Bun.sleep(5);
  approvals.autoApprove(bot.id);
  expect(approvals.list()).toHaveLength(1);
  approvals.answer(approvals.list()[0].id, false);
  expect((await t3).message!.shell![0].status).toBe("denied");
  Bun.spawnSync(["rm", "-rf", dir]);
});

test("auto_mode is validated and saved", () => {
  const { db, bot } = withShellBot();
  expect(bot.auto_mode).toBe(false);
  expect(validateBot({ auto_mode: "yes" }, true)).toBe("auto_mode must be true or false");
  expect(db.updateBot(bot.id, validateBot({ auto_mode: true }, true) as any).auto_mode).toBe(true);
  expect(db.updateBot("gork", { auto_mode: true }).auto_mode).toBe(true);
});

test("a read-only command runs straight away and its card is saved on the reply", async () => {
  const { db, bot } = withShellBot();
  const convo = db.createConversation(bot.id);
  db.addMessage(convo.id, "user", "say hi");
  const sent: any[] = [];
  const { message } = await runTurn({ db, engine: scripted(shellModel("echo hi")), bot, conversationId: convo.id, send: (e) => sent.push(e) });
  expect(message!.content).toBe("Result: exit code: 0\nhi");
  expect(message!.shell).toEqual([{ id: expect.any(String), command: "echo hi", reason: "Testing", status: "done", exit_code: 0, output: "hi", at: 0 }]);
  expect(sent.filter((e) => e.shell).map((e) => e.shell.status)).toEqual(["running", "done"]);
  expect(approvals.list()).toEqual([]);
});

test("a command that changes things waits for approval: approve runs it, deny doesn't", async () => {
  const dir = Bun.spawnSync(["mktemp", "-d"]).stdout.toString().trim();
  for (const approve of [true, false]) {
    const { db, bot } = withShellBot();
    const convo = db.createConversation(bot.id);
    db.addMessage(convo.id, "user", "make a file");
    const seen: GorkEvent[] = [];
    const off = events.on((e) => seen.push(e));
    const file = `${dir}/made-${approve}`;
    const turn = runTurn({ db, engine: scripted(shellModel(`touch ${file}`)), bot, conversationId: convo.id, send: () => {} });

    while (!approvals.list().length) await Bun.sleep(5);
    const [a] = approvals.list();
    expect(a).toMatchObject({ bot_id: bot.id, command: `touch ${file}`, reason: "Testing", conversation_id: convo.id });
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

test("su is refused without asking; sudo asks like any changing command, and auto mode runs it", async () => {
  const { db, bot } = withShellBot();
  const convo = db.createConversation(bot.id);
  db.addMessage(convo.id, "user", "become root");
  const { message } = await runTurn({ db, engine: scripted(shellModel("su -c whoami")), bot, conversationId: convo.id, send: () => {} });
  expect(message!.content).toContain("can't use su or doas");
  expect(approvals.list()).toEqual([]);

  const c2 = db.createConversation(bot.id);
  db.addMessage(c2.id, "user", "restart it");
  const turn = runTurn({ db, engine: scripted(shellModel("sudo -n true")), bot, conversationId: c2.id, send: () => {} });
  while (!approvals.list().length) await Bun.sleep(5);
  expect(approvals.list()[0].command).toBe("sudo -n true");
  approvals.answer(approvals.list()[0].id, false);
  expect((await turn).message!.shell![0].status).toBe("denied");

  const auto = withShellBot({ auto_mode: true });
  const c3 = auto.db.createConversation(auto.bot.id);
  auto.db.addMessage(c3.id, "user", "restart it");
  const r = await runTurn({ db: auto.db, engine: scripted(shellModel("sudo -n true")), bot: auto.bot, conversationId: c3.id, send: () => {} });
  expect(r.message!.shell![0].status).toBe("done"); // ran (sudo itself may fail here without a sudoers rule; it didn't ask)
  expect(approvals.list()).toEqual([]);
});

test("approval API: answer once, then 404", async () => {
  const { createServer } = await import("./main");
  const srv = createServer(openDb(":memory:", { starters: true }), { hostname: "127.0.0.1", port: 0, engine: scripted(shellModel("x")), scheduler: false });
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

test("helper bots are told to stay in their role; Gork isn't", async () => {
  const db = openDb(":memory:", { starters: true });
  const system: Record<string, string> = {};
  for (const id of ["gork", "homelab"]) {
    const chat: ChatFn = async function* (_c, messages) {
      system[id] = String(messages[0].content);
      yield { text: "ok" };
    };
    const convo = db.createConversation(id);
    db.addMessage(convo.id, "user", "Hi, what do you do");
    await runTurn({ db, engine: scripted(chat), bot: db.bot(id)!, conversationId: convo.id, send: () => {} });
  }
  expect(system.homelab).toContain("Stay strictly within your role");
  expect(system.gork).not.toContain("Stay strictly within your role");
});

test("the Tools skill: Gork has the utilities until a bot takes the skill, then hands them over", async () => {
  const db = openDb(":memory:", { starters: true });
  let seen: string[] = [];
  const chat: ChatFn = async function* (_c, _m, t) {
    seen = (t ?? []).map((x) => x.function.name);
    yield { text: "ok" };
  };
  const turn = async (id: string) => {
    const convo = db.createConversation(id);
    db.addMessage(convo.id, "user", "hi");
    await runTurn({ db, engine: scripted(chat), bot: db.bot(id)!, conversationId: convo.id, send: () => {} });
    return seen;
  };
  expect(await turn("gork")).toContain("image_convert");
  expect(await turn("homelab")).not.toContain("server_health");
  const tools = db.createBot({ name: "Kit", persona: "You do odd jobs.", tone: "#A6F0D6", shape: "egg", mood: "starry", character: "none", skills: ["tools"], autonomy: "balanced", auto_mode: false, model: null } as any);
  expect(await turn(tools.id)).toEqual(expect.arrayContaining(["image_convert", "calculate", "phone_spending", "server_health"]));
  expect(await turn("gork")).not.toContain("image_convert");
});

test("a scheduled run waits for no one: an OK is a yes, a choice or a captcha is a no, and nothing shows in the app", async () => {
  const shown: GorkEvent[] = [];
  const off = events.on((e) => e.type === "approval" && shown.push(e));
  unattended.add(4242);
  const base = { bot_id: "homelab", bot_name: "Homelab", command: "kubectl rollout restart deploy/api", reason: "", conversation_id: 4242 };
  expect(await approvals.request(base).answer).toBe(true);
  expect(await approvals.request({ ...base, kind: "payment" }).answer).toBe(true);
  expect(await approvals.ask({ ...base, kind: "question" }).reply).toBeNull();
  expect(await approvals.request({ ...base, kind: "handoff" }).answer).toBe(false);
  unattended.delete(4242);
  const waiting = approvals.request(base);
  expect(approvals.get(waiting.approval.id)).toBeDefined(); // a chat the user is in still asks
  approvals.answer(waiting.approval.id, false);
  off();
  expect(shown.length).toBe(1);
});
