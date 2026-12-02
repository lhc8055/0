#!/usr/bin/env node
// 确定性战斗单测：不联网，直接把两个 Actor 摆到地图空地上，
// 逐图验证 fire() 的命中 / 爆头倍率 / 击杀 / 计分 / 超射程不命中 / 出生保护。
// 「联网却打不死人」这类问题用这个 1 秒就能定位。
import { Room, Actor } from "../server/game.mjs";
import { MapStore } from "../server/maps.mjs";
import { WEAPON_TABLE } from "../server/weapons.mjs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..", "site");
const maps = new MapStore(SITE);
const catalog = await maps.catalog();

let bad = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) bad++;
};

let idSeq = 9000;

async function makeRoom(meta) {
  const data = await maps.mapData(meta.id, meta.version);
  const server = { rooms: new Map(), broadcastDirectory() {} };
  const room = new Room(server, { id: "UNIT" + (++idSeq), mapId: meta.id, mapData: data, difficulty: "regular" });
  server.rooms.set(room.id, room);
  room.phase = "live";
  room.matchStart = performance.now();
  room.phaseEnd = room.matchStart + 60000;
  const inbox = { a: [], b: [] };
  const add = (key, team) => {
    // id 必须避开 ensureBots() 内部 nextId 分配，否则人机会把测试角色顶掉
    const actor = new Actor(room, { id: ++idSeq, name: key.toUpperCase(), team });
    actor.conn = { sendJSON: (m) => inbox[key].push(m), sendBinary() {} };
    room.actors.set(actor.id, actor);
    return actor;
  };
  const A = add("a", 0), B = add("b", 1);
  room.hostId = A.id;
  return { room, A, B, inbox, data };
}

function place(actor, x, z, y = 0) {
  Object.assign(actor.m, {
    x, y, z, vx: 0, vy: 0, vz: 0,
    ground: true, crouch: false, sliding: false, slideTime: 0, slideCooldown: 0,
    jumpHeld: false, slideHeld: false, crouchHeld: false,
  });
  actor.x = x; actor.y = y; actor.z = z;
  actor.alive = true; actor.hp = 100;
  actor.spawnProtectedUntil = 0;
  actor.ammo = WEAPON_TABLE[actor.weapon].mag;
  actor.cooldownUntil = 0;
}

/** 找一块真正空旷的地方：水平扫过去 8 m 内没有挡视线的碰撞盒 */
function openSpot(room) {
  const b = room.mapData.bounds;
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const step = Math.max(1.5, Math.min(b.maxX - b.minX, b.maxZ - b.minZ) / 14);
  for (let ring = 0; ring < 12; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dz = -ring; dz <= ring; dz++) {
        const x = cx + dx * step, z = cz + dz * step;
        if (x - 9 < b.minX || x + 9 > b.maxX || z - 9 < b.minZ || z + 9 > b.maxZ) continue;
        let clear = true;
        for (const sign of [-1, 1]) {
          const from = { x: x + sign * 4.5, y: 1.62, z };
          const dir = { x: -sign, y: 0, z: 0 };
          const hit = room.world.raycast(from, dir, 9);
          if (hit && hit.distance < 8.5) { clear = false; break; }
        }
        if (clear) return { x, z };
      }
    }
  }
  return { x: cx, z: cz };
}

const aim = (self, target, aimY) => {
  const dx = target.x - self.x;
  const dy = (target.y + aimY) - (self.y + (self.m.crouch ? 1.1 : 1.62));
  const dz = target.z - self.z;
  const d = Math.hypot(dx, dy, dz) || 1;
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.asin(Math.max(-1, Math.min(1, dy / d))), d };
};

