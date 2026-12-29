import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, stream } from "./api";
import { Icon, type IconName } from "./icons";
import { cliOf, plainModel } from "./skills";
import { attempt, load, setClis, toast, useStore } from "./store";
import { applyTheme, theme, type Theme } from "./theme";
import type { Cli, Integration, Model } from "./types";
import { Act, cliState, Command, Dot, Field, Head, Spin, State, Sure, Switch } from "./ui";

const ICON: Record<string, IconName> = { google: "grid", email: "mail", immich: "photo", phone: "phone", backrest: "server", gatus: "heart", copyparty: "folder", web: "search", swiggy: "food", cards: "card" };
const FORMS: Partial<Record<string, (p: { done: () => void }) => ReactNode>> = { google: Google, email: Email, immich: Immich, web: Brave, swiggy: Swiggy, cards: Cards, phone: Phone };

export function Settings() {
  const all = useStore((s) => s.integrations);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <Head title="Settings & CLIs" />
      <div className="scroll"><div className="setg">
        <div className="brain"><Brain /></div>
        <div>
          <section className="mb-8">
            <div className="sech"><h2>Connections</h2></div>
            {!all && <p className="note flex items-center gap-2"><Spin />Checking</p>}
            {all?.filter((c) => c.id !== "brain").map((c) => <Connection key={c.id} c={c} open={open === c.id} toggle={() => setOpen(open === c.id ? null : c.id)} />)}
          </section>
          <Memory />
          <Here />
        </div>
      </div></div>
    </>
  );
}

function Connection({ c, open, toggle }: { c: Integration; open: boolean; toggle: () => void }) {
  const Form = FORMS[c.id];
  return (
    <div className="conbox">
      <div className="con">
        <Icon n={ICON[c.id] ?? "globe"} />
        <div className="grow min-w-0"><b>{c.name}</b><small>{c.detail}</small></div>
        {c.status !== "off" && <State tone={c.status === "connected" ? "teal" : "amber"}><Dot />{c.status === "connected" ? "Connected" : "Needs a look"}</State>}
        {Form && <button type="button" className="btn s" aria-expanded={open} onClick={toggle}>{open ? "Close" : c.id === "phone" ? "How to" : c.status === "off" ? "Connect" : "Manage"}</button>}
      </div>
      {open && Form && <div className="conform"><Form done={() => void load.integrations()} /></div>}
    </div>
  );
}

/** A form's values and a submit that shows when it's working. */
function useForm<T extends Record<string, string>>(start: T, run: (v: T) => Promise<unknown>) {
  const [v, setV] = useState(start), [busy, setBusy] = useState(false);
  const bind = (k: keyof T) => ({ className: "in", value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setV((x) => ({ ...x, [k]: e.target.value })) });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    if (await attempt(run(v))) setV(start);
    setBusy(false);
  };
  return { v, setV, bind, submit, busy };
}
const Save = ({ busy, children, disabled }: { busy: boolean; children: ReactNode; disabled?: boolean }) => <div><button className="btn pri s" disabled={busy || disabled}>{busy && <Spin />}{children}</button></div>;
const secretly = { type: "password", autoComplete: "off" } as const;
const Row = ({ name, note, warn, ask, remove }: { name: string; note?: ReactNode; warn?: boolean; ask: string; remove: () => Promise<unknown> }) => (
  <div className="acct"><div className="grow min-w-0"><b className="cut">{name}</b>{note && <small className={warn ? "c-amber" : ""}>{note}</small>}</div><Sure className="ib" icon="trash" label={`Remove ${name}`} ask={ask} run={remove} /></div>
);

/** Sign-in on another site that only comes back to the server's own address: open it, then paste where it ended up. */
function SignIn({ path, name, redirect, done }: { path: string; name: string; redirect: string; done: () => void }) {
  const [url, setUrl] = useState(""), f = useForm({ url: "" }, (v) => api(`/${path}/finish`, "POST", v).then(() => (setUrl(""), toast(`${name} is connected`), done())));
  const local = ["127.0.0.1", "localhost"].includes(location.hostname);
  if (!url)
    return <div><Act className="btn pri s" run={() => attempt(api<{ url: string }>(`/${path}/connect`, "POST", { redirect }).then((r) => setUrl(r.url)))}>Sign in with {name}</Act></div>;
  return (
    <form className="grid gap-3" onSubmit={f.submit}>
      <ol className="howto">
        <li><a className="link" href={url} target="_blank" rel="noreferrer">Open {name}'s sign-in</a> and allow access.</li>
        <li>{local ? "If it ends on a page that says Connected, you're done." : "It ends on a page that doesn't load. That's expected."} {local ? "Otherwise copy" : "Copy"} that page's whole address.</li>
        <li>Paste it here.</li>
      </ol>
      <Field label="The address it ended on"><input {...f.bind("url")} placeholder={`${redirect}?state=…`} autoComplete="off" /></Field>
      <div className="flex gap-2"><Save busy={f.busy} disabled={!f.v.url.trim()}>Finish</Save><button type="button" className="btn s" onClick={() => (setUrl(""), done())}>{local ? "Done" : "Cancel"}</button></div>
    </form>
  );
}
const PORT = 7790; // any port does: nothing has to listen where the address is pasted

