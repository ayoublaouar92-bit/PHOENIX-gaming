import "../styles/ps5-monitoring.css";
import { PS5Preview } from "./PS5Preview";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Gamepad2,
  Loader2,
  Monitor,
  Play,
  RefreshCw,
  Square,
  Wifi,
} from "lucide-react";

type PS5Device = {
  mac?: string;
  deviceId: number;
  name: string;
  ip: string | null;
  networkState?: string;
  type: string;
  running: boolean;
  externalRunning?: boolean;
  pid: number | null;
  startedAt: string | null;
  error: string | null;
};

type NativeDiscovery = {
  searching: boolean;
  networkAvailable: boolean;
  permissionDenied: boolean;
  visited: number;
  targets: number;
  devices: Array<{ name: string; ip: string; mac: string; paired: boolean }>;
  error?: string;
};

function PairConsole({mac}: {mac: string}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return <details className="mt-3"><summary className="cursor-pointer">Pair Remote Play</summary>
    <form className="mt-2 grid gap-2" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const form = event.currentTarget;
      const values = new FormData(form);
      setBusy(true); setMessage("");
      try {
        await window.api.pairPS5(mac, String(values.get("account")).trim(), String(values.get("pin")));
        form.reset(); setMessage("Pairing saved.");
      } catch (error) { setMessage(error instanceof Error ? error.message : "Pairing failed."); }
      finally { setBusy(false); }
    }}>
      <label>PSN Account ID (Base64)<input className="block w-full rounded bg-neutral-900 p-2" name="account" required autoComplete="off" /></label>
      <label>8-digit link code<input className="block w-full rounded bg-neutral-900 p-2" name="pin" required type="password" inputMode="numeric" pattern="[0-9]{8}" maxLength={8} autoComplete="off" /></label>
      <button className="rounded bg-violet-600 p-2" disabled={busy}>{busy ? "Pairing..." : "Pair"}</button>
      <span role="status">{message}</span>
    </form></details>;
}

