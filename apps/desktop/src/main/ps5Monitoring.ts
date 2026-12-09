import { ipcMain } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createSocket } from "node:dgram";
import { isIPv4 } from "node:net";
import { execFileSync } from "node:child_process";
import { app } from "electron";
import { join } from "node:path";
import koffi from "koffi";

const CHIAKI_PATH = "C:\\Program Files\\chiaki-ng\\chiaki.exe";
const MAX_PS5_PROCESSES = 3;

type ManagedProcess = {
  deviceId: number;
  deviceName: string;
  pid: number;
  startedAt: string;
  process: ChildProcess;
  error: string | null;
};

const managed = new Map<number, ManagedProcess>();

type NativePS5Client = {
  initialize: () => number;
  lastError: () => string;
  startDiscovery: (addresses: string) => number;
  snapshot: () => string;
  pair: (mac: string, account: string, pin: string) => Promise<number>;
  previewStart: (token: number, mac: string, ip: string) => Promise<number>;
  previewTakeError: (token: number) => string;
  previewInput: (token: number, ...values: number[]) => number;
  previewRead: (token: number, destination: Buffer, capacity: number) => number;
  previewStop: (token: number) => void;
  shutdown: () => void;
};

let nativeClient: NativePS5Client | null = null;
let nativeClientError: string | null = null;

function loadNativePS5Client(): NativePS5Client {
  if (nativeClient) return nativeClient;
  if (nativeClientError) throw new Error(nativeClientError);

  const candidates = [
    join(process.resourcesPath, "ps5-native", "noxus-ps5-lan.dll"),
    join(process.cwd(), "build", "noxus-ps5", "bin", "Release", "noxus-ps5-lan.dll"),
    join(process.cwd(), "build", "noxus-ps5", "bin", "noxus-ps5-lan.dll"),
    join(app.getAppPath(), "build", "noxus-ps5", "bin", "Release", "noxus-ps5-lan.dll"),
    join(app.getAppPath(), "build", "noxus-ps5", "bin", "noxus-ps5-lan.dll"),
  ];
  const libraryPath = candidates.find(existsSync);
  if (!libraryPath) {
    throw new Error("Noxus PS5 client is not built yet. Build the native target first.");
  }

  try {
    const library = koffi.load(libraryPath);
    const pair = library.func("int noxus_ps5_pair(const char *, const char *, const char *)");
    nativeClient = {
      initialize: library.func("int noxus_ps5_initialize(void)"),
      lastError: library.func("const char *noxus_ps5_last_error(void)"),
      startDiscovery: library.func("int noxus_ps5_search_stations(const char *)"),
      snapshot: library.func("const char *noxus_ps5_discovery_snapshot(void)"),
      pair: (mac, account, pin) => new Promise((resolve, reject) =>
        pair.async(mac, account, pin, (error: Error | null, code: number) => error ? reject(error) : resolve(code))),
      previewStart: (token, mac, ip) => new Promise((resolve, reject) =>
        library.func("int noxus_preview_start(int, const char *, const char *)").async(token, mac, ip,
          (error: Error | null, code: number) => error ? reject(error) : resolve(code))),
      previewTakeError: library.func("const char *noxus_preview_take_error(int)"),
      previewInput: library.func("int noxus_preview_input(int, int, int, int, int, int, int)"),
      previewRead: library.func("int noxus_preview_read(int, void *, int)"),
      previewStop: library.func("void noxus_preview_stop(int)"),
      shutdown: library.func("void noxus_ps5_shutdown(void)"),
    };
    if (!nativeClient.initialize()) {
      throw new Error(nativeClient.lastError() || "Native client initialization failed.");
    }
    return nativeClient;
  } catch (error) {
    nativeClientError = error instanceof Error ? error.message : String(error);
    nativeClient = null;
    throw new Error(`Could not load the Noxus PS5 client: ${nativeClientError}`);
  }
}

function isPS5Device(device: any): boolean {
  const type = String(device?.type ?? "").trim().toLowerCase();
  const name = String(device?.name ?? "").trim().toLowerCase();

  const validType = type === "ps5" || type === "playstation 5";
  const validName = name.includes("ps5") || name.includes("playstation 5");

  return validType && validName;
}

