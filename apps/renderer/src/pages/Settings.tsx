import { FormEvent, useEffect, useMemo, useState } from "react";
import { Globe, HardDrive, RefreshCw, Settings as SettingsIcon, SlidersHorizontal, Save } from "lucide-react";
import { handleUnauthorized } from "../lib/auth";
import { isAdmin, loadCurrentStaff, type StaffUser } from "../lib/staff-ui";
import KioskStations from "../components/KioskStations";

const fieldClass =
  "h-11 w-full rounded-lg border border-white/10 bg-[#080b16] px-4 text-sm text-white outline-none placeholder:text-white/25 focus:border-violet-400/60";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}


type AppSettings = {
  currency: string;
  roundingMode: "minute" | "quarter_hour" | "hour";
  minimumMinutes: number;
  defaultGuestPayment: "cash" | "debt";
  debtLimit: number;
};

type BackupStatus = {
  folder: string;
  lastAt: string | null;
  lastPath: string | null;
  backups: Array<{ name: string; path: string; size: number; mtime: string }>;
};

type RemoteAccess = {
  running: boolean;
  starting?: boolean;
  url: string | null;
  error: string | null;
  port: number;
  lanUrls: string[];
};

function normalizeInt(value: string) {
  const map: Record<string, string> = {
    "\u0660": "0",
    "\u0661": "1",
    "\u0662": "2",
    "\u0663": "3",
    "\u0664": "4",
    "\u0665": "5",
    "\u0666": "6",
    "\u0667": "7",
    "\u0668": "8",
    "\u0669": "9",
    "\u06F0": "0",
    "\u06F1": "1",
    "\u06F2": "2",
    "\u06F3": "3",
    "\u06F4": "4",
    "\u06F5": "5",
    "\u06F6": "6",
    "\u06F7": "7",
    "\u06F8": "8",
    "\u06F9": "9",
  };

  return value
    .split("")
    .map((c) => map[c] ?? c)
    .join("")
    .replace(/[^\d]/g, "");
}

