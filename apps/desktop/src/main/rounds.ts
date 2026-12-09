import { ipcMain } from "electron";
import { requireOpenShiftForCurrentStaff } from "./billing";
import { assertDebtLimit } from "./settings";
import { audit, requireStaff } from "./staff";
import { applyVipDiscount } from "./vip";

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

type PlayerBalanceRow = { id: number; walletBalance: number; debtBalance: number };
type RoundSessionRow = { id: number; playerId: number; deviceId: number; startTime: string; fixedPrice: number };
type RoundGroupRow = { id: number; title: string; fixedPrice: number };
type WaitingPlayerRow = { id: number; playerId: number; playerName: string };
type StartedRoundSession = { playerId: number; deviceId: number; sessionId: number };

function registerHandler(channel: string, handler: Parameters<typeof ipcMain.handle>[1]) {
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, handler);
}

const FIXED_ROUND_PRICE = 100;

function deviceSortParts(name: string) {
  const text = String(name || "").trim();
  const number = text.match(/(\d+)/);
  return {
    label: text.replace(/\d+/g, " ").replace(/\s+/g, " ").trim().toLowerCase(),
    number: number ? Number(number[1]) : Number.MAX_SAFE_INTEGER,
    name: text.toLowerCase(),
  };
}

function compareDeviceNames(
  a: { id?: number; name?: string },
  b: { id?: number; name?: string },
) {
  const left = deviceSortParts(String(a.name || ""));
  const right = deviceSortParts(String(b.name || ""));
  return (
    left.label.localeCompare(right.label) ||
    left.number - right.number ||
    left.name.localeCompare(right.name) ||
    Number(a.id || 0) - Number(b.id || 0)
  );
}

function getAvailablePcDevices(db: SqliteDatabase) {
  const devices = db
    .prepare(
      `SELECT id, name FROM devices
       WHERE status = 'Available'
         AND UPPER(COALESCE(type, '')) LIKE '%PC%'`,
    )
    .all() as Array<{ id: number; name: string }>;
  devices.sort(compareDeviceNames);
  return devices;
}

function nowIso() {
  return new Date().toISOString();
}

