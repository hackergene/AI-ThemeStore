import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { Device, parseLink, verifiedCommand } from "../app/device.mjs";

// Protocol fixtures use throwaway signing keys. No server or paired device is required.
const signer = crypto.generateKeyPairSync("ed25519");
const publicKey = key => key.export({ type: "spki", format: "der" }).subarray(-32).toString("base64url");
const pinnedKey = publicKey(signer.publicKey);
const deviceId = crypto.randomBytes(32).toString("base64url");
const token = () => crypto.randomBytes(18).toString("base64url");
const now = Date.now();
const theme = "pink-future-city";

function command(changes = {}) {
  return {
    schemaVersion: 2, commandId: token(), deviceId, action: "apply", app: "codex",
    themeId: theme, issuedAt: now, expiresAt: now + 30000, nonce: token(), idempotencyKey: token(),
    ...changes,
  };
}

function envelope(value) {
  const canonical = JSON.stringify(value, Object.keys(value).sort());
  const signature = crypto.sign(null, Buffer.from(canonical), signer.privateKey).toString("base64url");
  return { algorithm: "Ed25519", signature, command: value };
}

test("website links open or pair Codex from a theme and from the device controls", () => {
  for (const action of ["open", "pair"]) {
    const url = "themestore-ai://connect/" + action;
    assert.deepEqual(parseLink(["AI ThemeStore.exe", "--", url + "?theme=" + theme + "&app=codex"]), { action, id: theme });
    assert.deepEqual(parseLink([url + "?app=codex"]), { action, id: null });
    assert.deepEqual(parseLink([url]), { action, id: null });
  }
});

test("deep links reject the wrong target, extra fields, duplicate keys and unsafe theme paths", () => {
  const root = "themestore-ai://connect/pair?";
  for (const link of [
    "https://themestore.ai/connect/pair?theme=sky&app=codex",
    "themestore-ai://other/pair?theme=sky&app=codex",
    "themestore-ai://connect/restore?theme=sky&app=codex",
    root + "theme=sky&app=workbuddy", root + "theme=sky", root + "theme=sky&app=codex#fragment",
    root + "theme=sky&theme=other&app=codex", root + "theme=sky&app=codex&app=codex",
    root + "theme=sky&app=codex&extra=1", root + "app=codex&extra=1",
    ...["..", "Dir", "a/b", "a%2fb", "", "a".repeat(65)].map(id => root + "theme=" + id + "&app=codex"),
  ]) assert.equal(parseLink(["AI ThemeStore.exe", link]), null, link);
  assert.equal(parseLink([]), null);
});

test("v2 Ed25519 apply and status commands verify using the website's canonical field order", () => {
  const apply = command();
  const status = command({ action: "status" });
  delete status.themeId;
  for (const value of [apply, status]) {
    const signed = envelope(value);
    assert.deepEqual(verifiedCommand(signed, deviceId, pinnedKey, now), value);
    const reordered = { ...signed, command: Object.fromEntries(Object.entries(value).reverse()) };
    assert.deepEqual(verifiedCommand(reordered, deviceId, pinnedKey, now), value);
  }
});

test("verifiedCommand rejects expired, premature, invalid-duration and misdirected signed commands", () => {
  for (const changes of [
    { issuedAt: now - 30000, expiresAt: now },
    { issuedAt: now + 5001, expiresAt: now + 6000 },
    { expiresAt: now + 30001 }, { issuedAt: now + 1000, expiresAt: now + 1000 }, { issuedAt: now + 0.5 },
    { deviceId: crypto.randomBytes(32).toString("base64url") }, { app: "workbuddy" },
    { schemaVersion: 1 }, { action: "delete" }, { themeId: "../invalid" }, { action: "status" },
    { nonce: "short" }, { commandId: "a".repeat(97) }, { idempotencyKey: "bad key" },
    { extra: true }, { url: "https://example.invalid/" },
  ]) {
    assert.equal(verifiedCommand(envelope(command(changes)), deviceId, pinnedKey, now), null);
  }
  const missing = command();
  delete missing.themeId;
  assert.equal(verifiedCommand(envelope(missing), deviceId, pinnedKey, now), null);
});

