import { AsyncLocalStorage } from "node:async_hooks";
import { ipcMain } from "electron";
import crypto from "node:crypto";

type SqliteStatement = {
  get: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => unknown[];
  run: (...params: unknown[]) => unknown;
};

type SqliteDatabase = {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
};

type StaffAccessDatabase = { prepare: (sql: string) => Pick<SqliteStatement, "get" | "run"> };

type AppError = Error & { code?: string };

type Role = "Admin" | "Staff";

type StaffUserRow = {
  id: number;
  name: string;
  role: Role;
  pinHash: string;
  active: number;
  createdAt: string;
};

type PublicStaffUser = {
  id: number;
  name: string;
  role: Role;
  active: number;
  createdAt: string;
};

type CreateUserData = {
  name: string;
  role: Role;
  pin: string;
};

type LoginData = {
  userId?: number;
  pin: string;
};

function registerHandler(channel: string, handler: Parameters<typeof ipcMain.handle>[1]) {
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, handler);
}

function sha256(text: string) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

function nowIso() {
  return new Date().toISOString();
}

function ensureTables(db: SqliteDatabase) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS staff_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Staff',
      pinHash TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS staff_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staffUserId INTEGER NOT NULL,
      loginAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      logoutAt TEXT,

      FOREIGN KEY (staffUserId)
        REFERENCES staff_users(id)
        ON DELETE CASCADE
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staffUserId INTEGER,
      action TEXT NOT NULL,
      entity TEXT,
      entityId TEXT,
      details TEXT,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

      FOREIGN KEY (staffUserId)
        REFERENCES staff_users(id)
    );
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_staff_users_active ON staff_users(active);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(createdAt);
    CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log(action);
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS staff_remote_tokens (
      tokenHash TEXT PRIMARY KEY,
      staffUserId INTEGER NOT NULL,
      sessionId INTEGER,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      lastUsedAt TEXT,
      expiresAt TEXT NOT NULL,
      FOREIGN KEY (staffUserId) REFERENCES staff_users(id) ON DELETE CASCADE
    );
  `);


}

function toPublic(user: StaffUserRow): PublicStaffUser {
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    active: user.active,
    createdAt: user.createdAt,
  };
}

export function toPublicStaff(user: StaffUserRow) {
  return toPublic(user);
}

function unauthorized(): never {
  const err: AppError = new Error("UNAUTHORIZED");
  err.code = "UNAUTHORIZED";
  throw err;
}

function forbidden() {
  const err: AppError = new Error("FORBIDDEN");
  err.code = "FORBIDDEN";
  throw err;
}

type StaffStore = {
  userId: number | null;
  sessionId: number | null;
  remote?: boolean;
};

const staffContext = new AsyncLocalStorage<StaffStore>();

let currentStaffUserId: number | null = null;
let currentSessionId: number | null = null;

function activeStaffId() {
  const store = staffContext.getStore();
  if (store) return store.userId;
  return currentStaffUserId;
}

export function runWithStaff<T>(store: StaffStore, fn: () => T): T {
  return staffContext.run(store, fn);
}

export async function runWithStaffAsync<T>(store: StaffStore, fn: () => Promise<T> | T) {
  return staffContext.run(store, async () => await fn());
}

export function getCurrentStaffUserId() {
  return activeStaffId();
}

export function getCurrentStaff(db: SqliteDatabase) {
  const userId = activeStaffId();
  if (!userId) return null;
  const user = db
    .prepare(`SELECT * FROM staff_users WHERE id = ?`)
    .get(userId) as StaffUserRow | undefined;
  if (!user) return null;
  return user;
}

function hashToken(token: string) {
  return sha256(token);
}

function authenticateStaff(db: SqliteDatabase, data: LoginData) {
  const userId = Number(data?.userId || 0);
  const pin = String(data?.pin ?? "").trim();
  if (!pin) throw new Error("PIN is required");

  const user = userId
    ? (db
        .prepare(
          `SELECT * FROM staff_users
           WHERE id = ? AND pinHash = ? AND active = 1
           LIMIT 1`,
        )
        .get(userId, sha256(pin)) as StaffUserRow | undefined)
    : (db
        .prepare(
          `SELECT * FROM staff_users
           WHERE pinHash = ? AND active = 1
           LIMIT 1`,
        )
        .get(sha256(pin)) as StaffUserRow | undefined);

  if (!user) throw new Error("Invalid PIN");
  return user;
}

export function loginRemoteStaff(db: SqliteDatabase, data: LoginData) {
  ensureTables(db);

  const user = authenticateStaff(db, data);
  const session = db
    .prepare(`INSERT INTO staff_sessions (staffUserId) VALUES (?)`)
    .run(user.id) as { lastInsertRowid?: number | bigint };
  const sessionId = Number(session.lastInsertRowid);
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO staff_remote_tokens (tokenHash, staffUserId, sessionId, lastUsedAt, expiresAt)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(hashToken(token), user.id, sessionId, nowIso(), expiresAt);
  audit(db, {
    action: "STAFF_REMOTE_LOGIN",
    entity: "staff_users",
    entityId: user.id,
    details: `Remote login as ${user.name} (${user.role})`,
  });
  return { user: toPublic(user), token, sessionId };
}

export function resolveRemoteToken(db: SqliteDatabase, token: string) {
  ensureTables(db);
  const raw = String(token || "").trim();
  if (!raw) return null;
  const row = db
    .prepare(
      `SELECT t.staffUserId AS staffUserId, t.sessionId AS sessionId, t.expiresAt AS expiresAt, u.active AS active
       FROM staff_remote_tokens t
       INNER JOIN staff_users u ON u.id = t.staffUserId
       WHERE t.tokenHash = ?
       LIMIT 1`,
    )
    .get(hashToken(raw)) as
    | { staffUserId: number; sessionId: number | null; expiresAt: string; active: number }
    | undefined;
  if (!row || Number(row.active) !== 1) return null;
  if (new Date(row.expiresAt).getTime() <= Date.now()) {
    db.prepare(`DELETE FROM staff_remote_tokens WHERE tokenHash = ?`).run(hashToken(raw));
    return null;
  }
  db.prepare(
    `UPDATE staff_remote_tokens SET lastUsedAt = ? WHERE tokenHash = ?`,
  ).run(nowIso(), hashToken(raw));
  return { userId: Number(row.staffUserId), sessionId: Number(row.sessionId || 0) || null };
}

export function logoutRemoteToken(db: SqliteDatabase, token: string) {
  const session = resolveRemoteToken(db, token);
  db.prepare(`DELETE FROM staff_remote_tokens WHERE tokenHash = ?`).run(
    hashToken(String(token || "").trim()),
  );
  if (session?.sessionId) {
    db.prepare(
      `UPDATE staff_sessions SET logoutAt = ? WHERE id = ? AND logoutAt IS NULL`,
    ).run(nowIso(), session.sessionId);
  }
  return true;
}

export function listPublicStaffUsers(db: SqliteDatabase) {
  ensureTables(db);
  return db
    .prepare(
      `SELECT id, name, role, active, createdAt FROM staff_users ORDER BY role DESC, id ASC`,
    )
    .all();
}

// Staff required (any role)
export function requireStaff(db: StaffAccessDatabase, action: string) {
  const userId = activeStaffId();
  if (!userId) unauthorized();

  const staff = db
    .prepare(`SELECT id, role, active FROM staff_users WHERE id = ?`)
    .get(userId) as
    { id: number; role: Role; active: number } | undefined;

  if (!staff || Number(staff.active) !== 1) unauthorized();

  db.prepare(
    `
    INSERT INTO audit_log (staffUserId, action, entity, entityId, details)
    VALUES (?, ?, NULL, NULL, NULL)
  `,
  ).run(userId, action);

  return userId;
}

// Admin required
export function requireAdmin(db: StaffAccessDatabase, action: string) {
  const staffUserId = requireStaff(db, action);

  const staff = db
    .prepare(`SELECT id, role, active FROM staff_users WHERE id = ?`)
    .get(staffUserId) as { id: number; role: Role; active: number } | undefined;

  if (!staff || Number(staff.active) !== 1) unauthorized();
  if (staff.role !== "Admin") forbidden();

  return staffUserId;
}

export function audit(
  db: { prepare: (sql: string) => Pick<SqliteStatement, "run"> },
  payload: {
    action: string;
    entity?: string | null;
    entityId?: string | number | null;
    details?: string | null;
  },
) {
  db.prepare(
    `
    INSERT INTO audit_log (staffUserId, action, entity, entityId, details)
    VALUES (?, ?, ?, ?, ?)
  `,
  ).run(
    activeStaffId(),
    payload.action,
    payload.entity ?? null,
    payload.entityId !== undefined && payload.entityId !== null
      ? String(payload.entityId)
      : null,
    payload.details ?? null,
  );
}

export function registerStaffHandlers(db: SqliteDatabase) {
  ensureTables(db);

  registerHandler("staff:setup-required", () => {
    const row = db.prepare("SELECT COUNT(*) AS total FROM staff_users").get() as { total: number };
    return Number(row.total) === 0;
  });

  registerHandler("staff:setup-admin", (_event, data: { name: string; pin: string }) => {
    const name = String(data?.name || "").trim();
    const pin = String(data?.pin || "");
    if (!name || name.length > 80 || !/^\d{6,12}$/.test(pin) || /^(\d)\1+$/.test(pin)) {
      throw new Error("Enter a name and a 6–12 digit PIN that is not all the same digit.");
    }
    const changed = db.prepare(`
      INSERT INTO staff_users (name, role, pinHash, active)
      SELECT ?, 'Admin', ?, 1 WHERE NOT EXISTS (SELECT 1 FROM staff_users)
    `).run(name, sha256(pin)) as { changes: number; lastInsertRowid: number | bigint };
    if (changed.changes !== 1) throw new Error("Administrator setup is already complete.");
    return { id: Number(changed.lastInsertRowid) };
  });


  registerHandler("staff:get-current", () => {
    const userId = activeStaffId();
    if (!userId) return null;

    const user = db
      .prepare(`SELECT * FROM staff_users WHERE id = ?`)
      .get(userId) as StaffUserRow | undefined;

    if (!user || Number(user.active) !== 1) {
      if (!staffContext.getStore()) {
        if (currentSessionId) {
          db.prepare(
            `UPDATE staff_sessions
             SET logoutAt = ?
             WHERE id = ? AND logoutAt IS NULL`,
          ).run(nowIso(), currentSessionId);
        }
        currentStaffUserId = null;
        currentSessionId = null;
      }
      return null;
    }

    return toPublic(user);
  });

  registerHandler("staff:login", (_event, data: LoginData) => {
    const user = authenticateStaff(db, data);

    // close old session if any
    if (currentSessionId) {
      db.prepare(
        `UPDATE staff_sessions SET logoutAt = ? WHERE id = ? AND logoutAt IS NULL`,
      ).run(nowIso(), currentSessionId);
    }

    const session = db
      .prepare(`INSERT INTO staff_sessions (staffUserId) VALUES (?)`)
      .run(user.id) as { lastInsertRowid: number | bigint };

    currentStaffUserId = user.id;
    currentSessionId = Number(session.lastInsertRowid);

    audit(db, {
      action: "STAFF_LOGIN",
      entity: "staff_users",
      entityId: user.id,
      details: `Logged in as ${user.name} (${user.role})`,
    });

    return toPublic(user);
  });

  registerHandler("staff:logout", () => {
    if (currentSessionId) {
      db.prepare(
        `UPDATE staff_sessions SET logoutAt = ? WHERE id = ? AND logoutAt IS NULL`,
      ).run(nowIso(), currentSessionId);
    }

    audit(db, { action: "STAFF_LOGOUT", details: "Logged out" });

    currentStaffUserId = null;
    currentSessionId = null;

    return true;
  });

  registerHandler("staff:list-users", () => {
    // list is allowed without login (optional)
    return db
      .prepare(
        `SELECT id, name, role, active, createdAt FROM staff_users ORDER BY role DESC, id ASC`,
      )
      .all();
  });

  // Admin only
  registerHandler("staff:create-user", (_event, data: CreateUserData) => {
    requireAdmin(db, "STAFF_CREATE_USER");

    const name = String(data?.name ?? "").trim();
    const role = data?.role === "Admin" ? "Admin" : "Staff";
    const pin = String(data?.pin ?? "").trim();

    if (!name) throw new Error("Name is required");
    if (!pin || pin.length < 4)
      throw new Error("PIN must be at least 4 digits");

    const result = db
      .prepare(
        `INSERT INTO staff_users (name, role, pinHash, active) VALUES (?, ?, ?, 1)`,
      )
      .run(name, role, sha256(pin)) as { lastInsertRowid: number | bigint; changes: number };

    audit(db, {
      action: "STAFF_CREATE_USER",
      entity: "staff_users",
      entityId: Number(result.lastInsertRowid),
      details: `Created ${name} (${role})`,
    });

    return { id: Number(result.lastInsertRowid), changes: result.changes };
  });

  // Admin only
  registerHandler(
    "staff:set-user-active",
    (_event, payload: { userId: number; active: boolean }) => {
      requireAdmin(db, "STAFF_SET_ACTIVE");

      db.prepare(`UPDATE staff_users SET active = ? WHERE id = ?`).run(
        payload.active ? 1 : 0,
        payload.userId,
      );

      audit(db, {
        action: "STAFF_SET_ACTIVE",
        entity: "staff_users",
        entityId: payload.userId,
        details: payload.active ? "Activated user" : "Deactivated user",
      });

      return true;
    },
  );

  registerHandler("staff:get-audit", () => {
    return db
      .prepare(
        `
        SELECT
          audit_log.*,
          staff_users.name AS staffName,
          staff_users.role AS staffRole
        FROM audit_log
        LEFT JOIN staff_users
          ON staff_users.id = audit_log.staffUserId
        ORDER BY audit_log.id DESC
        LIMIT 300
      `,
      )
      .all();
  });
}

