import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Clock3, X } from "lucide-react";
import ModalPortal from "./ModalPortal";

type LiveSession = {
  id: number;
  customerName: string;
  deviceName: string;
  startTime: string;
  sessionType?: string | null;
  roundGroupId?: number | null;
  plannedMinutes?: number | null;
  pausedAt?: string | null;
  pausedMinutes?: number;
};

const WARNING_SECONDS = 5 * 60;

function remainingSeconds(session: LiveSession) {
  if (session.sessionType === "round" || session.roundGroupId) return null;
  const planned = Math.floor(Number(session.plannedMinutes || 0));
  if (!Number.isFinite(planned) || planned <= 0) return null;
  let pausedSeconds = Math.max(0, Number(session.pausedMinutes || 0)) * 60;
  if (session.pausedAt) {
    pausedSeconds += Math.max(
      0,
      (Date.now() - new Date(session.pausedAt).getTime()) / 1000,
    );
  }
  const elapsedSeconds = Math.max(
    0,
    (Date.now() - new Date(session.startTime).getTime()) / 1000 - pausedSeconds,
  );
  return Math.max(0, Math.ceil(planned * 60 - elapsedSeconds));
}

function formatLeft(total: number) {
  const seconds = Math.max(0, Math.floor(total));
  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

export default function SessionEndingAlerts() {
  const api = window.api;
  const navigate = useNavigate();
  const [alerts, setAlerts] = useState<
    Array<{ id: number; customerName: string; deviceName: string; remaining: number }>
  >([]);
  const dismissed = useRef(new Map<number, number>());

  useEffect(() => {
    let active = true;

    async function poll() {
      try {
        const raw = await api.getActiveSessions();
        const rows = Array.isArray(raw) ? (raw as LiveSession[]) : [];
        if (!active) return;
        const next: typeof alerts = [];
        const liveIds = new Set<number>();
        for (const session of rows || []) {
          liveIds.add(session.id);
          const remaining = remainingSeconds(session);
          if (remaining == null || remaining <= 0 || remaining > WARNING_SECONDS) {
            dismissed.current.delete(session.id);
            continue;
          }
          const dismissedAt = dismissed.current.get(session.id);
          if (dismissedAt != null && remaining <= dismissedAt) continue;
          if (dismissedAt != null && remaining > dismissedAt) {
            dismissed.current.delete(session.id);
          }
          next.push({
            id: session.id,
            customerName: session.customerName || "Player",
            deviceName: session.deviceName || "Device",
            remaining,
          });
        }
        for (const id of [...dismissed.current.keys()]) {
          if (!liveIds.has(id)) dismissed.current.delete(id);
        }
        setAlerts(next);
      } catch {
        if (active) setAlerts([]);
      }
    }

    void poll();
    const timer = window.setInterval(() => void poll(), 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [api]);

  if (!alerts.length) return null;

  return (
    <ModalPortal>
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[2147483000] flex justify-center px-4" >
      <div className="flex w-full max-w-md flex-col gap-2" >
        {alerts.map((alert) => (
          <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-amber-400/40 bg-[#1a1408] px-4 py-3 text-white shadow-[0_16px_40px_rgba(0,0,0,.45)]"
            key={alert.id}
            
          >
            <Clock3 className="shrink-0 text-amber-300" size={18}  />
            <button className="min-w-0 flex-1 text-left"
              type="button"
              
              onClick={() => navigate("/sessions")}
            >
              <p className="text-sm font-semibold text-amber-100" >Session ending soon</p>
              <p className="mt-0.5 truncate text-xs text-white/70" >
                {alert.deviceName} — {alert.customerName} — left {formatLeft(alert.remaining)}
              </p>
            </button>
            <button className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/5 text-white/60 hover:text-white"
              type="button"
              aria-label="Dismiss"
              onClick={() => {
                dismissed.current.set(alert.id, alert.remaining);
                setAlerts((current) => current.filter((row) => row.id !== alert.id));
              }}
              
            >
              <X size={15} />
            </button>
          </div>
        ))}
      </div>
    </div>
    </ModalPortal>
  );
}
