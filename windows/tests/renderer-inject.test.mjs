import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { probeExpression, renderPayload } from "../scripts/codex-shell.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const windowsRoot = path.resolve(here, "..");
const template = await fs.readFile(path.join(windowsRoot, "assets", "renderer-inject.js"), "utf8");
const payload = renderPayload(template, ".fixture { color: blue; }", "data:image/png;base64,AA==");

function createFixture({ shellPresent, staleSkin = false }) {
  const nodes = new Map();
  const rootClasses = new Set(staleSkin ? ["ai-themestore"] : []);
  const rootStyles = new Map(staleSkin ? [["--themestore-art", "url(\"blob:stale\")"]] : []);
  const revokedUrls = [];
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

  const createElement = () => ({
    id: "",
    dataset: {},
    style: {},
    classList: makeClassList(),
    parentElement: null,
    textContent: "",
    innerHTML: "",
    setAttribute() {},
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
    window: {},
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
      static createObjectURL() { return "blob:fixture"; }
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
    setShellPresent(value) { hasShell = value; },
  };
}

const main = createFixture({ shellPresent: true });
assert.equal(vm.runInNewContext(probeExpression, main.context).codex, true);
const mainResult = vm.runInNewContext(payload, main.context);
assert.equal(mainResult.installed, true);
assert.equal(main.rootClasses.has("ai-themestore"), true);
assert.equal(main.rootStyles.get("--themestore-art"), 'url("blob:fixture")');
assert.equal(main.nodes.has("ai-themestore-style"), true);
assert.equal(main.nodes.has("ai-themestore-chrome"), true);
assert.equal(main.context.window.__AI_THEMESTORE_STATE__.cleanup(), true);
assert.equal(main.rootClasses.has("ai-themestore"), false);
assert.equal(main.nodes.has("ai-themestore-style"), false);
assert.equal(main.nodes.has("ai-themestore-chrome"), false);
assert.deepEqual(main.revokedUrls, ["blob:fixture"]);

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
