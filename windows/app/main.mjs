import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, safeStorage, shell, Tray } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Device, parseLink, validTheme } from "./device.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = fs.existsSync(path.join(here, "scripts")) ? here : path.dirname(here);
const scripts = path.join(root, "scripts");
const registry = await import(pathToFileURL(path.join(scripts, "online-themes.mjs")).href);
const page = path.join(here, "index.html");
const logo = path.join(here, "icon.png");
const scheme = "themestore-ai";
const local = [
  { id: "pink-future-city", name: "粉色未来城市", description: "晚霞掠过玻璃幕墙，城市在粉紫色的夜幕里亮起。" },
  { id: "minimal-glass", name: "极简玻璃", description: "通透的玻璃层次，留出安静的工作空间。" },
  { id: "cyber-neon", name: "赛博霓虹", description: "蓝紫霓虹映照夜色，点亮你的工作台。" },
].map(theme => ({ ...theme, offline: true, motion: false }));
const bundled = id => local.some(item => item.id === id);
let catalog = local, win, tray, device, quitting = false, connecting = false;
const state = { active: null, busy: false, connection: "none", message: "", error: false };
const profile = path.join(app.getPath("appData"), "AI ThemeStore");
const sessionFile = path.join(process.env.LOCALAPPDATA || app.getPath("appData"), "AIThemeStore", "state.json");
app.setName("AI ThemeStore");
app.setPath("userData", profile);
app.setAppUserModelId("ai.themestore.windows");

function emit(topic, data) {
  if (win && !win.isDestroyed()) win.webContents.send(topic, data);
}
function update(patch) {
  Object.assign(state, patch);
  emit("state", state);
}
function notice(message, error = false) { update({ message, error }); }
function show() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function readSession() {
  try {
    const record = JSON.parse(fs.readFileSync(sessionFile, "utf8").replace(/^\uFEFF/, ""));
    return record.platform === "windows" && record.verified !== false && validTheme(record.themeId) ? record.themeId : null;
  } catch { return null; }
}
async function list() {
  const online = await registry.listOnlineThemes();
  catalog = [...online.filter(item => !bundled(item.id)), ...local];
  return catalog;
}
function execute(action, theme) {
  if (!["start", "restore", "verify"].includes(action) || (theme && !validTheme(theme))) throw new Error("Invalid action");
  const powershell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const args = ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
    path.join(scripts, action + "-ai-themestore.ps1")];
  if (theme) args.push("-Theme", theme);
  if (action !== "verify") args.push("-PromptRestart");
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(NODE_OPTIONS|NODE_PATH|ELECTRON_RUN_AS_NODE|NODE_EXTRA_CA_CERTS)$/i.test(key)) delete env[key];
  }
  return new Promise(resolve => {
    execFile(powershell, args, { windowsHide: true, shell: false, cwd: scripts, env }, (error, stdout, stderr) => {
      if (!error) return resolve("ok");
      if (error.code === 10) return resolve("cancel");
      if (/Store package is not installed|Store registration|Store manifest/.test(stderr)) return resolve("store");
      if (/Restored and verified the previous theme/.test(stderr)) return resolve("rollback");
      if (/integrity check|Could not load the local theme/.test(stderr)) return resolve("integrity");
      resolve("failed");
    });
  });
}
const failures = {
  cancel: "已取消操作。",
  store: "请先安装或更新 Microsoft Store 版 Codex，然后重试。",
  rollback: "切换未成功，已恢复上一套主题。",
  integrity: "文件校验失败。请重新下载主题或完整解压官方安装包。",
  failed: "操作未完成。请确认已安装 Microsoft Store 版 Codex，关闭正在运行的 Codex 后重试。",
};

async function operate(action, id, send = () => {}, remote = false) {
  if (state.busy || connecting) {
    send("failed", "local_action_busy");
    return false;
  }
  update({ busy: true, message: "", error: false });
  try {
    if (action === "verify") {
      id = readSession();
      notice("正在检查 Codex…");
      const ok = id && await execute("verify", id) === "ok";
      update({ active: ok ? id : null });
      notice(ok ? "已确认主题正在运行。" : "当前没有检测到已生效的主题。");
      if (ok) send("verified", "runtime_verified", id);
      else send("failed", "verification_failed");
      return Boolean(ok);
    }
    if (action === "start") {
      if (!validTheme(id)) throw new Error("Invalid theme");
      if (remote) {
        send("needs_local_confirmation", "needs_local_confirmation");
        show();
        emit("select", id);
        const name = catalog.find(item => item.id === id)?.name || id;
        const choice = await dialog.showMessageBox(win, { type: "question", title: "来自 ThemeStore.ai 的请求",
          message: "将「" + name + "」应用到 Codex？", detail: "来自已配对的官网浏览器。仅在你刚刚发起切换时确认。",
          buttons: ["应用主题", "取消"], cancelId: 1, defaultId: 1 });
        if (choice.response !== 0) {
          notice("已取消官网请求。");
          send("failed", "local_confirmation_rejected");
          return false;
        }
      }
      send("running", "running");
      if (!bundled(id)) {
        notice("正在下载并校验主题资源…");
        try { await registry.prepareOnlineTheme(id); }
        catch {
          notice("主题下载或校验失败。请检查网络后重试，也可以选择离线主题。", true);
          send("failed", "theme_download_failed");
          return false;
        }
      }
      notice("正在应用主题并检查 Codex…");
    } else if (action === "restore") {
      id = undefined;
      notice("正在恢复原生界面并关闭本机调试端口…");
    } else throw new Error("Invalid action");
    const result = await execute(action, id);
    if (result !== "ok") {
      if (result !== "cancel") update({ active: result === "rollback" ? readSession() : null });
      notice(failures[result], result !== "cancel");
      send("failed", result === "cancel" ? "local_confirmation_rejected" : "verification_failed");
      return false;
    }
    update({ active: id || null });
    notice(id ? "主题已应用到 Codex。" : "已恢复原生界面。");
    if (id) send("verified", "runtime_verified", id);
    return true;
  } catch {
    notice("操作未完成，请检查应用文件是否已完整解压。", true);
    send("failed", "verification_failed");
    return false;
  } finally { update({ busy: false }); }
}

