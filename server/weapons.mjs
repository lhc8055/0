// 武器数值表 —— 直接取自客户端主包 dist/game.js 里的 Ya 表
// (KR-7 CARBINE / VESPER 9 / M12 BREACHER / STRIX 9 / M200 INTERVENTION / RPK)。
// 服务端权威伤害、射速、弹匣、换弹都必须和客户端表现一致，否则会「打不死人」。
export const WEAPON_TABLE = {
  ar: { rpm: 720, dmg: [31, 22], range: [20, 46], head: 1.55, mag: 30, reserve: 150, pellets: 1, reload: 1750, auto: true, mobility: 1, adsMove: 1 },
  smg: { rpm: 910, dmg: [25, 15], range: [11, 30], head: 1.4, mag: 32, reserve: 160, pellets: 1, reload: 1550, auto: true, mobility: 1.06, adsMove: 1.15 },
  shotgun: { rpm: 72, dmg: [23, 7], range: [7, 17], head: 1.2, mag: 6, reserve: 30, pellets: 9, reload: 2100, auto: false, mobility: 0.98, adsMove: 1 },
  pistol: { rpm: 400, dmg: [40, 22], range: [13, 32], head: 1.5, mag: 15, reserve: 60, pellets: 1, reload: 1400, auto: false, mobility: 1.08, adsMove: 1.2 },
  m200: { rpm: 38, dmg: [110, 100], range: [70, 180], head: 2.25, mag: 5, reserve: 25, pellets: 1, reload: 2300, auto: false, mobility: 0.78, adsMove: 0.62 },
  rpk: { rpm: 600, dmg: [22, 15], range: [26, 125], head: 1.45, mag: 40, reserve: 120, pellets: 1, reload: 2200, auto: true, mobility: 0.77, adsMove: 0.62 },
};

export const MELEE = { range: 2.4, damage: 130 };

/** 客户端 welcome/loadout 事件里的武器 spec 数组 */
export const WEAPON_SPECS = Object.entries(WEAPON_TABLE).map(([id, w]) => ({
  id,
  interval: 60 / w.rpm,
  mag: w.mag,
  reserve: w.reserve,
  pellets: w.pellets,
}));

export function damageAt(def, distance) {
  const [near, far] = def.dmg;
  const [r0, r1] = def.range;
  if (distance <= r0) return near;
  if (distance >= r1) return far;
  return near + (far - near) * ((distance - r0) / (r1 - r0));
}

export function meleeDamage() { return MELEE.damage; }
