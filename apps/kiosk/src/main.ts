import { app, BrowserWindow, dialog, ipcMain, safeStorage, screen } from "electron";
import { acceptInvitation, confirmManager, managerAddress, requestProof, setupRequest, verifyResponse } from "./connection";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

function pathToFileUrl(filePath: string) {
  return pathToFileURL(filePath).href;
}

app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
const dataDirectory = process.env.NOXUS_KIOSK_DATA_DIR?.trim();
if (dataDirectory) {
  const directory = path.resolve(dataDirectory);
  fs.mkdirSync(directory, { recursive: true });
  app.setPath("userData", directory);
}

type KioskConfig = {
  managerUrl: string;
  kioskKey: string;
  paired?: boolean;
  expectedMac: string;
  deviceName: string;
  fullscreen?: boolean;
  pollIntervalMs?: number;
  launchAtLogin?: boolean;
};

type KioskStatus = {
  ok: boolean;
  registered: boolean;
  active: boolean;
  kioskEnabled: boolean;
  device?: { id: number; name: string; status: string } | null;
  session?: {
    id: number;
    playerName: string;
    deviceName: string;
    startTime: string;
    status: string;
    elapsedMinutes: number;
    billableMinutes: number;
    currentTotal: number;
    currency: string;
    hourlyRate: number;
    isVip: boolean;
    discountPercent: number;
    plannedMinutes?: number | null;
    remainingSeconds?: number | null;
  } | null;
  announcement?: {
    id: string;
    sound: string;
    targetDeviceId?: number | null;
    createdAt?: string;
  } | null;
  unlockRequest?: {
    id: string;
    playerName: string;
    debt: number;
    limit: number;
    currency: string;
  } | null;
};

let mainWindow: BrowserWindow | null = null;
let setupWindow: BrowserWindow | null = null;
let warningWindow: BrowserWindow | null = null;
let hudWindow: BrowserWindow | null = null;
let audioWindow: BrowserWindow | null = null;
let currentConfig: KioskConfig;
let pollTimer: NodeJS.Timeout | null = null;
let quitting = false;
let sessionWasActive = false;
let lastAnnouncementId: string | null = null;

const WARNING_SECONDS = 5 * 60;
const KIOSK_SOUNDS = new Set([
  "what_do_you_want",
  "car_horn",
  "memes_warning",
  "stfu",
]);

function normalizeMac(mac: string) {
  return String(mac || "")
    .trim()
    .toUpperCase()
    .replace(/-/g, ":");
}

function validMac(mac: string) {
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac);
}

function getAvailableMacs() {
  const result = new Set<string>();
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (!entry || entry.internal || !entry.mac) continue;
      const mac = normalizeMac(entry.mac);
      if (validMac(mac) && mac !== "00:00:00:00:00:00") result.add(mac);
    }
  }
  return [...result];
}

function findConfigPath() {
  const candidates = [
    process.env.NOXUS_KIOSK_CONFIG,
    path.join(app.getPath("userData"), "station.json"),
    path.join(process.cwd(), "config.json"),
    path.join(__dirname, "..", "config.json"),
    path.join(__dirname, "config.json"),
    path.join(path.dirname(app.getPath("exe")), "..", "config.json"),
    path.join(path.dirname(app.getPath("exe")), "config.json"),
    path.join(path.dirname(app.getPath("exe")), "..", "app", "config.json"),
  ].filter(Boolean) as string[];

  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error("KIOSK_CONFIG_NOT_FOUND");
  return found;
}

function readConfig(): KioskConfig {
  const configText = fs
    .readFileSync(findConfigPath(), "utf8")
    .replace(/^\uFEFF/, "");
  const raw = JSON.parse(configText);
  const managerUrl = String(raw.managerUrl || "")
    .trim()
    .replace(/\/$/, "");
  const paired = typeof raw.encryptedKey === "string";
  const kioskKey = paired
    ? safeStorage.decryptString(Buffer.from(raw.encryptedKey, "base64"))
    : String(raw.kioskKey || "").trim();
  const expectedMac = normalizeMac(raw.expectedMac || "");
  const deviceName = String(raw.deviceName || "Kiosk").trim();

  if (!managerUrl) throw new Error("MANAGER_URL_MISSING");
  if (!kioskKey) throw new Error("KIOSK_KEY_MISSING");
  if (!validMac(expectedMac)) throw new Error("EXPECTED_MAC_INVALID");

  return {
    managerUrl,
    kioskKey,
    paired,
    expectedMac,
    deviceName,
    fullscreen: raw.fullscreen !== false,
    pollIntervalMs: Math.max(2000, Number(raw.pollIntervalMs) || 3000),
    launchAtLogin: raw.launchAtLogin === true,
  };
}

