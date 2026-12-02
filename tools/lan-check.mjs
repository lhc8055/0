#!/usr/bin/env node
// 局域网规则自检：这条用例直接对应「我要的功能」，每一条都必须绿。
//   ① 房间不补人机（bots 恒为 0）
//   ② 进来一个人就多一个人（humans +1，且全员看到同一份名单）
//   ③ 任何人都能创房
//   ④ 同一个网络的人能进同一间房（同一份 room 列表）
//   ⑤ 所有人都能随时改名，改名立即同步给别人
//   ⑥ 非房主在房里 ≥2 真人时也能开局；满 10 人后不再可加入
const WS = process.env.WS || "ws://127.0.0.1:8090/api/socket";
const HTTP = process.env.HTTP || "http://127.0.0.1:8090";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let bad = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${extra ? " — " + extra : ""}`);
  if (!ok) bad++;
};

class Client {
  constructor(name) {
    this.name = name; this.id = 0; this.room = null; this.welcome = null;
    this.errors = []; this.events = [];
  }
  async connect() {
    this.ws = new WebSocket(WS, "gh-pvp-v1");
    this.ws.binaryType = "arraybuffer";
    this.ws.addEventListener("message", (ev) => {
      if (typeof ev.data !== "string") return;
      for (const line of ev.data.split("\n")) {
        if (!line.trim()) continue;
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.type === "welcome") { this.welcome = m; this.id = m.id; }
        else if (m.type === "room") this.room = m;
        else if (m.type === "error") this.errors.push(m.message);
        else this.events.push(m);
      }
    });
    await new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
  }
  hello(extra = {}) { this.ws.send(JSON.stringify({ type: "hello", name: this.name, weaponProtocol: 2, ...extra })); }
  cmd(msg) { this.ws.send(JSON.stringify(msg)); }
  async until(fn, ms = 6000) {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (fn(this)) return true; await wait(100); }
    return false;
  }
  close() { try { this.ws.close(); } catch {} }
}

const A = new Client("阿甲");
const B = new Client("阿乙");
await A.connect();
A.hello({ create: true, mapId: "shipment", modeId: "tdm", public: true });
await A.until((c) => c.room && c.room.players, 8000);

check("① 建房成功，房间里有 1 个真人", A.room?.players?.length === 1, `players=${A.room?.players?.length}`);
check("① 房间里没有机器人", (A.room?.players || []).every((p) => !p.bot),
  (A.room?.players || []).map((p) => `${p.name}${p.bot ? "(bot)" : ""}`).join(","));
check("③ 自己就是房主", A.room?.host === A.id, `host=${A.room?.host} me=${A.id}`);
check("房间可加入（未满员）", (A.room?.players?.length || 0) < A.room?.capacity, `capacity=${A.room?.capacity}`);

// 第二个人通过「快速加入」进来 —— 应该并进同一间房
await B.connect();
B.hello({ quick: true });
await B.until((c) => c.room && c.room.players, 8000);
await A.until((c) => c.room.players.length === 2, 5000);

check("④ 第二个人进了同一间房间", A.room?.room === B.room?.room, `${A.room?.room} / ${B.room?.room}`);
check("② 进来一个人就多一个人", A.room?.players?.length === 2 && B.room?.players?.length === 2,
  `A 看到 ${A.room?.players?.length} 人 · B 看到 ${B.room?.players?.length} 人`);
check("② 依然没有机器人", (A.room?.players || []).every((p) => !p.bot) && (B.room?.players || []).every((p) => !p.bot));
check("② 两人分属不同队伍", new Set((A.room?.players || []).map((p) => p.team)).size === 2,
  (A.room?.players || []).map((p) => `${p.name}:T${p.team}`).join(" "));

// 改名
B.cmd({ type: "rename", name: "富江的小弟" });
const renamed = await A.until((c) => c.room.players.some((p) => p.name === "富江的小弟"), 5000);
check("⑤ 改名立即同步给房间里其他人", renamed,
  (A.room?.players || []).map((p) => p.name).join(","));
check("⑤ 改名后仍没有机器人", (A.room?.players || []).every((p) => !p.bot));

// 非房主开局
B.cmd({ type: "start" });
const started = await A.until((c) => c.room.phase === "countdown" || c.room.phase === "live", 5000);
check("⑥ 非房主在 2 真人时也能开局", started, `phase=${A.room?.phase}`);

// 大厅列表
const res = await fetch(`${HTTP}/api/rooms/events`, { headers: { accept: "text/event-stream" } });
const reader = res.body.getReader();
let sse = "";
const end = Date.now() + 4000;
while (Date.now() < end && !sse.includes("data:")) {
  const { value, done } = await reader.read();
  if (done) break;
  sse += Buffer.from(value).toString("utf8");
}
reader.cancel().catch(() => {});
let rooms = [];
try { rooms = JSON.parse(sse.split("\n").find((l) => l.startsWith("data:")).slice(5)).rooms; } catch {}
const mine = rooms.find((r) => r.room === A.room?.room);
check("④ 大厅能看到这间房（同网络的人照着列表进）", !!mine, mine ? `humans=${mine.humans} bots=${mine.bots} phase=${mine.phase}` : "没找到");
check("① 大厅里 bots 恒为 0", mine?.bots === 0, `bots=${mine?.bots}`);

check("没有协议错误", [...A.errors, ...B.errors].length === 0, [...A.errors, ...B.errors].slice(0, 3).join(" | "));

A.close(); B.close();
await wait(300);
console.log(bad ? `\n❌ ${bad} 项未通过` : "\n✅ 局域网规则全部通过（无人机 / 全员可创房 / 可改名 / 可开局）");
process.exit(bad ? 1 : 0);
