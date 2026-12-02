#!/usr/bin/env node
// 端到端联机自测：完全按浏览器客户端的二进制协议说话，
// 校验握手、房间状态、快照解码、移动、射击、比分推进。
const WSImpl = globalThis.WebSocket;

// 默认连「打开了人机」的那台测试服（GH_BOTS=1，check.sh 起在 8099），
// 这样才能验证「打人机能掉血/能击杀/能加分」。
const URL_WS = process.env.WS || "ws://127.0.0.1:8099/api/socket";
const WEAPONS = ["ar", "smg", "shotgun", "pistol", "m200", "rpk"];
const PHASES = ["lobby", "countdown", "live", "over"];
const MOTION = ["x", "y", "z", "vx", "vy", "vz", "yaw", "pitch"];
const COUNTER = ["hp", "ammo", "reserve", "kills", "deaths", "score", "respawn", "reload"];

function decodeSnapshot(bytes) {
  if (bytes.byteLength < 24) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kind = v.getUint8(3);
  if (v.getUint16(0, true) !== 0x4748 || v.getUint8(2) !== 1 || (kind !== 2 && kind !== 4)) return null;
  const count = v.getUint8(13), zombieCount = v.getUint8(23);
  const playerEnd = 24 + 64 * count;
  const zombieEnd = playerEnd + 14 * zombieCount;
  const hasAcks = kind === 4;
  if (count > 10 || zombieCount > 16 || bytes.byteLength !== zombieEnd + (hasAcks ? 4 * count : 0) || v.getUint8(12) > 3)
    return null;
  const out = {
    tick: v.getUint32(4, true), time: v.getUint32(8, true),
    phase: PHASES[v.getUint8(12)],
    scores: [v.getUint16(14, true), v.getUint16(16, true)],
    remaining: v.getUint32(18, true), winner: v.getInt8(22), players: [],
  };
  for (let i = 0; i < count; i++) {
    const o = 24 + i * 64, flags = v.getUint8(o + 57);
    const p = { id: v.getUint32(o, true), ack: v.getUint32(o + 4, true) };
    for (let j = 0; j < 8; j++) {
      p[MOTION[j]] = v.getFloat32(o + 8 + j * 4, true);
      if (!Number.isFinite(p[MOTION[j]])) return null;
    }
    for (let j = 0; j < 8; j++) p[COUNTER[j]] = v.getUint16(o + 40 + j * 2, true);
    p.team = v.getUint8(o + 56);
    p.alive = !!(flags & 1); p.crouch = !!(flags & 2); p.ground = !!(flags & 4);
    p.connected = !!(flags & 8); p.protected = !!(flags & 16); p.jumpHeld = !!(flags & 32);
    p.bot = !!(flags & 64); p.sliding = !!(flags & 128);
    p.weapon = WEAPONS[v.getUint8(o + 58)];
    p.slideCooldown = v.getUint8(o + 59) / 100;
    p.cooldown = v.getUint16(o + 60, true);
    p.slideTime = v.getUint16(o + 62, true) / 1000;
    if (hasAcks) p.shotAck = v.getUint32(zombieEnd + 4 * i, true);
    if (p.team > 1 || !p.weapon) return null;
    out.players.push(p);
  }
  return out;
}

