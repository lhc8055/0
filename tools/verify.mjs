#!/usr/bin/env node
// 静态完整性校验：把 site/ 里所有 ES 模块 import、new URL(x, import.meta.url)、
// CSS url()、HTML src/href 全部解析一遍，确认本地镜像没有缺文件（=不会 404）。
import { readdir, readFile, stat } from "node:fs/promises";
import { join, dirname, resolve, extname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "site");
const missing = new Map();
const checked = new Set();

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) await walk(p, out);
    else out.push(p);
  }
  return out;
}

async function exists(p) {
  try { const s = await stat(p); return s.isFile(); } catch { return false; }
}

function addMissing(from, spec) {
  const key = spec;
  if (!missing.has(key)) missing.set(key, new Set());
  missing.get(key).add(relative(ROOT, from));
}

const JS_PATTERNS = [
  /(?:^|[^.\w$])import\s+[^;'"`]*?from\s*["']([^"']+)["']/g,
  /(?:^|[^.\w$])import\s*["']([^"']+)["']/g,
  /import\s*\(\s*["']([^"']+)["']\s*\)/g,
  /new\s+URL\s*\(\s*["']([^"']+)["']\s*,\s*import\.meta\.url\s*\)/g,
];
const CSS_PATTERN = /url\(\s*['"]?([^'")]+)['"]?\s*\)/g;
const HTML_PATTERN = /(?:src|href)\s*=\s*["']([^"']+)["']/g;

const files = await walk(ROOT);
// 目录形式的资源基址不许当成缺失
const KNOWN_DOC = new Set([
  "three/addons/utils/BufferGeometryUtils.js",
  "three/addons/loaders/GLTFLoader.js",
]);
const DIR_HINTS = new Set([
  "assets/models/", "../assets/models/", "./assets/models/",
  "assets/maps/", "../assets/maps/", "../../assets/maps/",
  "client/textures/", "../textures/",
]);

for (const file of files) {
  const ext = extname(file).toLowerCase();
  if (![".js", ".mjs", ".css", ".html"].includes(ext)) continue;
  const text = await readFile(file, "utf8");
  const specs = [];
  if (ext !== ".css" && ext !== ".html") {
    for (const re of JS_PATTERNS) {
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) specs.push(m[1]);
    }
  }
  if (ext === ".css") for (const m of text.matchAll(CSS_PATTERN)) specs.push(m[1]);
  if (ext === ".html") for (const m of text.matchAll(HTML_PATTERN)) specs.push(m[1]);

  for (const raw of specs) {
    const spec = raw.trim();
    if (!spec || /^(data:|blob:|https?:|#|mailto:|javascript:|\/\/)/.test(spec)) continue;
    if (DIR_HINTS.has(spec)) continue;
    // Node 内建 / three.js 官方 JSDoc 示例（注释里的字符串，浏览器不会去请求）
    if (spec.startsWith("node:")) continue;
    if (KNOWN_DOC.has(spec)) continue;
    // 只关心本地相对/绝对路径
    const target = spec.startsWith("/") ? join(ROOT, spec) : resolve(dirname(file), spec);
    if (checked.has(target)) continue;
    checked.add(target);
    if (await exists(target)) continue;
    // 无扩展名的目录基址
    if (spec.endsWith("/")) {
      try { const s = await stat(target); if (s.isDirectory()) continue; } catch {}
    }
    addMissing(file, spec);
  }
}

const total = files.length;
let bytes = 0;
for (const f of files) { try { bytes += (await stat(f)).size; } catch {} }
console.log(`扫描 ${total} 个文件 · ${(bytes / 1048576).toFixed(1)} MB · 解析 ${checked.size} 个本地引用`);
if (!missing.size) {
  console.log("✅ 所有本地引用都能落到磁盘上，没有 404 风险。");
  process.exit(0);
}
console.log(`❌ ${missing.size} 个引用找不到：`);
for (const [spec, froms] of missing) {
  console.log(`  ${spec}\n      被引用于: ${[...froms].slice(0, 4).join(", ")}`);
}
process.exit(1);
