import crypto from "node:crypto";
import fs from "node:fs";
import WebSocket from "ws";

const origin = "https://themestore.ai";
const nonce = () => crypto.randomBytes(18).toString("base64url");
const sign = (key, text) => crypto.sign(null, Buffer.from(text), key).toString("base64url");
const token = value => typeof value === "string" && /^[A-Za-z0-9_-]{16,96}$/.test(value);
export const validTheme = id => typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id);

export function parseLink(argv) {
  for (const arg of argv) {
    const control = /^themestore-ai:\/\/connect\/(open|pair)(?:\?app=codex)?$/.exec(arg);
    if (control) return { action: control[1], id: null };
    const match = /^themestore-ai:\/\/connect\/(open|pair)\?theme=([a-z0-9][a-z0-9-]{0,63})&app=codex$/.exec(arg);
    if (match) return { action: match[1], id: match[2] };
  }
  return null;
}

function identity(key) {
  const raw = crypto.createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32);
  return { publicKey: raw.toString("base64url"), deviceId: crypto.createHash("sha256").update(raw).digest("base64url") };
}

function serverKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw new Error("Invalid service key");
  return crypto.createPublicKey({ format: "der", type: "spki",
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(value, "base64url")]) });
}

export function verifiedCommand(envelope, deviceId, pinnedKey, now = Date.now()) {
  const c = envelope?.command;
  if (!c || Object.keys(envelope).sort().join(",") !== "algorithm,command,signature" ||
      envelope.algorithm !== "Ed25519" || !token(envelope.signature) || c.schemaVersion !== 2 ||
      c.app !== "codex" || c.deviceId !== deviceId || ![c.commandId, c.nonce, c.idempotencyKey].every(token) ||
      !Number.isSafeInteger(c.issuedAt) || !Number.isSafeInteger(c.expiresAt) || c.issuedAt > now + 5000 ||
      c.expiresAt <= now || c.expiresAt <= c.issuedAt || c.expiresAt - c.issuedAt > 30000) return null;
  const fields = ["action", "app", "commandId", "deviceId", "expiresAt", "idempotencyKey", "issuedAt", "nonce", "schemaVersion"];
  if (c.action === "apply" && validTheme(c.themeId)) fields.push("themeId");
  else if (c.action !== "status") return null;
  if (Object.keys(c).sort().join(",") !== fields.join(",")) return null;
  const canonical = JSON.stringify(Object.fromEntries(fields.map(key => [key, c[key]])));
  return crypto.verify(null, Buffer.from(canonical), serverKey(pinnedKey), Buffer.from(envelope.signature, "base64url")) ? c : null;
}

export class Device {
  constructor(file, storage, update, handle) {
    Object.assign(this, { file, storage, update, handle, outbox: new Map(), delay: 1500 });
  }

