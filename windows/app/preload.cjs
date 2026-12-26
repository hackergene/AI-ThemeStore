const { contextBridge, ipcRenderer } = require("electron");
const invoke = name => value => ipcRenderer.invoke(name, value);
const listen = name => callback => { ipcRenderer.on(name, (_event, value) => callback(value)); };
contextBridge.exposeInMainWorld("store", {
  initial: invoke("initial"), catalog: invoke("catalog"), thumbnail: invoke("thumbnail"),
  motion: invoke("motion"), apply: invoke("apply"), restore: invoke("restore"), verify: invoke("verify"),
  connection: invoke("connection"), site: invoke("site"), state: listen("state"), select: listen("select"),
});
