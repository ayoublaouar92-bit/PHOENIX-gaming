import { app, ipcMain } from "electron";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { audit, requireAdmin, requireStaff } from "./staff";
import { getSetting, setSetting } from "./settings";

type CounterStrikeConfig = { host: string; port: number; hasPassword: boolean };
type StoredConfig = { host: string; port: number; password: string };
type RconPacket = { id: number; type: number; body: string };

const CONFIG_KEY = "counterStrike.rcon";
const CFG_COMMANDS_KEY = "counterStrike.cfgCommands";
const DEFAULT_CS2_BIN_PATH = String.raw`C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\bin\win64`;
const CS2_MAP_GROUP = "mg_noxus";
const CS2_VOTE_SECONDS = 300;
const GAME_BIN_PATH_KEY = "counterStrike.gameBinPath";
const PERSISTENT_CFG_NAME = "noxus.cfg";
const EXEC_NOXUS_LINE = /^\s*exec\s+noxus\.cfg\s*$/i;
const NOXUS_CFG_START = "// noxus-cfg-start";
const NOXUS_CFG_END = "// noxus-cfg-end";
const NOXUS_MODE_EXECS: Array<[string, string[]]> = [
  ["classic", ["casual", "competitive", "scrimcomp2v2"]],
  ["gungame", ["deathmatch", "gungameprogressive", "gungametrbomb"]],
  ["custom", ["custom"]],
  ["cooperative", ["cooperative"]],
];
const LIVE_ONLY_CFG = /^(mp_restartgame|quit|exit|crash|_restart|map|changelevel|mapgroup|host_workshop_map|bot_add|bot_kick|say)\b/i;
const GAMEMODE_SERVER_CFGS = [
  "server.cfg",
  "gamemode_casual_server.cfg",
  "gamemode_competitive_server.cfg",
  "gamemode_competitive2v2_server.cfg",
  "gamemode_deathmatch_server.cfg",
  "gamemode_armsrace_server.cfg",
  "gamemode_demolition_server.cfg",
  "gamemode_custom_server.cfg",
  "gamemode_cooperative_server.cfg",
];
const NOXUS_MAPGROUP_MAPS = [
  "de_dust2",
  "de_mirage",
  "de_inferno",
  "de_nuke",
  "de_ancient",
  "de_anubis",
  "de_vertigo",
  "de_overpass",
  "de_train",
];
const DEFAULT_CFG_COMMANDS = [
  "mp_friendlyfire 0",
  "mp_overtime_enable 1",
  "mp_freezetime 15",
  "mp_endmatch_votenextmap 1",
  `mp_endmatch_votenextleveltime ${CS2_VOTE_SECONDS}`,
  "mp_match_end_changelevel 1",
  "mp_match_end_restart 0",
].join("\n");
const SERVERDATA_RESPONSE_VALUE = 0;
const SERVERDATA_EXECCOMMAND = 2;
const SERVERDATA_AUTH_RESPONSE = 2;
const SERVERDATA_AUTH = 3;

function registerHandler(channel: string, handler: Parameters<typeof ipcMain.handle>[1]) {
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, handler);
}

function normalizeConfig(input: Partial<StoredConfig>): StoredConfig {
  const host = String(input.host || "").trim();
  const port = Math.floor(Number(input.port || 27015));
  const password = String(input.password || "");
  if (!host) throw new Error("Counter-Strike server host is required");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Counter-Strike server port must be between 1 and 65535");
  return { host, port, password };
}

function loadStoredConfig(db: any): StoredConfig {
  const raw = getSetting(db, CONFIG_KEY);
  if (!raw) return { host: "127.0.0.1", port: 27015, password: "" };
  try {
    const parsed = JSON.parse(raw) as Partial<StoredConfig>;
    let host = String(parsed.host || "").trim();
    if (!host || (!net.isIP(host) && /:\\d{1,5}$/.test(host))) host = "127.0.0.1";
    const config = normalizeConfig({ ...parsed, host });
    if (host !== parsed.host) setSetting(db, CONFIG_KEY, JSON.stringify(config));
    return config;
  } catch { return { host: "127.0.0.1", port: 27015, password: "" }; }
}

function rconHost(host: string) {
  const value = host.replace(/^\[([^\]]+)\]$/, "$1");
  if (!net.isIP(value) && !/^[a-z0-9][a-z0-9.-]*$/i.test(value)) {
    throw new Error("Enter only the CS2 host or IP in RCON Host (127.0.0.1 for the Manager PC). Enter the CS2 port separately, usually 27015.");
  }
  return value;
}


function normalizeCfgCommands(input: unknown) {
  const commands = String(input || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("//") && !line.startsWith("#"));

  if (!commands.length) throw new Error("CFG commands are required");
  if (commands.length > 100) throw new Error("CFG commands list is too long");

  for (const command of commands) {
    if (command.length > 500) throw new Error("One CFG command is too long");
    if (/[\r\n]/.test(command)) throw new Error("CFG command cannot contain line breaks");
  }

  return commands.join("\n");
}

function loadCfgCommands(db: any) {
  const raw = getSetting(db, CFG_COMMANDS_KEY);
  if (!raw) return DEFAULT_CFG_COMMANDS;
  try {
    return normalizeCfgCommands(raw);
  } catch {
    return DEFAULT_CFG_COMMANDS;
  }
}

function loadGameBinPath(db: any) {
  const saved = String(getSetting(db, GAME_BIN_PATH_KEY) || "").trim();
  return saved || DEFAULT_CS2_BIN_PATH;
}

function rememberGameBinPath(db: any, gameBinPath?: string) {
  const value = String(gameBinPath || "").trim();
  if (value) setSetting(db, GAME_BIN_PATH_KEY, value);
}

