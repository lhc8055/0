#!/usr/bin/env node
// 改名 UI 自检：在真浏览器里装一个最小页面（不需要 WebGL），验证
//   · 「干员呼号」那行确实被换成了输入框
//   · 输入并回车后会写进 localStorage("gh-lan-name")
//   · 会派发 gh-rename 事件（pvp.js 靠它发 {type:"rename"} 给服务端）
// 需要 playwright（可选依赖）：
//   npm i -D playwright && npx playwright install chromium
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>name ui</title></head>
<body>
  <div class="row online-field"><span>干员呼号</span><strong id="online-name" data-toy-name>干员</strong></div>
  <div id="other" data-toy-name>干员</div>
  <script type="module" src="./lan-name.js"></script>
</body></html>`;

const server = createServer(async (req, res) => {
  if (req.url === "/" || req.url === "/index.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(HTML);
  }
  if (req.url === "/lan-name.js") {
    const body = await readFile(join(ROOT, "site", "client", "lan-name.js"));
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
    return res.end(body);
  }
  res.writeHead(404).end();
});
await new Promise((r) => server.listen(8177, "127.0.0.1", r));

let bad = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) bad++;
};

// 想指定浏览器：CHROME=/path/to/chrome node tools/name-ui-check.mjs
const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const page = await browser.newPage();
await page.goto("http://127.0.0.1:8177/", { waitUntil: "load" });
await page.waitForTimeout(900);

const isInput = await page.evaluate(() => {
  const el = document.querySelector("#online-name");
  return { tag: el?.tagName, maxLength: el?.maxLength, value: el?.value };
});
check("「干员呼号」被换成可编辑输入框", isInput.tag === "INPUT", `tag=${isInput.tag} maxLength=${isInput.maxLength}`);

await page.evaluate(() => {
  window.__renames = [];
  window.addEventListener("gh-rename", (e) => window.__renames.push(e.detail));
});

await page.fill("#online-name", "富江的小弟");
await page.press("#online-name", "Enter");
await page.waitForTimeout(400);

const result = await page.evaluate(() => ({
  stored: localStorage.getItem("gh-lan-name"),
  events: window.__renames,
  other: document.querySelector("#other")?.textContent,
  inputValue: document.querySelector("#online-name")?.value,
}));
check("回车后写入 localStorage", result.stored === "富江的小弟", `stored=${result.stored}`);
check("派发了 gh-rename 事件", result.events.includes("富江的小弟"), JSON.stringify(result.events));
check("所有展示位同步新名字", result.other === "富江的小弟", `#other=${result.other}`);

// 刷新后应记住名字
await page.reload({ waitUntil: "load" });
await page.waitForTimeout(900);
const after = await page.evaluate(() => document.querySelector("#online-name")?.value);
check("刷新后仍然记得名字", after === "富江的小弟", `value=${after}`);

// 输入框里按 WASD 不应该触发游戏输入（stopPropagation + 可编辑元素判定）
const typing = await page.evaluate(() => {
  const el = document.querySelector("#online-name");
  el.focus();
  const ev = new KeyboardEvent("keydown", { key: "w", code: "KeyW", bubbles: true, cancelable: true });
  let reachedBody = false;
  document.body.addEventListener("keydown", () => { reachedBody = true; }, { once: true });
  el.dispatchEvent(ev);
  return { reachedBody };
});
check("在输入框里打字不会漏到游戏按键", typing.reachedBody === false);

await browser.close();
server.close();
console.log(bad ? `\n❌ ${bad} 项未通过` : "\n✅ 改名 UI 全部通过");
process.exit(bad ? 1 : 0);
