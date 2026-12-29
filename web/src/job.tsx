import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { BrowserView } from "./browser";
import { Ask, Done, Files, Handed, PlanList, Scheduled, StepMark, Steps } from "./cards";
import { erase, older, reading, refresh, secret, send, useChat, type Live } from "./chats";
import { Composer, type Draft } from "./composer";
import { Icon } from "./icons";
import { go } from "./route";
import { attempt, load, toast, useStore } from "./store";
import type { Approval, BrowserTab, Message } from "./types";
import { cliState, Face, Head, Md, Spin, State, Sure } from "./ui";
import { askParts, clock, day, daysAgo, utc, weave } from "./util";

/** Sends a new job's first message; its page then shows the reply. */
export function begin(id: number, d: Draft) {
  if (d.incognito) secret.add(id);
  send(id, d).catch((e: Error) => (toast(e.message, { bad: true }), go("/", { text: d.content })));
}

const Body = ({ text }: { text: string }) => {
  // "@Mail" at the start or after a space reads as a skill.
  const bots = useStore((s) => s.bots);
  const names = (bots ?? []).filter((b) => !b.is_master).map((b) => b.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = names.length ? text.split(new RegExp(`(?<=^|\\s)(@(?:${names.join("|")}))(?![\\p{L}\\p{N}])`, "iu")) : [text];
  return <p className="whitespace-pre-wrap">{parts.map((p, i) => (i % 2 ? <span key={i} className="at">{p}</span> : p))}</p>;
};

function You({ m }: { m: { content: string; files?: Message["files"]; created_at?: string } }) {
  const run = /^Scheduled task "(.*?)":\n([\s\S]*)$/.exec(m.content);
  return (
    <div className="msg">
      <div className="me" aria-hidden="true">{run ? <Icon n="repeat" /> : "You"}</div>
      <div className="grow">
        <div className="who"><b>{run ? run[1] : "You"}</b>{m.created_at && <time>{clock(utc(m.created_at))}</time>}{run && <time>repeat</time>}</div>
        <Body text={run ? run[2] : m.content} />
        {!!m.files?.length && <Files files={m.files} />}
      </div>
    </div>
  );
}

function Gork({ m, retry }: { m: Message; retry?: () => void }) {
  const text = m.content, shell = m.shell ?? [];
  return (
    <div className="msg">
      <Face size={36} />
      <div className="grow min-w-0">
        <div className="who"><b>Gork</b><time>{clock(utc(m.created_at))}</time></div>
        {!!m.steps?.length && <Steps steps={m.steps} />}
        {m.delegations?.map((d) => <Handed key={d.id} d={d} shown={text.includes(d.result)} />)}
        {weave(text, shell).map((x, i) => ("text" in x ? <Md key={i} text={x.text} /> : <Done key={i} c={x.card} retry={x.card.interrupted ? retry : undefined} />))}
        {m.tasks?.map((t) => <Scheduled key={t.id} t={t} />)}
        {!!m.files?.length && <Files files={m.files} />}
        {m.stopped && !shell.some((c) => c.interrupted) && <p className="note">You stopped this.</p>}
      </div>
    </div>
  );
}

function Writing({ l, asks, openBrowser }: { l: Live; asks: Approval[]; openBrowser: (id: number) => void }) {
  const quiet = !l.text && !l.steps.length && !l.handed.length && !asks.length;
  const cards = l.shell.filter((c) => c.status !== "pending"); // what waits shows as its question, below
  return (
    <div className="msg" aria-live="polite" aria-busy="true">
      <Face size={36} mood={asks.length ? "waiting" : "working"} />
      <div className="grow min-w-0">
        <div className="who"><b>Gork</b></div>
        {quiet && <p className="flex items-center gap-2 text-ink2"><span className="c-teal"><Spin /></span>Thinking</p>}
        <Steps steps={l.steps} live waiting={asks.length > 0} />
        {l.handed.map((d) => <Handed key={d.id} d={d} status={d.status} shown={!!d.result && l.text.includes(d.result)} />)}
        {weave(l.text, cards).map((x, i) => ("text" in x ? <Md key={i} text={x.text} /> : <Done key={i} c={x.card} />))}
        {l.tasks.map((t) => <Scheduled key={t.id} t={t} />)}
        {asks.map((a) => <Ask key={a.id} a={a} openBrowser={openBrowser} />)}
      </div>
    </div>
  );
}

const STATE = { waiting: ["amber", "Needs you"], working: ["teal", "Working"], failed: ["rose", "Didn't finish"], done: ["mute", "Done"] } as const;

export function JobPage({ id }: { id: number }) {
  const chat = useChat(id);
  const jobs = useStore((s) => s.jobs), approvals = useStore((s) => s.approvals), bots = useStore((s) => s.bots);
  const [details, setDetails] = useState(() => innerWidth > 1100);
  const [tabs, setTabs] = useState<BrowserTab[]>([]);
  const [viewing, setViewing] = useState<number | null>(null);
  const [name, setName] = useState<string | null>(null);
  const listed = jobs?.find((j) => j.id === id), info = listed ?? chat.info;
  const family = useMemo(() => [id, ...(info?.helpers.map((h) => h.id) ?? []), ...(chat.live?.handed.map((d) => d.conversation_id) ?? [])], [id, info, chat.live?.handed]);
  const asks = approvals.filter((a) => family.includes(a.conversation_id));
  const incognito = secret.has(id);

  useEffect(() => { if (!reading(id)) void refresh(id); }, [id]);
  // Another device wrote here, or a repeat ran in this chat.
  const last = listed ? `${listed.last_at} ${listed.state === "working" || listed.state === "waiting"}` : "";
  const seen = useRef("");
  useEffect(() => {
    if (seen.current && last && seen.current !== last && !reading(id)) void refresh(id);
    seen.current = last;
  }, [last, id]);
  useEffect(() => () => erase(id), [id]);
  useEffect(() => {
    const bye = () => erase(id, true);
    addEventListener("pagehide", bye);
    return () => removeEventListener("pagehide", bye);
  }, [id]);

  const busy = !!chat.live || info?.state === "working" || info?.state === "waiting";
  const lookTabs = useCallback(() => void api<BrowserTab[]>("/browser").then(setTabs, () => {}), []);
  useEffect(() => {
    lookTabs();
    if (!busy) return;
    const t = setInterval(lookTabs, 4000);
    return () => clearInterval(t);
  }, [busy, lookTabs, id]);
  const mine = tabs.filter((t) => family.includes(t.conversation_id));

  // Stay at the bottom while it's the bottom you're reading; loading older messages keeps your place.
  const log = useRef<HTMLDivElement>(null), stick = useRef(true), before = useRef<{ first?: number; height: number }>({ height: 0 });
  useLayoutEffect(() => { stick.current = true; }, [id]);
  useLayoutEffect(() => {
    const el = log.current;
    if (!el) return;
    const first = chat.messages?.[0]?.id;
    if (before.current.first && first && first < before.current.first) el.scrollTop += el.scrollHeight - before.current.height;
    else if (stick.current) el.scrollTop = el.scrollHeight;
    before.current = { first, height: el.scrollHeight };
  }, [chat, asks.length]);

  const say = async (d: Pick<Draft, "content" | "files">) => {
    stick.current = true;
    return attempt(send(id, d));
  };
  const messages = chat.messages ?? [];
  const lastAsk = messages.findLast((m) => m.role === "user" && !m.content.startsWith("Scheduled task"));
  // A sent message shows at once, and only once: the saved one takes over when the page of messages has it.
  const unsaved = chat.live?.user && !(chat.live && messages.at(-1)?.role === "user" && messages.at(-1)?.content === chat.live.user.content) ? chat.live.user : undefined;
  const state = asks.length ? "waiting" : chat.live ? "working" : chat.error ? "failed" : info?.state ?? "done";
  const title = info?.title && info.title !== "New chat" ? info.title : chat.live?.user?.content.split("\n")[0].slice(0, 60) || "New job";
  const via = info?.bot_id && info.bot_id !== "gork" ? info.bot_id : chat.live?.handed.at(-1)?.bot ?? messages.findLast((m) => m.delegations?.length)?.delegations?.at(-1)?.bot;
  const bot = bots?.find((b) => b.id === via);
  const rename = async () => {
    const t = name?.trim();
    setName(null);
    if (t && t !== title && (await attempt(api(`/conversations/${id}`, "PATCH", { title: t })))) await load.jobs(), void refresh(id);
  };

  if (chat.gone)
    return (<><Head title="Job" /><div className="scroll"><div className="home"><Face size={68} mood="incognito" /><h2 className="mt-5 text-xl font-bold">This job is gone</h2><p className="mb-4 text-ink2">It was deleted, or it was incognito and got erased.</p><button type="button" className="btn pri" onClick={() => go("/")}>New job</button></div></div></>);
  let prev = "";
  return (
    <>
      <Head title={name === null ? title : <input className="in rename" aria-label="Job name" autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => (e.key === "Enter" ? e.currentTarget.blur() : e.key === "Escape" && setName(null))} />}>
        {bot && <span className="at hide">@{bot.name}</span>}
        {incognito && <State tone="mute" pill><Icon n="ghost" />Incognito</State>}
        <State tone={STATE[state][0]} pill>{STATE[state][1]}</State>
        <span className="grow" />
        {mine.length > 0 && <button type="button" className="btn" aria-label="Browser" aria-pressed={viewing !== null} onClick={() => setViewing(viewing === null ? mine[0].conversation_id : null)}><Icon n="globe" /><span className="hide">Browser</span></button>}
        <button type="button" className="btn" aria-label="Details" aria-pressed={details} onClick={() => setDetails(!details)}><Icon n="panel" /><span className="hide">Details</span></button>
      </Head>
      <div className="chatwrap">
        <div className="chat">
          <div className="scroll" ref={log} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
            <div className="log">
              {chat.more && <button type="button" className="btn s mx-auto mb-3" onClick={() => void attempt(older(id))}>Earlier messages</button>}
              {!chat.messages && !chat.live && !chat.error && <p className="note flex items-center gap-2"><Spin />Loading</p>}
              {messages.map((m) => {
                const d = day(utc(m.created_at)), split = d !== prev;
                prev = d;
                return <div key={m.id}>{split && <div className="day">{d}</div>}{m.role === "user" ? <You m={m} /> : <Gork m={m} retry={!busy && lastAsk ? () => void say({ content: lastAsk.content, files: lastAsk.files ?? [] }) : undefined} />}</div>;
              })}
              {unsaved && <>{!messages.length || daysAgo(utc(messages.at(-1)!.created_at)) > 0 ? <div className="day">Today</div> : null}<You m={unsaved} /></>}
              {chat.live && <Writing l={chat.live} asks={asks} openBrowser={setViewing} />}
              {!chat.live && asks.map((a) => <div className="msg" key={a.id}><Face size={36} mood="waiting" /><div className="grow min-w-0"><div className="who"><b>Gork</b></div><Ask a={a} openBrowser={setViewing} /></div></div>)}
              {chat.error && <div className="oops" role="alert"><Icon n="warn" /><span className="grow">{chat.error}</span>{lastAsk && !busy && <button type="button" className="btn s" onClick={() => void say({ content: lastAsk.content, files: lastAsk.files ?? [] })}>Try again</button>}</div>}
            </div>
          </div>
          <div className="dock">
            <Composer key={id} where="job" placeholder="Reply, or type @ to pick a skill" incognito={incognito} send={say} busy={busy} stop={() => void attempt(api(`/conversations/${id}/stop`, "POST"))} />
          </div>
        </div>
        {viewing !== null ? <BrowserView id={viewing} close={() => setViewing(null)} /> : details && (
          <Details
            chat={chat} asks={asks} botId={via ?? "gork"} close={() => setDetails(false)}
            foot={!incognito && info && (
              <section className="flex flex-wrap gap-2">
                <button type="button" className="btn s" onClick={() => setName(title)}><Icon n="pen" />Rename</button>
                <Sure className="btn s" icon="trash" ask="Delete it?" run={async () => { if (await attempt(api(`/conversations/${id}?ordinary=1`, "DELETE"))) go("/"), void load.jobs(); }}>Delete</Sure>
              </section>
            )}
          />
        )}
      </div>
    </>
  );
}

