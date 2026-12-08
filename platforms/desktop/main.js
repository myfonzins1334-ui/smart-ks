const { app, BrowserWindow, shell, Menu, ipcMain, dialog, Notification, powerSaveBlocker } = require("electron");
const path = require("path");
const fs = require("fs");
const http = require("http");
const https = require("https");
const zlib = require("zlib");

// Unlock hardware VideoToolbox H.264/HEVC 4K 60fps decoding & disable background throttling on MacBook/Windows
app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("enable-zero-copy");
app.commandLine.appendSwitch("enable-accelerated-video-decode");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
if (process.platform === "darwin") {
  app.commandLine.appendSwitch(
    "enable-features",
    "PlatformHEVCDecoderSupport,VideoToolboxVideoDecoder,CanvasOopRasterization"
  );
  app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
} else {
  app.commandLine.appendSwitch("enable-features", "PlatformHEVCDecoderSupport,CanvasOopRasterization");
}

const BASE_URL = "https://smart-ks.vercel.app";
const APP_URL = `${BASE_URL}/tv?mode=app`;
const VERSION_API = `${BASE_URL}/api/version`;

// Persistent keep-alive pools eliminate TCP/TLS handshakes on every HLS segment (ultra-low latency)
const httpAgent = new http.Agent({ keepAlive: true, keepAliveMsecs: 30000, maxSockets: 64 });
const httpsAgent = new https.Agent({ keepAlive: true, keepAliveMsecs: 30000, maxSockets: 64 });

let mainWindow = null;
let localProxyBaseUrl = "";
let localProxyServer = null;
let lastNotifiedVersion = "";
let powerBlockerId = null;

function setPlaybackPowerSave(active) {
  try {
    if (active && powerBlockerId === null) {
      powerBlockerId = powerSaveBlocker.start("prevent-display-sleep");
    } else if (!active && powerBlockerId !== null) {
      if (powerSaveBlocker.isStarted(powerBlockerId)) {
        powerSaveBlocker.stop(powerBlockerId);
      }
      powerBlockerId = null;
    }
  } catch {
    // ignore
  }
}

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

function rewriteM3U8(manifest, baseUrl, proxyPrefix, ua, ref) {
  const extra = new URLSearchParams();
  if (ua) extra.set("ua", ua);
  if (ref) extra.set("ref", ref);
  const extraStr = extra.toString() ? `&${extra.toString()}` : "";

  const wrap = (rawRef) => {
    try {
      const resolved = new URL(rawRef.trim(), baseUrl).toString();
      return `${proxyPrefix}/stream?url=${encodeURIComponent(resolved)}${extraStr}`;
    } catch {
      return rawRef;
    }
  };

  return manifest
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/gi, (_m, uri) => `URI="${wrap(uri)}"`);
      }
      return wrap(trimmed);
    })
    .join("\n");
}

