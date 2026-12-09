import { ipcMain } from "electron";
import {
  audit,
  getCurrentStaffUserId,
  requireAdmin,
  requireStaff,
} from "./staff";

type SqliteRunResult = { lastInsertRowid?: number | bigint; changes?: number };

type SqliteStatement = {
  get: (...params: unknown[]) => Record<string, unknown> | undefined;
  all: (...params: unknown[]) => Record<string, unknown>[];
  run: (...params: unknown[]) => SqliteRunResult;
};

type SqliteDatabase = {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
  transaction: <T>(fn: () => T) => () => T;
};

type ShiftRow = ActiveShiftContext & {
  openingCash: number;
  openedAt: string;
  closedAt?: string | null;
  actualCash?: number | null;
  expectedCash?: number | null;
  difference?: number | null;
  status?: string;
  staffName?: string;
  staffRole?: string;
};

type BillingTransactionRow = Record<string, unknown>;
type BillingLedgerRow = Record<string, unknown>;
type ExpenseRow = Record<string, unknown> & { id?: number; title?: string; amount?: number };

type AddExpenseData = {
  title: string;
  category: string;
  amount: number;
  note?: string;
  spentAt?: string;
};

type OpenShiftData = {
  openingCash: number;
};

type CloseShiftData = {
  actualCash: number;
};

type BillingTransactionsQuery = {
  range?: "today" | "week" | "month" | "custom";
  start?: string;
  end?: string;
  staffUserId?: number | null;
  shiftId?: number | null;
  type?: string;
  payment?: string;
  search?: string;
  limit?: number;
  offset?: number;
  newestFirst?: boolean;
};

function registerHandler(channel: string, handler: Parameters<typeof ipcMain.handle>[1]) {
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, handler);
}

function getNumber(value: unknown) {
  return Number(value || 0);
}

type SaleProductRow = {
  name: string;
  quantity: number;
  image: string | null;
};