function cfgCommandLines(commandsText: string) {
  return String(commandsText || "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("//") && !line.startsWith("#"));
}

function persistentCfgLines(commandsText: string) {
  const lines = cfgCommandLines(commandsText);
  return {
    persistent: lines.filter((line) => !LIVE_ONLY_CFG.test(line) && !EXEC_NOXUS_LINE.test(line)),
    skipped: lines.filter((line) => LIVE_ONLY_CFG.test(line)),
  };
}

function writeTextFile(filePath: string, contents: string) {
  try {
    fs.writeFileSync(filePath, contents, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EACCES") {
      throw new Error(`Cannot write ${filePath}. Close CS2 and run Noxus Arena as Administrator.`);
    }
    throw error;
  }
}

function noxusCfgBlock(commands: string[]) {
  return [NOXUS_CFG_START, ...commands, NOXUS_CFG_END].join("\n");
}

function upsertNoxusBlock(existing: string, commands: string[]) {
  const block = noxusCfgBlock(commands);
  const start = existing.indexOf(NOXUS_CFG_START);
  const end = existing.indexOf(NOXUS_CFG_END);
  if (start >= 0 && end > start) {
    return `${existing.slice(0, start)}${block}${existing.slice(end + NOXUS_CFG_END.length)}`.replace(/\n{3,}/g, "\n\n");
  }
  const kept = existing
    .split(/\r?\n/)
    .filter((line) => !EXEC_NOXUS_LINE.test(line))
    .join("\n")
    .trim();
  return kept ? `${kept}\n${block}\n` : `${block}\n`;
}

function writeGamemodeServerCfgs(cfgDir: string, commands: string[]) {
  for (const fileName of GAMEMODE_SERVER_CFGS) {
    const filePath = path.join(cfgDir, fileName);
    const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
    writeTextFile(filePath, upsertNoxusBlock(existing, commands));
  }
}

const GAMEMODE_BASE_CFGS = [
  "gamemode_casual.cfg",
  "gamemode_competitive.cfg",
  "gamemode_competitive2v2.cfg",
  "gamemode_deathmatch.cfg",
  "gamemode_armsrace.cfg",
  "gamemode_demolition.cfg",
  "gamemode_custom.cfg",
  "gamemode_cooperative.cfg",
];

function writeGamemodeBaseCfgs(cfgDir: string, commands: string[]) {
  for (const fileName of GAMEMODE_BASE_CFGS) {
    const filePath = path.join(cfgDir, fileName);
    if (!fs.existsSync(filePath)) continue;
    const existing = fs.readFileSync(filePath, "utf8");
    writeTextFile(filePath, upsertNoxusBlock(existing, commands));
  }
}

function noxusGameTypesBlock() {
  const types = NOXUS_MODE_EXECS.map(([typeName, modes]) => {
    const body = modes
      .map((mode) => `\t\t\t"${mode}"\n\t\t\t{\n\t\t\t\t"exec"\t\t"${PERSISTENT_CFG_NAME}"\n\t\t\t}`)
      .join("\n");
    return `\t\t"${typeName}"\n\t\t{\n\t\t\t"gameModes"\n\t\t\t{\n${body}\n\t\t\t}\n\t\t}`;
  }).join("\n");
  return `\t"gameTypes"\n\t{\n${types}\n\t}`;
}

function ensureNoxusMapGroup(csgoPath: string) {
  const filePath = path.join(csgoPath, "gamemodes_server.txt");
  const maps = NOXUS_MAPGROUP_MAPS.map((mapName) => `\t\t\t\t"${mapName}"\t\t""`).join("\n");
  const block = [
    `\t\t"${CS2_MAP_GROUP}"`,
    "\t\t{",
    `\t\t\t"name"\t\t"${CS2_MAP_GROUP}"`,
    '\t\t\t"maps"',
    "\t\t\t{",
    maps,
    "\t\t\t}",
    "\t\t}",
  ].join("\n");

  if (!fs.existsSync(filePath) || !fs.readFileSync(filePath, "utf8").trim()) {
    writeTextFile(
      filePath,
      `"GameModes_Server.txt"\n{\n\t"mapgroups"\n\t{\n${block}\n\t}\n}\n`,
    );
    return { path: filePath, warning: "" };
  }

  const current = fs.readFileSync(filePath, "utf8");
  if (new RegExp(`"${CS2_MAP_GROUP}"`).test(current)) return { path: filePath, warning: "" };

  const mapgroups = current.match(/"mapgroups"\s*\{/);
  if (!mapgroups || mapgroups.index === undefined) {
    return {
      path: filePath,
      warning: `Map group ${CS2_MAP_GROUP} was not added because gamemodes_server.txt has no mapgroups section.`,
    };
  }

  const insertAt = mapgroups.index + mapgroups[0].length;
  writeTextFile(filePath, `${current.slice(0, insertAt)}\n${block}${current.slice(insertAt)}`);
  return { path: filePath, warning: "" };
}

function ensureNoxusCfgLoadsLast(csgoPath: string) {
  const filePath = path.join(csgoPath, "gamemodes_server.txt");
  if (!fs.existsSync(filePath)) return { warning: "" };
  const current = fs.readFileSync(filePath, "utf8");
  if (current.includes(PERSISTENT_CFG_NAME)) return { warning: "" };
  if (/"gameTypes"\s*\{/.test(current)) {
    return {
      warning: "gamemodes_server.txt already defines gameTypes, so noxus.cfg was not added there. Map changes still load it from the gamemode server cfg.",
    };
  }
  const root = current.match(/"GameModes_Server\.txt"\s*\{/);
  if (!root || root.index === undefined) {
    return { warning: "gamemodes_server.txt has no GameModes_Server.txt root, so noxus.cfg was not added there." };
  }
  const insertAt = root.index + root[0].length;
  writeTextFile(filePath, `${current.slice(0, insertAt)}\n${noxusGameTypesBlock()}${current.slice(insertAt)}`);
  return { warning: "" };
}

function writePersistentCfg(gameBinPath: string | undefined, commandsText: string) {
  const csgoPath = resolveCsgoPath(gameBinPath);
  if (!fs.existsSync(csgoPath)) {
    throw new Error(`CS2 csgo folder not found: ${csgoPath}. Check the game\\bin\\win64 path, then save CFG again.`);
  }

  const { persistent, skipped } = persistentCfgLines(commandsText);
  const cfgDir = path.join(csgoPath, "cfg");
  fs.mkdirSync(cfgDir, { recursive: true });
  const cfgPath = path.join(cfgDir, PERSISTENT_CFG_NAME);
  writeTextFile(
    cfgPath,
    [
      "// Written by Noxus Arena. CS2 runs this file on every map load.",
      "// mp_restartgame is omitted because it restarts the match on every map and can crash the server.",
      ...persistent,
      "",
    ].join("\n"),
  );

  writeGamemodeServerCfgs(cfgDir, persistent);
  writeGamemodeBaseCfgs(cfgDir, persistent);

  let mapGroupWarning = "";
  try {
    mapGroupWarning = [ensureNoxusMapGroup(csgoPath).warning, ensureNoxusCfgLoadsLast(csgoPath).warning].filter(Boolean).join(" ");
  } catch (error) {
    mapGroupWarning = error instanceof Error ? error.message : String(error);
  }

  return { cfgPath, persistentCount: persistent.length, skipped, mapGroupWarning };
}

async function runCfgCommands(db: any, config: StoredConfig, gameBinPath?: string) {
  const binPath = gameBinPath || loadGameBinPath(db);
  const commands = loadCfgCommands(db);
  const { persistent, skipped } = persistentCfgLines(commands);
  const cfgPath = path.join(resolveCsgoPath(binPath), "cfg", PERSISTENT_CFG_NAME);
  const alreadySaved = fs.existsSync(cfgPath) &&
    cfgCommandLines(fs.readFileSync(cfgPath, "utf8")).join("\n") === persistent.join("\n");
  const written = alreadySaved ? { cfgPath, skipped, mapGroupWarning: "" } : writePersistentCfg(binPath, commands);
  let response = "";
  try {
    response = await sourceRcon(config, `exec ${PERSISTENT_CFG_NAME}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`CFG was saved for the next map (${written.cfgPath}), but the live server did not accept it: ${message}`);
  }

  const skippedNote = written.skipped.length
    ? `Not sent, because these restart or change the map and can crash the server: ${written.skipped.join(" | ")}`
    : "";

  return {
    command: `exec ${PERSISTENT_CFG_NAME}`,
    response: [response, `Saved for the next map: ${written.cfgPath}`, skippedNote, written.mapGroupWarning].filter(Boolean).join("\n"),
    responses: [],
    cfgPath: written.cfgPath,
  };
}


type Cs2ProcessInput = { gameBinPath?: string; map?: string; hostname?: string; rconPassword?: string; port?: number; lan?: boolean };
let cs2Process: ChildProcessWithoutNullStreams | null = null;
let cs2RconPort: number | null = null;
let cs2Updating = false;
let cs2StartedAt: string | null = null;
let cs2LastOutput = "";
let cfgReapplyToken = 0;
let cfgWatchBusy = false;
let cfgWatchedMap = "";

function resolveCs2Exe(gameBinPath?: string) {
  const raw = String(gameBinPath || DEFAULT_CS2_BIN_PATH).trim();
  const normalized = path.normalize(raw);
  if (path.basename(normalized).toLowerCase() === "cs2.exe") return normalized;
  const csgoPath = resolveCsgoPath(normalized);
  if (path.basename(csgoPath).toLowerCase() === "csgo") {
    return path.join(csgoPath, "..", "bin", "win64", "cs2.exe");
  }
  return path.join(normalized, "cs2.exe");
}
function appendCs2Output(chunk: Buffer | string) {
  cs2LastOutput += String(chunk);
  if (cs2LastOutput.length > 12000) cs2LastOutput = cs2LastOutput.slice(-12000);
}
function cs2ProcessStatus() {
  return { running: Boolean(cs2Process && !cs2Process.killed && cs2Process.exitCode === null), pid: cs2Process?.pid ?? null, startedAt: cs2StartedAt, output: cs2LastOutput };
}
async function startCs2Server(input: Cs2ProcessInput, connection: StoredConfig) {
  const exePath = resolveCs2Exe(input?.gameBinPath);
  if (!fs.existsSync(exePath)) throw new Error(`cs2.exe not found: ${exePath}`);
  const map = String(input?.map || "de_dust2").trim() || "de_dust2";
  const hostname = String(input?.hostname || "NOXUS GAMING CS2").trim() || "NOXUS GAMING CS2";
  const { port, password: rconPassword } = connection;
  const lan = input?.lan !== false;
  const args = [
    "-dedicated",
    "-usercon",
    "-port",
    String(port),
    "+game_type",
    "0",
    "+game_mode",
    "1",
    "+sv_lan",
    lan ? "1" : "0",
    "+rcon_password",
    rconPassword,
    "+hostname",
    hostname,
    "+mp_endmatch_votenextmap",
    "1",
    "+mp_endmatch_votenextleveltime",
    String(CS2_VOTE_SECONDS),
    "+mp_match_end_changelevel",
    "1",
    "+mp_match_end_restart",
    "0",
    "+mapgroup",
    CS2_MAP_GROUP,
    "+map",
    map,
  ];

  const workingDir = path.resolve(path.dirname(exePath), "..", "..");

  cs2LastOutput =
    `Starting CS2 server\n` +
    `Executable: ${exePath}\n` +
    `Working directory: ${workingDir}\n` +
    `Arguments: ${args.map((arg, index) => args[index - 1] === "+rcon_password" ? "[hidden]" : arg).join(" ")}\n`;

  const child = spawn(exePath, args, {
    cwd: workingDir,
    windowsHide: false,
    detached: false,
  });
  cs2Process = child;
  cs2RconPort = port;
  cs2StartedAt = new Date().toISOString();
  cs2Process.stdout.on("data", appendCs2Output);
  cs2Process.stderr.on("data", appendCs2Output);
  cs2Process.once("exit", (code, signal) => appendCs2Output(`\nCS2 server exited. Code: ${code ?? ""} Signal: ${signal ?? ""}\n`));
  await new Promise<void>((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", (error) => {
      if (cs2Process === child) cs2Process = null;
      appendCs2Output(`\nCS2 server error: ${error.message}\n`);
      reject(error);
    });
  });
  return cs2ProcessStatus();
}
function stopCs2Server() {
  if (!cs2Process || cs2Process.exitCode !== null) return cs2ProcessStatus();
  try { cs2Process.kill("SIGTERM"); } catch {}
  return cs2ProcessStatus();
}

function holdCfgUntilNextMap(config: StoredConfig) {
  const token = ++cfgReapplyToken;
  for (const delay of [12000, 28000]) {
    setTimeout(() => {
      if (token !== cfgReapplyToken) return;
      void sourceRcon(config, `exec ${PERSISTENT_CFG_NAME}`).catch(() => {});
    }, delay);
  }
}

async function applySavedCfgOnMapChange(db: any) {
  const config = loadStoredConfig(db);
  if (!config.host || !config.password) return;
  let raw = "";
  try {
    raw = await sourceRcon(config, "status");
  } catch {
    return;
  }
  const map = raw.match(/map\s*:\s*([^\s,]+)/i)?.[1]?.trim().toLowerCase() || "";
  if (!map || map === cfgWatchedMap) return;
  const previous = cfgWatchedMap;
  cfgWatchedMap = map;
  if (!previous) return;
  try {
    writePersistentCfg(loadGameBinPath(db), loadCfgCommands(db));
  } catch {
    /* The saved file is enough when the write already succeeded. */
  }
  holdCfgUntilNextMap(config);
}

function startCfgMapWatch(db: any) {
  setInterval(() => {
    if (cfgWatchBusy) return;
    cfgWatchBusy = true;
    void applySavedCfgOnMapChange(db).finally(() => {
      cfgWatchBusy = false;
    });
  }, 5000);
}

function reapplyCfgAfterMapLoad(config: StoredConfig, _mapName: string) {
  holdCfgUntilNextMap(config);
}


type CssInstallInput = { gameBinPath?: string };
type WorkshopConfigInput = { gameBinPath?: string; workshopId?: string };
const LEGACY_UNUSED_WORKSHOP_ID = "3774013626";
const DEFAULT_NYRIUM_WORKSHOP_ID = "3845769470";

function resolveCsgoPath(gameBinPath?: string) {
  const raw = String(gameBinPath || DEFAULT_CS2_BIN_PATH).trim();
  const absolute = path.resolve(raw);
  const normalized = path.basename(absolute).toLowerCase() === "cs2.exe" ? path.dirname(absolute) : absolute;
  const marker = `${path.sep}game${path.sep}bin${path.sep}win64`;

  if (normalized.toLowerCase().endsWith(marker.toLowerCase())) {
    return path.join(normalized.slice(0, -marker.length), "game", "csgo");
  }

  if (normalized.toLowerCase().endsWith(`${path.sep}game${path.sep}csgo`.toLowerCase())) {
    return normalized;
  }

  if (normalized.toLowerCase().endsWith("counter-strike global offensive") ||
      fs.existsSync(path.join(normalized, "game", "csgo", "gameinfo.gi"))) {
    return path.join(normalized, "game", "csgo");
  }

  return normalized;
}

function multiAddonManagerConfigPath(gameBinPath?: string) {
  return path.join(resolveCsgoPath(gameBinPath), "cfg", "multiaddonmanager", "multiaddonmanager.cfg");
}

function workshopPluginFiles(csgoPath: string) {
  return {
    multiAddonManagerInstalled:
      fs.existsSync(path.join(csgoPath, "addons", "multiaddonmanager", "bin", "multiaddonmanager.dll")) &&
      fs.existsSync(path.join(csgoPath, "addons", "metamod", "multiaddonmanager.vdf")),
    nyriumSkinsInstalled: fs.existsSync(path.join(csgoPath, "addons", "counterstrikesharp", "plugins", "NyriumSkins", "NyriumSkins.dll")),
  };
}

const repairedCs2JsonFiles = new Set<string>();

function salvageJsonFields(content: string): Record<string, unknown> {
  const recovered: Record<string, unknown> = {};
  for (const line of content.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const match = line.trim().match(/^"((?:\\.|[^"\\])+)"\s*:\s*(.*)$/);
    if (!match) continue;
    let raw = match[2].trim().replace(/,\s*\\+\s*$/, "").replace(/,\s*$/, "").replace(/\\+\s*$/, "");
    try {
      recovered[match[1]] = JSON.parse(raw);
      continue;
    } catch { /* Try to recover a scalar string with malformed backslash escapes. */ }
    if (!raw.startsWith('"')) continue;
    const stringMatch = raw.match(/^"((?:\\.|[^"\\])*)"$/);
    if (!stringMatch) continue;
    const escaped = stringMatch[1].replace(/\\(?!["\\/bfnrtu])/g, "\\\\");
    try { recovered[match[1]] = JSON.parse(`"${escaped}"`); } catch { /* Keep only fields that parse safely. */ }
  }
  return recovered;
}

function updateCs2JsonConfig(file: string, settings: Record<string, unknown>, defaults: Record<string, unknown> = {}) {
  const exists = fs.existsSync(file);
  const content = exists ? fs.readFileSync(file, "utf8") : "";
  let current: Record<string, unknown>;
  let repaired = false;
  try {
    const parsed = exists ? JSON.parse(content.replace(/^\uFEFF/, "")) : defaults;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Expected a JSON object");
    current = parsed;
  } catch {
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupPath = `${file}.before-noxus-invalid-${timestamp}.bak`;
    if (exists) fs.copyFileSync(file, backupPath, fs.constants.COPYFILE_EXCL);
    current = { ...defaults, ...salvageJsonFields(content) };
    repaired = true;
    repairedCs2JsonFiles.add(file);
  }
  if (!repaired && exists && Object.entries(settings).every(([key, value]) => current[key] === value)) return current;

  const next = { ...current, ...settings };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  if (exists && !repaired) fs.copyFileSync(file, `${file}.before-noxus-${timestamp}.bak`, fs.constants.COPYFILE_EXCL);
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(next, null, 2) + "\n", { flag: "wx" });
  try {
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
  return next;
}

function installBundledNyriumSkins(csgoPath: string) {
  const relative = path.join("addons", "counterstrikesharp");
  const target = path.join(csgoPath, relative);
  if (fs.existsSync(path.join(target, "plugins", "WeaponPaints", "WeaponPaints.dll"))) {
    return { ready: false, message: "NyriumSkins was skipped because WeaponPaints is installed. Remove the conflict before installing NyriumSkins." };
  }

  const resources = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), "resources");
  const source = path.join(resources, "nyrium-server", relative);
  const paths = [
    "shared/MenuManagerApi",
    "shared/PlayerSettingsApi",
    "shared/AnyBaseLib",
    "plugins/MenuManagerCore",
    "plugins/PlayerSettings",
    "gamedata/nyriumskins.json",
    "plugins/NyriumSkins",
  ];
  if (!paths.every((entry) => fs.existsSync(path.join(source, entry)))) {
    return { ready: false, message: "The Manager package is missing the bundled NyriumSkins files." };
  }
  for (const entry of paths) {
    const destination = path.join(target, entry);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.cpSync(path.join(source, entry), destination, { recursive: true, force: false });
  }
  const configRoot = path.join(target, "configs");
  const nyriumConfigPath = path.join(configRoot, "plugins", "NyriumSkins", "NyriumSkins.json");
  const config = updateCs2JsonConfig(nyriumConfigPath, {
    NyriumPanelEnabled: true,
    RequireMatchingWeaponForApply: false,
    RedirectLegacyMenusToPanel: true,
    MenuType: "selectable",
    SkinsLanguage: "en",
    CmdRefreshCooldownSeconds: 3,
  }, {
    DatabaseHost: "127.0.0.1",
    DatabasePort: 3306,
    DatabaseUser: "",
    DatabasePassword: "",
    DatabaseName: "",
    ConfigVersion: 10,
  });
  const configRepaired = repairedCs2JsonFiles.delete(nyriumConfigPath);
  updateCs2JsonConfig(path.join(configRoot, "core.json"), { FollowCS2ServerGuidelines: false });
  const configured = Boolean(config.DatabaseHost && config.DatabaseUser && config.DatabaseName);
  return {
    ready: true,
    message: `${configRepaired ? "Invalid NyriumSkins JSON was backed up and repaired. " : ""}${configured
      ? "NyriumSkins apply settings matched the reference server. Existing MySQL settings were kept."
      : `NyriumSkins apply settings matched the reference server. Set this server's MySQL connection in ${nyriumConfigPath}.`}`,
  };
}

function addonIdsFromConfig(content: string, setting: "mm_extra_addons" | "mm_client_extra_addons") {
  const match = content.match(new RegExp("^[\\t ]*" + setting + "[\\t ]+\"([^\"]*)\"", "mi"));
  return (match?.[1] || "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id && id !== LEGACY_UNUSED_WORKSHOP_ID) ?? [];
}

function readWorkshopConfig(db: any, input?: WorkshopConfigInput) {
  const gameBinPath = input?.gameBinPath || loadGameBinPath(db);
  const configPath = multiAddonManagerConfigPath(gameBinPath);
  const exists = fs.existsSync(configPath);
  const content = exists ? fs.readFileSync(configPath, "utf8") : "";
  return {
    exists,
    configPath,
    ...workshopPluginFiles(resolveCsgoPath(gameBinPath)),
    serverAddonIds: addonIdsFromConfig(content, "mm_extra_addons"),
    clientAddonIds: addonIdsFromConfig(content, "mm_client_extra_addons"),
    defaultWorkshopId: DEFAULT_NYRIUM_WORKSHOP_ID,
  };
}

function writeWorkshopConfig(db: any, input?: WorkshopConfigInput) {
  const workshopId = String(input?.workshopId || "").trim();
  if (!/^\d{6,20}$/.test(workshopId) || workshopId === LEGACY_UNUSED_WORKSHOP_ID) {
    throw new Error("Enter a valid, active Steam Workshop item ID.");
  }
  const { configPath, exists, multiAddonManagerInstalled } = readWorkshopConfig(db, input);
  if (!exists && !multiAddonManagerInstalled) throw new Error("Install MultiAddonManager on the selected CS2 server first.");

  const content = exists ? fs.readFileSync(configPath, "utf8") : "";
  const updateSetting = (source: string, setting: "mm_extra_addons" | "mm_client_extra_addons") => {
    const pattern = new RegExp("^([\\t ]*" + setting + "[\\t ]+\")([^\"]*)(\"[^\\r\\n]*)", "mi");
    const match = source.match(pattern);
    const current = (match?.[2] || "")
      .split(",")
      .map((id) => id.trim())
      .filter((id) => id && id !== LEGACY_UNUSED_WORKSHOP_ID);
    const value = [...new Set([...current, workshopId])].join(",");
    const replacement = match ? match[1] + value + match[3] : setting + " \"" + value + "\"";
    return match ? source.replace(pattern, replacement) : source.replace(/\s*$/, "") + "\r\n" + replacement + "\r\n";
  };

  let updated = updateSetting(content, "mm_extra_addons");
  updated = updateSetting(updated, "mm_client_extra_addons");
  if (exists && updated === content) return { ...readWorkshopConfig(db, input), backupPath: null };
  const backupPath = exists ? configPath + ".before-noxus-" + new Date().toISOString().replace(/[:.]/g, "-") + ".bak" : null;
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  if (backupPath) fs.copyFileSync(configPath, backupPath);
  const tempPath = configPath + "." + process.pid + ".tmp";
  fs.writeFileSync(tempPath, updated, "utf8");
  fs.renameSync(tempPath, configPath);
  return { ...readWorkshopConfig(db, input), backupPath };
}

function runPowerShell(script: string, timeout = 360_000) {
  const command = Buffer.from(`
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
${script}
`, "utf16le").toString("base64");
  return new Promise<string>((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", command],
      { windowsHide: true, timeout, maxBuffer: 1024 * 1024 * 20 },
      (error, stdout, stderr) => {
        const output = `${stdout || ""}${stderr ? `\n${stderr}` : ""}`.trim();
        if (error) reject(new Error(output || error.message));
        else resolve(stdout.trim());
      },
    );
  });
}

function canReachTcp(host: string, port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let socket: net.Socket;
    try { socket = net.createConnection({ host, port }); }
    catch { resolve(false); return; }
    const finish = (connected: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(connected);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

async function setupNyriumDatabase(csgoPath: string) {
  const configPath = path.join(csgoPath, "addons", "counterstrikesharp", "configs", "plugins", "NyriumSkins", "NyriumSkins.json");
  if (!fs.existsSync(configPath)) throw new Error(`NyriumSkins config was not found: ${configPath}`);
  let config: Record<string, unknown>;
  try { config = JSON.parse(fs.readFileSync(configPath, "utf8")) as Record<string, unknown>; }
  catch { throw new Error("NyriumSkins.json is not valid JSON; automatic database setup stopped without changing it."); }

  const hasUser = Boolean(String(config.DatabaseUser || "").trim());
  const hasName = Boolean(String(config.DatabaseName || "").trim());
  const hasPassword = Boolean(String(config.DatabasePassword || ""));
  let replaceUnavailableLoopback = false;
  if (hasUser && hasName && hasPassword) {
    const host = String(config.DatabaseHost || "127.0.0.1").trim().replace(/^\[|\]$/g, "");
    const port = Number(config.DatabasePort || 3306);
    if (await canReachTcp(host, port)) return "Existing Nyrium database settings were preserved; its configured host and port are reachable.";
    const isLoopback = host.toLowerCase() === "localhost" || host === "127.0.0.1" || host === "::1";
    if (!isLoopback) throw new Error(`The configured Nyrium database host ${host}:${port} is unreachable. Its settings were preserved; automatic local setup will not replace a remote database.`);
    replaceUnavailableLoopback = true;
  }
  if (hasUser || hasName || hasPassword) {
    if (!(hasUser && hasName && hasPassword)) throw new Error("NyriumSkins has partial database settings. They were preserved; complete them before automatic setup.");
  }

  const resources = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), "resources");
  const helperPath = path.join(resources, "nyrium-server", "setup-nyrium-database.ps1");
  if (!fs.existsSync(helperPath)) throw new Error("The Manager package is missing its automatic Nyrium database setup helper.");
  const setupDirectory = path.join(app.getPath("userData"), "nyrium-database-setup");
  fs.mkdirSync(setupDirectory, { recursive: true });
  const resultPath = path.join(setupDirectory, "setup-result.json");
  const credentialPath = path.join(setupDirectory, "root-password.dpapi");
  fs.rmSync(resultPath, { force: true });

  const args = [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", helperPath,
    "-ConfigPath", configPath, "-CredentialPath", credentialPath, "-ResultPath", resultPath,
  ];
  if (replaceUnavailableLoopback) args.push("-ReplaceUnavailableLoopback");
  const psArgs = args.map((value) => `"${value.replace(/"/g, '`"')}"`).join(" ");
  const launcher = `
$child = Start-Process -FilePath 'powershell.exe' -Verb RunAs -WindowStyle Hidden -ArgumentList ${powerShellLiteral(psArgs)} -Wait -PassThru
if (-not (Test-Path -LiteralPath ${powerShellLiteral(resultPath)})) { throw 'Automatic Nyrium database setup did not return a result.' }
Write-Output $child.ExitCode
`;
  await runPowerShell(launcher, 1_200_000);
  let result: { ok?: boolean; message?: string };
  try { result = JSON.parse(fs.readFileSync(resultPath, "utf8")) as { ok?: boolean; message?: string }; }
  catch { throw new Error("Automatic Nyrium database setup returned an unreadable result."); }
  if (!result.ok) throw new Error(result.message || "Automatic Nyrium database setup failed.");
  return result.message || "Nyrium database was configured automatically.";
}

async function readUpdateRelease(component: string, script: string) {
  try {
    const release = JSON.parse(await runPowerShell(script)) as { tag?: string; name?: string; url?: string };
    if (!release.tag || !release.name || !release.url?.startsWith("https://")) {
      throw new Error("The release does not include a Windows download.");
    }
    return { tag: release.tag, name: release.name, url: release.url };
  } catch (error) {
    throw new Error(`${component} update check failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const CSS_VERSION_MARKER = ".noxus-css-version";
const META_VERSION_MARKER = ".noxus-metamod-version";

function cssInstallRoot(csgoPath: string) {
  return path.join(csgoPath, "addons", "counterstrikesharp");
}

function metamodInstallRoot(csgoPath: string) {
  return path.join(csgoPath, "addons", "metamod");
}

function readVersionMarker(filePath: string) {
  try {
    if (fs.existsSync(filePath)) {
      const tag = String(fs.readFileSync(filePath, "utf8") || "").trim();
      if (tag) return tag;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function writeVersionMarker(dirPath: string, fileName: string, tag: string) {
  fs.mkdirSync(dirPath, { recursive: true });
  fs.writeFileSync(path.join(dirPath, fileName), String(tag || "").trim(), "utf8");
}

function readInstalledCssVersion(csgoPath: string) {
  return readVersionMarker(path.join(cssInstallRoot(csgoPath), CSS_VERSION_MARKER));
}

function writeInstalledCssVersion(csgoPath: string, tag: string) {
  writeVersionMarker(cssInstallRoot(csgoPath), CSS_VERSION_MARKER, tag);
}

function readInstalledMetamodVersion(csgoPath: string) {
  return readVersionMarker(path.join(metamodInstallRoot(csgoPath), META_VERSION_MARKER));
}

function writeInstalledMetamodVersion(csgoPath: string, tag: string) {
  writeVersionMarker(metamodInstallRoot(csgoPath), META_VERSION_MARKER, tag);
}

function ensureMetamodGameInfo(csgoPath: string) {
  const gameInfoPath = path.join(csgoPath, "gameinfo.gi");
  if (!fs.existsSync(gameInfoPath)) {
    throw new Error(`gameinfo.gi not found: ${gameInfoPath}`);
  }
  const original = fs.readFileSync(gameInfoPath, "utf8");
  if (/Game\s+csgo\/addons\/metamod/i.test(original)) {
    return { patched: false, path: gameInfoPath };
  }

  const lines = original.split(/\r?\n/);
  const lowViolenceIndex = lines.findIndex((line) => /Game_LowViolence\s+csgo_lv/i.test(line));
  const searchPathsIndex = lines.findIndex((line) => /SearchPaths/i.test(line));
  const insertLine = "\t\t\tGame\t\t\t\tcsgo/addons/metamod";

  if (lowViolenceIndex >= 0) {
    lines.splice(lowViolenceIndex + 1, 0, insertLine);
  } else if (searchPathsIndex >= 0) {
    let braceIndex = -1;
    for (let index = searchPathsIndex; index < Math.min(lines.length, searchPathsIndex + 8); index += 1) {
      if (lines[index]?.includes("{")) {
        braceIndex = index;
        break;
      }
    }
    lines.splice((braceIndex >= 0 ? braceIndex : searchPathsIndex) + 1, 0, insertLine);
  } else {
    throw new Error("Could not find SearchPaths in gameinfo.gi to enable Metamod");
  }

  fs.writeFileSync(gameInfoPath, lines.join("\n"), "utf8");
  return { patched: true, path: gameInfoPath };
}

async function fetchLatestCssRelease() {
  const ps = `
$ErrorActionPreference = 'Stop'
$headers = @{ 'User-Agent' = 'Noxus-Arena' }
$release = Invoke-RestMethod -Uri 'https://api.github.com/repos/roflmuffin/CounterStrikeSharp/releases/latest' -Headers $headers
$asset = $release.assets | Where-Object { $_.name -match 'with-runtime-windows' -and $_.name -match '\\.zip$' } | Select-Object -First 1
if (-not $asset) { $asset = $release.assets | Where-Object { $_.name -match 'with-runtime' -and $_.name -match 'windows|win' -and $_.name -match '\\.zip$' } | Select-Object -First 1 }
if (-not $asset) { $asset = $release.assets | Where-Object { $_.name -match 'windows' -and $_.name -match '\\.zip$' -and $_.name -notmatch 'linux' } | Select-Object -First 1 }
if (-not $asset) { throw 'Could not find a CounterStrikeSharp Windows ZIP in the latest GitHub release.' }
@{ tag = $release.tag_name; name = $asset.name; url = $asset.browser_download_url; publishedAt = $release.published_at } | ConvertTo-Json -Compress
`;
  return readUpdateRelease("CounterStrikeSharp", ps);
}

async function fetchLatestMetamodRelease() {
  // The official dev builds page lists the current CS2-compatible Windows build first.
  const ps = `
$ErrorActionPreference = 'Stop'
$headers = @{ 'User-Agent' = 'Noxus-Arena' }
$page = Invoke-WebRequest -UseBasicParsing -Uri 'https://www.sourcemm.net/downloads.php?branch=master' -Headers $headers -TimeoutSec 30
$asset = [regex]::Match($page.Content, 'https://github\\.com/alliedmodders/metamod-source/releases/download/(2\\.0\\.[0-9.]+)/(mmsource-2\\.0\\.0-git[0-9]+-windows\\.zip)')
if (-not $asset.Success) { throw 'The official Metamod dev builds page did not list a 2.0 Windows ZIP.' }
@{ tag = $asset.Groups[1].Value; name = $asset.Groups[2].Value; url = $asset.Value } | ConvertTo-Json -Compress
`;
  return readUpdateRelease("Metamod", ps);
}

async function fetchMamRelease() {
  return readUpdateRelease("MultiAddonManager", `
$ErrorActionPreference = 'Stop'
$release = Invoke-RestMethod 'https://api.github.com/repos/Source2ZE/MultiAddonManager/releases/latest' -Headers @{ 'User-Agent' = 'Noxus-Arena' }
$asset = $release.assets | Where-Object { $_.name -like '*-windows.zip' } | Select-Object -First 1
if (-not $asset) { throw 'Missing MultiAddonManager Windows archive' }
@{tag=$release.tag_name; name=$asset.name; url=$asset.browser_download_url} | ConvertTo-Json -Compress
`);
}

function versionsDiffer(installed: string | null, latest: string | null) {
  if (!installed || !latest) return Boolean(latest && !installed);
  const normalize = (value: string) => value.trim().replace(/^v/i, "").toLowerCase();
  return normalize(installed) !== normalize(latest);
}

function powerShellLiteral(value: string) {
  return "'" + value.replace(/'/g, "''") + "'";
}

async function downloadAndCopyAddons(params: {
  csgoPath: string;
  url: string;
  assetName: string;
  label: string;
  tempName: string;
}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), `noxus-${params.tempName}-`));
  const zipPath = path.join(tempDir, `${params.tempName}.zip`);

  const ps = `
$ErrorActionPreference = 'Stop'
$csgoPath = ${powerShellLiteral(params.csgoPath)}
$tempDir = ${powerShellLiteral(tempDir)}
$zipPath = ${powerShellLiteral(zipPath)}
$downloadUrl = ${powerShellLiteral(params.url)}
$assetName = ${powerShellLiteral(params.assetName)}
$label = ${powerShellLiteral(params.label)}
Invoke-WebRequest -UseBasicParsing -Uri $downloadUrl -OutFile $zipPath -TimeoutSec 240 -Headers @{ 'User-Agent' = 'Noxus-Arena' }
if (!(Test-Path -LiteralPath $zipPath) -or ((Get-Item -LiteralPath $zipPath).Length -lt 1000)) { throw "Download failed for $assetName" }
Expand-Archive -LiteralPath $zipPath -DestinationPath $tempDir -Force
$addons = Get-ChildItem -LiteralPath $tempDir -Recurse -Directory -Filter 'addons' | Select-Object -First 1
$cfg = Get-ChildItem -LiteralPath $tempDir -Recurse -Directory -Filter 'cfg' | Select-Object -First 1
if (-not $addons) { throw "$label ZIP does not contain an addons folder." }
Copy-Item -LiteralPath $addons.FullName -Destination $csgoPath -Recurse -Force
${params.tempName === "mam" ? `
$relativeConfig = 'cfg/multiaddonmanager/multiaddonmanager.cfg'
$destination = Join-Path $csgoPath $relativeConfig
if (!(Test-Path -LiteralPath $destination) -and $cfg) {
  $template = Join-Path $cfg.FullName 'multiaddonmanager/multiaddonmanager.cfg'
  if (Test-Path -LiteralPath $template) {
    [System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($destination)) | Out-Null
    [System.IO.File]::Copy($template, $destination, $false)
  }
}
` : "if ($cfg) { Copy-Item -LiteralPath $cfg.FullName -Destination $csgoPath -Recurse -Force }"}
"Installed $label from $assetName"
`;
  try {
    return await runPowerShell(ps);
  } catch (error) {
    throw new Error(`${params.label} (${params.assetName}): ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (error) {
      console.warn(`Could not remove CS2 update files at ${tempDir}`, error);
    }
  }
}

async function installCounterStrikeSharp(input?: CssInstallInput) {
  if (cs2Process && cs2Process.exitCode === null && cs2Process.signalCode === null) {
    throw new Error("Stop the CS2 server before installing updates.");
  }
  const csgoPath = resolveCsgoPath(input?.gameBinPath);
  if (!fs.existsSync(path.join(csgoPath, "gameinfo.gi"))) {
    throw new Error(`Select a CS2 installation with gameinfo.gi: ${csgoPath}`);
  }

  const [latestCss, latestMetamod, mam] = await Promise.all([
    fetchLatestCssRelease(),
    fetchLatestMetamodRelease(),
    fetchMamRelease(),
  ]);

  const metamodOutput = await downloadAndCopyAddons({
    csgoPath,
    url: latestMetamod.url,
    assetName: latestMetamod.name,
    label: `Metamod ${latestMetamod.tag}`,
    tempName: "metamod",
  });
  if (!fs.existsSync(metamodInstallRoot(csgoPath))) {
    throw new Error("Metamod install finished but addons/metamod was not found");
  }
  writeInstalledMetamodVersion(csgoPath, latestMetamod.tag);

  const gameInfo = ensureMetamodGameInfo(csgoPath);

  const cssOutput = await downloadAndCopyAddons({
    csgoPath,
    url: latestCss.url,
    assetName: latestCss.name,
    label: `CounterStrikeSharp ${latestCss.tag}`,
    tempName: "css",
  });
  if (!fs.existsSync(cssInstallRoot(csgoPath))) {
    throw new Error("CounterStrikeSharp install finished but addons/counterstrikesharp was not found");
  }
  writeInstalledCssVersion(csgoPath, latestCss.tag);

  const mamOutput = await downloadAndCopyAddons({
    csgoPath, url: mam.url, assetName: mam.name, label: `MultiAddonManager ${mam.tag}`, tempName: "mam",
  });
  if (!workshopPluginFiles(csgoPath).multiAddonManagerInstalled) {
    throw new Error("MultiAddonManager installation is missing its Windows DLL or Metamod VDF.");
  }
  writeVersionMarker(path.join(csgoPath, "addons", "multiaddonmanager"), ".noxus-version", mam.tag);

  const output = [
    mamOutput,
    metamodOutput,
    gameInfo.patched
      ? `Patched gameinfo.gi for Metamod: ${gameInfo.path}`
      : `gameinfo.gi already includes Metamod path: ${gameInfo.path}`,
    cssOutput,
    "Restart the CS2 dedicated server so skins plugins can load.",
  ].join("\n");

  return {
    ok: true,
    csgoPath,
    installedVersion: latestCss.tag,
    latestVersion: latestCss.tag,
    metamodVersion: latestMetamod.tag,
    latestMetamodVersion: latestMetamod.tag,
    assetName: latestCss.name,
    metamodAssetName: latestMetamod.name,
    gameInfoPatched: gameInfo.patched,
    updateAvailable: false,
    output,
  };
}

async function checkCounterStrikeSharp(input?: CssInstallInput) {
  const csgoPath = resolveCsgoPath(input?.gameBinPath);
  const addonsPath = path.join(csgoPath, "addons");
  const cssPath = cssInstallRoot(csgoPath);
  const metamodPath = metamodInstallRoot(csgoPath);
  const installedVersion = readInstalledCssVersion(csgoPath);
  const installedMetamodVersion = readInstalledMetamodVersion(csgoPath);
  const gameInfoPath = path.join(csgoPath, "gameinfo.gi");
  const gameInfoHasMetamod =
    fs.existsSync(gameInfoPath) &&
    /Game\s+csgo\/addons\/metamod/i.test(fs.readFileSync(gameInfoPath, "utf8"));

  let latestVersion: string | null = null;
  let latestAsset: string | null = null;
  let latestMetamodVersion: string | null = null;
  let latestMetamodAsset: string | null = null;
  let latestError: string | null = null;
  let mamNeedsUpdate = false;

  try {
    const [latestCss, latestMetamod, mam] = await Promise.all([
      fetchLatestCssRelease(),
      fetchLatestMetamodRelease(),
      fetchMamRelease(),
    ]);
    const mamPath = path.join(addonsPath, "multiaddonmanager");
    mamNeedsUpdate = versionsDiffer(readVersionMarker(path.join(mamPath, ".noxus-version")), mam.tag)
      || !workshopPluginFiles(csgoPath).multiAddonManagerInstalled
      || !fs.existsSync(multiAddonManagerConfigPath(csgoPath));
    latestVersion = latestCss.tag;
    latestAsset = latestCss.name;
    latestMetamodVersion = latestMetamod.tag;
    latestMetamodAsset = latestMetamod.name;
  } catch (error) {
    latestError = error instanceof Error ? error.message : String(error);
  }

  const counterStrikeSharpExists = fs.existsSync(cssPath);
  const metamodExists = fs.existsSync(metamodPath);
  const cssNeedsUpdate =
    Boolean(latestVersion && !counterStrikeSharpExists) ||
    Boolean(counterStrikeSharpExists && versionsDiffer(installedVersion, latestVersion));
  const metamodNeedsUpdate =
    Boolean(latestMetamodVersion && !metamodExists) ||
    Boolean(metamodExists && versionsDiffer(installedMetamodVersion, latestMetamodVersion)) ||
    Boolean(metamodExists && !gameInfoHasMetamod);

  return {
    csgoPath,
    addonsExists: fs.existsSync(addonsPath),
    counterStrikeSharpExists,
    metamodExists,
    gameInfoHasMetamod,
    installedVersion,
    installedMetamodVersion,
    latestVersion,
    latestAsset,
    latestMetamodVersion,
    latestMetamodAsset,
    updateAvailable: cssNeedsUpdate || metamodNeedsUpdate || mamNeedsUpdate,
    latestError,
  };
}

function publicConfig(config: StoredConfig): CounterStrikeConfig {
  return { host: config.host, port: config.port, hasPassword: Boolean(config.password) };
}

function createPacket(id: number, type: number, body: string) {
  const payload = Buffer.from(body, "utf8");
  const packet = Buffer.alloc(4 + 4 + 4 + payload.length + 2);
  packet.writeInt32LE(packet.length - 4, 0);
  packet.writeInt32LE(id, 4);
  packet.writeInt32LE(type, 8);
  payload.copy(packet, 12);
  return packet;
}

function readPackets(buffer: Buffer) {
  const packets: RconPacket[] = [];
  let offset = 0;
  while (buffer.length - offset >= 4) {
    const size = buffer.readInt32LE(offset);
    if (size < 10 || buffer.length - offset < size + 4) break;
    const id = buffer.readInt32LE(offset + 4);
    const type = buffer.readInt32LE(offset + 8);
    const bodyEnd = offset + 4 + size - 2;
    const body = buffer.subarray(offset + 12, bodyEnd).toString("utf8");
    packets.push({ id, type, body });
    offset += size + 4;
  }
  return { packets, remaining: buffer.subarray(offset) };
}

async function pickCs2Listener(output: string, pid: number, port: number) {
  const hosts: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    const [protocol, local, remote, , owner] = line.trim().split(/\s+/);
    if (protocol !== "TCP" || owner !== String(pid)) continue;
    if (remote !== "0.0.0.0:0" && remote !== "[::]:0" && remote !== "*:*") continue;
    const endpoint = /^(.*):(\d+)$/.exec(local);
    if (!endpoint || Number(endpoint[2]) !== port) continue;
    let host = endpoint[1].replace(/^\[|\]$/g, "");
    if (host === "0.0.0.0") host = "127.0.0.1";
    if (host === "::") host = "::1";
    if (net.isIP(host)) hosts.push(host);
  }
  return hosts.find((host) => host === "127.0.0.1") ??
    hosts.find((host) => net.isIPv4(host)) ??
    hosts[0];
}
async function resolveCs2RconHost(config: StoredConfig) {
  const child = cs2Process;
  const pid = child?.pid;
  const port = cs2RconPort;
  const savedHost = rconHost(config.host);
  if (process.platform !== "win32" || !child || !pid || port === null || child.killed || child.exitCode !== null || child.signalCode !== null || config.port !== port) return savedHost;
  const netstat = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "netstat.exe");
  const host = await new Promise<string | undefined>((resolve) => {
    execFile(netstat, ["-ano"], { windowsHide: true, timeout: 2500, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      resolve(error ? undefined : pickCs2Listener(stdout, pid, port));
    });
  });
  if (cs2Process !== child || child.killed || child.exitCode !== null || child.signalCode !== null) {
    throw new Error("CS2 stopped while resolving its RCON address. Refresh status after restarting it.");
  }
  if (!host) throw new Error("CS2 is running, but its RCON TCP listener is not ready. Wait until the map loads, then try again.");
  return host;
}
async function sourceRcon(config: StoredConfig, command: string, resolvedHost?: string): Promise<string> {
  const host = resolvedHost ?? await resolveCs2RconHost(config);
  if (!config.password) return Promise.reject(new Error("Set the RCON password before sending commands"));

  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port: config.port });
    const authId = Math.floor(Math.random() * 1000000000) + 1;
    const commandId = authId + 1;
    let incoming: Buffer = Buffer.alloc(0);
    let authenticated = false;
    let tcpConnected = false;
    let output = "";
    let doneTimer: NodeJS.Timeout | null = null;
    let settled = false;

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (doneTimer) clearTimeout(doneTimer);
      socket.destroy();
      if (error) reject(error); else resolve(output.trim());
    };
    const timeout = setTimeout(() => {
      const message = !tcpConnected
        ? `Could not connect to CS2 RCON at ${host}:${config.port}. Check that the CS2 server is running and the host/game port are correct.`
        : !authenticated
          ? `TCP connected to ${host}:${config.port}, but CS2 did not answer RCON authentication. The server must enable RCON with -usercon and use the same RCON password.`
          : `CS2 RCON authenticated at ${host}:${config.port}, but the command did not return a response.`;
      finish(new Error(message));
    }, 5000);

    socket.once("error", (error) => { clearTimeout(timeout); finish(error); });
    socket.once("connect", () => {
      tcpConnected = true;
      socket.write(createPacket(authId, SERVERDATA_AUTH, config.password));
    });
    socket.on("data", (data) => {
      incoming = Buffer.concat([incoming, data]);
      const parsed = readPackets(incoming);
      incoming = parsed.remaining;
      for (const packet of parsed.packets) {
        if (!authenticated && packet.type === SERVERDATA_AUTH_RESPONSE) {
          if (packet.id === -1) { clearTimeout(timeout); finish(new Error("RCON password was rejected")); return; }
          if (packet.id === authId) {
            authenticated = true;
            socket.write(createPacket(commandId, SERVERDATA_EXECCOMMAND, command));
          }
          continue;
        }
        if (authenticated && packet.id === commandId && packet.type === SERVERDATA_RESPONSE_VALUE) {
          output += packet.body;
          if (doneTimer) clearTimeout(doneTimer);
          doneTimer = setTimeout(() => { clearTimeout(timeout); finish(); }, 180);
        }
      }
    });
  });
}