function resolveMac() {
  const availableMacs = getAvailableMacs();
  if (!availableMacs.includes(currentConfig.expectedMac)) {
    throw new Error(
      `MAC_MISMATCH:${currentConfig.expectedMac}:${availableMacs.join(",")}`,
    );
  }
  return currentConfig.expectedMac;
}

async function requestJson(url: string, init: RequestInit = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const target = new URL(url);
    const method = init.method || "GET";
    const proof = currentConfig.paired ? requestProof(currentConfig.kioskKey, resolveMac(), method, target.pathname + target.search, String(init.body || "")) : null;
    const headers = new Headers(init.headers);
    headers.set("content-type", "application/json");
    if (proof) {
      headers.set("x-noxus-time", proof.time);
      headers.set("x-noxus-nonce", proof.nonce);
      headers.set("x-noxus-signature", proof.signature);
    } else {
      headers.set("x-noxus-key", currentConfig.kioskKey);
    }
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      redirect: "error",
      headers,
    });
    const body = await response.text();
    if (proof) verifyResponse(currentConfig.kioskKey, proof.nonce, response.status, body, response.headers.get("x-noxus-response-signature"));
    const json = body ? JSON.parse(body) : {};
    if (!response.ok || json.ok === false) {
      if (json.error === "DEBT_LIMIT_EXCEEDED") {
        throw new Error(
          `DEBT_LIMIT_EXCEEDED:${JSON.stringify({
            debt: json.debt,
            limit: json.limit,
            name: json.name,
            currency: json.currency || "DA",
          })}`,
        );
      }
      throw new Error(json.error || `HTTP_${response.status}`);
    }
    return json;
  } finally {
    clearTimeout(timeout);
  }
}

async function getStatus(): Promise<KioskStatus> {
  const mac = resolveMac();
  return requestJson(
    `${currentConfig.managerUrl}/api/kiosk/status?mac=${encodeURIComponent(mac)}`,
    { method: "GET" },
  );
}

async function startSession(username: string) {
  const mac = resolveMac();
  if (!username.trim()) throw new Error("USERNAME_REQUIRED");
  return requestJson(`${currentConfig.managerUrl}/api/kiosk/start`, {
    method: "POST",
    body: JSON.stringify({ mac, username: username.trim() }),
  });
}

async function requestUnlock(username: string) {
  const mac = resolveMac();
  if (!username.trim()) throw new Error("USERNAME_REQUIRED");
  return requestJson(`${currentConfig.managerUrl}/api/kiosk/unlock-request`, {
    method: "POST",
    body: JSON.stringify({ mac, username: username.trim() }),
  });
}

async function endSession() {
  const mac = resolveMac();
  return requestJson(`${currentConfig.managerUrl}/api/kiosk/end`, {
    method: "POST",
    body: JSON.stringify({ mac }),
  });
}

function showKioskScreen() {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  win.setAlwaysOnTop(Boolean(currentConfig.fullscreen), "screen-saver");
  win.setKiosk(Boolean(currentConfig.fullscreen));
  if (!win.isVisible()) win.show();
  win.focus();
}

function unlockDesktop() {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  win.setKiosk(false);
  win.setAlwaysOnTop(false);
  win.hide();
}

function hideWarningToast() {
  if (!warningWindow || warningWindow.isDestroyed()) return;
  warningWindow.hide();
}

function hideSessionHud() {
  if (!hudWindow || hudWindow.isDestroyed()) return;
  hudWindow.hide();
}

function ensureAudioWindow() {
  if (audioWindow && !audioWindow.isDestroyed()) return audioWindow;
  // Keep a tiny off-screen window (not fully hidden) so Chromium allows audio.
  audioWindow = new BrowserWindow({
    width: 64,
    height: 64,
    x: -20000,
    y: -20000,
    show: true,
    frame: false,
    transparent: true,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    backgroundColor: "#00000000",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
      preload: path.join(__dirname, "preload.js"),
      backgroundThrottling: false,
    },
  });
  audioWindow.setIgnoreMouseEvents(true);
  audioWindow.setMenuBarVisibility(false);
  const win = audioWindow;
  win.webContents.on("did-finish-load", () => {
    try { connectKioskVoice(win); } catch { /* Status polling reports adapter errors. */ }
  });
  win.loadFile(path.join(__dirname, "audio.html"));
  return win;
}

