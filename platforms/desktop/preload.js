const { contextBridge, ipcRenderer } = require("electron");

const proxyBaseUrl = ipcRenderer.sendSync("smartks:get-proxy-url") || "";

contextBridge.exposeInMainWorld("smartKsDesktop", {
  version: "1.8.0",
  platform: process.platform,
  proxyBaseUrl,
  getAutoUpdate: () => ipcRenderer.invoke("smartks:get-auto-update"),
  setAutoUpdate: (enabled) => ipcRenderer.invoke("smartks:set-auto-update", Boolean(enabled)),
  checkForUpdate: () => ipcRenderer.invoke("smartks:check-update"),
  installUpdate: (downloadUrl) => ipcRenderer.invoke("smartks:install-update", downloadUrl),
  onUpdateAvailable: (callback) => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, info) => callback(info);
    ipcRenderer.on("smartks:update-available", listener);
    return () => ipcRenderer.removeListener("smartks:update-available", listener);
  },
  onUpdateProgress: (callback) => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on("smartks:update-progress", listener);
    return () => ipcRenderer.removeListener("smartks:update-progress", listener);
  },
});