function Google({ done }: { done: () => void }) {
  const [g, setG] = useState<{ client_id: string | null; accounts: { email: string; drive?: boolean; needs_reconnect?: boolean; storage?: string }[] } | null>(null);
  const look = useCallback(() => void attempt(api("/google").then(setG)), []);
  useEffect(look, [look]);
  const again = () => (look(), done());
  const f = useForm({ client_id: "", client_secret: "" }, (v) => api("/google/client", "PUT", v).then(again));
  if (!g) return <Spin />;
  if (!g.client_id)
    return (
      <form className="grid gap-3" onSubmit={f.submit}>
        <p>Gork signs in to Google as an app of your own. In <a className="link" href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">Google Cloud credentials</a>, make an OAuth client of type <b>Desktop app</b> and paste it here.</p>
        <Field label="Client ID"><input {...f.bind("client_id")} autoComplete="off" required /></Field>
        <Field label="Client secret"><input {...f.bind("client_secret")} {...secretly} required /></Field>
        <Save busy={f.busy}>Save</Save>
      </form>
    );
  return (
    <div className="grid gap-3">
      {g.accounts.map((a) => <Row key={a.email} name={a.email} warn={a.needs_reconnect} note={a.needs_reconnect ? "Signed out. Sign in again below" : [a.drive ? "Calendar and Drive" : "Calendar only", a.storage].filter(Boolean).join(", ")} ask="Remove it?" remove={() => attempt(api(`/google/accounts/${encodeURIComponent(a.email)}`, "DELETE")).then(again)} />)}
      <SignIn path="google" name="Google" redirect={`http://127.0.0.1:${location.hostname === "127.0.0.1" ? location.port || PORT : PORT}/api/google/callback`} done={again} />
    </div>
  );
}

function Swiggy({ done }: { done: () => void }) {
  const on = useStore((s) => s.integrations)?.find((i) => i.id === "swiggy")?.status === "connected";
  if (on) return <Sure className="btn s" ask="Disconnect it?" run={() => attempt(api("/swiggy/connect", "DELETE")).then(done)}>Disconnect Swiggy</Sure>;
  return <SignIn path="swiggy" name="Swiggy" redirect={`http://localhost:${location.hostname === "localhost" ? location.port || PORT : PORT}/api/swiggy/callback`} done={done} />;
}

