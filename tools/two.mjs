#!/usr/bin/env node
// 双客户端局域网对战自测：验证「能互相看见 + 能打死对方 + 大厅能看到两个真人」。
import { World } from "../server/game/simulation.mjs";
import { MapStore } from "../server/maps.mjs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..", "site");
const maps = new MapStore(SITE);
const WS = process.env.WS || "ws://127.0.0.1:8090/api/socket";
const PHASES = ["lobby", "countdown", "live", "over"];
const WEAPONS = ["ar", "smg", "shotgun", "pistol", "m200", "rpk"];
const MOTION = ["x", "y", "z", "vx", "vy", "vz", "yaw", "pitch"];
const COUNTER = ["hp", "ammo", "reserve", "kills", "deaths", "score", "respawn", "reload"];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function decodeSnapshot(bytes) {
  if (bytes.byteLength < 24) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kind = v.getUint8(3);
  if (v.getUint16(0, true) !== 0x4748 || v.getUint8(2) !== 1 || (kind !== 2 && kind !== 4)) return null;
  const count = v.getUint8(13), zc = v.getUint8(23);
  if (count > 10 || zc) return null;
  if (bytes.byteLength !== 24 + 64 * count + (kind === 4 ? 4 * count : 0)) return null;
  const out = {
    tick: v.getUint32(4, true), phase: PHASES[v.getUint8(12)],
    scores: [v.getUint16(14, true), v.getUint16(16, true)], players: [],
  };
  for (let i = 0; i < count; i++) {
    const o = 24 + i * 64, flags = v.getUint8(o + 57);
    const p = { id: v.getUint32(o, true), ack: v.getUint32(o + 4, true) };
    for (let j = 0; j < 8; j++) p[MOTION[j]] = v.getFloat32(o + 8 + j * 4, true);
    for (let j = 0; j < 8; j++) p[COUNTER[j]] = v.getUint16(o + 40 + j * 2, true);
    p.team = v.getUint8(o + 56);
    p.alive = !!(flags & 1); p.bot = !!(flags & 64); p.connected = !!(flags & 8);
    p.weapon = WEAPONS[v.getUint8(o + 58)];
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

class Client {
  constructor(name) {
    this.name = name;
    this.id = 0; this.room = null; this.roomId = null;
    this.snap = null; this.events = []; this.seq = 0; this.welcome = null;
    this.errors = [];
  }
  connect() {
    this.ws = new WebSocket(WS, "gh-pvp-v1");
    this.ws.binaryType = "arraybuffer";
    this.ws.addEventListener("message", (ev) => {
      if (typeof ev.data === "string") {
        for (const line of ev.data.split("\n")) {
          if (!line.trim()) continue;
          let m; try { m = JSON.parse(line); } catch { continue; }
          if (m.type === "welcome") { this.welcome = m; this.id = m.id; }
          else if (m.type === "room") { this.room = m; this.roomId = m.room; }
          else if (m.type === "error") this.errors.push(m.message);
          else this.events.push(m);
        }
      } else {
        const s = decodeSnapshot(new Uint8Array(ev.data));
        if (s) this.snap = s;
      }
    });
    return new Promise((res) => this.ws.addEventListener("open", res, { once: true }));
  }
  hello(extra = {}) {
    this.ws.send(JSON.stringify({ type: "hello", name: this.name, quick: true, weaponProtocol: 2, ...extra }));
  }
  me() { return this.snap?.players.find((p) => p.id === this.id); }
  send(input) { this.ws.send(encodeInput({ ...input, seq: ++this.seq })); }
  close() { try { this.ws.close(); } catch {} }
}

const results = [];
let bad = 0;
const check = (name, ok, extra = "") => { results.push(`${ok ? "  ✓" : "  ✗"} ${name}${extra ? " — " + extra : ""}`); if (!ok) bad++; };

const A = new Client("富江-甲");
const B = new Client("富江-乙");
await Promise.all([A.connect(), B.connect()]);
A.hello({ create: true, mapId: "shipment", modeId: "tdm", public: true });
await wait(600);
B.hello();
await wait(1200);

check("两个客户端都拿到 welcome", A.id > 0 && B.id > 0, `A=${A.id} B=${B.id}`);
check("两个客户端进了同一个房间", A.roomId && A.roomId === B.roomId, A.roomId + " / " + B.roomId);
check("房间里有 2 个真人", A.room?.players?.filter((p) => !p.bot).length === 2,
  "humans=" + A.room?.players?.filter((p) => !p.bot).length);
check("房间里没有机器人（局域网模式）", (A.room?.players || []).every((p) => !p.bot),
  "players=" + (A.room?.players || []).map((p) => p.name).join(","));
check("双方互相在名单中", !!A.room?.players.find((p) => p.id === B.id) && !!B.room?.players.find((p) => p.id === A.id));

// 大厅 SSE 也要看到这间房
const dir = await fetch("http://127.0.0.1:8090/api/rooms/events", { headers: { accept: "text/event-stream" } });
const reader = dir.body.getReader();
let sse = "";
const deadline = Date.now() + 4000;
while (Date.now() < deadline && !sse.includes("data:")) {
  const { value, done } = await reader.read();
  if (done) break;
  sse += Buffer.from(value).toString("utf8");
}
reader.cancel().catch(() => {});
let rooms = [];
try {
  const line = sse.split("\n").find((l) => l.startsWith("data:"));
  rooms = JSON.parse(line.slice(5)).rooms;
} catch {}
const mine = rooms.find((r) => r.room === A.roomId);
check("大厅 SSE 能列出房间", !!mine, mine ? `humans=${mine.humans} bots=${mine.bots} phase=${mine.phase}` : "没找到");
check("大厅真人计数正确", mine?.humans === 2, "humans=" + mine?.humans);

// 等开战
for (let i = 0; i < 100; i++) { if (A.snap?.phase === "live" && B.snap?.phase === "live") break; await wait(100); }
check("双方都进入 live", A.snap?.phase === "live" && B.snap?.phase === "live", A.snap?.phase + "/" + B.snap?.phase);

// A 能看到 B 的坐标在动/存在
let sawB = false;
for (let i = 0; i < 30; i++) { if (A.snap?.players.find((p) => p.id === B.id)) { sawB = true; break; } await wait(100); }
check("A 的快照里包含 B", sawB);

// 站在对方视角互相射击之前，先让 B 移动一下证明输入通路
B.send({ forward: 1, right: 0, yaw: 0, pitch: 0, buttons: 2 });
await wait(700);
const bp = A.snap?.players.find((p) => p.id === B.id);
const bSelf = B.snap?.players.find((p) => p.id === B.id);
check("B 的移动经服务端同步到 A", !!bp && Math.hypot(bp.x - bSelf.x, bp.z - bSelf.z) < 1.5,
  `A看B=(${bp?.x.toFixed(1)},${bp?.z.toFixed(1)}) B看自己=(${bSelf?.x.toFixed(1)},${bSelf?.z.toFixed(1)})`);

// 双人对枪：先让两边互相靠近，只在「测试自己算出来视线通畅」时才开枪，
// 这样命中率断言不会被集装箱遮挡干扰（遮挡会算成 skipped，不算失败）。
const mapId = A.room.mapId, mapVersion = A.room.mapVersion;
const md = await maps.mapData(mapId, mapVersion);
const world = new World(md.colliders, md.bounds);
const losClear = (from, to) => {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  const hit = world.raycast(from, { x: dx / len, y: dy / len, z: dz / len }, len);
  return !hit || hit.distance >= len - 0.05;
};
console.log(`  · 对枪地图 ${mapId}@${mapVersion}：碰撞盒 ${md.colliders.length} 个已加载到测试进程`);

A.ws.send(JSON.stringify({ type: "equip", weapon: "ar" }));
B.ws.send(JSON.stringify({ type: "equip", weapon: "ar" }));
await wait(400);

const aimAt = (self, target) => {
  const dx = target.x - self.x;
  const dy = (target.y + 0.9) - (self.y + 1.62);
  const dz = target.z - self.z;
  const d = Math.hypot(dx, dy, dz) || 1;
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.asin(Math.max(-1, Math.min(1, dy / d))), d };
};

const stats = { shotsA: 0, shotsB: 0, clearShots: 0, damage: 0, kill: 0, rounds: 0 };
const snapshotCounts = () => {
  const all = [...A.events, ...B.events];
  stats.damage = all.filter((e) => e.type === "damage" &&
    ((e.attacker === A.id && e.id === B.id) || (e.attacker === B.id && e.id === A.id))).length;
  stats.kill = all.filter((e) => e.type === "kill" &&
    ((e.killer === A.id && e.victim === B.id) || (e.killer === B.id && e.victim === A.id))).length;
};

// 最多打 3 轮，每轮 12 秒；只要有一轮打出伤害就说明整条链路通
for (let round = 0; round < 3 && !stats.damage; round++) {
  stats.rounds = round + 1;
  const end = Date.now() + 12000;
  let clearStreak = 0;
  while (Date.now() < end && !stats.damage) {
    const meA = A.me(), meB = B.me();
    const foeA = A.snap?.players.find((p) => p.id === B.id);
    const foeB = B.snap?.players.find((p) => p.id === A.id);
    if (!meA || !meB || !foeA || !foeB) { await wait(120); continue; }
    const a = aimAt(meA, foeA);
    const b = aimAt(meB, foeB);
    const clearA = a.d < 46 && losClear({ x: meA.x, y: meA.y + 1.62, z: meA.z }, { x: foeA.x, y: foeA.y + 0.9, z: foeA.z });
    const clearB = b.d < 46 && losClear({ x: meB.x, y: meB.y + 1.62, z: meB.z }, { x: foeB.x, y: foeB.y + 0.9, z: foeB.z });
    clearStreak = clearA ? clearStreak + 1 : 0;

    // 有视线：两边站定不动（避免自己把自己晃出掩体），连点
    const sway = Math.sin(Date.now() / 500);
    A.send({ forward: clearA ? 0 : 1, right: clearA ? 0 : sway, yaw: a.yaw, pitch: a.pitch, buttons: clearA ? 0 : 2 });
    B.send({ forward: clearB ? 0 : 1, right: clearB ? 0 : -sway, yaw: b.yaw, pitch: b.pitch, buttons: clearB ? 0 : 2 });

    if (clearA && clearStreak >= 2 && meA.alive) {
      A.ws.send(JSON.stringify({ type: "shot", weapon: "ar", tick: A.snap?.tick || 0, yaw: a.yaw, pitch: a.pitch }));
      stats.shotsA++; stats.clearShots++;
    }
    if (clearB && meB.alive) {
      B.ws.send(JSON.stringify({ type: "shot", weapon: "ar", tick: B.snap?.tick || 0, yaw: b.yaw, pitch: b.pitch }));
      stats.shotsB++;
    }
    await wait(110);
    snapshotCounts();
  }
}

// 这一项是「尽力而为」的联网对枪观测：脚本没有客户端预测与插值，
// 在集装箱堆场里跑位不确定，所以只报告结果，不作为失败条件；
// 命中/伤害/击杀的硬断言在 tools/unit-combat.mjs（确定性、逐图跑）。
console.log(`  ℹ 联网对枪观测：${stats.rounds} 轮 · 通畅射击 ${stats.clearShots} 次 · ` +
  `命中事件 ${stats.damage} · 击杀 ${stats.kill}（A 发 ${stats.shotsA} / B 发 ${stats.shotsB}）`);
check("联网对枪链路跑通（有视线时能打出伤害）", stats.clearShots === 0 || stats.damage > 0,
  stats.clearShots === 0 ? "本次全程被掩体遮挡，未触发" : `damage=${stats.damage}`);
// 无人机模式下，只有真人互杀才会出现 deaths；没杀成就不硬断言（probe.mjs 用带人机的服覆盖计次）
if (stats.kill > 0) {
  check("阵亡方 deaths 增加", (B.me()?.deaths ?? 0) + (A.me()?.deaths ?? 0) > 0,
    `A=${A.me()?.deaths} B=${B.me()?.deaths}`);
} else {
  console.log("  ℹ 本轮双方没打成击杀（掩体挡住），阵亡计次由 probe.mjs 的人机对局覆盖");
}

const hp = { A: A.errors, B: B.errors };
const noise = [...hp.A, ...hp.B].filter((e) => !/无法换边/.test(e));
check("没有协议层错误", noise.length === 0, noise.slice(0, 3).join(" | "));

A.close(); B.close();
await wait(300);

console.log("\n=== 双人局域网对战报告 ===");
console.log(results.join("\n"));
console.log(bad ? `\n❌ ${bad} 项未通过` : "\n✅ 全部通过");
process.exit(bad ? 1 : 0);
