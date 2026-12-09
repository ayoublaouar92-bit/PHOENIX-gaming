import { useEffect, useState } from "react";
import { Bell, Clock3, Gamepad2, LogOut, Menu, RefreshCw, Search, Settings as SettingsIcon, ShieldCheck, Unlock, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { type TranslationKey, useLanguage } from "../lib/i18n";
import type { StaffUser } from "../lib/staff-ui";

const pageInformation: Record<string, { title: TranslationKey; description: string }> & { "/": { title: TranslationKey; description: string } } = {
  "/": { title: "dashboard", description: "Arena overview and live operations" },
  "/counter-strike": { title: "counterStrike", description: "RCON server controls" },
  "/devices": { title: "devices", description: "Manage gaming stations and consoles" },
  "/sessions": { title: "sessions", description: "Live session control and monitoring" },
  "/players": { title: "players", description: "Player profiles and VIP activity" },
  "/tournaments": { title: "tournaments", description: "Competitive events and brackets" },
  "/billing": { title: "billing", description: "Payments and financial operations" },
  "/store": { title: "store", description: "Products and arena sales" },
  "/inventory": { title: "inventory", description: "Stock levels and product control" },
  "/guest-debts": { title: "guestDebts", description: "Customer debt tracking" },
  "/reports": { title: "reports", description: "Performance and revenue analytics" },
  "/staff": { title: "staff", description: "Staff access and audit" },
  "/settings": { title: "settings", description: "System and arena configuration" },
};

type EndingSession = { id: number; customerName?: string; deviceName?: string; startTime: string; plannedMinutes?: number; pausedAt?: string | null; pausedMinutes?: number; sessionType?: string | null; roundGroupId?: number | null };
type UnlockRequest = { id: string; playerName?: string; username?: string; deviceName?: string };
type Notifications = { ending: Array<EndingSession & { remainingSeconds: number }>; unlocks: UnlockRequest[]; error: string };

function getRemainingSeconds(session: EndingSession) {
  if (session.sessionType === "round" || session.roundGroupId) return null;
  const planned = Number(session.plannedMinutes || 0);
  if (!Number.isFinite(planned) || planned <= 0) return null;
  let pausedSeconds = Math.max(0, Number(session.pausedMinutes || 0)) * 60;
  if (session.pausedAt) pausedSeconds += Math.max(0, (Date.now() - new Date(session.pausedAt).getTime()) / 1000);
  const elapsed = Math.max(0, (Date.now() - new Date(session.startTime).getTime()) / 1000 - pausedSeconds);
  return Math.max(0, Math.ceil(planned * 60 - elapsed));
}

function timeLeft(value: number) {
  const minutes = Math.floor(value / 60);
  const seconds = value % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

type TopBarProps = {
  currentStaff: StaffUser;
  onLogout: () => Promise<void>;
  navOpen: boolean;
  onMenu: () => void;
};

export default function TopBar({ currentStaff, onLogout, navOpen, onMenu }: TopBarProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { dir, locale, t } = useLanguage();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [notifications, setNotifications] = useState<Notifications>({ ending: [], unlocks: [], error: "" });
  const [refreshing, setRefreshing] = useState(false);
  const currentPage = pageInformation[location.pathname] ?? pageInformation["/"];
  const currentDate = new Date().toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
  const alertCount = notifications.ending.length + notifications.unlocks.length;
  const staffName = currentStaff.name || "Staff";
  const staffInitials = staffName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() || "").join("");
  const staffRole = currentStaff.role === "Admin" ? "Administrator" : "Staff";

  useEffect(() => {
    if (!notificationsOpen) return;
    let active = true;
    const poll = async () => {
      setRefreshing(true);
      const [sessionsResult, unlocksResult] = await Promise.allSettled([
        window.api.getActiveSessions(),
        window.api.listKioskUnlockRequests(),
      ]);
      if (!active) return;
      const ending = sessionsResult.status === "fulfilled" && Array.isArray(sessionsResult.value)
        ? (sessionsResult.value as EndingSession[]).flatMap((session) => {
            const remainingSeconds = getRemainingSeconds(session);
            return remainingSeconds != null && remainingSeconds > 0 && remainingSeconds <= 5 * 60
              ? [{ ...session, remainingSeconds }]
              : [];
          })
        : [];
      const unlocks = unlocksResult.status === "fulfilled" && Array.isArray(unlocksResult.value)
        ? unlocksResult.value as UnlockRequest[]
        : [];
      const failed = sessionsResult.status === "rejected" && unlocksResult.status === "rejected";
      setNotifications({
        ending,
        unlocks,
        error: failed ? "Could not load notifications. Refresh or sign in again." : "",
      });
      setRefreshing(false);
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [notificationsOpen, refreshKey]);

  async function openGamingControls() {
    if (window.api.isRemote) {
      navigate("/sessions");
      return;
    }
    try {
      await window.api.openPS5Monitoring();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <header dir={dir} className="noxus-topbar relative flex h-16 shrink-0 items-center gap-3 overflow-visible border-b border-white/[0.07] bg-[#070a14]/80 px-3 backdrop-blur-xl lg:h-[86px] lg:gap-6 lg:px-6">
      <button
        type="button"
        aria-label="Open menu"
        aria-controls="noxus-navigation"
        aria-expanded={navOpen}
        onClick={onMenu}
        className="noxus-menu-btn flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-white/70 lg:hidden"
      >
        <Menu size={18} />
      </button>
      <div className="min-w-0"><div className="flex items-center gap-2"><h1 className="truncate text-base font-semibold lg:text-lg">{t(currentPage.title)}</h1><span className="hidden rounded bg-violet-500/10 px-2 py-0.5 text-[10px] text-violet-300 sm:inline">English</span></div><p className="mt-1 hidden text-xs text-white/30 sm:block">{currentPage.description}</p></div>
      <div className="hidden min-w-0 max-w-xl flex-1 lg:block"><div className="flex h-10 items-center gap-3 rounded-lg border border-white/[0.08] bg-[#0b0f1c] px-4 transition focus-within:border-violet-400/35"><Search size={16} className="shrink-0 text-white/25" /><input placeholder={t("search")} className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-white/20" /><kbd className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[9px] text-white/25">CTRL K</kbd></div></div>
      <div className="ml-auto flex shrink-0 items-center gap-2 lg:gap-3">
        <div className="hidden text-right 2xl:block"><p className="text-xs text-white/45">{currentDate}</p><p className="mt-1 text-[10px] text-emerald-300">{t("systemOnline")}</p></div>
        <button type="button" aria-label="Gaming controls" title={window.api.isRemote ? "Open sessions" : "Open PS5 Monitoring"} onClick={() => void openGamingControls()} className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-white/70 transition hover:border-orange-400/40 hover:text-orange-200">
          <Gamepad2 size={18} />
        </button>
        <div className="relative">
          <button type="button" aria-label="Notifications" aria-expanded={notificationsOpen} title="Notifications" onClick={() => setNotificationsOpen((open) => !open)} className="relative flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-white/70 transition hover:border-orange-400/40 hover:text-orange-200">
            <Bell size={18} />
            {alertCount > 0 && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-orange-400 shadow-[0_0_8px_rgba(251,146,60,.8)]" aria-label={`${alertCount} active alerts`} />}
          </button>
          {notificationsOpen && (
            <div className="noxus-topbar-menu noxus-topbar-notifications overflow-hidden rounded-xl border border-white/15 bg-[#171519]/95 text-left text-white shadow-2xl backdrop-blur-2xl">
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                <div><h2 className="text-sm font-semibold text-white">Notifications</h2><p className="mt-0.5 text-[11px] text-white/50">{alertCount ? `${alertCount} active alert${alertCount === 1 ? "" : "s"}` : "Live session and kiosk alerts"}</p></div>
                <div className="flex items-center gap-1">
                  <button type="button" aria-label="Refresh notifications" onClick={() => setRefreshKey((key) => key + 1)} className="flex h-8 w-8 items-center justify-center rounded-md text-white/60 hover:bg-white/10 hover:text-white">{refreshing ? <RefreshCw size={15} className="animate-spin" /> : <RefreshCw size={15} />}</button>
                  <button type="button" aria-label="Close notifications" onClick={() => setNotificationsOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-md text-white/60 hover:bg-white/10 hover:text-white"><X size={15} /></button>
                </div>
              </div>
              <div className="noxus-topbar-notification-list p-2">
                {notifications.unlocks.map((item) => <button key={`unlock-${item.id}`} type="button" onClick={() => { setNotificationsOpen(false); navigate("/devices"); }} className="flex w-full items-start gap-3 rounded-lg px-3 py-3 text-left hover:bg-white/[0.07]"><Unlock size={16} className="mt-0.5 shrink-0 text-rose-300" /><span><b className="block text-xs">Kiosk needs approval</b><span className="mt-1 block text-[11px] text-white/55">{item.playerName || item.username || "A player"} · {item.deviceName || "Device"}</span></span></button>)}
                {notifications.ending.map((item) => <button key={`ending-${item.id}`} type="button" onClick={() => { setNotificationsOpen(false); navigate("/sessions"); }} className="flex w-full items-start gap-3 rounded-lg px-3 py-3 text-left hover:bg-white/[0.07]"><Clock3 size={16} className="mt-0.5 shrink-0 text-amber-300" /><span><b className="block text-xs">Session ending soon</b><span className="mt-1 block text-[11px] text-white/55">{item.deviceName || "Device"} · {item.customerName || "Player"} · {timeLeft(item.remainingSeconds)}</span></span></button>)}
                {notifications.error && <p className="px-3 py-4 text-xs text-rose-200">{notifications.error}</p>}
                {!alertCount && !notifications.error && <div className="px-3 py-6 text-center"><Bell size={20} className="mx-auto text-white/35" /><p className="mt-2 text-xs text-white/75">No active notifications</p><p className="mt-1 text-[11px] text-white/45">New kiosk and session alerts will appear here.</p></div>}
              </div>
              {alertCount > 0 && <button type="button" onClick={() => { setNotificationsOpen(false); navigate(notifications.unlocks.length ? "/devices" : "/sessions"); }} className="w-full border-t border-white/10 px-4 py-3 text-xs font-medium text-orange-200 hover:bg-white/[0.05]">Open alert list</button>}
            </div>
          )}
        </div>
        <div className="relative">
          <button type="button" aria-label="Account menu" aria-expanded={accountOpen} onClick={() => { setAccountOpen((open) => !open); setNotificationsOpen(false); }} className="hidden h-11 items-center gap-3 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 text-left transition hover:border-orange-400/30 hover:bg-white/[0.06] lg:flex">
            <span className="relative flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-orange-500 to-rose-600 text-xs font-bold text-white">{staffInitials}<span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#0a0d18] bg-emerald-400" /></span>
            <span className="hidden text-left xl:block"><span className="flex items-center gap-1.5"><span className="max-w-28 truncate text-xs font-medium">{staffName}</span><ShieldCheck size={12} className={currentStaff.role === "Admin" ? "text-orange-300" : "text-white/40"} /></span><span className="mt-0.5 block text-[9px] text-white/45">{staffRole}</span></span>
          </button>
          {accountOpen && <div onClick={(event) => event.stopPropagation()} className="noxus-topbar-menu pointer-events-auto overflow-hidden rounded-xl border border-white/15 bg-[#171519]/95 p-2 text-white shadow-2xl backdrop-blur-2xl">
            <div className="border-b border-white/10 px-3 py-2"><p className="truncate text-sm font-semibold">{staffName}</p><p className="mt-1 text-[11px] text-white/50">{staffRole}</p></div>
            <button type="button" onClick={(event) => { event.preventDefault(); event.stopPropagation(); setAccountOpen(false); window.location.hash = "#/settings"; }} className="mt-2 flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs text-white/75 hover:bg-white/[0.07] hover:text-white"><SettingsIcon size={15} />Settings</button>
            <button type="button" onClick={(event) => { event.preventDefault(); event.stopPropagation(); setAccountOpen(false); void onLogout(); }} className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs text-rose-200 hover:bg-rose-500/10"><LogOut size={15} />Sign out</button>
          </div>}
        </div>
      </div>
    </header>
  );
}
