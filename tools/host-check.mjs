#!/usr/bin/env node
// 托管兼容性自检：回答「部署到 GitHub Pages 到底能不能用」。
// 检查四件事：① 前端没有根绝对路径（能活在整个 /仓库名/ 子路径下）
//            ② 静态资源 MIME/大小能过 Pages
//            ③ /api/* 带 CORS 头（Pages 前端 + 公网 Node 服务端 跨域联机）
//            ④ 客户端 apiOrigin() 自己的校验规则接受/拒绝什么
import { readFileSync, mkdtempSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = join(ROOT, "site");
const BASE = process.env.BASE || "http://127.0.0.1:8090";
const PAGE_ORIGIN = "https://someone.github.io"; // 假装前端在 Pages 上

let bad = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) bad++;
};

console.log("① Pages 子路径兼容（前端不能有根绝对路径）");
const html = readFileSync(join(SITE, "index.html"), "utf8");
{
  const absRefs = [...html.matchAll(/(?:src|href)\s*=\s*"(\/[^/][^"]*)"/g)].map((m) => m[1]);
  check("index.html 没有 src/href 以单个 / 开头", absRefs.length === 0, absRefs.slice(0, 3).join(" "));
  check("index.html 带 data-local-dev（免登录）", html.includes('data-local-dev="1"'));
  check("index.html 没有跳回 bilibili 的重定向", !html.includes("window.location.replace(\"https://www.bilibili.com"));
  check("index.html 注入了 ?api= 外部联机开关", html.includes("data-gh-api-hook"));
  check("site/.nojekyll 存在（分支部署不跑 Jekyll）", readFileSync(join(SITE, ".nojekyll"), "utf8") === "");
  check("没有 serviceWorker 注册（Pages 子路径下最容易出问题的东西）", !html.includes("serviceWorker"));
}

console.log("\n② 静态资源可达性与 MIME");
const samples = [
  "index.html", "i18n-zh.js", "dist/game.js",
  "client/bootstrap.js", "client/net.js", "client/menu-layout.css",
  "assets/maps/catalog.json",
  "assets/maps/hotel/3/manifest.json",
  "assets/maps/hotel/3/world.json",
  "assets/maps/hotel/3/scene.glb",
  "assets/startup-pack.bin",
  "assets/models/m200.glb",
];
for (const path of samples) {
  const res = await fetch(`${BASE}/${path}`, { method: "HEAD" }).catch(() => null);
  const type = res?.headers.get("content-type") || "";
  const size = Number(res?.headers.get("content-length") || 0);
  const ok = res?.status === 200 && size > 0;
  check(`${path}`, ok, `${res?.status} ${type} ${(size / 1024).toFixed(0)}KB`);
}

console.log("\n③ 跨域（Pages 前端 → 远程 Node 服务端）");
for (const api of ["/api/config", "/api/catalog", "/api/health", "/api/maps/hotel?v=3"]) {
  const res = await fetch(`${BASE}${api}`, { headers: { Origin: PAGE_ORIGIN }, cache: "no-store" }).catch(() => null);
  const allow = res?.headers.get("access-control-allow-origin");
  check(`${api} 返回 200 且带 CORS`, res?.status === 200 && (allow === "*" || allow === PAGE_ORIGIN),
    `status=${res?.status} allow-origin=${allow ?? "无"}`);
}
{
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  let got = false, allow = null;
  try {
    const res = await fetch(`${BASE}/api/rooms/events`, {
      headers: { Origin: PAGE_ORIGIN, accept: "text/event-stream" }, signal: ctrl.signal,
    });
    allow = res.headers.get("access-control-allow-origin");
    const reader = res.body.getReader();
    const { value } = await reader.read();
    got = !!value && value.byteLength > 0;
    reader.cancel().catch(() => {});
  } catch {}
  clearTimeout(timer);
  check("SSE /api/rooms/events 跨域可读", got && (allow === "*" || allow === PAGE_ORIGIN), `allow-origin=${allow ?? "无"}`);
}

console.log("\n④ 客户端 apiOrigin() 自己的规则（用真源码跑）");
{
  const dir = mkdtempSync(join(tmpdir(), "gh-api-"));
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  copyFileSync(join(SITE, "client/api-config.js"), join(dir, "api-config.js"));
  const { apiOrigin } = await import(pathToFileURL(join(dir, "api-config.js")).href);
  const page = "https://someone.github.io/golden-hour-lan/index.html";
  const cases = [
    ["同源（不传 origin）", undefined, "https://someone.github.io"],
    ["远程 https 服务器", "https://gh.mydomain.com", "https://gh.mydomain.com"],
    ["localhost 明文 http", "http://127.0.0.1:8090", "http://127.0.0.1:8090"],
    ["空字符串=禁用联机", "", null],
  ];
  for (const [label, value, expect] of cases) {
    let got = null, err = null;
    try { got = apiOrigin(value, page); } catch (e) { err = e.message; }
    check(label, expect === null ? !!err : got === expect, err || got);
  }
  const rejects = [
    ["带路径的地址会被拒", "https://x.com/api"],
    ["带查询串会被拒", "https://x.com/?a=1"],
    ["带账号密码会被拒", "https://u:p@x.com"],
  ];
  for (const [label, value] of rejects) {
    let threw = false;
    try { apiOrigin(value, page); } catch { threw = true; }
    check(label, threw, value);
  }
}

console.log("\n=== 结论 ===");
console.log(`  Pages 前端（静态）：单人训练可直接玩；联机列表/开战需要 /api，Pages 上没有 → 会提示连不上服务端`);
console.log(`  公网联机两条路：`);
console.log(`    A. Pages 前端 + 远程 Node 服务端：打开 https://<user>.github.io/<repo>/?api=https://<你的服务器>`);
console.log(`    B. 只部署 Node 服务端：它同时托管静态站和联机，一个地址全搞定（推荐）`);
console.log(bad ? `\n❌ ${bad} 项未通过` : "\n✅ 托管兼容性全部通过");
process.exit(bad ? 1 : 0);
