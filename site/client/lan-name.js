// 富江补丁 · 局域网改名（任意时刻都能改，立即同步给同房间所有人）
// 名字存在 localStorage("gh-lan-name")，加入房间时随 hello 一起发出去；
// 已经在房间里改，就发一条 {type:"rename"}，服务端会广播新的 room 名单。
const KEY = "gh-lan-name";
const MAX = 16;

function stored() {
  try { return localStorage.getItem(KEY) || ""; } catch { return ""; }
}

let lastCommitted = null;

function save(value) {
  const name = String(value || "").replace(/\s+/g, " ").trim().slice(0, MAX);
  if (!name) return false;
  // change / blur / Enter 可能连着触发，同一个名字只往服务端发一次
  if (name === (lastCommitted ?? stored())) return true;
  lastCommitted = name;
  try { localStorage.setItem(KEY, name); } catch {}
  paint(name);
  window.dispatchEvent(new CustomEvent("gh-rename", { detail: name }));
  return true;
}

function paint(name) {
  for (const el of document.querySelectorAll("[data-toy-name]")) {
    if (el instanceof HTMLInputElement) el.value = name;
    else if (el.textContent !== name) el.textContent = name;
  }
  return name;
}

function styleInput(input) {
  Object.assign(input.style, {
    background: "rgba(255,255,255,.06)",
    border: "0",
    borderBottom: "1px solid rgba(255,255,255,.45)",
    color: "#fff",
    font: "inherit",
    fontWeight: "700",
    letterSpacing: ".04em",
    padding: ".2rem .4rem",
    width: "15rem",
    borderRadius: "2px",
    outline: "none",
  });
  input.addEventListener("focus", () => { input.style.borderBottomColor = "var(--or, #ff8a2a)"; });
  input.addEventListener("blur", () => { input.style.borderBottomColor = "rgba(255,255,255,.45)"; });
}

/** 把「干员呼号」那行变成真正能打的输入框 */
function upgrade(slot) {
  if (slot.dataset.lanNameReady === "1") return;
  const input = document.createElement("input");
  input.id = "online-name";
  input.type = "text";
  input.maxLength = MAX;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = "点这里改名字";
  input.value = stored() || slot.textContent.trim();
  input.setAttribute("data-toy-name", "");
  input.setAttribute("aria-label", "干员呼号，可随时修改");
  styleInput(input);
  slot.replaceWith(input);
  slot = input;
  slot.dataset.lanNameReady = "1";

  const commit = () => {
    const ok = save(slot.value);
    if (!ok) slot.value = stored() || "干员";
  };
  slot.addEventListener("change", commit);
  slot.addEventListener("blur", commit);
  slot.addEventListener("keydown", (event) => {
    // 输入过程中别让菜单把按键吃掉，Enter/ Esc 直接提交并退出编辑
    event.stopPropagation();
    if (event.key === "Enter") { commit(); slot.blur(); }
    if (event.key === "Escape") { slot.value = stored() || slot.value; slot.blur(); }
  });
  // 首次进来就把已存的名字刷到所有展示位
  if (stored()) paint(stored());
}

function findSlot() {
  const el = document.querySelector("#online-name");
  if (!el || el.dataset.lanNameReady === "1") return el;
  return el;
}

// pvp.js 是异步 import 的，菜单 DOM 会晚一步出现，所以轮询等它
const timer = setInterval(() => {
  const slot = findSlot();
  if (slot && !(slot instanceof HTMLInputElement)) {
    upgrade(slot);
    clearInterval(timer);
  } else if (slot instanceof HTMLInputElement) {
    clearInterval(timer);
  }
}, 250);

// 兜底：30 秒后不再轮询（万一用户一直没进联机页）
setTimeout(() => clearInterval(timer), 30000);

export { save as saveLanName };
