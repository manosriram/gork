import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { Icon, type IconName } from "./icons";
import { link } from "./route";
import { jobLimit, moreJobs, useStore } from "./store";
import type { Job } from "./types";
import { Dot, Face, Spin } from "./ui";
import { groupJobs } from "./util";

const PAGES: [string, IconName, string][] = [["/", "plus", "New job"], ["/repeats", "repeat", "Repeats"], ["/skills", "spark", "Skills"], ["/settings", "gear", "Settings & CLIs"]];

const Mark = ({ j }: { j: Job }) =>
  j.state === "waiting" ? <span className="glyph g-amber"><Dot /></span>
  : j.state === "working" ? <span className="glyph g-teal"><Spin /></span>
  : <span className={`glyph ${j.state === "failed" ? "g-rose" : ""}`}><Icon n={j.state === "failed" ? "x" : "check"} /></span>;

export function Sidebar({ path }: { path: string }) {
  const jobs = useStore((s) => s.jobs), online = useStore((s) => s.online), host = useStore((s) => s.host), clis = useStore((s) => s.clis), approvals = useStore((s) => s.approvals);
  const [q, setQ] = useState<string | null>(null);
  const [found, setFound] = useState<Job[] | null>(null);
  const [all, setAll] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const words = q?.trim() ?? "";
  useEffect(() => {
    if (!words) return setFound(null);
    let on = true;
    const t = setTimeout(() => void api<Job[]>(`/conversations?limit=50&q=${encodeURIComponent(words)}`).then((r) => on && setFound(r), () => {}), 200);
    return () => ((on = false), clearTimeout(t));
  }, [words]);
  useEffect(() => { if (q === "") box.current?.focus(); }, [q === null]);

  const groups = found ? [{ name: found.length ? "Found" : "Nothing found", jobs: found }] : groupJobs(jobs ?? []);
  const tag = (j: Job) => {
    const a = approvals.find((x) => x.conversation_id === j.id || j.helpers.some((h) => h.id === x.conversation_id));
    return a?.kind === "question" ? "Answer" : a?.kind === "handoff" ? "Your turn" : "Approve";
  };
  const ok = clis?.filter((c) => c.status === "healthy").length ?? 0;
  return (
    <aside className="side" aria-label="Jobs">
      <div className="ws">
        <Face size={34} mood={jobs?.some((j) => j.state === "waiting") ? "waiting" : jobs?.some((j) => j.state === "working") ? "working" : "idle"} />
        <div className="cut grow"><b>Gork</b>{host && <span> · {host}</span>}</div>
        <button type="button" className="sib" aria-label={q === null ? "Search jobs" : "Close search"} onClick={() => setQ(q === null ? "" : null)}><Icon n={q === null ? "search" : "x"} /></button>
      </div>
      <nav className="nav" aria-label="Pages and jobs">
        {q !== null && <input ref={box} className="find" type="search" placeholder="Search jobs" aria-label="Search jobs" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ(null)} />}
        {q === null && PAGES.map(([to, icon, name]) => (
          <a key={to} {...link(to)} aria-current={path === to || (to !== "/" && path.startsWith(to)) ? "page" : undefined}><span className="glyph"><Icon n={icon} /></span>{name}</a>
        ))}
        {groups.map((g) => {
          const cut = g.name === "Earlier" && !all;
          return (
            <section key={g.name}>
              <h3>{g.name}</h3>
              {(cut ? g.jobs.slice(0, 15) : g.jobs).map((j) => (
                <a key={j.id} {...link(`/job/${j.id}`)} className={j.state === "waiting" ? "needs" : ""} aria-current={path === `/job/${j.id}` ? "page" : undefined} title={j.note ? `${j.title}\n${j.note}` : j.title}>
                  <Mark j={j} />
                  <span className="grow cut">{j.title}</span>
                  {j.state === "waiting" && <span className="tag">{tag(j)}</span>}
                </a>
              ))}
              {g.name === "Earlier" && (cut ? g.jobs.length > 15 : (jobs?.length ?? 0) >= jobLimit()) && (
                <button type="button" onClick={() => (cut ? setAll(true) : void moreJobs())}><span className="glyph"><Icon n="more" /></span>Show more</button>
              )}
            </section>
          );
        })}
      </nav>
      <a className="foot" {...link("/settings")}>
        <span className={online ? (ok ? "g-teal" : "g-amber") : online === null ? "" : "g-rose"}><Dot /></span>
        {online === false ? "Can't reach Gork. Trying again" : online === null || !clis ? "Connecting" : `Connected, ${ok} of ${clis.length} CLIs healthy`}
      </a>
    </aside>
  );
}
