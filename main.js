const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell, net, screen } = require("electron");
const fs = require("fs");
const http = require("http");
const path = require("path");

const APP_URL = "https://play.musichelpdude.com";
const APP_ORIGIN = "https://play.musichelpdude.com";
const OFFLINE_DIR = path.join(__dirname, "offline-bundle");

let mainWindow = null;
let localServer = null;
let localOrigin = null;
let showingOffline = false;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".mid": "audio/midi",
  ".midi": "audio/midi",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm"
};

function cachedAppDir() {
  return path.join(app.getPath("userData"), "cached-app");
}

function getMimeType(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

function safeJoin(root, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const rel = decoded.replace(/^\/+/, "");
  const resolved = path.resolve(root, rel);
  const rootResolved = path.resolve(root);
  if (resolved !== rootResolved && !resolved.startsWith(rootResolved + path.sep)) return null;
  return resolved;
}

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function localRoots() {
  const roots = [];
  const cached = cachedAppDir();
  if (isFile(path.join(cached, "index.html"))) roots.push(cached);
  roots.push(OFFLINE_DIR);
  return roots;
}

function findLocalFile(pathname) {
  const wantsIndex = pathname === "/" || pathname === "";
  for (const root of localRoots()) {
    const candidate = safeJoin(root, wantsIndex ? "/index.html" : pathname);
    if (!candidate) continue;
    if (isFile(candidate)) return candidate;
    if (!path.extname(candidate)) {
      const index = path.join(root, "index.html");
      if (isFile(index)) return index;
    }
  }
  return null;
}

function activeIndexPath() {
  const cached = path.join(cachedAppDir(), "index.html");
  if (isFile(cached)) return cached;
  return path.join(OFFLINE_DIR, "index.html");
}

function fileResponse(filePath, request) {
  const data = fs.readFileSync(filePath);
  const type = getMimeType(filePath);
  const range = request.headers.get("range");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match && (match[1] || match[2])) {
      const size = data.length;
      let start = match[1] ? parseInt(match[1], 10) : Math.max(0, size - parseInt(match[2], 10));
      let end = match[1] && match[2] ? parseInt(match[2], 10) : size - 1;
      if (!match[1] && match[2]) end = size - 1;
      if (start < size && start <= end) {
        end = Math.min(end, size - 1);
        const slice = data.subarray(start, end + 1);
        return new Response(slice, {
          status: 206,
          headers: {
            "content-type": type,
            "cache-control": "no-cache",
            "accept-ranges": "bytes",
            "content-range": "bytes " + start + "-" + end + "/" + size,
            "content-length": String(slice.length)
          }
        });
      }
    }
  }
  return new Response(data, {
    status: 200,
    headers: {
      "content-type": type,
      "cache-control": "no-cache",
      "accept-ranges": "bytes"
    }
  });
}