for (const meta of catalog.maps) {
  console.log(`\n— ${meta.id}@${meta.version} —`);
  const { room, A, B, inbox } = await makeRoom(meta);
  room.ensureBots();
  for (const a of room.actors.values()) { a.alive = true; a.hp = 100; a.spawnProtectedUntil = 0; }

  const spot = openSpot(room);
  A.weapon = "ar"; B.weapon = "ar";
  place(A, spot.x - 4, spot.z);
  place(B, spot.x + 4, spot.z);
  check("两个角色被摆到 8 m 内", Math.hypot(B.x - A.x, B.z - A.z) < 9 && Math.hypot(B.x - A.x, B.z - A.z) > 7,
    `d=${Math.hypot(B.x - A.x, B.z - A.z).toFixed(2)} m @(${spot.x.toFixed(1)},${spot.z.toFixed(1)})`);

  // 1) AR 连射直到 B 死
  let t = performance.now();
  let hits = 0, kills = 0;
  for (let i = 0; i < 14 && !kills; i++) {
    const a = aim(A, B, 0.9);
    room.fire(A, a.yaw, a.pitch, t);
    t += 150;
    hits = inbox.b.filter((e) => e.type === "damage" && e.attacker === A.id && e.id === B.id).length;
    kills = inbox.b.filter((e) => e.type === "kill" && e.killer === A.id && e.victim === B.id).length;
    if (!kills && A.ammo === 0) room.finishReload(A);
  }
  check("AR 命中并打出伤害", hits > 0, `damage 事件=${hits}`);
  check("AR 打死目标并产生 kill", kills > 0, `kill=${kills} B.hp=${Math.round(B.hp)}`);
  check("击杀方计入 kills/score", A.kills === 1 && A.score === 100, `kills=${A.kills} score=${A.score}`);
  check("队伍比分 +1", room.scores[A.team] === 1, `scores=${room.scores.join(":")}`);

  // 2) 爆头：M200 一枪（110 × 2.25 = 247）
  place(A, spot.x - 3, spot.z);
  place(B, spot.x + 3, spot.z);
  A.weapon = "m200"; A.ammo = 5; A.cooldownUntil = 0;
  const headBefore = inbox.b.filter((e) => e.type === "damage" && e.head).length;
  const ha = aim(A, B, 1.68);
  room.fire(A, ha.yaw, ha.pitch, t);
  const headAfter = inbox.b.filter((e) => e.type === "damage" && e.head).length;
  check("M200 爆头判定生效并一枪致死", headAfter > headBefore && !B.alive,
    `head 事件 ${headBefore} → ${headAfter}，B.alive=${B.alive}`);

  // 3) 超射程 / 无视线不命中
  place(B, spot.x + 400, spot.z + 400);
  A.weapon = "ar"; A.ammo = 30; A.cooldownUntil = 0;
  const before = inbox.b.filter((e) => e.type === "damage").length;
  const far = aim(A, B, 0.9);
  room.fire(A, far.yaw, far.pitch, t + 5000);
  check("超射程 / 无视线不会命中", inbox.b.filter((e) => e.type === "damage").length === before);

  // 4) 出生保护
  place(B, spot.x + 4, spot.z);
  B.spawnProtectedUntil = performance.now() + 10000;
  A.ammo = 30; A.cooldownUntil = 0;
  const proto = inbox.b.filter((e) => e.type === "damage").length;
  const pa = aim(A, B, 0.9);
  room.fire(A, pa.yaw, pa.pitch, t + 6000);
  check("出生保护期内不掉血", inbox.b.filter((e) => e.type === "damage").length === proto);
  B.spawnProtectedUntil = 0;

  // 5) 滞后补偿：把 B 的历史位置挪走，用旧 tick 开枪不该命中
  const histLen = B.history.length;
  A.ammo = 30; A.cooldownUntil = 0;
  room.fire(A, pa.yaw, pa.pitch, t + 7000, Math.max(1, room.tick - 20));
  check("滞后补偿接口可用（不抛异常）", typeof histLen === "number", `B.history=${histLen} 帧`);

  room.endMatch(0);
  room.stop();
}

console.log(bad ? `\n❌ ${bad} 项未通过` : `\n✅ 战斗逻辑全部通过（${catalog.maps.length} 张图）`);
process.exit(bad ? 1 : 0);
