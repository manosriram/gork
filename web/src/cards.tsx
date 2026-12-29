import { useMemo, useState } from "react";
import { renderSVG } from "uqr";
import { api } from "./api";
import { Icon, isIcon, type IconName } from "./icons";
import { link } from "./route";
import { attempt, load, useStore } from "./store";
import type { Approval, Delegation, FileRef, PlanStep, ShellCard, Step } from "./types";
import { Act, Md, Spin } from "./ui";
import { askParts, isPicture, size } from "./util";

export const StepMark = ({ status }: { status: Step["status"] | "waiting" }) =>
  status === "done" ? <Icon n="check" className="c-teal" /> : status === "error" ? <Icon n="x" className="c-rose" /> : status === "waiting" ? <Icon n="clock" className="c-amber" /> : <span className="c-teal"><Spin /></span>;

/** What was done for a reply: one line that opens into the steps. */
export function Steps({ steps, live, waiting }: { steps: Step[]; live?: boolean; waiting?: boolean }) {
  const [open, setOpen] = useState(!!live);
  const bad = steps.filter((s) => s.status === "error").length;
  if (!steps.length) return null;
  return (
    <div className="steps">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon n="chev" className="chev" />
        <span className="grow">{steps.length} step{steps.length > 1 ? "s" : ""}</span>
        {waiting ? <span className="st amber">waiting for you</span> : bad ? <span className="st mute">{bad} didn't work</span> : null}
      </button>
      {open && steps.map((s, i) => (
        <div className="step" key={s.id}>
          <StepMark status={s.status === "running" ? (waiting && i === steps.length - 1 ? "waiting" : live ? "running" : "error") : s.status} />
          <span className="name">{s.label}</span>{s.detail && <span className="d cut">{s.detail}</span>}
        </div>
      ))}
    </div>
  );
}

const KIND: Record<string, IconName> = { email: "mail", calendar: "calendar", browser: "globe", handoff: "globe", phone: "phone", payment: "card", bots: "spark", skill: "spark", question: "at", files: "folder" };

function Rows({ rows, rest, code }: { rows: [string, string][]; rest: string; code?: boolean }) {
  return (
    <>
      {rows.length > 0 && <dl>{rows.map(([k, v]) => <div key={k} className="contents"><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      {rest && (code ? <pre className="code">{rest}</pre> : <p className="rest">{rest}</p>)}
    </>
  );
}

/** Something waiting for the user: a yes or no, or a question with choices. */
export function Ask({ a, openBrowser }: { a: Approval; openBrowser: (id: number) => void }) {
  const [own, setOwn] = useState("");
  const { title, rows, rest } = askParts(a);
  const say = (body: object) => attempt(api(`/approvals/${a.id}`, "POST", body)).then(() => Promise.all([load.approvals(), load.jobs()]));
  const helper = a.bot_id !== "gork" && a.bot_name;
  return (
    <div className="ask" role="group" aria-label={title}>
      <div className="hd"><Icon n="clock" />{a.kind === "question" ? "Needs your answer" : a.kind === "handoff" ? "Your turn" : "Needs your approval"}{helper && <span className="at">@{helper}</span>}</div>
      <h2>{title}</h2>
      <Rows rows={rows} rest={rest} code={!a.kind} />
      {a.kind === "payment" && <p className="warn">{a.reason === title ? "This spends money." : a.reason}</p>}
      {a.kind === "question" ? (
        <>
          {!!a.options?.length && <div className="act">{a.options.map((o) => <Act key={o} run={() => say({ answer: o })}>{o}</Act>)}</div>}
          {(a.allow_other || !a.options?.length) && (
            <form className="act" onSubmit={(e) => (e.preventDefault(), own.trim() && void say({ answer: own.trim() }))}>
              <input className="in grow" placeholder={a.options?.length ? "Or your own answer" : "Your answer"} aria-label="Your answer" value={own} maxLength={500} onChange={(e) => setOwn(e.target.value)} />
              <button className="btn ok" disabled={!own.trim()}>Answer</button>
            </form>
          )}
          <div className="act"><Act className="btn s no" run={() => say({ approve: false })}>Skip</Act></div>
        </>
      ) : (
        <div className="act">
          {a.kind === "handoff" && <button type="button" className="btn pri" onClick={() => openBrowser(a.conversation_id)}><Icon n="globe" />Open the browser</button>}
          <Act className="btn ok" run={() => say({ approve: true })}>{a.kind === "handoff" ? "I'm done" : a.kind === "payment" ? "Approve payment" : "Approve"}</Act>
          <Act className="btn no" run={() => say({ approve: false })}>{a.kind === "handoff" ? "Can't do it" : "Deny"}</Act>
        </div>
      )}
    </div>
  );
}

/** What came of a command, a mail, a payment…: one line that opens into the details. */
export function Done({ c, retry }: { c: ShellCard; retry?: () => void }) {
  const [open, setOpen] = useState(false);
  const qr = useMemo(() => (c.pay_url && c.status === "running" ? `data:image/svg+xml,${encodeURIComponent(renderSVG(c.pay_url, { border: 2 }))}` : null), [c.pay_url, c.status]);
  const { title, rows, rest } = askParts(c);
  const failed = c.status === "done" && c.exit_code != null && c.exit_code !== 0;
  const [tone, word] = c.interrupted ? ["rose", "Interrupted"] : c.status === "denied" ? ["rose", c.kind === "question" ? "Skipped" : "You said no"] : c.status === "stopped" ? ["mute", "Stopped"] : c.status === "running" ? ["teal", "Running"] : failed ? ["rose", `Failed (${c.exit_code})`] : ["teal", c.kind === "question" ? "Answered" : "Done"];
  if (c.interrupted)
    return (
      <div className="ask denied">
        <div className="hd"><Icon n="warn" />Interrupted</div>
        <h2>{title}</h2>
        <Rows rows={rows} rest={rest} code={!c.kind} />
        <div className="res">Gork restarted before you answered, so this didn't happen.</div>
        {retry && <div className="act"><button type="button" className="btn" onClick={retry}><Icon n="repeat" />Try again</button></div>}
      </div>
    );
  return (
    <div className="steps">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon n="chev" className="chev" /><Icon n={c.kind ? KIND[c.kind] ?? "spark" : "term"} className="text-ink2" />
        <span className="grow cut">{title}</span>
        <span className={`st ${tone}`}>{c.status === "running" && <Spin />}{word}</span>
      </button>
      {qr && <div className="qr"><img src={qr} alt="UPI payment code" width={196} height={196} /><p>Scan it with any UPI app. <a className="link" href={c.pay_url}>Open it on this phone</a></p></div>}
      {open && <div className="inside"><Rows rows={rows} rest={rest} code={!c.kind} />{c.output && <pre className="code">{c.output}</pre>}</div>}
    </div>
  );
}

/** Work handed to a skill, with its answer when the reply doesn't already carry it. */
export function Handed({ d, status, shown }: { d: Delegation & { status?: string }; status?: string; shown?: boolean }) {
  const bot = useStore((s) => s.bots)?.find((b) => b.id === d.bot);
  const [open, setOpen] = useState(false);
  const working = status === "working";
  return (
    <div className="steps">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon n="chev" className="chev" /><Icon n={bot && isIcon(bot.icon) ? bot.icon : "spark"} className="text-ink2" />
        <span className="grow cut">@{bot?.name ?? d.bot}{d.part ? `: ${d.task}` : ""}</span>
        <span className={`st ${working ? "teal" : /^Error/.test(d.result) ? "rose" : "mute"}`}>{working ? <><Spin />Working</> : /^Error/.test(d.result) ? "Didn't work" : "Done"}</span>
      </button>
      {(open || (working && d.result)) && <div className="inside">{shown ? <p className="text-ink2">Its answer is the reply below.</p> : d.result ? <Md text={d.result} /> : <p className="text-ink2">Nothing back yet.</p>}</div>}
    </div>
  );
}

export const Files = ({ files }: { files: FileRef[] }) => {
  const pics = files.filter(isPicture), rest = files.filter((f) => !isPicture(f));
  return (
    <>
      {pics.length > 0 && <div className="pics">{pics.map((f) => <a key={f.url} href={f.url.startsWith("/api/photos/") ? `${f.url}?size=preview` : f.url} target="_blank" rel="noreferrer"><img src={f.url} alt={f.name} loading="lazy" /></a>)}</div>}
      {rest.length > 0 && <div className="files out">{rest.map((f) => <a key={f.url} href={f.url} download={f.name}><Icon n="dl" /><span className="cut max-w-64">{f.name}</span><small>{size(f.size)}</small></a>)}</div>}
    </>
  );
};

export const PlanList = ({ plan }: { plan: PlanStep[] }) => (
  <ul className="tl">{plan.map((p, i) => <li key={i}>{p.status === "doing" ? <span className="c-teal"><Spin /></span> : <Icon n={p.status === "done" ? "check" : "minus"} className={p.status === "done" ? "c-teal" : "text-ink3"} />}<span>{p.title}</span></li>)}</ul>
);

export const Scheduled = ({ t }: { t: { id: number; title: string; when: string } }) => (
  <a className="sched" {...link(`/repeats/${t.id}`)}><Icon n="repeat" /><b className="cut">{t.title}</b><span>{t.when}</span></a>
);
