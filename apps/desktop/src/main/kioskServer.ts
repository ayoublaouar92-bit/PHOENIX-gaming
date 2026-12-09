import { app, ipcMain } from "electron";
import { requireAdmin } from "./staff";
import { getLanUrls } from "./remoteAccess";
import { createKioskPairing, safeMatch } from "./kioskPairing";
import { isManagerTestEdition } from "./edition";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { registerStartSessionByMacUsername } from "./kioskStart";
import { endKioskSessionByDevice, getKioskSessionPreview } from "./finance";
import { getDeviceKioskMode, getKioskMode, getKioskAnnouncement } from "./kioskControl";
import { attachKioskVoice, disconnectKioskVoiceStation } from "./kioskVoice";
import { createKioskUnlockRequest, getDeviceUnlockRequest } from "./kioskUnlock";

function readBody(req: http.IncomingMessage) {
  return new Promise<string>((resolve, reject) => {
    let data = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      if (data.length > 64 * 1024) return;
      data += chunk;
      if (data.length > 64 * 1024) reject(new Error("Request too large"));
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

const responseSignatures = new WeakMap<http.ServerResponse, (status: number, payload: string) => string | undefined>();

function send(res: http.ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body ?? {});
  const signature = responseSignatures.get(res)?.(status, payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type,x-noxus-key",
    ...(signature && { "x-noxus-response-signature": signature }),
  });
  res.end(payload);
}

function normalizeMac(mac: string) {
  return String(mac || "")
    .trim()
    .toUpperCase()
    .replace(/-/g, ":");
}

function validMac(mac: string) {
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac);
}

