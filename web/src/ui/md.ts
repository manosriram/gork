import { marked, type Token, type Tokens } from "marked";
import { h, type VNode } from "vue";
import Go from "./Go.vue";

// Markdown from a model, built as elements and never as HTML: raw HTML in it shows as the text it is.

type Kid = VNode | string;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
/** "&amp;" and the like, which the parser leaves as they were written. */
const plain = (s: string) => s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|([a-z][a-z\d]*));/gi, (all, hex, dec, name) => {
  if (name) return NAMED[name] ?? (typeof document === "undefined" ? all : Object.assign(document.createElement("textarea"), { innerHTML: all }).value);
  const n = hex ? parseInt(hex, 16) : Number(dec);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "\ufffd";
});

function link(to: string, kids: Kid[]): Kid[] {
  const chat = /^gork:\/\/chat\/[^?]*\?conversation=(\d+)/.exec(to);
  if (chat) return [h(Go, { to: `/job/${chat[1]}` }, () => kids)];
  if (/^(https?:)?\/\//i.test(to)) return [h("a", { href: to, target: "_blank", rel: "noreferrer" }, kids)]; // other sites open in a new tab
  if (/^(mailto:|tel:|\/|#)/i.test(to)) return [h("a", { href: to, download: to.startsWith("/api/files/") ? "" : undefined }, kids)];
  return kids;
}

const all = (list: Token[] = []): Kid[] => list.flatMap(one);
function one(token: Token): Kid[] {
  const t = token as Tokens.Generic;
  switch (t.type) {
    case "space": case "def": return [];
    case "paragraph": return [h("p", all(t.tokens))];
    case "heading": return [h(`h${t.depth}`, all(t.tokens))];
    case "blockquote": return [h("blockquote", all(t.tokens))];
    case "code": return [h("pre", [h("code", t.text)])];
    case "hr": case "br": return [h(t.type)];
    case "strong": case "em": case "del": return [h(t.type, all(t.tokens))];
    case "codespan": return [h("code", t.text)];
    case "escape": return [t.text];
    case "checkbox": return [h("input", { type: "checkbox", checked: t.checked, disabled: true }), " "];
    case "list": return [h(t.ordered ? "ol" : "ul", { start: t.ordered && t.start !== 1 ? t.start : undefined }, (t as Tokens.List).items.map((i) => h("li", i.task ? { class: "task-list-item" } : null, all(i.tokens))))];
    case "table": {
      const { header, rows } = t as Tokens.Table;
      const row = (cells: Tokens.TableCell[]) => h("tr", cells.map((c) => h(c.header ? "th" : "td", c.align ? { style: { textAlign: c.align } } : null, all(c.tokens))));
      return [h("div", { class: "tbl" }, [h("table", [h("thead", [row(header)]), h("tbody", rows.map(row))])])];
    }
    case "link": return link(plain(t.href), all(t.tokens));
    // Pictures from other sites aren't loaded: fetching one would tell that site you read this.
    case "image": return t.href.startsWith("/api/") ? [h("img", { src: plain(t.href), alt: plain(t.text), loading: "lazy" })] : link(plain(t.href), [plain(t.text) || "Picture"]);
    case "text": return t.tokens ? all(t.tokens) : [plain(t.text)];
    case "html": return [t.text];
    default: return [t.raw];
  }
}

export const Md = ({ text }: { text: string }) => h("div", { class: "md-out" }, all(marked.lexer(text)));
Md.props = ["text"];
