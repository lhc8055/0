// 地图资源：从 site/assets/maps 读取 manifest / world / gameplay，
// 组装成 /api/catalog 与 /api/maps/:id 需要的形状（与线上服务器一致）。
import { readFile, writeFile, mkdir, access } from "node:fs/promises";
import { join } from "node:path";

const MAP_IDS = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export class MapStore {
  /** @param {string} siteRoot site/ 绝对路径 */
  constructor(siteRoot) {
    this.root = join(siteRoot, "assets/maps");
    this.cache = new Map();
  }
  async registry() {
    return JSON.parse(await readFile(join(this.root, "catalog.json"), "utf8"));
  }
  async manifest(id, version) {
    return JSON.parse(await readFile(join(this.root, id, version, "manifest.json"), "utf8"));
  }
  async json(id, version, name) {
    return JSON.parse(await readFile(join(this.root, id, version, name), "utf8"));
  }
  /** /api/catalog 的返回体 */
  async catalog() {
    const reg = await this.registry();
    const maps = [];
    const modeSet = new Set();
    for (const { id, version } of reg.maps) {
      const m = await this.manifest(id, version);
      if (m.training === false) continue;
      const modes = ["tdm"];
      modes.forEach((x) => modeSet.add(x));
      maps.push({
        id,
        name: m.name,
        version,
        clientScene: m.clientScene,
        ...(m.sceneAsset ? {
          sceneAsset: m.sceneAsset,
          sceneSHA256: m.sceneSHA256,
          sceneBytes: m.sceneBytes,
        } : {}),
        environment: m.environment,
        modes,
      });
    }
    return {
      defaultMap: reg.defaultMap,
      defaultMode: "tdm",
      maps,
      modes: [{ id: "tdm", name: "团队死斗", clientAdapter: "teams" }],
    };
  }
  /** /api/maps/:id 的返回体（客户端只校验 bounds/colliders/glass/nodes） */
  async mapData(id, version) {
    if (!MAP_IDS.test(id) || !VERSION.test(version)) throw Error("bad map id");
    const key = `${id}@${version}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const [manifest, world, gameplay] = await Promise.all([
      this.manifest(id, version),
      this.json(id, version, "world.json"),
      this.json(id, version, "gameplay.json"),
    ]);
    const data = {
      ...world,
      mapId: id,
      name: manifest.name,
      version,
      clientScene: manifest.clientScene,
      ...(manifest.sceneAsset ? {
        sceneAsset: manifest.sceneAsset,
        sceneSHA256: manifest.sceneSHA256,
        sceneBytes: manifest.sceneBytes,
      } : {}),
      environment: manifest.environment,
      spawns: (gameplay.spawns || []).map((s) => ({
        pos: Array.isArray(s.pos) ? { X: s.pos[0], Y: s.pos[1], Z: s.pos[2] } : s.pos,
        yaw: s.yaw,
        team: s.team,
      })),
      anchors: gameplay.anchors || [],
    };
    // 服务端自己用的规范化副本
    const runtime = {
      mapId: id,
      version,
      bounds: world.bounds,
      colliders: world.colliders,
      glass: world.glass || [],
      nodes: world.nodes || [],
      spawns: (gameplay.spawns || []).map((s) => {
        const p = Array.isArray(s.pos) ? { x: s.pos[0], y: s.pos[1], z: s.pos[2] } : { x: s.pos.X, y: s.pos.Y, z: s.pos.Z };
        return { x: p.x ?? 0, y: p.y ?? 0, z: p.z ?? 0, yaw: Number.isFinite(s.yaw) ? s.yaw : 0, team: s.team | 0 };
      }),
      payload: data,
    };
    this.cache.set(key, runtime);
    return runtime;
  }
}