function parseStatus(raw: string) {
  const hostname = raw.match(/hostname\s*:\s*(.+)/i)?.[1]?.trim() || "Unknown server";
  const map = raw.match(/map\s*:\s*([^\s]+)/i)?.[1]?.trim() || "Unknown";
  const playersLine = raw.match(/players\s*:\s*([^\n]+)/i)?.[1]?.trim() || "Unknown";
  return { hostname, map, playersLine, raw };
}

function commandForAction(action: string, value?: string | number | boolean) {
  switch (action) {
    case "restart": return `mp_restartgame ${Math.max(1, Math.min(60, Number(value || 1)))}`;
    case "cfg": return "__CFG_FROM_DATABASE__";
    case "pause": return "mp_pause_match";
    case "resume": return "mp_unpause_match";
    case "friendly-fire": return `mp_friendlyfire ${value ? 1 : 0}; mp_friendlyfire`;
    case "add-bot": return "bot_quota_mode normal; bot_add; bot_quota";
    case "remove-bots": return "bot_quota 0; bot_kick; bot_quota";
    case "change-map":
    case "change-map-cfg": {
      const map = String(value || "").trim();
      if (!/^[A-Za-z0-9_-]+$/.test(map)) throw new Error("Map name contains unsupported characters");
      return `mapgroup ${CS2_MAP_GROUP}; map ${map}`;
    }
    case "broadcast": {
      const message = String(value || "").trim();
      if (!message) throw new Error("Broadcast message is required");
      return `say ${message.replace(/[\r\n]/g, " ")}`;
    }
    default: throw new Error("Unknown Counter-Strike server action");
  }
}

