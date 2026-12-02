@echo off
REM 富江 · 落日时刻 局域网服 一键启动（Windows）
cd /d "%~dp0"
if "%PORT%"=="" set PORT=8090
echo 启动中… 端口 %PORT%
node server\index.mjs
pause