function proxyStreamRequest(
  targetUrl,
  req,
  res,
  ua,
  ref,
  hops = 0,
  cookieJar = "",
  keepAliveHint = false,
  retried458 = false,
  retriedBrowserUa = false
) {
  if (hops > 6) {
    res.writeHead(502, { "Access-Control-Allow-Origin": "*" });
    res.end("Too many redirects");
    return;
  }

  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    res.writeHead(400, { "Access-Control-Allow-Origin": "*" });
    res.end("Invalid URL");
    return;
  }

  const client = parsed.protocol === "https:" ? https : http;
  const isLikelyM3u8 = targetUrl.toLowerCase().split("?")[0].endsWith(".m3u8");
  const useKeepAlive = isLikelyM3u8 || keepAliveHint;
  // Keep-alive pool for HLS chunks; clean dedicated socket for continuous raw .ts live streams
  const agent = useKeepAlive ? (parsed.protocol === "https:" ? httpsAgent : httpAgent) : false;
  const effectiveUa = ua || "IPTVSmartersPro";
  const headers = {
    "User-Agent": effectiveUa,
    Accept: "*/*",
    Connection: useKeepAlive ? "keep-alive" : "close",
  };
  if (ref) headers["Referer"] = ref;
  if (cookieJar) headers["Cookie"] = cookieJar;
  if (req.headers.range) headers["Range"] = req.headers.range;

  const reqMethod = req.method === "HEAD" ? "HEAD" : "GET";
  const upstreamReq = client.request(
    targetUrl,
    { method: reqMethod, headers, agent, timeout: 15000, highWaterMark: 512 * 1024 },
    (upstreamRes) => {
      // Once headers arrive and streaming begins, disable connect timeout so long live streams never cut off
      upstreamReq.setTimeout(0);
      if (upstreamRes.socket) {
        upstreamRes.socket.setNoDelay(true);
      }
      if (res.socket) {
        res.socket.setNoDelay(true);
      }

      const setCookie = upstreamRes.headers["set-cookie"];
      const nextCookie = Array.isArray(setCookie) && setCookie.length > 0
        ? String(setCookie[0]).split(";")[0]
        : typeof setCookie === "string" && setCookie
          ? setCookie.split(";")[0]
          : cookieJar;

      const status = upstreamRes.statusCode || 200;
      if (status === 458 && !retried458 && !req.destroyed && !res.writableEnded) {
        upstreamRes.resume();
        const retryTimer = setTimeout(() => {
          if (!req.destroyed && !res.writableEnded) {
            proxyStreamRequest(targetUrl, req, res, ua, ref, hops, nextCookie, useKeepAlive, true, retriedBrowserUa);
          }
        }, 650);
        res.once("close", () => clearTimeout(retryTimer));
        return;
      }
      if (
        (status === 403 || status === 406 || status === 451) &&
        !retriedBrowserUa &&
        effectiveUa === "IPTVSmartersPro" &&
        !req.destroyed &&
        !res.writableEnded
      ) {
        upstreamRes.resume();
        const browserUa =
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
        proxyStreamRequest(targetUrl, req, res, browserUa, ref, hops, nextCookie, useKeepAlive, retried458, true);
        return;
      }
      if (status >= 300 && status < 400 && upstreamRes.headers.location) {
        upstreamRes.resume();
        let nextUrl;
        try {
          nextUrl = new URL(upstreamRes.headers.location, targetUrl).toString();
        } catch {
          nextUrl = upstreamRes.headers.location;
        }
        proxyStreamRequest(nextUrl, req, res, ua, ref, hops + 1, nextCookie, useKeepAlive, retried458, retriedBrowserUa);
        return;
      }

      const contentType = String(upstreamRes.headers["content-type"] || "").toLowerCase();
      const looksLikeM3U8 =
        contentType.includes("mpegurl") || targetUrl.toLowerCase().split("?")[0].endsWith(".m3u8");

      if (reqMethod === "HEAD") {
        upstreamRes.resume();
        const headHeaders = {
          "Content-Type": looksLikeM3U8 ? "application/vnd.apple.mpegurl" : contentType || "video/mp2t",
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, Content-Type",
          "Cache-Control": "no-store",
        };
        if (upstreamRes.headers["content-length"]) headHeaders["Content-Length"] = upstreamRes.headers["content-length"];
        if (upstreamRes.headers["accept-ranges"]) {
          headHeaders["Accept-Ranges"] =
            String(upstreamRes.headers["accept-ranges"]).toLowerCase() !== "none" ? "bytes" : "none";
        }
        res.writeHead(status, headHeaders);
        res.end();
        return;
      }

      if (looksLikeM3U8 && status >= 200 && status < 300) {
        const chunks = [];
        upstreamRes.on("data", (chunk) => chunks.push(chunk));
        upstreamRes.on("error", () => {
          if (!res.headersSent) {
            res.writeHead(502, { "Access-Control-Allow-Origin": "*" });
          }
          if (!res.writableEnded) res.end();
        });
        res.on("close", () => {
          if (!res.writableEnded) {
            upstreamRes.destroy();
            upstreamReq.destroy();
          }
        });
        upstreamRes.on("end", () => {
          let rawBuf = Buffer.concat(chunks);
          const enc = String(upstreamRes.headers["content-encoding"] || "").toLowerCase();
          try {
            if (enc.includes("gzip")) rawBuf = zlib.gunzipSync(rawBuf);
            else if (enc.includes("deflate")) rawBuf = zlib.inflateSync(rawBuf);
          } catch {
            // Keep raw buffer if decompression fails
          }
          const text = rawBuf.toString("utf-8");
          if (text.trimStart().startsWith("#EXTM3U")) {
            const rewritten = rewriteM3U8(text, targetUrl, localProxyBaseUrl, ua, ref);
            res.writeHead(200, {
              "Content-Type": "application/vnd.apple.mpegurl",
              "Access-Control-Allow-Origin": "*",
              "Cache-Control": "no-store",
            });
            res.end(rewritten);
          } else {
            res.writeHead(status, {
              "Content-Type": contentType || "video/mp2t",
              "Access-Control-Allow-Origin": "*",
            });
            res.end(rawBuf);
          }
        });
        return;
      }

      const respHeaders = {
        "Content-Type": contentType || "video/mp2t",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, Content-Type",
        "Cache-Control": "no-store",
      };
      if (upstreamRes.headers["content-length"]) {
        respHeaders["Content-Length"] = upstreamRes.headers["content-length"];
      }
      if (upstreamRes.headers["content-range"]) {
        respHeaders["Content-Range"] = upstreamRes.headers["content-range"];
      }
      if (upstreamRes.headers["accept-ranges"]) {
        respHeaders["Accept-Ranges"] =
          String(upstreamRes.headers["accept-ranges"]).toLowerCase() !== "none" ? "bytes" : "none";
      } else if (status === 206 || upstreamRes.headers["content-range"]) {
        respHeaders["Accept-Ranges"] = "bytes";
      }

      res.writeHead(status, respHeaders);
      upstreamRes.pipe(res);
      upstreamRes.on("error", () => {
        if (!res.writableEnded) res.end();
      });
      res.on("close", () => {
        if (!res.writableEnded) {
          upstreamRes.destroy();
          upstreamReq.destroy();
        }
      });
    }
  );

  upstreamReq.on("timeout", () => {
    upstreamReq.destroy(new Error("Upstream stream timeout"));
  });

  upstreamReq.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { "Access-Control-Allow-Origin": "*" });
      res.end(err.message || "Upstream stream error");
    }
  });

  req.on("aborted", () => {
    upstreamReq.destroy();
  });
  res.on("close", () => {
    if (!res.writableEnded) {
      upstreamReq.destroy();
    }
  });
}

