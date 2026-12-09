import { ipcMain } from "electron";
import { audit, requireStaff } from "./staff";
import { getSetting, setSetting } from "./settings";
import { startLiveKioskVoice, sendLiveKioskVoice, stopLiveKioskVoice } from "./kioskVoice";
import {
  listKioskUnlockRequests,
  approveKioskUnlockRequest,
  dismissKioskUnlockRequest,
} from "./kioskUnlock";

const KIOSK_MODE_KEY = "kioskModeEnabled";
const KIOSK_ANNOUNCEMENT_KEY = "kioskAnnouncement";
const KIOSK_SOUNDS = new Set(["what_do_you_want", "car_horn", "memes_warning", "stfu"]);

export function getKioskAnnouncement(db: any) {
  try { return JSON.parse(getSetting(db, KIOSK_ANNOUNCEMENT_KEY) || "null"); } catch { return null; }
}

function registerHandler(channel: string, handler: Parameters<typeof ipcMain.handle>[1]) {
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, handler);
}

export function getKioskMode(db: any) {
  return getSetting(db, KIOSK_MODE_KEY) !== "off";
}

export function getDeviceKioskMode(db: any, deviceId: number) {
  const device = db
    .prepare("SELECT kioskEnabled FROM devices WHERE id = ? AND status <> 'Deleted'")
    .get(deviceId) as { kioskEnabled?: number } | undefined;
  return Boolean(device && Number(device.kioskEnabled ?? 1) !== 0);
}

export function registerKioskControlHandlers(db: any) {
  registerHandler("kiosk:get-mode", () => ({ enabled: getKioskMode(db) }));

  registerHandler("kiosk:announce", (_event, data: { sound?: string; targetDeviceId?: number | null } = {}) => {
    const staffUserId = requireStaff(db, "KIOSK_ANNOUNCEMENT");
    const sound = String(data.sound || "");
    if (!KIOSK_SOUNDS.has(sound)) throw new Error("Unsupported kiosk sound");
    const raw = data.targetDeviceId;
    const targetDeviceId = raw == null ? null : Number(raw);
    if (targetDeviceId && !db.prepare("SELECT id FROM devices WHERE id = ? AND status <> 'Deleted'").get(targetDeviceId)) throw new Error("Device not found");
    const announcement = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, sound, targetDeviceId, createdAt: new Date().toISOString() };
    setSetting(db, KIOSK_ANNOUNCEMENT_KEY, JSON.stringify(announcement));
    audit(db, { action: "KIOSK_ANNOUNCEMENT", entity: "kiosk_announcement", entityId: targetDeviceId || null, details: JSON.stringify({ sound, targetDeviceId, staffUserId }) });
    return announcement;
  });

  registerHandler("kiosk:voice-start", (_event, data: { targetDeviceId?: number | null } = {}) => {
    requireStaff(db, "KIOSK_VOICE");
    const raw = data.targetDeviceId;
    const targetDeviceId = raw == null ? null : Number(raw);
    if (targetDeviceId && !db.prepare("SELECT id FROM devices WHERE id = ? AND status <> 'Deleted'").get(targetDeviceId)) {
      throw new Error("Device not found");
    }
    return startLiveKioskVoice(targetDeviceId);
  });

  registerHandler("kiosk:voice-chunk", (_event, data: { pcm?: string; sampleRate?: number; targetDeviceId?: number | null } = {}) => {
    return sendLiveKioskVoice(String(data.pcm || ""), Number(data.sampleRate || 16000), data.targetDeviceId);
  });

  registerHandler("kiosk:voice-stop", () => {
    requireStaff(db, "KIOSK_VOICE");
    return stopLiveKioskVoice();
  });

  registerHandler("kiosk:list-unlock-requests", () => listKioskUnlockRequests(db));

  registerHandler("kiosk:approve-unlock", (_event, data: { id?: string } = {}) => {
    requireStaff(db, "KIOSK_UNLOCK");
    return approveKioskUnlockRequest(db, String(data.id || ""));
  });

  registerHandler("kiosk:dismiss-unlock", (_event, data: { id?: string } = {}) => {
    requireStaff(db, "KIOSK_UNLOCK");
    return dismissKioskUnlockRequest(db, String(data.id || ""));
  });

  registerHandler(
    "kiosk:set-mode",
    (_event, data: { enabled?: boolean; force?: boolean } = {}) => {
      const staffUserId = requireStaff(db, "KIOSK_MODE_CHANGE");
      const enabled = Boolean(data.enabled);
      const force = Boolean(data.force);

      const activeSessions = Number(
        (
          db
            .prepare(
              `SELECT COUNT(*) AS total FROM sessions WHERE status IN ('Running', 'Paused')`,
            )
            .get() as { total: number }
        ).total,
      );

      if (!enabled && activeSessions > 0 && !force) {
        throw new Error(`KIOSK_ACTIVE_SESSIONS:${activeSessions}`);
      }

      setSetting(db, KIOSK_MODE_KEY, enabled ? "on" : "off");
      audit(db, {
        action: enabled ? "KIOSK_MODE_ENABLED" : "KIOSK_MODE_DISABLED",
        entity: "kiosk_mode",
        details: JSON.stringify({
          enabled,
          force,
          activeSessions,
          staffUserId,
        }),
      });

      return { enabled, activeSessions };
    },
  );

  registerHandler(
    "kiosk:set-device-mode",
    (_event, data: { deviceId?: number; enabled?: boolean; force?: boolean } = {}) => {
      const staffUserId = requireStaff(db, "KIOSK_DEVICE_MODE_CHANGE");
      const deviceId = Number(data.deviceId);
      if (!deviceId) throw new Error("Device is required");

      const device = db
        .prepare("SELECT id, name, status FROM devices WHERE id = ? AND status <> 'Deleted'")
        .get(deviceId) as { id: number; name: string; status: string } | undefined;
      if (!device) throw new Error("Device not found");

      const enabled = Boolean(data.enabled);
      const force = Boolean(data.force);
      const activeSession = db
        .prepare("SELECT id FROM sessions WHERE deviceId = ? AND status IN ('Running', 'Paused') LIMIT 1")
        .get(deviceId) as { id: number } | undefined;
      if (!enabled && activeSession && !force) {
        throw new Error("KIOSK_DEVICE_ACTIVE_SESSION");
      }

      db.prepare("UPDATE devices SET kioskEnabled = ? WHERE id = ?").run(enabled ? 1 : 0, deviceId);
      audit(db, {
        action: enabled ? "KIOSK_DEVICE_ENABLED" : "KIOSK_DEVICE_DISABLED",
        entity: "devices",
        entityId: deviceId,
        details: JSON.stringify({ enabled, force, activeSessionId: activeSession?.id ?? null, staffUserId }),
      });
      return { deviceId, enabled, activeSessionId: activeSession?.id ?? null };
    },
  );
}

