import {
  ArrowUpRight,
  Banknote,
  Gamepad2,
  Monitor,
  RefreshCw,
  Trophy,
  Users,
  Wrench,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import ModalPortal from "../components/ModalPortal";
import { useLanguage } from "../lib/i18n";

type Device = { id: number; name: string; type: string; price: string; status: "Available" | "Busy" };
type Session = { id: number; deviceId: number; deviceName: string; customerName: string; customerImage?: string; playerImage?: string; startTime: string; hourlyPrice: string; status: string };

function asList<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.result)) return record.result as T[];
    if (Array.isArray(record.devices)) return record.devices as T[];
    if (Array.isArray(record.sessions)) return record.sessions as T[];
  }
  return [];
}

export default function Dashboard() {
  const { dir, locale } = useLanguage();
  const tr = (en: string) => en;
  const [devices, setDevices] = useState<Device[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [showRecentSessionsModal, setShowRecentSessionsModal] = useState(false);
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [error, setError] = useState("");
  const [, setNow] = useState(Date.now());
  const api = window.api;

  async function loadDashboard(showLoading = false) {
    try {
      if (showLoading) setLoading(true);
      setError("");
      const [devicesResult, sessionsResult] = await Promise.allSettled([
        api.getDevices(),
        api.getActiveSessions(),
      ]);
      if (devicesResult.status === "fulfilled") {
        setDevices(asList<Device>(devicesResult.value));
      } else {
        console.error("Dashboard devices request failed", devicesResult.reason);
      }
      if (sessionsResult.status === "fulfilled") {
        setSessions(asList<Session>(sessionsResult.value));
      } else {
        console.error("Dashboard sessions request failed", sessionsResult.reason);
      }
      if (devicesResult.status === "rejected" && sessionsResult.status === "rejected") {
        const reason = String(
          (devicesResult.reason as { message?: string })?.message ||
            devicesResult.reason ||
            "Dashboard data is temporarily unavailable",
        );
        setError(reason);
      }
    } catch (loadError) {
      console.error(loadError);
      setError("Dashboard failed to load");
    } finally { setLoading(false); }
  }

  useEffect(() => {
    void loadDashboard(true);
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    const refresh = window.setInterval(() => void loadDashboard(), 5000);
    return () => { window.clearInterval(clock); window.clearInterval(refresh); };
  }, []);

  const isSessionActive = (status: string) => ["active", "in_progress", "in progress", "playing"].includes(String(status || "").toLowerCase());
  const initials = (name: string) => name.split(" ").filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "N";
  const minutes = (startTime: string) => Math.max(1, Math.ceil((Date.now() - new Date(startTime).getTime()) / 60000));
  const amount = (session: Session) => ((minutes(session.startTime) / 60) * Number(session.hourlyPrice || 0)).toFixed(2);
  const time = (value: string) => new Date(value).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  const available = useMemo(() => devices.filter((device) => device.status === "Available"), [devices]);
  const busy = useMemo(() => devices.filter((device) => device.status === "Busy"), [devices]);
  const revenue = sessions.reduce((total, session) => total + Number(amount(session)), 0);
  const average = sessions.length ? Math.round(sessions.reduce((total, session) => total + minutes(session.startTime), 0) / sessions.length) : 0;
  const occupancy = devices.length ? Math.round((busy.length / devices.length) * 100) : 0;
  const openPath = (path: string) => {
    window.location.hash = `#${path}`;
  };
  const topMembers = Array.from(
    sessions.reduce((map, session) => {
      const current = map.get(session.customerName) || { name: session.customerName, image: session.customerImage || session.playerImage, total: 0 };
      current.total += Number(amount(session));
      map.set(session.customerName, current);
      return map;
    }, new Map<string, { name: string; image?: string | undefined; total: number }>() ).values(),
  ).sort((a, b) => b.total - a.total);

  const stats = [
    { tone: "red", label: "Active Sessions", value: sessions.length, icon: Gamepad2, note: "Live right now", path: "/sessions" },
    { tone: "purple", label: "Available Devices", value: available.length, icon: Monitor, note: `${busy.length} ${"in use"}`, path: "/devices" },
    { tone: "blue", label: "Busy Devices", value: busy.length, icon: Users, note: `${occupancy}% ${"occupancy"}`, path: "/devices" },
    { tone: "red", label: "Today's Revenue", value: `${revenue.toFixed(2)} DA`, icon: Banknote, note: "From active sessions", path: "/billing" },
  ];

  const quick = [
    { tone: "red", title: "Add Session", description: "Start a new session", icon: Gamepad2, path: "/sessions" },
    { tone: "purple", title: "Add Member", description: "Register a new member", icon: Users, path: "/members" },
    { tone: "blue", title: "Open Cashier", description: "Open POS system", icon: Banknote, path: "/store" },
    { tone: "gold", title: "Manage Devices", description: "View stations", icon: Monitor, path: "/devices" },
    { tone: "purple", title: "CS Server", description: "RCON server controls", icon: Gamepad2, path: "/counter-strike" },
  ];
  return (
    <div dir={dir} className="mx-auto max-w-[1460px] space-y-4 pb-5">
      <header className="flex flex-col gap-3 border-b border-white/[0.07] pb-4 lg:flex-row lg:items-center lg:justify-between" >
        <div className="flex items-baseline gap-4" >
          <h1 className="text-2xl font-semibold tracking-tight" >{"Dashboard"}</h1>
          <p className="text-xs text-white/55" >{"Live arena overview"}</p>
        </div>
        <button className="inline-flex h-9 items-center justify-center gap-2 self-start rounded-md border border-white/[0.10] bg-white/[0.025] px-3 text-xs text-white/80 transition hover:bg-white/[0.06] disabled:opacity-50 lg:self-auto" type="button" onClick={() => void loadDashboard(true)} disabled={loading} >
          <RefreshCw className={loading ? "animate-spin" : ""} size={14}  />
          {"Refresh"}
        </button>
      </header>

      {error && <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300" >{error}</div>}

      <section className="grid gap-3 grid-cols-2 md:grid-cols-4" >
        {stats.map((stat) => {
          const Icon = stat.icon;
          return <button className={`dashboard-stat dashboard-stat-${stat.tone} relative overflow-hidden rounded-lg border border-white/[0.08] p-3 text-left`} type="button" key={stat.label} onClick={() => openPath(stat.path)} >
            <Icon className="dashboard-stat-icon absolute right-4 top-4"  size={42} strokeWidth={1.5} />
            <p className="text-2xl font-semibold tracking-tight" >{stat.value}</p>
            <p className="mt-1 text-xs text-white/80" >{stat.label}</p>
            <p className="mt-3 text-[10px] text-emerald-300" > {stat.note}</p>
          </button>;
        })}
      </section>

      <section className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1.48fr)_minmax(250px,.72fr)]" >
        <article className="dashboard-panel overflow-hidden rounded-lg border border-white/[0.08]" >
          <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3" >
            <h2 className="text-sm font-semibold" >{"Recent Sessions"}</h2>
            <button className="text-[10px] text-white/70 transition hover:text-white" type="button" onClick={() => setShowRecentSessionsModal(true)} >{"View All"}</button>
          </div>
          <div className="max-h-[320px] overflow-auto pr-1" >
            <div className="space-y-2 p-3 md:hidden">
              {sessions.length === 0 ? (
                <p className="px-2 py-10 text-center text-white/65" >{"No active sessions"}</p>
              ) : (
                sessions.map((session) => (
                  <article className="rounded-lg border border-white/10 bg-white/[0.03] p-3" key={session.id} >
                    <div className="flex items-center justify-between gap-2" >
                      <p className="truncate text-sm font-medium" >{session.customerName}</p>
                      <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300" >Active</span>
                    </div>
                    <p className="mt-1 text-xs text-white/55" >{session.deviceName} · {time(session.startTime)}</p>
                    <p className="mt-2 text-xs text-emerald-300" >{minutes(session.startTime)}m · {amount(session)} DA</p>
                  </article>
                ))
              )}
            </div>
            <table className="hidden w-full min-w-[530px] text-left text-[11px] md:table"  dir="ltr"><thead className="text-white/55" ><tr className="border-b border-white/[0.06]" ><th className="px-4 py-2 font-medium" >{"User"}</th><th className="px-3 py-2 font-medium" >{"Device"}</th><th className="px-3 py-2 font-medium" >{"Start"}</th><th className="px-3 py-2 font-medium" >{"Duration"}</th><th className="px-3 py-2 font-medium" >{"Amount"}</th><th className="px-3 py-2 font-medium" >{"Status"}</th></tr></thead>
            <tbody>{sessions.length === 0 ? <tr><td className="px-4 py-12 text-center text-white/65" colSpan={6} >{"No active sessions"}</td></tr> : sessions.map((session) => <tr className="border-b border-white/[0.045] last:border-0" key={session.id} ><td className="px-4 py-2.5 font-medium" ><div className="flex items-center gap-2" ><div className="h-6 w-6 shrink-0 overflow-hidden rounded-full border border-white/10 bg-gradient-to-br from-[#d90429] to-[#6d28d9] text-center text-[9px] leading-6 text-white" >{session.customerImage || session.playerImage ? <img className="h-full w-full object-cover" src={session.customerImage || session.playerImage} alt=""  /> : initials(session.customerName)}</div><span className="truncate" >{session.customerName}</span></div></td><td className="px-3 py-2.5" >{session.deviceName}</td><td className="px-3 py-2.5 text-white/75" >{time(session.startTime)}</td><td className="px-3 py-2.5 text-white/75" >{minutes(session.startTime)}m</td><td className="px-3 py-2.5 text-emerald-300" >{amount(session)} DA</td><td className="px-3 py-2.5" ><span className="rounded-full bg-emerald-500/10 px-2 py-1 text-[9px] text-emerald-300" > {"Active"}</span></td></tr>)}</tbody>
          </table></div>
        </article>

        <article className="dashboard-panel rounded-lg border border-white/[0.08] p-4" >
          <div className="flex items-center justify-between" ><h2 className="text-sm font-semibold" >{"Revenue Overview"}</h2><span className="rounded bg-white/[0.04] px-2 py-1 text-[9px] text-white/70" >{"This Week"}</span></div>
          <p className="mt-4 text-2xl font-semibold" >{revenue.toFixed(2)} DA</p><p className="mt-1 text-[10px] text-emerald-300" >{"Active session estimate"}</p>
          <div className="mt-5 h-32"><svg viewBox="0 0 300 120" className="h-full w-full overflow-visible"><defs><linearGradient id="revenueFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#ef233c" stopOpacity=".35"/><stop offset="100%" stopColor="#ef233c" stopOpacity="0"/></linearGradient></defs><path d="M0 95 L25 78 L48 56 L72 75 L95 69 L120 88 L145 48 L168 62 L194 53 L218 77 L243 60 L268 43 L300 17 L300 120 L0 120 Z" fill="url(#revenueFill)"/><path d="M0 95 L25 78 L48 56 L72 75 L95 69 L120 88 L145 48 L168 62 L194 53 L218 77 L243 60 L268 43 L300 17" fill="none" stroke="#ef233c" strokeWidth="2"/></svg></div>
          <div className="flex justify-between text-[9px] text-white/55"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span></div>
        </article>
      </section>

      <section className="grid gap-3 grid-cols-2 md:grid-cols-4" >{quick.map((item) => { const Icon = item.icon; return <button className={`dashboard-quick dashboard-quick-${item.tone} flex items-center gap-3 rounded-lg border border-white/[0.08] p-3 text-left transition hover:bg-white/[0.04]`} type="button" key={item.path} onClick={() => openPath(item.path)} ><div className={`flex h-9 w-9 items-center justify-center rounded-md ${item.tone === "red" ? "bg-red-500/15 text-red-300" : item.tone === "purple" ? "bg-violet-500/15 text-violet-300" : item.tone === "blue" ? "bg-sky-500/15 text-sky-300" : "bg-amber-500/15 text-amber-300"}`} ><Icon size={18}/></div><div><p className="text-xs font-medium" >{item.title}</p><p className="mt-1 text-[10px] text-white/65" >{item.description}</p></div><ArrowUpRight className="ml-auto text-white/60" size={15} /></button>; })}</section>

      <section className="grid grid-cols-1 gap-4 md:grid-cols-3" >
        <article className="dashboard-panel rounded-lg border border-white/[0.08] p-4" ><div className="flex items-center justify-between" ><h2 className="text-sm font-semibold" >{"Top Devices"}</h2><button className="text-[10px] text-white/70" type="button" onClick={() => openPath("/devices")} >{"View All"}</button></div><div className="mt-4 space-y-3" >{devices.slice(0,5).map((device, index) => { const Icon = device.type === "PC" ? Monitor : Gamepad2; return <div className="flex items-center gap-2.5" key={device.id} ><div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded ${[ "bg-red-500/12 text-red-300", "bg-violet-500/12 text-violet-300", "bg-emerald-500/12 text-emerald-300", "bg-sky-500/12 text-sky-300", "bg-amber-500/12 text-amber-300" ][index % 5]}`} ><Icon size={14}/></div><div className="min-w-0 flex-1" ><div className="flex items-center justify-between text-[11px]" ><span className="truncate" >{device.name}</span><span className="text-white/65" >{device.status === "Busy" ? "In use" : "Available"}</span></div><div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/[0.07]" ><div className="h-full rounded-full bg-[#ef233c]" style={{width:`${Math.max(20, 92-index*15)}%`}}/></div></div></div>})}</div></article>
        <article className="dashboard-panel rounded-lg border border-white/[0.08] p-4" ><div className="flex items-center justify-between" ><h2 className="text-sm font-semibold" >{"Active Alerts"}</h2><Wrench className="text-amber-300" size={15} /></div><div className="mt-4 space-y-2" ><div className="rounded-md border border-amber-500/10 bg-amber-500/[0.05] p-3 text-[11px]" ><p className="font-medium text-amber-300" >{"Device monitoring active"}</p><p className="mt-1 text-white/70" >{"Available devices are being tracked."}</p></div><div className="rounded-md border border-white/[0.06] bg-white/[0.018] p-3 text-[11px]" ><p className="font-medium" >{"Live sessions"}</p><p className="mt-1 text-white/70" >{sessions.length} {"currently active"}</p></div></div></article>
        <article className="dashboard-panel rounded-lg border border-white/[0.08] p-4" ><div className="flex items-center justify-between" ><h2 className="text-sm font-semibold" >{"Top Members"}</h2><Trophy className="text-amber-300" size={15} /></div><div className="mt-4 max-h-[280px] space-y-2.5 overflow-y-auto pr-1" >{topMembers.length === 0 ? <p className="py-6 text-center text-[11px] text-white/65" >{"No member activity yet"}</p> : topMembers.map((member, index) => { return <div className="flex items-center gap-2.5" key={member.name} ><span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-bold ${[
												"bg-amber-400 text-amber-950",
												"bg-slate-300 text-slate-950",
												"bg-amber-700 text-amber-100"
											][index] || "bg-white/[0.08] text-white/80"}`} >{index + 1}</span><div className="h-7 w-7 shrink-0 overflow-hidden rounded-full border border-white/10 bg-gradient-to-br from-[#d90429] to-[#6d28d9] text-center text-[9px] leading-7 text-white" >{member.image ? <img className="h-full w-full object-cover" src={member.image} alt=""  /> : initials(member.name)}</div><p className="min-w-0 flex-1 truncate text-[11px] font-medium" >{member.name}</p><p className="text-[10px] text-emerald-300" >{member.total.toFixed(2)} DA</p></div>})}</div></article>
      </section>
      {showAllSessions && <ModalPortal><div className="noxus-modal-backdrop" data-noxus-modal-layer=""><div className="w-full max-w-4xl overflow-hidden rounded-xl border border-white/10 bg-[#121217] shadow-2xl" ><div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4" ><div><h2 className="font-semibold" >{"All Recent Sessions"}</h2><p className="mt-1 text-xs text-white/65" >{sessions.length} {"users"}</p></div><button className="rounded-md border border-white/10 px-3 py-1.5 text-xs text-white/80 hover:bg-white/[0.06]" type="button" onClick={() => setShowAllSessions(false)} >{"Close"}</button></div><div className="max-h-[70vh] overflow-auto" ><table className="w-full min-w-[640px] text-left text-xs"  dir="ltr"><thead className="sticky top-0 bg-[#17171c] text-white/70" ><tr><th className="px-5 py-3" >{"User"}</th><th className="px-4 py-3" >{"Device"}</th><th className="px-4 py-3" >{"Start"}</th><th className="px-4 py-3" >{"Duration"}</th><th className="px-4 py-3" >{"Amount"}</th></tr></thead><tbody>{sessions.map((session) => <tr className="border-t border-white/[0.06]" key={session.id} ><td className="px-5 py-3 font-medium" >{session.customerName}</td><td className="px-4 py-3" >{session.deviceName}</td><td className="px-4 py-3 text-white/75" >{time(session.startTime)}</td><td className="px-4 py-3 text-white/75" >{minutes(session.startTime)}m</td><td className="px-4 py-3 text-emerald-300" >{amount(session)} DA</td><td className="px-4 py-3" ><span className={isSessionActive(session.status) ? "text-emerald-300" : "text-red-300"} >{isSessionActive(session.status) ? "Active" : "Completed"}</span></td></tr>)}</tbody></table></div></div></div></ModalPortal>}
      {showRecentSessionsModal && <ModalPortal><div className="noxus-modal-backdrop" data-noxus-modal-layer=""><div className="w-full max-w-5xl overflow-hidden rounded-xl border border-white/10 bg-[#121217] shadow-2xl" ><div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4" ><div><h2 className="font-semibold" >{"All Sessions"}</h2><p className="mt-1 text-xs text-white/65" >{sessions.length} {"current and completed sessions"}</p></div><button className="rounded-md border border-white/10 px-3 py-1.5 text-xs text-white/80 transition hover:bg-white/[0.06]" type="button" onClick={() => setShowRecentSessionsModal(false)} >{"Close"}</button></div><div className="max-h-[70vh] overflow-auto" ><table className="w-full min-w-[680px] text-left text-xs"  dir="ltr"><thead className="sticky top-0 bg-[#17171c] text-white/70" ><tr><th className="px-5 py-3" >{"User"}</th><th className="px-4 py-3" >{"Device"}</th><th className="px-4 py-3" >{"Start"}</th><th className="px-4 py-3" >{"Duration"}</th><th className="px-4 py-3" >{"Amount"}</th><th className="px-4 py-3" >{"Status"}</th></tr></thead><tbody>{sessions.map((session) => <tr className="border-t border-white/[0.06]" key={session.id} ><td className="px-5 py-3 font-medium" >{session.customerName}</td><td className="px-4 py-3" >{session.deviceName}</td><td className="px-4 py-3 text-white/75" >{time(session.startTime)}</td><td className="px-4 py-3 text-white/75" >{minutes(session.startTime)}m</td><td className="px-4 py-3 text-emerald-300" >{amount(session)} DA</td><td className="px-4 py-3" ><span className={String(session.status || "").toLowerCase() === "active" ? "text-emerald-300" : "text-red-300"} >{String(session.status || "").toLowerCase() === "active" ? "Active" : "Completed"}</span></td></tr>)}</tbody></table></div></div></div></ModalPortal>}
    </div>
  );
}

