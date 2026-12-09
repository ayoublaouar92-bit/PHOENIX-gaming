import { ipcMain } from "electron";
import { getAllSettings, assertDebtLimit } from "./settings";
import { requireStaff, requireAdmin, audit } from "./staff";
import { advanceRoundQueue } from "./rounds";
import { applyVipDiscount } from "./vip";
import { requireOpenShiftForCurrentStaff } from "./billing";

type SqliteRunResult = { lastInsertRowid?: number | bigint; changes?: number };

type SqliteStatement = {
  get: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => unknown[];
  run: (...params: unknown[]) => SqliteRunResult;
};

type SqliteDatabase = {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
  transaction: <T>(fn: () => T) => () => T;
};

type StartSessionData = {
  deviceId: number;
  playerId?: number | null;
  customerName?: string;
  guestPhone?: string;
  guestNotes?: string;
  plannedMinutes?: number | null;
  /** Money budget in DA; converted to plannedMinutes using device hourly price. */
  plannedBudget?: number | null;
  allowOverLimit?: boolean;
};

type StartRoundSessionData = {
  deviceId: number;
  playerId?: number | null;
  customerName?: string;
  guestPhone?: string;
  guestNotes?: string;
  fixedPrice: number;
  roundTitle?: string;
  allowOverLimit?: boolean;
};

const FIXED_HOURLY_RATE = 100;
const FIXED_ROUND_PRICE = 100;

type EndSessionData = {
  sessionId: number;
  guestPaymentMethod?: "cash" | "debt";
  playerPaymentMethod?: "cash" | "wallet";
};

type GuestDebtQuery = {
  query?: string; // search in guestName/phone
  status?: "Open" | "Paid" | "All";
  start?: string; // ISO datetime
  end?: string; // ISO datetime
  limit?: number;
};

type SettleGuestDebtData = {
  debtId: number;
  paidAmount: number; // partial or full
  note?: string;
};

type AddGuestDebtData = {
  guestName: string;
  phone?: string;
  identityNotes?: string;
  amount: number;
  note?: string;
};

type PlayerRow = {
  id: number;
  name: string;
  username: string;
  phone: string | null;
  walletBalance: number;
  debtBalance: number;
  image: string | null;
  createdAt: string;
};

type DeviceRow = {
  id: number;
  name: string;
  type: string;
  price: string;
  status: string;
};

type SessionRow = {
  id: number;
  deviceId: number;
  playerId: number | null;
  customerName: string;
  guestPhone: string | null;
  guestNotes: string | null;
  startTime: string;
  endTime?: string | null;
  status: string;

  // pause support
  pausedAt?: string | null;
  pausedMinutes?: number;

  // billing mode support
  sessionType?: "timed" | "round";
  fixedPrice?: number;
  roundGroupId?: number | null;
  plannedMinutes?: number | null;
  plannedBudget?: number | null;
  gameRounds?: number | null;
  accruedCharge?: number | null;
  billedElapsedSeconds?: number | null;
};

type GuestDebtRow = {
  id: number;
  sessionId: number | null;
  guestName: string;
  phone: string | null;
  identityNotes: string | null;
  amount: number;
  paidAmount: number;
  status: string;
  note?: string | null;
  source?: string | null;
  createdAt?: string;
  settledAt?: string | null;
};

function registerHandler(channel: string, handler: Parameters<typeof ipcMain.handle>[1]) {
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, handler);
}

function roundMinutes(
  rawMinutes: number,
  mode: "minute" | "quarter_hour" | "hour",
) {
  if (mode === "hour") return Math.ceil(rawMinutes / 60) * 60;
  if (mode === "quarter_hour") return Math.ceil(rawMinutes / 15) * 15;
  return Math.ceil(rawMinutes);
}

function isPlayStationDevice(type?: string | null, name?: string | null) {
  return /playstation|ps\s*[0-9]/i.test(`${type || ""} ${name || ""}`);
}

function consoleRoundUnitPrice(type?: string | null, name?: string | null) {
  const text = `${type || ""} ${name || ""}`;
  if (/ps\s*4|playstation\s*4/i.test(text)) return 50;
  if (/ps\s*5|playstation\s*5/i.test(text)) return 100;
  return 100;
}

type WalletTxRow = {
  id: number;
  playerId: number;
  sessionId?: number | null;
  type: string;
  amount: number;
  walletChange: number;
  debtChange: number;
  note?: string | null;
  createdAt: string;
};

function money2(value: number) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function debtChargeLabel(type: string, note?: string | null) {
  const trimmed = String(note || "").trim();
  if (trimmed) return trimmed;
  if (type === "SESSION_CHARGE") return "Session";
  if (type === "STORE_SALE") return "Store";
  if (type === "TOURNAMENT_FEE") return "Tournament";
  return type.replace(/_/g, " ");
}

function buildOutstandingDebtItems(
  db: SqliteDatabase,
  playerId: number,
  expectedTotal: number,
) {
  const txs = db
    .prepare(
      `SELECT * FROM wallet_transactions WHERE playerId = ? ORDER BY id ASC`,
    )
    .all(playerId) as WalletTxRow[];

  let coverage = 0;
  for (const tx of txs) {
    if (
      String(tx.type) === "PLAYER_DEBT_PAYMENT" ||
      String(tx.type) === "PLAYER_DEBT_WRITE_OFF"
    ) {
      coverage += Math.abs(Number(tx.debtChange || tx.amount || 0));
    }
  }

  const items: Array<{
    id: number;
    type: string;
    label: string;
    amount: number;
    originalAmount: number;
    createdAt: string;
    sessionId: number | null;
  }> = [];

  for (const tx of txs) {
    const added = Number(tx.debtChange || 0);
    if (added <= 0.0001) continue;
    if (coverage >= added) {
      coverage -= added;
      continue;
    }
    const remaining = added - coverage;
    coverage = 0;
    items.push({
      id: tx.id,
      type: String(tx.type),
      label: debtChargeLabel(String(tx.type), tx.note),
      amount: money2(remaining),
      originalAmount: money2(added),
      createdAt: tx.createdAt,
      sessionId: tx.sessionId ?? null,
    });
  }

  const itemsTotal = money2(items.reduce((sum, item) => sum + item.amount, 0));
  const gap = money2(expectedTotal - itemsTotal);
  if (Math.abs(gap) >= 0.01) {
    items.push({
      id: 0,
      type: "OTHER",
      label: "Other debt",
      amount: gap,
      originalAmount: gap,
      createdAt: new Date().toISOString(),
      sessionId: null,
    });
  }

  return items;
}

function ensureGuestDebtMigrations(db: SqliteDatabase) {
  const cols = db.prepare("PRAGMA table_info(guest_debts)").all() as Array<{
    name: string;
  }>;
  const names = new Set(cols.map((c) => c.name));

  if (!names.has("paidAmount")) {
    db.exec(
      `ALTER TABLE guest_debts ADD COLUMN paidAmount REAL NOT NULL DEFAULT 0;`,
    );
  }
  if (!names.has("note")) {
    db.exec(`ALTER TABLE guest_debts ADD COLUMN note TEXT;`);
  }
  if (!names.has("source")) {
    db.exec(
      `ALTER TABLE guest_debts ADD COLUMN source TEXT NOT NULL DEFAULT 'session';`,
    );
  }

  db.exec(`
    UPDATE guest_debts
    SET paidAmount = 0
    WHERE paidAmount IS NULL
  `);

  db.exec(`
    UPDATE guest_debts
    SET source = 'session'
    WHERE source IS NULL OR source = ''
  `);
}

function ensureSessionPauseColumns(db: SqliteDatabase) {
  const cols = db.prepare("PRAGMA table_info(sessions)").all() as Array<{
    name: string;
  }>;
  const names = new Set(cols.map((c) => c.name));

  if (!names.has("pausedAt"))
    db.exec(`ALTER TABLE sessions ADD COLUMN pausedAt TEXT;`);
  if (!names.has("pausedMinutes"))
    db.exec(
      `ALTER TABLE sessions ADD COLUMN pausedMinutes INTEGER NOT NULL DEFAULT 0;`,
    );
  if (!names.has("gameRounds"))
    db.exec(
      `ALTER TABLE sessions ADD COLUMN gameRounds INTEGER NOT NULL DEFAULT 0;`,
    );

  db.exec(`
    UPDATE sessions
    SET pausedMinutes = 0
    WHERE pausedMinutes IS NULL
  `);
  db.exec(`
    UPDATE sessions
    SET gameRounds = 0
    WHERE gameRounds IS NULL
  `);
}

function toIsoNow() {
  return new Date().toISOString();
}

function toNumber(value: unknown) {
  return Number(value || 0);
}

