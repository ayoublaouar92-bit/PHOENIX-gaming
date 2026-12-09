import { getAllSettings, getSetting, setSetting } from "./settings";
import { registerStartSessionByMacUsername } from "./kioskStart";

export type KioskUnlockRequest = {
  id: string;
  mac: string;
  deviceId: number;
  deviceName: string;
  playerId: number;
  playerName: string;
  username: string;
  debt: number;
  limit: number;
  currency: string;
  createdAt: string;
};

const KEY = "kioskUnlockRequests";
const MAX_AGE_MS = 15 * 60 * 1000;

function normalizeMac(mac: string) {
  return String(mac || "")
    .trim()
    .toUpperCase()
    .replace(/-/g, ":");
}

function readAll(db: any): KioskUnlockRequest[] {
  try {
    const raw = JSON.parse(getSetting(db, KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeAll(db: any, rows: KioskUnlockRequest[]) {
  const now = Date.now();
  const fresh = rows.filter((row) => now - new Date(row.createdAt).getTime() < MAX_AGE_MS);
  setSetting(db, KEY, JSON.stringify(fresh));
  return fresh;
}

function loadFresh(db: any) {
  return writeAll(db, readAll(db));
}

export function listKioskUnlockRequests(db: any) {
  return loadFresh(db);
}

export function getDeviceUnlockRequest(db: any, deviceId: number | null) {
  if (!deviceId) return null;
  return loadFresh(db).find((row) => row.deviceId === deviceId) || null;
}

export function createKioskUnlockRequest(db: any, payload: { mac: string; username: string }) {
  const mac = normalizeMac(payload.mac);
  const username = String(payload.username || "").trim().replace(/^@/, "");
  if (!mac) throw new Error("MAC is required");
  if (!username) throw new Error("Username is required");

  const device = db
    .prepare(
      `SELECT id, name, status FROM devices
       WHERE REPLACE(UPPER(mac), '-', ':') = ? AND status <> 'Deleted' LIMIT 1`,
    )
    .get(mac) as { id: number; name: string; status: string } | undefined;
  if (!device) throw new Error("Device not found by MAC");
  if (device.status === "Busy") throw new Error("Device is already busy");

  const player = db
    .prepare(
      `SELECT id, name, username, debtBalance FROM players
       WHERE LOWER(username) = LOWER(?) AND deletedAt IS NULL LIMIT 1`,
    )
    .get(username) as { id: number; name: string; username: string; debtBalance?: number } | undefined;
  if (!player) throw new Error("Player not found");

  const settings = getAllSettings(db);
  const debt = Math.max(0, Number(player.debtBalance || 0));
  const limit = Math.max(0, Number(settings.debtLimit || 0));
  if (!(limit > 0) || debt + 0.001 < limit) {
    return {
      started: true,
      ...registerStartSessionByMacUsername(db, { mac, username }),
    };
  }

  const request: KioskUnlockRequest = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    mac,
    deviceId: device.id,
    deviceName: device.name,
    playerId: player.id,
    playerName: player.name,
    username: player.username || username,
    debt,
    limit,
    currency: settings.currency || "DA",
    createdAt: new Date().toISOString(),
  };

  const others = loadFresh(db).filter((row) => row.deviceId !== device.id);
  writeAll(db, [request, ...others].slice(0, 20));
  return { started: false, request };
}

export function approveKioskUnlockRequest(db: any, id: string) {
  const requestId = String(id || "").trim();
  const rows = loadFresh(db);
  const request = rows.find((row) => row.id === requestId);
  if (!request) throw new Error("Unlock request not found");
  const result = registerStartSessionByMacUsername(db, {
    mac: request.mac,
    username: request.username,
    allowOverLimit: true,
  });
  writeAll(db, rows.filter((row) => row.id !== requestId && row.deviceId !== request.deviceId));
  return result;
}

export function dismissKioskUnlockRequest(db: any, id: string) {
  const requestId = String(id || "").trim();
  const rows = loadFresh(db);
  writeAll(db, rows.filter((row) => row.id !== requestId));
  return { ok: true };
}
