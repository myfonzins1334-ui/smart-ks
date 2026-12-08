const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("smartKsDesktop", {
  version: "1.2.0",
  platform: process.platform,
  getAutoUpdate: () => ipcRenderer.invoke("smartks:get-auto-update"),
  setAutoUpdate: (enabled) => ipcRenderer.invoke("smartks:set-auto-update", Boolean(enabled)),
  checkForUpdate: () => ipcRenderer.invoke("smartks:check-update"),
  installUpdate: (downloadUrl) => ipcRenderer.invoke("smartks:install-update", downloadUrl),
});