function getPS5Devices(db: any) {
  return db.prepare(
    `SELECT id, name, type, ip, mac, status
     FROM devices
     WHERE status <> 'Deleted'
     ORDER BY id`
  ).all().filter(isPS5Device);
}

function getPS5Device(db: any, deviceId: number) {
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    throw new Error("Invalid PS5 device ID.");
  }

  const device = db.prepare(
    "SELECT id, name, type, ip FROM devices WHERE id = ?"
  ).get(deviceId);

  if (!device || !isPS5Device(device)) {
    throw new Error("The selected device is not a registered PS5.");
  }

  return device;
}

function isEntryRunning(entry: ManagedProcess): boolean {
  if (!entry.process) return false;
  return entry.process.exitCode === null && !entry.process.killed;
}

function pruneStoppedEntries() {
  let changed = false;
  for (const [deviceId, entry] of managed.entries()) {
    if (!isEntryRunning(entry)) {
      managed.delete(deviceId);
      changed = true;
    }
  }
}


type ChiakiConnection = {
  pid: number;
  remoteAddress: string;
  remotePort: number;
};

function getExternalChiakiConnections(): ChiakiConnection[] {
  if (process.platform !== "win32") return [];

  const script = `
    $chiakiPath = '${CHIAKI_PATH.replace(/'/g, "''")}'

    $processes = @(
      Get-CimInstance Win32_Process -Filter "Name = 'chiaki.exe'" |
      Where-Object {
        $_.ExecutablePath -and
        $_.ExecutablePath -ieq $chiakiPath
      }
    )

    $result = @(
      foreach ($p in $processes) {
        $connections = @(
          Get-NetTCPConnection -OwningProcess $p.ProcessId -State Established -ErrorAction SilentlyContinue |
          Where-Object { $_.RemotePort -eq 9295 }
        )

        foreach ($c in $connections) {
          [PSCustomObject]@{
            pid = [int]$p.ProcessId
            remoteAddress = [string]$c.RemoteAddress
            remotePort = [int]$c.RemotePort
          }
        }
      }
    )

    ConvertTo-Json -InputObject @($result) -Compress
  `;

  try {
    const output = execFileSync("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy", "Bypass",
      "-Command", script,
    ], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 10000,
    }).trim();

    if (!output) return [];

    const parsed = JSON.parse(output);
    const records = Array.isArray(parsed) ? parsed : [parsed];

    return records.filter((item: any) =>
      Number.isInteger(item?.pid) &&
      typeof item?.remoteAddress === "string" &&
      item.remotePort === 9295
    );
  } catch (error) {
    console.error("[PS5] Could not inspect Chiaki connections:", error);
    return [];
  }
}

function getStatus(db: any) {
  pruneStoppedEntries();

  const devices = getPS5Devices(db);
  const connections = getExternalChiakiConnections();

  return devices.map((device: any) => {
    const entry = managed.get(device.id);
    const managedRunning = Boolean(entry && isEntryRunning(entry));

    const matchingConnection = connections.find((connection) =>
      connection.remoteAddress === String(device.ip ?? "").trim()
    );

    const externalRunning = Boolean(matchingConnection) && !managedRunning;

    return {
      deviceId: device.id,
      name: device.name,
      ip: device.ip ?? null,
      mac: device.mac ?? null,
      type: device.type,

      // running means Noxus-owned process only.
      running: managedRunning,
      pid: managedRunning ? entry?.pid ?? null : matchingConnection?.pid ?? null,
      startedAt: managedRunning ? entry?.startedAt ?? null : null,
      error: entry?.error ?? null,

      // Read-only discovery fields.
      externalRunning,
      connected: Boolean(matchingConnection),
      connectedIp: matchingConnection?.remoteAddress ?? null,
      connectionState: matchingConnection ? "connected" : "not-connected",
      processState: managedRunning ? "managed" : externalRunning ? "external" : "stopped",
      canStop: managedRunning,
      canStart: !managedRunning && !externalRunning,
    };
  });
}

