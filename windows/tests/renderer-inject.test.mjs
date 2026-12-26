import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { probeExpression, renderPayload, themeVersion, verificationForTheme } from "../scripts/codex-shell.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const windowsRoot = path.resolve(here, "..");
const template = await fs.readFile(path.join(windowsRoot, "assets", "renderer-inject.js"), "utf8");
const payload = renderPayload(template, ".fixture { color: blue; }", "data:image/png;base64,AA==");
const onlineId = "catalog-night-1";
const poster = "data:image/avif;base64,AQ==";
const movie = "data:video/mp4;base64,Ag==";
assert.equal(themeVersion(onlineId), "0.2.0-beta.2+catalog-night-1");
for (const id of ["", "-id", "INVALID", "../path", "a".repeat(65), ["array"]]) {
  assert.throws(() => verificationForTheme(id), /Invalid Windows theme ID/);
}
assert.throws(() => renderPayload(template, "", "https://invalid.test/image"), /local image/);
assert.throws(() => renderPayload(template, "", poster, onlineId, "https://invalid.test/video"), /local MP4/);
const videoPayload = renderPayload(template, "", poster, onlineId, movie, {
  accent: "#38adf2", panel: "url(https://invalid.test/)", secondary: "</script>", unknown: "#123456",
});
assert.doesNotMatch(videoPayload, /invalid\.test|<\/script>|#123456/);

function createFixture({ shellPresent, staleSkin = false }) {
  const nodes = new Map();
  const rootClasses = new Set(staleSkin ? ["ai-themestore"] : []);
  const rootStyles = new Map(staleSkin ? [["--themestore-art", "url(\"blob:stale\")"]] : []);
  const revokedUrls = [];
  const objectTypes = [];
  const events = new Map();
  const watch = {
    addEventListener(name, fn) { events.set(name, fn); },
    removeEventListener(name, fn) { if (events.get(name) === fn) events.delete(name); },
  };
  const motionPreference = { ...watch, matches: false };
  let hasShell = shellPresent;

  const makeClassList = (classes = new Set()) => ({
    add(value) { classes.add(value); },
    remove(value) { classes.delete(value); },
    toggle(value, enabled) {
      if (enabled) classes.add(value);
      else classes.delete(value);
    },
  });

  const root = {
    dataset: {},
    classList: makeClassList(rootClasses),
    style: {
      setProperty(key, value) { rootStyles.set(key, value); },
      removeProperty(key) { rootStyles.delete(key); },
    },
    appendChild(node) {
      node.parentElement = root;
      nodes.set(node.id, node);
    },
  };
  const body = {
    appendChild(node) {
      node.parentElement = body;
      nodes.set(node.id, node);
    },
  };
  const visible = {
    closest: () => null,
    checkVisibility: () => true,
    getBoundingClientRect: () => ({ left: 290, top: 36, width: 990, height: 784 }),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const composer = {
    ...visible,
    classList: makeClassList(),
    matches: (selector) => selector === ".composer-surface-chrome",
  };
  const sidebar = { ...visible, classList: makeClassList() };
  const shellMain = {
    ...visible,
    classList: makeClassList(),
    hasAttribute: () => false,
    querySelectorAll: (selector) => selector.includes(".composer-surface-chrome") ? [composer] : [],
  };
  const staleHome = { classList: makeClassList(new Set(["themestore-home"])) };
  const staleShell = { classList: makeClassList(new Set(["themestore-home-shell"])) };

  const createElement = (tag) => ({
    id: "",
    dataset: {},
    style: {},
    classList: makeClassList(),
    parentElement: null,
    textContent: "",
    innerHTML: "",
    setAttribute() {},
    ...(tag === "video" ? {
      paused: true,
      readyState: 4,
      play() { this.paused = false; return Promise.resolve(); },
      pause() { this.paused = true; },
      load() { this.readyState = 0; },
      removeAttribute(key) { delete this[key]; },
    } : {}),
    remove() { nodes.delete(this.id); },
  });
  if (staleSkin) {
    const style = createElement();
    style.id = "ai-themestore-style";
    nodes.set(style.id, style);
    const chrome = createElement();
    chrome.id = "ai-themestore-chrome";
    nodes.set(chrome.id, chrome);
  }

  const document = {
    ...watch,
    documentElement: root,
    head: root,
    body,
    createElement,
    getElementById(id) { return nodes.get(id) ?? null; },
    querySelectorAll(selector) {
      if (selector.includes("main.main-surface")) return hasShell ? [shellMain] : [];
      if (selector.includes("aside.app-shell-left-panel")) return hasShell ? [sidebar] : [];
      if (!staleSkin) return [];
      if (selector === ".themestore-home") return [staleHome];
      if (selector === ".themestore-home-shell") return [staleShell];
      return [];
    },
  };
  const context = {
    window: { matchMedia: () => motionPreference },
    location: { href: "app://codex/" },
    document,
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    URLSearchParams,
    URL: class extends URL {
      static createObjectURL(blob) { objectTypes.push(blob.type); return "blob:fixture-" + objectTypes.length; }
      static revokeObjectURL(value) { revokedUrls.push(value); }
    },
    Blob,
    Uint8Array,
    atob,
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 2,
    clearTimeout: () => {},
  };

  return {
    context,
    nodes,
    rootClasses,
    rootStyles,
    revokedUrls,
    events,
    motionPreference,
    objectTypes,
    setShellPresent(value) { hasShell = value; },
  };
}

const main = createFixture({ shellPresent: true });
assert.equal(vm.runInNewContext(probeExpression, main.context).codex, true);
const mainResult = vm.runInNewContext(payload, main.context);
assert.equal(mainResult.installed, true);
assert.equal(main.rootClasses.has("ai-themestore"), true);
assert.equal(main.rootStyles.get("--themestore-art"), 'url("blob:fixture-1")');
assert.equal(main.nodes.has("ai-themestore-style"), true);
assert.equal(main.nodes.has("ai-themestore-chrome"), true);
assert.equal(main.context.window.__AI_THEMESTORE_STATE__.cleanup(), true);
assert.equal(main.rootClasses.has("ai-themestore"), false);
assert.equal(main.nodes.has("ai-themestore-style"), false);
assert.equal(main.nodes.has("ai-themestore-chrome"), false);
assert.deepEqual(main.revokedUrls, ["blob:fixture-1"]);

const dynamic = createFixture({ shellPresent: true });
const { document, window } = dynamic.context;
const attributes = document.documentElement.dataset;
vm.runInNewContext(videoPayload, dynamic.context);
assert.deepEqual(dynamic.objectTypes, ["image/avif", "video/mp4"]);
assert.equal(attributes.themestoreTheme, onlineId);
assert.equal(dynamic.rootStyles.get("--themestore-palette-accent"), "#38adf2");
assert.equal(dynamic.rootStyles.has("--themestore-palette-panel"), false);
const active = window.__AI_THEMESTORE_STATE__;
const video = dynamic.nodes.get("ai-themestore-motion");
assert.ok(video.muted && video.defaultMuted && video.autoplay && video.loop && video.playsInline);
assert.equal(video.poster, active.artUrl);
assert.equal(video.src, active.motionUrl);
assert.equal(attributes.themestoreMedia, "video");
document.hidden = true;
dynamic.events.get("visibilitychange")();
assert.ok(video.paused);
assert.equal(attributes.themestoreMedia, "poster");
document.hidden = false;
dynamic.motionPreference.matches = true;
dynamic.events.get("change")();
assert.ok(video.paused);
dynamic.motionPreference.matches = false;
dynamic.events.get("change")();
assert.ok(!video.paused);
video.error = { code: 4 };
video.onerror();
assert.equal(attributes.themestoreMedia, "poster");
dynamic.setShellPresent(false);
active.ensure();
assert.equal(dynamic.nodes.has("ai-themestore-motion"), false);
assert.equal(attributes.themestoreMedia, undefined);
dynamic.setShellPresent(true);
active.ensure();
const restored = dynamic.nodes.get("ai-themestore-motion");
assert.ok(restored && restored !== video && !restored.paused);
vm.runInNewContext(payload, dynamic.context);
assert.ok(restored.paused && !restored.src && !restored.poster);
assert.equal(dynamic.nodes.has("ai-themestore-motion"), false);
assert.deepEqual(dynamic.revokedUrls.sort(), ["blob:fixture-1", "blob:fixture-2"]);
assert.equal(dynamic.events.size, 0);
assert.equal(dynamic.rootStyles.has("--themestore-palette-accent"), false);
assert.equal(active.cleanup(), false);
assert.equal(attributes.themestoreTheme, "pink-future-city");
assert.equal(window.__AI_THEMESTORE_STATE__.cleanup(), true);
assert.deepEqual(attributes, {});

const auxiliary = createFixture({ shellPresent: false, staleSkin: true });
assert.equal(vm.runInNewContext(probeExpression, auxiliary.context).codex, false);
const auxiliaryResult = vm.runInNewContext(payload, auxiliary.context);
assert.equal(auxiliaryResult.installed, true);
assert.equal(auxiliary.rootClasses.has("ai-themestore"), false);
assert.equal(auxiliary.rootStyles.has("--themestore-art"), false);
assert.equal(auxiliary.nodes.has("ai-themestore-style"), false);
assert.equal(auxiliary.nodes.has("ai-themestore-chrome"), false);

auxiliary.setShellPresent(true);
auxiliary.context.window.__AI_THEMESTORE_STATE__.ensure();
assert.equal(auxiliary.rootClasses.has("ai-themestore"), true);
assert.equal(auxiliary.nodes.has("ai-themestore-style"), true);
assert.equal(auxiliary.nodes.has("ai-themestore-chrome"), true);

auxiliary.context.location.href = "app://-/index.html#initialRoute=%2Favatar-overlay";
assert.equal(vm.runInNewContext(probeExpression, auxiliary.context).codex, false);
auxiliary.context.window.__AI_THEMESTORE_STATE__.ensure();
assert.equal(auxiliary.rootClasses.has("ai-themestore"), false);
assert.equal(auxiliary.nodes.has("ai-themestore-style"), false);
assert.equal(auxiliary.nodes.has("ai-themestore-chrome"), false);

console.log("PASS: renderer themes the Codex shell and preserves transparent auxiliary windows.");
