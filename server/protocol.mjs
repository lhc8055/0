// 线上协议编解码：与 site/client/net.js 的 decodeSnapshot / decodeCosmeticEvent
// 完全对齐（小端、固定长度、逐字节一致，多一个字节客户端就整帧丢弃）。
export const WEAPONS = ["ar", "smg", "shotgun", "pistol", "m200", "rpk"];
export const PHASES = ["lobby", "countdown", "live", "over"];
export const INPUT_BYTES = 25;
export const INPUT_MAGIC = 0x4748;

const ENC = new TextEncoder();
export const utf8 = (s) => ENC.encode(String(s));

/** 解析客户端 25 字节移动报文 */
export function decodeInput(buf) {
  if (buf.byteLength !== INPUT_BYTES) return null;
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (v.getUint16(0, true) !== INPUT_MAGIC || v.getUint8(2) !== 1 || v.getUint8(3) !== 1) return null;
  return {
    seq: v.getUint32(4, true),
    forward: v.getFloat32(8, true),
    right: v.getFloat32(12, true),
    yaw: v.getFloat32(16, true),
    pitch: v.getFloat32(20, true),
    buttons: v.getUint8(24),
  };
}

export const FLAG = {
  alive: 1, crouch: 2, ground: 4, connected: 8,
  protected: 16, jumpHeld: 32, bot: 64, sliding: 128,
};

const MOTION = ["x", "y", "z", "vx", "vy", "vz", "yaw", "pitch"];
const COUNTER = ["hp", "ammo", "reserve", "kills", "deaths", "score", "respawn", "reload"];

/**
 * 快照编码器，kind=2（不带 shotAck）。缓冲区复用。
 * 24 + 64*n 字节，n<=10 → 最大 664，安全落在客户端 1200 上限内。
 */
export class SnapshotWriter {
  constructor(maxPlayers = 10) {
    this.bytes = new Uint8Array(24 + 64 * maxPlayers);
    this.view = new DataView(this.bytes.buffer);
  }
  /**
   * @param {object} s {tick,time,phase,scores,remaining,winner,players[]}
   * @returns {Uint8Array|null}
   */
  write(s) {
    const n = Math.min(s.players.length, 10);
    const size = 24 + 64 * n;
    const v = this.view;
    v.setUint16(0, INPUT_MAGIC, true);
    v.setUint8(2, 1);
    v.setUint8(3, 2);
    v.setUint32(4, s.tick >>> 0, true);
    v.setUint32(8, s.time >>> 0, true);
    v.setUint8(12, Math.max(0, PHASES.indexOf(s.phase)));
    v.setUint8(13, n);
    v.setUint16(14, clampU16(s.scores?.[0]), true);
    v.setUint16(16, clampU16(s.scores?.[1]), true);
    v.setUint32(18, s.remaining >>> 0, true);
    v.setInt8(22, s.winner | 0);
    v.setUint8(23, 0); // zombieCount：团队模式恒为 0
    for (let i = 0; i < n; i++) {
      const p = s.players[i];
      const o = 24 + i * 64;
      v.setUint32(o + 0, p.id >>> 0, true);
      v.setUint32(o + 4, p.ack >>> 0, true);
      for (let j = 0; j < 8; j++) {
        const value = Number(p[MOTION[j]]);
        v.setFloat32(o + 8 + j * 4, Number.isFinite(value) ? value : 0, true);
      }
      for (let j = 0; j < 8; j++) v.setUint16(o + 40 + j * 2, clampU16(p[COUNTER[j]]), true);
      v.setUint8(o + 56, p.team & 1);
      let flags = 0;
      if (p.alive) flags |= FLAG.alive;
      if (p.crouch) flags |= FLAG.crouch;
      if (p.ground) flags |= FLAG.ground;
      if (p.connected !== false) flags |= FLAG.connected;
      if (p.protected) flags |= FLAG.protected;
      if (p.jumpHeld) flags |= FLAG.jumpHeld;
      if (p.bot) flags |= FLAG.bot;
      if (p.sliding) flags |= FLAG.sliding;
      v.setUint8(o + 57, flags);
      v.setUint8(o + 58, Math.max(0, WEAPONS.indexOf(p.weapon)));
      v.setUint8(o + 59, Math.min(255, Math.round((p.slideCooldown || 0) * 100)));
      v.setUint16(o + 60, clampU16(p.cooldown), true);
      v.setUint16(o + 62, clampU16(Math.round((p.slideTime || 0) * 1000)), true);
    }
    return this.bytes.subarray(0, size);
  }
}

const clampU16 = (x) => {
  const v = Math.round(Number(x) || 0);
  return v < 0 ? 0 : v > 65535 ? 65535 : v;
};

/** kind=3 化妆事件（枪口火光/枪声回放），36 字节 */
export function encodeCosmetic({ id, weapon, x, y, z, dx, dy, dz }) {
  const bytes = new Uint8Array(36);
  const v = new DataView(bytes.buffer);
  v.setUint16(0, INPUT_MAGIC, true);
  v.setUint8(2, 1);
  v.setUint8(3, 3);
  v.setUint32(4, id >>> 0, true);
  v.setUint8(8, Math.max(0, WEAPONS.indexOf(weapon)));
  const vals = [x, y, z, dx, dy, dz];
  for (let i = 0; i < 6; i++) v.setFloat32(12 + i * 4, Number(vals[i]) || 0, true);
  return bytes;
}