function stopEntry(entry: ManagedProcess): boolean {
  const child = entry.process;
  if (!child) return false;
  if (child.exitCode !== null || child.killed) return false;
  return child.kill();
}

export function registerPS5MonitoringHandlers(db: any) {
  const previews = new Map<number, { token: number; owner: Electron.WebContents; touched: number; buffer: Buffer; onDestroyed: () => void }>();
  let sequence = 0;
  function stopPreview(token: number) {
    const preview = previews.get(token);
    if (!preview) return;
    previews.delete(token);
    preview.owner.removeListener("destroyed", preview.onDestroyed);
    nativeClient?.previewStop(token);
  }
  const watchdog = setInterval(() => {
    for (const [token, preview] of previews) {
      if (Date.now() - preview.touched > 15000) stopPreview(token);
    }
  }, 5000);
  watchdog.unref();
  app.once("before-quit", () => { clearInterval(watchdog); for (const token of previews.keys()) stopPreview(token); });
  ipcMain.handle("ps5:preview:start", async (event, mac: string) => {
    const device = getPS5Devices(db).find((d: any) => d.mac?.replace(/[:-]/g, "").toLowerCase() === mac);
    if (!event.senderFrame?.url.endsWith("#/ps5-monitoring-window") || !device || !isIPv4(device.ip))
      throw new Error("Select the linked station in PS5 Monitoring.");
    const token = ++sequence;
    const code = await loadNativePS5Client().previewStart(token, mac, device.ip);
    const refusalMessages: Record<number, string> = {
      1: "Preview already running.",
      2: "Could not find this PS5 on the local network. Check its IP and Wi-Fi connection.",
      3: "Cannot restore the saved pairing.",
      4: "The native Remote Play client could not initialize the stream.",
      10: "The Remote Play client reports another live session.",
      11: "This Noxus client is not paired with the selected PS5.",
      13: "Remote Play is disabled for this console.",
      14: "The PSN sign-in has expired.",
      15: "This stream requires a PSN account.",
      16: "The PS5 rejected the stream settings.",
      17: "The cloud launch was refused.",
      18: "The stream start was cancelled.",
      19: "Windows could not start the Remote Play worker thread.",
      20: "The PS5 has no saved network address.",
      21: "The local network refused the Remote Play connection.",
      22: "The PS5 did not answer the Remote Play connection check.",
      23: "The Remote Play connection was cancelled.",
      24: "The PS5 was removed from this client.",
      25: "Remote Play is unavailable in the current network setup.",
      30: "The native client could not be created.",
      31: "The native client failed while starting the stream.",
    };
    if (code) {
      const detail = code === 30 || code === 31 ? loadNativePS5Client().previewTakeError(token) : "";
      throw new Error([refusalMessages[code] || `Remote Play could not start (native error ${code}).`, detail].filter(Boolean).join(" "));
    }
    if (event.sender.isDestroyed()) {
      loadNativePS5Client().previewStop(token);
      throw new Error("PS5 Monitoring was closed while the stream was starting.");
    }
    const entry = { token, owner: event.sender, touched: Date.now(), buffer: Buffer.alloc(2097152), onDestroyed: () => stopPreview(token) };
    previews.set(token, entry);
    event.sender.once("destroyed", entry.onDestroyed);
    return token;
  });
  ipcMain.handle("ps5:preview:input", (event, token: number, ...values: number[]) => {
    const preview = previews.get(token);
    if (!preview || preview.owner !== event.sender || preview.token !== token ||
        !event.senderFrame?.url.endsWith("#/ps5-monitoring-window")) throw new Error("Preview closed.");
    const [buttons = -1, specialButtons = -1] = values;
    if (values.length !== 6 || !values.every(Number.isInteger) || buttons < 0 || buttons > 65535 ||
        specialButtons < 0 || specialButtons > 3 || values.slice(2).some(v => Math.abs(v) > 32767))
      throw new Error("Invalid controller input.");
    if (!loadNativePS5Client().previewInput(token, ...values)) throw new Error("The console could not accept controller input.");
  });
  ipcMain.handle("ps5:preview:read", (event, token: number) => {
    const preview = previews.get(token);
    if (!preview || preview.token !== token || preview.owner !== event.sender) throw new Error("Preview closed.");
    preview.touched = Date.now();
    const frames: Uint8Array[] = [];
    const client = loadNativePS5Client();
    for (let i = 0; i < 6; i++) {
      const size = client.previewRead(token, preview.buffer, preview.buffer.length);
      if (size < 0) {
        if (frames.length) break;
        stopPreview(token);
        throw new Error("The PS5 ended the Remote Play session.");
      }
      if (!size) break;
      frames.push(Uint8Array.from(preview.buffer.subarray(0, size)));
    }
    return frames;
  });
  ipcMain.handle("ps5:preview:stop", (event, token: number) => {
    if (previews.get(token)?.owner === event.sender) stopPreview(token);
  });
  const pairingNow = new Set<string>();
  const pairedHere = new Set<string>();
  ipcMain.handle("ps5:native:pair", async (event, mac: string, account: string, pin: string) => {
    if (!event.senderFrame?.url.endsWith("#/ps5-monitoring-window")) throw new Error("Open PS5 Monitoring to pair.");
    if (!/^[a-f0-9]{12}$/i.test(mac) || !/^[0-9]{8}$/.test(pin) || !/^[A-Za-z0-9+/]{11}=$/.test(account)) throw new Error("Enter your Base64 PSN Account ID and the eight-digit link code.");
    if (!getPS5Devices(db).some((d: any) => d.mac?.replace(/[:-]/g, "").toLowerCase() === mac)) throw new Error("Select a Noxus station first.");
    if (pairingNow.has(mac)) throw new Error("Pairing already in progress.");
    pairingNow.add(mac);
    try {
      const code = await loadNativePS5Client().pair(mac, account, pin);
      if (code) throw new Error(["", "Check the account ID and code.", "Turn on the console and refresh discovery.", "Console refused pairing. Check the account and generate a new code.", "Console did not complete pairing. Check Remote Play and retry.", "Windows could not save the pairing."][code] || "Pairing failed.");
      pairedHere.add(mac);
    } finally { pairingNow.delete(mac); }
  });
  ipcMain.handle("ps5:native:link", (event, deviceId: number, mac: string) => {
    if (!event.senderFrame?.url.endsWith("#/ps5-monitoring-window")) throw new Error("Open PS5 Monitoring to link a console.");
    if (!Number.isInteger(deviceId) || !/^[a-f0-9]{12}$/i.test(mac)) throw new Error("Invalid console selection.");
    const device = getPS5Devices(db).find((row: any) => row.id === deviceId);
    const nearby = JSON.parse(loadNativePS5Client().snapshot()).devices.find((row: any) => row.mac === mac);
    if (!device || !nearby || !isIPv4(nearby.ip)) throw new Error("Refresh discovery and select the console again.");
    const normalize = (value: string) => String(value || "").replace(/[:-]/g, "").toLowerCase();
    if (device.mac && normalize(device.mac) !== normalize(mac)) throw new Error("This station already has a different console.");
    db.transaction(() => {
      const stations = getPS5Devices(db);
      if (stations.some((row: any) => row.id !== deviceId && row.ip === nearby.ip && normalize(row.mac) !== normalize(mac))) throw new Error("Another station uses this IP with a different console ID.");
      for (const row of stations) {
        if (row.id !== deviceId && normalize(row.mac) === normalize(mac)) {
          db.prepare("UPDATE devices SET ip = '', mac = '' WHERE id = ?").run(row.id);
        }
      }
      db.prepare("UPDATE devices SET ip = ?, mac = ? WHERE id = ? AND status <> 'Deleted'").run(nearby.ip, mac.match(/../g)!.join(":"), deviceId);
    })();
  });
  ipcMain.handle("ps5:native:start-discovery", () => {
    const client = loadNativePS5Client();
    const addresses = getPS5Devices(db).map((row: { ip: string }) => row.ip).filter(isIPv4);
    const targets = [...new Set(addresses)].slice(0, 32).join(" ");
    if (!client.startDiscovery(targets)) {
      throw new Error(client.lastError() || "The Noxus PS5 network search could not start.");
    }
    return JSON.parse(client.snapshot());
  });

  ipcMain.handle("ps5:native:get-discovery", () => {
    const client = loadNativePS5Client();
    const result = JSON.parse(client.snapshot());
    for (const device of result.devices) device.paired ||= pairedHere.has(device.mac);
    return result;
  });

  app.once("before-quit", () => {
    try {
      nativeClient?.shutdown();
      nativeClient = null;
    } catch (error) {
      console.error("[PS5] Native client shutdown failed:", error);
    }
  });

  ipcMain.handle("ps5:get-status", async () => {
    const devices = getStatus(db);
    const targets = new Set<string>(devices.map((d: { ip: string | null }) => String(d.ip ?? "").trim()).filter(isIPv4));
    const states = new Map<string, string>();
    if (targets.size) {
      const socket = createSocket("udp4");
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 1500);
          socket.once("close", () => clearTimeout(timer));
          socket.once("error", reject);
          socket.on("message", (data, peer) => {
            if (!targets.has(peer.address)) return;
            const reply = data.toString("ascii");
            const status = /^HTTP\/1\.1 (200|620)\b/.exec(reply);
            if (!status || !/^host-type:[ \t]*PS5\r?$/im.test(reply)) return;
            states.set(peer.address, status[1] === "200" ? "Online" : "Rest mode");
            if (states.size === targets.size) resolve();
          });
          socket.bind(0, () => {
            const query = Buffer.from("SRCH * HTTP/1.1\ndevice-discovery-protocol-version:00030010\n\0");
            for (const ip of targets) socket.send(query, 9302, ip, (err) => {
              if (err) states.set(ip, "Network error");
            });
          });
        });
      } finally {
        socket.close();
      }
    }
    return devices.map((device: { ip: string | null }) => ({
      ...device,
      networkState: states.get(String(device.ip ?? "").trim()) ?? "No response",
    }));
  });

  ipcMain.handle("ps5:start", (_event, deviceId: number) => {
    const device = getPS5Device(db, deviceId);
    pruneStoppedEntries();
    const existing = managed.get(deviceId);

    if (existing && isEntryRunning(existing)) {
      return {
        success: false,
        message: "Chiaki is already running for this device.",
        status: getStatus(db),
      };
    }

    if (managed.size >= MAX_PS5_PROCESSES) {
      throw new Error("Maximum of 3 PS5 monitoring processes reached.");
    }

    if (!existsSync(CHIAKI_PATH)) {
      throw new Error(`Chiaki executable not found: ${CHIAKI_PATH}`);
    }

    const child = spawn(CHIAKI_PATH, [], {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
      shell: false,
    });

    const entry: ManagedProcess = {
      deviceId,
      deviceName: device.name,
      process: child,
      pid: child.pid ?? -1,
      startedAt: new Date().toISOString(),
      error: null,
    };

    managed.set(deviceId, entry);
    child.unref();
    child.once("error", (error) => {
      entry.error = error.message;
      if (managed.get(deviceId) === entry) managed.delete(deviceId);
    });

    child.once("exit", () => {
      if (managed.get(deviceId) === entry) managed.delete(deviceId);
    });

    return {
      success: true,
      message: "Chiaki process started independently. Select the intended console in its window.",
      pid: child.pid ?? null,
      status: getStatus(db),
    };
  });

  ipcMain.handle("ps5:stop", (_event, deviceId: number) => {
    getPS5Device(db, deviceId);
    const entry = managed.get(deviceId);

    if (!entry) {
      return { success: false, message: "No Noxus-managed process is running." };
    }

    const stopped = stopEntry(entry);
    managed.delete(deviceId);
    return {
      success: stopped,
      message: stopped ? "Chiaki stop requested." : "The recorded Chiaki process is no longer running.",
      status: getStatus(db),
    };
  });

  ipcMain.handle("ps5:stop-all", () => {
    let stoppedCount = 0;
    for (const entry of [...managed.values()]) {
      if (stopEntry(entry)) stoppedCount++;
      managed.delete(entry.deviceId);
    }
    return { success: true, stoppedCount, status: getStatus(db) };
  });
}





