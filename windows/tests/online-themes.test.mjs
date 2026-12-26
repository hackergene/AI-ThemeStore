import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const sha = data => createHash("sha256").update(data).digest("hex");
const origin = "https://themestore.ai";
const token = "v1.2000000000." + "a".repeat(43);
const cookie = "themestore_asset_access=v1.2000000000." + "a".repeat(16) + "." + "b".repeat(22) + "." + "c".repeat(43);
const colors = {
  background: "#111111", panel: "#222222", panelAlt: "#444444", accent: "#abcdef",
  accentAlt: "#fefefe", secondary: "#908070", highlight: "#ffaa00", text: "#ffffff",
  muted: "#aaaaaa", line: "rgba(1, 2, 3, .5)",
};

function mockCatalog() {
  const files = new Map();
  const themes = [false, true].map(motion => {
    const id = motion ? "wave" : "still";
    const metadata = { schemaVersion: 2, id, version: "1", assets: { hero: "hero.png" } };
    if (motion) {
      metadata.layout = { backgroundMode: "full" };
      metadata.effects = { motion: "full" };
      metadata.background = { type: "video", playback: "loop-muted", source: "background.mp4" };
    }
    const assets = {};
    function add(key, name, content, type) {
      const resource = "/registry/releases/production-test/themes/" + id + "/" + token + "/" + name;
      const data = Buffer.from(content);
      files.set(resource, { data, type });
      assets[key] = resource;
      assets[key + "Sha256"] = sha(data);
      if (key !== "preview") assets[key + "Size"] = data.length;
    }
    add("metadata", "theme.json", JSON.stringify(metadata), "application/json");
    add("preview", "hero.w1200.avif", "0000ftypavifpreview", "image/avif");
    add("runtimeHD", "hero.full.avif", "0000ftypavifruntime", "image/avif");
    if (motion) {
      add("motion", "background.mp4", "0000ftypisommoovmdatfull", "video/mp4");
      add("motionPreview", "preview-motion.mp4", "0000ftypisommoovmdatclip", "video/mp4");
      assets.motionMime = "video/mp4";
    }
    return {
      id, name: "星空", version: "1", description: "测试主题", assets,
      preview: { backgroundType: motion ? "video" : "static", colors: { ...colors } },
    };
  });
  return {
    registry: { schemaVersion: 1, ok: true, brand: "themestore.ai", environment: "production", releaseId: "production-test", themes },
    files, requests: [], issueCookie: true, expired: false,
  };
}

let sequence = 0;
async function setup(t) {
  const appData = await fs.mkdtemp(path.join(os.tmpdir(), "themestore-test-"));
  const prior = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = appData;
  t.after(async () => {
    if (prior === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = prior;
    await fs.rm(appData, { recursive: true, force: true });
  });
  const mock = mockCatalog();
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const route = new URL(url).pathname;
    mock.requests.push({ url, options });
    if (route === "/api/registry/v1/themes") {
      const headers = { "content-type": "application/json; charset=utf-8" };
      if (mock.issueCookie) headers["set-cookie"] = cookie + "; Path=/; Secure; HttpOnly; SameSite=Strict";
      return new Response(JSON.stringify(mock.registry), { headers });
    }
    if (mock.expired) {
      mock.expired = false;
      return new Response(null, { status: 403 });
    }
    const file = mock.files.get(route);
    return new Response(file.data, { headers: { "content-type": file.type }, status: file.status ?? 200 });
  });
  const api = await import("../scripts/online-themes.mjs?instance=" + ++sequence);
  return { api, mock, appData, cache: path.join(appData, "AIThemeStore", "online-themes", "theme-wave.json") };
}

test("static, motion and thumbnail data come from the expected signed resource with no exposed tickets", async t => {
  const { api, mock, cache } = await setup(t);
  const [list] = await Promise.all([api.listOnlineThemes(), api.listOnlineThemes()]);
  assert.equal(mock.requests.length, 1);
  assert.deepEqual(list.map(item => item.motion), [false, true]);
  assert.equal(list[0].preview, "/thumbnail/still");
  assert.ok(!JSON.stringify(list).includes(token));
  assert.ok(!JSON.stringify(list).includes(cookie));
  const thumb = await api.getThumbnail("wave");
  assert.equal(thumb, await api.getThumbnail("wave"));
  assert.equal(mock.requests.length, 2);
  assert.equal(thumb, "data:image/avif;base64," + Buffer.from("0000ftypavifpreview").toString("base64"));
  const clip = await api.getMotionPreview("wave");
  assert.match(clip, /^data:video\/mp4;base64,/);
  const still = await api.prepareOnlineTheme("still");
  assert.equal(still.motionDataUrl, null);
  assert.equal(still.artDataUrl, "data:image/avif;base64," + Buffer.from("0000ftypavifruntime").toString("base64"));
  const wave = await api.prepareOnlineTheme("wave");
  assert.notEqual(wave.motionDataUrl, clip);
  assert.deepEqual(wave.palette, colors);
  const text = await fs.readFile(cache, "utf8");
  assert.ok(!text.includes(cookie) && !text.includes(token));
  const total = mock.requests.length;
  assert.deepEqual(await api.loadCachedTheme("wave"), wave);
  assert.equal(mock.requests.length, total);
  for (const { url, options } of mock.requests) {
    assert.equal(new URL(url).origin, origin);
    assert.equal(options.redirect, "error");
    assert.equal(options.headers["user-agent"], mock.requests[0].options.headers["user-agent"]);
    assert.equal(options.headers.cookie, url.includes("/api/") ? undefined : cookie);
  }
});

