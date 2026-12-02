// 桌面版启动器 · 等服务器起来后自动开浏览器
// 服务端端口被占会自动往后挪（8090→8099），所以这里按范围探测实际端口。
import { spawn, spawnSync } from "node:child_process";
import { FIRST_PORT } from "./env.mjs";

const RANGE = 12;
const isWindows = process.platform === "win32";

async function alive(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(700),
    });
    if (!res.ok) return false;
    const body = await res.json();
    return body && body.status === "ok" && typeof body.rooms === "number";
  } catch {
    return false;
  }
}

function openBrowser(url) {
  const attempt = (cmd, argv) => {
    try {
      const child = spawn(cmd, argv, { detached: true, stdio: "ignore" });
      child.on("error", () => {}); // 没有浏览器/没有 xdg-open 就算了，地址已经打印出来了
      child.unref();
    } catch {}
  };
  if (isWindows) attempt("cmd", ["/c", "start", "", url]);
  else if (process.platform === "darwin") attempt("open", [url]);
  else attempt("xdg-open", [url]);
}

function copyToClipboard(text) {
  try {
    if (isWindows) spawnSync("cmd", ["/c", "clip"], { input: text });
  } catch {}
}

export async function openWhenReady() {
  for (let attempt = 0; attempt < 100; attempt++) {
    for (let i = 0; i < RANGE; i++) {
      const port = FIRST_PORT + i;
      if (await alive(port)) {
        const url = `http://127.0.0.1:${port}/`;
        copyToClipboard(url);
        openBrowser(url);
        console.log(`\n  ✔ 已在浏览器打开 ${url}   （地址已复制到剪贴板）`);
        return url;
      }
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  console.log("\n  ✘ 服务器没有在 30 秒内就绪，请把上面的报错发我。");
  return null;
}

openWhenReady();
