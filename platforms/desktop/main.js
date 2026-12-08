const { app, BrowserWindow, shell, Menu, ipcMain, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const https = require("https");

const BASE_URL = "https://smart-ks-b7us.vercel.app";
const APP_URL = `${BASE_URL}/tv`;
const VERSION_API = `${BASE_URL}/api/version`;

let mainWindow = null;

function getSettingsPath() {
  return path.join(app.getPath("userData"), "smartks-settings.json");
}

function loadSettings() {
  try {
    const raw = fs.readFileSync(getSettingsPath(), "utf-8");
    const parsed = JSON.parse(raw);
    return { autoUpdate: parsed.autoUpdate !== false };
  } catch {
    return { autoUpdate: true };
  }
}

function saveSettings(settings) {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(getSettingsPath(), JSON.stringify(settings, null, 2));
  } catch {
    // ignore
  }
}

function compareSemver(a, b) {
  const pa = String(a).replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { "User-Agent": `SmartKS-Desktop/${app.getVersion()}` } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return resolve(fetchJson(res.headers.location));
        }
        if (res.statusCode !== 200) {
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(body));
          } catch (e) {
            reject(e);
          }
        });
      })
      .on("error", reject);
  });
}

function downloadFile(url, destPath) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { "User-Agent": `SmartKS-Desktop/${app.getVersion()}` } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return resolve(downloadFile(res.headers.location, destPath));
        }
        if (res.statusCode !== 200) {
          return reject(new Error(`Download HTTP ${res.statusCode}`));
        }
        const file = fs.createWriteStream(destPath);
        res.pipe(file);
        file.on("finish", () => file.close(() => resolve(destPath)));
        file.on("error", (err) => {
          fs.unlink(destPath, () => {});
          reject(err);
        });
      })
      .on("error", reject);
  });
}

async function checkForUpdateInfo() {
  const currentVersion = app.getVersion();
  const data = await fetchJson(VERSION_API);
  const latestVersion = data.version || currentVersion;
  const downloads = data.downloads || {};

  let downloadUrl = null;
  if (process.platform === "win32") {
    downloadUrl = downloads.windows || null;
  } else if (process.platform === "darwin") {
    downloadUrl =
      process.arch === "arm64"
        ? downloads.macos_arm64 || downloads.macos_x64 || null
        : downloads.macos_x64 || downloads.macos_arm64 || null;
  }

  return {
    hasUpdate: compareSemver(latestVersion, currentVersion) > 0 && Boolean(downloadUrl),
    currentVersion,
    latestVersion,
    downloadUrl,
  };
}

async function downloadAndLaunchUpdate(downloadUrl) {
  const filename = path.basename(new URL(downloadUrl).pathname) || "Smart-KS-Update";
  const destPath = path.join(app.getPath("downloads"), filename);
  await downloadFile(downloadUrl, destPath);
  await shell.openPath(destPath);
  return true;
}

async function runAutoUpdateCheck(interactive) {
  const settings = loadSettings();
  if (!interactive && !settings.autoUpdate) return;

  try {
    const info = await checkForUpdateInfo();
    if (!info.hasUpdate) {
      if (interactive && mainWindow) {
        dialog.showMessageBox(mainWindow, {
          type: "info",
          title: "Smart KS",
          message: `Smart KS v${info.currentVersion} is up to date.`,
        });
      }
      return;
    }

    if (!interactive && settings.autoUpdate) {
      // Automatic update when enabled in Settings
      await downloadAndLaunchUpdate(info.downloadUrl);
      return;
    }

    if (mainWindow) {
      const choice = await dialog.showMessageBox(mainWindow, {
        type: "info",
        buttons: ["Install Update", "Later"],
        defaultId: 0,
        title: "Update Available",
        message: `Smart KS v${info.latestVersion} is available (installed: v${info.currentVersion}).`,
        detail: "Download and open the updated installer now? You can disable Auto-Update anytime in Settings.",
      });
      if (choice.response === 0) {
        await downloadAndLaunchUpdate(info.downloadUrl);
      }
    }
  } catch {
    if (interactive && mainWindow) {
      dialog.showMessageBox(mainWindow, {
        type: "warning",
        title: "Smart KS",
        message: "Could not check for updates right now.",
      });
    }
  }
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  const settings = loadSettings();

  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { type: "separator" },
              {
                label: "Automatic Updates",
                type: "checkbox",
                checked: settings.autoUpdate,
                click: (item) => {
                  saveSettings({ autoUpdate: item.checked });
                },
              },
              {
                label: "Check for Updates...",
                click: () => runAutoUpdateCheck(true),
              },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ]
      : [
          {
            label: "Settings",
            submenu: [
              {
                label: "Automatic Updates",
                type: "checkbox",
                checked: settings.autoUpdate,
                click: (item) => {
                  saveSettings({ autoUpdate: item.checked });
                },
              },
              {
                label: "Check for Updates...",
                click: () => runAutoUpdateCheck(true),
              },
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ]),
    {
      label: "View",
      submenu: [
        {
          label: "Open Player",
          accelerator: "CmdOrCtrl+1",
          click: () => mainWindow && mainWindow.loadURL(`${BASE_URL}/tv`),
        },
        {
          label: "My List",
          accelerator: "CmdOrCtrl+2",
          click: () => mainWindow && mainWindow.loadURL(`${BASE_URL}/mylist`),
        },
        { type: "separator" },
        { role: "reload" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 580,
    title: "Smart KS",
    backgroundColor: "#050507",
    icon: path.join(__dirname, "build", "icon.png"),
    autoHideMenuBar: process.platform !== "darwin",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  mainWindow.loadURL(APP_URL).catch(() => {
    mainWindow.loadFile(path.join(__dirname, "offline.html"));
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode) => {
    if (errorCode === -3) return;
    mainWindow.loadFile(path.join(__dirname, "offline.html"));
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(BASE_URL)) {
      mainWindow.loadURL(url);
      return { action: "deny" };
    }
    shell.openExternal(url);
    return { action: "deny" };
  });

  buildMenu();
}

ipcMain.handle("smartks:get-auto-update", () => loadSettings().autoUpdate);
ipcMain.handle("smartks:set-auto-update", (_e, enabled) => {
  saveSettings({ autoUpdate: Boolean(enabled) });
  buildMenu();
  return Boolean(enabled);
});
ipcMain.handle("smartks:check-update", () => checkForUpdateInfo());
ipcMain.handle("smartks:install-update", (_e, downloadUrl) => downloadAndLaunchUpdate(downloadUrl));

app.whenReady().then(() => {
  createWindow();

  // Check for updates automatically 6 seconds after launch (respects autoUpdate setting)
  setTimeout(() => runAutoUpdateCheck(false), 6000);
  setInterval(() => runAutoUpdateCheck(false), 6 * 60 * 60 * 1000);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