function loadSaleProducts(db: SqliteDatabase, saleIds: number[]) {
  const map = new Map<number, SaleProductRow[]>();
  if (!saleIds.length) return map;
  const placeholders = saleIds.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT sale_items.saleId AS saleId,
              sale_items.quantity AS quantity,
              products.name AS name
       FROM sale_items
       LEFT JOIN products ON products.id = sale_items.productId
       WHERE sale_items.saleId IN (${placeholders})
       ORDER BY sale_items.id ASC`,
    )
    .all(...saleIds) as Array<{
      saleId: number;
      quantity: number;
      name?: string | null;
    }>;
  for (const row of rows) {
    const saleId = Number(row.saleId);
    const list = map.get(saleId) || [];
    list.push({
      name: String(row.name || "Product"),
      quantity: getNumber(row.quantity) || 1,
      image: null,
    });
    map.set(saleId, list);
  }
  return map;
}

export type ActiveShiftContext = {
  id: number;
  staffUserId: number;
  openedAt: string;
};

export function requireOpenShiftForCurrentStaff(db: { prepare: (sql: string) => { get: (...params: unknown[]) => unknown } }): ActiveShiftContext {
  const currentStaffUserId = getCurrentStaffUserId();
  if (!currentStaffUserId) throw new Error("UNAUTHORIZED");

  const shift = db
    .prepare(
      `SELECT id, staffUserId, openedAt
       FROM cash_shifts
       WHERE status = 'Open'
       ORDER BY id DESC
       LIMIT 1`,
    )
    .get() as ActiveShiftContext | undefined;

  if (!shift) throw new Error("SHIFT_REQUIRED");
  if (Number(shift.staffUserId) !== Number(currentStaffUserId)) {
    throw new Error("SHIFT_OWNED_BY_ANOTHER_STAFF");
  }
  return shift;
}

export function registerBillingHandlers(db: SqliteDatabase) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Other',
      amount REAL NOT NULL DEFAULT 0,
      note TEXT,
      spentAt TEXT NOT NULL,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const expenseColumns = db
    .prepare("PRAGMA table_info(expenses)")
    .all() as Array<{ name: string }>;
  const expenseColumnNames = new Set(
    expenseColumns.map((column) => column.name),
  );
  if (!expenseColumnNames.has("shiftId"))
    db.exec(`ALTER TABLE expenses ADD COLUMN shiftId INTEGER;`);
  if (!expenseColumnNames.has("staffUserId"))
    db.exec(`ALTER TABLE expenses ADD COLUMN staffUserId INTEGER;`);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_expenses_spent_at ON expenses(spentAt);
    CREATE INDEX IF NOT EXISTS idx_expenses_spent_at_id ON expenses(spentAt DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_expenses_billing_date ON expenses(datetime(spentAt), id DESC);
    CREATE INDEX IF NOT EXISTS idx_expenses_category ON expenses(category);
    CREATE INDEX IF NOT EXISTS idx_expenses_shift ON expenses(shiftId);
    CREATE INDEX IF NOT EXISTS idx_expenses_staff ON expenses(staffUserId);
    CREATE INDEX IF NOT EXISTS idx_sessions_billing_date ON sessions(status, datetime(endTime), id DESC);
    CREATE INDEX IF NOT EXISTS idx_sales_billing_date ON sales(status, datetime(createdAt), id DESC);
    CREATE INDEX IF NOT EXISTS idx_wallet_billing_type_date ON wallet_transactions(type, datetime(createdAt), id DESC);
    CREATE INDEX IF NOT EXISTS idx_guest_debt_payments_billing_date ON guest_debt_payments(datetime(paidAt), id DESC);
    CREATE INDEX IF NOT EXISTS idx_cs_map_events_billing_date ON cs_map_events(datetime(createdAt), id DESC);
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS cash_shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staffUserId INTEGER NOT NULL,
      openingCash REAL NOT NULL DEFAULT 0,
      openedAt TEXT NOT NULL,
      closedAt TEXT,
      actualCash REAL,
      expectedCash REAL,
      difference REAL,
      status TEXT NOT NULL DEFAULT 'Open',
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

      FOREIGN KEY (staffUserId)
        REFERENCES staff_users(id)
    );
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_cash_shifts_status ON cash_shifts(status);
    CREATE INDEX IF NOT EXISTS idx_cash_shifts_opened ON cash_shifts(openedAt);
    CREATE INDEX IF NOT EXISTS idx_cash_shifts_staff ON cash_shifts(staffUserId);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_shifts_single_open
      ON cash_shifts(status)
      WHERE status = 'Open';
  `);

  const loadOpenShiftRow = () =>
    db
      .prepare(
        `
          SELECT
            cash_shifts.*,
            staff_users.name AS staffName,
            staff_users.role AS staffRole
          FROM cash_shifts
          INNER JOIN staff_users
            ON staff_users.id = cash_shifts.staffUserId
          WHERE cash_shifts.status = 'Open'
          ORDER BY cash_shifts.id DESC
          LIMIT 1
        `,
      )
      .get() as ShiftRow | undefined;

  const calculateShiftTotals = (
    shiftId: number,
    openedAt: string,
    closedAt?: string | null,
  ) => {
    const endFilter = closedAt ? " AND datetime(%COLUMN%) <= datetime(?)" : "";
    const rangeParams = closedAt ? [openedAt, closedAt] : [openedAt];

    const sumForRange = (
      table: string,
      valueColumn: string,
      dateColumn: string,
      extraWhere: string,
    ) => {
      const upperBound = endFilter.replace("%COLUMN%", dateColumn);
      const row = db
        .prepare(
          `SELECT COALESCE(SUM(${valueColumn}), 0) AS total
           FROM ${table}
           WHERE ${extraWhere}
             AND (
               shiftId = ?
               OR datetime(${dateColumn}) >= datetime(?)${upperBound}
             )`,
        )
        .get(shiftId, ...rangeParams) as { total: number };
      return getNumber(row?.total);
    };

    const countForRange = (
      table: string,
      dateColumn: string,
      extraWhere: string,
    ) => {
      const upperBound = endFilter.replace("%COLUMN%", dateColumn);
      const row = db
        .prepare(
          `SELECT COUNT(*) AS total
           FROM ${table}
           WHERE ${extraWhere}
             AND (
               shiftId = ?
               OR datetime(${dateColumn}) >= datetime(?)${upperBound}
             )`,
        )
        .get(shiftId, ...rangeParams) as { total: number };
      return getNumber(row?.total);
    };

    const isPlayStationDeviceSql = `(
      LOWER(COALESCE(devices.type, '') || ' ' || COALESCE(devices.name, '')) LIKE '%playstation%'
      OR LOWER(COALESCE(devices.type, '') || ' ' || COALESCE(devices.name, '')) LIKE '%ps5%'
      OR LOWER(COALESCE(devices.type, '') || ' ' || COALESCE(devices.name, '')) LIKE '%ps4%'
      OR LOWER(COALESCE(devices.type, '')) LIKE 'ps%'
    )`;
    const isPcDeviceSql = `NOT ${isPlayStationDeviceSql}`;

    const sumSessionsForRange = (valueColumn: string, extraWhere: string) => {
      const upperBound = endFilter.replace("%COLUMN%", "sessions.endTime");
      const row = db
        .prepare(
          `SELECT COALESCE(SUM(sessions.${valueColumn}), 0) AS total
           FROM sessions
           LEFT JOIN devices ON devices.id = sessions.deviceId
           WHERE ${extraWhere}
             AND (
               sessions.shiftId = ?
               OR datetime(sessions.endTime) >= datetime(?)${upperBound}
             )`,
        )
        .get(shiftId, ...rangeParams) as { total: number };
      return getNumber(row?.total);
    };

    const countSessionsForRange = (extraWhere: string) => {
      const upperBound = endFilter.replace("%COLUMN%", "sessions.endTime");
      const row = db
        .prepare(
          `SELECT COUNT(*) AS total
           FROM sessions
           LEFT JOIN devices ON devices.id = sessions.deviceId
           WHERE ${extraWhere}
             AND (
               sessions.shiftId = ?
               OR datetime(sessions.endTime) >= datetime(?)${upperBound}
             )`,
        )
        .get(shiftId, ...rangeParams) as { total: number };
      return getNumber(row?.total);
    };

    const finishedSessions =
      "sessions.status = 'Finished' AND sessions.endTime IS NOT NULL";
    const timedPcSessions = `${finishedSessions} AND (sessions.sessionType IS NULL OR sessions.sessionType != 'round') AND ${isPcDeviceSql}`;
    const fixedRoundSessions = `${finishedSessions} AND sessions.sessionType = 'round' AND ${isPcDeviceSql}`;
    const playstationSessions = `${finishedSessions} AND ${isPlayStationDeviceSql}`;
    const completedSales = "status = 'Completed'";

    const timedSessionCash = sumSessionsForRange(
      "cashPaid",
      `${timedPcSessions} AND sessions.cashPaid > 0`,
    );
    const timedSessionWallet = sumSessionsForRange(
      "walletPaid",
      `${timedPcSessions} AND sessions.walletPaid > 0`,
    );
    const timedSessionDebt = sumSessionsForRange(
      "debtAdded",
      `${timedPcSessions} AND sessions.debtAdded > 0`,
    );
    const roundCash = sumSessionsForRange(
      "cashPaid",
      `${fixedRoundSessions} AND sessions.cashPaid > 0`,
    );
    const roundWallet = sumSessionsForRange(
      "walletPaid",
      `${fixedRoundSessions} AND sessions.walletPaid > 0`,
    );
    const roundDebt = sumSessionsForRange(
      "debtAdded",
      `${fixedRoundSessions} AND sessions.debtAdded > 0`,
    );
    const roundCount = countSessionsForRange(fixedRoundSessions);
    const playstationCash = sumSessionsForRange(
      "cashPaid",
      `${playstationSessions} AND sessions.cashPaid > 0`,
    );
    const playstationWallet = sumSessionsForRange(
      "walletPaid",
      `${playstationSessions} AND sessions.walletPaid > 0`,
    );
    const playstationDebt = sumSessionsForRange(
      "debtAdded",
      `${playstationSessions} AND sessions.debtAdded > 0`,
    );
    const playstationCount = countSessionsForRange(playstationSessions);
    const sessionCash = timedSessionCash + roundCash + playstationCash;
    const storeCash = sumForRange(
      "sales",
      "cashPaid",
      "createdAt",
      `${completedSales} AND cashPaid > 0`,
    );
    const storeWallet = sumForRange(
      "sales",
      "walletPaid",
      "createdAt",
      `${completedSales} AND walletPaid > 0`,
    );
    const storeDebt = sumForRange(
      "sales",
      "debtAdded",
      "createdAt",
      `${completedSales} AND debtAdded > 0`,
    );
    const storeSales = sumForRange(
      "sales",
      "total",
      "createdAt",
      `${completedSales} AND total > 0`,
    );
    const walletTopUps = sumForRange(
      "wallet_transactions",
      "amount",
      "createdAt",
      "type = 'TOP_UP' AND amount > 0",
    );
    const playerDebtCash = sumForRange(
      "wallet_transactions",
      "amount",
      "createdAt",
      "type = 'PLAYER_DEBT_PAYMENT' AND amount > 0",
    );
    const expenses = sumForRange("expenses", "amount", "spentAt", "amount > 0");

    const linkedDebtPayments = db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) AS total
         FROM guest_debt_payments
         WHERE shiftId = ?`,
      )
      .get(shiftId) as { total: number };

    let guestDebtCash = getNumber(linkedDebtPayments?.total);
    if (guestDebtCash === 0) {
      const auditUpperBound = closedAt
        ? " AND datetime(createdAt) <= datetime(?)"
        : "";
      const debtAuditRows = db
        .prepare(
          `SELECT details
           FROM audit_log
           WHERE action = 'GUEST_DEBT_COLLECTED'
             AND datetime(createdAt) >= datetime(?)${auditUpperBound}`,
        )
        .all(...rangeParams) as Array<{ details?: string | null }>;

      guestDebtCash = debtAuditRows.reduce((total, row) => {
        try {
          const details = JSON.parse(row.details || "{}");
          return total + getNumber(details.collected);
        } catch {
          return total;
        }
      }, 0);
    }

    const cashCollected =
      sessionCash + storeCash + walletTopUps + playerDebtCash + guestDebtCash;
    const walletCharged =
      timedSessionWallet + roundWallet + playstationWallet + storeWallet;
    const debtAdded =
      timedSessionDebt + roundDebt + playstationDebt + storeDebt;

    return {
      sessionCash,
      timedSessionCash,
      timedSessionWallet,
      timedSessionDebt,
      roundCash,
      roundWallet,
      roundDebt,
      roundCount,
      playstationCash,
      playstationWallet,
      playstationDebt,
      playstationCount,
      storeCash,
      storeWallet,
      storeDebt,
      storeSales,
      walletTopUps,
      playerDebtCash,
      guestDebtCash,
      cashCollected,
      walletCharged,
      debtAdded,
      expenses,
    };
  };

  const enrichShift = (shift: ShiftRow | null | undefined) => {
    if (!shift) return null;
    const totals = calculateShiftTotals(
      Number(shift.id),
      shift.openedAt,
      shift.closedAt,
    );
    const openingCash = getNumber(shift.openingCash);
    const expectedCash =
      shift.status === "Closed" && shift.expectedCash !== null
        ? getNumber(shift.expectedCash)
        : openingCash + totals.cashCollected - totals.expenses;

    return {
      ...shift,
      openingCash,
      actualCash:
        shift.actualCash === null ? null : getNumber(shift.actualCash),
      expectedCash,
      difference:
        shift.difference === null || shift.difference === undefined
          ? null
          : getNumber(shift.difference),
      ...totals,
    };
  };

  registerHandler("billing:get-current-shift", () => {
    return enrichShift(loadOpenShiftRow());
  });

  registerHandler("billing:open-shift", (_event, data: OpenShiftData) => {
    const staffUserId = requireStaff(db, "BILLING_OPEN_SHIFT");
    const openingCash = Number(data?.openingCash);

    if (!Number.isFinite(openingCash) || openingCash < 0) {
      throw new Error("Invalid opening cash");
    }
    if (loadOpenShiftRow()) {
      throw new Error("SHIFT_ALREADY_OPEN");
    }

    const openedAt = new Date().toISOString();
    const result = db
      .prepare(
        `INSERT INTO cash_shifts (staffUserId, openingCash, openedAt, status)
         VALUES (?, ?, ?, 'Open')`,
      )
      .run(staffUserId, openingCash, openedAt);

    audit(db, {
      action: "SHIFT_OPENED",
      entity: "cash_shifts",
      entityId: Number(result.lastInsertRowid),
      details: JSON.stringify({ openingCash, openedAt }),
    });

    return enrichShift(loadOpenShiftRow());
  });

  registerHandler("billing:close-shift", (_event, data: CloseShiftData) => {
    const staffUserId = requireStaff(db, "BILLING_CLOSE_SHIFT");
    const actualCash = Number(data?.actualCash);
    const shift = loadOpenShiftRow();

    if (!shift) throw new Error("NO_OPEN_SHIFT");
    if (Number(shift.staffUserId) !== Number(staffUserId)) {
      throw new Error("SHIFT_OWNED_BY_ANOTHER_STAFF");
    }
    if (!Number.isFinite(actualCash) || actualCash < 0) {
      throw new Error("Invalid actual cash");
    }

    const closedAt = new Date().toISOString();
    const totals = calculateShiftTotals(
      Number(shift.id),
      shift.openedAt,
      closedAt,
    );
    const expectedCash =
      getNumber(shift.openingCash) + totals.cashCollected - totals.expenses;
    const difference = actualCash - expectedCash;

    db.prepare(
      `UPDATE cash_shifts
       SET closedAt = ?, actualCash = ?, expectedCash = ?, difference = ?, status = 'Closed'
       WHERE id = ? AND status = 'Open'`,
    ).run(closedAt, actualCash, expectedCash, difference, shift.id);

    audit(db, {
      action: "SHIFT_CLOSED",
      entity: "cash_shifts",
      entityId: shift.id,
      details: JSON.stringify({
        actualCash,
        expectedCash,
        difference,
        closedAt,
      }),
    });

    const closedShift = db
      .prepare(
        `SELECT cash_shifts.*, staff_users.name AS staffName, staff_users.role AS staffRole
         FROM cash_shifts
         INNER JOIN staff_users ON staff_users.id = cash_shifts.staffUserId
         WHERE cash_shifts.id = ?`,
      )
      .get(shift.id) as ShiftRow | undefined;

    return enrichShift(closedShift);
  });

  registerHandler("billing:get-shift-history", () => {
    return db
      .prepare(
        `SELECT
           cash_shifts.*,
           staff_users.name AS staffName,
           staff_users.role AS staffRole
         FROM cash_shifts
         INNER JOIN staff_users
           ON staff_users.id = cash_shifts.staffUserId
         WHERE cash_shifts.status = 'Closed'
         ORDER BY datetime(cash_shifts.closedAt) DESC, cash_shifts.id DESC
         LIMIT 100`,
      )
      .all()
      .map((shift) => enrichShift(shift as ShiftRow));
  });

  registerHandler("billing:get-summary", () => {
    const sessions = db
      .prepare(
        `
          SELECT
            COALESCE(SUM(CAST(totalPrice AS REAL)), 0) AS earnedRevenue,
            COALESCE(SUM(cashPaid), 0) AS cashPaid,
            COALESCE(SUM(walletPaid), 0) AS walletPaid,
            COALESCE(SUM(debtAdded), 0) AS debtAdded
          FROM sessions
          WHERE status = 'Finished'
        `,
      )
      .get();

    const tournaments = db
      .prepare(
        `
          SELECT
            COALESCE(SUM(entryFee), 0) AS earnedRevenue,
            COALESCE(SUM(walletPaid), 0) AS walletPaid,
            COALESCE(SUM(debtAdded), 0) AS debtAdded
          FROM tournament_participants
        `,
      )
      .get();

    const storeSales = db
      .prepare(
        `
          SELECT
            COALESCE(SUM(total), 0) AS earnedRevenue,
            COALESCE(SUM(cashPaid), 0) AS cashPaid,
            COALESCE(SUM(walletPaid), 0) AS walletPaid,
            COALESCE(SUM(debtAdded), 0) AS debtAdded
          FROM sales
          WHERE status = 'Completed'
        `,
      )
      .get();

    const topUps = db
      .prepare(
        `
          SELECT COALESCE(SUM(amount), 0) AS total
          FROM wallet_transactions
          WHERE type = 'TOP_UP'
        `,
      )
      .get();

    const playerBalances = db
      .prepare(
        `
          SELECT
            COALESCE(SUM(walletBalance), 0) AS walletBalance,
            COALESCE(SUM(debtBalance), 0) AS debtBalance
          FROM players
          WHERE deletedAt IS NULL
        `,
      )
      .get();

    const guestDebts = db
      .prepare(
        `
          SELECT
            COALESCE(SUM(CASE WHEN status = 'Open' THEN (amount - COALESCE(paidAmount,0)) ELSE 0 END), 0) AS openDebt,
            COALESCE(SUM(CASE WHEN status = 'Paid' THEN COALESCE(paidAmount, amount) ELSE 0 END), 0) AS collectedDebt
          FROM guest_debts
        `,
      )
      .get();

    const expenses = db
      .prepare(
        `
          SELECT COALESCE(SUM(amount), 0) AS total
          FROM expenses
        `,
      )
      .get();

    const sessionRevenue = getNumber(sessions?.earnedRevenue);
    const tournamentRevenue = getNumber(tournaments?.earnedRevenue);
    const storeRevenue = getNumber(storeSales?.earnedRevenue);

    const totalTopUps = getNumber(topUps?.total);
    const cashSessions = getNumber(sessions?.cashPaid);
    const cashStore = getNumber(storeSales?.cashPaid);
    const guestDebtCollected = getNumber(guestDebts?.collectedDebt);
    const totalExpenses = getNumber(expenses?.total);

    const cashInflow =
      totalTopUps + cashSessions + cashStore + guestDebtCollected;
    const netCash = cashInflow - totalExpenses;

    const playerDebt = getNumber(playerBalances?.debtBalance);
    const guestOpenDebt = getNumber(guestDebts?.openDebt);

    return {
      sessionRevenue,
      tournamentRevenue,
      storeRevenue,
      earnedRevenue: sessionRevenue + tournamentRevenue + storeRevenue,

      walletTopUps: totalTopUps,
      cashSessions,
      cashStore,

      sessionWalletPaid: getNumber(sessions?.walletPaid),
      sessionDebtAdded: getNumber(sessions?.debtAdded),

      tournamentWalletPaid: getNumber(tournaments?.walletPaid),
      tournamentDebtAdded: getNumber(tournaments?.debtAdded),

      storeWalletPaid: getNumber(storeSales?.walletPaid),
      storeDebtAdded: getNumber(storeSales?.debtAdded),

      walletLiability: getNumber(playerBalances?.walletBalance),

      playerDebt,
      guestOpenDebt,
      totalOutstandingDebt: playerDebt + guestOpenDebt,

      guestDebtCollected,
      cashInflow,
      expenses: totalExpenses,
      netCash,
    };
  });

  registerHandler("billing:get-daily-revenue", () => {
    const sessionDays = db
      .prepare(
        `
          SELECT
            date(endTime) AS day,
            COALESCE(SUM(CAST(totalPrice AS REAL)), 0) AS sessionRevenue,
            COALESCE(SUM(cashPaid), 0) AS cashPaid,
            COALESCE(SUM(walletPaid), 0) AS walletPaid,
            COALESCE(SUM(debtAdded), 0) AS debtAdded
          FROM sessions
          WHERE status = 'Finished' AND endTime IS NOT NULL
          GROUP BY date(endTime)
          ORDER BY day DESC
          LIMIT 30
        `,
      )
      .all();

    const tournamentDays = db
      .prepare(
        `
          SELECT
            date(joinedAt) AS day,
            COALESCE(SUM(entryFee), 0) AS tournamentRevenue
          FROM tournament_participants
          GROUP BY date(joinedAt)
          ORDER BY day DESC
          LIMIT 30
        `,
      )
      .all();

    const storeDays = db
      .prepare(
        `
          SELECT
            date(createdAt) AS day,
            COALESCE(SUM(total), 0) AS storeRevenue
          FROM sales
          WHERE status = 'Completed'
          GROUP BY date(createdAt)
          ORDER BY day DESC
          LIMIT 30
        `,
      )
      .all();

    const dayMap = new Map<
      string,
      {
        day: string;
        sessionRevenue: number;
        tournamentRevenue: number;
        storeRevenue: number;
        cashPaid: number;
        walletPaid: number;
        debtAdded: number;
      }
    >();

    for (const row of sessionDays) {
      if (typeof row.day !== "string") continue;
      dayMap.set(row.day, {
        day: row.day,
        sessionRevenue: getNumber(row.sessionRevenue),
        tournamentRevenue: 0,
        storeRevenue: 0,
        cashPaid: getNumber(row.cashPaid),
        walletPaid: getNumber(row.walletPaid),
        debtAdded: getNumber(row.debtAdded),
      });
    }

    for (const row of tournamentDays) {
      if (typeof row.day !== "string") continue;
      const existing = dayMap.get(row.day);
      if (existing)
        existing.tournamentRevenue = getNumber(row.tournamentRevenue);
      else {
        dayMap.set(row.day, {
          day: row.day,
          sessionRevenue: 0,
          tournamentRevenue: getNumber(row.tournamentRevenue),
          storeRevenue: 0,
          cashPaid: 0,
          walletPaid: 0,
          debtAdded: 0,
        });
      }
    }

    for (const row of storeDays) {
      if (typeof row.day !== "string") continue;
      const existing = dayMap.get(row.day);
      if (existing) existing.storeRevenue = getNumber(row.storeRevenue);
      else {
        dayMap.set(row.day, {
          day: row.day,
          sessionRevenue: 0,
          tournamentRevenue: 0,
          storeRevenue: getNumber(row.storeRevenue),
          cashPaid: 0,
          walletPaid: 0,
          debtAdded: 0,
        });
      }
    }

    return Array.from(dayMap.values())
      .map((day) => ({
        ...day,
        totalRevenue:
          day.sessionRevenue + day.tournamentRevenue + day.storeRevenue,
      }))
      .sort((a, b) => b.day.localeCompare(a.day))
      .slice(0, 30);
  });

  registerHandler(
    "billing:get-transactions",
    (_event, query: BillingTransactionsQuery | undefined) => {
      if (!getCurrentStaffUserId()) throw new Error("UNAUTHORIZED");

      const now = new Date();
      const range = query?.range || "today";
      let startDate = new Date(now);
      let endDate = new Date(now);

      if (range === "today") {
        startDate.setHours(0, 0, 0, 0);
        endDate.setHours(23, 59, 59, 999);
      } else if (range === "week") {
        startDate.setDate(startDate.getDate() - 6);
        startDate.setHours(0, 0, 0, 0);
        endDate.setHours(23, 59, 59, 999);
      } else if (range === "month") {
        startDate = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
        endDate.setHours(23, 59, 59, 999);
      } else {
        startDate = query?.start ? new Date(query.start) : new Date(now);
        endDate = query?.end ? new Date(query.end) : new Date(now);
        startDate.setHours(0, 0, 0, 0);
        endDate.setHours(23, 59, 59, 999);
      }

      const startIso = startDate.toISOString();
      const endIso = endDate.toISOString();
      const pageLimit = Math.min(200, Math.max(1, Math.floor(Number(query?.limit) || 50)));
      const pageOffset = Math.max(0, Math.floor(Number(query?.offset) || 0));
      const fetchLimit = query?.limit ? pageOffset + pageLimit : 1000;
      const newestFirst = query?.newestFirst === true;
      const pageOrder = query?.limit && !newestFirst ? "ASC" : "DESC";
      const timestamp = newestFirst ? "julianday" : "datetime";
      const transactions: BillingTransactionRow[] = [];

      function transactionTime(item: BillingTransactionRow) {
        const time = new Date(String(item.occurredAt)).getTime();
        // Match the Sales Ledger's display correction before selecting a page.
        return newestFirst && item.type === "DebtPayment" ? time + 60 * 60 * 1000 : time;
      }

      const sessions = db
        .prepare(
          `SELECT
             sessions.id,
             sessions.shiftId,
             sessions.staffUserId,
             sessions.customerName,
             sessions.sessionType,
             sessions.roundGroupId,
             sessions.startTime,
             sessions.totalPrice,
             sessions.cashPaid,
             sessions.walletPaid,
             sessions.debtAdded,
             sessions.paymentMethod,
             sessions.endTime AS occurredAt,
             devices.name AS deviceName,
             devices.type AS deviceType,
             (
               SELECT cs_map_events.mapName
               FROM cs_map_events
               WHERE datetime(cs_map_events.createdAt) >= datetime(sessions.startTime)
                 AND datetime(cs_map_events.createdAt) <= datetime(COALESCE(sessions.endTime, sessions.startTime))
               ORDER BY cs_map_events.id DESC
               LIMIT 1
             ) AS csMapDuring,
             (
               SELECT cs_map_events.mapName
               FROM cs_map_events
               WHERE (sessions.sessionType = 'round' OR sessions.roundGroupId IS NOT NULL)
                 AND datetime(cs_map_events.createdAt) <= datetime(sessions.startTime)
               ORDER BY datetime(cs_map_events.createdAt) DESC, cs_map_events.id DESC
               LIMIT 1
             ) AS csMapAtStart,
             staff_users.name AS staffName
           FROM sessions
           LEFT JOIN devices ON devices.id = sessions.deviceId
           LEFT JOIN staff_users ON staff_users.id = sessions.staffUserId
           WHERE sessions.status = 'Finished'
             AND sessions.endTime IS NOT NULL
             AND datetime(sessions.endTime) >= datetime(?)
             AND datetime(sessions.endTime) <= datetime(?)
           ORDER BY ${timestamp}(sessions.endTime) ${pageOrder}, sessions.id ${pageOrder}
           LIMIT ?`,
        )
        .all(startIso, endIso, fetchLimit);

      for (const row of sessions) {
        const cashPaid = getNumber(row.cashPaid);
        const walletPaid = getNumber(row.walletPaid);
        const debtAdded = getNumber(row.debtAdded);
        const isRound = row.sessionType === "round" || row.roundGroupId;
        const deviceText = `${row.deviceType || ""} ${row.deviceName || ""}`.toLowerCase();
        const isPlayStation =
          /playstation|ps\s*[0-9]|ps5|ps4/.test(deviceText) ||
          /^ps/.test(String(row.deviceType || "").toLowerCase());
        const csMapName = row.csMapDuring || (isRound ? row.csMapAtStart : null);
        transactions.push({
          id: `session-${row.id}`,
          sourceId: row.id,
          type: isRound ? "Round" : "Session",
          typeLabel: isPlayStation
            ? isRound
              ? "PlayStation round"
              : "PlayStation session"
            : isRound
              ? "Fixed round"
              : "Timed session",
          customer: row.customerName || "Guest",
          details: csMapName
            ? `${row.deviceName || `Session #${row.id}`} - ${csMapName}`
            : row.deviceName || `Session #${row.id}`,
          payment:
            cashPaid > 0 ? "Cash" : debtAdded > 0 ? "Wallet + Debt" : "Wallet",
          revenue: getNumber(row.totalPrice),
          cashMovement: cashPaid,
          walletPaid,
          debtAdded,
          amount: getNumber(row.totalPrice),
          staffUserId: row.staffUserId,
          staffName: row.staffName || "Unassigned",
          shiftId: row.shiftId,
          occurredAt: row.occurredAt,
          startTime: row.startTime,
          deviceType: row.deviceType || null,
          deviceName: row.deviceName || null,
          isPlayStation,
        });
      }

      const sales = db
        .prepare(
          `SELECT
             sales.*,
             players.name AS playerName,
             staff_users.name AS staffName,
             GROUP_CONCAT(
               products.name || CASE
                 WHEN sale_items.quantity = 1 THEN ''
                 ELSE ' x ' || CAST(sale_items.quantity AS TEXT)
               END,
               ', '
             ) AS productNames
           FROM sales
           LEFT JOIN players ON players.id = sales.playerId
           LEFT JOIN staff_users ON staff_users.id = sales.staffUserId
           LEFT JOIN sale_items ON sale_items.saleId = sales.id
           LEFT JOIN products ON products.id = sale_items.productId
           WHERE sales.status = 'Completed'
             AND datetime(sales.createdAt) >= datetime(?)
             AND datetime(sales.createdAt) <= datetime(?)
           GROUP BY sales.id
           ORDER BY ${timestamp}(sales.createdAt) ${pageOrder}, sales.id ${pageOrder}
           LIMIT ?`,
        )
        .all(startIso, endIso, fetchLimit);

      const saleProducts = loadSaleProducts(
        db,
        (sales as Array<{ id: number }>).map((row) => Number(row.id)).filter(Boolean),
      );

      for (const row of sales) {
        const cashPaid = getNumber(row.cashPaid);
        const walletPaid = getNumber(row.walletPaid);
        const debtAdded = getNumber(row.debtAdded);
        transactions.push({
          id: `store-${row.id}`,
          sourceId: row.id,
          type: "Store",
          typeLabel: row.productNames || "Store sale",
          customer: row.playerName || row.customerName || "Walk-in",
          details: row.note || `Sale #${row.id}`,
          payment:
            cashPaid > 0 ? "Cash" : debtAdded > 0 ? "Wallet + Debt" : "Wallet",
          revenue: getNumber(row.total),
          cashMovement: cashPaid,
          walletPaid,
          debtAdded,
          amount: getNumber(row.total),
          staffUserId: row.staffUserId,
          staffName: row.staffName || "Unassigned",
          shiftId: row.shiftId,
          occurredAt: row.createdAt,
          products: saleProducts.get(Number(row.id)) || [],
        });
      }

      const topUps = db
        .prepare(
          `SELECT
             wallet_transactions.*,
             players.name AS playerName,
             staff_users.name AS staffName
           FROM wallet_transactions
           INNER JOIN players ON players.id = wallet_transactions.playerId
           LEFT JOIN staff_users ON staff_users.id = wallet_transactions.staffUserId
           WHERE wallet_transactions.type = 'TOP_UP'
             AND datetime(wallet_transactions.createdAt) >= datetime(?)
             AND datetime(wallet_transactions.createdAt) <= datetime(?)
           ORDER BY ${timestamp}(wallet_transactions.createdAt) ${pageOrder}, wallet_transactions.id ${pageOrder}
           LIMIT ?`,
        )
        .all(startIso, endIso, fetchLimit);

      for (const row of topUps) {
        transactions.push({
          id: `topup-${row.id}`,
          sourceId: row.id,
          type: "WalletTopUp",
          typeLabel: "Wallet top-up",
          customer: row.playerName,
          details: row.note || "Wallet top-up",
          payment: "Cash",
          revenue: 0,
          cashMovement: getNumber(row.amount),
          walletPaid: 0,
          debtAdded: 0,
          amount: getNumber(row.amount),
          staffUserId: row.staffUserId,
          staffName: row.staffName || "Unassigned",
          shiftId: row.shiftId,
          occurredAt: row.createdAt,
        });
      }

      const playerDebtPayments = db
        .prepare(
          `SELECT
             wallet_transactions.*,
             players.name AS playerName,
             staff_users.name AS staffName
           FROM wallet_transactions
           INNER JOIN players ON players.id = wallet_transactions.playerId
           LEFT JOIN staff_users ON staff_users.id = wallet_transactions.staffUserId
           WHERE wallet_transactions.type = 'PLAYER_DEBT_PAYMENT'
             AND datetime(wallet_transactions.createdAt) >= datetime(?)
             AND datetime(wallet_transactions.createdAt) <= datetime(?)
           ORDER BY ${timestamp}(wallet_transactions.createdAt) ${pageOrder}, wallet_transactions.id ${pageOrder}
           LIMIT ?`,
        )
        .all(startIso, endIso, fetchLimit);

      for (const row of playerDebtPayments) {
        transactions.push({
          id: `player-debt-payment-${row.id}`,
          sourceId: row.id,
          type: "DebtPayment",
          typeLabel: "Player debt payment",
          customer: row.playerName,
          details: row.note || "Player debt payment",
          payment: "Cash",
          revenue: 0,
          cashMovement: getNumber(row.amount),
          walletPaid: 0,
          debtAdded: 0,
          amount: getNumber(row.amount),
          staffUserId: row.staffUserId,
          staffName: row.staffName || "Unassigned",
          shiftId: row.shiftId,
          occurredAt: row.createdAt,
        });
      }

      const debtPayments = db
        .prepare(
          `SELECT
             guest_debt_payments.*,
             guest_debts.guestName,
             staff_users.name AS staffName
           FROM guest_debt_payments
           INNER JOIN guest_debts ON guest_debts.id = guest_debt_payments.guestDebtId
           LEFT JOIN staff_users ON staff_users.id = guest_debt_payments.staffUserId
           WHERE datetime(guest_debt_payments.paidAt) >= datetime(?)
             AND datetime(guest_debt_payments.paidAt) <= datetime(?)
           ORDER BY ${timestamp}(guest_debt_payments.paidAt) ${pageOrder}, guest_debt_payments.id ${pageOrder}
           LIMIT ?`,
        )
        .all(startIso, endIso, fetchLimit);

      for (const row of debtPayments) {
        transactions.push({
          id: `debt-payment-${row.id}`,
          sourceId: row.id,
          type: "DebtPayment",
          typeLabel: "Debt payment",
          customer: row.guestName || "Guest",
          details: row.note || `Debt #${row.guestDebtId}`,
          payment: "Cash",
          revenue: 0,
          cashMovement: getNumber(row.amount),
          walletPaid: 0,
          debtAdded: 0,
          amount: getNumber(row.amount),
          staffUserId: row.staffUserId,
          staffName: row.staffName || "Unassigned",
          shiftId: row.shiftId,
          occurredAt: row.paidAt,
        });
      }

      const expenseRows = db
        .prepare(
          `SELECT expenses.*, staff_users.name AS staffName
           FROM expenses
           LEFT JOIN staff_users ON staff_users.id = expenses.staffUserId
           WHERE datetime(expenses.spentAt) >= datetime(?)
             AND datetime(expenses.spentAt) <= datetime(?)
           ORDER BY ${timestamp}(expenses.spentAt) ${pageOrder}, expenses.id ${pageOrder}
           LIMIT ?`,
        )
        .all(startIso, endIso, fetchLimit);

      for (const row of expenseRows) {
        transactions.push({
          id: `expense-${row.id}`,
          sourceId: row.id,
          type: "Expense",
          typeLabel: "Expense",
          customer: row.category || "Other",
          details: row.note || row.title,
          payment: "Cash out",
          revenue: 0,
          cashMovement: -getNumber(row.amount),
          walletPaid: 0,
          debtAdded: 0,
          amount: getNumber(row.amount),
          staffUserId: row.staffUserId,
          staffName: row.staffName || "Unassigned",
          shiftId: row.shiftId,
          occurredAt: row.spentAt,
        });
      }

      const normalizedSearch = String(query?.search || "")
        .trim()
        .toLowerCase();
      const filtered = transactions
        .filter((item) =>
          query?.staffUserId
            ? Number(item.staffUserId) === Number(query.staffUserId)
            : true,
        )
        .filter((item) =>
          query?.shiftId
            ? Number(item.shiftId) === Number(query.shiftId)
            : true,
        )
        .filter((item) =>
          query?.type && query.type !== "All" ? item.type === query.type : true,
        )
        .filter((item) =>
          query?.payment && query.payment !== "All"
            ? item.payment === query.payment
            : true,
        )
        .filter((item) => {
          if (!normalizedSearch) return true;
          return `${item.customer} ${item.details} ${item.staffName}`
            .toLowerCase()
            .includes(normalizedSearch);
        })
        .sort((a, b) => {
          const delta = transactionTime(a) - transactionTime(b);
          return pageOrder === "ASC" ? delta : -delta;
        });

      const totals = filtered.reduce<{
        revenue: number; cashMovement: number; cashIn: number; walletPaid: number;
        debtAdded: number; expenses: number; sessionRevenue: number; storeRevenue: number;
      }>(
        (result, item) => {
          result.revenue += getNumber(item.revenue);
          result.cashMovement += getNumber(item.cashMovement);
          result.cashIn += Math.max(0, getNumber(item.cashMovement));
          result.walletPaid += getNumber(item.walletPaid);
          result.debtAdded += getNumber(item.debtAdded);
          if (item.type === "Expense")
            result.expenses += getNumber(item.amount);
          if (item.type === "Session" || item.type === "Round")
            result.sessionRevenue += getNumber(item.revenue);
          if (item.type === "Store")
            result.storeRevenue += getNumber(item.revenue);
          return result;
        },
        {
          revenue: 0,
          sessionRevenue: 0,
          storeRevenue: 0,
          cashIn: 0,
          cashMovement: 0,
          walletPaid: 0,
          debtAdded: 0,
          expenses: 0,
        },
      );

      const staff = db
        .prepare(
          `SELECT id, name, role
           FROM staff_users
           WHERE active = 1
           ORDER BY name ASC`,
        )
        .all();

      const totalCount = [
        [`SELECT COUNT(*) AS count FROM sessions WHERE status = 'Finished' AND endTime IS NOT NULL AND datetime(endTime) BETWEEN datetime(?) AND datetime(?)`, startIso, endIso],
        [`SELECT COUNT(*) AS count FROM sales WHERE status = 'Completed' AND datetime(createdAt) BETWEEN datetime(?) AND datetime(?)`, startIso, endIso],
        [`SELECT COUNT(*) AS count FROM wallet_transactions WHERE type IN ('TOP_UP', 'PLAYER_DEBT_PAYMENT') AND datetime(createdAt) BETWEEN datetime(?) AND datetime(?)`, startIso, endIso],
        [`SELECT COUNT(*) AS count FROM guest_debt_payments WHERE datetime(paidAt) BETWEEN datetime(?) AND datetime(?)`, startIso, endIso],
        [`SELECT COUNT(*) AS count FROM expenses WHERE datetime(spentAt) BETWEEN datetime(?) AND datetime(?)`, startIso, endIso],
      ].reduce((total, [sql, start, end]) =>
        total + Number((db.prepare(String(sql)).get(start, end) as { count?: number } | undefined)?.count || 0), 0);

      return {
        range: { start: startIso, end: endIso },
        totals,
        transactions: query?.limit
          ? filtered.slice(pageOffset, pageOffset + pageLimit)
          : filtered.slice(0, 1000),
        totalCount,
        staff,
      };
    },
  );

  registerHandler("billing:get-ledger", () => {
    const walletTransactions = db
      .prepare(
        `
          SELECT
            wallet_transactions.id,
            wallet_transactions.type,
            wallet_transactions.amount,
            wallet_transactions.note,
            wallet_transactions.createdAt,
            players.name AS playerName,
            players.username AS playerUsername
          FROM wallet_transactions
          INNER JOIN players
            ON players.id = wallet_transactions.playerId
          ORDER BY wallet_transactions.id DESC
          LIMIT 200
        `,
      )
      .all();

    const cashSessions = db
      .prepare(
        `
          SELECT
            sessions.id,
            sessions.customerName,
            sessions.cashPaid,
            sessions.endTime,
            devices.name AS deviceName
          FROM sessions
          INNER JOIN devices
            ON devices.id = sessions.deviceId
          WHERE sessions.status = 'Finished' AND sessions.cashPaid > 0
          ORDER BY sessions.id DESC
          LIMIT 200
        `,
      )
      .all();

    const cashStore = db
      .prepare(
        `
          SELECT
            sales.id,
            sales.customerName,
            sales.cashPaid,
            sales.createdAt
          FROM sales
          WHERE sales.status = 'Completed' AND sales.cashPaid > 0
          ORDER BY sales.id DESC
          LIMIT 200
        `,
      )
      .all();

    const guestPayments = db
      .prepare(
        `
          SELECT id, guestName, phone,
                 COALESCE(paidAmount, amount) AS amount,
                 settledAt
          FROM guest_debts
          WHERE status = 'Paid'
          ORDER BY id DESC
          LIMIT 200
        `,
      )
      .all();

    const expenses = db
      .prepare(
        `
          SELECT *
          FROM expenses
          ORDER BY datetime(spentAt) DESC, id DESC
          LIMIT 200
        `,
      )
      .all();

    const ledger: BillingLedgerRow[] = [];

    for (const t of walletTransactions) {
      ledger.push({
        id: `wallet-${t.id}`,
        source: "Wallet",
        type: t.type,
        title: t.playerName,
        subtitle: t.note || t.playerUsername,
        amount: getNumber(t.amount),
        direction: t.type === "TOP_UP" ? "In" : "Revenue",
        createdAt: t.createdAt,
      });
    }

    for (const s of cashSessions) {
      ledger.push({
        id: `session-${s.id}`,
        source: "Session",
        type: "CASH_SESSION",
        title: s.customerName || "Guest",
        subtitle: s.deviceName,
        amount: getNumber(s.cashPaid),
        direction: "In",
        createdAt: s.endTime,
      });
    }

    for (const s of cashStore) {
      ledger.push({
        id: `store-${s.id}`,
        source: "Store",
        type: "CASH_SALE",
        title: s.customerName || "Walk-in",
        subtitle: `Sale #${s.id}`,
        amount: getNumber(s.cashPaid),
        direction: "In",
        createdAt: s.createdAt,
      });
    }

    for (const p of guestPayments) {
      ledger.push({
        id: `guest-${p.id}`,
        source: "Guest Debt",
        type: "GUEST_DEBT_PAYMENT",
        title: p.guestName,
        subtitle: p.phone || "Guest debt paid",
        amount: getNumber(p.amount),
        direction: "In",
        createdAt: p.settledAt,
      });
    }

    for (const e of expenses) {
      ledger.push({
        id: `expense-${e.id}`,
        source: "Expense",
        type: e.category,
        title: e.title,
        subtitle: e.note || e.category,
        amount: getNumber(e.amount),
        direction: "Out",
        createdAt: e.spentAt,
      });
    }

    return ledger
      .sort(
        (a, b) =>
          new Date(String(b.createdAt)).getTime() - new Date(String(a.createdAt)).getTime(),
      )
      .slice(0, 200);
  });

  registerHandler("billing:get-expenses", (_event, query?: { limit?: number; offset?: number }) => {
    const limit = Math.min(200, Math.max(1, Math.floor(Number(query?.limit) || 50)));
    const offset = Math.max(0, Math.floor(Number(query?.offset) || 0));
    const items = db
      .prepare(
        `SELECT expenses.*, staff_users.name AS staffName, staff_users.role AS staffRole
         FROM expenses
         LEFT JOIN staff_users ON staff_users.id = expenses.staffUserId
         ORDER BY expenses.spentAt DESC, expenses.id DESC
         LIMIT ? OFFSET ?`,
      )
      .all(limit, offset);
    const total = Number(db.prepare("SELECT COUNT(*) AS count FROM expenses").get()?.count || 0);
    return { items, total };
  });

  // Any logged-in cashier can record an expense in their own open shift.
  registerHandler("billing:add-expense", (_event, data: AddExpenseData) => {
    const staffUserId = requireStaff(db, "BILLING_ADD_EXPENSE");
    const shift = requireOpenShiftForCurrentStaff(db);

    const title = data.title?.trim();
    const category = data.category?.trim() || "Other";
    const amount = Number(data.amount);
    const spentAt = data.spentAt || new Date().toISOString();

    if (!title) throw new Error("Expense title is required");
    if (!Number.isFinite(amount) || amount <= 0)
      throw new Error("Invalid expense amount");

    const result = db
      .prepare(
        `
          INSERT INTO expenses
            (title, category, amount, note, spentAt, shiftId, staffUserId)
          VALUES
            (?, ?, ?, ?, ?, ?, ?)
        `,
      )
      .run(
        title,
        category,
        amount,
        data.note?.trim() || "",
        spentAt,
        shift.id,
        staffUserId,
      );

    audit(db, {
      action: "EXPENSE_ADDED",
      entity: "expenses",
      entityId: Number(result.lastInsertRowid),
      details: `${title} ${amount} ${category}`,
    });

    return { id: Number(result.lastInsertRowid), changes: result.changes };
  });

  // Admin only
  registerHandler("billing:delete-expense", (_event, expenseId: number) => {
    requireAdmin(db, "BILLING_DELETE_EXPENSE");

    const row = db
      .prepare(`SELECT * FROM expenses WHERE id = ?`)
      .get(expenseId) as ExpenseRow | undefined;
    const result = db
      .prepare(`DELETE FROM expenses WHERE id = ?`)
      .run(expenseId);

    audit(db, {
      action: "EXPENSE_DELETED",
      entity: "expenses",
      entityId: expenseId,
      details: row ? `${row.title} ${row.amount}` : null,
    });

    return { changes: result.changes };
  });
}