export function registerCounterStrikeHandlers(db: any) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cs_map_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mapName TEXT NOT NULL,
      action TEXT NOT NULL,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_cs_map_events_created ON cs_map_events(createdAt);
  `);

  registerHandler("cs:get-config", () => publicConfig(loadStoredConfig(db)));

  registerHandler("cs:get-workshop-config", (_event, input?: WorkshopConfigInput) => {
    requireStaff(db, "CS_WORKSHOP_CONFIG_VIEW");
    return readWorkshopConfig(db, input);
  });

  registerHandler("cs:update-workshop-config", (_event, input: WorkshopConfigInput) => {
    requireAdmin(db, "CS_WORKSHOP_CONFIG_UPDATE");
    const result = writeWorkshopConfig(db, input);
    rememberGameBinPath(db, input?.gameBinPath);
    audit(db, {
      action: "CS_WORKSHOP_CONFIG_UPDATED",
      entity: "counter_strike",
      details: JSON.stringify({ workshopId: input?.workshopId, configPath: result.configPath }),
    });
    return result;
  });

  registerHandler("cs:update-config", (_event, input: Partial<StoredConfig>) => {
    requireAdmin(db, "CS_SERVER_CONFIG_UPDATE");
    const current = loadStoredConfig(db);
    const next = normalizeConfig({ host: input?.host ?? current.host, port: input?.port ?? current.port, password: input?.password === undefined || input.password === "" ? current.password : input.password });
    next.host = rconHost(next.host);
    setSetting(db, CONFIG_KEY, JSON.stringify(next));
    audit(db, { action: "CS_SERVER_CONFIG_UPDATED", entity: "app_settings", details: JSON.stringify({ host: next.host, port: next.port, hasPassword: Boolean(next.password) }) });
    return publicConfig(next);
  });



  registerHandler("cs:get-cfg-commands", () => {
    requireStaff(db, "CS_SERVER_CFG_VIEW");
    return { commands: loadCfgCommands(db), gameBinPath: loadGameBinPath(db) };
  });

  registerHandler("cs:update-cfg-commands", (_event, input: { commands?: string; gameBinPath?: string }) => {
    requireAdmin(db, "CS_SERVER_CFG_UPDATE");
    const commands = normalizeCfgCommands(input?.commands || "");
    setSetting(db, CFG_COMMANDS_KEY, commands);
    rememberGameBinPath(db, input?.gameBinPath);
    const written = writePersistentCfg(input?.gameBinPath || loadGameBinPath(db), commands);
    audit(db, { action: "CS_SERVER_CFG_UPDATED", entity: "app_settings", details: JSON.stringify({ lineCount: commands.split("\n").length, cfgPath: written.cfgPath }) });
    return { commands, cfgPath: written.cfgPath, skipped: written.skipped, mapGroupWarning: written.mapGroupWarning };
  });

  registerHandler("cs:process-status", () => { requireStaff(db, "CS_SERVER_PROCESS_STATUS"); return cs2ProcessStatus(); });
  registerHandler("cs:start-server", async (_event, input?: Cs2ProcessInput) => {
    requireAdmin(db, "CS_SERVER_PROCESS_START");
    if (cs2Updating) throw new Error("Wait until the CS2 update is finished.");
    if (cs2Process && cs2Process.exitCode === null && cs2Process.signalCode === null) {
      throw new Error("Stop the existing CS2 process before starting it again.");
    }
    const saved = loadStoredConfig(db);
    const connection = normalizeConfig({
      host: "127.0.0.1",
      port: input?.port ?? saved.port,
      password: input?.rconPassword || saved.password,
    });
    if (!connection.password) throw new Error("Enter an RCON password before starting CS2.");
    const gameBinPath = String(input?.gameBinPath || loadGameBinPath(db)).trim();
    rememberGameBinPath(db, gameBinPath);
    let cfgLog = "";
    try {
      const written = writePersistentCfg(gameBinPath, loadCfgCommands(db));
      cfgLog = `Persistent CFG: ${written.cfgPath}\n`;
    } catch (error) {
      cfgLog = `Persistent CFG was not written: ${error instanceof Error ? error.message : String(error)}\n`;
    }
    const result = await startCs2Server({ ...input, gameBinPath }, connection);
    setSetting(db, CONFIG_KEY, JSON.stringify(connection));
    appendCs2Output(cfgLog);
    audit(db, { action: "CS_SERVER_PROCESS_STARTED", entity: "counter_strike", details: JSON.stringify({ pid: result.pid }) });
    return cs2ProcessStatus();
  });
  registerHandler("cs:stop-server", () => { requireAdmin(db, "CS_SERVER_PROCESS_STOP"); const result = stopCs2Server(); audit(db, { action: "CS_SERVER_PROCESS_STOPPED", entity: "counter_strike", details: JSON.stringify({ pid: result.pid }) }); return result; });

  registerHandler("cs:check-counterstrikesharp", async (_event, input?: CssInstallInput) => {
    requireStaff(db, "CS_SERVER_CSS_CHECK");
    return checkCounterStrikeSharp(input);
  });

  registerHandler("cs:install-counterstrikesharp", async (_event, input?: CssInstallInput) => {
    requireAdmin(db, "CS_SERVER_CSS_INSTALL");
    if (cs2Updating) throw new Error("A CS2 update is already in progress.");
    cs2Updating = true;
    try {
      const gameBinPath = input?.gameBinPath || loadGameBinPath(db);
      const result = await installCounterStrikeSharp({ gameBinPath });
      const nyrium = installBundledNyriumSkins(result.csgoPath);
      let nyriumMessage = nyrium.message;
      let workshopOutput = "";
      if (nyrium.ready) {
        nyriumMessage += `\n${await setupNyriumDatabase(result.csgoPath)}`;
        writeWorkshopConfig(db, { gameBinPath, workshopId: DEFAULT_NYRIUM_WORKSHOP_ID });
        workshopOutput = `\nConfigured Workshop item ${DEFAULT_NYRIUM_WORKSHOP_ID} for the server and clients.`;
      }
      rememberGameBinPath(db, gameBinPath);
      audit(db, {
        action: "CS_SERVER_CSS_INSTALLED",
        entity: "counter_strike",
        details: JSON.stringify({
          csgoPath: result.csgoPath,
          installedVersion: result.installedVersion,
          metamodVersion: result.metamodVersion,
          assetName: result.assetName,
          metamodAssetName: result.metamodAssetName,
          gameInfoPatched: result.gameInfoPatched,
          nyriumDatabaseConfigured: nyrium.ready,
        }),
      });
      return { ...result, output: result.output + "\n" + nyriumMessage + workshopOutput, nyriumMessage };
    } finally {
      cs2Updating = false;
    }
  });

  registerHandler("cs:get-status", async () => {
    requireStaff(db, "CS_SERVER_STATUS");
    const config = loadStoredConfig(db);
    const host = await resolveCs2RconHost(config);
    const status = parseStatus(await sourceRcon(config, "status", host));
    audit(db, { action: "CS_SERVER_STATUS_VIEWED", entity: "counter_strike" });
    return { ...status, host, port: config.port };
  });

  registerHandler("cs:action", async (_event, data: { action: string; value?: string | number | boolean; gameBinPath?: string }) => {
    requireStaff(db, "CS_SERVER_ACTION");
    const config = loadStoredConfig(db);
    const action = String(data?.action || "");
    const command = commandForAction(action, data?.value);
    const gameBinPath = String(data?.gameBinPath || "").trim();
    if (gameBinPath) rememberGameBinPath(db, gameBinPath);
    if (action === "cfg") {
      const result = await runCfgCommands(db, config, gameBinPath || loadGameBinPath(db));
      audit(db, { action: "CS_SERVER_ACTION", entity: "counter_strike", details: JSON.stringify({ action: data.action, command: result.command }) });
      return result;
    }
    let cfgWarning = "";
    let cfgReadyForMap = false;
    if (action === "change-map" || action === "change-map-cfg") {
      try {
        const written = writePersistentCfg(gameBinPath || loadGameBinPath(db), loadCfgCommands(db));
        cfgReadyForMap = true;
        cfgWarning = `CFG is saved for the next map: ${written.cfgPath}`;
      } catch (error) {
        cfgWarning = `CFG was not written for the new map: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    const response = await sourceRcon(config, command);
    if (action === "change-map" || action === "change-map-cfg") {
      const mapName = String(data?.value || "").trim();
      if (mapName) {
        db.prepare(
          `INSERT INTO cs_map_events (mapName, action, createdAt) VALUES (?, ?, ?)`,
        ).run(mapName, action, new Date().toISOString());
        if (cfgReadyForMap) reapplyCfgAfterMapLoad(config, mapName);
      }
    }
    audit(db, { action: "CS_SERVER_ACTION", entity: "counter_strike", details: JSON.stringify({ action: data.action, command }) });
    return { command, response: [response, cfgWarning].filter(Boolean).join("\n") };
  });

  startCfgMapWatch(db);

  registerHandler("cs:command", async (_event, commandInput: string) => {
    requireStaff(db, "CS_SERVER_COMMAND");
    const command = String(commandInput || "").trim().replace(/[\r\n]/g, " ");
    if (!command) throw new Error("Console command is required");
    if (command.length > 500) throw new Error("Console command is too long");
    const response = await sourceRcon(loadStoredConfig(db), command);
    audit(db, { action: "CS_SERVER_COMMAND", entity: "counter_strike", details: JSON.stringify({ command }) });
    return { command, response };
  });
}