function startLocalStreamProxy() {
  return new Promise((resolve) => {
    localProxyServer = http.createServer((req, res) => {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Access-Control-Allow-Headers": "Range, Content-Type",
        });
        res.end();
        return;
      }

      const parsed = new URL(req.url || "/", "http://127.0.0.1");
      if (parsed.pathname !== "/stream") {
        res.writeHead(404);
        res.end("Not found");
        return;
      }

      const target = parsed.searchParams.get("url");
      const ua = parsed.searchParams.get("ua") || undefined;
      const ref = parsed.searchParams.get("ref") || undefined;
      if (!target || !/^https?:\/\//i.test(target)) {
        res.writeHead(400, { "Access-Control-Allow-Origin": "*" });
        res.end("Invalid stream url");
        return;
      }

      proxyStreamRequest(target, req, res, ua, ref, 0);
    });

    // Disable Node 22 5-minute requestTimeout so continuous live IPTV streams play indefinitely!
    localProxyServer.requestTimeout = 0;
    localProxyServer.headersTimeout = 30000;
    localProxyServer.keepAliveTimeout = 60000;

    localProxyServer.on("connection", (socket) => {
      socket.setNoDelay(true);
    });

    localProxyServer.listen(0, "127.0.0.1", () => {
      const addr = localProxyServer.address();
      localProxyBaseUrl = `http://127.0.0.1:${addr.port}`;
      resolve(localProxyBaseUrl);
    });
  });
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
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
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

