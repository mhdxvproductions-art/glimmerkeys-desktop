const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("glimmerDesktop", {
  isDesktop: true,
  addMidiFolder: () => ipcRenderer.invoke("glimmer-desktop:add-midi-folder"),
  listMidiFolders: () => ipcRenderer.invoke("glimmer-desktop:list-midi-folders"),
  removeMidiFolder: (folderPath) => ipcRenderer.invoke("glimmer-desktop:remove-midi-folder", folderPath),
  readMidiFile: (fullPath) => ipcRenderer.invoke("glimmer-desktop:read-midi-file", fullPath),
  getExportFolder: () => ipcRenderer.invoke("glimmer-desktop:get-export-folder"),
  pickExportFolder: () => ipcRenderer.invoke("glimmer-desktop:pick-export-folder"),
  saveExportFile: (fileName, bytes) => ipcRenderer.invoke("glimmer-desktop:save-export-file", fileName, bytes),
  showExportFile: (filePath) => ipcRenderer.invoke("glimmer-desktop:show-export-file", filePath),
  openExportFolder: (folderPath) => ipcRenderer.invoke("glimmer-desktop:open-export-folder", folderPath),
});

function ensureToastStyles() {
  if (document.getElementById("gk-desktop-toast-style")) return;
  const style = document.createElement("style");
  style.id = "gk-desktop-toast-style";
  style.textContent = `
    #gk-desktop-toast {
      position: fixed;
      right: 20px;
      bottom: 20px;
      z-index: 2147483647;
      display: flex;
      align-items: center;
      gap: 12px;
      max-width: min(420px, calc(100vw - 32px));
      padding: 12px 14px;
      border-radius: 14px;
      background: #070b16;
      color: #f4f7fb;
      border: 1px solid #7dffe0;
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.45);
      font-family: Inter, system-ui, sans-serif;
      font-size: 14px;
      line-height: 1.35;
    }
    #gk-desktop-toast button {
      font-family: inherit;
      cursor: pointer;
    }
    #gk-desktop-update {
      border: 0;
      border-radius: 999px;
      background: #7dffe0;
      color: #070b16;
      font-weight: 700;
      padding: 8px 12px;
      white-space: nowrap;
    }
    #gk-desktop-dismiss {
      border: 0;
      background: transparent;
      color: #7dffe0;
      font-size: 18px;
      line-height: 1;
      padding: 4px 6px;
    }
    #gk-desktop-status {
      position: fixed;
      right: 20px;
      bottom: 20px;
      z-index: 2147483647;
      padding: 10px 14px;
      border-radius: 12px;
      background: #070b16;
      color: #f4f7fb;
      border: 1px solid #7dffe0;
      font-family: Inter, system-ui, sans-serif;
      font-size: 14px;
    }
  `;
  document.documentElement.appendChild(style);
}

function showUpdateToast() {
  if (!document.body || document.getElementById("gk-desktop-toast")) return;
  ensureToastStyles();
  const toast = document.createElement("div");
  toast.id = "gk-desktop-toast";
  toast.setAttribute("role", "status");

  const text = document.createElement("span");
  text.textContent = "New GlimmerKeys update available";

  const update = document.createElement("button");
  update.id = "gk-desktop-update";
  update.type = "button";
  update.textContent = "Update & Restart";
  update.addEventListener("click", () => ipcRenderer.send("update-and-restart"));

  const dismiss = document.createElement("button");
  dismiss.id = "gk-desktop-dismiss";
  dismiss.type = "button";
  dismiss.setAttribute("aria-label", "Dismiss");
  dismiss.textContent = "×";
  dismiss.addEventListener("click", () => toast.remove());

  toast.append(text, update, dismiss);
  document.body.appendChild(toast);
}

function showStatus(message) {
  if (!document.body) return;
  ensureToastStyles();
  const existing = document.getElementById("gk-desktop-status");
  if (existing) existing.remove();
  const note = document.createElement("div");
  note.id = "gk-desktop-status";
  note.textContent = message;
  document.body.appendChild(note);
  setTimeout(() => note.remove(), 3500);
}

ipcRenderer.on("update-available", () => {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", showUpdateToast, { once: true });
  } else {
    showUpdateToast();
  }
});

ipcRenderer.on("update-status", (_event, message) => {
  if (typeof message === "string") showStatus(message);
});

window.addEventListener("DOMContentLoaded", () => {
  const retry = document.getElementById("gk-retry");
  if (retry) retry.addEventListener("click", () => ipcRenderer.send("retry-load"));
});
