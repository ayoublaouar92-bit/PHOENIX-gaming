import { useEffect, useState } from "react";

type Status = Awaited<ReturnType<Window["api"]["getKioskPairingStatus"]>>;
type Invite = Awaited<ReturnType<Window["api"]["issueKioskPairing"]>>;

export default function KioskStations() {
  const [status, setStatus] = useState<Status>();
  const [invite, setInvite] = useState<Invite>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      setStatus(await window.api.getKioskPairingStatus());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function changePairing(id: number, revoke: boolean) {
    if (revoke && !(await window.noxusConfirm("Revoke this station's pairing?"))) return;
    setBusy(true);
    setError("");
    try {
      if (revoke) {
        await window.api.revokeKioskPairing(id);
        setInvite(undefined);
        await refresh();
      } else {
        setInvite(await window.api.issueKioskPairing(id));
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-4 rounded-xl border border-white/10 bg-[#141418] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">Kiosk stations</h2>
        <button type="button" className="rounded-lg border border-white/15 px-3 py-2 text-sm" onClick={() => void refresh()}>
          Refresh
        </button>
      </div>
      {status?.urls.length ? (
        <div className="my-3 flex flex-wrap gap-2 text-xs">
          <span className="text-white/60">Manager addresses</span>
          {status.urls.map(url => <code key={url}>{url}</code>)}
        </div>
      ) : <p className="my-3 text-sm text-white/60">Connect Manager to the station network to get its address.</p>}
      {error && <p role="alert" className="my-3 text-sm text-red-300">{error}</p>}
      {invite && (
        <div className="my-3 rounded-lg border border-orange-400/30 bg-orange-500/10 p-3">
          <p className="text-sm font-semibold">Pair {invite.name}</p>
          <code className="my-2 block break-all text-orange-200">{invite.code}</code>
          <p className="text-xs text-white/70">Enter this single-use code on Kiosk before {new Date(invite.expiresAt).toLocaleTimeString()}.</p>
        </div>
      )}
      {status?.stations.map(station => (
        <div key={station.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 py-3">
          <div>
            <p className="text-sm font-semibold">{station.name}</p>
            <p className="mt-1 text-xs text-white/60">
              {station.paired
                ? `Paired · last contact ${station.lastSeen ? new Date(station.lastSeen).toLocaleString() : "unknown"}`
                : "Awaiting pairing"}
            </p>
          </div>
          <div className="flex gap-2">
            <button type="button" disabled={busy} className="rounded-lg bg-orange-600 px-3 py-2 text-sm"
              onClick={() => void changePairing(station.id, false)}>
              {station.paired ? "Pair replacement" : "Pair station"}
            </button>
            {Boolean(station.paired) && (
              <button type="button" disabled={busy} className="rounded-lg border border-white/15 px-3 py-2 text-sm"
                onClick={() => void changePairing(station.id, true)}>Revoke</button>
            )}
          </div>
        </div>
      ))}
      {status?.stations.length === 0 && <p className="text-sm text-white/60">Add a device with its MAC address first.</p>}
    </section>
  );
}
