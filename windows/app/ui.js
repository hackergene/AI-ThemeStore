"use strict";
const api = window.store;
const $ = selector => document.querySelector(selector);
const tabs = [...document.querySelectorAll("[data-tab]")];
const preview = $("#preview");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let catalog = [], state = {}, category = "all", selected, requested, messageTimer, generation = 0;
let favorites = new Set();
try { favorites = new Set(JSON.parse(localStorage.getItem("favorites") || "[]")); } catch { /* Start empty. */ }

const pictures = new Map();
function thumbnail(id) {
  if (!pictures.has(id)) {
    pictures.set(id, api.thumbnail(id).then(url => {
      if (!url) pictures.delete(id);
      return url;
    }));
  }
  return pictures.get(id);
}
let loading = 0;
const queue = new Set();
function loadImages() {
  while (loading < 4 && queue.size) {
    const image = queue.values().next().value;
    queue.delete(image);
    if (!image.isConnected) continue;
    loading++;
    thumbnail(image.dataset.id).then(url => {
      if (url && image.isConnected) image.src = url;
    }).finally(() => { loading--; loadImages(); });
  }
}
const observer = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (entry.isIntersecting && !entry.target.src) queue.add(entry.target);
    else queue.delete(entry.target);
  }
  loadImages();
}, { rootMargin: "120px" });

function matches(theme, tab) {
  if (tab === "favorites") return favorites.has(theme.id);
  return tab === "all" || Boolean(theme[tab]);
}
function mark() {
  $("#favorite").setAttribute("aria-pressed", String(favorites.has(selected?.id)));
  $("#favorite").title = favorites.has(selected?.id) ? "取消收藏" : "收藏主题";
  for (const card of document.querySelectorAll(".card")) {
    card.setAttribute("aria-pressed", String(card.dataset.id === selected?.id));
    card.querySelector(".selected").hidden = card.dataset.id !== state.active;
    card.querySelector(".name svg").toggleAttribute("hidden", !favorites.has(card.dataset.id));
  }
  $(".session").classList.toggle("online", Boolean(state.active));
  const name = catalog.find(t => t.id === state.active)?.name;
  $("#active").textContent = state.active ? (name || state.active) : "未检测到主题会话";
  $("#active").title = $("#active").textContent;
}

function render() {
  observer.disconnect();
  queue.clear();
  const query = $("#query").value.trim().toLowerCase();
  const list = catalog.filter(t => matches(t, category) &&
    [t.name, t.description, t.id].some(value => value.toLowerCase().includes(query)));
  for (const tab of tabs) {
    const active = tab.dataset.tab === category;
    tab.classList.toggle("current", active);
    tab.setAttribute("aria-pressed", String(active));
    if (active) $("h2").textContent = tab.childNodes[1].textContent;
    tab.querySelector("span").textContent = catalog.filter(t => matches(t, tab.dataset.tab)).length;
  }
  $("#total").textContent = list.length;
  $("#empty").hidden = list.length > 0;
  $("#empty").textContent = query ? "没有找到相关主题，试试其他关键词。" :
    category === "favorites" ? "点击预览中的爱心，把喜欢的主题放在这里。" : "请联网后重新同步主题。";
  $("#cards").replaceChildren();
  const fragment = document.createDocumentFragment();
  for (const theme of list) {
    const card = $("#card").content.firstElementChild.cloneNode(true);
    card.dataset.id = theme.id;
    card.querySelector("strong").textContent = theme.name;
    card.querySelector(".badge").hidden = !theme.motion;
    const image = card.querySelector("img");
    image.dataset.id = theme.id;
    observer.observe(image);
    card.onclick = () => {
      select(theme);
      scrollTo({ top: 0, behavior: reduced.matches ? "instant" : "smooth" });
    };
    fragment.append(card);
  }
  $("#cards").append(fragment);
  if (list.length && !list.includes(selected)) select(list[0]);
  mark();
}