function voiceWsUrl() {
  const base = new URL(currentConfig.managerUrl);
  base.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  base.pathname = "/api/kiosk/voice";
  const mac = resolveMac();
  base.search = `?mac=${encodeURIComponent(mac)}`;
  if (currentConfig.paired) {
    const proof = requestProof(currentConfig.kioskKey, mac, "GET", base.pathname + base.search);
    for (const [name, value] of Object.entries(proof)) base.searchParams.set(name, value);
  } else {
    base.searchParams.set("key", currentConfig.kioskKey);
  }
  return base.toString();
}

function connectKioskVoice(win: BrowserWindow) {
  try {
    const url = voiceWsUrl();
    void win.webContents.executeJavaScript(
      `window.connectKioskVoice && window.connectKioskVoice(${JSON.stringify(url)})`,
    );
  } catch {
    /* ignore until config is ready */
  }
}

function resolveSoundPath(sound: string) {
  const candidates = [
    path.join(__dirname, "sounds", `${sound}.mp3`),
    path.join(__dirname, "..", "sounds", `${sound}.mp3`),
    path.join(process.cwd(), "dist", "sounds", `${sound}.mp3`),
    path.join(process.cwd(), "sounds", `${sound}.mp3`),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

function playSoundInWindow(soundPath: string) {
  const win = ensureAudioWindow();
  const url = pathToFileUrl(soundPath);
  const run = () => {
    void win.webContents.executeJavaScript(
      `window.playSound && window.playSound(${JSON.stringify(url)})`,
    ).then((played) => {
      if (!played) console.warn("Kiosk announcement could not play:", path.basename(soundPath));
    }).catch((error) => console.warn("Kiosk audio window failed:", error));
  };
  if (win.webContents.isLoadingMainFrame()) {
    win.webContents.once("did-finish-load", run);
  } else {
    run();
  }
}

function playAnnouncement(
  announcement: NonNullable<KioskStatus["announcement"]>,
) {
  const id = String(announcement.id || "").trim();
  const sound = String(announcement.sound || "").trim();
  if (!id || !sound || !KIOSK_SOUNDS.has(sound)) return;
  if (id === lastAnnouncementId) return;

  // On first sight of an already-old announcement (kiosk just started), remember it
  // without playing so we only play newly sent announcements.
  if (announcement.createdAt && lastAnnouncementId === null) {
    const age = Date.now() - new Date(announcement.createdAt).getTime();
    if (Number.isFinite(age) && age > 15_000) {
      lastAnnouncementId = id;
      return;
    }
  }

  const soundPath = resolveSoundPath(sound);
  if (!soundPath) return;

  lastAnnouncementId = id;
  playSoundInWindow(soundPath);
}

function formatElapsed(startTime: string) {
  const seconds = Math.max(
    0,
    Math.floor((Date.now() - new Date(startTime).getTime()) / 1000),
  );
  const h = String(Math.floor(seconds / 3600)).padStart(2, "0");
  const m = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0");
  const s = String(seconds % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function formatLeft(totalSeconds: number | null | undefined) {
  if (totalSeconds == null || !Number.isFinite(totalSeconds)) return "--";
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const m = String(Math.floor(seconds / 60)).padStart(2, "0");
  const s = String(seconds % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function showSessionHud(session: NonNullable<KioskStatus["session"]>) {
  const display = screen.getPrimaryDisplay();
  const width = 430;
  const height = 58;
  const margin = 16;
  const x = display.workArea.x + Math.round((display.workArea.width - width) / 2);
  const y = display.workArea.y + display.workArea.height - height - margin;

  if (!hudWindow || hudWindow.isDestroyed()) {
    hudWindow = new BrowserWindow({
      width,
      height,
      x,
      y,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: false,
      focusable: true,
      hasShadow: false,
      show: false,
      backgroundColor: "#00000000",
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: false,
      },
    });
    hudWindow.setVisibleOnAllWorkspaces(false);
    hudWindow.loadFile(path.join(__dirname, "hud.html"));
  } else {
    hudWindow.setBounds({ x, y, width, height });
  }

  if (!hudWindow.isVisible()) hudWindow.showInactive();
  const payload = JSON.stringify({
    elapsed: formatElapsed(session.startTime),
    remaining: formatLeft(session.remainingSeconds),
    cost: `${Number(session.currentTotal || 0).toFixed(2)} ${session.currency || "DA"}`,
  });
  void hudWindow.webContents.executeJavaScript(
    `window.setHud && window.setHud(${payload})`,
  );
}

function showWarningToast(remainingSeconds: number) {
  const display = screen.getPrimaryDisplay();
  const width = 260;
  const height = 52;
  const margin = 18;
  const x = display.workArea.x + Math.round((display.workArea.width - width) / 2);
  const y = display.workArea.y + margin;

  if (!warningWindow || warningWindow.isDestroyed()) {
    warningWindow = new BrowserWindow({
      width,
      height,
      x,
      y,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: false,
      hasShadow: false,
      show: false,
      backgroundColor: "#00000000",
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: false,
      },
    });
    warningWindow.setAlwaysOnTop(true, "screen-saver");
    warningWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    warningWindow.setIgnoreMouseEvents(true);
    warningWindow.loadFile(path.join(__dirname, "warning.html"));
  } else {
    warningWindow.setBounds({ x, y, width, height });
  }

  if (!warningWindow.isVisible()) warningWindow.showInactive();
  void warningWindow.webContents.executeJavaScript(
    `window.setRemaining && window.setRemaining(${Math.max(0, Math.floor(remainingSeconds))})`,
  );
}

async function refreshStatus() {
  try {
    const status = await getStatus();
    sessionWasActive = Boolean(status.active);
    const remaining = Number(status.session?.remainingSeconds);
    const warning =
      status.active &&
      Number.isFinite(remaining) &&
      remaining > 0 &&
      remaining <= WARNING_SECONDS;

    if (status.announcement) playAnnouncement(status.announcement);

    if (!status.kioskEnabled) {
      unlockDesktop();
      hideSessionHud();
      hideWarningToast();
    } else if (status.active && status.session) {
      unlockDesktop();
      showSessionHud(status.session);
      if (warning) showWarningToast(remaining);
      else hideWarningToast();
    } else {
      hideSessionHud();
      hideWarningToast();
      showKioskScreen();
    }

    return {
      ...status,
      online: true,
      mac: currentConfig.expectedMac,
      warningSeconds: warning ? remaining : null,
    };
  } catch (error: unknown) {
    hideWarningToast();
    hideSessionHud();
    return {
      ok: false,
      online: false,
      active: sessionWasActive,
      registered: false,
      mac: currentConfig.expectedMac,
      error: error instanceof Error ? error.message : String(error),
      warningSeconds: null,
    };
  }
}

function blockEscapeShortcuts(win: BrowserWindow) {
  win.webContents.on("before-input-event", (event, input) => {
    const key = input.key.toLowerCase();
    const blocked =
      key === "f11" ||
      key === "f12" ||
      (input.alt && key === "f4") ||
      (input.control && key === "r") ||
      (input.control && input.shift && ["i", "j", "c"].includes(key));
    if (blocked) event.preventDefault();
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 700,
    minWidth: 900,
    minHeight: 560,
    fullscreen: Boolean(currentConfig.fullscreen),
    frame: !currentConfig.fullscreen,
    alwaysOnTop: Boolean(currentConfig.fullscreen),
    kiosk: Boolean(currentConfig.fullscreen),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
    },
  });

  blockEscapeShortcuts(mainWindow);
  mainWindow.loadFile(path.join(__dirname, "ui.html"));
  mainWindow.once("ready-to-show", () => void refreshStatus());
  mainWindow.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      showKioskScreen();
    }
  });
}