export default function Settings() {
  const api = window.api;

  const [current, setCurrent] = useState<StaffUser | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [error, setError] = useState("");
  const [backup, setBackup] = useState<BackupStatus | null>(null);
  const [remote, setRemote] = useState<RemoteAccess | null>(null);
  const [remoteBusy, setRemoteBusy] = useState(false);
  const isRemoteClient = Boolean(api.isRemote);

  const [settings, setSettings] = useState<AppSettings>({
    currency: "DA",
    roundingMode: "minute",
    minimumMinutes: 1,
    defaultGuestPayment: "cash",
    debtLimit: 0,
  });

  const canEdit = useMemo(() => isAdmin(current), [current]);

  async function loadSettings(showLoading = false) {
    try {
      if (showLoading) setLoading(true);
      setError("");

      const [staffUser, result] = await Promise.all([
        loadCurrentStaff(api),
        api.getSettings(),
      ]);

      setCurrent(staffUser);
      setSettings({
        currency: result.currency || "DA",
        roundingMode: result.roundingMode || "minute",
        minimumMinutes: Number(result.minimumMinutes || 1),
        defaultGuestPayment:
          result.defaultGuestPayment === "debt" ? "debt" : "cash",
        debtLimit: Number(result.debtLimit || 0),
      });
      if (isAdmin(staffUser)) {
        try {
          setBackup(await api.getBackupStatus());
        } catch (backupError) {
          console.error(backupError);
        }
        try {
          setRemote(await api.getRemoteAccess());
        } catch (remoteError) {
          console.error(remoteError);
        }
      }
    } catch (e) {
      console.error(e);
      setError("Unable to load settings");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSettings(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!remote?.starting) return undefined;
    const timer = window.setInterval(() => {
      void api.getRemoteAccess().then(setRemote).catch(() => undefined);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [api, remote?.starting]);

  async function save(event: FormEvent) {
    event.preventDefault();

    if (!canEdit) {
      window.alert("This page is Admin only");
      window.location.hash = "#/staff";
      return;
    }

    try {
      setSaving(true);
      setError("");

      const result = await api.updateSettings({
        currency: settings.currency,
        roundingMode: settings.roundingMode,
        minimumMinutes: settings.minimumMinutes,
        defaultGuestPayment: settings.defaultGuestPayment,
        debtLimit: Number(settings.debtLimit || 0),
      });

      setSettings(result);
      window.alert("Settings saved");
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Unable to save settings");
    } finally {
      setSaving(false);
    }
  }

  async function runBackupNow() {
    if (!canEdit) return;
    try {
      setBackingUp(true);
      setError("");
      setBackup(await api.createBackupNow());
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Could not create backup");
    } finally {
      setBackingUp(false);
    }
  }

  async function pickBackupFolder() {
    if (!canEdit) return;
    try {
      setBackup(await api.chooseBackupFolder());
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Could not change backup folder");
    }
  }

  async function startRemote() {
    if (!canEdit) return;
    try {
      setRemoteBusy(true);
      setError("");
      setRemote(await api.startRemoteAccess());
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError(errorMessage(e) || "Could not start remote access");
    } finally {
      setRemoteBusy(false);
    }
  }

  async function stopRemote() {
    if (!canEdit) return;
    try {
      setRemoteBusy(true);
      setError("");
      setRemote(await api.stopRemoteAccess());
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Could not stop remote access");
    } finally {
      setRemoteBusy(false);
    }
  }

  async function copyRemoteUrl(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      window.alert("Link copied");
    } catch {
      window.alert(value);
    }
  }

  async function restoreFrom(filePath: string) {
    if (!canEdit) return;
    if (
      !(await window.noxusConfirm(
        "Restore this backup? The manager will restart. Current data is saved as a safety copy first.",
      ))
    ) {
      return;
    }
    try {
      setBackingUp(true);
      await api.restoreBackup(filePath);
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Could not restore backup");
      setBackingUp(false);
    }
  }

  return (
    <div className="space-y-6" dir="rtl" >
      <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between" >
        <div>
          <p className="mb-2 text-sm text-violet-300" >System Settings</p>
          <h1 className="text-3xl font-semibold" >Settings</h1>
          <p className="mt-2 text-sm text-white/45" >
            {canEdit ? "Admin mode" : "Admin only (Staff: view only)"}
          </p>
        </div>

        <button className="flex h-11 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-4 text-sm"
          type="button"
          onClick={() => void loadSettings(true)}
          disabled={loading}
          
        >
          <RefreshCw className={loading ? "animate-spin" : ""} size={17}  />
          Refresh
        </button>
      </section>

      {!canEdit && (
        <div className="rounded-lg border border-amber-400/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-200" >
          This page is Admin only. To sign in: Staff â†’ PIN
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-400/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-200" >
          {error}
        </div>
      )}

      <section className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]" >
        <article className="rounded-xl border border-white/[0.08] bg-[#0c101d]" >
          <div className="border-b border-white/[0.08] p-5" >
            <div className="flex items-center gap-3" >
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-500/10 text-violet-300" >
                <SlidersHorizontal size={18} />
              </div>
              <div>
                <h2 className="font-semibold" >Account settings</h2>
                <p className="mt-1 text-xs text-white/30" >Pricing & rules</p>
              </div>
            </div>
          </div>

          <form className="space-y-4 p-5" onSubmit={save} >
            <label className="block" >
              <span className="mb-2 block text-xs text-white/45" >Currency</span>
              <input className={fieldClass}
                value={settings.currency}
                onChange={(e) => setSettings((prev) => ({ ...prev, currency: e.target.value }))}
                
                disabled={!canEdit}
              />
            </label>

            <label className="block" >
              <span className="mb-2 block text-xs text-white/45" >Session rounding</span>
              <select className={fieldClass}
                value={settings.roundingMode}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    roundingMode: e.target.value as AppSettings["roundingMode"],
                  }))
                }
                
                disabled={!canEdit}
              >
                <option value="minute">By minute</option>
                <option value="quarter_hour">Quarter hour (15 min)</option>
                <option value="hour">By hour</option>
              </select>
            </label>

            <label className="block" >
              <span className="mb-2 block text-xs text-white/45" >
                Minimum session duration (minutes)
              </span>
              <input className={fieldClass}
                dir="ltr"
                type="text"
                inputMode="numeric"
                value={String(settings.minimumMinutes)}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    minimumMinutes: Number(normalizeInt(e.target.value) || "1"),
                  }))
                }
                
                disabled={!canEdit}
              />
            </label>

            <label className="block" >
              <span className="mb-2 block text-xs text-white/45" >
                Guest Default guest payment
              </span>
              <select className={fieldClass}
                value={settings.defaultGuestPayment}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    defaultGuestPayment: e.target.value as AppSettings["defaultGuestPayment"],
                  }))
                }
                
                disabled={!canEdit}
              >
                <option value="cash">Cash (Cash)</option>
                <option value="debt">Debt (Record debt)</option>
              </select>
            </label>

            <label className="block" >
              <span className="mb-2 block text-xs text-white/45" >
                Debt limit (DA) — 0 means no limit
              </span>
              <input className={fieldClass}
                dir="ltr"
                type="text"
                inputMode="decimal"
                value={String(settings.debtLimit ?? 0)}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    debtLimit: Number(normalizeInt(e.target.value) || "0"),
                  }))
                }
                
                disabled={!canEdit}
              />
              <p className="mt-2 text-[11px] text-white/35" >
                Staff gets a warning before starting a session if the customer already owes this amount or more. Kiosk login is blocked.
              </p>
            </label>

            <button className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 text-sm font-medium disabled:opacity-50"
              type="submit"
              disabled={!canEdit || saving}
              
            >
              {saving ? <RefreshCw className="animate-spin" size={17}  /> : <Save size={17} />}
              Save settings
            </button>
          </form>
        </article>

        {canEdit && !api.isRemote && <KioskStations />}
        {canEdit && remote && (
          <article className="rounded-xl border border-white/[0.08] bg-[#0c101d] xl:col-span-2" >
            <div className="border-b border-white/[0.08] p-5" >
              <div className="flex items-center gap-3" >
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-500/10 text-sky-300" >
                  <Globe size={18} />
                </div>
                <div>
                  <h2 className="font-semibold" >Phone Manager</h2>
                  <p className="mt-1 text-xs text-white/30" >Same shop data as this PC</p>
                </div>
              </div>
            </div>
            <div className="space-y-4 p-5 text-sm" >
              <p className="text-white/55" >
                Start remote access once, then copy the internet link into the phone app. Closing and reopening Noxus keeps the same link. After a Windows restart, open Noxus again. If a new internet link appears, copy it to the phone.
              </p>
              {remote.lanUrls.length > 0 && (
                <div>
                  <p className="mb-2 text-xs text-white/40" >Shop Wi-Fi</p>
                  {remote.lanUrls.map((url) => (
                    <button className="mb-2 block w-full truncate rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-left text-xs text-sky-200"
                      key={url}
                      type="button"
                      onClick={() => void copyRemoteUrl(url)}
                      
                    >
                      {url}
                    </button>
                  ))}
                </div>
              )}
              <div>
                <p className="mb-2 text-xs text-white/40" >Internet link</p>
                {remote.url ? (
                  <button className="block w-full truncate rounded-lg border border-emerald-400/20 bg-emerald-500/10 px-3 py-2 text-left text-xs text-emerald-200"
                    type="button"
                    onClick={() => void copyRemoteUrl(remote.url || "")}
                    
                  >
                    {remote.url}
                  </button>
                ) : (
                  <p className="text-xs text-white/35" >
                    {remote.starting
                      ? "Starting Cloudflare tunnel..."
                      : "Not connected. Install cloudflared, then start remote access."}
                  </p>
                )}
              </div>
              {remote.error && (
                <p className="text-xs text-amber-200" >{remote.error}</p>
              )}
              <div className="grid gap-2 sm:grid-cols-2" >
                <button className="h-11 rounded-lg bg-sky-600 text-sm font-medium disabled:opacity-50"
                  type="button"
                  disabled={remoteBusy || Boolean(remote.running || remote.starting)}
                  onClick={() => void startRemote()}
                  
                >
                  {remote.starting ? "Starting..." : "Start remote access"}
                </button>
                <button className="h-11 rounded-lg border border-white/10 bg-white/[0.04] text-sm disabled:opacity-50"
                  type="button"
                  disabled={remoteBusy || !(remote.running || remote.starting || remote.url)}
                  onClick={() => void stopRemote()}
                  
                >
                  Stop
                </button>
              </div>
            </div>
          </article>
        )}

        {canEdit && backup && (
          <article className="rounded-xl border border-white/[0.08] bg-[#0c101d]" >
            <div className="border-b border-white/[0.08] p-5" >
              <div className="flex items-center gap-3" >
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-300" >
                  <HardDrive size={18} />
                </div>
                <div>
                  <h2 className="font-semibold" >Daily backup</h2>
                  <p className="mt-1 text-xs text-white/30" >Sessions, players, and sales</p>
                </div>
              </div>
            </div>
            <div className="space-y-4 p-5 text-sm" >
              <p className="text-white/55" >
                A copy is saved automatically once per day when the manager starts. Last backup:{" "}
                <span className="text-white" >
                  {backup.lastAt ? new Date(backup.lastAt).toLocaleString() : "none yet"}
                </span>
              </p>
              <p className="break-all text-xs text-white/35" >{backup.folder}</p>
              <div className="grid gap-2 sm:grid-cols-3" >
                <button className="h-11 rounded-lg bg-emerald-600 text-sm font-medium disabled:opacity-50"
                  type="button"
                  disabled={backingUp}
                  onClick={() => void runBackupNow()}
                  
                >
                  {backingUp ? "Saving..." : "Backup now"}
                </button>
                {!isRemoteClient && (
                  <button className="h-11 rounded-lg border border-white/10 bg-white/[0.04] text-sm"
                    type="button"
                    onClick={() => void pickBackupFolder()}
                    
                  >
                    Change folder
                  </button>
                )}
                {!isRemoteClient && (
                  <button className="h-11 rounded-lg border border-white/10 bg-white/[0.04] text-sm"
                    type="button"
                    onClick={() => void api.openBackupFolder()}
                    
                  >
                    Open folder
                  </button>
                )}
              </div>
              {backup.backups.length > 0 && (
                <div className="space-y-2" >
                  <p className="text-xs text-white/40" >Recent copies</p>
                  {backup.backups.slice(0, 6).map((row) => (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 px-3 py-2"
                      key={row.path}
                      
                    >
                      <div className="min-w-0" >
                        <p className="truncate text-xs text-white" >{row.name}</p>
                        <p className="text-[11px] text-white/35" >
                          {new Date(row.mtime).toLocaleString()}
                        </p>
                      </div>
                      <button className="shrink-0 text-xs text-amber-300 hover:text-amber-200 disabled:opacity-40"
                        type="button"
                        disabled={backingUp || isRemoteClient}
                        onClick={() => void restoreFrom(row.path)}
                        
                      >
                        Restore
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </article>
        )}

        <article className="h-fit rounded-xl border border-violet-400/15 bg-[#0c101d]" >
          <div className="border-b border-white/[0.08] p-5" >
            <div className="flex items-center gap-3" >
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-500/10 text-violet-300" >
                <SettingsIcon size={18} />
              </div>
              <div>
                <h2 className="font-semibold" >Notes</h2>
                <p className="mt-1 text-xs text-white/30" >Important</p>
              </div>
            </div>
          </div>

          <div className="space-y-3 p-5 text-sm text-white/50" >
            <p>- Only Admin can edit settings.</p>
            <p>- Staff can view values only.</p>
          </div>
        </article>
      </section>
    </div>
  );
}