function Email({ done }: { done: () => void }) {
  const [m, setM] = useState<{ providers: { id: string; name: string; help: string }[]; accounts: { id: string; email: string; label: string }[] } | null>(null);
  const [provider, setProvider] = useState("gmail");
  const look = useCallback(() => void attempt(api("/mail").then(setM)), []);
  useEffect(look, [look]);
  const again = () => (look(), done());
  const f = useForm({ email: "", password: "", username: "", label: "", imap_host: "", imap_port: "993", smtp_host: "", smtp_port: "465" }, (v) => api("/mail/accounts", "POST", { provider, ...v }).then(() => (toast(`${v.email} is connected`), again())));
  if (!m) return <Spin />;
  return (
    <form className="grid gap-3" onSubmit={f.submit}>
      {m.accounts.map((a) => <Row key={a.id} name={a.email} note={a.label} ask="Remove it?" remove={() => attempt(api(`/mail/accounts/${encodeURIComponent(a.id)}`, "DELETE")).then(again)} />)}
      <Field label="Add an account" hint={m.providers.find((p) => p.id === provider)?.help}><select className="w-full" value={provider} onChange={(e) => setProvider(e.target.value)}>{m.providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
      <Field label="Email address"><input {...f.bind("email")} type="email" autoComplete="off" required /></Field>
      <Field label="App password"><input {...f.bind("password")} {...secretly} required /></Field>
      {provider === "custom" && (
        <>
          <Field label="Username, if it isn't the address"><input {...f.bind("username")} autoComplete="off" /></Field>
          <div className="pair"><Field label="IMAP server"><input {...f.bind("imap_host")} required /></Field><Field label="Port"><input {...f.bind("imap_port")} inputMode="numeric" required /></Field></div>
          <div className="pair"><Field label="SMTP server"><input {...f.bind("smtp_host")} required /></Field><Field label="Port"><input {...f.bind("smtp_port")} inputMode="numeric" required /></Field></div>
        </>
      )}
      <Save busy={f.busy}>{f.busy ? "Checking the login" : "Add account"}</Save>
    </form>
  );
}

function Cards({ done }: { done: () => void }) {
  const [cards, setCards] = useState<{ id: number; brand: string; last4: string; label?: string; exp_month?: number; exp_year?: number }[] | null>(null);
  const look = useCallback(() => void attempt(api("/cards").then(setCards)), []);
  useEffect(look, [look]);
  const again = () => (look(), done());
  const f = useForm({ number: "", exp: "", cvc: "", name: "", label: "" }, (v) => api("/cards", "POST", v).then(() => (toast("Card added"), again())));
  if (!cards) return <Spin />;
  return (
    <form className="grid gap-3" onSubmit={f.submit} autoComplete="off">
      {cards.map((c) => <Row key={c.id} name={`${c.brand} ending ${c.last4}`} note={c.label} ask="Remove it?" remove={() => attempt(api(`/cards/${c.id}`, "DELETE")).then(again)} />)}
      <p>Kept encrypted on the server. The AI never sees the number, and every payment asks you first.</p>
      <Field label="Card number"><input {...f.bind("number")} inputMode="numeric" autoComplete="off" required /></Field>
      <div className="flex gap-3"><Field label="Expires"><input {...f.bind("exp")} placeholder="MM/YY" autoComplete="off" required /></Field><Field label="CVC"><input {...f.bind("cvc")} {...secretly} inputMode="numeric" required /></Field></div>
      <Field label="Name on the card"><input {...f.bind("name")} autoComplete="off" /></Field>
      <Field label="What you call it"><input {...f.bind("label")} placeholder="Everyday card" autoComplete="off" /></Field>
      <Save busy={f.busy}>Add card</Save>
    </form>
  );
}

/** The phone connects to Gork, not the other way: this says where. */
function Phone() {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => void api<{ url?: string }>("/remote").then((r) => setUrl(r.url ?? ""), () => setUrl("")), []);
  return (
    <div className="grid gap-3">
      <p>Install <a className="link" href="https://github.com/manosriram/gork/releases/latest" target="_blank" rel="noreferrer">gork.apk</a> on the phone, turn on Tailscale there with the same account, and type this address in the app.</p>
      {url === null ? <Spin /> : url ? <Command text={url} /> : <p>Tailscale isn't running on this server yet. Start it, and the address shows here.</p>}
    </div>
  );
}

function Immich({ done }: { done: () => void }) {
  const on = useStore((s) => s.integrations)?.find((i) => i.id === "immich")?.status !== "off";
  const f = useForm({ url: "", key: "" }, (v) => api("/immich", "PUT", v).then(() => (toast("Immich is connected"), done())));
  return (
    <form className="grid gap-3" onSubmit={f.submit}>
      <Field label="Address"><input {...f.bind("url")} type="url" placeholder="http://homelab:2283" required /></Field>
      <Field label="API key" hint="In Immich: Account Settings, API Keys."><input {...f.bind("key")} {...secretly} required /></Field>
      <div className="flex gap-2"><Save busy={f.busy}>{on ? "Replace" : "Connect"}</Save>{on && <Sure className="btn s" ask="Disconnect it?" run={() => attempt(api("/immich", "PUT", { url: "" })).then(done)}>Disconnect</Sure>}</div>
    </form>
  );
}

function Brave({ done }: { done: () => void }) {
  const [w, setW] = useState<{ has_key: boolean; from_env: boolean } | null>(null);
  const look = useCallback(() => void attempt(api("/web").then(setW)), []);
  useEffect(look, [look]);
  const f = useForm({ key: "" }, (v) => api("/web/key", "PUT", v).then(() => (toast("Web search is on"), look(), done())));
  if (w?.from_env) return <p>The key comes from GORK_BRAVE_KEY on the server.</p>;
  return (
    <form className="grid gap-3" onSubmit={f.submit}>
      <Field label="API key" hint={<>Free from <a className="link" href="https://api-dashboard.search.brave.com/app/keys" target="_blank" rel="noreferrer">Brave Search</a>. Without it, Gork reads pages but can't search.</>}><input {...f.bind("key")} {...secretly} required /></Field>
      <div className="flex gap-2"><Save busy={f.busy}>{w?.has_key ? "Replace" : "Save"}</Save>{w?.has_key && <Sure className="btn s" ask="Remove the key?" run={() => attempt(api("/web/key", "PUT", { key: "" })).then(() => (look(), done()))}>Remove</Sure>}</div>
    </form>
  );
}

// ---- Brain ----

function Brain() {
  const clis = useStore((s) => s.clis), settings = useStore((s) => s.settings);
  const checkAll = () => attempt(api<Cli[]>("/clis/health/check?force=1", "POST").then(setClis)).then(() => load.settings());
  const groups = new Map<string, Model[]>();
  for (const m of settings?.models ?? []) groups.set(cliOf(m.id), [...(groups.get(cliOf(m.id)) ?? []), m]);
  const known = settings?.models.some((m) => m.id === settings.model);
  const put = (body: object) => attempt(api("/settings", "PUT", body)).then(async (ok) => (await load.settings(), ok && toast("Saved")));
  return (
    <section>
      <div className="sech"><h2>Agent CLIs</h2><p className="grow">Gork thinks with these, on your own subscriptions.</p><Act className="btn s" run={checkAll}>Check all</Act></div>
      <div className="list mb-0!">
        {!clis && <p className="note flex items-center gap-2 p-4 m-0!"><Spin />Checking</p>}
        {clis?.map((c) => <CliRow key={c.id} c={c} />)}
      </div>
      <div className="dflt">
        <label htmlFor="df">New jobs run on</label>
        <select id="df" value={settings?.model ?? ""} onChange={(e) => void put({ model: e.target.value })}>
          {settings && !known && <option value={settings.model}>{settings.model}</option>}
          {[...groups].map(([id, list]) => <optgroup key={id} label={clis?.find((c) => c.id === id)?.name ?? id}>{list.map((m) => <option key={m.id} value={m.id}>{plainModel(m, m.id)}</option>)}</optgroup>)}
        </select>
      </div>
      <div className="dflt">
        <label htmlFor="vis">Pictures</label>
        <select id="vis" value={settings?.vision ?? "auto"} onChange={(e) => void put({ vision: e.target.value })}><option value="auto">Send them if the model can see</option><option value="on">Always send them</option><option value="off">Never send them</option></select>
      </div>
    </section>
  );
}

function CliRow({ c }: { c: Cli }) {
  const [log, setLog] = useState<string[] | null>(null), [busy, setBusy] = useState(!!c.installing);
  const box = useRef<HTMLPreElement>(null);
  const [tone, word] = cliState({ ...c, installing: busy });
  const recheck = () => attempt(api<Cli[]>(`/clis/health/check?force=1&id=${c.id}`, "POST").then(setClis)).then(() => load.settings());
  const install = async () => {
    setBusy(true), setLog([]);
    let end: { ok: boolean; error?: string } | null = null;
    await attempt(stream(`/clis/${c.id}/install`, { method: "POST" }, (e) => (e.done ? (end = e) : typeof e.line === "string" && setLog((l) => [...(l ?? []), e.line].slice(-400)))));
    const r = end as { ok: boolean; error?: string } | null;
    if (r) toast(r.ok ? `${c.name} is installed` : r.error ?? "The install didn't finish", { bad: !r.ok });
    await recheck();
    setBusy(false);
  };
  useEffect(() => { if (c.installing) void install(); }, []); // started from another page or device: join its log
  useEffect(() => { box.current?.scrollTo(0, box.current.scrollHeight); }, [log]);
  return (
    <div className="cli" id={`cli-${c.id}`}>
      <div className="h">
        <b>{c.name}</b><State tone={tone}>{busy ? <Spin /> : <Dot />}{word}</State><span className="grow" />
        {c.installed ? <Act className="btn s" run={recheck}>Check</Act> : <button type="button" className="btn s pri" disabled={busy} onClick={install}><Icon n="dl" />{busy ? "Installing" : "Install"}</button>}
      </div>
      <div className="checks">
        <span><Icon n={c.installed ? "check" : "x"} className={c.installed ? "c-teal" : "c-rose"} />{c.installed ? c.version ? `Version ${c.version.replace(/^v/, "")}` : "Installed" : "Not on this server"}</span>
        {c.installed && <span><Icon n={c.signedIn ? "check" : c.signedIn === false ? "x" : "minus"} className={c.signedIn ? "c-teal" : "c-amber"} />{c.signedIn ? "Signed in" : c.signedIn === false ? (c.id === "opencode" ? "No key yet" : "Signed out") : "Couldn't tell if it's signed in"}</span>}
        {c.status === "healthy" && <span><Icon n="clock" />Answered in {c.latencyMs < 1000 ? `${c.latencyMs} ms` : `${(c.latencyMs / 1000).toFixed(1)} s`}</span>}
      </div>
      {c.error && c.status === "degraded" && !busy && <p className="note">{c.error}</p>}
      {c.installed && c.status === "needs_auth" && c.authHint && <><p className="note">Run this on the server, follow the link it prints, then press Check.</p><Command text={c.authHint} /></>}
      {c.id === "opencode" && c.installed && <Key />}
      {log && <pre className="log2" ref={box} aria-label={`${c.name} install output`}>{log.join("\n") || "Starting…"}</pre>}
    </div>
  );
}

function Key() {
  const has = useStore((s) => s.settings)?.hasApiKey;
  const [open, setOpen] = useState(false);
  const f = useForm({ apiKey: "" }, (v) => api("/settings", "PUT", v).then(() => (setOpen(false), toast("Key saved"), Promise.all([load.settings(), load.clis()]))));
  if (has && !open) return <p className="note">Uses your OpenCode Go key. <button type="button" className="link" onClick={() => setOpen(true)}>Replace it</button></p>;
  return (
    <form className="mt-3 flex items-end gap-2" onSubmit={f.submit}>
      <div className="grow"><Field label="OpenCode Go key"><input {...f.bind("apiKey")} {...secretly} placeholder="From opencode.ai" required /></Field></div>
      <button className="btn" disabled={f.busy}>{f.busy && <Spin />}Save</button>
    </form>
  );
}

// ---- Memory, and this device ----

function Memory() {
  const [m, setM] = useState<{ id: number; text: string }[] | null>(null), [all, setAll] = useState(false);
  const look = useCallback(() => void api("/memory").then(setM, () => {}), []);
  useEffect(look, [look]);
  const f = useForm({ text: "" }, (v) => api("/memory", "POST", v).then(look));
  return (
    <section className="mb-8">
      <div className="sech"><h2>What Gork remembers</h2></div>
      {(all ? m : m?.slice(0, 6))?.map((x) => (
        <div className="acct" key={x.id}><p className="grow min-w-0 wrap-anywhere">{x.text}</p><Sure className="ib" icon="trash" label={`Forget: ${x.text}`} ask="Forget it?" run={() => attempt(api(`/memory/${x.id}`, "DELETE")).then(look)} /></div>
      ))}
      {m && !m.length && <p className="note mt-0! mb-3">Nothing yet. Gork saves what you ask it to remember.</p>}
      {m && m.length > 6 && !all && <button type="button" className="link mb-3" onClick={() => setAll(true)}>Show all {m.length}</button>}
      <form className="mt-2 flex gap-2" onSubmit={f.submit}><input {...f.bind("text")} placeholder="I'm vegetarian" aria-label="Something to remember" maxLength={500} required /><button className="btn" disabled={f.busy}>Add</button></form>
    </section>
  );
}

function Here() {
  const [t, setT] = useState<Theme>(theme()), [p, setP] = useState(() => ("Notification" in window ? Notification.permission : "none"));
  return (
    <section>
      <div className="sech"><h2>This device</h2></div>
      <div className="con">
        <Icon n="eye" /><b className="grow" id="look">Theme</b>
        <div className="seg" role="radiogroup" aria-labelledby="look">{(["auto", "light", "dark"] as const).map((x) => <button type="button" role="radio" key={x} aria-checked={t === x} onClick={() => (applyTheme(x), setT(x))}>{x === "auto" ? "System" : x === "light" ? "Light" : "Dark"}</button>)}</div>
      </div>
      <div className="con">
        <Icon n="bell" />
        <div className="grow"><b>Notifications</b><small>{p === "none" ? "Browsers only allow them over HTTPS. Open Gork at its Tailscale address." : p === "denied" ? "Blocked. Allow them in this site's browser settings." : "When something needs you and this page isn't in front."}</small></div>
        {p !== "none" && p !== "denied" && <Switch on={p === "granted"} disabled={p === "granted"} label="Notifications" set={() => void Notification.requestPermission().then(setP)} />}
      </div>
    </section>
  );
}
