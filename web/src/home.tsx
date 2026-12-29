import { useMemo, useState } from "react";
import { api } from "./api";
import { Composer, type Draft } from "./composer";
import { Icon, isIcon, type IconName } from "./icons";
import { begin } from "./job";
import { go, link, takeCarried } from "./route";
import { attempt, load, useStore } from "./store";
import type { Bot } from "./types";
import { Empty, Face, Head } from "./ui";
import { dayTime, greeting } from "./util";

// What to try, by what a skill can do.
const IDEAS: Record<string, string> = { email: "what did I miss today?", machines: "check the backups", calendar: "what's on tomorrow?", browser: "book a table for two on Friday", photos: "find photos from last weekend", files: "find the latest invoice", swiggy: "order something light for dinner" };

function ideas(bots: Bot[]): [IconName, string][] {
  const out: [IconName, string][] = [], used = new Set<string>();
  for (const [k, idea] of Object.entries(IDEAS)) {
    // The skill with the fewest tools is the one made for it.
    const b = bots.filter((x) => !x.is_master && x.enabled && x.skills.includes(k)).sort((x, y) => x.skills.length - y.skills.length)[0];
    if (!b || used.has(b.id) || out.length === 3) continue;
    used.add(b.id), out.push([isIcon(b.icon) ? b.icon : "spark", `@${b.name} ${idea}`]);
  }
  return [...out, ["repeat", "Remind me to call the bank at 10"]];
}

export async function startJob(d: Draft): Promise<boolean> {
  return attempt((async () => {
    const c = await api<{ id: number }>("/bots/gork/conversations", "POST", d.incognito ? { incognito: true } : {});
    begin(c.id, d);
    go(`/job/${c.id}`);
    void load.jobs();
  })());
}

export function Home() {
  const [start, setStart] = useState(() => takeCarried() ?? "");
  const bots = useStore((s) => s.bots), tasks = useStore((s) => s.tasks), clis = useStore((s) => s.clis);
  const next = useMemo(() => (tasks ?? []).filter((t) => t.enabled && t.next_run_at).sort((a, b) => a.next_run_at! - b.next_run_at!).slice(0, 4), [tasks]);
  return (
    <>
      <Head title="New job" />
      <div className="scroll">
        <div className="home">
          <div className="hello"><Face size={68} /><div><h1>{greeting()}</h1><p>What should I take care of?</p></div></div>
          {clis && !clis.some((c) => c.status === "healthy") && (
            <a className="banner" {...link("/settings")}><Icon n="warn" /><span className="grow">Gork needs an agent CLI to think with, and none is ready. Set one up in Settings.</span><Icon n="chev" /></a>
          )}
          <Composer where="home" placeholder="Describe a job, or type @ to pick a skill" start={start} send={startJob} />
          <div className="chips">{ideas(bots ?? []).map(([icon, t]) => <button key={t} type="button" className="chip" onClick={() => (setStart(""), requestAnimationFrame(() => setStart(t)))}><Icon n={icon} />{t}</button>)}</div>
          <section className="mt-13">
            <div className="sech"><h2 className="grow">Coming up</h2><a className="link" {...link("/repeats")}>All repeats</a></div>
            {next.map((t) => (
              <a key={t.id} className="up" {...link(`/repeats/${t.id}`)}>
                <span className="when">{dayTime(new Date(t.next_run_at!))}</span><b className="grow cut font-semibold!">{t.title}</b><small>{t.condition ? "Quiet check" : t.action === "remind" ? "Reminder" : t.when.split(" · ")[0]}</small>
              </a>
            ))}
            {tasks && !next.length && <Empty>Nothing is scheduled. Ask for something "every morning" and it shows up here.</Empty>}
          </section>
        </div>
      </div>
    </>
  );
}
