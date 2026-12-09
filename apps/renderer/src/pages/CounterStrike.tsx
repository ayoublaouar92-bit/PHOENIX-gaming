import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Bot, Gamepad2, Map, Megaphone, Mic, Package, Pause, RefreshCw, RotateCcw, Save, Send, ShieldCheck, Users } from "lucide-react";
import { handleUnauthorized } from "../lib/auth";
import { startKioskLiveTalk } from "../lib/kiosk-voice";
import { isAdmin, loadCurrentStaff, type StaffUser } from "../lib/staff-ui";

const buttonClass = "inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-violet-400/30 bg-violet-500/15 px-4 text-sm font-semibold text-violet-100 transition hover:bg-violet-500/25 disabled:cursor-not-allowed disabled:opacity-45";

const fieldClass = "h-11 w-full rounded-lg border border-white/10 bg-[#080b16] px-4 text-sm text-white outline-none placeholder:text-white/25 focus:border-violet-400/60";

type Config = { host: string; port: number; hasPassword: boolean };
type Status = { hostname: string; map: string; playersLine: string; raw: string; host: string; port: number };
type DeviceOption = { id: number; name: string };

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export default function CounterStrike() {
  const api = window.api;
  const [staff, setStaff] = useState<StaffUser | null>(null);
  const [config, setConfig] = useState<Config>({ host: "", port: 27015, hasPassword: false });
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<Status | null>(null);
  const [consoleCommand, setConsoleCommand] = useState("");
  const [broadcast, setBroadcast] = useState("");
  const [cfgCommands, setCfgCommands] = useState("");
  const [map, setMap] = useState("de_dust2");
  const [output, setOutput] = useState("Ready.");
  const [controlReply, setControlReply] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [devices, setDevices] = useState<DeviceOption[]>([]);
  const [announcementTarget, setAnnouncementTarget] = useState("");
  const [announcementStatus, setAnnouncementStatus] = useState("");
  const [cssPath, setCssPath] = useState(String.raw`C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\bin\win64`);
  const [cssStatus, setCssStatus] = useState<any>(null);
  const [workshopId, setWorkshopId] = useState("3845769470");
  const [workshopConfig, setWorkshopConfig] = useState<any>(null);
  const [cs2Running, setCs2Running] = useState(false);
  const [cs2Pid, setCs2Pid] = useState<number | null>(null);
  const [cs2Hostname, setCs2Hostname] = useState("NOXUS GAMING CS2");
  const [cs2RconPassword, setCs2RconPassword] = useState("");
  const [talking, setTalking] = useState(false);
  const talkRef = useRef<{ stop: () => Promise<void> } | null>(null);
  const wantTalk = useRef(false);
  const canConfigure = useMemo(() => isAdmin(staff), [staff]);

  async function load() {
    try {
      setError("");
      const [current, saved, deviceList, cfg] = await Promise.all([loadCurrentStaff(api), api.getCsConfig(), api.getDevices(), api.getCsCfgCommands()]);
      setStaff(current);
      setConfig(saved);
      setDevices(Array.isArray(deviceList) ? deviceList : []);
      setCfgCommands(String(cfg?.commands || ""));
      if (cfg?.gameBinPath) setCssPath(String(cfg.gameBinPath));
    } catch (e) {
      console.error(e);
      setError("Unable to load Counter-Strike server settings.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  useEffect(() => {
    let cancelled = false;
    if (api.isRemote) {
      setWorkshopConfig({ exists: false, serverAddonIds: [], clientAddonIds: [] });
      return () => { cancelled = true; };
    }
    void api.getCsWorkshopConfig({ gameBinPath: cssPath })
      .then((result) => { if (!cancelled) setWorkshopConfig(result); })
      .catch((e: unknown) => { if (!cancelled) setError(errorMessage(e)); });
    return () => { cancelled = true; };
  }, [cssPath]);

  useEffect(() => {
    return () => {
      void talkRef.current?.stop();
    };
  }, []);

  async function refreshStatus() {
    try {
      setBusy(true); setError("");
      const result = await api.getCsStatus();
      setStatus(result);
      setOutput(result.raw || "Server responded.");
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError(errorMessage(e));
    } finally { setBusy(false); }
  }

  async function saveConfig(event: FormEvent) {
    event.preventDefault();
    if (!canConfigure) { window.alert("Counter-Strike server settings are Admin only."); return; }
    try {
      setBusy(true); setError("");
      const next = await api.updateCsConfig({ host: config.host, port: Number(config.port), password });
      setConfig(next); setPassword("");
      setOutput("Server settings saved. Use Refresh status to test the RCON connection.");
    } catch (e: unknown) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }

  async function action(action: string, value?: string | number | boolean) {
    setControlReply("Sending command…");
    try {
      setBusy(true); setError("");
      const result = await api.csAction({ action, ...(value !== undefined && { value }), gameBinPath: cssPath });
      setControlReply([result.command, result.response || "Command sent."].join("\n"));
      setOutput(result.response || `${result.command} sent.`);
      if (action === "change-map") setMap(String(value || map));
    } catch (e: unknown) {
      console.error(e);
      setControlReply(errorMessage(e));
      if (handleUnauthorized(e)) return;
      setError(errorMessage(e));
    } finally { setBusy(false); }
  }

  async function stopTalk() {
    wantTalk.current = false;
    const session = talkRef.current;
    talkRef.current = null;
    setTalking(false);
    if (session) await session.stop();
  }

  async function startTalk() {
    if (talkRef.current) return;
    wantTalk.current = true;
    try {
      setError("");
      const targetDeviceId = announcementTarget ? Number(announcementTarget) : null;
      const targetName = targetDeviceId
        ? devices.find((d) => d.id === targetDeviceId)?.name || `Device #${targetDeviceId}`
        : "All Kiosks";
      const session = await startKioskLiveTalk(api, targetDeviceId);
      if (!wantTalk.current) {
        await session.stop();
        return;
      }
      talkRef.current = session;
      setTalking(true);
      setOutput(`Live mic open to ${targetName}. Keep holding to talk.`);
    } catch (e: unknown) {
      setTalking(false);
      talkRef.current = null;
      wantTalk.current = false;
      setError(errorMessage(e));
    }
  }

  async function announce(sound: string) {
    setAnnouncementStatus("");
    try {
      setBusy(true); setError("");
      const targetDeviceId = announcementTarget ? Number(announcementTarget) : null;
      const targetName = targetDeviceId
        ? devices.find((d) => d.id === targetDeviceId)?.name || `Device #${targetDeviceId}`
        : "All Kiosks";
      await api.kioskAnnounce({ sound, targetDeviceId });
      setAnnouncementStatus(`Manager accepted the announcement for ${targetName}.`);
    } catch (e: unknown) { setAnnouncementStatus(errorMessage(e)); }
    finally { setBusy(false); }
  }

  async function refreshCs2Process() {
    try {
      setBusy(true); setError("");
      const result = await api.getCsProcessStatus();
      setCs2Running(Boolean(result.running));
      setCs2Pid(result.pid ?? null);
      if (result.output) setOutput(String(result.output));
    } catch (e: unknown) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }

  async function startCs2FromNoxus() {
    if (!canConfigure) { window.alert("Starting CS2 server is Admin only."); return; }
    try {
      setBusy(true); setError("");
      const result = await api.startCsServer({ gameBinPath: cssPath, map, hostname: cs2Hostname, rconPassword: cs2RconPassword, port: Number(config.port || 27015), lan: true });
      setCs2Running(Boolean(result.running));
      setCs2Pid(result.pid ?? null);
      setCs2RconPassword("");
      setConfig(await api.getCsConfig());
      setOutput(result.output || "CS2 server started from Noxus.");
      window.alert("CS2 server started from Noxus.");
    } catch (e: unknown) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }

  async function stopCs2FromNoxus() {
    if (!canConfigure) { window.alert("Stopping CS2 server is Admin only."); return; }
    try {
      setBusy(true); setError("");
      const result = await api.stopCsServer();
      setCs2Running(Boolean(result.running));
      setCs2Pid(result.pid ?? null);
      setOutput(result.output || "CS2 server stop requested.");
    } catch (e: unknown) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }



  async function checkCssInstall() {
    try {
      setBusy(true); setError("");
      const result = await api.checkCounterStrikeSharp({ gameBinPath: cssPath });
      setCssStatus(result);
      if (result.latestError) { setError(result.latestError); return; }
      if (result.updateAvailable) {
        setOutput(
          `Update needed — CSS ${result.installedVersion || "missing"} → ${result.latestVersion || "?"}; Metamod ${result.installedMetamodVersion || "missing"} → ${result.latestMetamodVersion || "?"}`,
        );
      } else {
        setOutput(
          `Up to date — CounterStrikeSharp ${result.installedVersion || result.latestVersion || "ok"}, Metamod ${result.installedMetamodVersion || result.latestMetamodVersion || "ok"}`,
        );
      }
    } catch (e: unknown) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }

  async function installCss() {
    if (!canConfigure) { window.alert("CounterStrikeSharp install is Admin only."); return; }
    try {
      setBusy(true); setError("");
      setOutput("Preparing CS2 updates, NyriumSkins, and its local database. First-time setup downloads MariaDB and asks Windows for administrator approval.");
      const result = await api.installCounterStrikeSharp({ gameBinPath: cssPath });
      if (!api.isRemote) setWorkshopConfig(await api.getCsWorkshopConfig({ gameBinPath: cssPath }));
      setCssStatus(await api.checkCounterStrikeSharp({ gameBinPath: cssPath }));
      setOutput(result.output || `Installed CSS ${result.installedVersion} and Metamod ${result.metamodVersion}.`);
      window.alert(
        `Installed MultiAddonManager and:\n- Metamod ${result.metamodVersion || ""}\n- CounterStrikeSharp ${result.installedVersion || ""}\n\n${result.nyriumMessage || ""}\n\nRestart CS2 to apply the changes.`,
      );
    } catch (e: unknown) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }

  async function saveWorkshopConfig() {
    if (!canConfigure) { window.alert("Workshop settings are Admin only."); return; }
    if (api.isRemote) { window.alert("Change Workshop delivery from the Manager PC."); return; }
    try {
      setBusy(true); setError("");
      const result = await api.updateCsWorkshopConfig({ gameBinPath: cssPath, workshopId });
      setWorkshopConfig(result);
      setOutput("Workshop item " + workshopId + " added to the server and client addon lists. Restart CS2 to apply it.");
    } catch (e: unknown) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }

  async function saveCfgCommands() {
    if (!canConfigure) { window.alert("CFG commands are Admin only."); return; }
    try {
      setBusy(true); setError("");
      const result = await api.updateCsCfgCommands({ commands: cfgCommands, gameBinPath: cssPath });
      setCfgCommands(result.commands);
      const skipped = Array.isArray(result.skipped) && result.skipped.length
        ? `\nNot written into the map file, because they restart or change the map and can crash the server: ${result.skipped.join(" | ")}`
        : "";
      const mapGroupWarning = result.mapGroupWarning ? `\n${result.mapGroupWarning}` : "";
      setOutput(`CFG saved. It loads again on the next map.\n${result.cfgPath || ""}${skipped}${mapGroupWarning}`);
    } catch (e: unknown) {
      if (handleUnauthorized(e)) return;
      setError(errorMessage(e));
    } finally { setBusy(false); }
  }

  async function sendCommand(event: FormEvent) {
    event.preventDefault();
    const command = consoleCommand.trim();
    if (!command) return;
    try {
      setBusy(true); setError("");
      const result = await api.sendCsCommand(command);
      setOutput(result.response || `${result.command} sent.`);
      setConsoleCommand("");
    } catch (e: unknown) {
      if (handleUnauthorized(e)) return;
      setError(errorMessage(e));
    } finally { setBusy(false); }
  }

  if (loading) return <div className="p-6 text-sm text-white/50" >Loading Counter-Strike server...</div>;

  return (
    <div className="space-y-6" >
      <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between" >
        <div>
          <p className="mb-2 text-sm text-violet-300" >GAME SERVER</p>
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold sm:text-3xl" ><Gamepad2 className="shrink-0 text-violet-300"  /> Counter-Strike Server</h1>
          <p className="mt-2 text-sm text-white/45" >Manage the dedicated server through RCON from Noxus Arena.</p>
        </div>
        <button className={`${buttonClass} w-full sm:w-auto`} type="button" onClick={() => void refreshStatus()} disabled={busy} ><RefreshCw className={busy ? "animate-spin" : ""} size={16}  /> Refresh status</button>
      </section>

      {error && <div className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200" >{error}</div>}
      {api.isRemote && (
        <div className="rounded-lg border border-amber-400/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-100" >
          Starting and stopping the CS2 process must be done on the PC Manager. RCON commands still work from the phone.
        </div>
      )}

      <section className="grid gap-4 md:grid-cols-3" >
        <div className="rounded-xl border border-white/10 bg-[#121522] p-5" ><p className="text-xs uppercase tracking-wider text-white/35" >Server</p><p className="mt-3 truncate text-lg font-semibold" >{status?.hostname || "Not checked"}</p><p className="mt-2 text-sm text-white/45" >{config.host || "Host not configured"}:{config.port}</p></div>
        <div className="rounded-xl border border-white/10 bg-[#121522] p-5" ><p className="flex items-center gap-2 text-xs uppercase tracking-wider text-white/35" ><Map size={14} /> Map</p><p className="mt-3 text-lg font-semibold" >{status?.map || "-"}</p><p className="mt-2 text-sm text-white/45" >Use Change map below.</p></div>
        <div className="rounded-xl border border-white/10 bg-[#121522] p-5" ><p className="flex items-center gap-2 text-xs uppercase tracking-wider text-white/35" ><Users size={14} /> Players</p><p className="mt-3 text-lg font-semibold" >{status?.playersLine || "-"}</p><p className="mt-2 text-sm text-white/45" >Updated when status is refreshed.</p></div>
      </section>

      <section className="rounded-xl border border-white/10 bg-[#121522] p-5" >
        <h2 className="text-lg font-semibold" >Kiosk announcements</h2>
        <p className="mt-1 text-sm text-white/45" >
          Choose the target PC first. Use &quot;All active Kiosks&quot; unless you want one device only.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2" >
          <select className={fieldClass}  value={announcementTarget} onChange={(e) => setAnnouncementTarget(e.target.value)}>
            <option value="">All active Kiosks</option>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <button className={buttonClass} disabled={busy}  onClick={() => void announce("what_do_you_want")}>What Do You Want</button>
          <button className={buttonClass} disabled={busy}  onClick={() => void announce("car_horn")}>Car Horn</button>
          <button className={buttonClass} disabled={busy}  onClick={() => void announce("memes_warning")}>Memes Warning</button>
          <button className={buttonClass} disabled={busy}  onClick={() => void announce("stfu")}>Shut Up</button>
        </div>
        {announcementStatus && <p role="status" className="mt-3 text-sm text-white/70">{announcementStatus}</p>}
        <button className={`${buttonClass} mt-4 w-full select-none touch-none ${talking ? "border-rose-400/50 bg-rose-500/25 text-rose-100" : ""}`}
          type="button"
          
          onContextMenu={(event) => event.preventDefault()}
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            void startTalk();
          }}
          onPointerUp={() => void stopTalk()}
          onPointerCancel={() => void stopTalk()}
        >
          <Mic size={16} />
          {talking ? "Speaking... release to stop" : "Hold to talk to kiosks"}
        </button>
        <p className="mt-2 text-xs text-white/40" >
          Speak from this Manager PC. The selected kiosk PCs hear you live. Keep Noxus and each kiosk running on the shop LAN.
        </p>
      </section>

      <section className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]" >
        <div className="space-y-6" >

          <div className="rounded-xl border border-white/10 bg-[#121522] p-5" >
            <h2 className="text-lg font-semibold" >CS2 server process</h2>
            <p className="mt-1 text-sm text-white/45" >Start or stop the local dedicated server from Noxus.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2" >
              <input className={fieldClass} disabled={!canConfigure || busy}  value={cssPath} onChange={(event) => setCssPath(event.target.value)} placeholder="CS2 game\bin\win64 path" />
              <input className={fieldClass} disabled={!canConfigure || busy}  value={cs2Hostname} onChange={(event) => setCs2Hostname(event.target.value)} placeholder="Server hostname" />
              <input className={fieldClass} disabled={!canConfigure || busy}  value={map} onChange={(event) => setMap(event.target.value)} placeholder="Start map, e.g. de_dust2" />
              <input className={fieldClass} disabled={!canConfigure || busy} type="password" value={cs2RconPassword} onChange={(event) => setCs2RconPassword(event.target.value)} placeholder={config.hasPassword ? "RCON password (leave blank to keep)" : "RCON password"} />
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-3" >
              <button className={buttonClass} type="button" disabled={busy}  onClick={() => void refreshCs2Process()}><RefreshCw size={16} /> Process status</button>
              <button className={buttonClass} type="button" disabled={!canConfigure || busy || cs2Running}  onClick={() => void startCs2FromNoxus()}><ShieldCheck size={16} /> Start CS2</button>
              <button className={buttonClass} type="button" disabled={!canConfigure || busy || !cs2Running}  onClick={() => void stopCs2FromNoxus()}><Pause size={16} /> Stop CS2</button>
            </div>
            <p className="mt-3 text-xs text-white/45" >Status: <span className={cs2Running ? "text-emerald-300" : "text-amber-300"} >{cs2Running ? `Running${cs2Pid ? ` - PID ${cs2Pid}` : ""}` : "Not started by Noxus"}</span></p>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#121522] p-5" >
            <h2 className="text-lg font-semibold" >Server controls</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" >
              <button className={buttonClass} disabled={busy}  onClick={() => void action("restart", 5)}><RotateCcw size={16} /> Restart round</button>
              <button className={buttonClass} disabled={busy}  onClick={() => void action("cfg")}><ShieldCheck size={16} /> CFG</button>
              <button className={buttonClass} disabled={busy}  onClick={() => void action("pause")}><Pause size={16} /> Pause match</button>
              <button className={buttonClass} disabled={busy} onClick={() => void action("resume")}>Resume match</button>
              <button className={buttonClass} disabled={busy}  onClick={() => void action("friendly-fire", true)}><ShieldCheck size={16} /> Friendly fire ON</button>
              <button className={buttonClass} disabled={busy}  onClick={() => void action("friendly-fire", false)}><ShieldCheck size={16} /> Friendly fire OFF</button>
              <button className={buttonClass} disabled={busy}  onClick={() => void action("add-bot")}><Bot size={16} /> Add bot</button>
              <button className={buttonClass} disabled={busy}  onClick={() => void action("remove-bots")}><Bot size={16} /> Remove bots</button>
            </div>
            {controlReply && <pre className="mt-3 max-h-36 overflow-auto whitespace-pre-wrap text-sm" role="status">{controlReply}</pre>}
            <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto]" >
              <div className="rounded-lg border border-white/10 bg-[#080b16] p-3" >
                <div className="mb-3 flex items-center justify-between gap-3" >
                  <span className="text-xs text-white/45" >Selected map</span>
                  <b className="text-sm text-amber-300" >{map || "Select a map"}</b>
                </div>
                <div className="grid max-h-44 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3" >
                  {["de_dust2", "de_mirage", "de_inferno", "de_nuke", "de_ancient", "de_anubis", "de_vertigo", "de_overpass", "de_train", "de_cache", "cs_office", "de_basalt", "de_edifice", "de_jura", "de_palais"].map((mapName) => (
                    <button className={`h-9 rounded-md border px-2 text-xs font-semibold transition ${map === mapName ? "border-amber-400 bg-amber-400/15 text-amber-200" : "border-white/10 bg-white/[0.03] text-white/55 hover:border-violet-400/40 hover:text-white"}`}
                      key={mapName}
                      type="button"
                      disabled={busy}
                      onClick={() => setMap(mapName)}
                      
                    >
                      {mapName}
                    </button>
                  ))}
                </div>
              </div>
              <button className={buttonClass} disabled={busy || !map}  onClick={() => void action("change-map-cfg", map)}><Map size={16} /> Change map</button>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto]" ><input className={fieldClass}  value={broadcast} onChange={(event) => setBroadcast(event.target.value)} placeholder="Message for all players" /><button className={buttonClass} disabled={busy || !broadcast.trim()}  onClick={() => void action("broadcast", broadcast)}><Megaphone size={16} /> Broadcast</button></div>
          </div>


          <div className="rounded-xl border border-white/10 bg-[#121522] p-5" >
            <h2 className="text-lg font-semibold">CS2 server updates</h2>
            <p className="mt-1 text-sm text-white/45">
              Stop CS2 before updating. Install / Update installs NyriumSkins, preserves existing database settings, and automatically provisions a local database when none is configured. First-time database setup downloads MariaDB and asks Windows for administrator approval.
            </p>
            <div className="mt-4 space-y-3" >
              <input className={fieldClass} disabled={!canConfigure || busy}  value={cssPath} onChange={(event) => setCssPath(event.target.value)} placeholder="CS2 game\bin\win64 path" />
              <div className="grid gap-3 sm:grid-cols-2" >
                <button className={buttonClass} type="button" disabled={busy}  onClick={() => void checkCssInstall()}><RefreshCw size={16} /> Check for update</button>
                <button className={buttonClass} type="button" disabled={!canConfigure || busy}  onClick={() => void installCss()}><ShieldCheck size={16} /> Install / Update</button>
              </div>
              {cssStatus && (
                <div className="rounded-lg border border-white/10 bg-[#080b16] p-3 text-xs text-white/55 space-y-1" >
                  <p>Target: {cssStatus.csgoPath}</p>
                  <p className={cssStatus.metamodExists ? "text-emerald-300" : "text-amber-300"} >
                    Metamod: {cssStatus.metamodExists
                      ? (cssStatus.installedMetamodVersion || "installed (version unknown)")
                      : "not found"}
                    {cssStatus.latestMetamodVersion ? ` → latest ${cssStatus.latestMetamodVersion}` : ""}
                  </p>
                  <p className={cssStatus.counterStrikeSharpExists ? "text-emerald-300" : "text-amber-300"} >
                    CounterStrikeSharp: {cssStatus.counterStrikeSharpExists
                      ? (cssStatus.installedVersion || "installed (version unknown)")
                      : "not found"}
                    {cssStatus.latestVersion ? ` → latest ${cssStatus.latestVersion}` : ""}
                  </p>
                  <p className={cssStatus.gameInfoHasMetamod ? "text-emerald-300" : "text-amber-300"} >
                    gameinfo.gi Metamod line: {cssStatus.gameInfoHasMetamod ? "ok" : "missing (Install / Update will add it)"}
                  </p>
                  <p className={cssStatus.updateAvailable ? "text-amber-300" : "text-white/55"} >
                    {cssStatus.updateAvailable
                      ? "Update needed for skins stack"
                      : cssStatus.latestError
                        ? cssStatus.latestError
                        : "Stack looks up to date"}
                  </p>
                </div>
              )}
              <p className="text-xs text-amber-200/80" >Stop CS2 before updating. If install fails on Program Files, run Noxus Arena as Administrator.</p>
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#121522] p-5">
            <h2 className="flex items-center gap-2 text-lg font-semibold"><Package size={18} /> Workshop skin delivery</h2>
            <p className="mt-2 text-sm text-white/45">
              Save the Workshop item for the selected CS2 server, then restart it and reconnect the players.
              MultiAddonManager downloads the item when the server loads the settings.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
              <input
                className={fieldClass}
                value={workshopId}
                onChange={(event) => setWorkshopId(event.target.value)}
                disabled={!canConfigure || busy || api.isRemote}
                inputMode="numeric"
                aria-label="NyriumSkins Workshop item ID"
                placeholder="Steam Workshop item ID"
              />
              <button
                className={buttonClass}
                type="button"
                disabled={!canConfigure || busy || api.isRemote || !(workshopConfig?.exists || workshopConfig?.multiAddonManagerInstalled)}
                onClick={() => void saveWorkshopConfig()}
              >
                <Save size={16} /> Save Workshop ID
              </button>
            </div>
            <p className="mt-2 text-xs text-white/40">
              {workshopConfig?.exists
                ? <>Config: {workshopConfig.configPath} — server items: {(workshopConfig.serverAddonIds || []).join(", ") || "none"} — client items: {(workshopConfig.clientAddonIds || []).join(", ") || "none"}</>
                : workshopConfig?.multiAddonManagerInstalled
                  ? "Save Workshop ID to create the missing configuration."
                  : "Install MultiAddonManager on the selected CS2 server first."}
            </p>
            {!api.isRemote && workshopConfig && (
              <div className="mt-2 space-y-1 text-xs text-white/60">
                <p>MultiAddonManager files: {workshopConfig.multiAddonManagerInstalled ? "found" : "missing"}</p>
                <p>NyriumSkins.dll: {workshopConfig.nyriumSkinsInstalled ? "found" : "missing — use Install / Update above"}</p>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-white/10 bg-[#121522] p-5" >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between" >
              <div>
                <h2 className="text-lg font-semibold" >Editable CFG commands</h2>
                <p className="mt-1 text-sm text-white/45" >One command per line. Press Run CFG once after the server starts. Changing the map keeps these settings until the server is closed.</p>
              </div>
              <div className="flex gap-2" >
                <button className={buttonClass} type="button" disabled={!canConfigure || busy}  onClick={() => void saveCfgCommands()}><Save size={16} /> Save CFG</button>
                <button className={buttonClass} type="button" disabled={busy || !cfgCommands.trim()}  onClick={() => void action("cfg")}><ShieldCheck size={16} /> Run CFG</button>
              </div>
            </div>
            <textarea className="mt-4 min-h-40 w-full rounded-lg border border-white/10 bg-[#080b16] px-4 py-3 font-mono text-xs leading-6 text-white outline-none placeholder:text-white/25 focus:border-violet-400/60 disabled:opacity-60"
              disabled={!canConfigure || busy}
              
              value={cfgCommands}
              onChange={(event) => setCfgCommands(event.target.value)}
              placeholder={"mp_friendlyfire 0\nmp_overtime_enable 1\nmp_freezetime 15"}
            />
          </div>

          <div className="rounded-xl border border-white/10 bg-[#121522] p-5" ><h2 className="text-lg font-semibold" >Console command</h2><form className="mt-4 flex gap-3" onSubmit={sendCommand} ><input className={fieldClass}  value={consoleCommand} onChange={(event) => setConsoleCommand(event.target.value)} placeholder="status" /><button className={buttonClass} disabled={busy || !consoleCommand.trim()} ><Send size={16} /> Send</button></form><pre className="mt-4 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-black/30 bg-[#080b16] p-4 text-xs leading-6 text-emerald-200/80" >{output}</pre></div>
        </div>

        <form className="h-fit rounded-xl border border-white/10 bg-[#121522] p-5" onSubmit={saveConfig} >
          <h2 className="text-lg font-semibold" >RCON connection</h2><p className="mt-2 text-sm text-white/45" >For a server running on this Manager PC, use 127.0.0.1 and its game port (usually 27015). The server must enable RCON with -usercon and use this same password. The password is stored locally on this Manager.</p>
          <div className="mt-5 space-y-3" ><input className={fieldClass} disabled={!canConfigure || busy}  value={config.host} onChange={(event) => setConfig({ ...config, host: event.target.value })} placeholder="Server host or IP" /><input className={fieldClass} disabled={!canConfigure || busy} type="number"  value={config.port} onChange={(event) => setConfig({ ...config, port: Number(event.target.value) })} placeholder="Port" /><input className={fieldClass} disabled={!canConfigure || busy} type="password"  value={password} onChange={(event) => setPassword(event.target.value)} placeholder={config.hasPassword ? "New RCON password (leave blank to keep)" : "RCON password"} /><button className={`${buttonClass} w-full`} disabled={!canConfigure || busy} ><Save size={16} /> Save connection</button></div>
          <p className="mt-4 text-xs text-white/35" >{canConfigure ? (config.hasPassword ? "RCON password is saved." : "Set the RCON password to enable controls.") : "Only an Admin can update this connection."}</p>
        </form>
      </section>
    </div>
  );
}