function registerLocalFirstProtocol() {
  session.defaultSession.protocol.handle("https", async (request) => {
    try {
      const url = new URL(request.url);
      if (
        url.origin === APP_ORIGIN &&
        request.method === "GET" &&
        !url.pathname.startsWith("/.netlify/") &&
        !url.pathname.startsWith("/api/")
      ) {
        const filePath = findLocalFile(url.pathname);
        if (filePath) return fileResponse(filePath, request);
      }
    } catch {
      // Fall through to the network.
    }
    return net.fetch(request, { bypassCustomProtocolHandlers: true });
  });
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
        res.writeHead(200, { "Content-Type": getMimeType(target), "Cache-Control": "no-cache" });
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

async function fetchRemote(url) {
  return net.fetch(url, { bypassCustomProtocolHandlers: true, cache: "no-store" });
}

function normalizeLocalPath(raw, baseDir = "/") {
  if (typeof raw !== "string") return null;
  let cleaned = raw.trim().split("?")[0].split("#")[0];
  if (!cleaned) return null;
  if (cleaned.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(cleaned)) return null;
  if (cleaned.includes("${") || cleaned.includes("{") || cleaned.includes("}") || cleaned.includes("\0")) return null;
  const resolved = cleaned.startsWith("/") ? path.posix.normalize(cleaned) : path.posix.normalize(path.posix.join(baseDir, cleaned));
  if (!resolved.startsWith("/") || resolved.startsWith("/../") || resolved === "/..") return null;
  return resolved;
}

function referencedPaths(html) {
  const found = new Set([
    "/sw.js",
    "/registerSW.js",
    "/manifest.webmanifest",
    "/ios-install.js",
    "/version.json"
  ]);
  const re = /(?:src|href)=["'](\/[^"']+)["']/g;
  let match;
  while ((match = re.exec(html))) {
    const p = normalizeLocalPath(match[1]);
    if (p) found.add(p);
  }
  return [...found];
}

function extractSwPaths(swText, swPathname) {
  const found = [];
  const baseDir = path.posix.dirname(swPathname);
  const precacheRe = /url\s*:\s*["']([^"']+)["']/g;
  let match;
  while ((match = precacheRe.exec(swText))) {
    const p = normalizeLocalPath(match[1], baseDir);
    if (p) found.push(p);
  }
  const defineRe = /define\s*\(\s*\[([^\]]+)\]/g;
  while ((match = defineRe.exec(swText))) {
    const depRe = /["']([^"']+)["']/g;
    let dep;
    while ((dep = depRe.exec(match[1]))) {
      let depPath = dep[1];
      if (!path.posix.extname(depPath)) depPath += ".js";
      const p = normalizeLocalPath(depPath, baseDir);
      if (p) found.push(p);
    }
  }
  const importScriptsRe = /importScripts\s*\(([^)]+)\)/g;
  while ((match = importScriptsRe.exec(swText))) {
    const argRe = /["']([^"']+)["']/g;
    let arg;
    while ((arg = argRe.exec(match[1]))) {
      const p = normalizeLocalPath(arg[1], baseDir);
      if (p) found.push(p);
    }
  }
  return found;
}

function extractCodePaths(text, pathname) {
  const found = [];
  const baseDir = path.posix.dirname(pathname);
  const assetRe = /["'`]((?:\.\/|\/)?(?:assets|samples|models|library|songs|icons|fonts)\/[A-Za-z0-9._\/-]+\.(?:js|mjs|css|json|bin|wasm|png|jpe?g|webp|svg|ico|woff2?|ttf|otf|mp3|wav|ogg|midi?))["'`]/g;
  let match;
  while ((match = assetRe.exec(text))) {
    const p = normalizeLocalPath(match[1], "/");
    if (p) found.push(p);
  }
  if (/\.css$/i.test(pathname)) {
    const urlRe = /url\(\s*["']?([^"')]+)["']?\s*\)/gi;
    while ((match = urlRe.exec(text))) {
      const p = normalizeLocalPath(match[1], baseDir);
      if (p) found.push(p);
    }
  }
  return found;
}

function extractJsonPaths(text, pathname) {
  const found = [];
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return found;
  }
  const baseDir = path.posix.dirname(pathname);
  if (pathname.endsWith("manifest.webmanifest") && Array.isArray(data.icons)) {
    for (const icon of data.icons) {
      if (icon && typeof icon.src === "string") {
        const p = normalizeLocalPath(icon.src, baseDir);
        if (p) found.push(p);
      }
    }
  }
  if (Array.isArray(data.weightsManifest)) {
    for (const group of data.weightsManifest) {
      if (group && Array.isArray(group.paths)) {
        for (const shard of group.paths) {
          const p = normalizeLocalPath(shard, baseDir);
          if (p) found.push(p);
        }
      }
    }
  }
  if (pathname === "/library/library.json" && Array.isArray(data.items)) {
    for (const item of data.items) {
      if (item && typeof item.file === "string") {
        const p = normalizeLocalPath(item.file, baseDir);
        if (p) found.push(p);
      }
    }
  }
  return found;
}

function discoverChildPaths(pathname, body) {
  if (pathname === "/sw.js") return extractSwPaths(body.toString("utf8"), pathname);
  if (/\.(?:js|mjs|css)$/i.test(pathname)) return extractCodePaths(body.toString("utf8"), pathname);
  if (pathname.endsWith(".json") || pathname.endsWith(".webmanifest")) return extractJsonPaths(body.toString("utf8"), pathname);
  return [];
}

