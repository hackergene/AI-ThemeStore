import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const origin = "https://themestore.ai";
const registryPath = "/api/registry/v1/themes";
const agent = "AI-ThemeStore-Windows/0.2";
const maxAsset = 8 * 1024 * 1024;
const maxCache = 2 * Math.ceil(maxAsset / 3) * 4 + 4096;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const isDigest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const validSize = (size, max) => Number.isSafeInteger(size) && size > 0 && size <= max;
const validText = (s, max) => typeof s === "string" && s.trim() && s.length <= max && !/[\x00-\x1f<>]/.test(s);
const colorNames = ["background", "panel", "panelAlt", "accent", "accentAlt", "secondary", "highlight", "text", "muted"];

function check(ok, message = "Invalid ThemeStore catalog") {
  if (!ok) throw new Error(message);
}

function checkId(id) {
  check(typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id), "Invalid theme ID");
}

function palette(colors) {
  const result = {};
  for (const key of colorNames) {
    check(typeof colors?.[key] === "string" && /^#[a-f0-9]{6}$/i.test(colors[key]), "Invalid theme colors");
    result[key] = colors[key];
  }
  check(validText(colors.line, 48) && /^(?:#[a-f0-9]{6}|rgba?\([0-9., %]+\))$/i.test(colors.line), "Invalid line color");
  return Object.freeze({ ...result, line: colors.line });
}

function parseJSON(data) {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
  } catch {
    throw new Error("Invalid ThemeStore JSON");
  }
}

// Never put signed URLs, response bodies or session cookies into logs or error messages.
class AssetExpired extends Error {}
async function request(resource, type, limit, cookie) {
  const headers = { accept: type, "user-agent": agent };
  if (cookie) headers.cookie = cookie;
  let response;
  try {
    const timeout = limit > 1024 * 1024 && cookie ? 90000 : 30000;
    response = await fetch(origin + resource, {
      headers, redirect: "error", signal: AbortSignal.timeout(timeout),
    });
    if (cookie && [403, 404].includes(response.status)) throw new AssetExpired("ThemeStore asset expired");
    const declared = response.headers.get("content-length");
    check(response.status === 200 && !response.redirected && response.body &&
      (!response.url || response.url === origin + resource) &&
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === type &&
      (declared === null || validSize(Number(declared), limit)));
    const chunks = [];
    let total = 0;
    for await (const part of response.body) {
      total += part.length;
      check(total <= limit);
      chunks.push(part);
    }
    check(total > 0);
    return { bytes: Buffer.concat(chunks, total), headers: response.headers };
  } catch (error) {
    await response?.body?.cancel().catch(() => {});
    if (error instanceof AssetExpired) throw error;
    throw new Error("ThemeStore download failed or exceeded its size limit");
  }
}

function parseTheme(theme, releaseId) {
  const { id, name, description, version, assets, preview } = theme;
  checkId(id);
  check(validText(name, 80) && validText(description, 240) && validText(version, 32));
  const prefix = "/registry/releases/" + releaseId + "/themes/" + id + "/";
  function asset(key, filename, type, max) {
    const url = assets?.[key];
    const size = assets?.[key + "Size"];
    const hash = assets?.[key + "Sha256"];
    check(typeof url === "string" && url.startsWith(prefix) && isDigest(hash));
    const rest = url.slice(prefix.length);
    const parts = rest.split("/");
    check(parts.length === 2 && /^v1\.\d{10}\.[A-Za-z0-9_-]{43}$/.test(parts[0]) && filename.test(parts[1]));
    check((key === "preview" && size === undefined) || validSize(size, max));
    return { url, filename: parts[1], type, hash, size, max };
  }
  const metadata = asset("metadata", /^theme\.json$/, "application/json", 65536);
  const thumbnail = asset("preview", /^[a-z0-9][a-z0-9-]{0,63}\.w1200\.avif$/, "image/avif", 256 * 1024);
  const artwork = asset("runtimeHD", /^[a-z0-9][a-z0-9-]{0,63}\.full\.avif$/, "image/avif", maxAsset);
  const motion = ["motion", "motionMime", "motionSha256", "motionSize"].some(key => Object.hasOwn(assets, key));
  check(preview?.backgroundType === (motion ? "video" : "static"));
  const video = motion ? asset("motion", /^[a-z0-9][a-z0-9-]{0,63}\.mp4$/, "video/mp4", maxAsset) : null;
  const clip = motion ? asset("motionPreview", /^preview-motion\.mp4$/, "video/mp4", 192 * 1024) : null;
  if (video) check(assets.motionMime === video.type && video.filename !== "preview-motion.mp4");
  const summary = Object.freeze({
    id, name, description, motion, preview: "/thumbnail/" + id, palette: palette(preview.colors),
  });
  return { summary, version, metadata, thumbnail, artwork, video, clip };
}

let catalog;
let pendingCatalog;

async function fetchCatalog() {
  const { bytes, headers } = await request(registryPath, "application/json", 2 * 1024 * 1024);
  const cookie = headers.getSetCookie().map(header => header.split(";")[0]).find(value =>
    /^themestore_asset_access=v1\.\d{10}\.[\w-]{16}\.[\w-]{22}\.[\w-]{43}$/.test(value));
  const data = parseJSON(bytes);
  check(cookie && data?.schemaVersion === 1 && data.ok === true && data.brand === "themestore.ai" && data.environment === "production" &&
    typeof data.releaseId === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(data.releaseId) &&
    !data.releaseId.includes("..") && Array.isArray(data.themes) && validSize(data.themes.length, 256));
  const themes = new Map();
  for (const theme of data.themes) {
    const entry = parseTheme(theme, data.releaseId);
    check(!themes.has(entry.summary.id));
    themes.set(entry.summary.id, entry);
  }
  return { themes, cookie, refreshAt: Date.now() + 5 * 60 * 1000 };
}

async function session() {
  if (catalog && catalog.refreshAt > Date.now()) return catalog;
  pendingCatalog ??= fetchCatalog().then(value => catalog = value).finally(() => { pendingCatalog = null; });
  return pendingCatalog;
}

export async function listOnlineThemes() {
  const { themes } = await session();
  return Array.from(themes.values(), theme => theme.summary);
}

async function withTheme(id, action) {
  checkId(id);
  for (let attempt = 0; ; attempt++) {
    const current = await session();
    const entry = current.themes.get(id);
    check(entry, "Theme not found in the online catalog");
    try {
      return await action(entry, current.cookie);
    } catch (error) {
      if (!(error instanceof AssetExpired) || attempt) throw error;
      if (current === catalog) catalog = null;
    }
  }
}

async function download(asset, cookie) {
  const { bytes } = await request(asset.url, asset.type, asset.size ?? asset.max, cookie);
  check((!asset.size || bytes.length === asset.size) && digest(bytes) === asset.hash, "ThemeStore asset checksum mismatch");
  return bytes;
}

function verifyMedia(bytes, motion) {
  if (!motion) {
    check(bytes.subarray(4, 12).equals(Buffer.from("ftypavif")), "Invalid ThemeStore artwork");
  } else {
    const moov = bytes.indexOf("moov");
    check(bytes.subarray(4, 8).equals(Buffer.from("ftyp")) && moov >= 8 && bytes.indexOf("mdat") > moov,
      "Invalid ThemeStore video");
  }
}

const previews = new Map();
async function previewAsset(id, key) {
  return withTheme(id, async (entry, cookie) => {
    const asset = entry[key];
    check(asset, "Motion preview unavailable");
    const cacheKey = key + ":" + asset.hash;
    if (!previews.has(cacheKey)) {
      const pending = download(asset, cookie).then(bytes => {
        verifyMedia(bytes, key === "clip");
        return "data:" + asset.type + ";base64," + bytes.toString("base64");
      }).catch(error => {
        previews.delete(cacheKey);
        throw error;
      });
      if (previews.size >= 192) previews.delete(previews.keys().next().value);
      previews.set(cacheKey, pending);
    }
    return previews.get(cacheKey);
  });
}

export const getThumbnail = id => previewAsset(id, "thumbnail");
export const getMotionPreview = id => previewAsset(id, "clip");

function verifyMetadata(entry, data) {
  const hero = data?.assets?.hero;
  check(data?.schemaVersion === 2 && data.id === entry.summary.id && data.version === entry.version &&
    typeof hero === "string" && /^[a-z0-9][a-z0-9-]{0,63}\.png$/.test(hero) &&
    entry.artwork.filename === hero.slice(0, -4) + ".full.avif" &&
    entry.thumbnail.filename === hero.slice(0, -4) + ".w1200.avif", "Theme metadata mismatch");
  const background = data.background;
  if (!entry.video) {
    check(background === undefined, "Unexpected video metadata");
  } else {
    check(background?.type === "video" && background.source === entry.video.filename &&
      (background.poster ?? hero) === hero && background.playback === "loop-muted" &&
      data.layout?.backgroundMode === "full" && data.effects?.motion === "full", "Video metadata mismatch");
  }
}

async function cachePath(id, create) {
  checkId(id);
  let dir = process.env.LOCALAPPDATA;
  check(dir && path.isAbsolute(dir), "Local app data directory unavailable");
  for (const segment of ["AIThemeStore", "online-themes"]) {
    dir = path.join(dir, segment);
    if (create) {
      try { await fs.mkdir(dir, { mode: 0o700 }); }
      catch (error) { if (error.code !== "EEXIST") throw error; }
    }
    const stat = await fs.lstat(dir);
    check(stat.isDirectory() && !stat.isSymbolicLink(), "Unsafe theme cache directory");
  }
  // A prefix also keeps Windows device names such as CON out of the filename.
  return path.join(dir, "theme-" + id + ".json");
}

async function cacheStat(filename) {
  const stat = await fs.lstat(filename);
  check(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && validSize(stat.size, maxCache),
    "Unsafe theme cache entry");
  return stat;
}

async function saveCache(id, record) {
  const filename = await cachePath(id, true);
  try { await cacheStat(filename); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const temp = path.join(path.dirname(filename), "." + randomUUID() + ".tmp");
  const handle = await fs.open(temp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify(record));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temp, filename);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

function payload(record, id) {
  check(record?.schemaVersion === 1 && record.id === id, "Theme cache identity mismatch");
  const media = (item, motion) => {
    check(isDigest(item?.hash) && validSize(item.size, maxAsset) && typeof item.data === "string" &&
      item.data.length === 4 * Math.ceil(item.size / 3), "Invalid theme cache data");
    const bytes = Buffer.from(item.data, "base64");
    check(bytes.length === item.size && bytes.toString("base64") === item.data && digest(bytes) === item.hash,
      "Theme cache checksum mismatch");
    verifyMedia(bytes, motion);
    return (motion ? "data:video/mp4;base64," : "data:image/avif;base64,") + item.data;
  };
  return {
    artDataUrl: media(record.art, false),
    motionDataUrl: record.video === null ? null : media(record.video, true),
    palette: palette(record.palette),
  };
}

export async function loadCachedTheme(id) {
  const filename = await cachePath(id, false);
  const expected = await cacheStat(filename);
  const handle = await fs.open(filename, "r");
  try {
    const actual = await handle.stat();
    check(actual.dev === expected.dev && actual.ino === expected.ino && actual.size === expected.size,
      "Theme cache changed during read");
    const bytes = Buffer.alloc(actual.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset);
      check(bytesRead > 0, "Incomplete theme cache");
      offset += bytesRead;
    }
    return payload(parseJSON(bytes), id);
  } finally {
    await handle.close();
  }
}

export async function prepareOnlineTheme(id) {
  return withTheme(id, async (entry, cookie) => {
    verifyMetadata(entry, parseJSON(await download(entry.metadata, cookie)));
    async function pack(asset) {
      const data = await download(asset, cookie);
      return { hash: asset.hash, size: data.length, data: data.toString("base64") };
    }
    // Publish a single cache record only after every required asset passes verification.
    const record = {
      schemaVersion: 1, id, palette: entry.summary.palette,
      art: await pack(entry.artwork), video: entry.video ? await pack(entry.video) : null,
    };
    const result = payload(record, id);
    await saveCache(id, record);
    return result;
  });
}