test("signed envelope requires the exact field set, correct signer and unchanged command", () => {
  const signed = envelope(command());
  const otherKey = publicKey(crypto.generateKeyPairSync("ed25519").publicKey);
  assert.equal(verifiedCommand(signed, deviceId, otherKey, now), null);
  for (const candidate of [
    null, {}, { ...signed, algorithm: "other" }, { ...signed, signature: "invalid" },
    { ...signed, command: { ...signed.command, themeId: "another" } },
    { ...signed, extra: true },
  ]) assert.equal(verifiedCommand(candidate, deviceId, pinnedKey, now), null);
});

test("repeated commands, nonces and idempotency keys are skipped, including after reloading the record", () => {
  const received = [];
  let snapshot = { seen: [{ expiresAt: now - 1 }] };
  function offlineDevice() {
    const device = new Device(null, null, () => {}, async (item, send) => {
      received.push(item.commandId);
      send("verified", "theme_applied", item.themeId);
    });
    device.record = structuredClone(snapshot);
    device.save = record => { snapshot = structuredClone(record); };
    return device;
  }
  const first = command();
  const device = offlineDevice();
  device.receive(device.record, first);
  assert.equal(snapshot.seen.length, 1);
  const result = device.outbox.get(first.commandId);
  assert.equal(result.app, "codex");
  assert.equal(result.schemaVersion, 2);
  assert.equal(result.runtimeVerified, true);
  assert.equal(result.verifiedThemeId, theme);
  device.receive(device.record, first);
  const resumed = offlineDevice();
  for (const key of ["nonce", "commandId", "idempotencyKey"]) {
    resumed.receive(resumed.record, command({ [key]: first[key] }));
  }
  assert.deepEqual(received, [first.commandId]);
  const next = command();
  resumed.receive(resumed.record, next);
  assert.deepEqual(received, [first.commandId, next.commandId]);
});

test("offline pairing uses the expected device proof and a Codex-only browser receipt", async t => {
  let starts = 0;
  const device = new Device(null, { isEncryptionAvailable: () => true }, () => {}, () => {});
  device.save = value => { device.record = value; };
  device.connect = () => { starts++; };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://themestore.ai/api/device/pairing/start");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Origin, "https://themestore.ai");
    const body = JSON.parse(options.body);
    assert.deepEqual(Object.keys(body).sort(), ["deviceId", "label", "nonce", "publicKey", "signature", "timestamp"]);
    const raw = Buffer.from(body.publicKey, "base64url");
    assert.equal(raw.length, 32);
    assert.equal(crypto.createHash("sha256").update(raw).digest("base64url"), body.deviceId);
    const key = crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: body.publicKey }, format: "jwk" });
    const proof = ["themestore-pairing-v1", body.deviceId, body.publicKey, body.timestamp, body.nonce].join("\n");
    assert.ok(crypto.verify(null, Buffer.from(proof), key, Buffer.from(body.signature, "base64url")));
    return Response.json({
      ok: true, commandPublicKey: pinnedKey,
      pairing: { deviceId: body.deviceId, code: "012345", expiresAt: Date.now() + 300000 },
    }, { status: 201 });
  });
  assert.equal(await device.pair(theme), "https://themestore.ai/themes/" + theme + "?code=012345&app=codex#device");
  assert.equal(await device.pair(null), "https://themestore.ai/connect?code=012345&app=codex#device");
  assert.equal(device.record.commandPublicKey, pinnedKey);
  assert.equal(starts, 2);
});

test("expired or mismatched pairing responses cannot replace a saved connection", async t => {
  const device = new Device(null, { isEncryptionAvailable: () => true }, () => {}, () => {});
  const existing = { commandPublicKey: pinnedKey, seen: [] };
  device.record = existing;
  device.save = () => assert.fail("invalid pairing reached secure storage");
  device.connect = () => assert.fail("invalid pairing opened a channel");
  let overrides;
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const { deviceId } = JSON.parse(options.body);
    const pairing = { deviceId, code: "012345", expiresAt: Date.now() + 300000, ...overrides };
    return Response.json({ ok: true, commandPublicKey: pinnedKey, pairing }, { status: 201 });
  });
  for (overrides of [{ expiresAt: Date.now() - 1 }, { deviceId: "different" }, { code: "invalid" }]) {
    await assert.rejects(device.pair(theme), /Invalid pairing/);
    assert.equal(device.record, existing);
  }
});