async function downloadInto(root, pathname) {
  const target = safeJoin(root, pathname);
  if (!target) return null;
  const res = await fetchRemote(APP_ORIGIN + pathname);
  if (!res.ok) throw new Error("download failed " + pathname + " (" + res.status + ")");
  const body = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, body);
  return body;
}

async function refreshCachedApp() {
  const remoteRes = await fetchRemote(APP_URL + "/index.html");
  if (!remoteRes.ok) return false;
  const remoteHtml = Buffer.from(await remoteRes.arrayBuffer());
  let localHtml = Buffer.alloc(0);
  try {
    localHtml = fs.readFileSync(activeIndexPath());
  } catch {
    localHtml = Buffer.alloc(0);
  }
  if (remoteHtml.equals(localHtml)) return false;

  const staging = cachedAppDir() + ".next";
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  fs.writeFileSync(path.join(staging, "index.html"), remoteHtml);

  try {
    const html = remoteHtml.toString("utf8");
    const queued = new Set(["/", "/index.html"]);
    const queue = [];
    const enqueue = (raw) => {
      const p = normalizeLocalPath(raw);
      if (!p || queued.has(p)) return;
      queued.add(p);
      queue.push(p);
    };

    for (const pathname of referencedPaths(html)) enqueue(pathname);

    const concurrency = 6;
    let firstError = null;

    const processOne = async (pathname) => {
      const existing = findLocalFile(pathname);
      const staged = safeJoin(staging, pathname);
      if (!staged) return;
      let body = null;
      // Reuse an unchanged local copy when the remote file is the same hashed asset already on disk.
      if (existing && pathname.startsWith("/assets/") && path.basename(existing) === path.basename(staged)) {
        fs.mkdirSync(path.dirname(staged), { recursive: true });
        fs.copyFileSync(existing, staged);
        if (/\.(?:js|mjs|css)$/i.test(pathname)) body = fs.readFileSync(staged);
      } else {
        body = await downloadInto(staging, pathname);
      }
      if (body) {
        for (const child of discoverChildPaths(pathname, body)) enqueue(child);
      }
    };

    let index = 0;
    const worker = async () => {
      while (!firstError && index < queue.length) {
        const pathname = queue[index++];
        try {
          await processOne(pathname);
        } catch (err) {
          if (!firstError) firstError = err;
        }
      }
    };

    const workers = [];
    for (let i = 0; i < concurrency; i++) workers.push(worker());
    await Promise.all(workers);

    // Wait for any newly discovered items added during the last batch.
    while (!firstError && index < queue.length) {
      const batch = [];
      for (let i = 0; i < concurrency && index < queue.length; i++) batch.push(worker());
      await Promise.all(batch);
    }

    if (firstError) throw firstError;

    // Keep bundled samples and other static files available offline in the cache.
    copyMissingTree(OFFLINE_DIR, staging);

    const dest = cachedAppDir();
    const backup = dest + ".prev";
    fs.rmSync(backup, { recursive: true, force: true });
    if (fs.existsSync(dest)) fs.renameSync(dest, backup);
    fs.renameSync(staging, dest);
    fs.rmSync(backup, { recursive: true, force: true });
    return true;
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw err;
  }
}

function copyMissingTree(from, to) {
  if (!fs.existsSync(from)) return;
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(dest, { recursive: true });
      copyMissingTree(src, dest);
    } else if (!fs.existsSync(dest)) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
    }
  }
}

async function checkForUpdates(manual) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const changed = await refreshCachedApp();
    if (changed) {
      mainWindow.webContents.send("update-available");
    } else if (manual) {
      mainWindow.webContents.send("update-status", "GlimmerKeys is up to date.");
    }
  } catch {
    if (manual) mainWindow.webContents.send("update-status", "Could not check for updates right now.");
  }
}

let applyingUpdate = false;

function readCachedVersion() {
  for (const root of localRoots()) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(root, "version.json"), "utf8"));
      if (data && typeof data.version === "string" && data.version.trim()) return data.version.trim();
    } catch {
      // Try next root.
    }
  }
  return null;
}

