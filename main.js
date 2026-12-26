const { app, BrowserWindow, Menu, ipcMain, session, shell } = require("electron");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");

const APP_URL = "https://play.musichelpdude.com";
const APP_ORIGIN = "https://play.musichelpdude.com";
const VERSION_FILE = () => path.join(app.getPath("userData"), "glimmerkeys-version.json");
const OFFLINE_DIR = path.join(__dirname, "offline-bundle");

let mainWindow = null;
let loadedHash = null;
let pendingHash = null;
let localServer = null;
let localOrigin = null;
let showingOffline = false;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".mid": "audio/midi",
  ".midi": "audio/midi",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm"
};

function readStoredHash() {
  try {
    const data = JSON.parse(fs.readFileSync(VERSION_FILE(), "utf8"));
    return typeof data.hash === "string" ? data.hash : null;
  } catch {
    return null;
  }
}

function saveHash(hash) {
  fs.mkdirSync(path.dirname(VERSION_FILE()), { recursive: true });
  fs.writeFileSync(VERSION_FILE(), JSON.stringify({ hash }), "utf8");
}

async function fetchLiveHash() {
  const res = await fetch(APP_URL + "/index.html", { cache: "no-store" });
  if (!res.ok) return null;
  const body = Buffer.from(await res.arrayBuffer());
  return crypto.createHash("sha256").update(body).digest("hex");
}

function isPayPalUrl(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "paypal.com" || host.endsWith(".paypal.com");
  } catch {
    return false;
  }
}

function isAppUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.origin === APP_ORIGIN) return true;
    if (localOrigin && parsed.origin === localOrigin) return true;
    return false;
  } catch {
    return false;
  }
}

function openExternal(url) {
  if (/^https:\/\//i.test(url)) shell.openExternal(url);
}

function startLocalServer() {
  if (localServer) return Promise.resolve(localOrigin);
  if (!fs.existsSync(path.join(OFFLINE_DIR, "index.html"))) return Promise.resolve(null);
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      try {
        const urlPath = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
        let rel = urlPath === "/" ? "/index.html" : urlPath;
        const filePath = path.normalize(path.join(OFFLINE_DIR, rel));
        if (!filePath.startsWith(OFFLINE_DIR)) {
          res.writeHead(403);
          res.end();
          return;
        }
        let target = filePath;
        if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
          target = path.join(OFFLINE_DIR, "index.html");
        }
        const ext = path.extname(target).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Cache-Control": "no-cache" });
        fs.createReadStream(target).pipe(res);
      } catch {
        res.writeHead(500);
        res.end();
      }
    });
    server.on("error", () => resolve(null));
    server.listen(0, "127.0.0.1", () => {
      localServer = server;
      localOrigin = "http://127.0.0.1:" + server.address().port;
      resolve(localOrigin);
    });
  });
}

async function loadLiveApp() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  showingOffline = false;
  try {
    await mainWindow.loadURL(APP_URL);
  } catch {
    await loadOfflineFallback();
  }
}

async function loadOfflineFallback() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  showingOffline = true;
  const origin = await startLocalServer();
  if (origin) {
    try {
      await mainWindow.loadURL(origin + "/");
      return;
    } catch {
      // Fall through to the retry screen.
    }
  }
  await mainWindow.loadFile(path.join(__dirname, "offline.html"));
}

async function checkForUpdates(manual) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const hash = await fetchLiveHash();
    if (!hash) {
      if (manual) mainWindow.webContents.send("update-status", "Could not check for updates right now.");
      return;
    }
    if (!loadedHash) loadedHash = readStoredHash();
    if (!loadedHash) {
      loadedHash = hash;
      saveHash(hash);
      return;
    }
    if (hash !== loadedHash) {
      pendingHash = hash;
      mainWindow.webContents.send("update-available");
    } else if (manual) {
      mainWindow.webContents.send("update-status", "GlimmerKeys is up to date.");
    }
  } catch {
    if (manual) mainWindow.webContents.send("update-status", "Could not check for updates right now.");
  }
}

async function applyUpdate() {
  const nextHash = pendingHash || (await fetchLiveHash().catch(() => null));
  // Clear only cached web files. localStorage, IndexedDB, cookies, the Pro license, and the MIDI library stay.
  await session.defaultSession.clearCache();
  await session.defaultSession.clearStorageData({ storages: ["cachestorage", "serviceworkers"] });
  if (nextHash) {
    saveHash(nextHash);
    loadedHash = nextHash;
  }
  app.relaunch();
  app.exit(0);
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac
      ? [{
          label: app.name,
          submenu: [
            { role: "about" },
            { type: "separator" },
            { label: "Check for Updates", click: () => checkForUpdates(true) },
            { type: "separator" },
            { role: "hide" },
            { role: "hideOthers" },
            { role: "unhide" },
            { type: "separator" },
            { role: "quit" }
          ]
        }]
      : []),
    {
      label: "File",
      submenu: [
        { label: "Check for Updates", click: () => checkForUpdates(true) },
        isMac ? { role: "close" } : { role: "quit" }
      ]
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "togglefullscreen" }
      ]
    },
    { role: "windowMenu" }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: "#070b16",
    title: "GlimmerKeys",
    autoHideMenuBar: process.platform !== "darwin",
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url) || isPayPalUrl(url)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          backgroundColor: "#070b16",
          autoHideMenuBar: true,
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
        }
      };
    }
    openExternal(url);
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (isAppUrl(url) || isPayPalUrl(url) || url.startsWith("file:")) return;
    event.preventDefault();
    openExternal(url);
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, _desc, _url, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    if (showingOffline) {
      mainWindow.loadFile(path.join(__dirname, "offline.html"));
      return;
    }
    loadOfflineFallback();
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  loadLiveApp();
}

ipcMain.on("update-and-restart", () => {
  applyUpdate().catch(() => {});
});

ipcMain.on("retry-load", () => {
  loadLiveApp();
});

ipcMain.on("check-for-updates", () => {
  checkForUpdates(true);
});

app.whenReady().then(() => {
  buildMenu();
  createWindow();
  setTimeout(() => checkForUpdates(false), 5000);
  setInterval(() => checkForUpdates(false), 30 * 60 * 1000);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
