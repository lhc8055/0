#!/usr/bin/env bash
# 富江 · 落日时刻 局域网服 一键启动
set -e
cd "$(dirname "$0")"
PORT="${PORT:-8090}"
HOST="${HOST:-0.0.0.0}"
echo "启动中… 端口 $PORT"
exec node server/index.mjs
