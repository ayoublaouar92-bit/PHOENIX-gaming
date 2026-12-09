import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync, watchFile, unwatchFile } from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, ipcMain } from "electron";
import { requireAdmin } from "./staff";

import { isManagerTestEdition } from "./edition";

export const MANAGER_HTTP_PORT = isManagerTestEdition() ? 4940 : Number(process.env.NOXUS_MOBILE_PORT || 3940);

const REMOTE_DENIED = new Set([
  "staff:login",
  "staff:logout",
  "staff:get-current",
  "staff:setup-required",
  "staff:setup-admin",
  "backup:choose-folder",
  "backup:open-folder",
  "backup:restore",
  "cs:start-server",
  "cs:stop-server",
  "cs:install-counterstrikesharp",
  "kiosk:pairing-status",
  "kiosk:issue-pairing",
  "kiosk:revoke-pairing",
]);

type TunnelState = {
  enabled: boolean;
  pid: number | null;
  url: string | null;
};

let tunnelPid: number | null = null;
let publicUrl: string | null = null;
let tunnelError: string | null = null;
let watchingLog = false;

function stateDir() {
  const dir = path.join(app.getPath("userData"), "remote-access");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function statePath() {
  return path.join(stateDir(), "tunnel.json");
}

function logPath() {
  return path.join(stateDir(), "cloudflared.log");
}

function loadState(): TunnelState {
  try {
    const parsed = JSON.parse(readFileSync(statePath(), "utf8")) as TunnelState;
    return {
      enabled: Boolean(parsed.enabled),
      pid: Number(parsed.pid) || null,
      url: parsed.url ? String(parsed.url) : null,
    };
  } catch {
    return { enabled: false, pid: null, url: null };
  }
}

function saveState(next: TunnelState) {
  writeFileSync(statePath(), JSON.stringify(next, null, 2));
}

function findCloudflared() {
  const candidates = [
    path.join(process.env.ProgramFiles || "C:\\Program Files", "cloudflared", "cloudflared.exe"),
    path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "cloudflared", "cloudflared.exe"),
    path.join(process.env.LOCALAPPDATA || "", "cloudflared", "cloudflared.exe"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return "cloudflared";
}

function isCloudflaredRunning(pid: number | null) {
  if (!pid) return false;
  try {
    const out = execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], {
      encoding: "utf8",
      windowsHide: true,
    });
    return /cloudflared/i.test(out);
  } catch {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "EPERM";
    }
  }
}

function extractPublicUrl(text: string) {
  return text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i)?.[0] || null;
}

function killPid(pid: number | null) {
  if (!pid) return;
  try {
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
  } catch {
    try {
      process.kill(pid);
    } catch {
      /* ignore */
    }
  }
}

export function getLanUrls(port = MANAGER_HTTP_PORT) {
  const urls: string[] = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (!entry || entry.internal || entry.family !== "IPv4") continue;
      urls.push(`http://${entry.address}:${port}`);
    }
  }
  return urls;
}

export function isRemoteDeniedChannel(channel: string) {
  return REMOTE_DENIED.has(channel);
}

export function getRemoteAccessSnapshot() {
  const alive = isCloudflaredRunning(tunnelPid);
  if (!alive && publicUrl && tunnelPid) {
    publicUrl = null;
    tunnelPid = null;
  }
  return {
    running: Boolean(alive && publicUrl),
    starting: Boolean(alive && !publicUrl && !tunnelError),
    url: publicUrl,
    error: tunnelError,
    cloudflared: true,
    persistent: true,
    port: MANAGER_HTTP_PORT,
    lanUrls: getLanUrls(),
  };
}

export function stopRemoteTunnel() {
  unwatchFile(logPath());
  watchingLog = false;
  killPid(tunnelPid);
  tunnelPid = null;
  publicUrl = null;
  tunnelError = null;
  saveState({ enabled: false, pid: null, url: null });
  return getRemoteAccessSnapshot();
}

function adoptRunningTunnel(state: TunnelState) {
  if (!state.pid || !isCloudflaredRunning(state.pid)) return false;
  tunnelPid = state.pid;
  publicUrl = state.url;
  tunnelError = null;
  if (!publicUrl) watchLogForUrl(state.pid);
  return true;
}

function watchLogForUrl(pid: number) {
  if (watchingLog) return;
  watchingLog = true;
  const file = logPath();
  const check = () => {
    try {
      const found = extractPublicUrl(readFileSync(file, "utf8"));
      if (!found) return;
      publicUrl = found;
      tunnelError = null;
      saveState({ enabled: true, pid, url: found });
      unwatchFile(file);
      watchingLog = false;
    } catch {
      /* still starting */
    }
  };
  watchFile(file, { interval: 400 }, check);
  check();
}

export function startRemoteTunnel() {
  const existing = loadState();
  if (adoptRunningTunnel(existing) && publicUrl) {
    saveState({ enabled: true, pid: existing.pid, url: existing.url });
    return getRemoteAccessSnapshot();
  }

  killPid(existing.pid);
  tunnelError = null;
  publicUrl = null;
  const bin = findCloudflared();
  const file = logPath();
  writeFileSync(file, "");
  let outFd: number;
  try {
    outFd = openSync(file, "a");
  } catch (error) {
    tunnelError = String((error as Error).message || error);
    return getRemoteAccessSnapshot();
  }

  const child = spawn(
    bin,
    ["tunnel", "--url", `http://127.0.0.1:${MANAGER_HTTP_PORT}`, "--no-autoupdate"],
    {
      detached: true,
      windowsHide: true,
      stdio: ["ignore", outFd, outFd],
    },
  );

  if (!child.pid) {
    tunnelError = "Could not start Cloudflare tunnel";
    saveState({ enabled: false, pid: null, url: null });
    return getRemoteAccessSnapshot();
  }

  tunnelPid = child.pid;
  saveState({ enabled: true, pid: child.pid, url: null });
  child.unref();
  watchLogForUrl(child.pid);

  child.on("error", (error) => {
    tunnelError =
      error.message.includes("ENOENT") || error.message.includes("not found")
        ? "cloudflared is not installed."
        : String(error.message || error);
    tunnelPid = null;
    publicUrl = null;
    saveState({ enabled: false, pid: null, url: null });
  });

  return getRemoteAccessSnapshot();
}

export function resumeRemoteTunnel() {
  const state = loadState();
  if (!state.enabled) return getRemoteAccessSnapshot();
  if (adoptRunningTunnel(state) && publicUrl) return getRemoteAccessSnapshot();
  return startRemoteTunnel();
}

export function registerRemoteAccessHandlers(db: {
  prepare: (sql: string) => { get: (...params: unknown[]) => unknown };
}) {
  try {
    resumeRemoteTunnel();
  } catch (error) {
    console.error("Could not resume remote access", error);
  }

  ipcMain.handle("remote:status", () => {
    requireAdmin(db as never, "REMOTE_STATUS");
    return getRemoteAccessSnapshot();
  });
  ipcMain.handle("remote:start", () => {
    requireAdmin(db as never, "REMOTE_START");
    return startRemoteTunnel();
  });
  ipcMain.handle("remote:stop", () => {
    requireAdmin(db as never, "REMOTE_STOP");
    return stopRemoteTunnel();
  });
}