  save(record) {
    const temp = this.file + "." + crypto.randomUUID();
    const bytes = this.storage.encryptString(JSON.stringify(record));
    fs.writeFileSync(temp, bytes, { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, this.file);
    this.record = record;
  }

  resume() {
    if (!fs.existsSync(this.file)) return;
    try {
      this.record = JSON.parse(this.storage.decryptString(fs.readFileSync(this.file)));
      this.connect();
    } catch {
      this.stop();
      this.update("error");
    }
  }

  async pair(id) {
    if (!this.storage.isEncryptionAvailable()) throw new Error("Windows secure storage unavailable");
    const { privateKey } = crypto.generateKeyPairSync("ed25519");
    const { publicKey, deviceId } = identity(privateKey);
    const timestamp = Date.now(), salt = nonce();
    const signature = sign(privateKey, ["themestore-pairing-v1", deviceId, publicKey, timestamp, salt].join("\n"));
    const response = await fetch(origin + "/api/device/pairing/start", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ deviceId, label: "Windows · AI ThemeStore", nonce: salt, publicKey, signature, timestamp }),
    });
    if (response.status !== 201) throw new Error("Pairing unavailable");
    const { pairing, commandPublicKey } = await response.json();
    serverKey(commandPublicKey);
    if (pairing?.deviceId !== deviceId || !/^\d{6}$/.test(pairing.code) ||
        !Number.isSafeInteger(pairing.expiresAt) || pairing.expiresAt <= Date.now()) throw new Error("Invalid pairing");
    this.save({ privateKey: privateKey.export({ type: "pkcs8", format: "pem" }), commandPublicKey,
      pendingUntil: pairing.expiresAt, seen: [] });
    this.stop();
    this.connect();
    const url = new URL(validTheme(id) ? "/themes/" + id : "/connect", origin);
    url.searchParams.set("code", pairing.code);
    url.searchParams.set("app", "codex");
    url.hash = "device";
    return url.href;
  }

  stop() {
    clearTimeout(this.timer);
    clearTimeout(this.watchdog);
    const previous = this.socket;
    this.socket = null;
    previous?.terminate();
    this.ready = false;
    this.outbox.clear();
  }

  forget() {
    this.stop();
    fs.rmSync(this.file, { force: true });
    this.record = null;
    this.update("none");
  }

  connect() {
    const record = this.record;
    if (!record) return;
    if (record.pendingUntil && record.pendingUntil < Date.now()) return this.update("error");
    this.update(record.pendingUntil ? "pending" : "connecting");
    const { deviceId } = identity(record.privateKey);
    const now = String(Date.now()), salt = nonce();
    const signature = sign(record.privateKey, ["themestore-device-channel-v1", "GET", "/ws/device", deviceId, now, salt].join("\n"));
    const ws = new WebSocket("wss://themestore.ai/ws/device", {
      origin, handshakeTimeout: 12000, followRedirects: false, maxPayload: 32768, perMessageDeflate: false,
      headers: { "X-Device-Id": deviceId, "X-Device-Timestamp": now, "X-Device-Nonce": salt, "X-Device-Signature": signature,
        "X-ThemeStore-Hello-Schema": "2", "X-ThemeStore-Command-Schema": "2", "X-ThemeStore-Apps": "codex" },
    });
    this.socket = ws;
    const keepAlive = () => {
      if (this.socket !== ws) return;
      clearTimeout(this.watchdog);
      this.watchdog = setTimeout(() => ws.terminate(), 30000);
    };
    keepAlive();
    ws.on("ping", keepAlive);
    ws.on("error", () => ws.terminate());
    ws.on("close", () => {
      if (this.socket !== ws) return;
      this.ready = false;
      clearTimeout(this.watchdog);
      if (!record.pendingUntil) this.update("reconnecting");
      this.timer = setTimeout(() => this.connect(), record.pendingUntil ? 1800 : this.delay);
      this.delay = Math.min(this.delay * 2, 45000);
    });
    ws.on("message", (data, binary) => {
      if (this.socket !== ws || binary) return;
      try {
        const message = JSON.parse(data.toString());
        if (message.type === "hello") {
          if (message.deviceId !== deviceId || message.commandPublicKey !== record.commandPublicKey) {
            this.stop();
            return this.update("error");
          }
          if (message.paired !== true) return ws.close();
          if (record.pendingUntil) {
            record.pendingUntil = 0;
            this.save(record);
          }
          this.ready = true;
          this.delay = 1500;
          this.update("online");
          this.flush();
        } else if (message.type === "command" && this.ready) {
          const command = verifiedCommand(message.envelope, deviceId, record.commandPublicKey);
          if (command) this.receive(record, command);
        }
      } catch {
        ws.close();
      }
    });
  }

  receive(record, command) {
    const { nonce, commandId, expiresAt, idempotencyKey } = command;
    record.seen = record.seen.filter(item => item.expiresAt > Date.now());
    if (record.seen.some(item => item.nonce === nonce || item.commandId === commandId || item.idempotencyKey === idempotencyKey)) return;
    record.seen.push({ nonce, commandId, expiresAt, idempotencyKey });
    this.save(record);
    const send = (status, reasonCode, id) => {
      if (record !== this.record) return;
      const verified = status === "verified" && validTheme(id);
      const result = { schemaVersion: 2, app: "codex", commandId, status, reasonCode, runtimeVerified: verified,
        ...(verified ? { verifiedThemeId: id, evidenceAt: new Date().toISOString() } : {}) };
      this.outbox.set(commandId, result);
      this.flush();
    };
    this.handle(command, send).catch(() => send("failed", "verification_failed"));
  }

  flush() {
    if (!this.ready || this.socket?.readyState !== WebSocket.OPEN) return;
    for (const [id, result] of this.outbox) {
      this.socket.send(JSON.stringify({ type: "command_result", result }), error => {
        if (!error && this.outbox.get(id) === result) this.outbox.delete(id);
      });
    }
  }
}