function select(theme) {
  selected = theme;
  const current = ++generation;
  preview.pause();
  preview.removeAttribute("src");
  preview.load();
  $("#art").removeAttribute("src");
  $("#kind").textContent = theme.motion ? "动态壁纸" : theme.offline ? "离线主题" : "静态主题";
  $("h1").textContent = theme.name;
  $("h1").title = theme.name;
  $("#description").textContent = theme.description;
  $("#play").hidden = !theme.motion;
  $("#play").disabled = true;
  $("#play").textContent = "载入预览…";
  mark();
  thumbnail(theme.id).then(url => {
    if (current === generation && url) $("#art").src = url;
  });
  if (theme.motion) api.motion(theme.id).then(async url => {
    if (current !== generation) return;
    if (!url) { $("#play").textContent = "预览暂不可用"; return; }
    preview.src = url;
    preview.muted = true;
    $("#play").disabled = false;
    $("#play").textContent = "播放预览";
    if (!reduced.matches && !document.hidden) await play();
  });
}
async function play() {
  try { await preview.play(); }
  catch (error) { if (error.name !== "AbortError") $("#play").textContent = "预览暂不可用"; }
}
preview.onplaying = () => { $("#play").textContent = "暂停预览"; };
preview.onpause = () => { if (preview.src) $("#play").textContent = "播放预览"; };
$("#play").onclick = () => preview.paused ? play() : preview.pause();
document.addEventListener("visibilitychange", () => { if (document.hidden) preview.pause(); });
reduced.onchange = () => { if (reduced.matches) preview.pause(); };

function choose(id) {
  if (!id) return;
  const theme = catalog.find(item => item.id === id);
  if (!theme) { requested = id; return; }
  requested = null;
  category = "all";
  $("#query").value = "";
  select(theme);
  render();
  scrollTo(0, 0);
}

function update(next) {
  state = next;
  const labels = { none: "连接官网", pending: "等待配对", online: "官网已连接", connecting: "正在连接",
    reconnecting: "官网重连中", error: "重新配对" };
  $("#connection span").textContent = labels[state.connection];
  $("#connection").classList.toggle("linked", state.connection === "online");
  for (const id of ["apply", "restore", "verify", "connection"]) $("#" + id).disabled = state.busy;
  const toast = $("#toast");
  clearTimeout(messageTimer);
  toast.textContent = state.message;
  toast.hidden = !state.message;
  toast.classList.toggle("error", state.error);
  if (!state.busy) messageTimer = setTimeout(() => { toast.hidden = true; }, state.error ? 9000 : 3600);
  mark();
}

async function refresh() {
  $("#refresh").disabled = true;
  $("#refresh span").textContent = "正在同步…";
  const items = await api.catalog();
  if (items?.length) {
    catalog = items;
    const target = requested || (state.active && !selected ? state.active : selected?.id);
    const initial = generation <= 1 && category === "all" && !$("#query").value;
    if (requested || initial) choose(requested || state.active || items[0].id);
    else selected = catalog.find(item => item.id === target);
    render();
  }
  $("#refresh span").textContent = items?.length ? "刷新目录" : "同步失败，点击重试";
  $("#refresh").disabled = false;
}

for (const tab of tabs) tab.onclick = () => {
  category = tab.dataset.tab;
  $("#query").value = "";
  render();
  scrollTo(0, 0);
};
$("#favorite").onclick = () => {
  if (favorites.has(selected.id)) favorites.delete(selected.id);
  else favorites.add(selected.id);
  try { localStorage.setItem("favorites", JSON.stringify([...favorites])); } catch { /* Session-only favorites. */ }
  render();
};
$("#query").oninput = render;
$("#refresh").onclick = refresh;
$("#apply").onclick = () => { if (selected) void api.apply(selected.id); };
$("#verify").onclick = () => api.verify();
$("#restore").onclick = () => api.restore();
$("#connection").onclick = () => api.connection();
$("#site").onclick = () => api.site();
api.state(update);
api.select(choose);
api.initial().then(data => {
  catalog = data.local;
  update(data.state);
  render();
  void refresh();
});
