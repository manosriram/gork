import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { Icon, isIcon } from "./icons";
import { toast, useStore } from "./store";
import type { Bot, FileRef } from "./types";
import { Spin } from "./ui";
import { about, atWord } from "./util";

export type Draft = { content: string; files: FileRef[]; incognito: boolean };
type Up = { key: number; name: string; ref?: FileRef };
let keys = 0;

/** The box a job is written in: @skills, files, and Enter to send. `send` resolves true when it's off, and the box empties. */
export function Composer({ where, placeholder, start = "", send, busy, stop, incognito }: {
  where: "home" | "job"; placeholder: string; start?: string; send: (d: Draft) => Promise<boolean>; busy?: boolean; stop?: () => void;
  incognito?: boolean; // set: this chat's own, not a choice
}) {
  const bots = useStore((s) => s.bots);
  const [text, setText] = useState(start);
  const [files, setFiles] = useState<Up[]>([]);
  const [secret, setSecret] = useState(false);
  const [sending, setSending] = useState(false);
  const [drop, setDrop] = useState(false);
  const [at, setAt] = useState<{ from: number; word: string } | null>(null);
  const [hot, setHot] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null), pick = useRef<HTMLInputElement>(null);
  const cursor = useRef<number | null>(null); // where it goes once the new text is in the box
  const write = (t: string, i = t.length) => (setText(t), (cursor.current = i));
  useEffect(() => { if (start) write(start); else setText(""); }, [start]);
  useLayoutEffect(() => {
    const b = box.current!;
    if (cursor.current !== null) b.focus(), b.setSelectionRange(cursor.current, cursor.current), (cursor.current = null);
    b.style.height = "auto";
    b.style.height = `${Math.min(b.scrollHeight, 240)}px`;
  }, [text]);

  const list = useMemo(() => (at ? (bots ?? []).filter((b) => !b.is_master && b.enabled && b.name.toLowerCase().includes(at.word)) : []), [at, bots]);
  const choose = (b: Bot) => {
    const end = at!.from + 1 + at!.word.length, next = `${text.slice(0, at!.from)}@${b.name} ${text.slice(end).trimStart()}`;
    write(next, at!.from + b.name.length + 2);
    setAt(null);
  };
  const add = async (picked: Iterable<File>) => {
    for (const f of [...picked].slice(0, 10)) {
      if (f.size > 20 * 1024 * 1024) { toast(`${f.name} is over 20 MB`, { bad: true }); continue; }
      const key = ++keys;
      setFiles((l) => [...l, { key, name: f.name || "picture.png" }]);
      const form = new FormData();
      form.set("file", f, f.name || "picture.png");
      api<FileRef>("/files", "POST", form).then(
        (ref) => setFiles((l) => l.map((x) => (x.key === key ? { ...x, ref } : x))),
        (e: Error) => (setFiles((l) => l.filter((x) => x.key !== key)), toast(e.message, { bad: true })),
      );
    }
  };
  const loading = files.some((f) => !f.ref);
  const ready = (!!text.trim() || files.length > 0) && !loading && !sending;
  const submit = async () => {
    if (!ready) return;
    setSending(true);
    const ok = await send({ content: text.trim(), files: files.flatMap((f) => (f.ref ? [f.ref] : [])), incognito: secret }).finally(() => setSending(false));
    if (ok) setText(""), setFiles([]), setAt(null);
    box.current?.focus();
  };
  const inc = incognito ?? secret;
  return (
    <form
      className={`cmp ${inc ? "inc" : ""} ${drop ? "drop" : ""}`}
      onSubmit={(e) => (e.preventDefault(), void submit())}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(), setDrop(true); }}
      onDragLeave={() => setDrop(false)}
      onDrop={(e) => (e.preventDefault(), setDrop(false), void add(e.dataTransfer.files))}
    >
      <p className="incnote">Incognito: this job is erased when you leave it, and Gork remembers nothing from it.</p>
      <textarea
        ref={box} rows={where === "home" ? 3 : 1} placeholder={placeholder} aria-label="Message Gork" value={text} maxLength={20_000} autoFocus={matchMedia("(pointer:fine)").matches}
        role="combobox" aria-expanded={!!at && list.length > 0} aria-controls="skills-list" aria-autocomplete="list" aria-activedescendant={at && list[hot] ? `pick-${list[hot].id}` : undefined}
        onChange={(e) => { setText(e.target.value); setAt(atWord(e.target.value, e.target.selectionStart)); setHot(0); }}
        onBlur={() => setTimeout(() => setAt(null), 150)}
        onPaste={(e) => { if (e.clipboardData.files.length) e.preventDefault(), void add(e.clipboardData.files); }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (at && list.length) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") return e.preventDefault(), setHot((hot + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length);
            if (e.key === "Enter" || e.key === "Tab") return e.preventDefault(), choose(list[hot]);
          }
          if (e.key === "Escape") return setAt(null);
          if (e.key === "Enter" && !e.shiftKey && matchMedia("(pointer:fine)").matches) e.preventDefault(), void submit(); // on a phone, Enter is a new line
        }}
      />
      {files.length > 0 && (
        <div className="files">
          {files.map((f) => (
            <span key={f.key}>{f.ref ? <Icon n="clip" /> : <Spin />}<span className="cut max-w-48">{f.name}</span><button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((l) => l.filter((x) => x.key !== f.key))}><Icon n="x" /></button></span>
          ))}
        </div>
      )}
      <div className="row">
        <button type="button" className="tb" onMouseDown={(e) => e.preventDefault()} onClick={() => {
          const b = box.current!, i = b.selectionStart, gap = i && !/\s$/.test(text.slice(0, i)) ? " " : "", next = `${text.slice(0, i)}${gap}@${text.slice(i)}`;
          write(next, i + gap.length + 1); setAt({ from: i + gap.length, word: "" }); setHot(0);
        }}><Icon n="at" /><span className="tx">Skill</span></button>
        <button type="button" className="tb" aria-label="Attach files" onClick={() => pick.current!.click()}><Icon n="clip" /><span className="tx">Attach</span></button>
        <input ref={pick} type="file" multiple hidden onChange={(e) => (void add(e.target.files ?? []), (e.target.value = ""))} />
        {incognito === undefined && <button type="button" className="tb" aria-pressed={secret} aria-label="Incognito" onClick={() => setSecret(!secret)}><Icon n="ghost" /><span className="tx">Incognito</span></button>}
        <span className="grow" />
        {busy && !text.trim() && !files.length
          ? <button type="button" className="send halt" aria-label="Stop" title="Stop" onClick={stop}><Icon n="stop" /></button>
          : <button className="send" aria-label="Send" disabled={!ready}>{sending ? <Spin /> : <Icon n="send" />}</button>}
      </div>
      {at && list.length > 0 && (
        <div className={`pick ${where === "home" ? "down" : "up"}`} role="listbox" id="skills-list" aria-label="Skills">
          {list.map((b, i) => (
            <button type="button" role="option" aria-selected={i === hot} id={`pick-${b.id}`} key={b.id} className={i === hot ? "hot" : ""} onMouseDown={(e) => (e.preventDefault(), choose(b))} onMouseEnter={() => setHot(i)}>
              <Icon n={isIcon(b.icon) ? b.icon : "spark"} /><span className="grow cut"><b>{b.name}</b><small className="cut">{about(b)}</small></span>
            </button>
          ))}
        </div>
      )}
    </form>
  );
}
