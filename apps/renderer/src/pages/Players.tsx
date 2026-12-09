import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import ModalPortal from "../components/ModalPortal";
import {
  Camera,
  CircleDollarSign,
  Crown,
  PlusCircle,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { handleUnauthorized } from "../lib/auth";
import { useLanguage } from "../lib/i18n";

const fieldClass =
  "h-11 w-full rounded-lg border border-white/10 bg-[#080b16] px-4 text-sm text-white outline-none placeholder:text-white/25 focus:border-violet-400/60";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}


type Player = {
  id: number;
  name: string;
  username: string;
  phone: string | null;
  walletBalance: number;
  debtBalance: number;
  image: string | null;
  createdAt: string;
};

type VipRow = {
  playerId: number;
  storeSpent: number;
  roundsPlayed: number;
  spendPoints: number;
  points: number;
  automaticVip: boolean;
  manualVip: boolean;
  isVip: boolean;
};

type VipSettings = {
  spendPerPoint: number;
  roundPoints: number;
  autoVipThreshold: number;
};

function parseMoneyInput(input: string) {
  const digitMap: Record<string, string> = {
    "Ù ": "0",
    "Ù¡": "1",
    "Ù¢": "2",
    "Ù£": "3",
    "Ù¤": "4",
    "Ù¥": "5",
    "Ù¦": "6",
    "Ù§": "7",
    "Ù¨": "8",
    "Ù©": "9",
    "Û°": "0",
    "Û±": "1",
    "Û²": "2",
    "Û³": "3",
    "Û´": "4",
    "Ûµ": "5",
    "Û¶": "6",
    "Û·": "7",
    "Û¸": "8",
    "Û¹": "9",
  };
  const normalized = input
    .split("")
    .map((character) => digitMap[character] ?? character)
    .join("")
    .replace(/,/g, ".")
    .replace(/[^0-9.-]/g, "");
  return Number(normalized);
}

