import { useEffect, useState } from "react";
import { Unlock, X } from "lucide-react";
import ModalPortal from "./ModalPortal";

type UnlockRequest = {
  id: string;
  deviceName: string;
  playerName: string;
  username: string;
  debt: number;
  limit: number;
  currency: string;
};

function money(value: number, currency: string) {
  return `${Number(value || 0).toFixed(2)} ${currency || "DA"}`;
}

export default function KioskUnlockAlerts() {
  const api = window.api;
  const [requests, setRequests] = useState<UnlockRequest[]>([]);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    async function poll() {
      try {
        const raw = await api.listKioskUnlockRequests();
        if (!active) return;
        setRequests(Array.isArray(raw) ? raw : []);
      } catch {
        if (active) setRequests([]);
      }
    }

    void poll();
    const timer = window.setInterval(() => void poll(), 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [api]);

  async function openSession(id: string) {
    try {
      setBusyId(id);
      setError("");
      await api.approveKioskUnlock({ id });
      setRequests((current) => current.filter((row) => row.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId("");
    }
  }

  async function dismiss(id: string) {
    try {
      setBusyId(id);
      setError("");
      await api.dismissKioskUnlock({ id });
      setRequests((current) => current.filter((row) => row.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId("");
    }
  }

  if (!requests.length && !error) return null;

  return (
    <ModalPortal>
      <div className="pointer-events-none fixed inset-x-0 top-3 z-[2147483001] flex justify-center px-4" >
        <div className="flex w-full max-w-lg flex-col gap-2" >
          {error && (
            <div className="pointer-events-auto rounded-xl border border-rose-400/40 bg-[#2a1016] px-4 py-2 text-sm text-rose-100" >
              {error}
            </div>
          )}
          {requests.map((request) => (
            <div className="pointer-events-auto rounded-xl border border-rose-400/45 bg-[#2a1016] px-4 py-3 text-white shadow-[0_16px_40px_rgba(0,0,0,.45)]"
              key={request.id}
              
            >
              <div className="flex items-start gap-3" >
                <Unlock className="mt-0.5 shrink-0 text-rose-300" size={18}  />
                <div className="min-w-0 flex-1" >
                  <p className="text-sm font-semibold text-rose-100" >Kiosk asks to open this PC</p>
                  <p className="mt-0.5 text-xs text-white/75" >
                    {request.playerName} (@{request.username}) on {request.deviceName}
                  </p>
                  <p className="mt-1 text-xs text-amber-200" >
                    Debt {money(request.debt, request.currency)} — limit {money(request.limit, request.currency)}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2" >
                    <button className="h-9 rounded-lg border border-emerald-400/40 bg-emerald-500/20 px-3 text-sm font-semibold text-emerald-100 disabled:opacity-50"
                      type="button"
                      disabled={Boolean(busyId)}
                      onClick={() => void openSession(request.id)}
                      
                    >
                      {busyId === request.id ? "Opening..." : "Open session"}
                    </button>
                    <button className="h-9 rounded-lg border border-white/15 bg-white/5 px-3 text-sm font-semibold text-white/80 disabled:opacity-50"
                      type="button"
                      disabled={Boolean(busyId)}
                      onClick={() => void dismiss(request.id)}
                      
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
                <button className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/5 text-white/60 hover:text-white"
                  type="button"
                  aria-label="Dismiss"
                  disabled={Boolean(busyId)}
                  onClick={() => void dismiss(request.id)}
                  
                >
                  <X size={15} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </ModalPortal>
  );
}