export default function PS5Monitoring() {
  const [devices, setDevices] = useState<PS5Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nativeDiscovery, setNativeDiscovery] = useState<NativeDiscovery | null>(null);
  const [seenPaired, setSeenPaired] = useState<NativeDiscovery["devices"]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("noxus.ps5.pairedDiscovery") || "[]");
      return Array.isArray(saved) ? saved.filter((device: any) =>
        typeof device?.mac === "string" && /^[a-f0-9]{12}$/i.test(device.mac) &&
        typeof device?.ip === "string" && typeof device?.name === "string"
      ) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("noxus.ps5.pairedDiscovery", JSON.stringify(seenPaired));
    } catch {
      // Keep current session discovery even if local storage is unavailable.
    }
  }, [seenPaired]);
  useEffect(() => {
    const paired = nativeDiscovery?.devices.filter(device => device.paired);
    if (!paired?.length) return;
    setSeenPaired(previous => {
      const byMac = new Map(previous.map(device => [device.mac, device]));
      paired.forEach(device => byMac.set(device.mac, device));
      return [...byMac.values()];
    });
  }, [nativeDiscovery]);
  const nearby = nativeDiscovery?.devices ?? [];
  const visibleConsoles = [...nearby, ...seenPaired.filter(device =>
    !nearby.some(found => found.mac === device.mac) &&
    devices.some(station => station.mac?.replace(/[:-]/g, "").toLowerCase() === device.mac))];
  const [nativeBusy, setNativeBusy] = useState(false);
  // Independent native Chiaki embedding state for each console.
  type Ps5TargetId = "one" | "two";
  type VideoState = { attached: boolean; busy: boolean; error: string | null };
  const videoHostRefs = {
    one: useRef<HTMLDivElement | null>(null),
    two: useRef<HTMLDivElement | null>(null),
  };
  const [videoStates, setVideoStates] = useState<Record<Ps5TargetId, VideoState>>({
    one: { attached: false, busy: false, error: null },
    two: { attached: false, busy: false, error: null },
  });

  const updateVideoState = (targetId: Ps5TargetId, patch: Partial<VideoState>) => {
    setVideoStates((current) => ({
      ...current,
      [targetId]: { ...current[targetId], ...patch },
    }));
  };

  const syncVideoBounds = useCallback(async (targetId: Ps5TargetId) => {
    const host = videoHostRefs[targetId].current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    await window.api.updatePS5VideoBounds(targetId, {
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
      devicePixelRatio: window.devicePixelRatio || 1,
    });
  }, []);

  const handleEmbedVideo = async (targetId: Ps5TargetId) => {
    const host = videoHostRefs[targetId].current;
    if (!host) {
      updateVideoState(targetId, { error: "PS5 video container is unavailable." });
      return;
    }
    updateVideoState(targetId, { busy: true, error: null });
    try {
      const rect = host.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) throw new Error("PS5 video container has invalid dimensions.");
      const result = await window.api.attachPS5Video(targetId, {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        devicePixelRatio: window.devicePixelRatio || 1,
      });
      if (!result.success || !result.attached) throw new Error("Chiaki window could not be attached.");
      updateVideoState(targetId, { attached: true, error: null });
    } catch (err) {
      updateVideoState(targetId, {
        attached: false,
        error: err instanceof Error ? err.message : "Could not embed the Chiaki window.",
      });
    } finally {
      updateVideoState(targetId, { busy: false });
    }
  };

  const handleDetachVideo = async (targetId: Ps5TargetId) => {
    updateVideoState(targetId, { busy: true, error: null });
    try {
      await window.api.detachPS5Video(targetId);
      updateVideoState(targetId, { attached: false, error: null });
    } catch (err) {
      updateVideoState(targetId, {
        error: err instanceof Error ? err.message : "Could not detach the Chiaki window.",
      });
    } finally {
      updateVideoState(targetId, { busy: false });
    }
  };

  // Keep each native child window aligned only with its own card.
  useEffect(() => {
    const observers: ResizeObserver[] = [];
    ( ["one", "two"] as const ).forEach((targetId) => {
      const host = videoHostRefs[targetId].current;
      if (!videoStates[targetId].attached || !host) return;
      const observer = new ResizeObserver(() => {
        void syncVideoBounds(targetId).catch((err) => {
          updateVideoState(targetId, {
            error: err instanceof Error ? err.message : "Could not resize the Chiaki window.",
          });
        });
      });
      observer.observe(host);
      observers.push(observer);
    });
    return () => observers.forEach((observer) => observer.disconnect());
  }, [videoStates.one.attached, videoStates.two.attached, syncVideoBounds]);

  // Restore both native windows if this page is removed.
  useEffect(() => {
    return () => {
      ( ["one", "two"] as const ).forEach((targetId) => {
        void window.api.detachPS5Video(targetId).catch((err) => {
          console.error(`[PS5 Embedding] ${targetId} detach on page cleanup failed:`, err);
        });
      });
    };
  }, []);

  const loadStatus = useCallback(async (showRefresh = false) => {
    if (showRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const result = await window.api.getPS5Status();
      setDevices(result);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load PS5 devices.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const startNativeDiscovery = async () => {
    setNativeBusy(true);
    try {
      const result = await window.api.startPS5NativeDiscovery();
      setNativeDiscovery({ ...result, searching: result.error ? false : true });
      if (result.error) setError(result.error);
      else setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the Noxus PS5 client.");
    } finally {
      setNativeBusy(false);
    }
  };

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!nativeDiscovery?.searching) return;
      void window.api.getPS5NativeDiscovery().then(setNativeDiscovery).catch((err) => {
        setError(err instanceof Error ? err.message : "Could not read the PS5 discovery results.");
      });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [nativeDiscovery?.searching]);

  const handleStart = async (device: PS5Device) => {
    setBusyId(device.deviceId);
    setError(null);

    try {
      const result = await window.api.startPS5(device.deviceId);

      if (result?.success === false) {
        setError(result.message || "Could not start Chiaki.");
      }

      await loadStatus(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start Chiaki.");
    } finally {
      setBusyId(null);
    }
  };

  const handleStop = async (device: PS5Device) => {
    setBusyId(device.deviceId);
    setError(null);

    try {
      const result = await window.api.stopPS5(device.deviceId);

      if (result?.success === false) {
        setError(result.message || "Could not stop the managed process.");
      }

      await loadStatus(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to stop Chiaki.");
    } finally {
      setBusyId(null);
    }
  };

  const runningCount = devices.filter((device) => device.running || device.externalRunning).length;

  return (
    <div className="min-h-full space-y-6 p-4 text-white sm:p-6 lg:p-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center" >
        <div>
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-violet-300" >
            <Gamepad2 size={15} />
            Console Management
          </div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl" >
            PS5 Monitoring
          </h1>
          <p className="mt-2 text-sm text-white/40">
            Find PS5 consoles on the local Wi-Fi network from inside Noxus.
          </p>
        </div>

        <button
          type="button"
          onClick={() => { void loadStatus(true); void startNativeDiscovery(); }}
          disabled={refreshing || loading}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-4 text-sm text-white/70 transition hover:bg-white/[0.08] disabled:opacity-40"
        >
          <RefreshCw className={refreshing ? "animate-spin" : ""} size={15}  />
          Refresh
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-red-500/20 bg-red-500/[0.08] p-4 text-sm text-red-300" >
          <AlertCircle className="mt-0.5 shrink-0" size={18}  />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3" >
        <div className="rounded-xl border border-white/[0.07] bg-[#0c1020] p-5" >
          <div className="flex items-center justify-between" >
            <span className="text-sm text-white/45" >Registered consoles</span>
            <Gamepad2 className="text-violet-300" size={19}  />
          </div>
          <div className="mt-3 text-3xl font-bold" >{devices.length}</div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0c1020] p-5" >
          <div className="flex items-center justify-between" >
            <span className="text-sm text-white/45">Noxus PS5 client</span>
            <Wifi className="text-emerald-400" size={19}  />
          </div>
          <div className="mt-3 text-xl font-bold">{nativeDiscovery?.searching ? "Searching" : "Ready"}</div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#0c1020] p-5" >
          <div className="flex items-center justify-between" >
            <span className="text-sm text-white/45" >Available slots</span>
            <Monitor className="text-blue-300" size={19}  />
          </div>
          <div className="mt-3 text-3xl font-bold" >{Math.max(0, 3 - runningCount)}</div>
        </div>
      </div>

      <section className="space-y-4 rounded-xl border border-white/[0.07] bg-[#0c1020] p-5">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-semibold">Noxus Wi-Fi discovery</h2>
            <p className="mt-1 text-xs text-white/40">
              This search runs inside Noxus and does not open Chiaki.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void startNativeDiscovery()}
            disabled={nativeBusy || Boolean(nativeDiscovery?.searching)}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-40"
          >
            {nativeBusy || nativeDiscovery?.searching ? <Loader2 size={16} className="animate-spin" /> : <Wifi size={16} />}
            {nativeBusy || nativeDiscovery?.searching ? "Searching local network..." : "Search for PS5 on Wi-Fi"}
          </button>
        </div>
        {nativeDiscovery && (
          <div className="space-y-3">
            {nativeDiscovery.error && <p className="text-sm text-red-300">{nativeDiscovery.error}</p>}
            {nativeDiscovery.permissionDenied && (
              <p className="text-sm text-amber-300">Windows denied Noxus access to the local network.</p>
            )}
            <p className="text-xs text-white/40">
              {nativeDiscovery.networkAvailable ? "Local network available" : "Waiting for a usable network interface"}
              {nativeDiscovery.targets > 0 ? ` · ${nativeDiscovery.visited}/${nativeDiscovery.targets} addresses checked` : ""}
            </p>
            {visibleConsoles.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/10 px-4 py-6 text-center text-sm text-white/40">
                No PS5 found yet. Keep the console and this computer on the same Wi-Fi/LAN.
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {visibleConsoles.map((console) => (
                  <div key={console.mac} className="min-w-0 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.05] p-4">
                    <div className="font-semibold">{console.name || "PlayStation 5"}</div>
                    {!nearby.some(found => found.mac === console.mac) && <p className="text-xs text-white/60">Waiting for network discovery</p>}
                    <label className="mt-3 block text-sm">Noxus station
                      <select className="ml-2 max-w-full rounded bg-neutral-900 p-2" aria-label={`Noxus station for ${console.name}`}
                        value={devices.find(d => d.mac?.replace(/[:-]/g, "").toLowerCase() === console.mac.toLowerCase())?.deviceId ?? ""}
                        onChange={async e => {
                          const id = Number(e.currentTarget.value);
                          try { await window.api.linkPS5Station(id, console.mac); await loadStatus(true); }
                          catch (err) { setError(err instanceof Error ? err.message : "Could not link this console."); }
                        }}>
                        <option value="" disabled>Select station</option>
                        {devices.map(d => <option key={d.deviceId} value={d.deviceId}>{d.name}</option>)}
                      </select>
                    </label>
                    {!console.paired && devices.some(d => d.mac?.replace(/[:-]/g, "").toLowerCase() === console.mac.toLowerCase()) && <PairConsole mac={console.mac} />}
                    <div className="mt-2 flex justify-between gap-2 text-sm"><span className="text-white/40">IP</span><span className="font-mono">{console.ip || "Unknown"}</span></div>
                    <div className="mt-1 flex justify-between gap-2 text-sm"><span className="text-white/40">Console ID</span><span className="font-mono">{console.mac}</span></div>
                    <div className="mt-3 text-xs text-emerald-300">{console.paired ? "Paired with this Noxus client" : "Detected · pairing setup is the next step"}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Kept hidden while the native Noxus stream client replaces Chiaki window embedding. */}
      <section hidden>
        <div >
          <div>
            <h2 >Live PS5 Screens</h2>
            <p >Two independent native Chiaki windows</p>
          </div>
          <span >
            {Number(videoStates.one.attached) + Number(videoStates.two.attached)} / 2 embedded
          </span>
        </div>

        <div >
          {(["one", "two"] as const).map((targetId) => {
            const state = videoStates[targetId];
            const label = targetId === "one" ? "PS5 ONE" : "PS5 TWO";
            const title = targetId === "one" ? "chiaki-ng:Noxus-PS5-ONE" : "chiaki-ng:Noxus-PS5-TWO";
            return (
              <div key={targetId} >
                <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3" >
                  <div>
                    <h3 >{label}</h3>
                    <p >{title}</p>
                  </div>
                  <span >
                    {state.attached ? "EMBEDDED" : "DETACHED"}
                  </span>
                </div>

                <div
                  ref={videoHostRefs[targetId]}
                  
                >
                  {!state.attached && (
                    <div className="flex aspect-video min-h-[280px] flex-col items-center justify-center gap-3 bg-black/60" >
                      <Monitor className="text-white/15" size={36}  />
                      <p >{label} is ready to be embedded</p>
                      <p >The matching Chiaki window will appear here.</p>
                    </div>
                  )}
                </div>

                {state.error && (
                  <p >{state.error}</p>
                )}

                <div className="border-t border-white/[0.07] p-3" >
                  <p >
                    {state.attached ? "Native window connected" : "Waiting for connection"}
                  </p>
                  {state.attached ? (
                    <button
                      type="button"
                      onClick={() => void handleDetachVideo(targetId)}
                      disabled={state.busy}
                      
                    >
                      {state.busy ? "Please wait..." : "Detach"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleEmbedVideo(targetId)}
                      disabled={state.busy}
                      
                    >
                      {state.busy ? "Connecting..." : "Embed Chiaki"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div>
        <div className="mb-4 flex items-center justify-between" >
          <h2 className="text-base font-semibold" >Registered PS5 consoles</h2>
          <span className="text-xs text-white/35" >{devices.length} device(s)</span>
        </div>

        {loading ? (
          <div className="flex min-h-48 items-center justify-center gap-3 text-sm text-white/40" >
            <Loader2 className="animate-spin" size={20}  />
            Loading consoles...
          </div>
        ) : devices.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.02] px-6 py-14 text-center" >
            <Gamepad2 className="mx-auto text-white/20" size={34}  />
            <h3 className="mt-4 font-semibold text-white/70" >No PS5 registered</h3>
            <p className="mt-2 text-sm text-white/35" >
              Register a PS5 device from the Devices page first.
            </p>
          </div>
        ) : (
          <div className={`grid grid-cols-1 gap-4 ${devices.length >= 3 ? "md:grid-cols-2 xl:grid-cols-3" : devices.length === 2 ? "xl:grid-cols-2" : "max-w-3xl"}`} >
            {devices.map((device) => {
              const busy = busyId === device.deviceId;

              return (
                <div className="rounded-xl border border-white/[0.08] bg-[#0c1020] p-5 transition hover:border-violet-500/30"
                  key={device.deviceId}
                  
                >
                  <div className="flex items-start justify-between gap-3" >
                    <div className="flex items-center gap-3" >
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-violet-500/10 text-violet-300" >
                        <Gamepad2 size={25} />
                      </div>
                      <div>
                        <h3 className="font-semibold" >{device.name}</h3>
                        <p className="mt-1 text-xs text-white/35" >{device.type}</p>
                      </div>
                    </div>

                    <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ${
                      device.running
                        ? "bg-emerald-500/10 text-emerald-400"
                        : "bg-white/[0.06] text-white/40"
                    }`} >
                      
                      {device.running ? "Noxus Managed" : device.externalRunning ? "External Session" : "Stopped"}
                    </span>
                  </div>

                  <div className="mt-5 space-y-3 rounded-lg bg-black/20 p-3" >
                    <div className="flex justify-between gap-3 text-sm" >
                      <span className="text-white/35" >IP Address</span>
                      <span className="font-mono text-white/75" >{device.ip || "Not set"}</span>
                    </div>
                    <div className="flex justify-between gap-3 text-sm" >
                      <span className="text-white/35">Local network</span>
                      <span>{device.networkState ?? "Unknown"}</span>
                    </div>
                    <div className="flex justify-between gap-3 text-sm">
                      <span className="text-white/35" >Process ID</span>
                      <span className="font-mono text-white/75">{device.pid ?? "—"}</span>
                    </div>
                    <div className="flex justify-between gap-3 text-sm" >
                      <span className="text-white/35" >Started</span>
                      <span className="text-white/60" >
                        {device.startedAt
                          ? new Date(device.startedAt).toLocaleTimeString()
                          : "—"}
                      </span>
                    </div>
                  </div>

                  {device.error && (
                    <p className="mt-3 text-xs text-red-400" >{device.error}</p>
                  )}

                  {device.mac ? (
                    <PS5Preview mac={device.mac.replace(/[:-]/g, "").toLowerCase()} />
                  ) : (
                    <p className="mt-3 text-xs text-white/45">Link this station to its PS5 in Wi-Fi discovery to enable live video.</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-blue-400/10 bg-blue-400/[0.04] p-4" >
        <p className="text-sm font-medium text-blue-200" >Important</p>
        <p className="mt-1 text-sm text-white/55">
          Choose Watch live on a paired console to see its screen.
        </p>
      </div>
    </div>
  );
}


