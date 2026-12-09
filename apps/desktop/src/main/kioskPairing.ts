import { randomBytes, randomInt, createHash, createHmac, timingSafeEqual } from "node:crypto";

const VALID_MAC = /^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$/;
const NONCE = /^[a-f0-9]{32}$/;
const SIGNATURE = /^[a-f0-9]{64}$/;
const TOKEN_LIFETIME = 5 * 60_000;
const REQUEST_LIFETIME = 60_000;

function sign(key: string, message: string) {
  return createHmac("sha256", key).update(message).digest("hex");
}

export function safeMatch(a: string, b: string) {
  const actual = Buffer.from(a);
  const expected = Buffer.from(b);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function createKioskPairing(db: any) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS kiosk_station_credentials (
      deviceId INTEGER PRIMARY KEY,
      mac TEXT NOT NULL UNIQUE,
      secret TEXT NOT NULL,
      lastSeen INTEGER,
      FOREIGN KEY (deviceId) REFERENCES devices(id)
    )
  `);
  const pending = new Map<string, { code: string; expiresAt: number }>();
  const usedNonces = new Map<string, number>();
  const device = db.prepare(`
    SELECT id, name, REPLACE(UPPER(mac), '-', ':') AS mac FROM devices
    WHERE id = ? AND status <> 'Deleted'
  `);
  const station = db.prepare(`
    SELECT c.secret FROM kiosk_station_credentials c JOIN devices d ON d.id = c.deviceId
    WHERE c.mac = ? AND REPLACE(UPPER(d.mac), '-', ':') = c.mac AND d.status <> 'Deleted'
  `);

  function credential(mac: string): { secret: string } | undefined {
    return VALID_MAC.test(mac) ? station.get(mac) : undefined;
  }

  return {
    issue(id: number) {
      const row = device.get(id);
      if (!row || !VALID_MAC.test(row.mac)) throw new Error("Register a valid MAC address for this station first.");
      const code = String(randomInt(100000)).padStart(5, "0");
      const expiresAt = Date.now() + TOKEN_LIFETIME;
      for (const [mac, entry] of pending) if (entry.expiresAt <= Date.now()) pending.delete(mac);
      pending.set(row.mac, { code, expiresAt });
      return { code, expiresAt, name: row.name };
    },
    revoke(id: number) {
      const row = device.get(id);
      if (row) pending.delete(row.mac);
      db.prepare("DELETE FROM kiosk_station_credentials WHERE deviceId = ?").run(id);
    },
    list() {
      return db.prepare(`
        SELECT d.id, d.name,
          CASE WHEN REPLACE(UPPER(d.mac), '-', ':') = c.mac THEN 1 ELSE 0 END AS paired,
          CASE WHEN REPLACE(UPPER(d.mac), '-', ':') = c.mac THEN c.lastSeen ELSE NULL END AS lastSeen
        FROM devices d LEFT JOIN kiosk_station_credentials c ON d.id = c.deviceId
        WHERE d.status <> 'Deleted' AND d.mac IS NOT NULL AND TRIM(d.mac) <> ''
        ORDER BY d.name COLLATE NOCASE
      `).all();
    },
    redeem(mac: string, nonce: string, proof: string) {
      const entry = pending.get(mac);
      if (!entry || entry.expiresAt <= Date.now() || !NONCE.test(nonce) ||
          !SIGNATURE.test(proof) || !safeMatch(proof, sign(entry.code, `pair:${mac}:${nonce}`))) return null;
      const matches = db.prepare(`
        SELECT id, name FROM devices WHERE REPLACE(UPPER(mac), '-', ':') = ? AND status <> 'Deleted'
      `).all(mac);
      if (matches.length !== 1) return null;
      const row = matches[0];
      const secret = sign(entry.code, `station:${mac}`);
      db.prepare(`
        INSERT INTO kiosk_station_credentials (deviceId, mac, secret, lastSeen) VALUES (?, ?, ?, ?)
        ON CONFLICT(deviceId) DO UPDATE SET mac = excluded.mac, secret = excluded.secret, lastSeen = excluded.lastSeen
      `).run(row.id, mac, secret, Date.now());
      pending.delete(mac);
      return { proof: sign(secret, `manager:${mac}:${nonce}`), name: row.name };
    },
    identify(mac: string, nonce: string) {
      const row = credential(mac);
      return row && NONCE.test(nonce) ? sign(row.secret, `manager:${mac}:${nonce}`) : null;
    },
    signResponse(mac: string, nonce: string, status: number, body: string) {
      const row = credential(mac);
      return row && sign(row.secret, `response:${nonce}:${status}:${createHash("sha256").update(body).digest("hex")}`);
    },
    authorize(mac: string, time: string, nonce: string, signature: string, method: string, resource: string, body: string) {
      const row = credential(mac);
      const now = Date.now();
      if (!row || !NONCE.test(nonce) || !SIGNATURE.test(signature) ||
          !/^\d{13}$/.test(time) || Math.abs(now - Number(time)) > REQUEST_LIFETIME) return false;
      const hash = createHash("sha256").update(body).digest("hex");
      if (!safeMatch(signature, sign(row.secret, [mac, time, nonce, method, resource, hash].join("\n")))) return false;
      for (const [key, expiry] of usedNonces) if (expiry < now) usedNonces.delete(key);
      const id = `${mac}:${nonce}`;
      if (usedNonces.has(id)) return false;
      usedNonces.set(id, Number(time) + REQUEST_LIFETIME);
      db.prepare("UPDATE kiosk_station_credentials SET lastSeen = ? WHERE mac = ? AND (lastSeen IS NULL OR lastSeen <= ?)").run(now, mac, now - 15_000);
      return true;
    },
  };
}
