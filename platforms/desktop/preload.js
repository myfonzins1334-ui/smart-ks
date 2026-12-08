const { contextBridge, ipcRenderer } = require("electron");

const proxyBaseUrl = ipcRenderer.sendSync("smartks:get-proxy-url") || "";

contextBridge.exposeInMainWorld("smartKsDesktop", {
  version: "1.4.0",
  platform: process.platform,
  proxyBaseUrl,
  getAutoUpdate: () => ipcRenderer.invoke("smartks:get-auto-update"),
  setAutoUpdate: (enabled) => ipcRenderer.invoke("smartks:set-auto-update", Boolean(enabled)),
  checkForUpdate: () => ipcRenderer.invoke("smartks:check-update"),
  installUpdate: (downloadUrl) => ipcRenderer.invoke("smartks:install-update", downloadUrl),
});