ipcMain.handle("kiosk:info", async () => ({
  ...(await refreshStatus()),
  deviceName: currentConfig.deviceName,
  managerUrl: currentConfig.managerUrl,
  expectedMac: currentConfig.expectedMac,
  availableMacs: getAvailableMacs(),
}));

ipcMain.handle("kiosk:start", async (_event, username: string) => {
  const result = await startSession(username);
  sessionWasActive = true;
  await refreshStatus();
  return result;
});

ipcMain.handle("kiosk:request-unlock", async (_event, username: string) => {
  const result = await requestUnlock(username);
  if (result?.started) {
    sessionWasActive = true;
    await refreshStatus();
  }
  return result;
});

ipcMain.handle("kiosk:end", async () => {
  const result = await endSession();
  sessionWasActive = false;
  await refreshStatus();
  return result;
});

function openSetup() {
  if (setupWindow && !setupWindow.isDestroyed()) { setupWindow.focus(); return; }
  const win = new BrowserWindow({
    width: 760, height: 620, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, devTools: false },
  });
  setupWindow = win;
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.on("closed", () => { setupWindow = null; if (!mainWindow) app.quit(); });
  void win.loadFile(path.join(__dirname, "setup.html"));
}

function checkSetupSender(event: Electron.IpcMainInvokeEvent) {
  if (!setupWindow || event.sender !== setupWindow.webContents ||
      event.senderFrame?.url !== pathToFileUrl(path.join(__dirname, "setup.html"))) throw new Error("Setup window required.");
}