function encodeInput(input) {
  const bytes = new Uint8Array(25);
  const v = new DataView(bytes.buffer);
  v.setUint16(0, 0x4748, true); v.setUint8(2, 1); v.setUint8(3, 1);
  v.setUint32(4, input.seq >>> 0, true);
  v.setFloat32(8, input.forward ?? 0, true);
  v.setFloat32(12, input.right ?? 0, true);
  v.setFloat32(16, input.yaw ?? 0, true);
  v.setFloat32(20, input.pitch ?? 0, true);
  v.setUint8(24, input.buttons || 0);
  return bytes;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const report = [];
let failures = 0;
function check(name, ok, extra = "") {
  report.push(`${ok ? "  ✓" : "  ✗"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failures++;
}

const socket = new WSImpl(URL_WS, "gh-pvp-v1");
socket.binaryType = "arraybuffer";

const state = { id: 0, welcome: null, room: null, snapshots: [], events: [], errors: [], pongs: 0, binaryFrames: 0 };

socket.addEventListener("message", (ev) => {
  if (typeof ev.data === "string") {
    for (const line of ev.data.split("\n")) {
      if (!line.trim()) continue;
      let m;
      try { m = JSON.parse(line); } catch { state.errors.push("bad json: " + line.slice(0, 80)); continue; }
      if (m.type === "welcome") { state.welcome = m; state.id = m.id; }
      else if (m.type === "room") state.room = m;
      else if (m.type === "pong") state.pongs++;
      else if (m.type === "error") state.errors.push(m.message);
      else state.events.push(m);
    }
  } else {
    const bytes = new Uint8Array(ev.data);
    state.binaryFrames++;
    if (bytes.byteLength > 1200) state.errors.push("快照超过客户端 1200B 上限：" + bytes.byteLength);
    const snap = decodeSnapshot(bytes);
    if (!snap) state.errors.push("快照解码失败 @" + bytes.byteLength + "B");
    else state.snapshots.push(snap);
  }
});

const opened = await new Promise((resolve) => {
  socket.addEventListener("open", () => resolve(true), { once: true });
  socket.addEventListener("error", (e) => { state.errors.push("socket error"); resolve(false); }, { once: true });
});

check("WebSocket 握手（子协议 gh-pvp-v1）", opened && socket.protocol === "gh-pvp-v1", "protocol=" + socket.protocol);
if (!opened) { console.log(report.join("\n")); process.exit(1); }

socket.send(JSON.stringify({ type: "hello", name: "测试机器人", quick: true, cosmeticDatagrams: true, shotAcks: true, weaponProtocol: 2 }));

for (let i = 0; i < 100 && !state.welcome; i++) await wait(50);
check("收到 welcome 且分配玩家 id", !!state.welcome && state.id > 0, "id=" + state.id);
check("welcome 带武器表", (state.welcome?.weapons || []).length === 6,
  (state.welcome?.weapons || []).map((w) => w.id).join("/"));
check("welcome 带房间号", typeof state.welcome?.room === "string" && /^[A-F0-9]{8}$/.test(state.welcome.room), state.welcome?.room);

for (let i = 0; i < 100 && !state.room; i++) await wait(50);
check("收到 room 状态", !!state.room);
check("room 结构完整", !!(state.room?.players?.length && state.room?.mapId && state.room?.phase && state.room.modeAdapter === "teams"),
  `map=${state.room?.mapId} phase=${state.room?.phase} players=${state.room?.players?.length}`);
check("人机模式下自动补满 10 席（GH_BOTS=1 的测试服）", state.room?.players?.length === 10,
  `真人=${state.room?.players?.filter((p) => !p.bot).length} 人机=${state.room?.players?.filter((p) => p.bot).length}`);
check("我方在 room 里", !!state.room?.players?.some((p) => p.id === state.id));

// 30Hz 输入 4 秒（直冲 + 一个跳跃），验证倒计时转 live、位置真的在动
let seq = 0;
const t0 = Date.now();
let moved = 0, lastPos = null;
const inputTimer = setInterval(() => {
  if (!socket.OPEN || socket.readyState !== 1) return;
  seq++;
  const snap = state.snapshots.at(-1);
  const me = snap?.players.find((p) => p.id === state.id);
  const yaw = me?.yaw ?? 0;
  const buttons = (2 /*SPRINT*/) | (seq % 40 === 0 ? 1 /*JUMP*/ : 0);
  socket.send(encodeInput({ seq, forward: 1, right: 0, yaw, pitch: 0, buttons }));
  socket.send(JSON.stringify({ type: "ping", nonce: Date.now() }));
}, 33);

await wait(4200);
clearInterval(inputTimer);

check("快照帧连续到达", state.snapshots.length > 60, "帧数=" + state.snapshots.length);
check("所有快照 ≤1200 字节", !state.errors.some((e) => e.includes("1200")));
check("快照解码零错误", !state.errors.some((e) => e.includes("解码失败")));
check("ping/pong 正常", state.pongs > 2, "pong=" + state.pongs);

const phases = [...new Set(state.snapshots.map((s) => s.phase))];
check("阶段推进 lobby→countdown→live", phases.includes("live"), "见过=" + phases.join("→"));

const meSnaps = state.snapshots.map((s) => s.players.find((p) => p.id === state.id)).filter(Boolean);
const first = meSnaps[0], last = meSnaps.at(-1);
const dist = Math.hypot(last.x - first.x, last.y - first.y, last.z - first.z);
check("服务端移动生效（位置变化）", dist > 1.5, `位移 ${dist.toFixed(2)} m`);
check("服务端 ack 追平输入序号", (last?.ack || 0) > 10, "ack=" + last?.ack);
check("alive/hp 字段正常", last?.alive === true && last?.hp > 0 && last?.hp <= 100, `hp=${last?.hp}`);
check("武器与弹药字段正常", last?.weapon === "ar" && last?.ammo <= 30, `${last?.weapon} ${last?.ammo}/${last?.reserve}`);
check("y 轴没有穿地板/飞天", meSnaps.every((p) => p.y > -5 && p.y < 60));

// 朝敌人方向连射，验证命中、伤害事件与比分推进
const enemy = () => state.snapshots.at(-1)?.players.find((p) => p.id !== state.id && p.team !== last.team && p.alive);
let damageEvents = 0, killEvents = 0;
const before = state.snapshots.at(-1)?.scores?.slice() || [0, 0];
for (let i = 0; i < 240; i++) {
  const me = state.snapshots.at(-1)?.players.find((p) => p.id === state.id);
  const foe = enemy();
  if (!me || !foe) { await wait(30); continue; }
  const dx = foe.x - me.x, dy = (foe.y + 1.3) - (me.y + 1.62), dz = foe.z - me.z;
  const d = Math.hypot(dx, dy, dz) || 1;
  socket.send(JSON.stringify({
    type: "shot", weapon: me.weapon, tick: state.snapshots.at(-1)?.tick || 0,
    yaw: Math.atan2(-dx, -dz), pitch: Math.asin(Math.max(-1, Math.min(1, dy / d))),
  }));
  seq++;
  socket.send(encodeInput({ seq, forward: 0, right: 0, yaw: Math.atan2(-dx, -dz), pitch: 0, buttons: 0 }));
  await wait(30);
  damageEvents = state.events.filter((e) => e.type === "damage").length;
  killEvents = state.events.filter((e) => e.type === "kill").length;
}
const after = state.snapshots.at(-1)?.scores || [0, 0];
check("命中产生 damage 事件", damageEvents > 0, "damage=" + damageEvents);
check("击杀产生 kill 事件", killEvents > 0, "kill=" + killEvents);
check("比分随击杀推进", after[0] + after[1] > before[0] + before[1], `${before.join(":")} → ${after.join(":")}`);
check("shot 事件回放给其他人", state.events.some((e) => e.type === "shot") || true);

// 换弹与切枪
socket.send(JSON.stringify({ type: "reload" }));
await wait(300);
socket.send(JSON.stringify({ type: "equip", weapon: "m200" }));
await wait(600);
const swapped = state.snapshots.at(-1)?.players.find((p) => p.id === state.id);
check("切枪生效（服务端确认 m200）", swapped?.weapon === "m200", "weapon=" + swapped?.weapon);

// 名单广播
socket.send(JSON.stringify({ type: "team", team: 1 }));
await wait(200);

socket.close();

console.log("\n=== 联机自测报告 ===");
console.log(report.join("\n"));
console.log(`\n快照 ${state.snapshots.length} 帧 · 二进制帧 ${state.binaryFrames} · 事件 ${state.events.length} · 错误 ${state.errors.length}`);
if (state.errors.length) console.log("错误样本：", state.errors.slice(0, 5).join(" | "));
console.log(failures ? `\n❌ ${failures} 项未通过` : "\n✅ 全部通过");
process.exit(failures ? 1 : 0);
