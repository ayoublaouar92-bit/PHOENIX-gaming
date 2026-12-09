import { useEffect, useRef, useState, type PointerEvent } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { Clock3, LayoutDashboard, Monitor, ShoppingBag, UserRound } from "lucide-react";
import Sidebar from "./Sidebar";
import TopBar from "./TopBar";
import SessionEndingAlerts from "../components/SessionEndingAlerts";
import KioskUnlockAlerts from "../components/KioskUnlockAlerts";
import type { StaffUser } from "../lib/staff-ui";
import { useLanguage } from "../lib/i18n";

const phoneTabs = [
  { to: "/", label: "Home", icon: LayoutDashboard },
  { to: "/devices", label: "Devices", icon: Monitor },
  { to: "/sessions", label: "Sessions", icon: Clock3 },
  { to: "/players", label: "Players", icon: UserRound },
  { to: "/store", label: "Store", icon: ShoppingBag },
];

type AppLayoutProps = {
  currentStaff: StaffUser;
  onLogout: () => Promise<void>;
};

export default function AppLayout({ currentStaff, onLogout }: AppLayoutProps) {
  const { dir } = useLanguage();
  const [navOpen, setNavOpen] = useState(false);
  const glowFrame = useRef<number | null>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => () => {
    if (glowFrame.current !== null) window.cancelAnimationFrame(glowFrame.current);
  }, []);

  function updateGlow(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "touch") return;
    const main = event.currentTarget;
    pointer.current = { x: event.clientX, y: event.clientY };
    if (glowFrame.current !== null) return;
    glowFrame.current = window.requestAnimationFrame(() => {
      if (pointer.current) {
        main.style.setProperty("--project-pointer-x", `${pointer.current.x}px`);
        main.style.setProperty("--project-pointer-y", `${pointer.current.y}px`);
        main.style.setProperty("--project-pointer-opacity", "1");
      }
      glowFrame.current = null;
    });
  }

  function hideGlow(event: PointerEvent<HTMLElement>) {
    if (glowFrame.current !== null) window.cancelAnimationFrame(glowFrame.current);
    glowFrame.current = null;
    pointer.current = null;
    event.currentTarget.style.setProperty("--project-pointer-opacity", "0");
  }

  return (
    <div
      className="noxus-shell relative flex h-screen overflow-hidden bg-[#050711] text-white"
      dir={dir}
    >
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -right-40 -top-48 h-[420px] w-[420px] rounded-full bg-orange-500/[0.12] blur-[120px]" />
        <div className="absolute -bottom-56 left-1/3 h-[480px] w-[480px] rounded-full bg-amber-600/[0.07] blur-[140px]" />
      </div>
      {navOpen && (
        <button
          type="button"
          aria-label="Close menu"
          className="noxus-nav-backdrop fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={() => setNavOpen(false)}
        />
      )}
      <Sidebar currentStaff={currentStaff} onLogout={onLogout} open={navOpen} onNavigate={() => setNavOpen(false)} />
      <div className="noxus-content relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar currentStaff={currentStaff} onLogout={onLogout} navOpen={navOpen} onMenu={() => setNavOpen((value) => !value)} />
        <SessionEndingAlerts />
        <KioskUnlockAlerts />
        <main
          className="noxus-main min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-4 pb-8 overscroll-y-contain lg:p-6 2xl:p-8"
          onPointerMove={updateGlow}
          onPointerLeave={hideGlow}
        >
          <div className="noxus-pointer-glow" aria-hidden="true" />
          <Outlet />
        </main>
      </div>
      <nav className="noxus-phone-tabs" aria-label="Quick navigation">
        {phoneTabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.to === "/"}
              onClick={() => {
                setNavOpen(false);
                window.location.hash = `#${tab.to}`;
              }}
              className={({ isActive }) => `noxus-phone-tab${isActive ? " is-active" : ""}`}
            >
              <Icon size={18} />
              <span>{tab.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}
