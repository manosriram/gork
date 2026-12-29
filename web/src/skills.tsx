import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { Icon, isIcon } from "./icons";
import { go, link } from "./route";
import { attempt, load, toast, useStore } from "./store";
import type { Bot, Model } from "./types";
import { Act, cliState, Dot, Empty, Face, Field, Head, Md, Spin, State, Sure, Switch } from "./ui";
import { about } from "./util";

const TOOLS: [string, string][] = [["email", "Email"], ["calendar", "Calendar"], ["browser", "Browser"], ["payments", "Payments"], ["reminders", "Reminders"], ["machines", "Shell"], ["files", "Files"], ["google", "Google Workspace"], ["phone", "Phone"], ["photos", "Photos"], ["tools", "Utilities"], ["swiggy", "Swiggy"]];
const ACTING: [string, string, string][] = [["ask", "Ask me first", "Checks with you before every action."], ["balanced", "Ask if it's big", "Acts on its own, and asks before anything big."], ["auto", "Just do it", "Gets it done, and only asks before paying."]];
const CLIS: [string, string][] = [["claude-code", "Claude Code"], ["agy", "Antigravity"], ["opencode", "OpenCode"]];
/** Which CLI runs a model: "claude-code:opus" says so, and OpenCode's go without a prefix. */
export const cliOf = (model: string) => (model.startsWith("claude-code:") ? "claude-code" : model.startsWith("agy:") ? "agy" : "opencode");
export const plainModel = (m: Model | undefined, id: string) => (m?.name ?? id).replace(/^(Claude Code|Antigravity|OpenCode)( Go)?\s*[:·–-]\s*/i, "");

type Look = Pick<Bot, "name" | "persona" | "use_for" | "skills" | "autonomy" | "auto_mode" | "native_tools" | "model"> & { icon?: string };
const lookOf = (b: Bot): Look => ({ name: b.name, persona: b.persona, use_for: b.use_for, skills: b.skills, autonomy: b.autonomy, auto_mode: !!b.auto_mode, native_tools: !!b.native_tools, model: b.model });
const BLANK: Look = { name: "", persona: "", use_for: "", skills: [], autonomy: "balanced", auto_mode: false, native_tools: false, model: null };

export function Skills({ id }: { id: string }) {
  const bots = useStore((s) => s.bots);
  const list = [...(bots ?? [])].sort((a, b) => b.is_master - a.is_master);
  const bot = bots?.find((b) => b.id === id);
  // On a phone the list is a page of its own; a wide window always has something open.
  const shown = bot ?? (id || matchMedia("(max-width:760px)").matches ? undefined : list.find((b) => !b.is_master) ?? list[0]);
  const turn = (b: Bot, enabled: boolean) => attempt(api(`/bots/${b.id}`, "PUT", { enabled })).then(() => load.bots());
  return (
    <>
      <Head title="Skills"><span className="grow" /><button type="button" className="btn pri" onClick={() => go("/skills/new")}><Icon n="plus" />New skill</button></Head>
      <div className="skw">
        <div className={`skl ${id ? "chosen" : ""}`}>
          {list.map((b) => (
            <div key={b.id} className={`ski ${shown?.id === b.id && id !== "new" ? "on" : ""}`}>
              <a {...link(`/skills/${b.id}`)} aria-current={shown?.id === b.id ? "true" : undefined}>
                {b.is_master ? <Face size={20} /> : <Icon n={isIcon(b.icon) ? b.icon : "spark"} />}
                <span className="grow min-w-0"><b>{b.name}</b><small>{b.is_master ? "Every job starts here" : about(b)}</small></span>
              </a>
              {!b.is_master && <Switch on={!!b.enabled} label={`${b.name} on`} set={(on) => void turn(b, on)} />}
            </div>
          ))}
        </div>
        <div className="ske">
          {id && <button type="button" className="link back" onClick={() => go("/skills")}>All skills</button>}
          {id === "new" ? <New /> : shown ? <Editor key={shown.id} bot={shown} /> : id && bots ? <Empty>This skill is gone.</Empty> : null}
        </div>
      </div>
    </>
  );
}

