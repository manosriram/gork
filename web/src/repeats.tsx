import { useEffect, useState } from "react";
import { api } from "./api";
import { Icon } from "./icons";
import { go, link } from "./route";
import { attempt, load, toast, useStore } from "./store";
import type { RunMark, Task, TaskRun } from "./types";
import { Act, Empty, Field, Head, Spin, Sure, Switch } from "./ui";
import { dayTime, runsNote } from "./util";

const BAR: Record<RunMark, string> = { done: "g", quiet: "q", partly: "a", failed: "r", running: "n" };

function Runs({ t }: { t: Task }) {
  const pad = Math.max(0, 10 - t.recent.length);
  return (
    <div className="rb">
      <div className="runs" role="img" aria-label={runsNote(t)}>{Array.from({ length: pad }, (_, i) => <i key={`p${i}`} className="n" />)}{t.recent.map((r, i) => <i key={i} className={r === "done" && t.condition ? "b" : BAR[r]} />)}</div>
      <div className="runsum">{runsNote(t)}</div>
    </div>
  );
}

function Repeat({ t, open }: { t: Task; open: boolean }) {
  const [runs, setRuns] = useState<TaskRun[] | null>(null);
  const [edit, setEdit] = useState(false);
  const bot = useStore((s) => s.bots)?.find((b) => b.id === t.bot_id);
  useEffect(() => { if (open) void api<TaskRun[]>(`/tasks/${t.id}/runs`).then(setRuns, () => {}); }, [open, t.id, t.last?.id, t.last?.status]);
  const [kind, at] = t.when.split(/ · (?=[^·]*$)/);
  const put = (body: object) => attempt(api(`/tasks/${t.id}`, "PUT", body)).then(async (ok) => (await load.tasks(), ok));
  const about = t.condition ? `Tells you when ${t.condition.replace(/^when /i, "")}` : t.prompt;
  const mark = (r: TaskRun) => (r.status === "running" ? <span className="c-teal"><Spin /></span> : r.status === "error" || r.outcome === "failed" ? <Icon n="x" className="c-rose" /> : r.outcome === "partly" ? <Icon n="warn" className="c-amber" /> : <Icon n={r.quiet ? "minus" : "check"} className={r.quiet ? "text-ink3" : "c-teal"} />);
  return (
    <div className={`rep ${t.enabled ? "" : "off"}`} id={`repeat-${t.id}`}>
      <div className="rrow">
        <Switch on={!!t.enabled} label={`${t.title} on`} set={(enabled) => void put({ enabled })} />
        <div className="min-w-0">
          <h3><button type="button" aria-expanded={open} onClick={() => go(open ? "/repeats" : `/repeats/${t.id}`, { replace: true })}><Icon n="chev" className={`chev ${open ? "o" : ""}`} /><span className="cut">{t.title}</span></button></h3>
          <div className="desc cut">{about}</div>
        </div>
        <div className="t"><b>{at ? `${kind}, ${at}` : kind}</b><small>{!t.enabled ? "Paused" : t.next_run_at ? `Next ${dayTime(new Date(t.next_run_at)).replace(/^(Today|Tomorrow)/, (x) => x.toLowerCase())}` : "Done"}</small></div>
        <Runs t={t} />
        <div className="go"><Act className="btn s" disabled={t.running} run={() => attempt(api(`/tasks/${t.id}/run`, "POST")).then((ok) => { if (ok) toast(`${t.title} is running`); return load.tasks(); })}>{t.running ? "Running" : "Run now"}</Act></div>
      </div>
      {open && (
        <div className="hist">
          {edit ? <Edit t={t} close={() => setEdit(false)} save={put} /> : (
            <>
              <p className="full">{t.condition && <b>{t.condition}. </b>}{t.prompt}</p>
              {bot && !bot.is_master && <p className="text-ink2 mb-1">Done by <span className="at">@{bot.name}</span></p>}
              {runs?.map((r) => (
                <div key={r.id}>{mark(r)}<span className="w">{dayTime(new Date(r.started_at))}</span><span className="grow min-w-0 wrap-anywhere">{r.summary.split("\n")[0] || (r.status === "running" ? "Running now" : "Nothing to say")}</span>{r.conversation_id && <a className="link" {...link(`/job/${r.conversation_id}`)}>Open</a>}</div>
              ))}
              {runs && !runs.length && <Empty>It hasn't run yet.</Empty>}
              <div className="act mt-2">
                <button type="button" className="btn s" onClick={() => setEdit(true)}><Icon n="pen" />Edit</button>
                <Sure className="btn s" icon="trash" ask="Delete it?" run={async () => { if (await attempt(api(`/tasks/${t.id}`, "DELETE"))) go("/repeats"), await load.tasks(); }}>Delete</Sure>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

const DAYS = [["*", "Every day"], ["1-5", "Weekdays"], ["0,6", "Weekends"], ["1", "Mondays"], ["2", "Tuesdays"], ["3", "Wednesdays"], ["4", "Thursdays"], ["5", "Fridays"], ["6", "Saturdays"], ["0", "Sundays"]];

function Edit({ t, close, save }: { t: Task; close: () => void; save: (b: object) => Promise<boolean> }) {
  const [title, setTitle] = useState(t.title), [prompt, setPrompt] = useState(t.prompt);
  // Simple times ("at 7:30 on weekdays") get pickers; the rest is the schedule line itself.
  const simple = /^(\d{1,2}) (\d{1,2}) \* \* (\S+)$/.exec(t.cron ?? ""), known = simple && DAYS.some(([v]) => v === simple[3]);
  const [time, setTime] = useState(known ? `${simple[2].padStart(2, "0")}:${simple[1].padStart(2, "0")}` : ""), [days, setDays] = useState(known ? simple[3] : "*"), [cron, setCron] = useState(t.cron ?? "");
  const local = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const [once, setOnce] = useState(t.run_at ? local(t.run_at) : "");
  const next = t.cron ? (known ? `${Number(time.slice(3))} ${Number(time.slice(0, 2))} * * ${days}` : cron.trim()) : "";
  const submit = async () => {
    const when = t.cron ? (next !== t.cron ? { cron: next } : {}) : once && once !== local(t.run_at ?? 0) ? { at: once } : {};
    if (await save({ title, prompt, ...when })) close();
  };
  return (
    <form className="grid max-w-xl gap-3 py-2" onSubmit={(e) => (e.preventDefault(), void submit())}>
      <Field label="Name"><input className="in" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} /></Field>
      <Field label={t.action === "remind" ? "What to remind you of" : "What to do each time"}><textarea className="in" rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} required /></Field>
      <div className="flex flex-wrap gap-3">
        {t.cron && known && <><Field label="On"><select value={days} onChange={(e) => setDays(e.target.value)}>{DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field><Field label="At"><input className="in" type="time" value={time} onChange={(e) => setTime(e.target.value)} required /></Field></>}
        {t.cron && !known && <Field label="Schedule (minute hour day month weekday)" hint={t.when}><input className="in mono" value={cron} onChange={(e) => setCron(e.target.value)} required /></Field>}
        {!t.cron && <Field label="When"><input className="in" type="datetime-local" value={once} onChange={(e) => setOnce(e.target.value)} /></Field>}
      </div>
      <div className="flex gap-2"><button className="btn pri">Save</button><button type="button" className="btn" onClick={close}>Cancel</button></div>
    </form>
  );
}

const LEGEND: [string, string][] = [["g", "Ran fine"], ["q", "Checked, nothing new"], ["b", "Told you"], ["a", "Not finished"], ["r", "Failed"]];

export function Repeats({ open }: { open: number }) {
  const tasks = useStore((s) => s.tasks);
  const watch = tasks?.filter((t) => t.condition) ?? [], rest = tasks?.filter((t) => !t.condition) ?? [];
  useEffect(() => { if (open && tasks) document.getElementById(`repeat-${open}`)?.scrollIntoView({ block: "nearest" }); }, [open, !tasks]);
  const list = (l: Task[]) => <div className="list">{l.map((t) => <Repeat key={t.id} t={t} open={t.id === open} />)}</div>;
  return (
    <>
      <Head title="Repeats"><span className="grow" /><button type="button" className="btn pri" onClick={() => go("/", { text: "Every morning at 8, " })}><Icon n="plus" />New repeat</button></Head>
      <div className="scroll"><div className="page">
        {tasks && !tasks.length && <Empty>Nothing repeats yet. Tell Gork what to do and how often, like "every morning at 8, tell me what's on today" or "tell me when the disk goes over 85%".</Empty>}
        {rest.length > 0 && <><div className="sech"><h2>On a schedule</h2><p>Runs and reports back every time.</p></div>{list(rest)}</>}
        {watch.length > 0 && <><div className="sech"><h2>Watching quietly</h2><p>Checks in the background and only speaks up when something changes.</p></div>{list(watch)}</>}
        {!!tasks?.length && <div className="legend">{LEGEND.map(([c, l]) => <span key={c}><span className="runs"><i className={c} /></span>{l}</span>)}</div>}
      </div></div>
    </>
  );
}
