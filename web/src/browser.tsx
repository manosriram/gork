import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { Icon } from "./icons";

const KEYS: Record<string, string> = { Enter: "Enter", Backspace: "Backspace", Tab: "Tab", Escape: "Escape", ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight", Delete: "Delete", PageUp: "PageUp", PageDown: "PageDown" };

/** The skill's browser tab, live: clicks, typing and scrolling go into it, for what only the user can do (a captcha, a login). */
export function BrowserView({ id, close }: { id: number; close: () => void }) {
  const [src, setSrc] = useState(""), [url, setUrl] = useState(""), [gone, setGone] = useState(false), [text, setText] = useState("");
  const kick = useRef<() => void>(() => {});
  useEffect(() => {
    let on = true, etag = "", shown = "", t: ReturnType<typeof setTimeout>;
    const look = async () => {
      clearTimeout(t);
      const r = await fetch(`/api/browser/${id}?fresh=1`, { headers: etag ? { "if-none-match": etag } : {} }).catch(() => null);
      if (!on) return;
      if (r?.status === 404) setGone(true);
      else if (r?.status === 200) {
        etag = r.headers.get("etag") ?? "";
        setUrl(r.headers.get("x-page-url") ?? "");
        const next = URL.createObjectURL(await r.blob());
        if (!on) return URL.revokeObjectURL(next);
        setSrc(next), setGone(false);
        if (shown) URL.revokeObjectURL(shown);
        shown = next;
      }
      clearTimeout(t);
      t = setTimeout(look, 1200);
    };
    kick.current = () => void look();
    void look();
    return () => { on = false; clearTimeout(t); if (shown) URL.revokeObjectURL(shown); };
  }, [id]);
  const put = (e: object) => void api(`/browser/${id}/input`, "POST", e).then(() => kick.current(), () => {});
  const wheel = useRef(0);
  return (
    <aside className="det wide" aria-label="Browser">
      <div className="top"><span className="cut">Browser</span><button type="button" className="ib" aria-label="Close the browser view" onClick={close}><Icon n="x" /></button></div>
      <p className="mono cut px-4.5 pb-2 text-ink2" title={url}>{url}</p>
      {gone ? <p className="note px-4.5">This tab is closed.</p> : !src ? <p className="note px-4.5">Loading the page.</p> : (
        <>
          <img
            className="shot" src={src} alt="The page Gork has open" tabIndex={0} draggable={false}
            onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); e.currentTarget.focus(); put({ type: "click", x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height }); }}
            onWheel={(e) => { if (Date.now() - wheel.current > 150) wheel.current = Date.now(), put({ type: "scroll", dy: e.deltaY * 3 }); }}
            onKeyDown={(e) => {
              if (e.ctrlKey || e.metaKey || e.altKey) return;
              if (e.key.length === 1) e.preventDefault(), put({ type: "type", text: e.key });
              else if (KEYS[e.key] && !(e.key === "Tab" && e.shiftKey)) e.preventDefault(), put({ type: "key", key: KEYS[e.key] });
            }}
          />
          <form className="act p-4" onSubmit={(e) => (e.preventDefault(), text && put({ type: "type", text }), setText(""))}>
            <input className="in grow" placeholder="Type into the page" aria-label="Type into the page" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
            <button className="btn">Type</button><button type="button" className="btn" onClick={() => put({ type: "key", key: "Enter" })}>Enter</button>
          </form>
          <p className="note px-4.5 pb-4">Click, scroll and type here as if it were your own browser.</p>
        </>
      )}
    </aside>
  );
}