test("an expired asset triggers one catalog refresh, failed replacement never removes a good cache", async t => {
  const { api, mock, cache } = await setup(t);
  mock.expired = true;
  const wave = await api.prepareOnlineTheme("wave");
  assert.equal(mock.requests.filter(r => r.url.includes("/api/")).length, 2);
  const motion = mock.files.get(mock.registry.themes[1].assets.motion);
  motion.data[0] ^= 1;
  await assert.rejects(api.prepareOnlineTheme("wave"), /checksum/);
  assert.deepEqual(await api.loadCachedTheme("wave"), wave);
  motion.data = Buffer.alloc(motion.data.length + 1);
  await assert.rejects(api.prepareOnlineTheme("wave"), /size limit/);
  assert.deepEqual(await api.loadCachedTheme("wave"), wave);
  const corrupted = JSON.parse(await fs.readFile(cache));
  corrupted.art.hash = "a".repeat(64);
  await fs.writeFile(cache, JSON.stringify(corrupted));
  await assert.rejects(api.loadCachedTheme("wave"), /checksum/);
});

test("invalid IDs, cross-origin paths, traversal, mismatched assets and untrusted CSS cannot reach an asset fetch", async t => {
  const { api, mock } = await setup(t);
  for (const id of ["../x", "C:\\temp", "bad/name", "%2e", "a".repeat(65), "UPPER"]) {
    await assert.rejects(api.prepareOnlineTheme(id), /theme ID/);
    await assert.rejects(api.loadCachedTheme(id), /theme ID/);
  }
  assert.equal(mock.requests.length, 0);
  const original = structuredClone(mock.registry);
  for (const change of [
    theme => { theme.assets.runtimeHD = "https://other.example/hero.full.avif"; },
    theme => { theme.assets.metadata = theme.assets.metadata.replace("/wave/", "/still/"); },
    theme => { theme.assets.motion = theme.assets.motion.replace("background", "../background"); },
    theme => { theme.assets.motionPreview += "?extra"; },
    theme => { theme.assets.motionSize = 8 * 1024 * 1024 + 1; },
    theme => { theme.assets.previewSha256 = "bad"; },
    theme => { theme.preview.colors.text = "url(https://other.example/)"; },
    theme => { theme.preview.colors.line = "#aaaaaa;position:absolute"; },
  ]) {
    mock.registry = structuredClone(original);
    change(mock.registry.themes[1]);
    await assert.rejects(api.listOnlineThemes());
  }
  mock.registry = original;
  mock.issueCookie = false;
  await assert.rejects(api.listOnlineThemes());
  assert.ok(mock.requests.every(item => item.url === origin + "/api/registry/v1/themes"));
});

test("a redirect or corrupted thumbnail never returns its signed source path", async t => {
  const { api, mock } = await setup(t);
  const file = mock.files.get(mock.registry.themes[1].assets.preview);
  file.status = 302;
  await assert.rejects(api.getThumbnail("wave"), /download failed/);
  file.status = 200;
  file.data[0] ^= 1;
  await assert.rejects(api.getThumbnail("wave"), /checksum/);
});

test("a cache directory redirect cannot be used for reading or writing", async t => {
  const { api, appData, cache } = await setup(t);
  const destination = path.join(appData, "other");
  await fs.mkdir(destination);
  await fs.mkdir(path.join(appData, "AIThemeStore"));
  await fs.symlink(destination, path.dirname(cache), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(api.prepareOnlineTheme("wave"), /Unsafe theme cache directory/);
  await assert.rejects(api.loadCachedTheme("wave"), /Unsafe theme cache directory/);
  assert.deepEqual(await fs.readdir(destination), []);
});
