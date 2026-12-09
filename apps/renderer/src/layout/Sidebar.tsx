import {
  BarChart3,
  BadgeDollarSign,
  Boxes,
  Clock3,
  Gamepad2,
  LayoutDashboard,
  LogOut,
  Monitor,
  Receipt,
  Settings,
  Shield,
  ShoppingBag,
  Trophy,
  UserRound,
  Wifi,
} from "lucide-react";
import { NavLink } from "react-router-dom";
import type { StaffUser } from "../lib/staff-ui";
import { useLanguage } from "../lib/i18n";

type SidebarProps = {
  currentStaff: StaffUser;
  onLogout: () => Promise<void>;
  open: boolean;
  onNavigate: () => void;
};

const navigationGroups = [
  {
    title: "CONTROL",
    items: [
      {
        title: "Dashboard",
        path: "/",
        icon: LayoutDashboard,
      },
      { title: "Devices", path: "/devices", icon: Monitor },
      { title: "Sessions", path: "/sessions", icon: Clock3 },
      { title: "Counter-Strike Server", path: "/counter-strike", icon: Gamepad2 },
      { title: "PS5 Monitoring", path: "/ps5-monitoring", icon: Gamepad2 },
    ],
  },
  {
    title: "ARENA",
    items: [
      {
        title: "Players & Members",
        path: "/players",
        icon: UserRound,
      },
      {
        title: "Tournaments",
        path: "/tournaments",
        icon: Trophy,
      },
    ],
  },
  {
    title: "BUSINESS",
    items: [
      { title: "Billing", path: "/billing", icon: Receipt },
      { title: "Store", path: "/store", icon: ShoppingBag },
      {
        title: "Inventory",
        path: "/inventory",
        icon: Boxes,
      },
      {
        title: "Guest Debts",
        path: "/guest-debts",
        icon: BadgeDollarSign,
      },
      {
        title: "Reports",
        path: "/reports",
        icon: BarChart3,
      },
      { title: "Staff", path: "/staff", icon: Shield },
    ],
  },
];


function navigationLabel(item: { title: string }) { return item.title; }

export default function Sidebar({ currentStaff, onLogout, open, onNavigate }: SidebarProps) {
  const { t } = useLanguage();
  return (
    <aside
      id="noxus-navigation"
      className={`noxus-sidebar fixed inset-y-0 left-0 z-40 flex h-screen w-[244px] shrink-0 flex-col border-r border-white/[0.07] bg-[#070a14]/98 backdrop-blur-xl transition-transform lg:static lg:translate-x-0 ${
        open ? "translate-x-0 is-open" : "-translate-x-full"
      }`}
      data-noxus-navigation=""
    >
      <div className="flex h-[86px] shrink-0 items-center border-b border-white/[0.07] px-5">
        <div className="flex items-center gap-3">
          <img src="/branding/noxus-logo.png" alt="Noxus Arena" className="h-11 w-11 object-contain drop-shadow-[0_0_12px_rgba(255,0,60,0.50)]" />
          <div>
            <h1 className="text-base font-bold tracking-[0.16em]">NOXUS</h1>
            <p className="mt-1 text-[10px] tracking-[0.18em] text-white/35">
              ARENA MANAGER
            </p>
          </div>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4">
        {navigationGroups.map((group) => (
          <div key={group.title} className="mb-5 last:mb-0">
            <p className="mb-2 px-3 text-[9px] font-semibold tracking-[0.2em] text-white/25">
              {group.title === "CONTROL" ? t("control") : group.title === "ARENA" ? t("arena") : t("business")}
            </p>

            <div className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;

                return (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    end={item.path === "/"}
                    onClick={(event) => {
                      if (item.path === "/ps5-monitoring") {
                        event.preventDefault();
                        onNavigate();

                        void window.api.openPS5Monitoring().catch((error) => {
                          console.error("Failed to open PS5 Monitoring:", error);
                        });

                        return;
                      }

                      window.location.hash = `#${item.path}`;
                      onNavigate();
                    }}
                    className={({ isActive }) => `group relative flex min-h-11 items-center gap-3 overflow-hidden rounded-lg px-3 transition ${isActive ? "bg-gradient-to-r from-violet-600/90 to-violet-500/45 text-white shadow-[0_8px_28px_rgba(124,58,237,0.17)]" : "text-white/45 hover:bg-white/[0.05] hover:text-white"}`}
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && <span className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-fuchsia-300" />}
                        <Icon
                          size={18}
                          className={isActive ? "text-white" : "text-white/35 transition group-hover:text-violet-300"}
                        />

                        <div className="min-w-0 leading-tight">
                          <p className="truncate text-[13px] font-medium">
                            {navigationLabel(item)}
                          </p>
                        </div>
                      </>
                    )}
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="shrink-0 border-t border-white/[0.07] p-3">
        <NavLink
          to="/settings"
          onClick={() => {
            window.location.hash = "#/settings";
            onNavigate();
          }}
          className={({ isActive }) => `mb-3 flex h-11 items-center gap-3 rounded-lg px-3 text-sm transition ${isActive ? "bg-violet-500/15 text-violet-200" : "text-white/45 hover:bg-white/[0.05] hover:text-white"}`}
        >
          <Settings size={18} />
          <span>{t("settings")}</span>
        </NavLink>

        <div className="mb-3 rounded-lg border border-violet-400/10 bg-violet-400/[0.05] p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-white/80">
                {currentStaff.name}
              </p>
              <p className="mt-1 text-[9px] uppercase tracking-wider text-violet-300/70">
                {currentStaff.role}
              </p>
            </div>

            <button
              type="button"
              onClick={() => void onLogout()}
              title={t("logout")}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-500/10 text-rose-300 transition hover:bg-rose-500/20"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-emerald-400/10 bg-emerald-400/[0.05] p-3">
          <div className="flex items-center gap-2 text-xs text-emerald-300">
            <Wifi size={14} />
            {t("systemOnline")}
          </div>

          <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/[0.07]">
            <div className="h-full w-full bg-gradient-to-r from-emerald-500 to-cyan-400" />
          </div>

          <p className="mt-2 text-[9px] text-white/25">Noxus Arena v0.1</p>
        </div>
      </div>
    </aside>
  );
}