function ensureFinanceShiftTracking(db: SqliteDatabase) {
  const addColumns = (table: string, columns: string[]) => {
    const existing = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name: string;
    }>;
    const names = new Set(existing.map((column) => column.name));
    for (const column of columns) {
      if (!names.has(column))
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER;`);
    }
  };

  addColumns("sessions", ["shiftId", "staffUserId"]);
  addColumns("wallet_transactions", ["shiftId", "staffUserId"]);
  addColumns("guest_debts", ["shiftId", "staffUserId"]);

  db.exec(`
    CREATE TABLE IF NOT EXISTS guest_debt_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guestDebtId INTEGER NOT NULL,
      amount REAL NOT NULL,
      shiftId INTEGER NOT NULL,
      staffUserId INTEGER NOT NULL,
      note TEXT,
      paidAt TEXT NOT NULL,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_shift ON sessions(shiftId);
    CREATE INDEX IF NOT EXISTS idx_sessions_staff ON sessions(staffUserId);
    CREATE INDEX IF NOT EXISTS idx_wallet_transactions_shift ON wallet_transactions(shiftId);
    CREATE INDEX IF NOT EXISTS idx_wallet_transactions_staff ON wallet_transactions(staffUserId);
    CREATE INDEX IF NOT EXISTS idx_guest_debts_shift ON guest_debts(shiftId);
    CREATE INDEX IF NOT EXISTS idx_guest_debt_payments_shift ON guest_debt_payments(shiftId);
    CREATE INDEX IF NOT EXISTS idx_guest_debt_payments_staff ON guest_debt_payments(staffUserId);
  `);
}

export type KioskSessionPreview = {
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
  plannedMinutes: number | null;
  remainingSeconds: number | null;
};

function getSessionElapsedSeconds(session: SessionRow, at = new Date()) {
  let pausedSeconds = Math.max(0, Number(session.pausedMinutes || 0)) * 60;
  if (session.pausedAt) {
    pausedSeconds += Math.max(
      0,
      (at.getTime() - new Date(session.pausedAt).getTime()) / 1000,
    );
  }
  return Math.max(
    0,
    (at.getTime() - new Date(session.startTime).getTime()) / 1000 - pausedSeconds,
  );
}

function getSessionRemainingSeconds(session: SessionRow, at = new Date()) {
  const plannedMinutes = Math.floor(Number(session.plannedMinutes || 0));
  if (!Number.isFinite(plannedMinutes) || plannedMinutes <= 0) return null;
  const elapsedSeconds = getSessionElapsedSeconds(session, at);
  return Math.max(0, Math.ceil(plannedMinutes * 60 - elapsedSeconds));
}

function timedLiveCharge(session: SessionRow, device: DeviceRow, at = new Date()) {
  const elapsed = getSessionElapsedSeconds(session, at);
  const billed = Math.max(0, Number(session.billedElapsedSeconds || 0));
  const extraHours = Math.max(0, elapsed - billed) / 3600;
  const accrued = Math.max(0, Number(session.accruedCharge || 0));
  const hourlyRate = Math.max(0, Number(device.price || 0));
  return Number((accrued + extraHours * hourlyRate).toFixed(2));
}

function foldSessionDeviceCharge(session: SessionRow, device: DeviceRow, at = new Date()) {
  if (session.sessionType === "round" || session.roundGroupId) return session;
  const elapsed = getSessionElapsedSeconds(session, at);
  const billed = Math.max(0, Number(session.billedElapsedSeconds || 0));
  const extraHours = Math.max(0, elapsed - billed) / 3600;
  const hourlyRate = Math.max(0, Number(device.price || 0));
  session.accruedCharge = Number(
    (Math.max(0, Number(session.accruedCharge || 0)) + extraHours * hourlyRate).toFixed(2),
  );
  session.billedElapsedSeconds = elapsed;
  return session;
}

function replanBudgetForDevice(session: SessionRow, device: DeviceRow, at = new Date()) {
  const budget = Number(session.plannedBudget || 0);
  if (!(budget > 0) || session.sessionType === "round" || session.roundGroupId) {
    return session;
  }
  const remainingMoney = Math.max(0, budget - Number(session.accruedCharge || 0));
  const hourlyRate = Math.max(0, Number(device.price || 0));
  const elapsed = getSessionElapsedSeconds(session, at);
  if (hourlyRate > 0) {
    const addSeconds = (remainingMoney / hourlyRate) * 3600;
    session.plannedMinutes = Math.min(
      30 * 24 * 60,
      Math.max(1, Math.ceil((elapsed + addSeconds) / 60)),
    );
  }
  return session;
}

function persistSessionLimits(db: any, session: SessionRow) {
  db.prepare(
    `UPDATE sessions
     SET accruedCharge = ?, billedElapsedSeconds = ?, plannedMinutes = ?, plannedBudget = ?
     WHERE id = ? AND status = 'Running'`,
  ).run(
    Number(session.accruedCharge || 0),
    Number(session.billedElapsedSeconds || 0),
    session.plannedMinutes ?? null,
    session.plannedBudget ?? null,
    session.id,
  );
}

function buildKioskSessionPreview(
  db: any,
  session: SessionRow,
  device: DeviceRow,
  at = new Date(),
): KioskSessionPreview {
  const settings = getAllSettings(db);
  const rawMinutes = Math.max(
    1,
    Math.ceil((at.getTime() - new Date(session.startTime).getTime()) / 60000),
  );
  const pausedMinutes = Math.max(0, Number(session.pausedMinutes || 0));
  const billableRaw = Math.max(1, rawMinutes - pausedMinutes);
  const rounded = roundMinutes(billableRaw, settings.roundingMode);
  const billableMinutes = Math.max(settings.minimumMinutes, rounded);
  const sessionType = session.sessionType || "timed";
  const fixedPrice = Math.max(0, Number(session.fixedPrice || 0));
  const hourlyRate = Math.max(0, Number(device.price || 0));
  const baseTotal =
    sessionType === "round"
      ? Number(fixedPrice.toFixed(2))
      : timedLiveCharge(session, device, at);
  const vipPricing = applyVipDiscount(db, session.playerId, baseTotal);
  const plannedMinutes = Math.floor(Number(session.plannedMinutes || 0));

  return {
    id: session.id,
    playerName: session.customerName || "Player",
    deviceName: device.name,
    startTime: session.startTime,
    status: session.status,
    elapsedMinutes: rawMinutes,
    billableMinutes,
    currentTotal: vipPricing.total,
    currency: settings.currency,
    hourlyRate,
    isVip: vipPricing.isVip,
    discountPercent: vipPricing.discountPercent,
    plannedMinutes:
      Number.isFinite(plannedMinutes) && plannedMinutes > 0 ? plannedMinutes : null,
    remainingSeconds: getSessionRemainingSeconds(session, at),
  };
}

export function getKioskSessionPreview(db: any, sessionId: number) {
  const session = db
    .prepare("SELECT * FROM sessions WHERE id = ?")
    .get(sessionId) as SessionRow | undefined;
  if (!session) throw new Error("Session not found");

  const device = db
    .prepare("SELECT * FROM devices WHERE id = ?")
    .get(session.deviceId) as DeviceRow | undefined;
  if (!device) throw new Error("Device not found");

  return buildKioskSessionPreview(db, session, device);
}

export function endKioskSessionByDevice(db: any, deviceIdInput: number) {
  const deviceId = Number(deviceIdInput);
  if (!deviceId) throw new Error("Device is required");

  const session = db
    .prepare(
      `SELECT * FROM sessions
       WHERE deviceId = ? AND status = 'Running'
       ORDER BY id DESC LIMIT 1`,
    )
    .get(deviceId) as SessionRow | undefined;
  if (!session) throw new Error("KIOSK_SESSION_NOT_FOUND");
  if (!session.playerId) throw new Error("KIOSK_END_PLAYER_ONLY");
  if (session.sessionType === "round" || session.roundGroupId) {
    throw new Error("KIOSK_END_NOT_ALLOWED_FOR_ROUND");
  }

  const device = db
    .prepare("SELECT * FROM devices WHERE id = ?")
    .get(session.deviceId) as DeviceRow | undefined;
  if (!device) throw new Error("Device not found");

  // A player must always be able to end a Kiosk session. If no cash shift is
  // open, the payment is recorded without a shift owner and remains visible in
  // Manager billing instead of blocking the player at the device.
  const shift = db
    .prepare(
      `SELECT id, staffUserId FROM cash_shifts
       WHERE status = 'Open' ORDER BY id DESC LIMIT 1`,
    )
    .get() as { id: number; staffUserId: number } | undefined;

  const player = db
    .prepare("SELECT * FROM players WHERE id = ?")
    .get(session.playerId) as PlayerRow | undefined;
  if (!player) throw new Error("Player not found");

  const preview = buildKioskSessionPreview(db, session, device);
  const total = preview.currentTotal;
  const walletPaid = Math.min(Math.max(0, Number(player.walletBalance || 0)), total);
  const debtAdded = total - walletPaid;
  const endTime = new Date().toISOString();

  const transaction = db.transaction(() => {
    db.prepare(
      "UPDATE players SET walletBalance = ?, debtBalance = ? WHERE id = ?",
    ).run(
      Math.max(0, Number(player.walletBalance || 0)) - walletPaid,
      Number(player.debtBalance || 0) + debtAdded,
      player.id,
    );
    db.prepare(
      `INSERT INTO wallet_transactions
       (playerId, sessionId, type, amount, walletChange, debtChange, note, shiftId, staffUserId)
       VALUES (?, ?, 'SESSION_CHARGE', ?, ?, ?, ?, ?, ?)`,
    ).run(
      player.id,
      session.id,
      total,
      -walletPaid,
      debtAdded,
      `Kiosk session on ${device.name}`,
      shift?.id ?? null,
      shift?.staffUserId ?? null,
    );
    db.prepare(
      `UPDATE sessions
       SET endTime = ?, duration = ?, totalPrice = ?, status = 'Finished',
           paymentMethod = ?, walletPaid = ?, debtAdded = ?, cashPaid = 0,
           shiftId = ?, staffUserId = ?
       WHERE id = ?`,
    ).run(
      endTime,
      preview.billableMinutes,
      total.toFixed(2),
      debtAdded > 0 ? "Wallet + Debt" : "Wallet",
      walletPaid,
      debtAdded,
      shift?.id ?? null,
      shift?.staffUserId ?? null,
      session.id,
    );
    db.prepare("UPDATE devices SET status = 'Available' WHERE id = ?").run(device.id);
  });
  transaction();

  audit(db, {
    action: "KIOSK_SESSION_ENDED_BY_PLAYER",
    entity: "sessions",
    entityId: session.id,
    details: JSON.stringify({ deviceId: device.id, total, walletPaid, debtAdded, shiftId: shift?.id ?? null }),
  });

  return {
    sessionId: session.id,
    deviceId: device.id,
    total: total.toFixed(2),
    currency: preview.currency,
    walletPaid: walletPaid.toFixed(2),
    debtAdded: debtAdded.toFixed(2),
  };
}

function autoFinishGuestTimedSession(db: any, session: SessionRow) {
  const device = db
    .prepare("SELECT * FROM devices WHERE id = ?")
    .get(session.deviceId) as DeviceRow | undefined;
  if (!device) throw new Error("Device not found");

  const shift = db
    .prepare(
      `SELECT id, staffUserId FROM cash_shifts
       WHERE status = 'Open' ORDER BY id DESC LIMIT 1`,
    )
    .get() as { id: number; staffUserId: number } | undefined;

  const settings = getAllSettings(db);
  const guestPaymentMethod =
    settings.defaultGuestPayment === "debt" ? "debt" : "cash";

  const preview = buildKioskSessionPreview(db, session, device);
  const total = preview.currentTotal;
  const endTime = new Date().toISOString();
  const asDebt = guestPaymentMethod === "debt";
  const cashPaid = asDebt ? 0 : total;
  const debtAdded = asDebt ? total : 0;
  const paymentMethod = asDebt ? "Guest Debt" : "Cash";

  const transaction = db.transaction(() => {
    db.prepare(
      `UPDATE sessions
       SET endTime = ?, duration = ?, totalPrice = ?, status = 'Finished',
           paymentMethod = ?, walletPaid = 0, debtAdded = ?, cashPaid = ?,
           shiftId = ?, staffUserId = ?
       WHERE id = ?`,
    ).run(
      endTime,
      preview.billableMinutes,
      total.toFixed(2),
      paymentMethod,
      debtAdded,
      cashPaid,
      shift?.id ?? null,
      shift?.staffUserId ?? null,
      session.id,
    );

    if (asDebt && total > 0) {
      db.prepare(
        `INSERT INTO guest_debts
         (sessionId, guestName, phone, identityNotes, amount, paidAmount, status, note, source, shiftId, staffUserId)
         VALUES (?, ?, ?, ?, ?, 0, 'Open', ?, 'session', ?, ?)`,
      ).run(
        session.id,
        session.customerName || "Guest",
        session.guestPhone || null,
        session.guestNotes || null,
        total,
        `Timed session ended automatically on ${device.name}`,
        shift?.id ?? null,
        shift?.staffUserId ?? null,
      );
    }

    db.prepare("UPDATE devices SET status = 'Available' WHERE id = ?").run(device.id);
  });
  transaction();

  audit(db, {
    action: "SESSION_AUTO_ENDED",
    entity: "sessions",
    entityId: session.id,
    details: JSON.stringify({
      deviceId: device.id,
      total,
      reason: "planned_duration_elapsed",
      guest: true,
      paymentMethod,
    }),
  });

  return { sessionId: session.id, deviceId: device.id, total: total.toFixed(2) };
}

export function autoEndExpiredTimedSessions(db: any) {
  const rows = db
    .prepare(
      `SELECT * FROM sessions
       WHERE status = 'Running'
         AND pausedAt IS NULL
         AND plannedMinutes IS NOT NULL
         AND plannedMinutes > 0
         AND (sessionType IS NULL OR sessionType = 'timed')`,
    )
    .all() as SessionRow[];

  const ended: number[] = [];
  for (const session of rows) {
    const remaining = getSessionRemainingSeconds(session);
    if (remaining === null || remaining > 0) continue;
    try {
      if (session.playerId) endKioskSessionByDevice(db, session.deviceId);
      else autoFinishGuestTimedSession(db, session);
      ended.push(session.id);
    } catch (error) {
      console.error("Failed to auto-end timed session", session.id, error);
    }
  }
  return ended;
}

export function registerFinanceHandlers(db: SqliteDatabase) {
  ensureGuestDebtMigrations(db);
  ensureSessionPauseColumns(db);
  ensureFinanceShiftTracking(db);

  setInterval(() => {
    try {
      autoEndExpiredTimedSessions(db);
    } catch (error) {
      console.error("Timed session auto-end poll failed", error);
    }
  }, 2000);

  /*
  |--------------------------------------------------------------------------
  | Players
  |--------------------------------------------------------------------------
  */

  registerHandler("finance:get-players", () => {
    return db
      .prepare(
        `
          SELECT
            players.id,
            players.name,
            players.username,
            players.phone,
            players.walletBalance,
            players.debtBalance,
            players.image,
            players.createdAt,
            (
              SELECT MAX(wallet_transactions.createdAt)
              FROM wallet_transactions
              WHERE wallet_transactions.playerId = players.id
                AND wallet_transactions.debtChange > 0
            ) AS lastDebtAt
          FROM players
          WHERE players.deletedAt IS NULL
          ORDER BY
            datetime(COALESCE(
              (
                SELECT MAX(wallet_transactions.createdAt)
                FROM wallet_transactions
                WHERE wallet_transactions.playerId = players.id
                  AND wallet_transactions.debtChange > 0
              ),
              players.createdAt
            )) DESC,
            players.id DESC
        `,
      )
      .all();
  });

  registerHandler(
    "finance:add-player",
    (
      _event,
      player: {
        name: string;
        username: string;
        phone?: string;
        initialDeposit?: number;
        image?: string;
      },
    ) => {
      const name = player.name?.trim();
      const username = player.username?.trim().replace(/^@/, "");
      const initialDeposit = Math.max(0, Number(player.initialDeposit || 0));
      const initialStaffUserId =
        initialDeposit > 0 ? requireStaff(db, "FINANCE_INITIAL_DEPOSIT") : null;
      const initialShift =
        initialDeposit > 0 ? requireOpenShiftForCurrentStaff(db) : null;

      if (!name) throw new Error("Player name is required");
      if (!username) throw new Error("Username is required");

      const existing = db
        .prepare(
          `
            SELECT id
            FROM players
            WHERE LOWER(username) = LOWER(?)
              AND deletedAt IS NULL
          `,
        )
        .get(username);

      if (existing) throw new Error("Username already exists");

      const transaction = db.transaction(() => {
        const result = db
          .prepare(
            `
              INSERT INTO players
              (name, username, phone, walletBalance, debtBalance, image)
              VALUES
              (?, ?, ?, ?, 0, ?)
            `,
          )
          .run(
            name,
            username,
            player.phone?.trim() || "",
            initialDeposit,
            player.image || "",
          );

        const playerId = Number(result.lastInsertRowid);

        if (initialDeposit > 0) {
          db.prepare(
            `
              INSERT INTO wallet_transactions
              (playerId, type, amount, walletChange, debtChange, note, shiftId, staffUserId)
              VALUES
              (?, 'TOP_UP', ?, ?, 0, 'Initial deposit', ?, ?)
            `,
          ).run(
            playerId,
            initialDeposit,
            initialDeposit,
            initialShift!.id,
            initialStaffUserId,
          );
        }

        return { id: playerId, changes: result.changes };
      });

      return transaction();
    },
  );

  registerHandler(
    "finance:update-player",
    (
      _event,
      player: {
        playerId: number;
        name: string;
        username: string;
        phone?: string;
        image?: string | null;
      },
    ) => {
      const staffUserId = requireStaff(db, "PLAYER_UPDATED");
      const playerId = Number(player?.playerId);
      const name = String(player?.name || "").trim();
      const username = String(player?.username || "").trim().replace(/^@/, "");
      const phone = String(player?.phone || "").trim();
      const image = String(player?.image || "").trim();

      if (!playerId) throw new Error("Player ID is required");
      if (!name) throw new Error("Player name is required");
      if (!username) throw new Error("Username is required");

      const existing = db
        .prepare(`SELECT id, name, username, phone, image FROM players WHERE id = ?`)
        .get(playerId) as
        | { id: number; name: string; username: string; phone: string | null; image: string | null }
        | undefined;
      if (!existing) throw new Error("Player not found");

      const duplicate = db
        .prepare(
          `SELECT id FROM players WHERE LOWER(username) = LOWER(?) AND id != ? AND deletedAt IS NULL`,
        )
        .get(username, playerId);
      if (duplicate) throw new Error("Username already exists");

      db.prepare(
        `UPDATE players
         SET name = ?, username = ?, phone = ?, image = ?
         WHERE id = ?`,
      ).run(name, username, phone || null, image || null, playerId);

      audit(db, {
        action: "PLAYER_UPDATED",
        entity: "players",
        entityId: playerId,
        details: JSON.stringify({
          staffUserId,
          before: existing,
          after: { name, username, phone, hasImage: Boolean(image) },
        }),
      });

      return db
        .prepare(
          `SELECT id, name, username, phone, walletBalance, debtBalance, image, createdAt
           FROM players WHERE id = ?`,
        )
        .get(playerId);
    },
  );

  registerHandler("finance:delete-player", (_event, playerId: number) => {
    const staffUserId = requireStaff(db, "FINANCE_DELETE_PLAYER");
    if (!playerId) throw new Error("Player ID is required");

    const player = db
      .prepare(
        `
          SELECT id, name, username, walletBalance, debtBalance, deletedAt
          FROM players
          WHERE id = ?
        `,
      )
      .get(playerId) as
      | {
          id: number;
          name: string;
          username: string;
          walletBalance: number;
          debtBalance: number;
          deletedAt: string | null;
        }
      | undefined;

    if (!player || player.deletedAt) throw new Error("Player not found");

    const activeSession = db
      .prepare(
        `
          SELECT id
          FROM sessions
          WHERE playerId = ?
            AND status IN ('Running', 'Paused')
          LIMIT 1
        `,
      )
      .get(playerId) as { id: number } | undefined;

    if (activeSession) {
      throw new Error("Cannot delete a player with an active session");
    }

    const deletedAt = new Date().toISOString();
    const freedUsername = `deleted_${player.id}_${Date.now()}`;

    const result = db.transaction(() => {
      db.prepare(
        `
          UPDATE player_waiting_list
          SET status = 'Removed', removedAt = ?
          WHERE playerId = ?
            AND status = 'Waiting'
        `,
      ).run(deletedAt, playerId);

      return db
        .prepare(
          `
            UPDATE players
            SET deletedAt = ?, username = ?
            WHERE id = ?
              AND deletedAt IS NULL
          `,
        )
        .run(deletedAt, freedUsername, playerId);
    })();

    audit(db, {
      action: "PLAYER_DELETED",
      entity: "players",
      entityId: playerId,
      details: JSON.stringify({
        staffUserId,
        name: player.name,
        username: player.username,
        deletedAt,
      }),
    });

    return { changes: result.changes, softDeleted: true };
  });

  /*
  |--------------------------------------------------------------------------
  | Wallet
  |--------------------------------------------------------------------------
  */

  registerHandler(
    "finance:top-up-player",
    (
      _event,
      data: {
        playerId: number;
        amount: number;
        note?: string;
      },
    ) => {
      // Top-ups: Admin-only in many businesses, but you didn't ask to restrict this.
      // If you want Admin-only, change to requireAdmin(db, "FINANCE_TOP_UP_PLAYER");
      const staffUserId = requireStaff(db, "FINANCE_TOP_UP_PLAYER");
      const shift = requireOpenShiftForCurrentStaff(db);

      const amount = Number(data.amount);

      if (!data.playerId) throw new Error("Player ID is required");
      if (!Number.isFinite(amount) || amount <= 0)
        throw new Error("Invalid top-up amount");

      const player = db
        .prepare(
          `
            SELECT *
            FROM players
            WHERE id = ?
          `,
        )
        .get(data.playerId) as PlayerRow | undefined;

      if (!player) throw new Error("Player not found");

      // A wallet top-up must only add wallet credit. Player debt has its own
      // dedicated full/partial payment actions on the finance page.
      const currentDebt = Math.max(0, Number(player.debtBalance || 0));
      const debtPaid = 0;
      const walletAdded = amount;
      const newDebt = currentDebt;
      const newWallet = Number(player.walletBalance || 0) + amount;

      const transaction = db.transaction(() => {
        db.prepare(
          `
            UPDATE players
            SET walletBalance = ?, debtBalance = ?
            WHERE id = ?
          `,
        ).run(newWallet, newDebt, player.id);

        db.prepare(
          `
            INSERT INTO wallet_transactions
            (playerId, type, amount, walletChange, debtChange, note, shiftId, staffUserId)
            VALUES
            (?, 'TOP_UP', ?, ?, ?, ?, ?, ?)
          `,
        ).run(
          player.id,
          amount,
          walletAdded,
          -debtPaid,
          data.note?.trim() || "Wallet top-up",
          shift.id,
          staffUserId,
        );
      });

      transaction();

      audit(db, {
        action: "PLAYER_TOP_UP",
        entity: "players",
        entityId: player.id,
        details: JSON.stringify({ amount, walletAdded, debtPaid }),
      });

      return {
        amount,
        debtPaid,
        walletAdded,
        walletBalance: newWallet,
        debtBalance: newDebt,
      };
    },
  );

  registerHandler(
    "finance:set-player-wallet-balance",
    (
      _event,
      data: { playerId: number; newBalance: number; reason?: string },
    ) => {
      const staffUserId = requireAdmin(db, "FINANCE_CORRECT_PLAYER_WALLET");
      const shift = requireOpenShiftForCurrentStaff(db);
      const playerId = Number(data?.playerId);
      const newBalance = Number(data?.newBalance);
      const reason = String(data?.reason || "Wallet correction").trim();

      if (!playerId) throw new Error("Player ID is required");
      if (!Number.isFinite(newBalance) || newBalance < 0)
        throw new Error("Invalid wallet balance");

      const player = db
        .prepare(`SELECT * FROM players WHERE id = ?`)
        .get(playerId) as PlayerRow | undefined;
      if (!player) throw new Error("Player not found");

      const oldBalance = Math.max(0, Number(player.walletBalance || 0));
      const walletChange = newBalance - oldBalance;

      const transaction = db.transaction(() => {
        db.prepare(`UPDATE players SET walletBalance = ? WHERE id = ?`).run(
          newBalance,
          playerId,
        );

        db.prepare(
          `INSERT INTO wallet_transactions
           (playerId, type, amount, walletChange, debtChange, note, shiftId, staffUserId)
           VALUES (?, 'WALLET_CORRECTION', ?, ?, 0, ?, ?, ?)`,
        ).run(
          playerId,
          Math.abs(walletChange),
          walletChange,
          reason || "Wallet correction",
          shift.id,
          staffUserId,
        );
      });

      transaction();

      audit(db, {
        action: "PLAYER_WALLET_CORRECTED",
        entity: "players",
        entityId: playerId,
        details: JSON.stringify({
          oldBalance,
          newBalance,
          walletChange,
          reason,
        }),
      });

      return { playerId, oldBalance, newBalance, walletChange };
    },
  );

  registerHandler(
    "finance:pay-player-debt",
    (_event, data: { playerId: number; amount: number; note?: string }) => {
      const staffUserId = requireStaff(db, "FINANCE_PAY_PLAYER_DEBT");
      const shift = requireOpenShiftForCurrentStaff(db);
      const playerId = Number(data?.playerId);
      const amount = Number(data?.amount);

      if (!playerId) throw new Error("Player ID is required");
      if (!Number.isFinite(amount) || amount <= 0)
        throw new Error("Invalid debt payment amount");

      const player = db
        .prepare(`SELECT * FROM players WHERE id = ?`)
        .get(playerId) as PlayerRow | undefined;
      if (!player) throw new Error("Player not found");

      const currentDebt = Math.max(0, Number(player.debtBalance || 0));
      if (currentDebt <= 0) throw new Error("Player has no debt");
      if (amount > currentDebt) throw new Error("Payment exceeds player debt");

      const newDebt = currentDebt - amount;
      const note = String(data?.note || "Player debt payment").trim();
      const debtItems = buildOutstandingDebtItems(db, playerId, currentDebt);
      const paidAt = new Date().toISOString();

      const transaction = db.transaction(() => {
        db.prepare(`UPDATE players SET debtBalance = ? WHERE id = ?`).run(
          newDebt,
          playerId,
        );

        db.prepare(
          `INSERT INTO wallet_transactions
           (playerId, type, amount, walletChange, debtChange, note, shiftId, staffUserId)
           VALUES (?, 'PLAYER_DEBT_PAYMENT', ?, 0, ?, ?, ?, ?)`,
        ).run(playerId, amount, -amount, note, shift.id, staffUserId);
      });

      transaction();

      audit(db, {
        action: "PLAYER_DEBT_PAID",
        entity: "players",
        entityId: playerId,
        details: JSON.stringify({ amount, oldDebt: currentDebt, newDebt }),
      });

      return {
        playerId,
        amount,
        oldDebt: currentDebt,
        debtBalance: newDebt,
        receipt: {
          playerId,
          playerName: player.name,
          username: player.username,
          paidAt,
          currency: "DA",
          previousDebt: money2(currentDebt),
          cashPaid: money2(amount),
          remainingDebt: money2(newDebt),
          items: debtItems,
        },
      };
    },
  );

  registerHandler(
    "finance:write-off-player-debt",
    (
      _event,
      data: { playerId: number; amount?: number; note?: string },
    ) => {
      const staffUserId = requireAdmin(db, "FINANCE_WRITE_OFF_PLAYER_DEBT");
      const playerId = Number(data?.playerId);
      if (!playerId) throw new Error("Player ID is required");

      const player = db
        .prepare(`SELECT * FROM players WHERE id = ?`)
        .get(playerId) as PlayerRow | undefined;
      if (!player) throw new Error("Player not found");

      const currentDebt = Math.max(0, Number(player.debtBalance || 0));
      if (currentDebt <= 0) throw new Error("Player has no debt");

      const requestedAmount =
        data?.amount === undefined || data?.amount === null
          ? currentDebt
          : Number(data.amount);
      if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) {
        throw new Error("Invalid write-off amount");
      }
      if (requestedAmount > currentDebt) {
        throw new Error("Write-off exceeds player debt");
      }

      const amount = money2(requestedAmount);
      const newDebt = money2(currentDebt - amount);
      const note = String(
        data?.note || "Debt write-off (not collected, excluded from revenue)",
      ).trim();

      db.transaction(() => {
        db.prepare(`UPDATE players SET debtBalance = ? WHERE id = ?`).run(
          newDebt,
          playerId,
        );
        db.prepare(
          `INSERT INTO wallet_transactions
           (playerId, type, amount, walletChange, debtChange, note, shiftId, staffUserId)
           VALUES (?, 'PLAYER_DEBT_WRITE_OFF', ?, 0, ?, ?, NULL, ?)`,
        ).run(playerId, amount, -amount, note, staffUserId);
      })();

      audit(db, {
        action: "PLAYER_DEBT_WRITTEN_OFF",
        entity: "players",
        entityId: playerId,
        details: JSON.stringify({
          staffUserId,
          amount,
          oldDebt: currentDebt,
          newDebt,
          note,
        }),
      });

      return {
        playerId,
        amount,
        oldDebt: currentDebt,
        debtBalance: newDebt,
        writtenOff: true,
      };
    },
  );

  registerHandler("finance:get-transactions", (_event, playerId: number) => {
    return db
      .prepare(
        `
          SELECT *
          FROM wallet_transactions
          WHERE playerId = ?
          ORDER BY id DESC
          LIMIT 100
        `,
      )
      .all(playerId);
  });

  /*
  |--------------------------------------------------------------------------
  | Sessions
  |--------------------------------------------------------------------------
  */

  registerHandler("finance:start-session", (_event, data: StartSessionData) => {
    // Staff allowed
    requireStaff(db, "FINANCE_START_SESSION");

    if (!data.deviceId) throw new Error("Device is required");

    const device = db
      .prepare(
        `
          SELECT *
          FROM devices
          WHERE id = ?
        `,
      )
      .get(data.deviceId) as DeviceRow | undefined;

    if (!device) throw new Error("Device not found");
    if (device.status === "Busy") throw new Error("Device is already busy");

    let player: PlayerRow | undefined;

    if (data.playerId) {
      player = db
        .prepare(
          `
            SELECT *
            FROM players
            WHERE id = ?
              AND deletedAt IS NULL
          `,
        )
        .get(data.playerId) as PlayerRow | undefined;

      if (!player) throw new Error("Player not found");
    }

    assertDebtLimit(db, {
      playerId: player?.id || null,
      guestName: data.customerName,
      guestPhone: data.guestPhone,
      allowOverLimit: Boolean(data.allowOverLimit),
      label: player?.name || data.customerName,
    });

    const customerName = player
      ? player.name
      : data.customerName?.trim() || "Guest";
    const startTime = toIsoNow();
    const hourlyRate = Math.max(0, Number(device.price || 0));
    const budgetRaw =
      data.plannedBudget == null ? null : Number(data.plannedBudget);
    const plannedBudget =
      budgetRaw == null || !Number.isFinite(budgetRaw) || budgetRaw <= 0
        ? null
        : Math.round(budgetRaw * 100) / 100;

    let plannedMinutes: number | null = null;
    if (plannedBudget != null) {
      if (hourlyRate <= 0) {
        throw new Error("Set the device hourly price before starting a budget session");
      }
      // Time that matches the money at the device hourly rate (DA/hour).
      plannedMinutes = Math.max(
        1,
        Math.round((plannedBudget / hourlyRate) * 60),
      );
      plannedMinutes = Math.min(30 * 24 * 60, plannedMinutes);
    } else {
      const plannedRaw =
        data.plannedMinutes == null
          ? null
          : Math.floor(Number(data.plannedMinutes));
      plannedMinutes =
        plannedRaw == null || !Number.isFinite(plannedRaw) || plannedRaw <= 0
          ? null
          : Math.min(24 * 60, plannedRaw);
    }

    const transaction = db.transaction(() => {
      const result = db
        .prepare(
          `
            INSERT INTO sessions
            (deviceId, playerId, customerName, guestPhone, guestNotes, startTime, status, pausedAt, pausedMinutes, plannedMinutes, plannedBudget)
            VALUES
            (?, ?, ?, ?, ?, ?, 'Running', NULL, 0, ?, ?)
          `,
        )
        .run(
          data.deviceId,
          player?.id || null,
          customerName,
          player ? "" : data.guestPhone?.trim() || "",
          player ? "" : data.guestNotes?.trim() || "",
          startTime,
          plannedMinutes,
          plannedBudget,
        );

      db.prepare(
        `
          UPDATE devices
          SET status = 'Busy'
          WHERE id = ?
        `,
      ).run(data.deviceId);

      return result;
    });

    const result = transaction();

    audit(db, {
      action: "SESSION_STARTED",
      entity: "sessions",
      entityId: Number(result.lastInsertRowid),
      details: JSON.stringify({
        deviceId: data.deviceId,
        playerId: player?.id || null,
        customerName,
        plannedMinutes,
        plannedBudget,
        hourlyRate,
      }),
    });

    return {
      id: Number(result.lastInsertRowid),
      startTime,
      plannedMinutes,
      plannedBudget,
    };
  });

  registerHandler(
    "finance:extend-session",
    (
      _event,
      data: {
        sessionId?: number;
        extraMinutes?: number | null;
        extraBudget?: number | null;
      } = {},
    ) => {
      const staffUserId = requireStaff(db, "FINANCE_EXTEND_SESSION");
      const sessionId = Number(data.sessionId);
      if (!sessionId) throw new Error("Session is required");

      const extraMinutesRaw = Math.floor(Number(data.extraMinutes || 0));
      const extraBudgetRaw = Number(data.extraBudget || 0);
      const extraMinutes =
        Number.isFinite(extraMinutesRaw) && extraMinutesRaw > 0
          ? extraMinutesRaw
          : 0;
      const extraBudget =
        Number.isFinite(extraBudgetRaw) && extraBudgetRaw > 0
          ? Math.round(extraBudgetRaw * 100) / 100
          : 0;
      if (!extraMinutes && !extraBudget) {
        throw new Error("Enter extra time or an amount to add");
      }

      const session = db
        .prepare(`SELECT * FROM sessions WHERE id = ?`)
        .get(sessionId) as SessionRow | undefined;
      if (!session) throw new Error("Session not found");
      if (session.status !== "Running") throw new Error("Session already finished");
      if (session.sessionType === "round" || session.roundGroupId) {
        throw new Error("Round sessions cannot be extended by time or amount");
      }

      const device = db
        .prepare(`SELECT * FROM devices WHERE id = ?`)
        .get(session.deviceId) as DeviceRow | undefined;
      if (!device) throw new Error("Device not found");

      const hourlyRate = Math.max(0, Number(device.price || 0));
      let addMinutes = extraMinutes;
      if (extraBudget > 0) {
        if (hourlyRate <= 0) {
          throw new Error("Set the device hourly price before extending by amount");
        }
        addMinutes += Math.max(1, Math.round((extraBudget / hourlyRate) * 60));
      }

      const currentPlanned = Math.floor(Number(session.plannedMinutes || 0));
      const elapsedSeconds = getSessionElapsedSeconds(session);
      const nextPlanned =
        !Number.isFinite(currentPlanned) || currentPlanned <= 0
          ? Math.max(1, Math.ceil((elapsedSeconds + addMinutes * 60) / 60))
          : currentPlanned + addMinutes;
      const plannedMinutes = Math.min(30 * 24 * 60, nextPlanned);

      const currentBudget = Number(session.plannedBudget || 0);
      let plannedBudget: number | null =
        Number.isFinite(currentBudget) && currentBudget > 0 ? currentBudget : null;
      if (extraBudget > 0) {
        plannedBudget = Math.round(((plannedBudget || 0) + extraBudget) * 100) / 100;
      } else if (plannedBudget != null && extraMinutes > 0 && hourlyRate > 0) {
        plannedBudget =
          Math.round((plannedBudget + (extraMinutes / 60) * hourlyRate) * 100) / 100;
      }

      const updated = db
        .prepare(
          `UPDATE sessions
           SET plannedMinutes = ?, plannedBudget = ?
           WHERE id = ? AND status = 'Running'`,
        )
        .run(plannedMinutes, plannedBudget, sessionId);
      if (!updated.changes) throw new Error("Could not extend session");

      audit(db, {
        action: "SESSION_EXTENDED",
        entity: "sessions",
        entityId: sessionId,
        details: JSON.stringify({
          staffUserId,
          extraMinutes,
          extraBudget,
          plannedMinutes,
          plannedBudget,
        }),
      });

      return {
        id: sessionId,
        plannedMinutes,
        plannedBudget,
        remainingSeconds: getSessionRemainingSeconds({
          ...session,
          plannedMinutes,
          plannedBudget,
        }),
      };
    },
  );

  registerHandler(
    "finance:start-round-session",
    (_event, data: StartRoundSessionData) => {
      requireStaff(db, "FINANCE_START_SESSION");

      if (!data.deviceId) throw new Error("Device is required");

      const fixedPrice = FIXED_HOURLY_RATE;

      const device = db
        .prepare(
          `
          SELECT *
          FROM devices
          WHERE id = ?
        `,
        )
        .get(data.deviceId) as DeviceRow | undefined;

      if (!device) throw new Error("Device not found");
      if (device.status === "Busy") throw new Error("Device is already busy");

      let player: PlayerRow | undefined;

      if (data.playerId) {
        player = db
          .prepare(
            `
            SELECT *
            FROM players
            WHERE id = ?
              AND deletedAt IS NULL
          `,
          )
          .get(data.playerId) as PlayerRow | undefined;

        if (!player) throw new Error("Player not found");
      }

      const guestName = data.customerName?.trim();
      if (!player && !guestName) throw new Error("Guest name is required");

      assertDebtLimit(db, {
        playerId: player?.id || null,
        guestName: data.customerName,
        guestPhone: data.guestPhone,
        allowOverLimit: Boolean(data.allowOverLimit),
        label: player?.name || guestName,
      });

      const customerName = player ? player.name : guestName || "Guest";
      const startTime = toIsoNow();
      const roundTitle = data.roundTitle?.trim() || "CS Round";
      const notes = [data.guestNotes?.trim(), roundTitle]
        .filter(Boolean)
        .join(" | ");

      const transaction = db.transaction(() => {
        const result = db
          .prepare(
            `
            INSERT INTO sessions
            (
              deviceId,
              playerId,
              customerName,
              guestPhone,
              guestNotes,
              startTime,
              status,
              pausedAt,
              pausedMinutes,
              sessionType,
              fixedPrice
            )
            VALUES
            (?, ?, ?, ?, ?, ?, 'Running', NULL, 0, 'round', ?)
          `,
          )
          .run(
            data.deviceId,
            player?.id || null,
            customerName,
            player ? "" : data.guestPhone?.trim() || "",
            notes,
            startTime,
            fixedPrice,
          );

        db.prepare(
          `
          UPDATE devices
          SET status = 'Busy'
          WHERE id = ?
        `,
        ).run(data.deviceId);

        return result;
      });

      const result = transaction();

      audit(db, {
        action: "SESSION_STARTED",
        entity: "sessions",
        entityId: Number(result.lastInsertRowid),
        details: JSON.stringify({
          deviceId: data.deviceId,
          playerId: player?.id || null,
          customerName,
          sessionType: "round",
          fixedPrice,
          roundTitle,
        }),
      });

      return {
        id: Number(result.lastInsertRowid),
        startTime,
        sessionType: "round",
        fixedPrice,
      };
    },
  );

  registerHandler("finance:get-active-sessions", () => {
    return db
      .prepare(
        `
          SELECT
            sessions.*,
            devices.name AS deviceName,
            devices.type AS deviceType,
            devices.price AS hourlyPrice,
            players.username AS playerUsername,
            players.image AS playerImage,
            players.walletBalance AS playerWallet,
            players.debtBalance AS playerDebt
          FROM sessions
          INNER JOIN devices
            ON devices.id = sessions.deviceId
          LEFT JOIN players
            ON players.id = sessions.playerId
          WHERE sessions.status = 'Running'
          ORDER BY sessions.id DESC
        `,
      )
      .all();
  });

  registerHandler(
    "finance:adjust-game-rounds",
    (_event, data: { sessionId?: number; delta?: number } = {}) => {
      const staffUserId = requireStaff(db, "FINANCE_ADJUST_GAME_ROUNDS");
      const sessionId = Number(data.sessionId);
      const delta = Math.trunc(Number(data.delta));
      if (!sessionId) throw new Error("Session is required");
      if (delta !== 1 && delta !== -1) throw new Error("Invalid round delta");

      const session = db
        .prepare(`SELECT * FROM sessions WHERE id = ?`)
        .get(sessionId) as SessionRow | undefined;
      if (!session) throw new Error("Session not found");
      if (session.status !== "Running") throw new Error("Session already finished");

      const device = db
        .prepare(`SELECT * FROM devices WHERE id = ?`)
        .get(session.deviceId) as DeviceRow | undefined;
      if (!device) throw new Error("Device not found");
      if (!isPlayStationDevice(device.type, device.name)) {
        throw new Error("Game rounds are only for PlayStation sessions");
      }

      const current = Math.max(0, Math.floor(Number(session.gameRounds || 0)));
      const gameRounds = Math.max(0, current + delta);
      db.prepare(`UPDATE sessions SET gameRounds = ? WHERE id = ?`).run(
        gameRounds,
        sessionId,
      );

      const unitPrice = consoleRoundUnitPrice(device.type, device.name);
      audit(db, {
        action: "SESSION_GAME_ROUNDS_ADJUSTED",
        entity: "sessions",
        entityId: sessionId,
        details: JSON.stringify({
          delta,
          gameRounds,
          unitPrice,
          total: gameRounds * unitPrice,
          staffUserId,
        }),
      });

      return {
        id: sessionId,
        gameRounds,
        unitPrice,
        total: Number((gameRounds * unitPrice).toFixed(2)),
      };
    },
  );

  registerHandler(
    "finance:swap-session-device",
    (_event, data: { sessionId: number; targetDeviceId: number }) => {
      const staffUserId = requireStaff(db, "FINANCE_SWAP_SESSION_DEVICE");
      const sessionId = Number(data?.sessionId);
      const targetDeviceId = Number(data?.targetDeviceId);
      if (!sessionId || !targetDeviceId) throw new Error("Session and target device are required");
      const sourceSession = db.prepare("SELECT * FROM sessions WHERE id = ? AND status = 'Running'").get(sessionId) as SessionRow | undefined;
      if (!sourceSession) throw new Error("Active session not found");
      if (sourceSession.deviceId === targetDeviceId) return { swapped: false };
      const sourceDevice = db.prepare("SELECT * FROM devices WHERE id = ? AND status <> 'Deleted'").get(sourceSession.deviceId) as DeviceRow | undefined;
      if (!sourceDevice) throw new Error("Source device not found");
      const targetDevice = db.prepare("SELECT * FROM devices WHERE id = ? AND status <> 'Deleted'").get(targetDeviceId) as DeviceRow | undefined;
      if (!targetDevice) throw new Error("Target device not found");
      const targetSession = db.prepare("SELECT * FROM sessions WHERE deviceId = ? AND status = 'Running' LIMIT 1").get(targetDeviceId) as SessionRow | undefined;
      if (!targetSession && targetDevice.status !== "Available") throw new Error("Target device is not available");
      const result = db.transaction(() => {
        foldSessionDeviceCharge(sourceSession, sourceDevice);
        replanBudgetForDevice(sourceSession, targetDevice);
        persistSessionLimits(db, sourceSession);
        if (targetSession) {
          foldSessionDeviceCharge(targetSession, targetDevice);
          replanBudgetForDevice(targetSession, sourceDevice);
          persistSessionLimits(db, targetSession);
          db.prepare("UPDATE sessions SET deviceId = ? WHERE id = ?").run(targetDeviceId, sourceSession.id);
          db.prepare("UPDATE sessions SET deviceId = ? WHERE id = ?").run(sourceSession.deviceId, targetSession.id);
          return { swapped: true, targetSessionId: targetSession.id };
        }
        db.prepare("UPDATE sessions SET deviceId = ? WHERE id = ?").run(targetDeviceId, sourceSession.id);
        db.prepare("UPDATE devices SET status = 'Available' WHERE id = ?").run(sourceSession.deviceId);
        db.prepare("UPDATE devices SET status = 'Busy' WHERE id = ?").run(targetDeviceId);
        return { swapped: false, targetSessionId: null };
      })();
      audit(db, { action: "SESSION_DEVICE_CHANGED", entity: "sessions", entityId: sourceSession.id, details: JSON.stringify({ staffUserId, fromDeviceId: sourceSession.deviceId, toDeviceId: targetDeviceId, swappedSessionId: result.targetSessionId }) });
      return result;
    },
  );
  // PAUSE (Staff allowed)
  registerHandler("finance:pause-session", (_event, sessionId: number) => {
    requireStaff(db, "FINANCE_PAUSE_SESSION");

    const session = db
      .prepare(`SELECT * FROM sessions WHERE id = ?`)
      .get(sessionId) as SessionRow | undefined;
    if (!session) throw new Error("Session not found");
    if (session.status !== "Running")
      throw new Error("Only running sessions can be paused");
    if (session.pausedAt) throw new Error("Session already paused");

    const pausedAt = toIsoNow();
    db.prepare(`UPDATE sessions SET pausedAt = ? WHERE id = ?`).run(
      pausedAt,
      sessionId,
    );

    audit(db, {
      action: "SESSION_PAUSED",
      entity: "sessions",
      entityId: sessionId,
      details: pausedAt,
    });

    return { id: sessionId, pausedAt };
  });

  // RESUME (Staff allowed)
  registerHandler("finance:resume-session", (_event, sessionId: number) => {
    requireStaff(db, "FINANCE_RESUME_SESSION");

    const session = db
      .prepare(`SELECT * FROM sessions WHERE id = ?`)
      .get(sessionId) as SessionRow | undefined;
    if (!session) throw new Error("Session not found");
    if (session.status !== "Running")
      throw new Error("Only running sessions can be resumed");
    if (!session.pausedAt) throw new Error("Session is not paused");

    const pausedAt = new Date(session.pausedAt);
    const now = new Date();
    const pausedMinutesAdd = Math.max(
      0,
      Math.ceil((now.getTime() - pausedAt.getTime()) / 60000),
    );
    const newPausedMinutes =
      Number(session.pausedMinutes || 0) + pausedMinutesAdd;

    db.prepare(
      `UPDATE sessions SET pausedAt = NULL, pausedMinutes = ? WHERE id = ?`,
    ).run(newPausedMinutes, sessionId);

    audit(db, {
      action: "SESSION_RESUMED",
      entity: "sessions",
      entityId: sessionId,
      details: JSON.stringify({
        pausedMinutesAdd,
        pausedMinutes: newPausedMinutes,
      }),
    });

    return { id: sessionId, pausedMinutes: newPausedMinutes };
  });

  registerHandler("finance:end-session", (_event, data: EndSessionData) => {
    // Staff allowed
    const staffUserId = requireStaff(db, "FINANCE_END_SESSION");
    const shift = requireOpenShiftForCurrentStaff(db);

    const settings = getAllSettings(db);

    const session = db
      .prepare(
        `
          SELECT *
          FROM sessions
          WHERE id = ?
        `,
      )
      .get(data.sessionId) as SessionRow | undefined;

    if (!session) throw new Error("Session not found");
    if (session.status !== "Running")
      throw new Error("Session already finished");

    const device = db
      .prepare(
        `
          SELECT *
          FROM devices
          WHERE id = ?
        `,
      )
      .get(session.deviceId) as DeviceRow | undefined;

    if (!device) throw new Error("Device not found");

    // If paused, resume bookkeeping first (add paused minutes up to now, and clear pausedAt)
    if (session.pausedAt) {
      const pausedAt = new Date(session.pausedAt);
      const now = new Date();
      const pausedMinutesAdd = Math.max(
        0,
        Math.ceil((now.getTime() - pausedAt.getTime()) / 60000),
      );
      const newPausedMinutes =
        Number(session.pausedMinutes || 0) + pausedMinutesAdd;

      db.prepare(
        `UPDATE sessions SET pausedAt = NULL, pausedMinutes = ? WHERE id = ?`,
      ).run(newPausedMinutes, session.id);

      session.pausedAt = null;
      session.pausedMinutes = newPausedMinutes;
    }

    const endTime = new Date();
    const startTime = new Date(session.startTime);

    const rawMinutes = Math.max(
      1,
      Math.ceil((endTime.getTime() - startTime.getTime()) / 60000),
    );

    const pausedMinutes = Math.max(0, Number(session.pausedMinutes || 0));
    const billableRaw = Math.max(1, rawMinutes - pausedMinutes);

    const rounded = roundMinutes(billableRaw, settings.roundingMode);
    const minutes = Math.max(settings.minimumMinutes, rounded);

    const sessionType = session.sessionType || "timed";
    const fixedPrice = Math.max(0, Number(session.fixedPrice || 0));
    const hourlyRate = Math.max(0, Number(device.price || 0));
    const gameRounds = Math.max(0, Math.floor(Number(session.gameRounds || 0)));
    const consoleRoundSession =
      isPlayStationDevice(device.type, device.name) && sessionType === "round";
    const consoleUnit = consoleRoundUnitPrice(device.type, device.name);

    const baseTotal = consoleRoundSession
      ? Number((gameRounds * consoleUnit).toFixed(2))
      : sessionType === "round"
        ? Number(fixedPrice.toFixed(2))
        : timedLiveCharge(session, device, endTime);

    const vipPricing = applyVipDiscount(db, session.playerId, baseTotal);

    const total = vipPricing.total;

    let walletPaid = 0;
    let debtAdded = 0;
    let cashPaid = 0;
    let paymentMethod = "Cash";

    const guestPaymentMethod =
      data.guestPaymentMethod ?? settings.defaultGuestPayment;

    const transaction = db.transaction(() => {
      if (session.playerId) {
        const player = db
          .prepare(
            `
              SELECT *
              FROM players
              WHERE id = ?
            `,
          )
          .get(session.playerId) as PlayerRow | undefined;

        if (!player) throw new Error("Player not found");

        const playerPaymentMethod = session.roundGroupId
          ? "wallet"
          : data.playerPaymentMethod || "wallet";

        if (playerPaymentMethod === "cash") {
          cashPaid = total;
          paymentMethod = "Cash";
        } else {
          const currentWallet = Math.max(0, Number(player.walletBalance || 0));
          walletPaid = Math.min(currentWallet, total);
          debtAdded = total - walletPaid;

          const newWallet = currentWallet - walletPaid;
          const newDebt = Number(player.debtBalance || 0) + debtAdded;

          db.prepare(
            `
              UPDATE players
              SET walletBalance = ?, debtBalance = ?
              WHERE id = ?
            `,
          ).run(newWallet, newDebt, player.id);

          db.prepare(
            `
              INSERT INTO wallet_transactions
              (playerId, sessionId, type, amount, walletChange, debtChange, note, shiftId, staffUserId)
              VALUES
              (?, ?, 'SESSION_CHARGE', ?, ?, ?, ?, ?, ?)
            `,
          ).run(
            player.id,
            session.id,
            total,
            -walletPaid,
            debtAdded,
            `Session on ${device.name}`,
            shift.id,
            staffUserId,
          );

          paymentMethod = debtAdded > 0 ? "Wallet + Debt" : "Wallet";
        }
      } else if (guestPaymentMethod === "debt") {
        debtAdded = total;
        paymentMethod = "Guest Debt";

        db.prepare(
          `
            INSERT INTO guest_debts
            (sessionId, guestName, phone, identityNotes, amount, paidAmount, status, note, source, shiftId, staffUserId)
            VALUES
            (?, ?, ?, ?, ?, 0, 'Open', ?, 'session', ?, ?)
          `,
        ).run(
          session.id,
          session.customerName || "Guest",
          session.guestPhone || "",
          session.guestNotes || "",
          total,
          `Session on ${device.name}`,
          shift.id,
          staffUserId,
        );
      } else {
        cashPaid = total;
        paymentMethod = "Cash";
      }

      db.prepare(
        `
          UPDATE sessions
          SET
            endTime = ?,
            duration = ?,
            totalPrice = ?,
            status = 'Finished',
            paymentMethod = ?,
            walletPaid = ?,
            debtAdded = ?,
            cashPaid = ?,
            pausedMinutes = ?,
            shiftId = ?,
            staffUserId = ?
          WHERE id = ?
        `,
      ).run(
        endTime.toISOString(),
        minutes,
        total.toFixed(2),
        paymentMethod,
        walletPaid,
        debtAdded,
        cashPaid,
        pausedMinutes,
        shift.id,
        staffUserId,
        session.id,
      );

      db.prepare(
        `
          UPDATE devices
          SET status = 'Available'
          WHERE id = ?
        `,
      ).run(session.deviceId);
    });

    transaction();

    const queuedSession = session.roundGroupId
      ? advanceRoundQueue(db, Number(session.roundGroupId), session.deviceId)
      : null;

    audit(db, {
      action: "SESSION_ENDED",
      entity: "sessions",
      entityId: session.id,
      details: JSON.stringify({
        minutes,
        total,
        paymentMethod,
        pausedMinutes,
        sessionType,
        fixedPrice: sessionType === "round" ? fixedPrice : 0,
        gameRounds: consoleRoundSession ? gameRounds : undefined,
        consoleUnit: consoleRoundSession ? consoleUnit : undefined,
      }),
    });

    return {
      minutes,
      total: total.toFixed(2),
      paymentMethod,
      walletPaid: walletPaid.toFixed(2),
      debtAdded: debtAdded.toFixed(2),
      cashPaid: cashPaid.toFixed(2),
      pausedMinutes: String(pausedMinutes),
      sessionType,
      gameRounds: consoleRoundSession ? gameRounds : undefined,
      queuedSession,
      receipt: {
        sessionId: session.id,
        deviceName: device.name,
        customerName: session.customerName,
        startTime: session.startTime,
        endTime: endTime.toISOString(),
        minutes,
        total: total.toFixed(2),
        currency: settings.currency,
        paymentMethod,
        walletPaid: walletPaid.toFixed(2),
        debtAdded: debtAdded.toFixed(2),
        cashPaid: cashPaid.toFixed(2),
        hourlyRate,
        isVip: vipPricing.isVip,
        discountPercent: vipPricing.discountPercent,
        gameRounds: consoleRoundSession ? gameRounds : null,
        roundUnit: consoleRoundSession ? consoleUnit : null,
      },
    };
  });

  /*
  |--------------------------------------------------------------------------
  | Guest debts v2
  |--------------------------------------------------------------------------
  */

  registerHandler(
    "finance:get-guest-debts",
    (_event, query: GuestDebtQuery | undefined) => {
      const q = (query?.query || "").trim().toLowerCase();
      const status = query?.status || "Open";
      const start = query?.start ? String(query.start) : "";
      const end = query?.end ? String(query.end) : "";
      const limit = Math.min(500, Math.max(20, Number(query?.limit || 200)));

      const where: string[] = [];
      const params: unknown[] = [];

      if (status !== "All") {
        where.push(`status = ?`);
        params.push(status);
      }

      if (q) {
        where.push(`(LOWER(guestName) LIKE ? OR LOWER(phone) LIKE ?)`);
        params.push(`%${q}%`, `%${q}%`);
      }

      if (start) {
        where.push(`datetime(createdAt) >= datetime(?)`);
        params.push(start);
      }

      if (end) {
        where.push(`datetime(createdAt) <= datetime(?)`);
        params.push(end);
      }

      const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

      const rows = db
        .prepare(
          `
          SELECT
            *,
            (amount - paidAmount) AS remaining
          FROM guest_debts
          ${whereSql}
          ORDER BY id DESC
          LIMIT ${limit}
        `,
        )
        .all(...params);

      return rows;
    },
  );

  // Staff can collect/settle (partial or full)
  registerHandler(
    "finance:settle-guest-debt",
    (_event, data: SettleGuestDebtData) => {
      const staffUserId = requireStaff(db, "FINANCE_SETTLE_GUEST_DEBT");
      const shift = requireOpenShiftForCurrentStaff(db);

      const debtId = Number(data.debtId);
      const paidAmount = Number(data.paidAmount);

      if (!debtId) throw new Error("Debt ID is required");
      if (!Number.isFinite(paidAmount) || paidAmount <= 0)
        throw new Error("Invalid paid amount");

      const debt = db
        .prepare(
          `
          SELECT *
          FROM guest_debts
          WHERE id = ?
        `,
        )
        .get(debtId) as GuestDebtRow | undefined;

      if (!debt) throw new Error("Guest debt not found");
      if (debt.status !== "Open") throw new Error("Debt already settled");

      const currentPaid = Number(debt.paidAmount || 0);
      const remaining = Math.max(0, Number(debt.amount || 0) - currentPaid);

      if (paidAmount > remaining)
        throw new Error("Paid amount exceeds remaining");

      const newPaid = currentPaid + paidAmount;
      const newRemaining = Math.max(0, Number(debt.amount || 0) - newPaid);

      const settledAt = newRemaining === 0 ? toIsoNow() : null;
      const nextStatus = newRemaining === 0 ? "Paid" : "Open";

      db.prepare(
        `
        UPDATE guest_debts
        SET
          paidAmount = ?,
          status = ?,
          settledAt = COALESCE(?, settledAt),
          note = COALESCE(?, note)
        WHERE id = ?
      `,
      ).run(newPaid, nextStatus, settledAt, data.note?.trim() || null, debtId);

      db.prepare(
        `INSERT INTO guest_debt_payments
         (guestDebtId, amount, shiftId, staffUserId, note, paidAt)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        debtId,
        paidAmount,
        shift.id,
        staffUserId,
        data.note?.trim() || "",
        toIsoNow(),
      );

      audit(db, {
        action: "GUEST_DEBT_COLLECTED",
        entity: "guest_debts",
        entityId: debtId,
        details: JSON.stringify({
          guestName: debt.guestName,
          collected: paidAmount,
          totalAmount: debt.amount,
          remaining: newRemaining,
          status: nextStatus,
        }),
      });

      return {
        id: debtId,
        collected: paidAmount,
        paidAmount: newPaid,
        remaining: newRemaining,
        status: nextStatus,
        settledAt,
      };
    },
  );

  // Admin only: add a manual guest debt (not linked to session)
  registerHandler(
    "finance:add-guest-debt",
    (_event, data: AddGuestDebtData) => {
      const staffUserId = requireAdmin(db, "FINANCE_ADD_GUEST_DEBT");
      const shift = requireOpenShiftForCurrentStaff(db);

      const guestName = String(data.guestName || "").trim();
      const phone = String(data.phone || "").trim();
      const identityNotes = String(data.identityNotes || "").trim();
      const amount = Number(data.amount);
      const note = String(data.note || "").trim();

      if (!guestName) throw new Error("Guest name is required");
      if (!Number.isFinite(amount) || amount <= 0)
        throw new Error("Invalid amount");

      const result = db
        .prepare(
          `
          INSERT INTO guest_debts
            (sessionId, guestName, phone, identityNotes, amount, paidAmount, status, note, source, shiftId, staffUserId)
          VALUES
            (NULL, ?, ?, ?, ?, 0, 'Open', ?, 'manual', ?, ?)
        `,
        )
        .run(
          guestName,
          phone,
          identityNotes,
          amount,
          note || null,
          shift.id,
          staffUserId,
        );

      audit(db, {
        action: "GUEST_DEBT_CREATED",
        entity: "guest_debts",
        entityId: Number(result.lastInsertRowid),
        details: JSON.stringify({ guestName, phone, amount, source: "manual" }),
      });

      return { id: Number(result.lastInsertRowid), changes: result.changes };
    },
  );
}


