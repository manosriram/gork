import { useEffect, useRef, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Icon, type IconName } from "./icons";
import { go } from "./route";
import type { Cli } from "./types";

export const Spin = () => <span className="spin" aria-hidden="true" />;
/** Gork's face. The picture carries its own shape: never a frame, border or background. */
export const Face = ({ size, mood = "idle" }: { size: number; mood?: "idle" | "working" | "waiting" | "incognito" }) => <img className="gork" src={`/avatars/${mood}.png`} style={{ width: size, height: size }} alt="Gork" />;
export const State = ({ tone, children, pill }: { tone: "teal" | "amber" | "rose" | "mute"; children: ReactNode; pill?: boolean }) => <span className={`st ${tone} ${pill ? "pill" : ""}`}>{children}</span>;
export const Dot = () => <span className="dot" aria-hidden="true" />;

export const Switch = ({ on, label, set, disabled }: { on: boolean; label: string; set: (on: boolean) => void; disabled?: boolean }) => (
  <button type="button" className="sw" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => set(!on)} />
);

/** A button that shows it's working until its action ends. */
export function Act({ run, children, className = "btn", icon, disabled, label }: { run: () => Promise<unknown> | unknown; children?: ReactNode; className?: string; icon?: IconName; disabled?: boolean; label?: string }) {
  const [busy, setBusy] = useState(false);
  const here = useRef(true);
  useEffect(() => ((here.current = true), () => void (here.current = false)), []);
  const press = async () => {
    setBusy(true);
    try { await run(); } finally { if (here.current) setBusy(false); }
  };
  return <button type="button" className={className} disabled={disabled || busy} aria-label={label} aria-busy={busy} onClick={press}>{busy ? <Spin /> : icon && <Icon n={icon} />}{children}</button>;
}

/** Asks once more before something that can't be undone: the button turns into its question. */
export function Sure({ run, children, ask, className = "btn", icon, label }: { run: () => Promise<unknown>; children?: ReactNode; ask: string; className?: string; icon?: IconName; label?: string }) {
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!asked) return;
    const t = setTimeout(() => setAsked(false), 4000);
    return () => clearTimeout(t);
  }, [asked]);
  if (asked) return <Act className="btn s no" run={run}>{ask}</Act>;
  return <button type="button" className={className} aria-label={label} onClick={() => setAsked(true)}>{icon && <Icon n={icon} />}{children}</button>;
}

export function Head({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="head">
      <button type="button" className="ib menu" aria-label="Open the job list" onClick={() => document.querySelector(".app")?.classList.add("navopen")}><Icon n="menu" /></button>
      <h1 className="cut">{title}</h1>
      {children}
    </header>
  );
}

/** Markdown from a model. Raw HTML in it is left out, and links to other sites open in a new tab. */
export function Md({ text }: { text: string }) {
  return (
    <div className="md-out">
      <Markdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(u) => (/^(https?:|mailto:|tel:|gork:|\/|#)/i.test(u) ? u : "")}
        components={{
          a: ({ href = "", children }) => {
            const chat = /^gork:\/\/chat\/[^?]*\?conversation=(\d+)/.exec(href);
            if (chat) return <a href={`/job/${chat[1]}`} onClick={(e) => (e.preventDefault(), go(`/job/${chat[1]}`))}>{children}</a>;
            return <a href={href} {...(/^https?:/i.test(href) ? { target: "_blank", rel: "noreferrer" } : href.startsWith("/api/files/") ? { download: true } : {})}>{children}</a>;
          },
          // Pictures from other sites aren't loaded: fetching one would tell that site you read this.
          img: ({ src, alt }) => (typeof src === "string" && src.startsWith("/api/") ? <img src={src} alt={alt ?? ""} loading="lazy" /> : <a href={String(src ?? "")} target="_blank" rel="noreferrer">{alt || "Picture"}</a>),
          table: ({ children }) => <div className="tbl"><table>{children}</table></div>,
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}

export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Without https the clipboard API is off (http://homelab:7777): the old way still works.
    const t = Object.assign(document.createElement("textarea"), { value: text });
    document.body.append(t);
    t.select();
    const ok = document.execCommand("copy");
    t.remove();
    return ok;
  }
}
export function Command({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="cmd">
      <code>{text}</code>
      <button type="button" className="btn s" onClick={async () => { setDone(await copy(text)); setTimeout(() => setDone(false), 2000); }}><Icon n={done ? "check" : "copy"} />{done ? "Copied" : "Copy"}</button>
    </div>
  );
}

export const cliState = (c: Cli): ["teal" | "amber" | "rose" | "mute", string] =>
  c.installing ? ["mute", "Installing"] : c.status === "healthy" ? ["teal", "Healthy"] : c.status === "needs_auth" ? ["amber", c.id === "opencode" ? "Needs a key" : "Needs sign-in"] : c.status === "degraded" ? ["amber", "Not answering"] : ["rose", "Not installed"];

export const Field = ({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) => (
  <label className="block"><span className="lab">{label}</span>{children}{hint && <span className="hint">{hint}</span>}</label>
);
export const Empty = ({ children }: { children: ReactNode }) => <p className="note">{children}</p>;