function isVersionNewer(live, cached) {
  if (!live) return false;
  if (!cached) return true;
  const a = live.split(".").map((n) => parseInt(n, 10) || 0);
  const b = cached.split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const ai = a[i] || 0;
    const bi = b[i] || 0;
    if (ai !== bi) return ai > bi;
  }
  return false;
}

async function applyUpdate() {
  if (applyingUpdate) return;
  applyingUpdate = true;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("update-status", "Updating…");
  }
  let timer = null;
  try {
    await Promise.race([
      (async () => {
        const res = await fetchRemote(APP_URL + "/version.json");
        if (!res.ok) return;
        const data = await res.json();
        const liveVersion = data && typeof data.version === "string" ? data.version.trim() : null;
        const cachedVersion = readCachedVersion();
        if (isVersionNewer(liveVersion, cachedVersion)) {
          await refreshCachedApp();
        }
      })(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("update timeout")), 10000);
      })
    ]);
  } catch {
    // Offline or timed out: keep the current local copy.
  } finally {
    if (timer) clearTimeout(timer);
  }
  // Clear only cached web files. localStorage, IndexedDB, cookies, the Pro license, and the MIDI library stay.
  await session.defaultSession.clearCache();
  await session.defaultSession.clearStorageData({ storages: ["cachestorage", "serviceworkers"] });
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


const WINDOW_STATE_FILE = "window-state.json";
const DEFAULT_WIDTH = 1440;
const DEFAULT_HEIGHT = 900;
const MIN_SAVED_WIDTH = 600;
const MIN_SAVED_HEIGHT = 400;

function windowStatePath() {
  return path.join(app.getPath("userData"), WINDOW_STATE_FILE);
}

function boundsOnScreen(bounds) {
  return screen.getAllDisplays().some((display) => {
    const area = display.workArea || display.bounds;
    return (
      bounds.x < area.x + area.width &&
      bounds.x + bounds.width > area.x &&
      bounds.y < area.y + area.height &&
      bounds.y + bounds.height > area.y
    );
  });
}

function readWindowState() {
  try {
    const saved = JSON.parse(fs.readFileSync(windowStatePath(), "utf8"));
    if (!saved || typeof saved !== "object") return null;
    const width = Math.round(Number(saved.width));
    const height = Math.round(Number(saved.height));
    if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
    if (width < MIN_SAVED_WIDTH || height < MIN_SAVED_HEIGHT) return null;
    const state = { width, height, isMaximized: saved.isMaximized === true };
    const x = Math.round(Number(saved.x));
    const y = Math.round(Number(saved.y));
    if (Number.isFinite(x) && Number.isFinite(y) && boundsOnScreen({ x, y, width, height })) {
      state.x = x;
      state.y = y;
    }
    return state;
  } catch {
    return null;
  }
}

function trackWindowState(win) {
  let timer = null;
  let normalBounds = win.getNormalBounds ? win.getNormalBounds() : win.getBounds();

  const write = () => {
    timer = null;
    if (win.isDestroyed()) return;
    try {
      const state = {
        width: normalBounds.width,
        height: normalBounds.height,
        isMaximized: win.isMaximized()
      };
      if (Number.isFinite(normalBounds.x) && Number.isFinite(normalBounds.y)) {
        state.x = normalBounds.x;
        state.y = normalBounds.y;
      }
      fs.writeFileSync(windowStatePath(), JSON.stringify(state));
    } catch {
      // Ignore a failed save; the next change tries again.
    }
  };

  const rememberNormalBounds = () => {
    if (win.isDestroyed() || win.isMaximized() || win.isMinimized() || win.isFullScreen()) return;
    normalBounds = win.getBounds();
  };

  const schedule = () => {
    rememberNormalBounds();
    if (timer) clearTimeout(timer);
    timer = setTimeout(write, 300);
  };

  const saveNow = () => {
    rememberNormalBounds();
    if (timer) clearTimeout(timer);
    write();
  };

  win.on("resize", schedule);
  win.on("move", schedule);
  win.on("maximize", saveNow);
  win.on("unmaximize", saveNow);
  win.on("close", saveNow);
}