export default function Players() {
  const { dir } = useLanguage();
  const tr = (en: string, _ar: string, _fr: string) =>
    en;
  const api = window.api;
  const [players, setPlayers] = useState<Player[]>([]);
  const [vipRows, setVipRows] = useState<VipRow[]>([]);
  const [vipSettings, setVipSettings] = useState<VipSettings>({
    spendPerPoint: 100,
    roundPoints: 10,
    autoVipThreshold: 100,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [topUpTarget, setTopUpTarget] = useState<Player | null>(null);
  const [topUpAmount, setTopUpAmount] = useState("");
  const [editTarget, setEditTarget] = useState<Player | null>(null);
  const [editName, setEditName] = useState("");
  const [editUsername, setEditUsername] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editImage, setEditImage] = useState("");
  const [summaryView, setSummaryView] = useState<
    "all" | "vip" | "wallet" | "debt" | null
  >(null);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [phone, setPhone] = useState("");
  const [initialDeposit, setInitialDeposit] = useState("");
  const [image, setImage] = useState("");
  const [settingsDraft, setSettingsDraft] = useState<VipSettings>(vipSettings);

  async function loadPlayers(showLoading = false) {
    try {
      if (showLoading) setLoading(true);
      setError("");
      const [playerRows, vipOverview] = await Promise.all([
        api.getPlayers(),
        api.getVipOverview(),
      ]);
      setPlayers(playerRows);
      setVipRows(vipOverview.players || []);
      setVipSettings(vipOverview.settings);
      setSettingsDraft(vipOverview.settings);
    } catch (loadError) {
      console.error(loadError);
      setError("Unable to load players and VIP data");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPlayers(true);
  }, []);

  function chooseImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 2 * 1024 * 1024) {
      setError("Choose a valid image up to 2MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setImage(String(reader.result || ""));
    reader.readAsDataURL(file);
  }

  function chooseEditImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 2 * 1024 * 1024) {
      setError("Choose a valid image up to 2MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setEditImage(String(reader.result || ""));
    reader.readAsDataURL(file);
  }

  function openEditPlayer(player: Player) {
    setError("");
    setEditTarget(player);
    setEditName(player.name);
    setEditUsername(player.username);
    setEditPhone(player.phone || "");
    setEditImage(player.image || "");
  }

  async function submitPlayerEdit(event: FormEvent) {
    event.preventDefault();
    if (!editTarget) return;
    if (!editName.trim() || !editUsername.trim()) {
      setError("Name and username are required");
      return;
    }
    try {
      setSaving(true);
      await api.updatePlayer({
        playerId: editTarget.id,
        name: editName.trim(),
        username: editUsername.trim().replace(/^@/, ""),
        phone: editPhone.trim(),
        image: editImage || null,
      });
      setEditTarget(null);
      await loadPlayers();
    } catch (actionError: unknown) {
      console.error(actionError);
      const message = actionError instanceof Error ? actionError.message : String(actionError || "");
      setError(
        message.includes("Username already exists")
          ? "Username is already used"
          : "Unable to save player changes",
      );
    } finally {
      setSaving(false);
    }
  }

  async function addPlayer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || !username.trim()) {
      setError("Name and username are required");
      return;
    }
    try {
      setSaving(true);
      await api.addPlayer({
        name: name.trim(),
        username: username.trim().replace(/^@/, ""),
        phone: phone.trim(),
        initialDeposit: Number(initialDeposit || 0),
        image,
      });
      setName("");
      setUsername("");
      setPhone("");
      setInitialDeposit("");
      setImage("");
      await loadPlayers();
    } catch (saveError) {
      console.error(saveError);
      setError("Could not add player or username already exists");
    } finally {
      setSaving(false);
    }
  }

  function topUp(player: Player) {
    setError("");
    setTopUpTarget(player);
    setTopUpAmount("");
  }

  async function submitTopUp(event: FormEvent) {
    event.preventDefault();
    if (!topUpTarget) return;
    const amount = parseMoneyInput(topUpAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Enter a valid amount");
      return;
    }
    try {
      setSaving(true);
      await api.topUpPlayer({
        playerId: topUpTarget.id,
        amount,
        note: "Wallet top-up from Players page",
      });
      setTopUpTarget(null);
      setTopUpAmount("");
      window.alert(`Wallet topped up with ${amount.toFixed(2)} DA`);
      await loadPlayers();
    } catch (actionError: unknown) {
      console.error(actionError);
      if (handleUnauthorized(actionError)) return;
      const message = actionError instanceof Error ? actionError.message : String(actionError || "");
      setError(
        message.includes("SHIFT_REQUIRED")
          ? "Open a shift before topping up a player wallet"
          : "Unable to top up wallet",
      );
    } finally {
      setSaving(false);
    }
  }

  async function deletePlayer(player: Player) {
    if (
      !(await window.noxusConfirm(
        `Delete ${player.name}? Old sessions, sales, wallet balance, and debt will not block this. The player will be removed from the list, and history stays in reports.`,
      ))
    ) {
      return;
    }
    try {
      setSaving(true);
      await api.deletePlayer(player.id);
      await loadPlayers();
    } catch (actionError) {
      console.error(actionError);
      setError(
        actionError instanceof Error
          ? actionError.message
          : "Unable to delete player",
      );
    } finally {
      setSaving(false);
    }
  }

  async function toggleManualVip(player: Player, vip: VipRow | undefined) {
    try {
      setSaving(true);
      await api.setManualVip({ playerId: player.id, enabled: !vip?.manualVip });
      await loadPlayers();
    } catch (actionError) {
      console.error(actionError);
      setError("Unable to update manual VIP");
    } finally {
      setSaving(false);
    }
  }

  async function saveVipSettings(event: FormEvent) {
    event.preventDefault();
    const next = {
      spendPerPoint: Number(settingsDraft.spendPerPoint),
      roundPoints: Number(settingsDraft.roundPoints),
      autoVipThreshold: Number(settingsDraft.autoVipThreshold),
    };
    if (
      !Number.isFinite(next.spendPerPoint) ||
      next.spendPerPoint <= 0 ||
      !Number.isFinite(next.roundPoints) ||
      next.roundPoints < 0 ||
      !Number.isFinite(next.autoVipThreshold) ||
      next.autoVipThreshold < 0
    ) {
      setError("Invalid VIP settings");
      return;
    }
    try {
      setSaving(true);
      await api.updateVipSettings(next);
      await loadPlayers();
    } catch (actionError) {
      console.error(actionError);
      setError("Unable to save VIP settings");
    } finally {
      setSaving(false);
    }
  }

  const vipMap = useMemo(
    () => new Map(vipRows.map((row) => [row.playerId, row])),
    [vipRows],
  );

  const filteredPlayers = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return players;
    return players.filter(
      (player) =>
        player.name.toLowerCase().includes(query) ||
        player.username.toLowerCase().includes(query) ||
        player.phone?.toLowerCase().includes(query),
    );
  }, [players, search]);

  const totalWallet = players.reduce(
    (total, player) => total + Number(player.walletBalance || 0),
    0,
  );
  const totalDebt = players.reduce(
    (total, player) => total + Number(player.debtBalance || 0),
    0,
  );
  const vipCount = vipRows.filter((row) => row.isVip).length;

  const summaryPlayers = useMemo(() => {
    if (summaryView === "vip") {
      const vipIds = new Set(
        vipRows.filter((row) => row.isVip).map((row) => row.playerId),
      );
      return players.filter((player) => vipIds.has(player.id));
    }
    if (summaryView === "wallet") {
      return players.filter((player) => Number(player.walletBalance || 0) > 0);
    }
    if (summaryView === "debt") {
      return players.filter((player) => Number(player.debtBalance || 0) > 0);
    }
    return players;
  }, [players, summaryView, vipRows]);

  const summaryTitle =
    summaryView === "vip"
      ? "VIP members"
      : summaryView === "wallet"
        ? "Wallet balances"
        : summaryView === "debt"
          ? "Player debts"
          : "All players";

  function initials(value: string) {
    return value
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase();
  }

  return (
    <div className="space-y-6" dir={dir} >
      <style>{`
        .player-card-grid{grid-template-columns:repeat(auto-fill,minmax(250px,1fr))!important}
        .player-card{position:relative;min-height:500px!important;border:4px solid #ff174d!important;border-radius:13px!important;background:#09090b!important;color:#f4f7fa!important;box-shadow:none!important;isolation:isolate}.player-full-photo{position:absolute;inset:0;z-index:0;width:100%;height:100%;object-fit:cover;opacity:.88}.player-card.has-photo:after{content:"";position:absolute;inset:0;z-index:1;background:linear-gradient(180deg,rgba(6,7,12,.2) 0%,rgba(6,7,12,.48) 42%,rgba(6,7,12,.96) 100%)}.player-card.has-photo .player-card-body{position:relative;z-index:2;min-height:492px;display:flex;flex-direction:column;justify-content:flex-end}.player-card.has-photo .player-card-avatar{display:none!important}.player-card.has-photo .player-card-profile{justify-content:flex-start!important}
        .player-card.regular{border-color:#ff174d!important}.player-card.vip{border-color:#ffd166!important}.player-card-banner{display:none!important}.player-card-body{padding:14px!important}.player-card-profile{margin:0 0 12px!important;flex-direction:row-reverse!important;align-items:flex-start!important}.player-card-avatar{width:140px!important;height:140px!important;flex:none!important;border:1px solid #ff174d!important;border-radius:16px!important;background:#09090b!important;color:#ff174d!important}.player-card.vip .player-card-avatar{border-color:#ffd166!important;color:#ffd166!important}.player-status{margin-top:6px;border:1px solid #ff174d!important;background:transparent!important;color:#ff174d!important}.player-card.vip .player-status{border-color:#ffd166!important;color:#ffd166!important}.player-card h3{font-size:19px!important}.player-card .text-violet-300{color:#9ba7b3!important}.player-wallet,.player-debt{border:1px solid rgba(255,255,255,.14)!important;background:rgba(8,10,18,.16)!important;box-shadow:0 2px 10px rgba(0,0,0,.12)!important}.player-wallet p:last-child{color:#16d878!important}.player-debt p:last-child{color:#ff174d!important}.player-card .bg-white\/\[0\.04\]{border:1px solid #303034!important;background:#151518!important}.player-card .text-amber-300{color:#ffd166!important}.player-card-actions{grid-template-columns:repeat(3,minmax(0,1fr))!important}.player-card-actions button{border:1px solid #343438!important;background:#17171a!important;color:#f4f7fa!important}.player-card-actions button:last-child{border-color:#ff174d!important;color:#ff174d!important}.player-card>div:last-child>button{border:1px solid #ff174d!important;background:#17171a!important;color:#ff174d!important}@media(max-width:640px){.player-card-grid{grid-template-columns:1fr!important}.player-card{min-height:auto!important}}
      `}</style>
      <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between" >
        <div>
          <p className="mb-2 text-sm text-violet-300" >
            {"Players & VIP"}
          </p>
          <h1 className="text-3xl font-semibold" >
            {"Players & VIP"}
          </h1>
          <p className="mt-2 text-sm text-white/45" >
            Automatic VIP based on purchases and rounds, or manual until you remove it
          </p>
        </div>
        <button className="flex h-11 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-4 text-sm"
          type="button"
          onClick={() => void loadPlayers(true)}
          
        >
          <RefreshCw className={loading ? "animate-spin" : ""} size={17}  />{" "}
          Refresh
        </button>
      </section>

      {error && (
        <div className="rounded-lg border border-rose-400/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-200" >
          {error}
        </div>
      )}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" >
        <button className="rounded-xl border border-white/[0.08] bg-[#0c101d] p-5 text-right transition hover:border-violet-400/30 hover:bg-violet-500/[0.06]"
          type="button"
          onClick={() => setSummaryView("all")}
          
        >
          <Users className="text-violet-300"  />
          <p className="mt-4 text-2xl font-semibold" >{players.length}</p>
          <p className="text-xs text-white/35" >
            {"Total players"}
          </p>
        </button>
        <button className="rounded-xl border border-amber-400/20 bg-amber-500/[0.06] p-5 text-right transition hover:border-amber-300/50 hover:bg-amber-500/[0.1]"
          type="button"
          onClick={() => setSummaryView("vip")}
          
        >
          <Crown className="text-amber-300"  />
          <p className="mt-4 text-2xl font-semibold" >{vipCount}</p>
          <p className="text-xs text-white/35" >
            {"VIP members"}
          </p>
        </button>
        <button className="rounded-xl border border-white/[0.08] bg-[#0c101d] p-5 text-right transition hover:border-emerald-400/30 hover:bg-emerald-500/[0.06]"
          type="button"
          onClick={() => setSummaryView("wallet")}
          
        >
          <Wallet className="text-emerald-300"  />
          <p className="mt-4 text-2xl font-semibold" >
            {totalWallet.toFixed(2)} DA
          </p>
          <p className="text-xs text-white/35" >
            {"Wallet funds"}
          </p>
        </button>
        <button className="rounded-xl border border-white/[0.08] bg-[#0c101d] p-5 text-right transition hover:border-rose-400/30 hover:bg-rose-500/[0.06]"
          type="button"
          onClick={() => setSummaryView("debt")}
          
        >
          <CircleDollarSign className="text-rose-300"  />
          <p className="mt-4 text-2xl font-semibold" >
            {totalDebt.toFixed(2)} DA
          </p>
          <p className="text-xs text-white/35" >
            {"Total debts"}
          </p>
        </button>
      </section>

      <section className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]" >
        <article className="rounded-xl border border-white/[0.08] bg-[#0c101d]" >
          <div className="flex flex-col gap-4 border-b border-white/[0.08] p-5 sm:flex-row sm:items-center sm:justify-between" >
            <div>
              <h2 className="font-semibold" >
                {tr(
                  "Player community",
                  "Player community",
                  "CommunautÃ© des joueurs",
                )}
              </h2>
              <p className="mt-1 text-xs text-white/30" >
                {tr(
                  "Player community",
                  "Player community",
                  "CommunautÃ© des joueurs",
                )}
              </p>
            </div>
            <div className="flex h-10 items-center gap-2 rounded-lg border border-white/10 bg-[#080b16] px-3" >
              <Search className="text-white/30" size={16}  />
              <input className="bg-transparent text-sm outline-none"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={tr(
                  "Search players",
                  "Search player",
                  "Rechercher des joueurs",
                )}
                
              />
            </div>
          </div>
          <div className="player-card-grid grid gap-4 p-5 md:grid-cols-2 2xl:grid-cols-3" >
            {loading && <p className="text-white/35" >Loading...</p>}
            {!loading &&
              filteredPlayers.map((player) => {
                const vip = vipMap.get(player.id);
                return (
                  <article className={`player-card overflow-hidden rounded-xl border bg-[#090d18] ${vip?.isVip ? "vip" : "regular"} ${player.image ? "has-photo" : ""}`}
                    key={player.id}
                    
                  >
                    {player.image && <img className="player-full-photo"  src={player.image} alt="" />}
                    
                    <div className="player-card-body px-4 pb-4" >
                      <div className="player-card-profile -mt-7 mb-3 flex items-center justify-between" >
                        <div className="player-card-avatar flex h-14 w-14 items-center justify-center overflow-hidden rounded-xl border-4 border-[#090d18] bg-violet-600 font-bold" >
                          {player.image ? (
                            <img className="h-full w-full object-cover"
                              src={player.image}
                              alt={player.name}
                              
                            />
                          ) : (
                            initials(player.name)
                          )}
                        </div>
                        <span className="player-status flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold" >
                          {vip?.isVip ? <><Crown size={13} /> VIP</> : "REGULAR"}
                        </span>
                      </div>
                      <h3 className="truncate font-semibold" >{player.name}</h3>
                      <p className="mt-1 text-xs text-violet-300" dir="ltr" >
                        @{player.username}
                      </p>
                      <div className="my-3 grid grid-cols-2 gap-2 text-xs" >
                        <div className="player-wallet rounded-lg bg-emerald-500/[0.07] p-2" >
                          <p className="text-white/35" >Wallet</p>
                          <p className="mt-1 text-emerald-300" >
                            {Number(player.walletBalance).toFixed(2)} DA
                          </p>
                        </div>
                        <div className="player-debt rounded-lg bg-rose-500/[0.07] p-2" >
                          <p className="text-white/35" >Debt</p>
                          <p className="mt-1 text-rose-300" >
                            {Number(player.debtBalance).toFixed(2)} DA
                          </p>
                        </div>
                      </div>
                      <div className="rounded-lg bg-white/[0.04] p-3 text-xs" >
                        <div className="flex justify-between" >
                          <span className="text-white/35" >VIP points</span>
                          <span className="text-amber-300" >
                            {vip?.points || 0}
                          </span>
                        </div>
                        <div className="mt-2 flex justify-between" >
                          <span className="text-white/35" >Purchases</span>
                          <span>
                            {Number(vip?.storeSpent || 0).toFixed(2)} DA
                          </span>
                        </div>
                        <div className="mt-2 flex justify-between" >
                          <span className="text-white/35" >Rounds</span>
                          <span>{vip?.roundsPlayed || 0}</span>
                        </div>
                      </div>
                      <div className="player-card-actions mt-3 grid grid-cols-3 gap-2" >
                        <button className="flex h-9 items-center justify-center gap-1 rounded-lg bg-violet-500/15 text-xs text-violet-200"
                          type="button"
                          onClick={() => openEditPlayer(player)}
                          
                        >
                          <Pencil size={14} /> Edit
                        </button>
                        <button className="flex h-9 items-center justify-center gap-1 rounded-lg bg-emerald-500/15 text-xs text-emerald-300"
                          type="button"
                          onClick={() => void topUp(player)}
                          
                        >
                          <PlusCircle size={14} /> Top up
                        </button>
                        <button className={`flex h-9 items-center justify-center gap-1 rounded-lg text-xs ${vip?.manualVip ? "bg-rose-500/15 text-rose-300" : "bg-amber-500/15 text-amber-300"}`}
                          type="button"
                          onClick={() => void toggleManualVip(player, vip)}
                          
                        >
                          <Crown size={14} />{" "}
                          {vip?.manualVip ? "Remove manual VIP" : "Add VIP"}
                        </button>
                      </div>
                      <button className="mt-2 flex h-9 w-full items-center justify-center gap-1 rounded-lg bg-white/[0.04] text-xs text-white/35"
                        type="button"
                        onClick={() => void deletePlayer(player)}
                        
                      >
                        <Trash2 size={14} /> Delete player
                      </button>
                    </div>
                  </article>
                );
              })}
          </div>
        </article>

        <aside className="space-y-5" >
          <form className="rounded-xl border border-violet-400/15 bg-[#0c101d] p-5"
            onSubmit={addPlayer}
            
          >
            <h2 className="mb-4 flex items-center gap-2 font-semibold" >
              <UserPlus size={18} /> New player
            </h2>
            <div className="space-y-3" >
              <input className={fieldClass}
                
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={"Full name"}
              />
              <input className={fieldClass}
                dir="ltr"
                
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder={tr(
                  "Username",
                  "Username",
                  "Nom d'utilisateur",
                )}
              />
              <input className={fieldClass}
                dir="ltr"
                
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder={"Phone"}
              />
              <input className={fieldClass}
                dir="ltr"
                type="number"
                min="0"
                step="0.01"
                
                value={initialDeposit}
                onChange={(event) => setInitialDeposit(event.target.value)}
                placeholder={tr(
                  "Opening balance",
                  "Initial balance",
                  "Solde initial",
                )}
              />
              <label className="flex h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-white/15 text-xs text-white/45" >
                <Camera size={16} />{" "}
                {image ? "Image selected" : "Optional image"}
                <input className="hidden"
                  type="file"
                  accept="image/*"
                  onChange={chooseImage}
                  
                />
              </label>
              <button className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 text-sm disabled:opacity-40"
                type="submit"
                disabled={saving}
                
              >
                <UserPlus size={17} /> Add player
              </button>
            </div>
          </form>

          <form className="rounded-xl border border-amber-400/20 bg-amber-500/[0.05] p-5"
            onSubmit={saveVipSettings}
            
          >
            <h2 className="flex items-center gap-2 font-semibold text-amber-200" >
              <Crown size={18} /> VIP settings
            </h2>
            <p className="mt-2 text-xs leading-5 text-white/40" >
              Default: every 100 DA in store purchases = 1 point, and every round = 10 points.
            </p>
            <div className="mt-4 space-y-3" >
              <label className="block text-xs text-white/45" >
                DA per point
                <input className={`${fieldClass} mt-1`}
                  dir="ltr"
                  type="number"
                  min="1"
                  
                  value={settingsDraft.spendPerPoint}
                  onChange={(event) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      spendPerPoint: Number(event.target.value),
                    })
                  }
                />
              </label>
              <label className="block text-xs text-white/45" >
                Points per round
                <input className={`${fieldClass} mt-1`}
                  dir="ltr"
                  type="number"
                  min="0"
                  
                  value={settingsDraft.roundPoints}
                  onChange={(event) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      roundPoints: Number(event.target.value),
                    })
                  }
                />
              </label>
              <label className="block text-xs text-white/45" >
                VIP threshold points
                <input className={`${fieldClass} mt-1`}
                  dir="ltr"
                  type="number"
                  min="0"
                  
                  value={settingsDraft.autoVipThreshold}
                  onChange={(event) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      autoVipThreshold: Number(event.target.value),
                    })
                  }
                />
              </label>
              <button className="h-11 w-full rounded-lg bg-amber-500 font-semibold text-black disabled:opacity-40"
                type="submit"
                disabled={saving}
                
              >
                Save VIP settings
              </button>
            </div>
          </form>
        </aside>
      </section>

      {editTarget &&
        createPortal(
          <div className="noxus-modal-backdrop"
            
            data-noxus-modal-layer="" onClick={() => !saving && setEditTarget(null)}
          >
            <form className="w-full max-w-lg rounded-xl border border-violet-400/25 bg-[#0c101d] p-5 shadow-2xl"
              onSubmit={submitPlayerEdit}
              onClick={(event) => event.stopPropagation()}
              
            >
              <div className="flex items-center justify-between gap-3" >
                <div>
                  <h2 className="flex items-center gap-2 text-lg font-semibold" >
                    <Pencil className="text-violet-300" size={19}  /> Edit
                    Player information
                  </h2>
                  <p className="mt-1 text-xs text-white/40" >
                    You can edit personal information only. Balances and debts remain recorded
                    financially.
                  </p>
                </div>
                <button className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/[0.06] text-white/55 hover:bg-white/[0.1]"
                  type="button"
                  disabled={saving}
                  onClick={() => setEditTarget(null)}
                  
                  aria-label="Close"
                >
                  <X size={17} />
                </button>
              </div>

              <div className="mt-5 space-y-3" >
                <label className="block text-xs text-white/45" >
                  Full name
                  <input className={`${fieldClass} mt-1`}
                    autoFocus
                    
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                  />
                </label>
                <label className="block text-xs text-white/45" >
                  Username
                  <input className={`${fieldClass} mt-1`}
                    dir="ltr"
                    
                    value={editUsername}
                    onChange={(event) => setEditUsername(event.target.value)}
                  />
                </label>
                <label className="block text-xs text-white/45" >
                  Phone number
                  <input className={`${fieldClass} mt-1`}
                    dir="ltr"
                    
                    value={editPhone}
                    onChange={(event) => setEditPhone(event.target.value)}
                  />
                </label>
                <div className="rounded-lg border border-white/[0.08] bg-white/[0.03] p-3" >
                  <div className="flex items-center gap-3" >
                    <div className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-lg bg-violet-500/20 text-xs font-semibold" >
                      {editImage ? (
                        <img className="h-full w-full object-cover"
                          src={editImage}
                          alt=""
                          
                        />
                      ) : (
                        initials(editName || editTarget.name)
                      )}
                    </div>
                    <div className="min-w-0 flex-1" >
                      <p className="text-xs text-white/55" >Player image</p>
                      <p className="mt-1 text-[11px] text-white/30" >
                        Optional image, maximum 2MB
                      </p>
                    </div>
                    <label className="cursor-pointer rounded-lg bg-white/[0.07] px-3 py-2 text-xs text-white/70 hover:bg-white/[0.12]" >
                      Change image
                      <input className="hidden"
                        type="file"
                        accept="image/*"
                        onChange={chooseEditImage}
                        
                      />
                    </label>
                    {editImage && (
                      <button className="text-xs text-rose-300 hover:text-rose-200"
                        type="button"
                        onClick={() => setEditImage("")}
                        
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-3" >
                <button className="h-11 rounded-lg border border-white/10 bg-white/[0.04] text-sm disabled:opacity-40"
                  type="button"
                  disabled={saving}
                  onClick={() => setEditTarget(null)}
                  
                >
                  Cancel
                </button>
                <button className="h-11 rounded-lg bg-violet-600 text-sm font-medium disabled:opacity-40"
                  type="submit"
                  disabled={saving}
                  
                >
                  {saving ? "Saving..." : "Save changes"}
                </button>
              </div>
            </form>
          </div>,
          document.body,
        )}

      {topUpTarget && (
        <ModalPortal>
        <div className="noxus-modal-backdrop"
          
          data-noxus-modal-layer="" onClick={() => !saving && setTopUpTarget(null)}
        >
          <form className="w-full max-w-md rounded-xl border border-emerald-400/20 bg-[#0c101d] p-5 shadow-2xl"
            onSubmit={submitTopUp}
            onClick={(event) => event.stopPropagation()}
            
          >
            <h2 className="flex items-center gap-2 text-lg font-semibold" >
              <Wallet className="text-emerald-300" size={19}  /> Top up player wallet
            </h2>
            <p className="mt-2 text-sm text-white/45" >
              {topUpTarget.name} - Current balance{" "}
              {Number(topUpTarget.walletBalance || 0).toFixed(2)} DA
            </p>
            <label className="mt-5 block text-xs text-white/45" >
              Top-up amount
              <input className={`${fieldClass} mt-2`}
                autoFocus
                dir="ltr"
                value={topUpAmount}
                onChange={(event) => setTopUpAmount(event.target.value)}
                
                placeholder="0.00"
              />
            </label>
            <div className="mt-5 grid grid-cols-2 gap-3" >
              <button className="h-11 rounded-lg border border-white/10 bg-white/[0.04] text-sm disabled:opacity-40"
                type="button"
                disabled={saving}
                onClick={() => setTopUpTarget(null)}
                
              >
                Cancel
              </button>
              <button className="h-11 rounded-lg bg-emerald-600 text-sm font-medium disabled:opacity-40"
                type="submit"
                disabled={saving}
                
              >
                {saving ? "Topping up..." : "Confirm top-up"}
              </button>
            </div>
          </form>
        </div>
        </ModalPortal>
      )}

      {summaryView &&
        createPortal(
          <div className="noxus-modal-backdrop"
            
            data-noxus-modal-layer="" onClick={() => setSummaryView(null)}
          >
            <div className="max-h-[82vh] w-full max-w-3xl overflow-hidden rounded-xl border border-white/10 bg-[#0c101d] shadow-2xl"
              
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-white/10 p-5" >
                <div>
                  <h2 className="text-lg font-semibold" >{summaryTitle}</h2>
                  <p className="mt-1 text-xs text-white/35" >
                    {summaryPlayers.length} players
                  </p>
                </div>
                <button className="rounded-lg bg-white/[0.06] px-3 py-2 text-sm text-white/70 hover:bg-white/[0.1]"
                  type="button"
                  onClick={() => setSummaryView(null)}
                  
                >
                  Close
                </button>
              </div>
              <div className="max-h-[65vh] overflow-y-auto p-4" >
                {summaryPlayers.length === 0 ? (
                  <div className="py-12 text-center text-sm text-white/35" >
                    No players found
                  </div>
                ) : (
                  <div className="space-y-2" >
                    {summaryPlayers.map((player) => {
                      const vip = vipMap.get(player.id);
                      return (
                        <div className="grid gap-3 rounded-lg border border-white/[0.07] bg-[#080b16] p-3 sm:grid-cols-[1fr_auto_auto] sm:items-center"
                          key={player.id}
                          
                        >
                          <div className="min-w-0" >
                            <p className="truncate text-sm font-semibold" >
                              {player.name}
                            </p>
                            <p className="mt-1 text-xs text-violet-300"
                              dir="ltr"
                              
                            >
                              @{player.username}
                            </p>
                            {player.phone && (
                              <p className="mt-1 text-xs text-white/30"
                                dir="ltr"
                                
                              >
                                {player.phone}
                              </p>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-xs sm:w-56" >
                            <div className="rounded-lg bg-emerald-500/[0.07] p-2" >
                              <p className="text-white/35" >
                                {"Wallet"}
                              </p>
                              <p className="text-emerald-300" >
                                {Number(player.walletBalance || 0).toFixed(2)}{" "}
                                DA
                              </p>
                            </div>
                            <div className="rounded-lg bg-rose-500/[0.07] p-2" >
                              <p className="text-white/35" >
                                {"Debt"}
                              </p>
                              <p className="text-rose-300" >
                                {Number(player.debtBalance || 0).toFixed(2)} DA
                              </p>
                            </div>
                          </div>
                          <div className="text-left text-xs sm:w-32" >
                            {vip?.isVip ? (
                              <span className="rounded-lg bg-amber-500/15 px-2 py-1 text-amber-300" >
                                VIP
                              </span>
                            ) : (
                              <span className="text-white/25" >
                                {"Regular"}
                              </span>
                            )}
                            <p className="mt-2 text-white/35" >
                              Points: {vip?.points || 0}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}</div>
  );
}


