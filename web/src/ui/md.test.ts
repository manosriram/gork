import { expect, test } from "bun:test";
import { h } from "vue";
import { renderToString } from "vue/server-renderer";
import { Md } from "./md";

const html = async (text: string) => (await renderToString(h(Md, { text }))).replace(/^<div class="md-out">|<\/div>$/g, "").replace(/<!--.*?-->/g, "");

test("the usual Markdown", async () => {
  expect(await html("# Hi\n\nA **b** *c* ~~d~~ `e<f`\n\n3. x\n4. y")).toBe('<h1>Hi</h1><p>A <strong>b</strong> <em>c</em> <del>d</del> <code>e&lt;f</code></p><ol start="3"><li>x</li><li>y</li></ol>');
  expect(await html("```sh\nls &amp; <b>\n```\n\n> q\n\n---")).toBe("<pre><code>ls &amp;amp; &lt;b&gt;</code></pre><blockquote><p>q</p></blockquote><hr>");
  expect(await html("- [x] done\n- [ ] not")).toBe('<ul><li class="task-list-item"><input type="checkbox" checked disabled> done</li><li class="task-list-item"><input type="checkbox" disabled> not</li></ul>');
  expect(await html("|a|b|\n|-|-:|\n|1|2|")).toBe('<div class="tbl"><table><thead><tr><th>a</th><th style="text-align:right;">b</th></tr></thead><tbody><tr><td>1</td><td style="text-align:right;">2</td></tr></tbody></table></div>');
  expect(await html("a &amp; b &#8364; \\*c\\*")).toBe("<p>a &amp; b € *c*</p>");
});

test("HTML from a model stays text", async () => {
  expect(await html("<img src=x onerror=alert(1)>")).toBe("&lt;img src=x onerror=alert(1)&gt;");
  expect(await html("a <b onclick=x>b</b> &lt;script&gt;")).toBe("<p>a &lt;b onclick=x&gt;b&lt;/b&gt; &lt;script&gt;</p>");
});

test("links and pictures", async () => {
  expect(await html("[a](https://x.com) [f](/api/files/1)")).toBe('<p><a href="https://x.com" target="_blank" rel="noreferrer">a</a> <a href="/api/files/1" download>f</a></p>');
  expect(await html("[a](javascript:alert(1)) [b](data:text/html,x) [c](&#106;avascript:alert(1))")).toBe("<p>a b c</p>");
  expect(await html("![p](/api/files/1.png) ![q](https://x.com/t.gif)")).toBe('<p><img src="/api/files/1.png" alt="p" loading="lazy"> <a href="https://x.com/t.gif" target="_blank" rel="noreferrer">q</a></p>');
});
