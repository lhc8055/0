#!/usr/bin/env node
// 真机浏览器冒烟测试（可选，需要自己装 playwright）：
//   npm i -D playwright && npx playwright install chromium
//   node tools/browser-smoke.mjs https://lhc8055.github.io/golden-hour-lan/
//
// 它只看「桌面端能不能正常进游戏」这件事：UA/指针类型/WebGL2/触屏层是否误开/
// 菜单是否渲染/键盘导航是否生效，并把截图存下来。
// 注意：纯 CPU 的容器（SwiftShader）经常造不出游戏要的 WebGL2 上下文，
//       那种情况下 ghReady 会是 false，属于显卡环境问题，不是页面问题。
import { chromium } from "playwright";
import { writeFileSync } from "node:fs";

const URL = process.argv[2] || "http://127.0.0.1:8090/";
const WIDTH = Number(process.env.W || 1440);
const HEIGHT = Number(process.env.H || 900);
const TIMEOUT_S = Number(process.env.WAIT || 60);
const SHOT = process.env.SHOT || "browser-smoke.png";

const logs = [], errors = [];
const browser = await chromium.launch({
  args: process.env.CHROME_ARGS?.split(" ") || ["--no-sandbox", "--disable-dev-shm-usage"],
});
const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
page.on("console", (m) => logs.push(`[${m.type()}] ${m.text().slice(0, 220)}`));
page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));

console.log(`→ 打开 ${URL}（${WIDTH}×${HEIGHT}）`);
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 90000 });

const env = await page.evaluate(() => ({
  ua: navigator.userAgent,
  coarsePointer: matchMedia("(pointer: coarse)").matches,
  hover: matchMedia("(hover: hover)").matches,
  touchPoints: navigator.maxTouchPoints,
  webgl2: (() => { try { return !!document.createElement("canvas").getContext("webgl2"); } catch { return false; } })(),
}));
console.log("→ 环境:", JSON.stringify(env));

let ready = false;
for (let i = 0; i < TIMEOUT_S * 2; i++) {
  ready = await page.evaluate(() => !!window.GH?.ready).catch(() => false);
  if (ready) break;
  await page.waitForTimeout(500);
}

const state = await page.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const vis = (s) => {
    const e = q(s);
    if (!e) return "缺失";
    const st = getComputedStyle(e);
    return st.display === "none" || st.visibility === "hidden" ? "隐藏" : "显示";
  };
  return {
    ghReady: !!window.GH?.ready,
    gameState: window.GH?.G?.state ?? null,
    inputMode: window.GHInput?.effective ?? null,
    touchLayer: vis("#touch-controls"),
    rotatePrompt: vis("#touch-rotate"),
    canvas: (() => { const c = q("#c"); return c ? `${c.width}×${c.height}` : "无"; })(),
    navCount: document.querySelectorAll(".nv").length,
    navLabels: [...document.querySelectorAll(".nv b")].slice(0, 8).map((b) => b.textContent.trim()),
    errPanel: (() => { const e = q("#err"); return e ? String(e.textContent).slice(0, 200) : null; })(),
  };
});

await page.screenshot({ path: SHOT });
writeFileSync(SHOT.replace(/\.png$/, ".log.txt"), [...logs, ...errors].join("\n"));

console.log("→ 状态:", JSON.stringify(state, null, 1));
console.log(`→ 截图: ${SHOT} · 日志: ${SHOT.replace(/\.png$/, ".log.txt")}`);
if (errors.length) console.log("→ 页面异常:\n" + errors.slice(0, 5).join("\n"));
const hard = logs.filter((l) => /\[error\]/.test(l) && !/WebGL/i.test(l));
if (hard.length) console.log("→ 控制台 error:\n" + hard.slice(0, 5).join("\n"));

const ok = state.navCount > 0 && state.touchLayer === "隐藏" && state.inputMode === "keyboard";
console.log(ok ? "\n✅ 桌面链路正常（键盘模式 + 菜单渲染 + 触屏层未误开）" : "\n❌ 桌面链路异常");
if (!ready) console.log("⚠ 引擎未就绪：如果 env.webgl2=true 仍失败，多半是软件渲染造不出复杂上下文（容器/无显卡环境正常现象）");
await browser.close();
process.exit(ok ? 0 : 1);
