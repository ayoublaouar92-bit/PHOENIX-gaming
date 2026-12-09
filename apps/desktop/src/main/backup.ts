import { app, dialog, ipcMain, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { requireAdmin, audit } from "./staff";
import { getSetting, setSetting } from "./settings";

type SqliteDatabase = {
  backup: (destination: string) => Promise<unknown>;
  exec: (sql: string) => void;
  prepare: (sql: string) => {
    get: (...params: unknown[]) => unknown;
    run: (...params: unknown[]) => unknown;
  };
};

const KEEP_BACKUPS = 30;
const FOLDER_KEY = "backupFolder";
const LAST_AT_KEY = "lastBackupAt";
const LAST_PATH_KEY = "lastBackupPath";

export function restorePendingPath(databasePath: string) {
  return `${databasePath}.restore-next`;
}

export function applyPendingRestore(databasePath: string) {
  const pending = restorePendingPath(databasePath);
  if (!fs.existsSync(pending)) return;
  const dir = path.dirname(databasePath);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  if (fs.existsSync(databasePath)) {
    const safety = path.join(dir, `noxus-arena.pre-restore-${stamp}.db`);
    fs.copyFileSync(databasePath, safety);
  }
  for (const suffix of ["", "-wal", "-shm"]) {
    const live = `${databasePath}${suffix}`;
    if (fs.existsSync(live)) fs.rmSync(live, { force: true });
  }
  fs.copyFileSync(pending, databasePath);
  fs.rmSync(pending, { force: true });
}

function defaultBackupFolder() {
  return path.join(app.getPath("documents"), "Noxus Arena", "Backups");
}

function backupFolder(db: SqliteDatabase) {
  const stored = String(getSetting(db, FOLDER_KEY) || "").trim();
  return stored || defaultBackupFolder();
}

function isSqliteFile(filePath: string) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return false;
  const fd = fs.openSync(filePath, "r");
  const buf = Buffer.alloc(16);
  fs.readSync(fd, buf, 0, 16, 0);
  fs.closeSync(fd);
  return buf.toString("utf8").startsWith("SQLite format 3");
}

function listBackupFiles(folder: string) {
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder)
    .filter((name) => /^noxus-arena-.*\.db$/i.test(name))
    .map((name) => {
      const filePath = path.join(folder, name);
      const stat = fs.statSync(filePath);
      return { name, path: filePath, size: stat.size, mtime: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.mtime.localeCompare(a.mtime));
}

function pruneBackups(folder: string) {
  const files = listBackupFiles(folder);
  for (const extra of files.slice(KEEP_BACKUPS)) {
    fs.rmSync(extra.path, { force: true });
  }
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function stamp(kind: "daily" | "manual") {
  const now = new Date();
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (kind === "daily") return day;
  return `${day}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

export async function createBackup(
  db: SqliteDatabase,
  kind: "daily" | "manual" = "manual",
) {
  const folder = backupFolder(db);
  fs.mkdirSync(folder, { recursive: true });
  const dest = path.join(folder, `noxus-arena-${stamp(kind)}.db`);
  await db.backup(dest);
  pruneBackups(folder);
  const at = new Date().toISOString();
  setSetting(db, LAST_AT_KEY, at);
  setSetting(db, LAST_PATH_KEY, dest);
  return { path: dest, at, folder };
}

function status(db: SqliteDatabase) {
  const folder = backupFolder(db);
  const lastAt = getSetting(db, LAST_AT_KEY);
  const lastPath = getSetting(db, LAST_PATH_KEY);
  return {
    folder,
    lastAt,
    lastPath,
    backups: listBackupFiles(folder).slice(0, 12),
  };
}

function sameLocalDay(iso: string | null) {
  if (!iso) return false;
  const then = new Date(iso);
  const now = new Date();
  return (
    then.getFullYear() === now.getFullYear() &&
    then.getMonth() === now.getMonth() &&
    then.getDate() === now.getDate()
  );
}

export function registerBackupHandlers(db: SqliteDatabase, databasePath: string) {
  ipcMain.removeHandler("backup:status");
  ipcMain.removeHandler("backup:now");
  ipcMain.removeHandler("backup:choose-folder");
  ipcMain.removeHandler("backup:open-folder");
  ipcMain.removeHandler("backup:restore");

  ipcMain.handle("backup:status", () => {
    requireAdmin(db, "BACKUP_STATUS");
    return status(db);
  });

  ipcMain.handle("backup:now", async () => {
    requireAdmin(db, "BACKUP_NOW");
    const result = await createBackup(db, "manual");
    audit(db, {
      action: "BACKUP_CREATED",
      entity: "database",
      details: result.path,
    });
    return { ...status(db), ...result };
  });

  ipcMain.handle("backup:choose-folder", async () => {
    requireAdmin(db, "BACKUP_CHOOSE_FOLDER");
    const picked = await dialog.showOpenDialog({
      title: "Backup folder",
      defaultPath: backupFolder(db),
      properties: ["openDirectory", "createDirectory"],
    });
    if (picked.canceled || !picked.filePaths[0]) return status(db);
    setSetting(db, FOLDER_KEY, picked.filePaths[0]);
    return status(db);
  });

  ipcMain.handle("backup:open-folder", async () => {
    requireAdmin(db, "BACKUP_OPEN_FOLDER");
    const folder = backupFolder(db);
    fs.mkdirSync(folder, { recursive: true });
    await shell.openPath(folder);
    return { folder };
  });

  ipcMain.handle("backup:restore", async (_event, filePath?: string) => {
    requireAdmin(db, "BACKUP_RESTORE");
    const source = String(filePath || "").trim();
    if (!isSqliteFile(source)) throw new Error("Choose a valid Noxus backup file");
    const pending = restorePendingPath(databasePath);
    fs.copyFileSync(source, pending);
    audit(db, {
      action: "BACKUP_RESTORE_QUEUED",
      entity: "database",
      details: source,
    });
    setTimeout(() => {
      app.relaunch();
      app.exit(0);
    }, 400);
    return { queued: true, source };
  });

  if (!sameLocalDay(getSetting(db, LAST_AT_KEY))) {
    void createBackup(db, "daily").catch((error) => {
      console.error("Daily backup failed", error);
    });
  }
}