function createWindow() {
  const savedState = readWindowState();
  const windowOptions = {
    width: savedState ? savedState.width : DEFAULT_WIDTH,
    height: savedState ? savedState.height : DEFAULT_HEIGHT,
    minWidth: 1024,
    minHeight: 680,
    show: false,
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
  };
  if (savedState && Number.isFinite(savedState.x) && Number.isFinite(savedState.y)) {
    windowOptions.x = savedState.x;
    windowOptions.y = savedState.y;
  }
  mainWindow = new BrowserWindow(windowOptions);
  if (savedState && savedState.isMaximized) mainWindow.maximize();
  trackWindowState(mainWindow);

  const showWindow = () => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) mainWindow.show();
  };
  mainWindow.once("ready-to-show", showWindow);
  setTimeout(showWindow, 1500);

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

function setupPermissions() {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents ? webContents.getURL() : "";
    if (!isAppUrl(url)) {
      callback(false);
      return;
    }
    if (permission === "midi" || permission === "midiSysex" || permission === "media" || permission === "clipboard-read" || permission === "fullscreen") {
      callback(true);
      return;
    }
    callback(false);
  });
}

app.whenReady().then(async () => {
  // Auto-clear stale PWA service workers and HTTP cache on launch so bundled updates
  // always load immediately (preserves localStorage, IndexedDB, Pro license, and settings).
  try {
    await session.defaultSession.clearStorageData({ storages: ["serviceworkers", "cachestorage"] });
  } catch {
    // Non-fatal; continue launching.
  }
  setupPermissions();
  registerLocalFirstProtocol();
  buildMenu();
  createWindow();
  setTimeout(() => checkForUpdates(false).catch(() => {}), 5000);
  setInterval(() => checkForUpdates(false).catch(() => {}), 30 * 60 * 1000);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// ---- Persistent MIDI folders (desktop) ----
const fsp = fs.promises;

function midiFoldersFile() {
  return path.join(app.getPath("userData"), "midi-folders.json");
}

function loadMidiFolders() {
  try {
    const parsed = JSON.parse(fs.readFileSync(midiFoldersFile(), "utf8"));
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed && parsed.folders) ? parsed.folders : [];
    return [...new Set(list.filter((p) => typeof p === "string" && p.length > 0))];
  } catch {
    return [];
  }
}

function saveMidiFolders(list) {
  fs.writeFileSync(midiFoldersFile(), JSON.stringify(list, null, 2));
}

async function scanMidiFolder(root, dir, depth, out) {
  if (depth > 24) return;
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await scanMidiFolder(root, full, depth + 1, out);
    } else if (entry.isFile() && /\.midi?$/i.test(entry.name)) {
      try {
        const st = await fsp.stat(full);
        out.push({ name: entry.name, fullPath: full, relative: path.relative(root, full), mtimeMs: st.mtimeMs, size: st.size });
      } catch {
        /* skip unreadable file */
      }
    }
  }
}

async function listMidiFoldersWithFiles() {
  const folders = loadMidiFolders();
  const out = [];
  for (const folder of folders) {
    const files = [];
    let missing = false;
    try {
      const st = await fsp.stat(folder);
      if (!st.isDirectory()) missing = true;
    } catch {
      missing = true;
    }
    if (!missing) await scanMidiFolder(folder, folder, 0, files);
    out.push({ path: folder, name: path.basename(folder) || folder, missing, files });
  }
  return out;
}

function isInsideSavedFolder(target) {
  const resolved = path.resolve(target);
  return loadMidiFolders().some((folder) => {
    const root = path.resolve(folder);
    const rel = path.relative(root, resolved);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  });
}

ipcMain.handle("glimmer-desktop:add-midi-folder", async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || undefined;
  const result = await dialog.showOpenDialog(win, {
    title: "Add MIDI folder",
    properties: ["openDirectory", "multiSelections"],
  });
  if (!result.canceled && result.filePaths.length) {
    const list = loadMidiFolders();
    for (const p of result.filePaths) if (!list.includes(p)) list.push(p);
    saveMidiFolders(list);
  }
  return listMidiFoldersWithFiles();
});

ipcMain.handle("glimmer-desktop:list-midi-folders", () => listMidiFoldersWithFiles());

