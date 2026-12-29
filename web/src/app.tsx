import { useEffect } from "react";
import { Home } from "./home";
import { Icon } from "./icons";
import { JobPage } from "./job";
import { Repeats } from "./repeats";
import { go, useRoute } from "./route";
import { Settings } from "./settings";
import { Sidebar } from "./sidebar";
import { Skills } from "./skills";
import { closeToast, connect, useStore } from "./store";

const TITLES: Record<string, string> = { repeats: "Repeats", skills: "Skills", settings: "Settings" };

export function App() {
  const path = useRoute(), [, page = "", arg = ""] = path.split("/");
  const toast = useStore((s) => s.toast), needs = useStore((s) => s.approvals.length);
  const title = useStore((s) => (page === "job" ? s.jobs?.find((j) => j.id === Number(arg))?.title : TITLES[page]));
  useEffect(connect, []);
  useEffect(() => { document.title = `${needs ? `(${needs}) ` : ""}${title ? `${title} · ` : ""}Gork`; }, [title, needs]);
  useEffect(() => {
    const open = (e: Event) => go(`/job/${(e as CustomEvent<number>).detail}`);
    const close = () => document.querySelector(".app")?.classList.remove("navopen");
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("gork:open", open);
    addEventListener("keydown", esc);
    return () => (removeEventListener("gork:open", open), removeEventListener("keydown", esc));
  }, []);
  const job = page === "job" ? Number(arg) : 0;
  return (
    <div className="app">
      <Sidebar path={path} />
      <div className="scrim" onClick={(e) => e.currentTarget.parentElement!.classList.remove("navopen")} />
      <main className="main">
        {job ? <JobPage key={job} id={job} /> : page === "repeats" ? <Repeats open={Number(arg) || 0} /> : page === "skills" ? <Skills id={decodeURIComponent(arg)} /> : page === "settings" ? <Settings /> : <Home />}
      </main>
      {toast && (
        <div key={toast.n} className={`toast ${toast.bad ? "bad" : ""}`} role={toast.bad ? "alert" : "status"}>
          <span className="grow">{toast.text}</span>
          {toast.job && <button type="button" onClick={() => (go(`/job/${toast.job}`), closeToast())}>Open</button>}
          <button type="button" aria-label="Close" onClick={closeToast}><Icon n="x" /></button>
        </div>
      )}
    </div>
  );
}
