// 零依赖 RFC6455 WebSocket 服务端实现。
// 只支持联机需要的部分：文本帧 / 二进制帧 / ping-pong / close / 分包与掩码解码。
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const OP = { CONT: 0x0, TEXT: 0x1, BIN: 0x2, CLOSE: 0x8, PING: 0x9, PONG: 0xa };

export function acceptKey(key) {
  return createHash("sha1").update(key + GUID, "binary").digest("base64");
}

export class WebSocketServer extends EventEmitter {
  /**
   * @param {import("node:http").Server} server
   * @param {{path?: string, protocol?: string, maxPayload?: number}} options
   */
  constructor(server, { path = "/api/socket", protocol = "gh-pvp-v1", maxPayload = 1 << 20 } = {}) {
    super();
    this.protocol = protocol;
    this.maxPayload = maxPayload;
    server.on("upgrade", (req, socket, head) => {
      const url = new URL(req.url, "http://x");
      if (url.pathname !== path) return socket.destroy();
      const key = req.headers["sec-websocket-key"];
      if (!key) return socket.destroy();
      const offered = String(req.headers["sec-websocket-protocol"] || "")
        .split(",").map((s) => s.trim()).filter(Boolean);
      // 客户端只在协商出 gh-pvp-v1 时才认为连接成功
      const chosen = offered.includes(protocol) ? protocol : null;
      if (!chosen) {
        socket.end("HTTP/1.1 400 Bad Request\r\nSec-WebSocket-Version: 13\r\n\r\n");
        return;
      }
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\n" +
          "Upgrade: websocket\r\n" +
          "Connection: Upgrade\r\n" +
          `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n` +
          `Sec-WebSocket-Protocol: ${chosen}\r\n\r\n`,
      );
      socket.setNoDelay(true);
      const conn = new WebSocketConnection(socket, { maxPayload });
      if (head && head.length) conn._feed(head);
      this.emit("connection", conn, req);
    });
  }
}

class WebSocketConnection extends EventEmitter {
  constructor(socket, { maxPayload }) {
    super();
    this.socket = socket;
    this.maxPayload = maxPayload;
    this.buf = Buffer.alloc(0);
    this.fragments = [];
    this.fragmentOp = 0;
    this.closed = false;
    socket.on("data", (chunk) => this._feed(chunk));
    socket.on("close", () => this._finish());
    socket.on("error", () => this._finish());
    socket.on("end", () => this._finish());
  }
  get open() { return !this.closed && this.socket.writable; }
  _finish() {
    if (this.closed) return;
    this.closed = true;
    this.emit("close");
  }
  close(code = 1000, reason = "") {
    if (this.closed) return;
    const r = Buffer.from(reason);
    const payload = Buffer.alloc(2 + Math.min(r.length, 120));
    payload.writeUInt16BE(code, 0);
    r.copy(payload, 2, 0, Math.min(r.length, 120));
    try { this._frame(OP.CLOSE, payload); } catch {}
    this.closed = true;
    try { this.socket.end(); } catch {}
    this.emit("close");
  }
  /** 发送文本（自动补换行，客户端按行切 JSON） */
  sendText(text) { return this.sendRaw(OP.TEXT, Buffer.from(text, "utf8")); }
  sendJSON(obj) { return this.sendText(JSON.stringify(obj) + "\n"); }
  /** 发送二进制数据报式帧（快照） */
  sendBinary(buf) { return this.sendRaw(OP.BIN, Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)); }
  sendRaw(op, payload) {
    if (!this.open) return false;
    const max = 8192; // 客户端对单帧快照只吃到 8192 缓冲，实际按 1200 限制
    if (payload.length > max) return false;
    if (this.socket.writableNeedDrain) return false;
    return this._frame(op, payload);
  }
  ping() { if (this.open) this._frame(OP.PING, Buffer.alloc(0)); }
  _frame(op, payload) {
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[1] = 127;
      header.writeUInt32BE(0, 2);
      header.writeUInt32BE(len, 6);
    }
    header[0] = 0x80 | op;
    return this.socket.write(Buffer.concat([header, payload]));
  }
  _feed(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const op = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        const hi = this.buf.readUInt32BE(2);
        if (hi !== 0) { this.close(1009, "too big"); return; }
        len = this.buf.readUInt32BE(6);
        off = 10;
      }
      if (len > this.maxPayload) { this.close(1009, "too big"); return; }
      const maskOff = off;
      if (masked) off += 4;
      if (this.buf.length < off + len) return;
      let payload = this.buf.subarray(off, off + len);
      if (masked) {
        const mask = this.buf.subarray(maskOff, maskOff + 4);
        const out = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
        payload = out;
      } else {
        payload = Buffer.from(payload);
      }
      this.buf = this.buf.subarray(off + len);
      this._dispatch(fin, op, payload);
    }
  }
  _dispatch(fin, op, payload) {
    switch (op) {
      case OP.PING: this._frame(OP.PONG, payload); return;
      case OP.PONG: return;
      case OP.CLOSE: this.close(1000); return;
      case OP.TEXT:
      case OP.BIN:
        if (!fin) { this.fragmentOp = op; this.fragments = [payload]; return; }
        this._message(op, payload);
        return;
      case OP.CONT:
        this.fragments.push(payload);
        if (!fin) return;
        this._message(this.fragmentOp, Buffer.concat(this.fragments));
        this.fragments = [];
        return;
      default:
        this.close(1002, "bad op");
    }
  }
  _message(op, payload) {
    if (op === OP.TEXT) this.emit("message", payload.toString("utf8"), false);
    else this.emit("binary", payload);
  }
}