function ensureTables(db: SqliteDatabase) {
  const columns = db.prepare("PRAGMA table_info(sessions)").all() as Array<{
    name: string;
  }>;
  if (!columns.some((column) => column.name === "roundGroupId")) {
    db.exec("ALTER TABLE sessions ADD COLUMN roundGroupId INTEGER;");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS round_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL DEFAULT 'CS Round',
      fixedPrice REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'Running',
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      finishedAt TEXT
    );

    CREATE TABLE IF NOT EXISTS player_waiting_list (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      playerId INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'Waiting',
      queueOrder INTEGER NOT NULL,
      addedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      removedAt TEXT,
      FOREIGN KEY (playerId) REFERENCES players(id)
    );

    CREATE INDEX IF NOT EXISTS idx_waiting_list_order
      ON player_waiting_list(status, queueOrder, id);
    CREATE INDEX IF NOT EXISTS idx_sessions_round_group
      ON sessions(roundGroupId, status);
  `);
}

function startSession(
  db: SqliteDatabase,
  data: {
    groupId: number;
    deviceId: number;
    playerId: number;
    playerName: string;
    title: string;
    fixedPrice: number;
  },
) {
  const result = db
    .prepare(
      `
    INSERT INTO sessions
    (deviceId, playerId, customerName, guestPhone, guestNotes, startTime,
     status, pausedAt, pausedMinutes, sessionType, fixedPrice, roundGroupId)
    VALUES (?, ?, ?, '', ?, ?, 'Running', NULL, 0, 'round', ?, ?)
  `,
    )
    .run(
      data.deviceId,
      data.playerId,
      data.playerName,
      data.title,
      nowIso(),
      data.fixedPrice,
      data.groupId,
    );
  db.prepare("UPDATE devices SET status = 'Busy' WHERE id = ?").run(
    data.deviceId,
  );
  return Number(result.lastInsertRowid);
}

function addToWaiting(db: SqliteDatabase, playerId: number) {
  const duplicate = db
    .prepare(
      "SELECT id FROM player_waiting_list WHERE playerId = ? AND status = 'Waiting' LIMIT 1",
    )
    .get(playerId);
  if (duplicate) return null;
  const last = db
    .prepare(
      "SELECT COALESCE(MAX(queueOrder), 0) AS value FROM player_waiting_list WHERE status = 'Waiting'",
    )
    .get() as { value: number };
  const result = db
    .prepare(
      "INSERT INTO player_waiting_list (playerId, status, queueOrder) VALUES (?, 'Waiting', ?)",
    )
    .run(playerId, Number(last.value || 0) + 1);
  return Number(result.lastInsertRowid);
}

function chargeAndFinish(
  db: SqliteDatabase,
  session: RoundSessionRow,
  note: string,
  shift: { id: number; staffUserId: number },
) {
  const player = db
    .prepare("SELECT * FROM players WHERE id = ?")
    .get(session.playerId) as PlayerBalanceRow | undefined;
  if (!player) throw new Error("Player not found");
  const baseTotal = Math.max(
    0,
    Number(session.fixedPrice || 0),
  );

  const vipPricing = applyVipDiscount(
    db,
    Number(session.playerId),
    baseTotal,
  );

  const total = vipPricing.total;
  const wallet = Math.max(0, Number(player.walletBalance || 0));
  const walletPaid = Math.min(wallet, total);
  const debtAdded = total - walletPaid;
  const end = new Date();
  const minutes = Math.max(
    1,
    Math.ceil((end.getTime() - new Date(session.startTime).getTime()) / 60000),
  );

  db.prepare(
    "UPDATE players SET walletBalance = ?, debtBalance = ? WHERE id = ?",
  ).run(
    wallet - walletPaid,
    Number(player.debtBalance || 0) + debtAdded,
    player.id,
  );
  db.prepare(
    `
    INSERT INTO wallet_transactions
    (playerId, sessionId, type, amount, walletChange, debtChange, note, shiftId, staffUserId)
    VALUES (?, ?, 'SESSION_CHARGE', ?, ?, ?, ?, ?, ?)
  `,
  ).run(
    player.id,
    session.id,
    total,
    -walletPaid,
    debtAdded,
    note,
    shift.id,
    shift.staffUserId,
  );
  db.prepare(
    `
    UPDATE sessions SET endTime = ?, duration = ?, totalPrice = ?, status = 'Finished',
      paymentMethod = ?, walletPaid = ?, debtAdded = ?, cashPaid = 0,
      shiftId = ?, staffUserId = ?
    WHERE id = ?
  `,
  ).run(
    end.toISOString(),
    minutes,
    total.toFixed(2),
    debtAdded > 0 ? "Wallet + Debt" : "Wallet",
    walletPaid,
    debtAdded,
    shift.id,
    shift.staffUserId,
    session.id,
  );
  db.prepare("UPDATE devices SET status = 'Available' WHERE id = ?").run(
    session.deviceId,
  );
  return { walletPaid, debtAdded, deviceId: Number(session.deviceId) };
}

export function advanceRoundQueue(db: SqliteDatabase, groupId: number, deviceId: number) {
  ensureTables(db);
  const group = db
    .prepare("SELECT * FROM round_groups WHERE id = ? AND status = 'Running'")
    .get(groupId) as RoundGroupRow | undefined;
  if (!group) return null;
  const waiting = db
    .prepare(
      `
    SELECT w.*, p.name AS playerName FROM player_waiting_list w
    INNER JOIN players p ON p.id = w.playerId
    WHERE w.status = 'Waiting' ORDER BY w.queueOrder ASC, w.id ASC LIMIT 1
  `,
    )
    .get() as WaitingPlayerRow | undefined;
  if (!waiting) return null;
  const sessionId = startSession(db, {
    groupId,
    deviceId,
    playerId: Number(waiting.playerId),
    playerName: waiting.playerName,
    title: group.title,
    fixedPrice: Number(group.fixedPrice),
  });
  db.prepare(
    "UPDATE player_waiting_list SET status = 'Started', removedAt = ? WHERE id = ?",
  ).run(nowIso(), waiting.id);
  return { sessionId, playerId: Number(waiting.playerId), deviceId };
}

export function registerRoundHandlers(db: SqliteDatabase) {
  ensureTables(db);

  registerHandler("rounds:get-state", () => {
    const groups = db
      .prepare(
        `
      SELECT g.*,
        (SELECT COUNT(*) FROM sessions s WHERE s.roundGroupId = g.id AND s.status = 'Running') AS activeCount
      FROM round_groups g WHERE g.status = 'Running' ORDER BY g.id DESC
    `,
      )
      .all();
    const waitingList = db
      .prepare(
        `
      SELECT w.*, p.name AS playerName, p.username AS playerUsername
      FROM player_waiting_list w INNER JOIN players p ON p.id = w.playerId
      WHERE w.status = 'Waiting' ORDER BY w.queueOrder ASC, w.id ASC
    `,
      )
      .all();
    const participants = (
      db
        .prepare(
          `
        SELECT s.roundGroupId AS groupId, s.playerId, s.customerName AS playerName,
          p.username AS playerUsername, s.deviceId, d.name AS deviceName
        FROM sessions s INNER JOIN players p ON p.id = s.playerId
        INNER JOIN devices d ON d.id = s.deviceId
        WHERE s.roundGroupId IS NOT NULL AND s.status = 'Running'
        ORDER BY s.id ASC
      `,
        )
        .all() as Array<{
        groupId: number;
        playerId: number;
        playerName: string;
        playerUsername: string;
        deviceId: number;
        deviceName: string;
      }>
    ).sort(
      (a, b) =>
        Number(a.groupId) - Number(b.groupId) ||
        compareDeviceNames(
          { id: a.deviceId, ...(a.deviceName !== undefined && { name: a.deviceName }) },
          { id: b.deviceId, ...(b.deviceName !== undefined && { name: b.deviceName }) },
        ),
    );
    return { groups, waitingList, participants };
  });

  registerHandler(
    "rounds:add-waiting-player",
    (_event, playerIdInput: number) => {
      requireStaff(db, "ROUNDS_ADD_WAITING_PLAYER");
      const playerId = Number(playerIdInput);
      const player = db
        .prepare("SELECT id FROM players WHERE id = ?")
        .get(playerId);
      if (!player) throw new Error("Player not found");
      const active = db
        .prepare(
          "SELECT id FROM sessions WHERE playerId = ? AND status = 'Running' LIMIT 1",
        )
        .get(playerId);
      if (active) throw new Error("Player is currently playing");
      const id = addToWaiting(db, playerId);
      if (!id) throw new Error("Player is already waiting");
      return { id, playerId };
    },
  );

  registerHandler(
    "rounds:remove-waiting-player",
    (_event, waitingIdInput: number) => {
      requireStaff(db, "ROUNDS_REMOVE_WAITING_PLAYER");
      const result = db
        .prepare(
          "UPDATE player_waiting_list SET status = 'Removed', removedAt = ? WHERE id = ? AND status = 'Waiting'",
        )
        .run(nowIso(), Number(waitingIdInput));
      return { changes: result.changes };
    },
  );

  registerHandler(
    "rounds:start-group",
    (
      _event,
      data: {
        playerIds: number[];
        fixedPrice: number;
        title?: string;
        allowOverLimit?: boolean;
      },
    ) => {
      requireStaff(db, "ROUNDS_START_GROUP");
      const playerIds = [
        ...new Set((data.playerIds || []).map(Number).filter(Boolean)),
      ];
      const fixedPrice = FIXED_ROUND_PRICE;
      if (!playerIds.length) throw new Error("Select players");
      const marks = playerIds.map(() => "?").join(",");
      const players = db
        .prepare(`SELECT id, name FROM players WHERE id IN (${marks})`)
        .all(...playerIds) as Array<{ id: number; name: string }>;
      if (players.length !== playerIds.length)
        throw new Error("Player not found");
      const playerMap = new Map(
        players.map((player) => [Number(player.id), player]),
      );
      for (const player of players) {
        assertDebtLimit(db, {
          playerId: player.id,
          allowOverLimit: Boolean(data.allowOverLimit),
          label: player.name,
        });
      }
      const devices = getAvailablePcDevices(db);
      const title = String(data.title || "CS Round").trim();

      return db.transaction(() => {
        const groupResult = db
          .prepare(
            "INSERT INTO round_groups (title, fixedPrice, status) VALUES (?, ?, 'Running')",
          )
          .run(title, fixedPrice);
        const groupId = Number(groupResult.lastInsertRowid);
        const started: StartedRoundSession[] = [];
        const queued: number[] = [];
        const markWaitingStarted = db.prepare(
          "UPDATE player_waiting_list SET status = 'Started', removedAt = ? WHERE playerId = ? AND status = 'Waiting'",
        );
        playerIds.forEach((playerId, index) => {
          const player = playerMap.get(playerId)!;
          if (devices[index]) {
            const sessionId = startSession(db, {
              groupId,
              deviceId: devices[index].id,
              playerId,
              playerName: player.name,
              title,
              fixedPrice,
            });
            markWaitingStarted.run(nowIso(), playerId);
            started.push({ playerId, deviceId: devices[index].id, sessionId });
          } else {
            if (addToWaiting(db, playerId)) queued.push(playerId);
          }
        });
        return { groupId, started, queued, fixedPrice };
      })();
    },
  );

  registerHandler(
    "rounds:finish-and-start-next",
    (_event, data: { groupId: number; winnerPlayerIds: number[] }) => {
      requireStaff(db, "ROUNDS_FINISH_AND_START_NEXT");
      const shift = requireOpenShiftForCurrentStaff(db);
      const group = db
        .prepare(
          "SELECT * FROM round_groups WHERE id = ? AND status = 'Running'",
        )
        .get(Number(data.groupId)) as RoundGroupRow | undefined;
      if (!group) throw new Error("Round group not found");
      const sessions = (
        db
          .prepare(
            `SELECT s.*, d.name AS deviceName
             FROM sessions s
             INNER JOIN devices d ON d.id = s.deviceId
             WHERE s.roundGroupId = ? AND s.status = 'Running'`,
          )
          .all(group.id) as Array<RoundSessionRow & { deviceName?: string }>
      ).sort((a, b) =>
        compareDeviceNames(
          { id: a.deviceId, ...(a.deviceName !== undefined && { name: a.deviceName }) },
          { id: b.deviceId, ...(b.deviceName !== undefined && { name: b.deviceName }) },
        ),
      );
      if (!sessions.length) throw new Error("No active sessions");
      const participants = new Set(
        sessions.map((session) => Number(session.playerId)),
      );
      const winners = [
        ...new Set((data.winnerPlayerIds || []).map(Number)),
      ].filter((id) => participants.has(id));
      const needed = Math.max(0, sessions.length - winners.length);
      const waiting = db
        .prepare(
          `
        SELECT w.*, p.name AS playerName FROM player_waiting_list w
        INNER JOIN players p ON p.id = w.playerId
        WHERE w.status = 'Waiting' ORDER BY w.queueOrder ASC, w.id ASC LIMIT ?
      `,
        )
        .all(needed) as WaitingPlayerRow[];
      const nextIds = [
        ...winners,
        ...waiting.map((row) => Number(row.playerId)),
      ];
      // Winners keep the exact device they used in the finished round.
      // Only waiting players fill the devices freed by eliminated players.
      const winnerDeviceIds = winners.map(
        (playerId) => sessions.find((session) => Number(session.playerId) === playerId)?.deviceId,
      );
      const freedDeviceIds = sessions
        .filter((session) => !winners.includes(Number(session.playerId)))
        .map((session) => session.deviceId);
      const nextDeviceIds = [
        ...winnerDeviceIds,
        ...freedDeviceIds.slice(0, waiting.length),
      ];
      const marks = nextIds.map(() => "?").join(",");
      const nextPlayers = nextIds.length
        ? (db
            .prepare(`SELECT id, name FROM players WHERE id IN (${marks})`)
            .all(...nextIds) as Array<{ id: number; name: string }>)
        : [];
      const playerMap = new Map(
        nextPlayers.map((player) => [Number(player.id), player]),
      );

      return db.transaction(() => {
        let walletPaidTotal = 0;
        let debtAddedTotal = 0;
        const deviceIds: number[] = [];
        for (const session of sessions) {
          const result = chargeAndFinish(
            db,
            session,
            `CS group #${group.id}`,
            shift,
          );
          walletPaidTotal += result.walletPaid;
          debtAddedTotal += result.debtAdded;
          deviceIds.push(result.deviceId);
        }
        db.prepare(
          "UPDATE round_groups SET status = 'Finished', finishedAt = ? WHERE id = ?",
        ).run(nowIso(), group.id);

        let nextGroupId: number | null = null;
        const started: StartedRoundSession[] = [];
        if (nextIds.length) {
          const nextTitle = `${group.title} - Next`;
          const nextResult = db
            .prepare(
              "INSERT INTO round_groups (title, fixedPrice, status) VALUES (?, ?, 'Running')",
            )
            .run(nextTitle, FIXED_ROUND_PRICE);
          nextGroupId = Number(nextResult.lastInsertRowid);
          nextIds.forEach((playerId, index) => {
            const player = playerMap.get(playerId);
            if (!player || !nextDeviceIds[index] || !nextGroupId) return;
            const sessionId = startSession(db, {
              groupId: nextGroupId,
              deviceId: nextDeviceIds[index],
              playerId,
              playerName: player.name,
              title: nextTitle,
              fixedPrice: FIXED_ROUND_PRICE,
            });
            started.push({ playerId, sessionId, deviceId: nextDeviceIds[index] });
          });
          for (const row of waiting) {
            db.prepare(
              "UPDATE player_waiting_list SET status = 'Started', removedAt = ? WHERE id = ?",
            ).run(nowIso(), row.id);
          }
        }
        return {
          finishedSessions: sessions.length,
          walletPaidTotal,
          debtAddedTotal,
          nextGroupId,
          winners: winners.length,
          takenFromWaiting: waiting.length,
          started,
        };
      })();
    },
  );

  registerHandler(
    "rounds:seat-waiting-players",
    (_event, data?: { allowOverLimit?: boolean }) => {
    const staffUserId = requireStaff(db, "ROUNDS_SEAT_WAITING_PLAYERS");
    return db.transaction(() => {
      const waiting = db
        .prepare(`
          SELECT w.id, w.playerId, p.name AS playerName
          FROM player_waiting_list w
          INNER JOIN players p ON p.id = w.playerId
          WHERE w.status = 'Waiting'
          ORDER BY w.queueOrder ASC, w.id ASC
        `)
        .all() as Array<{ id: number; playerId: number; playerName: string }>;
      const devices = getAvailablePcDevices(db);
      const count = Math.min(waiting.length, devices.length);
      const started: Array<{ playerId: number; deviceId: number; sessionId: number }> = [];
      const insert = db.prepare(`
        INSERT INTO sessions
        (deviceId, playerId, customerName, guestPhone, guestNotes, startTime,
         status, pausedAt, pausedMinutes, sessionType, fixedPrice, roundGroupId)
        VALUES (?, ?, ?, '', 'Waiting list', ?, 'Running', NULL, 0, 'timed', 0, NULL)
      `);
      const markBusy = db.prepare("UPDATE devices SET status = 'Busy' WHERE id = ?");
      const markStarted = db.prepare(
        "UPDATE player_waiting_list SET status = 'Started', removedAt = ? WHERE id = ? AND status = 'Waiting'",
      );
      for (let index = 0; index < count; index += 1) {
        const player = waiting[index];
        const device = devices[index];
        if (!player || !device) throw new Error("Waiting player or available device is missing.");
        assertDebtLimit(db, {
          playerId: player.playerId,
          allowOverLimit: Boolean(data?.allowOverLimit),
          label: player.playerName,
        });
        const result = insert.run(device.id, player.playerId, player.playerName, nowIso());
        markBusy.run(device.id);
        markStarted.run(nowIso(), player.id);
        started.push({ playerId: player.playerId, deviceId: device.id, sessionId: Number(result.lastInsertRowid) });
      }
      audit(db, {
        action: "ROUNDS_SEAT_WAITING_PLAYERS",
        entity: "player_waiting_list",
        details: JSON.stringify({ staffUserId, started }),
      });
      return { started: started.length, remaining: waiting.length - started.length, assignments: started };
    })();
  });

  registerHandler("rounds:end-group", (_event, groupIdInput: number) => {
    requireStaff(db, "ROUNDS_END_GROUP");
    const shift = requireOpenShiftForCurrentStaff(db);
    const groupId = Number(groupIdInput);
    const sessions = db
      .prepare(
        "SELECT * FROM sessions WHERE roundGroupId = ? AND status = 'Running'",
      )
      .all(groupId) as RoundSessionRow[];
    return db.transaction(() => {
      let walletPaidTotal = 0;
      let debtAddedTotal = 0;
      for (const session of sessions) {
        const result = chargeAndFinish(
          db,
          session,
          `CS group #${groupId}`,
          shift,
        );
        walletPaidTotal += result.walletPaid;
        debtAddedTotal += result.debtAdded;
      }
      db.prepare(
        "UPDATE round_groups SET status = 'Finished', finishedAt = ? WHERE id = ?",
      ).run(nowIso(), groupId);
      return {
        finishedSessions: sessions.length,
        walletPaidTotal,
        debtAddedTotal,
      };
    })();
  });
}