ipcMain.handle("glimmer-desktop:remove-midi-folder", (_event, folderPath) => {
  if (typeof folderPath === "string") saveMidiFolders(loadMidiFolders().filter((p) => p !== folderPath));
  return listMidiFoldersWithFiles();
});

ipcMain.handle("glimmer-desktop:read-midi-file", async (_event, fullPath) => {
  if (typeof fullPath !== "string" || !/\.midi?$/i.test(fullPath)) throw new Error("Not a MIDI file");
  const real = await fsp.realpath(fullPath);
  if (!/\.midi?$/i.test(real) || !isInsideSavedFolder(real) || !isInsideSavedFolder(fullPath)) throw new Error("File is not inside a saved MIDI folder");
  const buf = await fsp.readFile(real);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
});

// ---- Default export folder (desktop) ----
function exportFolderFile() {
  return path.join(app.getPath("userData"), "export-folder.json");
}

function defaultExportFolder() {
  try {
    const videos = app.getPath("videos");
    if (videos && fs.existsSync(videos)) return videos;
  } catch {
    /* videos folder unavailable */
  }
  return app.getPath("downloads");
}

function currentExportFolder() {
  try {
    const parsed = JSON.parse(fs.readFileSync(exportFolderFile(), "utf8"));
    if (parsed && typeof parsed.path === "string" && parsed.path && fs.existsSync(parsed.path) && fs.statSync(parsed.path).isDirectory()) {
      return { path: parsed.path, isCustom: true };
    }
  } catch {
    /* use the default */
  }
  return { path: defaultExportFolder(), isCustom: false };
}

function safeExportName(fileName) {
  let name = typeof fileName === "string" ? fileName : "";
  name = path.basename(name.replace(/\\/g, "/"));
  name = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").replace(/^[.\s]+/, "").trim();
  return name || "glimmerkeys-export";
}

ipcMain.handle("glimmer-desktop:get-export-folder", () => currentExportFolder());

ipcMain.handle("glimmer-desktop:pick-export-folder", async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || undefined;
  const current = currentExportFolder();
  const result = await dialog.showOpenDialog(win, {
    title: "Choose export folder",
    defaultPath: current.path,
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const chosen = result.filePaths[0];
  fs.writeFileSync(exportFolderFile(), JSON.stringify({ path: chosen }, null, 2));
  return { path: chosen, isCustom: true };
});

ipcMain.handle("glimmer-desktop:save-export-file", async (_event, fileName, bytes) => {
  try {
    const folder = currentExportFolder().path;
    await fsp.mkdir(folder, { recursive: true });
    const safe = safeExportName(fileName);
    const ext = path.extname(safe);
    const stem = safe.slice(0, safe.length - ext.length) || "glimmerkeys-export";
    let target = path.join(folder, safe);
    for (let n = 2; fs.existsSync(target); n += 1) target = path.join(folder, `${stem} (${n})${ext}`);
    let data;
    if (bytes instanceof Uint8Array) data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    else if (bytes instanceof ArrayBuffer) data = Buffer.from(bytes);
    else if (bytes && bytes.buffer instanceof ArrayBuffer) data = Buffer.from(bytes.buffer, bytes.byteOffset || 0, bytes.byteLength);
    else throw new Error("No file data");
    const temp = path.join(folder, `.gk-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.part`);
    await fsp.writeFile(temp, data);
    // Re-check right before the rename in case another export took the name.
    while (fs.existsSync(target)) {
      const m = / \((\d+)\)/.exec(path.basename(target, ext));
      const n = m ? Number(m[1]) + 1 : 2;
      target = path.join(folder, `${stem} (${n})${ext}`);
    }
    await fsp.rename(temp, target);
    return { ok: true, filePath: target, folder, fileName: path.basename(target) };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

ipcMain.handle("glimmer-desktop:show-export-file", (_event, filePath) => {
  if (typeof filePath === "string" && filePath) shell.showItemInFolder(filePath);
});

ipcMain.handle("glimmer-desktop:open-export-folder", async (_event, folderPath) => {
  const target = typeof folderPath === "string" && folderPath ? folderPath : currentExportFolder().path;
  await shell.openPath(target);
});