const ACTING: Record<string, string> = { ask: "Asks first", balanced: "Asks before anything big", auto: "Just does it" };

function Details({ chat, asks, botId, close, foot }: { chat: ReturnType<typeof useChat>; asks: Approval[]; botId: string; close: () => void; foot: React.ReactNode }) {
  const bots = useStore((s) => s.bots), settings = useStore((s) => s.settings), clis = useStore((s) => s.clis);
  const last = chat.messages?.findLast((m) => m.role === "assistant");
  const steps = chat.live ? chat.live.steps : last?.steps ?? [], plan = chat.live ? chat.live.plan : last?.plan;
  const bot = bots?.find((b) => b.id === botId) ?? bots?.find((b) => b.is_master);
  const model = secret.has(chat.info?.id ?? 0) ? "grok-4.7" : bot?.model ?? settings?.model ?? "";
  const cli = model && clis?.find((c) => c.id === (model.startsWith("claude-code:") ? "claude-code" : model.startsWith("agy:") ? "agy" : "opencode"));
  const files = (chat.messages ?? []).flatMap((m) => m.files ?? []);
  return (
    <aside className="det" aria-label="Details">
      <div className="top">Details<button type="button" className="ib" aria-label="Close details" onClick={close}><Icon n="x" /></button></div>
      <div className="scroll">
        {asks.length > 0 && <section><h3>Waiting for you</h3>{asks.map((a) => { const p = askParts(a); return <div className="pend" key={a.id}><b>{p.title}</b><small className="cut">{p.rows[0]?.[1] ?? p.rest}</small></div>; })}</section>}
        {!!plan?.length && <section><h3>Plan</h3><PlanList plan={plan} /></section>}
        <section>
          <h3>Steps</h3>
          {steps.length ? <ul className="tl">{steps.map((s, i) => <li key={s.id}><StepMark status={s.status === "running" ? (asks.length && i === steps.length - 1 ? "waiting" : chat.live ? "running" : "error") : s.status} /><span className="min-w-0">{s.label}{s.detail && <span className="d">{s.detail}</span>}</span></li>)}</ul> : <p className="text-ink2 text-[13px]">{chat.live ? "Nothing yet." : "The last reply used no tools."}</p>}
        </section>
        {files.length > 0 && <section><h3>Files</h3><Files files={files.slice(-12)} /></section>}
        <section>
          <h3>Runs on</h3>
          <div className="kv"><span>CLI</span><span>{cli ? cli.name : "–"}</span></div>
          <div className="kv"><span>Model</span><span className="cut">{settings?.models.find((m) => m.id === model)?.name ?? (model.replace(/^[\w-]+:/, "") || "–")}</span></div>
          {cli && <div className="kv"><span>Health</span><State tone={cliState(cli)[0]}>{cliState(cli)[1]}</State></div>}
          {bot && <div className="kv"><span>Before acting</span><span>{bot.auto_mode ? "Never asks" : ACTING[bot.autonomy]}</span></div>}
        </section>
        {foot}
      </div>
    </aside>
  );
}
