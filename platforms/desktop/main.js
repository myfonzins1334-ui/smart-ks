const { app, BrowserWindow, shell, Menu } = require("electron");
const path = require("path");

const APP_URL = "https://smart-ks-b7us.vercel.app/tv";

function createWindow() {
  const isMac = process.platform === "darwin";

  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 580,
    title: "Smart KS",
    backgroundColor: "#050507",
    icon: path.join(__dirname, "build", "icon.png"),
    autoHideMenuBar: true,
    titleBarStyle: isMac ? "default" : "default",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  win.loadURL(APP_URL).catch(() => {
    win.loadFile(path.join(__dirname, "offline.html"));
  });

  win.webContents.on("did-fail-load", (_event, errorCode) => {
    // Ignore aborted navigations (-3)
    if (errorCode === -3) return;
    win.loadFile(path.join(__dirname, "offline.html"));
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://smart-ks-b7us.vercel.app")) {
      win.loadURL(url);
      return { action: "deny" };
    }
    shell.openExternal(url);
    return { action: "deny" };
  });

  if (isMac) {
    const template = [
      {
        label: app.name,
        submenu: [
          { role: "about" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      {
        label: "View",
        submenu: [
          {
            label: "Open Player",
            accelerator: "CmdOrCtrl+1",
            click: () => win.loadURL("https://smart-ks-b7us.vercel.app/tv"),
          },
          {
            label: "My List",
            accelerator: "CmdOrCtrl+2",
            click: () => win.loadURL("https://smart-ks-b7us.vercel.app/mylist"),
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
  } else {
    Menu.setApplicationMenu(null);
  }
}

app.whenReady().then(() => {
  createWindow();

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
