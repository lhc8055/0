// 桌面版入口：按顺序做三件事，最后打成单文件 exe
//   1. env.mjs  —— 定位应用目录、设 GH_SITE/PORT、关人机
//   2. server/index.mjs —— 起 HTTP + WebSocket 服务（打包时整包进来）
//   3. open.mjs —— 轮询就绪后自动开浏览器 + 复制地址到剪贴板
import "./env.mjs";
import "../server/index.mjs";
import "./open.mjs";
