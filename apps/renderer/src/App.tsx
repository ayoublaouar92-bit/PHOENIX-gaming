import { useEffect, useState } from "react";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";

import ModalPortal from "./components/ModalPortal";
import AppLayout from "./layout/AppLayout";
import type { StaffUser } from "./lib/staff-ui";

import Billing from "./pages/Billing";
import CounterStrike from "./pages/CounterStrike";
import Dashboard from "./pages/Dashboard";
import Devices from "./pages/Devices";
import PS5Monitoring from "./pages/PS5Monitoring";
import GuestDebts from "./pages/GuestDebts";
import Inventory from "./pages/Inventory";
import Login from "./pages/Login";
import Players from "./pages/Players";
import Reports from "./pages/Reports";
import Sessions from "./pages/Sessions";
import Settings from "./pages/Settings";
import Staff from "./pages/Staff";
import Store from "./pages/Store";
import Tournaments from "./pages/Tournaments";

declare global {
  interface Window {
    noxusConfirm: (message: string) => Promise<boolean>;
  }
}

function StartupScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#050711] text-white">
      <div className="text-center">
        <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-white/10 border-t-violet-400" />
        <p className="mt-4 text-sm text-white/40">Checking session...</p>
      </div>
    </div>
  );
}

export default function App() {
  const api = window.api;
  const [currentStaff, setCurrentStaff] = useState<StaffUser | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [confirmMessage, setConfirmMessage] = useState<string | null>(null);
  const [confirmResolver, setConfirmResolver] = useState<((value: boolean) => void) | null>(null);

  useEffect(() => {
    let active = true;

    async function checkSession() {
      try {
        const user = (await api.getCurrentStaff()) as StaffUser | null;
        if (active) setCurrentStaff(user ?? null);
      } catch (error) {
        console.error(error);
        if (active) setCurrentStaff(null);
      } finally {
        if (active) setCheckingSession(false);
      }
    }

    void checkSession();
    return () => {
      active = false;
    };
  }, [api]);

  async function logout() {
    try {
      await api.staffLogout();
    } catch (error) {
      console.error(error);
    } finally {
      setCurrentStaff(null);
      window.location.hash = "#/";
    }
  }

  useEffect(() => {
    const nativeAlert = window.alert;

    const repairArabicText = (value: string) => {
      let text = value;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const bytes = [...text].map((character) => character.charCodeAt(0));
        if (bytes.some((code) => code > 255)) break;
        try {
          const repaired = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes));
          if (repaired === text) break;
          text = repaired;
        } catch {
          break;
        }
      }
      return text;
    };

    window.alert = (message?: unknown) => {
      setSuccessMessage(repairArabicText(String(message ?? "Done")));
    };

    return () => {
      window.alert = nativeAlert;
    };
  }, []);


  useEffect(() => {
    // Do not force-focus inputs after clicks/keyup.
    // The old focus restore logic made text selection impossible because it
    // kept moving the caret to the end while the user was dragging/selecting.
    return undefined;
  }, []);

  useEffect(() => {
    window.noxusConfirm = (message: string) =>
      new Promise<boolean>((resolve) => {
        setConfirmMessage(message);
        setConfirmResolver(() => resolve);
      });

    return () => {
      window.noxusConfirm = async () => false;
    };
  }, []);

  function closeInternalConfirm(value: boolean) {
    const resolver = confirmResolver;
    setConfirmMessage(null);
    setConfirmResolver(null);
    resolver?.(value);
  }


  if (checkingSession) return <StartupScreen />;

  if (!currentStaff) {
    return <Login onAuthenticated={setCurrentStaff} />;
  }

  return (
    <HashRouter>
      {successMessage && (
        <ModalPortal>
          <div className="noxus-modal-backdrop" data-noxus-modal-layer="" data-noxus-confirm-layer="">
            <div dir="auto" className="w-full max-w-md rounded-xl border border-emerald-400/30 bg-[#202020] p-5 text-white shadow-2xl">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-2xl font-black text-emerald-300">✓</div>
              <h2 className="mt-4 text-center text-lg font-bold">Success</h2>
              <p className="mt-3 whitespace-pre-line text-center text-sm leading-6 text-white/70">{successMessage}</p>
              <button type="button" onClick={() => setSuccessMessage(null)} className="mt-5 h-11 w-full rounded-lg bg-[#16d878] text-sm font-black text-black hover:bg-emerald-300">
                OK
              </button>
            </div>
          </div>
        </ModalPortal>
      )}
      {confirmMessage && (
        <ModalPortal>
          <div className="noxus-modal-backdrop" data-noxus-modal-layer="" data-noxus-confirm-layer="">
            <div dir="auto" className="w-full max-w-md rounded-xl border border-[#303030] bg-[#202020] p-5 text-white shadow-2xl">
              <h2 className="text-lg font-semibold">Confirm action</h2>
              <p className="mt-3 whitespace-pre-line text-sm leading-6 text-white/70">{confirmMessage}</p>
              <div className="mt-5 grid grid-cols-2 gap-3">
                <button type="button" onClick={() => closeInternalConfirm(false)} className="h-11 rounded-lg border border-[#303030] bg-[#111111] text-sm text-white/75 hover:border-white/30">
                  Cancel
                </button>
                <button type="button" onClick={() => closeInternalConfirm(true)} className="h-11 rounded-lg bg-[#2563eb] text-sm font-semibold text-white hover:bg-[#1d4ed8]">
                  Confirm
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
      <Routes>
        <Route
          element={<AppLayout currentStaff={currentStaff} onLogout={logout} />}
        >
          <Route index element={<Dashboard />} />
          <Route path="devices" element={<Devices />} />
          <Route path="counter-strike" element={<CounterStrike />} />
          <Route path="sessions" element={<Sessions />} />
          <Route path="players" element={<Players />} />
          <Route path="members" element={<Navigate to="/players" replace />} />
          <Route path="tournaments" element={<Tournaments />} />
          <Route path="billing" element={<Billing />} />
          <Route path="store" element={<Store />} />
          <Route path="inventory" element={<Inventory />} />
          <Route path="guest-debts" element={<GuestDebts />} />
          <Route path="reports" element={<Reports />} />
          <Route path="staff" element={<Staff />} />
          <Route path="settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
        <Route
          path="/ps5-monitoring-window"
          element={
            <main className="h-screen min-h-0 overflow-y-auto overscroll-y-contain bg-[#050711] p-5 text-white">
              <PS5Monitoring />
            </main>
          }
        />
      </Routes>
    </HashRouter>
  );
}