function New() {
  const [idea, setIdea] = useState(""), [draft, setDraft] = useState<Look | null>(null), [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    const ok = await attempt(api<Look>("/bots/draft", "POST", { idea }).then((d) => setDraft({ ...BLANK, ...d })));
    setBusy(false);
    return ok;
  };
  if (draft) return <Editor start={draft} />;
  return (
    <form className="max-w-xl" onSubmit={(e) => (e.preventDefault(), idea.trim() && !busy && void make())}>
      <div className="sktop"><div><h2>What should Gork do your way?</h2><p>Say it in a sentence. Gork drafts the skill, and nothing is saved until you've looked it over.</p></div></div>
      <textarea className="in" rows={4} aria-label="What should Gork do your way?" placeholder="When I plan trips, compare the total price with bags and prefer morning flights" value={idea} onChange={(e) => setIdea(e.target.value)} maxLength={500} autoFocus />
      <div className="act mt-3"><button className="btn pri" disabled={!idea.trim() || busy}>{busy && <Spin />}{busy ? "Drafting" : "Draft it"}</button><button type="button" className="btn" onClick={() => setDraft(BLANK)}>Fill it in myself</button></div>
    </form>
  );
}

function Editor({ bot, start }: { bot?: Bot; start?: Look }) {
  const settings = useStore((s) => s.settings), clis = useStore((s) => s.clis);
  const saved = useMemo(() => (bot ? lookOf(bot) : null), [bot]);
  const [d, setD] = useState<Look>(() => start ?? saved!);
  const [touched, setTouched] = useState(!bot);
  const [ask, setAsk] = useState(""), [said, setSaid] = useState<{ text: string; before: Look } | null>(null), [asking, setAsking] = useState(false);
  // Another device changed it: follow along, unless you're in the middle of changing it here.
  useEffect(() => { if (saved && !touched) setD(saved); }, [saved]);
  const put = (p: Partial<Look>) => (setD((x) => ({ ...x, ...p })), setTouched(true));
  const dirty = !saved || JSON.stringify(d) !== JSON.stringify(saved);
  useEffect(() => {
    if (!dirty || !bot) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", stay);
    return () => removeEventListener("beforeunload", stay);
  }, [dirty, bot]);
  const master = !!bot?.is_master;

  const save = async () => {
    const body: Partial<Look> = { ...d };
    if (master) delete body.skills, delete body.name;
    const ok = await attempt(api<Bot>(bot ? `/bots/${bot.id}` : "/bots", bot ? "PUT" : "POST", body).then(async (b) => {
      await load.bots();
      setTouched(false), setSaid(null);
      if (!bot) go(`/skills/${b.id}`, { replace: true });
    }));
    if (ok) toast("Saved");
  };
  const revise = async () => {
    setAsking(true);
    const before = d;
    await attempt(api(`/bots/${bot!.id}/revise`, "POST", { ask, ...d }).then((r) => {
      put({ persona: r.persona, use_for: r.use_for, skills: r.skills, autonomy: r.autonomy });
      setSaid({ text: r.said, before }), setAsk("");
    }));
    setAsking(false);
  };
  const tool = (t: string) => {
    const has = d.skills.includes(t);
    put({ skills: has ? d.skills.filter((x) => x !== t && !(t === "browser" && x === "payments")) : [...d.skills, t] }); // payments happen in the browser
  };
  const models = settings?.models ?? [], name = (id: string) => plainModel(models.find((m) => m.id === id), id);
  const dflt = settings?.model ?? "", cli = d.model ? cliOf(d.model) : "", runs = clis?.find((c) => c.id === cliOf(d.model ?? dflt));
  const own = models.filter((m) => cliOf(m.id) === cli);
  return (
    <div className="max-w-4xl">
      <div className="sktop">
        {master && <Face size={44} />}
        <div className="grow min-w-0">
          <h2>{bot?.name ?? (d.name || "New skill")}</h2>
          <p>{master ? "Takes every job, does it, or hands it to a skill." : !bot ? "Look it over, then save it." : bot.enabled ? `On. Gork can pick it by itself, or you can type @${bot.name}.` : "Off. Gork won't use it until you turn it on."}</p>
        </div>
        {bot && dirty && <button type="button" className="btn" onClick={() => (setD(saved!), setTouched(false), setSaid(null))}>Discard</button>}
        <Act className="btn pri" disabled={!dirty || !d.name.trim() || !d.persona.trim()} run={save}>{bot ? "Save changes" : "Save skill"}</Act>
      </div>

      {bot && (
        <form className="talk" onSubmit={(e) => (e.preventDefault(), ask.trim() && !asking && void revise())}>
          <Icon n="spark" className="text-ink2" />
          <input value={ask} onChange={(e) => setAsk(e.target.value)} maxLength={1000} placeholder={master ? "Change how Gork works, like “keep replies shorter”" : "Change it in your own words, like “never email anyone after 9 PM”"} aria-label="Change it in your own words" />
          <button className="btn s" disabled={!ask.trim() || asking}>{asking && <Spin />}{asking ? "Changing" : "Change"}</button>
        </form>
      )}
      {said && <div className="said" role="status"><Icon n="check" className="c-teal" /><span className="grow">{said.text} Look it over, then save.</span><button type="button" className="link" onClick={() => (setD(said.before), setSaid(null))}>Undo</button></div>}

      {!master && (
        <div className="two fld">
          <Field label="Name"><input className="in" value={d.name} maxLength={40} placeholder="Trip planning" onChange={(e) => put({ name: e.target.value })} /></Field>
          <Field label="Use it for"><input className="in" value={d.use_for} maxLength={120} placeholder={(bot && about(bot)) || "Flights, stays and trip prices"} onChange={(e) => put({ use_for: e.target.value })} /></Field>
        </div>
      )}

      <div className="fld">
        <h3 id="how">{master ? "How Gork works" : "What to do"}</h3>
        <div className="md">
          <div><div className="cap">Markdown</div><textarea aria-labelledby="how" spellCheck={false} value={d.persona} maxLength={4000} onChange={(e) => put({ persona: e.target.value })} /></div>
          <div><div className="cap">Preview</div><div className="prev"><Md text={d.persona} /></div></div>
        </div>
      </div>

      {!master && (
        <div className="fld">
          <h3>Tools it can use</h3>
          <div className="tools">
            {TOOLS.map(([t, l]) => {
              const on = d.skills.includes(t), locked = t === "payments" && !d.skills.includes("browser");
              return <button type="button" key={t} className="tool" aria-pressed={on} disabled={locked} title={locked ? "Turn on Browser first: payments happen in the browser." : undefined} onClick={() => tool(t)}>{on && <Icon n="check" />}{l}</button>;
            })}
          </div>
        </div>
      )}

      <div className="fld">
        <h3 id="cli">Runs on</h3>
        <div className="clis four" role="radiogroup" aria-labelledby="cli">
          <button type="button" role="radio" aria-checked={!cli} onClick={() => put({ model: null })}><b>Default</b><State tone="mute">{dflt ? name(dflt) : "–"}</State></button>
          {CLIS.map(([id, label]) => {
            const c = clis?.find((x) => x.id === id), first = models.find((m) => cliOf(m.id) === id);
            return (
              <button type="button" role="radio" key={id} aria-checked={cli === id} disabled={!first && cli !== id} onClick={() => cli !== id && first && put({ model: cliOf(dflt) === id ? dflt : first.id })}>
                <b>{label}</b>{c ? <State tone={cliState(c)[0]}><Dot />{cliState(c)[1]}</State> : <State tone="mute">Checking</State>}
              </button>
            );
          })}
        </div>
        {runs && runs.status !== "healthy" && <p className="hint">{runs.name} isn't ready ({cliState(runs)[1].toLowerCase()}), so jobs for this skill fail until it is. <a className="link" {...link("/settings")}>Fix it in Settings</a></p>}
      </div>

      <div className="two">
        <div className="fld">
          <label className="h" htmlFor="mdl">Model</label>
          <select id="mdl" className="w-full" value={d.model ?? ""} disabled={!cli} onChange={(e) => put({ model: e.target.value })}>
            {!cli && <option value="">{dflt ? name(dflt) : "Default"}</option>}
            {cli && !own.some((m) => m.id === d.model) && <option value={d.model!}>{name(d.model!)}</option>}
            {own.map((m) => <option key={m.id} value={m.id}>{plainModel(m, m.id)}</option>)}
          </select>
          {!cli && <p className="hint">The default for new jobs. Change it in Settings.</p>}
        </div>
        <div className="fld">
          <label className="h" htmlFor="aut">Before acting</label>
          <select id="aut" className="w-full" value={d.autonomy} onChange={(e) => put({ autonomy: e.target.value })}>{ACTING.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <p className="hint">{ACTING.find(([v]) => v === d.autonomy)?.[2]}</p>
        </div>
      </div>

      <div className="opt"><Switch on={d.auto_mode} label="Run commands without asking" set={(auto_mode) => put({ auto_mode })} /><div><b>Run commands without asking</b><p>Reading key files (.ssh, .env) still asks, and sudo is never used.</p></div></div>
      {cliOf(d.model ?? dflt) !== "opencode" && <div className="opt"><Switch on={d.native_tools} label="Let the CLI use its own tools" set={(native_tools) => put({ native_tools })} /><div><b>Let the CLI use its own tools</b><p>It may also read files, run commands and search the web by itself. Each use asks first, unless commands run without asking.</p></div></div>}

      {bot && !master && <div className="mt-6"><Sure className="btn no" icon="trash" ask="Delete this skill and its chats?" run={async () => { if (await attempt(api(`/bots/${bot.id}`, "DELETE"))) go("/skills", { replace: true }), await load.bots(); }}>Delete skill</Sure></div>}
    </div>
  );
}