function registerLink() {
  if (app.isPackaged && process.platform === "win32") app.setAsDefaultProtocolClient(scheme, process.execPath, ["--"]);
}

async function pair(id, fromLink = false) {
  if (connecting || state.busy) return;
  connecting = true;
  try {
    if (fromLink || state.connection !== "none") {
      const choice = await dialog.showMessageBox(win, { type: "question", title: "连接官网",
        message: "在默认浏览器中连接 ThemeStore.ai？",
        detail: "重新连接将替换本机配对。网站发起的主题切换仍需你在这台电脑上确认。",
        buttons: ["连接", "取消"], defaultId: 1, cancelId: 1 });
      if (choice.response) return;
    }
    notice("正在连接官网…");
    const url = await device.pair(id);
    registerLink();
    await shell.openExternal(url);
    notice("请在打开的浏览器中完成配对。");
  } catch { notice("连接失败，请检查网络和系统时间后重试。", true); }
  finally { connecting = false; }
}

async function connectionMenu() {
  if (state.busy || connecting) return;
  if (state.connection === "none") return pair();
  const answer = await dialog.showMessageBox(win, { type: "question", title: "官网连接",
    message: "管理 ThemeStore.ai 连接", detail: "解除配对会删除本机配对密钥，停止接收网站请求。",
    buttons: ["打开官网", "重新配对", "解除配对", "取消"], cancelId: 3 });
  if (state.busy || connecting) return;
  if (answer.response === 0) await shell.openExternal("https://themestore.ai/");
  if (answer.response === 1) return pair();
  if (answer.response === 2) {
    device.forget();
    if (app.isDefaultProtocolClient(scheme, process.execPath, ["--"])) app.removeAsDefaultProtocolClient(scheme, process.execPath, ["--"]);
    notice("已解除本机配对。");
  }
}
function handleLink(link) {
  show();
  if (!link) return;
  emit("select", link.id);
  if (link.action === "pair") void pair(link.id, true);
  else if (state.connection === "none") notice("请点击「连接官网」重新配对。");
}

function bind(name, handler) {
  ipcMain.handle(name, async (event, value) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame.url !== pathToFileURL(page).href) throw new Error("Untrusted frame");
    try { return await handler(value); }
    catch { return null; }
  });
}

async function exitApp() {
  if (state.busy || connecting) { show(); return; }
  if (state.active || fs.existsSync(sessionFile)) {
    show();
    const { response } = await dialog.showMessageBox(win, { type: "question", message: "退出 AI ThemeStore？",
      detail: "选择「恢复并退出」可关闭主题和本机调试端口。仅退出应用会保留当前 Codex 会话。",
      buttons: ["恢复并退出", "仅退出应用", "取消"], cancelId: 2, defaultId: 0 });
    if (state.busy || connecting || response === 2 || (response === 0 && !await operate("restore"))) return;
  }
  app.quit();
}

async function launch() {
  await app.whenReady();
  fs.mkdirSync(profile, { recursive: true });
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({ width: 1160, height: 818, minWidth: 870, minHeight: 620, show: false,
    backgroundColor: "#101113", title: "AI ThemeStore", icon: logo,
    webPreferences: { preload: path.join(here, "preload.cjs"), sandbox: true, contextIsolation: true,
      nodeIntegration: false, webviewTag: false, devTools: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  win.on("close", event => {
    if (!quitting) { event.preventDefault(); win.hide(); }
  });
  device = new Device(path.join(profile, "device.bin"), safeStorage, connection => update({ connection }),
    (command, send) => operate(command.action === "apply" ? "start" : "verify", command.themeId, send, true));
  bind("initial", () => ({ local, state }));
  bind("catalog", list);
  bind("thumbnail", async id => {
    if (!validTheme(id)) return null;
    if (!bundled(id)) return registry.getThumbnail(id);
    const art = await fs.promises.readFile(path.join(root, "themes", id, "hero.png"));
    return "data:image/png;base64," + art.toString("base64");
  });
  bind("motion", id => validTheme(id) && registry.getMotionPreview(id));
  bind("apply", id => validTheme(id) && operate("start", id));
  bind("restore", () => operate("restore"));
  bind("verify", () => operate("verify"));
  bind("connection", connectionMenu);
  bind("site", async () => {
    registerLink();
    await shell.openExternal("https://themestore.ai/");
  });
  tray = new Tray(nativeImage.createFromPath(logo).resize({ width: 32, height: 32 }));
  tray.setToolTip("AI ThemeStore · Codex");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "打开主题商店", click: show },
    { label: "恢复原生", click: () => { show(); void operate("restore"); } },
    { type: "separator" }, { label: "退出 AI ThemeStore", click: () => void exitApp() },
  ]));
  tray.on("click", show);
  device.resume();
  await win.loadFile(page);
  handleLink(parseLink(process.argv));
  if (readSession() && !state.busy && !connecting) void operate("verify");
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", (_event, argv) => handleLink(parseLink(argv)));
  app.on("before-quit", () => { quitting = true; device?.stop(); });
  launch().catch(() => {
    dialog.showErrorBox("AI ThemeStore", "无法启动，请将对应架构的 ZIP 完整解压到本地文件夹。");
    app.quit();
  });
}