function startPlayerWindow() {
  createWindow();
  ensureAudioWindow();
  pollTimer = setInterval(() => void refreshStatus(), currentConfig.pollIntervalMs);
}

ipcMain.handle("kiosk:voice-url", (event) => {
  if (!audioWindow || event.sender !== audioWindow.webContents) throw new Error("Audio window required.");
  return voiceWsUrl();
});

ipcMain.handle("kiosk:setup-info", (event) => {
  checkSetupSender(event);
  return { macs: getAvailableMacs(), managerUrl: currentConfig?.managerUrl || "", paired: Boolean(currentConfig?.paired),
    mac: currentConfig?.expectedMac, launchAtLogin: app.isPackaged ? app.getLoginItemSettings({ name: "Noxus Kiosk" }).openAtLogin : currentConfig?.launchAtLogin === true, packaged: app.isPackaged };
});

ipcMain.handle("kiosk:setup-test", async (event, address: string) => {
  checkSetupSender(event);
  const origin = managerAddress(address);
  const result = await setupRequest(origin + "/api/kiosk/ping");
  if (result.name !== "noxus-kiosk-server") throw new Error("The address does not point to Noxus Manager.");
  if (currentConfig?.paired) await confirmManager(origin, currentConfig.expectedMac, currentConfig.kioskKey);
  return true;
});

ipcMain.handle("kiosk:setup-save", async (event, input: { address: string; mac: string; code?: string; launchAtLogin?: boolean }) => {
  checkSetupSender(event);
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows could not encrypt this station's credential.");
  const origin = managerAddress(input.address);
  const mac = normalizeMac(input.mac);
  if (!getAvailableMacs().includes(mac)) throw new Error("Select a network adapter on this PC.");
  const settings: KioskConfig = currentConfig?.paired && !input.code
    ? { ...currentConfig, managerUrl: origin }
    : await acceptInvitation(origin, mac, String(input.code || "").trim()).then(({ secret, name }) => ({
        managerUrl: origin, expectedMac: mac, kioskKey: secret, deviceName: name, paired: true,
        fullscreen: true, pollIntervalMs: 3000,
      }));
  await confirmManager(origin, settings.expectedMac, settings.kioskKey);
  settings.launchAtLogin = app.isPackaged && input.launchAtLogin === true;
  const config = path.join(app.getPath("userData"), "station.json");
  fs.mkdirSync(path.dirname(config), { recursive: true });
  const { kioskKey, ...publicSettings } = settings;
  fs.writeFileSync(config + ".tmp", JSON.stringify({
    ...publicSettings, encryptedKey: safeStorage.encryptString(kioskKey).toString("base64"),
  }, null, 2), { mode: 0o600 });
  fs.renameSync(config + ".tmp", config);
  currentConfig = settings;
  if (app.isPackaged && !dataDirectory) app.setLoginItemSettings({ name: "Noxus Kiosk", openAtLogin: settings.launchAtLogin });
  startPlayerWindow();
  setupWindow?.close();
});

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.whenReady().then(() => {
    dialog.showErrorBox(
      "Noxus Kiosk",
      "Another Noxus Kiosk is already running on this PC.\nClose it first, then start again.",
    );
    app.quit();
  });
} else {
  app.on("second-instance", () => { if (setupWindow) setupWindow.focus(); else showKioskScreen(); });
  app.whenReady().then(() => {
    try {
      currentConfig = readConfig();
    } catch {
      openSetup();
      return;
    }
    if (process.argv.includes("--configure")) openSetup();
    else startPlayerWindow();
  });
}

app.on("before-quit", () => {
  quitting = true;
  if (pollTimer) clearInterval(pollTimer);
  hideWarningToast();
  hideSessionHud();
  if (warningWindow && !warningWindow.isDestroyed()) warningWindow.destroy();
  if (hudWindow && !hudWindow.isDestroyed()) hudWindow.destroy();
  if (audioWindow && !audioWindow.isDestroyed()) audioWindow.destroy();
});

app.on("window-all-closed", () => {});