function loadServerKey() {
  const envKey = String(process.env.NOXUS_KIOSK_KEY || "").trim();
  if (envKey && envKey !== "CHANGE_ME") return envKey;

  const keyPath = path.join(app.getPath("userData"), "kiosk-server-key.txt");
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });

  if (fs.existsSync(keyPath)) {
    const storedKey = fs.readFileSync(keyPath, "utf8").trim();
    if (storedKey) return storedKey;
  }

  const generatedKey = randomBytes(36).toString("base64url");
  fs.writeFileSync(keyPath, `${generatedKey}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  console.log(`Kiosk server key created at ${keyPath}`);
  return generatedKey;
}

function loadDeviceStatus(db: any, mac: string) {
  const device = db
    .prepare(
      `SELECT id, name, type, ip, mac, status, kioskEnabled
       FROM devices
       WHERE REPLACE(UPPER(mac), '-', ':') = ?
         AND status <> 'Deleted'
       LIMIT 1`,
    )
    .get(mac) as
    | {
        id: number;
        name: string;
        type: string;
        ip: string | null;
        mac: string | null;
        status: string;
        kioskEnabled?: number;
      }
    | undefined;

  if (!device)
    return { registered: false, active: false, device: null, session: null };

  const session = db
    .prepare(
      `SELECT id, playerId, customerName, startTime, status
       FROM sessions
       WHERE deviceId = ? AND status IN ('Running', 'Paused')
       ORDER BY id DESC
       LIMIT 1`,
    )
    .get(device.id) as
    | {
        id: number;
        playerId: number | null;
        customerName: string;
        startTime: string;
        status: string;
      }
    | undefined;

  return {
    registered: true,
    active: Boolean(session),
    deviceKioskEnabled: getDeviceKioskMode(db, device.id),
    device,
    session: session ? getKioskSessionPreview(db, session.id) : null,
  };
}

export function startKioskServer(db: any, host = "0.0.0.0") {
  const port = isManagerTestEdition() ? 4939 : Number(process.env.NOXUS_KIOSK_PORT || 3939);
  const key = loadServerKey();
  const pairing = createKioskPairing(db);
  ipcMain.handle("kiosk:pairing-status", () => {
    requireAdmin(db, "KIOSK_PAIRING_STATUS");
    return { urls: getLanUrls(port), stations: pairing.list() };
  });
  ipcMain.handle("kiosk:issue-pairing", (_event, id: number) => {
    requireAdmin(db, "KIOSK_PAIRING_ISSUED");
    return pairing.issue(id);
  });
  ipcMain.handle("kiosk:revoke-pairing", (_event, id: number) => {
    requireAdmin(db, "KIOSK_PAIRING_REVOKED");
    pairing.revoke(id);
    disconnectKioskVoiceStation(id);
  });

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "POST,GET,OPTIONS",
          "access-control-allow-headers": "content-type,x-noxus-key",
        });
        res.end();
        return;
      }

      const requestUrl = new URL(req.url || "/", "http://localhost");

      if (requestUrl.pathname === "/api/kiosk/ping" && req.method === "GET") {
        send(res, 200, {
          ok: true,
          name: "noxus-kiosk-server",
          version: 2,
          time: new Date().toISOString(),
        });
        return;
      }

      const rawBody = req.method === "POST" ? await readBody(req) : "";
      const body = rawBody ? JSON.parse(rawBody) : {};
      if (requestUrl.pathname === "/api/kiosk/pair" && req.method === "POST") {
        const result = pairing.redeem(normalizeMac(body.mac), String(body.nonce ?? ""), String(body.proof ?? ""));
        send(res, result ? 200 : 403, result ? { ok: true, ...result } : { ok: false, error: "PAIRING_CODE_INVALID_OR_EXPIRED" });
        return;
      }
      if (requestUrl.pathname === "/api/kiosk/identity" && req.method === "GET") {
        const proof = pairing.identify(normalizeMac(requestUrl.searchParams.get("mac") || ""), requestUrl.searchParams.get("nonce") || "");
        send(res, proof ? 200 : 403, proof ? { ok: true, proof } : { ok: false, error: "STATION_NOT_PAIRED" });
        return;
      }

      const incomingKey = String(req.headers["x-noxus-key"] || "");
      const requestMac = normalizeMac(req.method === "GET" ? requestUrl.searchParams.get("mac") || "" : body.mac);
      const signed = () => pairing.authorize(requestMac, String(req.headers["x-noxus-time"] || ""),
        String(req.headers["x-noxus-nonce"] || ""), String(req.headers["x-noxus-signature"] || ""),
        req.method || "", requestUrl.pathname + requestUrl.search, rawBody);
      const legacyAuthorized = Boolean(key) && safeMatch(incomingKey, key);
      const usedPairing = !legacyAuthorized && signed();
      if (!legacyAuthorized && !usedPairing) {
        send(res, 401, { ok: false, error: "UNAUTHORIZED" });
        return;
      }
      if (usedPairing) {
        const nonce = String(req.headers["x-noxus-nonce"]);
        responseSignatures.set(res, (status, payload) => pairing.signResponse(requestMac, nonce, status, payload));
      }

      if (requestUrl.pathname === "/api/kiosk/status" && req.method === "GET") {
        const mac = normalizeMac(requestUrl.searchParams.get("mac") || "");
        if (!validMac(mac)) {
          send(res, 400, { ok: false, error: "INVALID_MAC" });
          return;
        }

        const status = loadDeviceStatus(db, mac);
        const globalKioskEnabled = getKioskMode(db);
        const storedAnnouncement = getKioskAnnouncement(db);
        const announcement = storedAnnouncement && (!storedAnnouncement.targetDeviceId || storedAnnouncement.targetDeviceId === status.device?.id) ? storedAnnouncement : null;
        send(res, 200, {
          ok: true,
          mac,
          globalKioskEnabled,
          ...status,
          announcement,
          unlockRequest: getDeviceUnlockRequest(db, status.device?.id ?? null),
          kioskEnabled: globalKioskEnabled && Boolean(status.deviceKioskEnabled),
        });
        return;
      }

      if (requestUrl.pathname === "/api/kiosk/start" && req.method === "POST") {
        const mac = normalizeMac(body.mac);
        const username = String(body.username || "")
          .trim()
          .replace(/^@/, "");

        if (!validMac(mac)) {
          send(res, 400, { ok: false, error: "INVALID_MAC" });
          return;
        }

        const result = registerStartSessionByMacUsername(db, { mac, username });
        send(res, 200, { ok: true, ...result });
        return;
      }

      if (requestUrl.pathname === "/api/kiosk/unlock-request" && req.method === "POST") {
        const mac = normalizeMac(body.mac);
        const username = String(body.username || "")
          .trim()
          .replace(/^@/, "");
        if (!validMac(mac)) {
          send(res, 400, { ok: false, error: "INVALID_MAC" });
          return;
        }
        const result = createKioskUnlockRequest(db, { mac, username });
        send(res, 200, { ok: true, ...result });
        return;
      }

      if (requestUrl.pathname === "/api/kiosk/end" && req.method === "POST") {
        const mac = normalizeMac(body.mac);
        if (!validMac(mac)) {
          send(res, 400, { ok: false, error: "INVALID_MAC" });
          return;
        }
        const status = loadDeviceStatus(db, mac);
        if (!status.registered || !status.device) {
          send(res, 404, { ok: false, error: "DEVICE_NOT_FOUND" });
          return;
        }
        const result = endKioskSessionByDevice(db, status.device.id);
        send(res, 200, { ok: true, ...result });
        return;
      }

      send(res, 404, { ok: false, error: "NOT_FOUND" });
    } catch (error: unknown) {
      const message = String((error as { message?: string })?.message || error);
      if (message.startsWith("DEBT_LIMIT_EXCEEDED:")) {
        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(message.slice("DEBT_LIMIT_EXCEEDED:".length));
        } catch {
          payload = {};
        }
        send(res, 409, { ok: false, error: "DEBT_LIMIT_EXCEEDED", ...payload });
        return;
      }
      send(res, 500, { ok: false, error: message });
    }
  });

  server.on("error", (error) => {
    console.error("Kiosk server error", error);
  });

  attachKioskVoice(server, (url, req, mac) => {
    const incomingKey = String(req.headers["x-noxus-key"] || url.searchParams.get("key") || "");
    return (Boolean(key) && safeMatch(incomingKey, key)) ||
      pairing.authorize(mac, url.searchParams.get("time") || "", url.searchParams.get("nonce") || "",
        url.searchParams.get("signature") || "", "GET", `/api/kiosk/voice?mac=${encodeURIComponent(mac)}`, "");
  }, (mac) => {
    const device = db
      .prepare(
        `SELECT id FROM devices
         WHERE REPLACE(UPPER(mac), '-', ':') = ?
           AND status <> 'Deleted'
         LIMIT 1`,
      )
      .get(mac) as { id: number } | undefined;
    return device?.id ?? null;
  });

  server.listen(port, host, () => {
    console.log(`Kiosk server listening on ${host}:${port}`);
  });

  return server;
}

