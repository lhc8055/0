#!/usr/bin/env bash
# 一键自检：客户端资源完整性 → 战斗逻辑单测 → 起服务 → 联网协议 → 双人对战
set -e
cd "$(dirname "$0")"
PORT="${PORT:-8090}"

echo "== 1/4 客户端资源完整性（96 个文件的引用是否都能落地） =="
node tools/verify.mjs

echo
echo "== 2/4 战斗逻辑单测（三张图逐图跑，不起服务） =="
node tools/unit-combat.mjs

echo
echo "== 3/4 启动服务端 =="
PORT="$PORT" node server/index.mjs & SRV=$!
trap 'kill $SRV 2>/dev/null || true' EXIT
sleep 2

echo
echo "== 4/4 联网自测 =="
node tools/probe.mjs
node tools/two.mjs
