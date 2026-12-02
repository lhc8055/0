#!/usr/bin/env bash
# 一键自检：资源完整性 → 战斗逻辑单测 → 起服务 → 托管兼容性 → 联网协议 → 双人对战
set -e
cd "$(dirname "$0")"
PORT="${PORT:-8090}"

echo "== 1/5 客户端资源完整性（96 个文件的引用是否都能落地） =="
node tools/verify.mjs

echo
echo "== 2/5 战斗逻辑单测（三张图逐图跑，不起服务） =="
node tools/unit-combat.mjs

echo
echo "== 3/5 启动服务端 =="
PORT="$PORT" node server/index.mjs & SRV=$!
trap 'kill $SRV 2>/dev/null || true' EXIT
sleep 2

echo
echo "== 4/5 托管兼容性（GitHub Pages 子路径 / CORS / ?api 钩子） =="
BASE="http://127.0.0.1:$PORT" node tools/host-check.mjs

echo
echo "== 5/5 联网自测 =="
node tools/probe.mjs
node tools/two.mjs
