// 桌面版启动器 · 环境准备（必须在 server 之前执行）
// 1) 定位「应用目录」= exe 所在目录，里面必须有 site/index.html
// 2) 把 GH_SITE 指过去，服务端就不再用相对路径猜
// 3) chdir 过去，静态文件与资源都用相对路径解析
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

function appDir() {
  const candidates = [];
  if (process.env.GH_APP) candidates.push(process.env.GH_APP);
  // SEA 打包后 process.execPath 就是 exe 自己
  if (process.execPath) candidates.push(dirname(process.execPath));
  candidates.push(process.cwd());
  // 开发态：从 desktop/build/main.cjs 往上两级
  try { candidates.push(join(dirname(fileURLToPath(import.meta.url)), "..", "..")); } catch {}
  for (const dir of candidates) {
    try { if (dir && existsSync(join(dir, "site", "index.html"))) return dir; } catch {}
  }
  return process.cwd();
}

const root = appDir();
process.env.GH_APP = root;
process.env.GH_SITE = join(root, "site");
try { process.chdir(root); } catch {}
// 桌面版默认不补人机；想开就设 GH_BOTS=1 再启动
if (process.env.GH_BOTS === undefined) process.env.GH_BOTS = "0";
if (!process.env.PORT) process.env.PORT = "8090";

export const APP_ROOT = root;
export const FIRST_PORT = Number(process.env.PORT);
