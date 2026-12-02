#!/usr/bin/env node
// 富江 · 免登录 / 局域网 补丁
// 对 site/ 内的客户端做最小改动：不伪造登录、不破解付费，只把「B站容器」外的
// 本地开发通道打开，并把 OAuth 依赖移除。可重复执行（幂等）。
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "site");
const log = [];
let changed = 0;

function patch(rel, rules) {
  const file = join(ROOT, rel);
  if (!existsSync(file)) { log.push(`SKIP ${rel} (缺失)`); return; }
  let text = readFileSync(file, "utf8");
  const before = text;
  for (const [from, to, label] of rules) {
    if (!text.includes(from)) { log.push(`  ~ ${rel}: 规则已应用或未命中 → ${label}`); continue; }
    text = text.split(from).join(to);
    changed++;
    log.push(`  ✓ ${rel}: ${label}`);
  }
  if (text !== before) writeFileSync(file, text);
}

// ── 1. 入口页：去掉回跳 bilibili 的重定向、去掉远程 API、打开本地开发态 ──
patch("index.html", [
  [
    `data-api-origin="https://111.170.156.109:8008"`,
    ``,
    "移除远程 data-api-origin（改用同源 /api）",
  ],
  [
    `<html lang="zh-CN" data-bundle=`,
    `<html lang="zh-CN" data-local-dev="1" data-bundle=`,
    "html 打上 data-local-dev=1（免 Toy 登录）",
  ],
  [
    `<script>if(window.self===window.top){window.location.replace("https://www.bilibili.com/toy/golden-hour/54263300497408-v72560/index.html");}</script>`,
    `<!-- 富江补丁：移除强制回跳 bilibili 容器的重定向 -->`,
    "移除 window.top 回跳脚本",
  ],
]);

// ── 2. 联机层：局域网是明文 http，去掉 isSecureContext 硬门槛 + 关掉 WebTransport ──
patch("client/net.js", [
  [
    `    if (!globalThis.isSecureContext)
      throw Error("联机需要 HTTPS。开发时请使用本机 localhost 地址。");`,
    `    // 富江补丁：局域网 http 明文也能连（WebSocket 本身不要求安全上下文）。`,
    "移除 isSecureContext 限制",
  ],
  [
    `if (typeof globalThis.WebTransport === "function" && !preferRTC) kinds.push("webtransport");`,
    `/* 富江补丁：本地服务只有 ws，跳过 WebTransport 以免 12s 超时 */
    if (false) kinds.push("webtransport");`,
    "禁用 WebTransport 传输探测",
  ],
]);

// ── 3. 鉴权层：把「本地开发免登录」从 loopback 放宽到任意局域网地址 ──
patch("client/toy-play-auth.js", [
  [
    `export function isLocalDevSession({ account = null, document = globalThis.document, location = globalThis.location } = {}) {
  if (account?.isToy) return false;
  if (document?.documentElement?.dataset?.localDev !== "1") return false;
  const hostname = String(location?.hostname || "").toLowerCase();
  if (!LOOPBACK_HOSTS.has(hostname)) return false;
  const apiOrigin = document?.documentElement?.dataset?.apiOrigin;
  if (apiOrigin) {
    try {
      if (!LOOPBACK_HOSTS.has(new URL(apiOrigin).hostname.toLowerCase())) return false;
    } catch {
      return false;
    }
  }
  return true;
}`,
    `export function isLocalDevSession({ account = null, document = globalThis.document, location = globalThis.location } = {}) {
  // 富江补丁：局域网任意主机名都视为本地开发态（免 B站 登录），
  // 仍然保留 data-local-dev 开关，方便你改回官方行为。
  if (account?.isToy) return false;
  return document?.documentElement?.dataset?.localDev === "1";
}`,
    "isLocalDevSession 支持局域网 IP",
  ],
]);

// ── 4. 昵称：允许 ?name=xxx ──
patch("client/pvp.js", [
  [
    `    const name = account.playerName;`,
    `    const name = (query.get("name") || account.playerName).slice(0, 24);`,
    "支持 ?name= 自定义昵称",
  ],
]);

// ── 5. 把客户端物理原样复制给服务端（逐位一致才不橡皮筋）──
{
  const src = join(ROOT, "client/simulation.js");
  const dst = join(dirname(fileURLToPath(import.meta.url)), "server/game/simulation.mjs");
  if (existsSync(src)) {
    const body = readFileSync(src, "utf8");
    writeFileSync(dst, `// 本文件由 patch.mjs 从 site/client/simulation.js 原样复制，别手改。\n${body}`);
    log.push(`  ✓ server/game/simulation.mjs: 同步客户端物理 (${body.length} B)`);
    changed++;
  }
}

console.log(log.join("\n"));
console.log(`\n补丁完成：${changed} 处改动写入 site/ + 物理同步`);