function downloadFile(url, destPath, onProgress) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { "User-Agent": `SmartKS-Desktop/${app.getVersion()}` } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return resolve(downloadFile(res.headers.location, destPath, onProgress));
        }
        if (res.statusCode !== 200) return reject(new Error(`Download HTTP ${res.statusCode}`));
        const totalBytes = parseInt(res.headers["content-length"] || "0", 10) || 0;
        let receivedBytes = 0;
        let lastPct = -1;
        res.on("data", (chunk) => {
          receivedBytes += chunk.length;
          if (typeof onProgress === "function" && totalBytes > 0) {
            const pct = Math.min(100, Math.round((receivedBytes / totalBytes) * 100));
            if (pct !== lastPct) {
              lastPct = pct;
              onProgress(pct);
            }
          }
        });
        const file = fs.createWriteStream(destPath);
        res.pipe(file);
        file.on("finish", () => {
          if (typeof onProgress === "function") onProgress(100);
          file.close(() => resolve(destPath));
        });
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
  const notes = data.notes || "Performance improvements, ultra-low latency streaming & bug fixes.";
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
    notes,
    downloadUrl,
  };
}

async function downloadAndLaunchUpdate(downloadUrl) {
  const filename = path.basename(new URL(downloadUrl).pathname) || "Smart-KS-Update";
  const destPath = path.join(app.getPath("downloads"), filename);
  await downloadFile(downloadUrl, destPath, (percent) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("smartks:update-progress", { percent });
    }
  });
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

    // Send live in-app Update Now / Update Later notification to renderer
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("smartks:update-available", info);
    }

    // Also push a native OS notification once per new version (useful if minimized)
    if ((interactive || lastNotifiedVersion !== info.latestVersion) && Notification.isSupported()) {
      lastNotifiedVersion = info.latestVersion;
      const notif = new Notification({
        title: `Smart KS v${info.latestVersion} Available`,
        body: "Open Smart KS to Update Now or choose Update Later.",
      });
      notif.on("click", () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.show();
          mainWindow.focus();
          mainWindow.webContents.send("smartks:update-available", info);
        }
      });
      notif.show();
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
                click: (item) => saveSettings({ autoUpdate: item.checked }),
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
                click: (item) => saveSettings({ autoUpdate: item.checked }),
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
          label: "Player & MAC",
          accelerator: "CmdOrCtrl+1",
          click: () => mainWindow && mainWindow.loadURL(`${BASE_URL}/tv?mode=app`),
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
      backgroundThrottling: false,
    },
  });

  mainWindow.on("closed", () => {
    setPlaybackPowerSave(false);
    mainWindow = null;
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

function fetchTextDirect(targetUrl, hops = 0) {
  return new Promise((resolve, reject) => {
    if (hops > 6) return reject(new Error("Too many redirects"));
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      return reject(new Error("Invalid URL"));
    }
    const client = parsed.protocol === "https:" ? https : http;
    const agent = parsed.protocol === "https:" ? httpsAgent : httpAgent;
    const req = client.get(
      targetUrl,
      {
        agent,
        timeout: 25000,
        headers: {
          "User-Agent": "IPTVSmartersPro",
          Accept: "*/*",
        },
      },
      (res) => {
        const status = res.statusCode || 200;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          let nextUrl;
          try {
            nextUrl = new URL(res.headers.location, targetUrl).toString();
          } catch {
            nextUrl = res.headers.location;
          }
          return resolve(fetchTextDirect(nextUrl, hops + 1));
        }
        if (status !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${status}`));
        }
        const chunks = [];
        let total = 0;
        res.on("data", (c) => {
          total += c.length;
          if (total <= 30 * 1024 * 1024) chunks.push(c);
        });
        res.on("end", () => {
          let rawBuf = Buffer.concat(chunks);
          const enc = String(res.headers["content-encoding"] || "").toLowerCase();
          try {
            if (enc.includes("gzip")) rawBuf = zlib.gunzipSync(rawBuf);
            else if (enc.includes("deflate")) rawBuf = zlib.inflateSync(rawBuf);
          } catch {
            // Keep raw buffer if decompression fails
          }
          resolve(rawBuf.toString("utf-8"));
        });
        res.on("error", reject);
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error("Playlist fetch timeout"));
    });
    req.on("error", reject);
  });
}

async function fetchTextDirectWithRetry(targetUrl) {
  try {
    return await fetchTextDirect(targetUrl);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || "");
    if (/\bHTTP\s+(458|459)\b/.test(msg)) {
      await new Promise((r) => setTimeout(r, 700));
      return fetchTextDirect(targetUrl);
    }
    throw err;
  }
}

function getUpgradedM3uUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.pathname.toLowerCase().includes("get.php")) return null;
    const typeParam = (parsed.searchParams.get("type") || "").toLowerCase();
    let changed = false;
    if (!typeParam || typeParam === "m3u") {
      parsed.searchParams.set("type", "m3u_plus");
      changed = true;
    }
    if (!parsed.searchParams.get("output")) {
      parsed.searchParams.set("output", "ts");
      changed = true;
    }
    return changed ? parsed.toString() : null;
  } catch {
    return null;
  }
}

async function fetchM3uFromHomeIp(rawUrl) {
  const upgradedUrl = getUpgradedM3uUrl(rawUrl);
  if (upgradedUrl) {
    try {
      const upgraded = await fetchTextDirectWithRetry(upgradedUrl);
      if (upgraded.includes("#EXTM3U") || upgraded.includes("#EXTINF")) {
        return upgraded;
      }
    } catch (upErr) {
      const msg = upErr instanceof Error ? upErr.message : String(upErr || "");
      if (/\bHTTP\s+(401|403|404|405|458|459|511|512|513)\b/.test(msg)) {
        throw upErr;
      }
      // Fall back to exact URL
    }
  }
  return fetchTextDirectWithRetry(rawUrl);
}

ipcMain.on("smartks:get-proxy-url", (event) => {
  event.returnValue = localProxyBaseUrl;
});
ipcMain.on("smartks:set-playback-active", (_event, active) => {
  setPlaybackPowerSave(Boolean(active));
});
ipcMain.handle("smartks:fetch-m3u", (_e, rawUrl) => fetchM3uFromHomeIp(String(rawUrl || "")));
ipcMain.handle("smartks:get-auto-update", () => loadSettings().autoUpdate);
ipcMain.handle("smartks:set-auto-update", (_e, enabled) => {
  saveSettings({ autoUpdate: Boolean(enabled) });
  buildMenu();
  return Boolean(enabled);
});
ipcMain.handle("smartks:check-update", () => checkForUpdateInfo());
ipcMain.handle("smartks:install-update", (_e, downloadUrl) => downloadAndLaunchUpdate(downloadUrl));

app.whenReady().then(async () => {
  await startLocalStreamProxy();
  createWindow();

  setTimeout(() => runAutoUpdateCheck(false), 4000);
  setInterval(() => runAutoUpdateCheck(false), 15 * 60 * 1000);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  setPlaybackPowerSave(false);
  if (localProxyServer) {
    try {
      localProxyServer.close();
    } catch {
      // ignore
    }
  }
  if (process.platform !== "darwin") {
    app.quit();
  }
});
