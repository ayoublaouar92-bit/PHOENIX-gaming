import { FormEvent, useEffect, useMemo, useState } from "react";
import { sortDevices } from "../lib/utils";
import ModalPortal from "../components/ModalPortal";
import {
  AlertTriangle,
  ArrowLeftRight,
  Banknote,
  Clock3,
  CreditCard,
  ListOrdered,
  Minus,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  ShoppingBag,
  Trash2,
  Trophy,
  UserRound,
  Users,
} from "lucide-react";
import { useLanguage } from "../lib/i18n";

const fieldClass =
  "h-11 w-full rounded-lg border border-white/10 bg-[#1C1C1C] px-4 text-sm text-white outline-none placeholder:text-white/25 focus:border-amber-400/60";

type Device = {
  id: number;
  name: string;
  type: string;
  price: string;
  status: "Available" | "Busy";
};
type Player = {
  id: number;
  name: string;
  username: string;
  walletBalance: number;
  debtBalance: number;
  image?: string | null;
};
type Session = {
  id: number;
  deviceId: number;
  playerId: number | null;
  customerName: string;
  guestPhone?: string | null;
  guestNotes?: string | null;
  startTime: string;
  deviceName: string;
  hourlyPrice: string;
  sessionType: "timed" | "round";
  fixedPrice: number;
  roundGroupId?: number | null;
  plannedMinutes?: number | null;
  plannedBudget?: number | null;
  pausedAt?: string | null;
  pausedMinutes?: number;
  accruedCharge?: number | null;
  billedElapsedSeconds?: number | null;
  gameRounds?: number | null;
  deviceType?: string | null;
  playerImage?: string | null;
};
type RoundGroup = {
  id: number;
  title: string;
  fixedPrice: number;
  activeCount: number;
};
type SessionReceipt = {
  sessionId: number;
  deviceName: string;
  customerName: string;
  startTime: string;
  endTime: string;
  minutes: number;
  total: string;
  currency: string;
  paymentMethod: string;
  walletPaid: string;
  debtAdded: string;
  cashPaid: string;
  hourlyRate: number;
  isVip: boolean;
  discountPercent: number;
  gameRounds?: number | null;
  roundUnit?: number | null;
};
type WaitingPlayer = {
  id: number;
  playerId: number;
  playerName: string;
  playerUsername: string;
  queueOrder: number;
};
type Participant = {
  groupId: number;
  playerId: number;
  playerName: string;
  playerUsername: string;
  deviceId: number;
  deviceName: string;
};

const FIXED_HOURLY_RATE = 100;
const FIXED_ROUND_PRICE = 100;
const PS4_ROUND_PRICE = 50;
const PS5_ROUND_PRICE = 100;

function isPlayStationDevice(type?: string | null, name?: string | null) {
  return /playstation|ps\s*[0-9]/i.test(`${type || ""} ${name || ""}`);
}

function consoleRoundUnitPrice(type?: string | null, name?: string | null) {
  const text = `${type || ""} ${name || ""}`;
  if (/ps\s*4|playstation\s*4/i.test(text)) return PS4_ROUND_PRICE;
  if (/ps\s*5|playstation\s*5/i.test(text)) return PS5_ROUND_PRICE;
  return PS5_ROUND_PRICE;
}

function debtLimitMessage(error: unknown) {
  const text = String((error as { message?: string })?.message || error || "");
  const marker = "DEBT_LIMIT_EXCEEDED:";
  const index = text.indexOf(marker);
  if (index < 0) return null;
  try {
    const payload = JSON.parse(text.slice(index + marker.length)) as {
      name?: string;
      debt?: number;
      limit?: number;
    };
    return `${payload.name || "This customer"} already owes ${Number(payload.debt || 0).toFixed(2)} DA. The limit is ${Number(payload.limit || 0).toFixed(2)} DA. Start anyway?`;
  } catch {
    return "This customer is over the debt limit. Start anyway?";
  }
}

function formatClock(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function money(value: string | number, currency = "DA") {
  return `${Number(value || 0).toFixed(2)} ${currency}`;
}

function printSessionReceipt(receipt: SessionReceipt) {
  const popup = window.open("", "noxus-receipt", "width=420,height=640");
  if (!popup) return;
  popup.document.write(`<!doctype html><html><head><title>Noxus Arena receipt</title><style>
      body{font-family:Segoe UI,Arial,sans-serif;background:#111;color:#fff;margin:0;padding:24px}
      h1{font-size:18px;margin:0 0 4px} p{margin:6px 0;color:#bbb;font-size:13px}
      .row{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid #333}
      .total{font-size:20px;font-weight:800;color:#16d878;margin-top:14px}
    </style></head><body>
    <h1>Noxus Arena</h1>
    <p>Session #${receipt.sessionId}</p>
    <div class="row"><span>Customer</span><b>${receipt.customerName}</b></div>
    <div class="row"><span>Device</span><b>${receipt.deviceName}</b></div>
    <div class="row"><span>Start</span><b>${formatClock(receipt.startTime)}</b></div>
    <div class="row"><span>End</span><b>${formatClock(receipt.endTime)}</b></div>
    <div class="row"><span>Duration</span><b>${receipt.minutes} min</b></div>
    ${receipt.gameRounds ? `<div class="row"><span>Rounds</span><b>${receipt.gameRounds} × ${receipt.roundUnit} DA</b></div>` : ""}
    <div class="row"><span>Payment</span><b>${receipt.paymentMethod}</b></div>
    <div class="row"><span>Cash</span><b>${money(receipt.cashPaid, receipt.currency)}</b></div>
    <div class="row"><span>Wallet</span><b>${money(receipt.walletPaid, receipt.currency)}</b></div>
    <div class="row"><span>Debt</span><b>${money(receipt.debtAdded, receipt.currency)}</b></div>
    <div class="total">${money(receipt.total, receipt.currency)}</div>
    </body></html>`);
  popup.document.close();
  popup.focus();
  popup.print();
}

export default function Sessions() {
  const { dir } = useLanguage();
  const tr = (en: string) => en;
  const api = window.api;
  const [devices, setDevices] = useState<Device[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [groups, setGroups] = useState<RoundGroup[]>([]);
  const [waiting, setWaiting] = useState<WaitingPlayer[]>([]);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [, setTick] = useState(Date.now());

  const [groupSearch, setGroupSearch] = useState("");
  const [selectedPlayers, setSelectedPlayers] = useState<number[]>([]);
  const groupPrice = String(FIXED_ROUND_PRICE);
  const [groupTitle, setGroupTitle] = useState("CS Round");

  const [waitingSearch, setWaitingSearch] = useState("");
  const [showWaitingPicker, setShowWaitingPicker] = useState(false);
  const [endingGroup, setEndingGroup] = useState<RoundGroup | null>(null);
  const [winnerIds, setWinnerIds] = useState<number[]>([]);

  const [singleDevice, setSingleDevice] = useState("");
  const [singlePlayer, setSinglePlayer] = useState("");
  const [singlePlayerText, setSinglePlayerText] = useState("");
  const [singleCustomerType, setSingleCustomerType] = useState<"player" | "guest">("player");
  const [singleGuestName, setSingleGuestName] = useState("");
  const [singleGuestPhone, setSingleGuestPhone] = useState("");
  const [singleGuestNotes, setSingleGuestNotes] = useState("");
  const [singleKind, setSingleKind] = useState<"timed" | "round">("timed");
  const [singleLimitMode, setSingleLimitMode] = useState<"time" | "budget">("time");
  const [singleDurationMinutes, setSingleDurationMinutes] = useState("");
  const [singleBudgetAmount, setSingleBudgetAmount] = useState("");
  const singlePrice = String(FIXED_ROUND_PRICE);
  const [selectedDeviceCard, setSelectedDeviceCard] = useState<Device | null>(null);
  const [movingSession, setMovingSession] = useState<Session | null>(null);
  const [extendingSession, setExtendingSession] = useState<Session | null>(null);
  const [extendMode, setExtendMode] = useState<"time" | "budget">("time");
  const [extendMinutes, setExtendMinutes] = useState("30");
  const [extendBudget, setExtendBudget] = useState("");
  const [sessionReceipt, setSessionReceipt] = useState<SessionReceipt | null>(null);

  async function loadData(showLoading = false) {
    try {
      if (showLoading) setLoading(true);
      setError("");
      const [deviceRows, playerRows, sessionRows, roundState] =
        await Promise.all([
          api.getDevices(),
          api.getPlayers(),
          api.getActiveSessions(),
          api.getRoundState(),
        ]);
      setDevices(sortDevices(deviceRows || []));
      setPlayers(playerRows);
      setSessions(sessionRows);
      setGroups(roundState.groups || []);
      setWaiting(roundState.waitingList || []);
      setParticipants(roundState.participants || []);
    } catch (loadError) {
      console.error(loadError);
      setError("Could not load sessions data");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData(true);
    const clock = window.setInterval(() => setTick(Date.now()), 1000);
    const refresh = window.setInterval(() => void loadData(), 5000);
    return () => {
      window.clearInterval(clock);
      window.clearInterval(refresh);
    };
  }, []);

  const availableDevices = useMemo(
    () => devices.filter((device) => device.status === "Available"),
    [devices],
  );
  const groupResults = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    return q
      ? players.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.username.toLowerCase().includes(q),
        )
      : players;
  }, [players, groupSearch]);
  const waitingResults = useMemo(() => {
    const q = waitingSearch.trim().toLowerCase();
    if (!q) return [];
    const waitingIds = new Set(waiting.map((item) => item.playerId));
    return players
      .filter(
        (p) =>
          !waitingIds.has(p.id) &&
          (p.name.toLowerCase().includes(q) ||
            p.username.toLowerCase().includes(q)),
      )
      .slice(0, 12);
  }, [players, waiting, waitingSearch]);

  function minutes(start: string) {
    return Math.max(
      1,
      Math.ceil((Date.now() - new Date(start).getTime()) / 60000),
    );
  }
  function elapsedSeconds(session: Session) {
    let pausedSeconds = Math.max(0, Number(session.pausedMinutes || 0)) * 60;
    if (session.pausedAt) {
      pausedSeconds += Math.max(
        0,
        (Date.now() - new Date(session.pausedAt).getTime()) / 1000,
      );
    }
    return Math.max(
      0,
      (Date.now() - new Date(session.startTime).getTime()) / 1000 - pausedSeconds,
    );
  }
  function remainingLabel(session: Session) {
    const planned = Math.floor(Number(session.plannedMinutes || 0));
    if (!Number.isFinite(planned) || planned <= 0) return null;
    const remaining = Math.max(0, Math.ceil(planned * 60 - elapsedSeconds(session)));
    const mm = String(Math.floor(remaining / 60)).padStart(2, "0");
    const ss = String(remaining % 60).padStart(2, "0");
    return `${mm}:${ss}`;
  }
  function price(session: Session) {
    const device = devices.find((row) => row.id === session.deviceId);
    const type = session.deviceType || device?.type || "";
    const name = session.deviceName || device?.name || "";
    if (
      isPlayStationDevice(type, name) &&
      session.sessionType === "round"
    ) {
      const rounds = Math.max(0, Math.floor(Number(session.gameRounds || 0)));
      return (rounds * consoleRoundUnitPrice(type, name)).toFixed(2);
    }
    const hourlyRate = Math.max(0, Number(session.hourlyPrice || 0));
    if (session.sessionType === "round") {
      return Number(session.fixedPrice || 0).toFixed(2);
    }
    const billed = Math.max(0, Number(session.billedElapsedSeconds || 0));
    const extraHours = Math.max(0, elapsedSeconds(session) - billed) / 3600;
    const accrued = Math.max(0, Number(session.accruedCharge || 0));
    return (accrued + extraHours * hourlyRate).toFixed(2);
  }

  async function changeGameRounds(session: Session, delta: 1 | -1) {
    try {
      setBusy(true);
      setError("");
      const result = await api.adjustGameRounds({
        sessionId: session.id,
        delta,
      });
      setSessions((current) =>
        current.map((row) =>
          row.id === session.id
            ? { ...row, gameRounds: Number(result.gameRounds || 0) }
            : row,
        ),
      );
    } catch (actionError) {
      console.error(actionError);
      setError("Could not update PlayStation rounds");
    } finally {
      setBusy(false);
    }
  }
  function toggleSelected(id: number) {
    setSelectedPlayers((current) =>
      current.includes(id)
        ? current.filter((value) => value !== id)
        : [...current, id],
    );
  }

  async function startGroup() {
    const fixedPrice = Number(groupPrice);
    if (!selectedPlayers.length)
      return setError("Select at least one player");
    if (!Number.isFinite(fixedPrice) || fixedPrice <= 0)
      return setError("Enter round price per player");
    try {
      setBusy(true);
      setError("");
      const result = await api.startRoundGroup({
        playerIds: selectedPlayers,
        fixedPrice,
        title: groupTitle.trim() || "CS Round",
      });
      window.alert(
        `Round started
Devices: ${result.started.length}
Waiting: ${result.queued.length}`,
      );
      setSelectedPlayers([]);
      setGroupSearch("");
      await loadData();
    } catch (actionError) {
      console.error(actionError);
      const warning = debtLimitMessage(actionError);
      if (warning && (await window.noxusConfirm(warning))) {
        try {
          const result = await api.startRoundGroup({
            playerIds: selectedPlayers,
            fixedPrice,
            title: groupTitle.trim() || "CS Round",
            allowOverLimit: true,
          });
          window.alert(
            `Round started
Devices: ${result.started.length}
Waiting: ${result.queued.length}`,
          );
          setSelectedPlayers([]);
          setGroupSearch("");
          await loadData();
        } catch (retryError) {
          console.error(retryError);
          setError("Could not start group");
        }
      } else if (warning) {
        setError("Round not started — a player is over the debt limit");
      } else {
        setError("Could not start group");
      }
    } finally {
      setBusy(false);
    }
  }

  async function addWaiting(playerId: number) {
    try {
      setBusy(true);
      await api.addWaitingPlayer(playerId);
      setWaitingSearch("");
      setShowWaitingPicker(false);
      await loadData();
    } catch (actionError) {
      console.error(actionError);
      setError("Player is already waiting or has an active session");
    } finally {
      setBusy(false);
    }
  }
  async function removeWaiting(id: number) {
    try {
      setBusy(true);
      await api.removeWaitingPlayer(id);
      await loadData();
    } catch (actionError) {
      console.error(actionError);
      setError("Could not remove player from waiting list");
    } finally {
      setBusy(false);
    }
  }

  function seatWaitingPlayers() {
    if (!waiting.length) return;
    const openSlots = Math.max(0, availableGroupPcs.length - selectedPlayers.length);
    if (openSlots === 0) {
      setError(
        availableGroupPcs.length === 0
          ? "No available PC devices"
          : "All available PC devices are already assigned",
      );
      return;
    }
    const candidates = waiting
      .map((item) => Number(item.playerId))
      .filter((playerId) => playerId > 0 && !selectedPlayers.includes(playerId))
      .slice(0, openSlots);
    if (!candidates.length) return;
    setError("");
    setSelectedPlayers((current) => [...current, ...candidates]);
  }

  function openWinners(group: RoundGroup) {
    setEndingGroup(group);
    setWinnerIds([]);
  }
  function toggleWinner(id: number) {
    setWinnerIds((current) =>
      current.includes(id)
        ? current.filter((value) => value !== id)
        : [...current, id],
    );
  }
  async function finishAndNext() {
    if (!endingGroup) return;
    if (!(await window.noxusConfirm("Finish round and start next?")))
      return;
    try {
      setBusy(true);
      const result = await api.finishAndStartNextRound({
        groupId: endingGroup.id,
        winnerPlayerIds: winnerIds,
      });
      window.alert(
        `Round finished
Winners: ${result.winners}
From waiting: ${result.takenFromWaiting}
Started next: ${result.started.length}`,
      );
      setEndingGroup(null);
      setWinnerIds([]);
      await loadData();
    } catch (actionError) {
      console.error(actionError);
      const message = String((actionError as { message?: string })?.message || actionError || "");
      if (message.includes("SHIFT_REQUIRED")) setError("Open a shift before ending CS rounds");
      else if (message.includes("SHIFT_OWNED_BY_ANOTHER_STAFF")) setError("This shift belongs to another cashier");
      else setError("Could not start next round");
    } finally {
      setBusy(false);
    }
  }
  async function endOnly(group: RoundGroup) {
    if (!(await window.noxusConfirm("End round and release devices?"))) return;
    try {
      setBusy(true);
      await api.endRoundGroup(group.id);
      setEndingGroup(null);
      await loadData();
    } catch (actionError) {
      console.error(actionError);
      const message = String((actionError as { message?: string })?.message || actionError || "");
      if (message.includes("SHIFT_REQUIRED")) setError("Open a shift before ending CS rounds");
      else if (message.includes("SHIFT_OWNED_BY_ANOTHER_STAFF")) setError("This shift belongs to another cashier");
      else setError("Could not end round");
    } finally {
      setBusy(false);
    }
  }

  async function finishSession(
    session: Session,
    method: "cash" | "wallet" | "debt",
  ) {
    const device = devices.find((row) => row.id === session.deviceId);
    const type = session.deviceType || device?.type || "";
    const name = session.deviceName || device?.name || "";
    const rounds = Math.max(0, Math.floor(Number(session.gameRounds || 0)));
    const isConsoleRound =
      isPlayStationDevice(type, name) && session.sessionType === "round";
    if (isConsoleRound && rounds <= 0) {
      return setError("Set PlayStation rounds with + before ending the session");
    }
    const isCash = method === "cash";
    const amountLine = isConsoleRound
      ? `Rounds: ${rounds} × ${consoleRoundUnitPrice(type, name)} DA\nAmount: ${price(session)} DA`
      : `Amount: ${price(session)} DA`;
    const message = isCash
      ? `Confirm cash payment for ${session.customerName}?\n${amountLine}`
      : `Confirm Debt for ${session.customerName}?\n${amountLine}\nWallet credit will be used first; any remaining amount becomes debt.`;
    if (!(await window.noxusConfirm(message))) return;
    try {
      setBusy(true);
      const result = await api.endSession({
        sessionId: session.id,
        ...(!session.playerId && method !== "wallet" && { guestPaymentMethod: method }),
        ...(session.playerId && method !== "debt" && { playerPaymentMethod: method }),
      });
      if (result?.receipt) {
        setSessionReceipt(result.receipt as SessionReceipt);
      } else {
        setSessionReceipt({
          sessionId: session.id,
          deviceName: session.deviceName,
          customerName: session.customerName,
          startTime: session.startTime,
          endTime: new Date().toISOString(),
          minutes: minutes(session.startTime),
          total: price(session),
          currency: "DA",
          paymentMethod: method === "cash" ? "Cash" : method === "wallet" ? "Wallet" : "Debt",
          walletPaid: "0.00",
          debtAdded: method === "cash" ? "0.00" : price(session),
          cashPaid: method === "cash" ? price(session) : "0.00",
          hourlyRate: Number(session.hourlyPrice || 0),
          isVip: false,
          discountPercent: 0,
          gameRounds: isConsoleRound ? rounds : null,
          roundUnit: isConsoleRound ? consoleRoundUnitPrice(type, name) : null,
        });
      }
      await loadData();
    } catch (actionError) {
      console.error(actionError);
      setError("Could not end session");
    } finally {
      setBusy(false);
    }
  }

  async function startSingle(event: FormEvent) {
    event.preventDefault();
    if (!singleDevice) return setError("Select device");
    const typedPlayerName = singlePlayerText.trim();
    const matchedTypedPlayer = typedPlayerName
      ? players.find(
          (player) =>
            player.name.toLowerCase() === typedPlayerName.toLowerCase() ||
            player.username.toLowerCase() === typedPlayerName.toLowerCase(),
        )
      : null;
    const finalPlayerId = singleCustomerType === "player"
      ? Number(singlePlayer || matchedTypedPlayer?.id || 0)
      : 0;
    const finalGuestName = singleCustomerType === "player"
      ? typedPlayerName
      : singleGuestName.trim();

    if (singleCustomerType === "player" && !finalPlayerId && !finalGuestName)
      return setError("Select player or type name");
    if (singleCustomerType === "guest" && !finalGuestName)
      return setError("Enter guest name");
    if (singleKind === "timed") {
      if (singleLimitMode === "budget") {
        const budget = Number(singleBudgetAmount);
        if (!Number.isFinite(budget) || budget <= 0) {
          return setError("Enter a valid amount in DA");
        }
        const hourlyRate = Math.max(
          0,
          Number(
            (selectedDeviceCard ||
              devices.find((row) => row.id === Number(singleDevice)))?.price || 0,
          ),
        );
        if (hourlyRate <= 0) {
          return setError("This device has no hourly price — set it in Devices first");
        }
      } else {
        const raw = String(singleDurationMinutes || "").trim().toLowerCase();
        if (raw && raw !== "open") {
          const plannedMinutes = Math.floor(Number(singleDurationMinutes));
          if (!Number.isFinite(plannedMinutes) || plannedMinutes <= 0) {
            return setError("Enter a valid duration in minutes, or choose Open");
          }
        }
      }
    }

    const commonData = {
      deviceId: Number(singleDevice),
      playerId: finalPlayerId || null,
      ...(!finalPlayerId && { customerName: finalGuestName }),
      ...(!finalPlayerId && singleCustomerType === "guest" && {
        guestPhone: singleGuestPhone.trim(),
        guestNotes: singleGuestNotes.trim(),
      }),
    };

    async function launchSingle(allowOverLimit = false) {
      if (singleKind === "round") {
        const selected = devices.find((row) => row.id === Number(singleDevice));
        const fixedPrice = selected && isPlayStationDevice(selected.type, selected.name)
          ? consoleRoundUnitPrice(selected.type, selected.name)
          : FIXED_ROUND_PRICE;
        await api.startRoundSession({
          ...commonData,
          fixedPrice,
          roundTitle: selected && isPlayStationDevice(selected.type, selected.name)
            ? "PS Round"
            : "CS Round",
          allowOverLimit,
        });
        return;
      }
      if (singleLimitMode === "budget") {
        const plannedBudget = Number(singleBudgetAmount);
        await api.startSession({
          ...commonData,
          plannedBudget:
            Number.isFinite(plannedBudget) && plannedBudget > 0
              ? plannedBudget
              : null,
          plannedMinutes: null,
          allowOverLimit,
        });
        return;
      }
      const raw = String(singleDurationMinutes || "").trim().toLowerCase();
      const plannedMinutes =
        !raw || raw === "open"
          ? null
          : Math.floor(Number(singleDurationMinutes));
      await api.startSession({
        ...commonData,
        plannedMinutes:
          plannedMinutes != null &&
          Number.isFinite(plannedMinutes) &&
          plannedMinutes > 0
            ? plannedMinutes
            : null,
        plannedBudget: null,
        allowOverLimit,
      });
    }

    async function resetSingleForm() {
      setSelectedDeviceCard(null);
      setSingleDevice("");
      setSinglePlayer("");
      setSinglePlayerText("");
      setSingleGuestName("");
      setSingleGuestPhone("");
      setSingleGuestNotes("");
      setSingleDurationMinutes("");
      setSingleBudgetAmount("");
      setSingleLimitMode("time");
      await loadData();
    }

    try {
      setBusy(true);
      setError("");
      await launchSingle(false);
      await resetSingleForm();
    } catch (actionError) {
      console.error(actionError);
      const warning = debtLimitMessage(actionError);
      if (warning && (await window.noxusConfirm(warning))) {
        try {
          await launchSingle(true);
          await resetSingleForm();
        } catch (retryError) {
          console.error(retryError);
          setError("Could not start session");
        }
      } else if (warning) {
        setError("Session not started — customer is over the debt limit");
      } else {
        setError("Could not start session");
      }
    } finally {
      setBusy(false);
    }
  }

  function openSessionStore(session: Session) {
    const playerQuery = session.playerId ? `playerId=${session.playerId}&` : "";
    window.location.hash = `#/store?${playerQuery}sessionId=${session.id}&returnTo=sessions`;
  }

  async function extendRunningSession(event: FormEvent) {
    event.preventDefault();
    if (!extendingSession) return;
    try {
      setError("");
      if (extendMode === "budget") {
        const extraBudget = Number(extendBudget);
        if (!Number.isFinite(extraBudget) || extraBudget <= 0) {
          setError("Enter a valid amount in DA");
          return;
        }
        setBusy(true);
        await api.extendSession({
          sessionId: extendingSession.id,
          extraBudget,
          extraMinutes: null,
        });
      } else {
        const extraMinutes = Math.floor(Number(extendMinutes));
        if (!Number.isFinite(extraMinutes) || extraMinutes <= 0) {
          setError("Enter extra minutes");
          return;
        }
        setBusy(true);
        await api.extendSession({
          sessionId: extendingSession.id,
          extraMinutes,
          extraBudget: null,
        });
      }
      setExtendingSession(null);
      setExtendMinutes("30");
      setExtendBudget("");
      setExtendMode("time");
      await loadData();
    } catch (actionError) {
      console.error(actionError);
      setError("Could not extend session");
    } finally {
      setBusy(false);
    }
  }

  async function swapSessionDevice(target: Device) {
    if (!movingSession) return;
    const targetSession = sessionForDevice(target.id);
    const message = targetSession
      ? `Swap ${movingSession.customerName} on ${movingSession.deviceName} with ${targetSession.customerName} on ${target.name}? Remaining time and paid time stay with each player.`
      : `Move ${movingSession.customerName} from ${movingSession.deviceName} to ${target.name}? Remaining time and amount stay with the session.`;
    if (!(await window.noxusConfirm(message))) return;
    try { setBusy(true); await api.swapSessionDevice({ sessionId: movingSession.id, targetDeviceId: target.id }); setMovingSession(null); await loadData(); }
    catch (actionError) { console.error(actionError); setError("Could not move or swap the session"); }
    finally { setBusy(false); }
  }
  const groupParticipants = endingGroup
    ? participants.filter((p) => p.groupId === endingGroup.id)
    : [];

  const sessionForDevice = (deviceId: number) =>
    sessions.find((session) => session.deviceId === deviceId);
  const pcs = devices.filter((device) => !/playstation|ps[0-9]/i.test(device.type));
  const availableGroupPcs = devices.filter(
    (device) =>
      device.status === "Available" &&
      String(device.type || "").toUpperCase().includes("PC"),
  );
  const playstations = devices.filter((device) => /playstation|ps[0-9]/i.test(device.type));
  const renderDeviceGroup = (title: string, groupDevices: Device[], accent: "cyan" | "violet") => (
    <section className="session-device-section" >
      <h2 className={`session-device-heading ${accent}`} >
        <Monitor size={21} /> {title} ({groupDevices.length})
      </h2>
      <div className="session-device-grid">
        {groupDevices.map((device) => {
          const session = sessionForDevice(device.id);
          const busyDevice = device.status === "Busy" || Boolean(session);
          const maintenance = !busyDevice && device.status !== "Available";
          const statusText = busyDevice ? "In Use" : maintenance ? "Maintenance" : "Available";
          return (
            <div className={`session-device-card ${busyDevice ? "busy" : maintenance ? "maintenance" : "available"}`} data-state={busyDevice ? "busy" : "idle"} key={device.id}
              role={!busyDevice && !maintenance ? "button" : undefined}
              tabIndex={!busyDevice && !maintenance ? 0 : undefined}
              onClick={() => {
                if (!busyDevice && !maintenance) {
                  setSingleDevice(String(device.id));
                  setSingleLimitMode("time");
                  setSingleDurationMinutes("");
                  setSingleBudgetAmount("");
                  setSelectedDeviceCard(device);
                }
              }}
              onKeyDown={(event) => {
                if (!busyDevice && !maintenance && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault();
                  setSingleDevice(String(device.id));
                  setSingleLimitMode("time");
                  setSingleDurationMinutes("");
                  setSingleBudgetAmount("");
                  setSelectedDeviceCard(device);
                }
              }}
              
            >
              {session?.playerImage && <img className="session-full-photo"  src={session.playerImage} alt="" />}
              <div className="session-device-card-top" >
                {session ? (
                  <span className="session-hero-avatar" >
                    {session.playerImage ? <img src={session.playerImage} alt={session.customerName} /> : <UserRound size={30} />}
                  </span>
                ) : (
                  <span className={`device-icon ${accent}`} ><Monitor size={24} /></span>
                )}
                <span className={`device-status ${busyDevice ? "busy" : maintenance ? "maintenance" : "available"}`} ></span>
              </div>
              <div className="session-device-name" >{device.name}</div>
              <div className="session-device-type" >{device.type || "Gaming device"}</div>
              {session ? (
                <div className="session-running-info" >
                  <div className="session-user" ><span className="session-avatar" >{session.playerImage ? <img src={session.playerImage} alt="" /> : <UserRound size={18} />}</span><span>{session.customerName}</span></div>
                  {isPlayStationDevice(device.type, device.name) &&
                  session.sessionType === "round" ? (
                    <div className="session-ps-rounds" >
                      <div className="session-ps-rounds-head" >
                        <span>{"Rounds"}</span>
                        <span>{consoleRoundUnitPrice(device.type, device.name)} DA / round</span>
                      </div>
                      <div className="session-ps-rounds-controls" >
                        <button className="session-ps-round-btn"
                          type="button"
                          disabled={busy || Number(session.gameRounds || 0) <= 0}
                          onClick={(event) => {
                            event.stopPropagation();
                            void changeGameRounds(session, -1);
                          }}
                          
                          aria-label="Remove round"
                        >
                          <Minus size={16} />
                        </button>
                        <strong>{Math.max(0, Math.floor(Number(session.gameRounds || 0)))}</strong>
                        <button className="session-ps-round-btn"
                          type="button"
                          disabled={busy}
                          onClick={(event) => {
                            event.stopPropagation();
                            void changeGameRounds(session, 1);
                          }}
                          
                          aria-label="Add round"
                        >
                          <Plus size={16} />
                        </button>
                      </div>
                      <div className="session-running-footer" >
                        <span className="session-time" ><Clock3 size={20}/>{`${String(Math.floor(minutes(session.startTime) / 60)).padStart(2, "0")}:${String(minutes(session.startTime) % 60).padStart(2, "0")}:00`}</span>
                        <span className="session-price" >{price(session)} DA</span>
                      </div>
                    </div>
                  ) : (
                    <div className="session-running-footer" ><span className="session-time" ><Clock3 size={20}/>{remainingLabel(session) ? `Left ${remainingLabel(session)}` : `${String(Math.floor(minutes(session.startTime) / 60)).padStart(2, "0")}:${String(minutes(session.startTime) % 60).padStart(2, "0")}:00`}</span><span className="session-price" >{Number(session.plannedBudget || 0) > 0 ? `${price(session)} / ${Number(session.plannedBudget).toFixed(0)} DA` : `${price(session)} DA`}</span></div>
                  )}
                  <div className="session-running-actions" >
                    {session.sessionType !== "round" && !session.roundGroupId && (
                      <button className="session-extend-action"
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setExtendMode(Number(session.plannedBudget || 0) > 0 ? "budget" : "time");
                          setExtendMinutes("30");
                          setExtendBudget("");
                          setExtendingSession(session);
                        }}
                        
                      >
                        <Clock3 size={14} />{"Extend"}
                      </button>
                    )}
                    <button className="session-swap-action" type="button" onClick={(event) => { event.stopPropagation(); setMovingSession(session); }} ><ArrowLeftRight size={14}/>{"Move / Swap"}</button>
                    <button className="session-store-action" type="button" onClick={(event) => { event.stopPropagation(); openSessionStore(session); }} ><ShoppingBag size={14}/>{"Store"}</button>
                  </div>
                  {!session.roundGroupId && <div className="session-payments" >
                    <button className="pay-action cash" type="button" onClick={(event) => { event.stopPropagation(); void finishSession(session, "cash"); }} ><Banknote size={20}/>{"Cash"}</button>
                    {session.playerId && <button className="pay-action debt" type="button" onClick={(event) => { event.stopPropagation(); void finishSession(session, "wallet"); }} ><CreditCard size={20}/>{"Debt"}</button>}
                    {!session.playerId && <button className="pay-action debt" type="button" onClick={(event) => { event.stopPropagation(); void finishSession(session, "debt"); }} ><CreditCard size={20}/>{"Debt"}</button>}
                  </div>}
                </div>
              ) : (
                <div className="session-card-empty" >{maintenance ? "This device is unavailable" : "Click to start a session"}</div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );

  return (
    <div className="space-y-6" dir={dir} >
      <style>{`
        .sessions-board{background:#1C1C1C;border:1px solid #303030;border-radius:14px;padding:18px;color:#F4F7FA}.sessions-board-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:22px}.sessions-eyebrow{color:#ffd166;font-size:12px;font-weight:700;margin:0 0 4px;text-transform:uppercase;letter-spacing:.08em}.sessions-board h2{font-size:22px;font-weight:700;margin:0}.sessions-board-head p:not(.sessions-eyebrow){color:#9BA7B3;font-size:13px;margin:5px 0 0}.sessions-legend{display:flex;gap:12px;flex-wrap:wrap;color:#9BA7B3;font-size:12px}.sessions-legend span{display:flex;align-items:center;gap:5px}.dot{width:7px;height:7px;border-radius:50%;display:inline-block}.dot.available{background:#16D878}.dot.busy{background:#D80627}.dot.maintenance{background:#ffd166}.session-device-section+ .session-device-section{border-top:1px solid #282828;margin-top:18px;padding-top:18px}.session-device-heading{display:flex;gap:10px;align-items:center;font-size:16px;margin:0 0 13px}.session-device-heading.cyan{color:#ff174d}.session-device-heading.cyan svg{color:#ffd166}.session-device-heading.violet svg{color:#ffd166}.session-device-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:13px}.session-device-card{position:relative;min-height:205px;text-align:left;border:1px solid #3a3563;border-radius:10px;background:radial-gradient(circle at 50% 20%,rgba(125,69,225,.15),transparent 27%),linear-gradient(145deg,#141624,#0c0f1b);padding:14px;color:#F4F7FA;box-shadow:inset 0 0 22px rgba(47,33,118,.1);transition:.18s}.session-device-card.available{cursor:pointer}.session-device-card.busy{overflow:hidden;isolation:isolate;background:#10121e}.session-full-photo{position:absolute;inset:0;z-index:-2;width:100%;height:100%;object-fit:cover;opacity:.88}.session-device-card.busy:before{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(180deg,rgba(8,10,20,.22) 0%,rgba(8,10,20,.48) 46%,rgba(8,10,20,.96) 100%)}.session-device-card.busy .session-hero-avatar{display:none}.session-device-card.busy .session-device-name,.session-device-card.busy .session-device-type,.session-device-card.busy .session-running-info{position:relative;text-shadow:0 2px 7px rgba(0,0,0,.95)}.session-device-card.available:hover{transform:translateY(-2px);border-color:#7e58d7;box-shadow:0 10px 22px rgba(67,37,160,.25)}.session-device-card:disabled{cursor:default}.session-device-card-top{height:58px;position:relative;display:flex;justify-content:flex-end}.session-device-card.busy .session-device-card-top{height:58px}.session-hero-avatar{position:absolute;left:50%;top:0;transform:translateX(-50%);display:grid;place-items:center;width:82px;height:82px;overflow:hidden;border:1px solid #a85b43;border-radius:13px;background:linear-gradient(145deg,#b76246,#281618);color:#fff;box-shadow:0 0 18px rgba(216,6,39,.3)}.session-hero-avatar img{width:100%;height:100%;object-fit:cover}.device-icon{position:absolute;left:50%;top:0;transform:translateX(-50%);display:grid;place-items:center;width:52px;height:52px;border:1px solid #7e50d9;border-radius:15px;background:radial-gradient(circle at 50% 35%,rgba(149,85,255,.25),rgba(17,14,40,.86));color:#bb66ff;box-shadow:0 0 12px rgba(147,75,255,.26)}.device-icon svg{width:27px;height:27px;stroke-width:1.8}.device-icon.cyan,.device-icon.violet{color:#bb66ff;background:radial-gradient(circle at 50% 35%,rgba(149,85,255,.25),rgba(17,14,40,.86))}.device-status{display:grid;place-items:center;width:14px;height:14px;padding:0;border:0;background:transparent}.device-status i{display:block;width:10px;height:10px;border-radius:50%;background:currentColor}.device-status.available{color:#16D878}.device-status.available i{box-shadow:0 0 8px #16D878,0 0 15px rgba(22,216,120,.78)}.device-status.busy{color:#ff3b59}.device-status.busy i{box-shadow:0 0 8px #ff3b59,0 0 15px rgba(255,59,89,.78)}.device-status.maintenance{color:#f5c451}.device-status.maintenance i{box-shadow:0 0 8px #f5c451}.session-device-name{margin-top:0;font-weight:700;font-size:15px}.session-device-type{color:#9BA7B3;font-size:12px;margin-top:3px}.session-running-info{margin-top:8px}.session-user{display:flex;align-items:center;justify-content:center;gap:9px;font-size:13px;font-weight:650}.session-avatar{display:grid;place-items:center;width:30px;height:30px;border-radius:50%;overflow:hidden;border:1px solid #a85b43;background:linear-gradient(145deg,#b76246,#281618);color:#fff}.session-avatar img{width:100%;height:100%;object-fit:cover}.session-running-footer{display:flex;justify-content:space-between;align-items:center;border-top:1px solid #283044;margin-top:12px;padding-top:10px;font-size:13px}.session-time{display:flex;align-items:center;gap:5px}.session-time svg{color:#b456ff;width:14px;height:14px}.session-price{color:#16D878;font-weight:800;font-size:13px}.session-store-action{width:100%;height:31px;margin-top:10px;border:1px solid #b8831d;border-radius:7px;background:linear-gradient(100deg,rgba(75,46,10,.64),rgba(25,24,24,.9));color:#f5c451;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;gap:6px;cursor:pointer}.session-store-action svg{width:14px;height:14px}.session-store-action:hover{background:#3a2c0c}.session-payments{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-top:8px}.pay-action{height:32px;border:1px solid;border-radius:7px;background:#111;display:flex;gap:5px;align-items:center;justify-content:center;font-size:11px;font-weight:800;cursor:pointer}.pay-action svg{width:14px;height:14px}.pay-action.cash{color:#16D878;border-color:#167a49;background:#08271d}.pay-action.debt{color:#ff3b59;border-color:#8d1830;background:#240d16}.session-card-empty{margin-top:40px;color:#9BA7B3;font-size:12px;text-align:center}.session-device-section+ .session-device-section{border-top:1px solid #303030;margin-top:18px;padding-top:18px}.session-modal-backdrop{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:flex-start;justify-content:center;overflow-x:hidden;overflow-y:auto;padding:max(16px,env(safe-area-inset-top)) 16px max(16px,env(safe-area-inset-bottom));background:rgba(0,0,0,.72);backdrop-filter:blur(10px);-webkit-overflow-scrolling:touch}.session-start-modal{width:min(460px,100%);margin:auto;background:#181818;border:1px solid #333;border-radius:14px;padding:20px;box-shadow:0 20px 60px #000}.session-modal-head{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:18px}.session-modal-head p{margin:0;color:#ff174d;font-size:12px;font-weight:700}.session-modal-head h2{margin:3px 0;font-size:21px}.session-modal-head span{color:#9BA7B3;font-size:12px}.session-modal-head button{border:0;background:transparent;color:#9BA7B3;font-size:29px;line-height:1;cursor:pointer}.session-type-toggle{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0}.session-type-toggle button{height:39px;border:1px solid #313131;border-radius:8px;background:#1C1C1C;color:#9BA7B3;font-size:12px}.session-type-toggle button.selected{border-color:#ffd166;background:#102734;color:#ffd166}.session-type-toggle button.round{border-color:#ff174d;background:#102734;color:#ffd166}.session-type-toggle button.player{border-color:#ffd166;background:#102734;color:#ffd166}.session-type-toggle button.guest{border-color:#167a49;background:#10291d;color:#16D878}.session-guest-fields{display:grid;gap:10px}.session-start-modal input,.session-start-modal select{background:#1C1C1C!important;border-color:#303030!important}.session-start-button{width:100%;height:44px;margin-top:14px;border:0;border-radius:8px;background:#ffd166;color:#fff;font-weight:700;display:flex;gap:8px;align-items:center;justify-content:center}.session-start-button:disabled{opacity:.45}.session-duration-block{margin-top:10px}.session-duration-label{display:block;margin-bottom:8px;color:#9BA7B3;font-size:12px;font-weight:700}.session-duration-presets{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin-bottom:10px}.session-budget-presets{grid-template-columns:repeat(5,minmax(0,1fr))}.session-duration-presets button{height:36px;border:1px solid #313131;border-radius:8px;background:#1C1C1C;color:#9BA7B3;font-size:12px;font-weight:700;cursor:pointer}.session-duration-presets button.selected{border-color:#ffd166;background:#102734;color:#ffd166}.session-duration-hint{margin:8px 0 0;color:#9BA7B3;font-size:11px;line-height:1.45}.session-receipt-rows{display:grid;gap:0;margin:4px 0 10px}.session-receipt-rows>div{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid #2a2a2a;font-size:13px;color:#9BA7B3}.session-receipt-rows b,.session-receipt-rows strong{color:#F4F7FA}.session-receipt-total{border-bottom:0!important;padding-top:12px!important}.session-receipt-total strong{color:#16D878;font-size:20px}@media(max-width:900px){.session-device-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:640px){.sessions-board-head{display:block}.sessions-legend{margin-top:12px}.session-device-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.session-device-card{min-height:168px;padding:11px}.session-device-card.busy .session-device-card-top{height:74px}.session-hero-avatar{width:66px;height:66px}}

        .session-control-panel{background:#1C1C1C!important;border-color:#303030!important;box-shadow:none}.session-control-panel>div:first-child{border-color:#303030!important}.session-control-panel .bg-[#1C1C1C],.session-control-panel .bg-[#202020]{background:#1C1C1C!important}.session-control-panel .border-white\/10{border-color:#343434!important}.session-group-panel h2{color:#ff174d!important}.session-group-panel .bg-amber-500{background:#ff174d!important}.session-group-panel .border-amber-400\/40{border-color:#ff174d!important;background:#092634!important}.session-waiting-panel h2{color:#ff174d!important}.session-waiting-panel .text-amber-300{color:#ff174d!important}.session-avatar{overflow:hidden}.session-avatar img{width:100%;height:100%;object-fit:cover}.session-running-footer span:last-child{color:#42e990;font-weight:700}

        .session-waiting-panel button[type="button"]:not(.pay-action){transition:.16s}.session-waiting-panel .bg-amber-500\/10{background:#092737!important}.session-waiting-panel .border-amber-400\/30{border-color:#ff174d!important}

        .session-running-actions{display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:8px;margin-top:10px}.session-running-actions .session-store-action{margin-top:0}.session-extend-action,.session-swap-action{height:31px;border:1px solid #6f4bb6;border-radius:7px;background:#1c1431;color:#d8b4fe;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;gap:6px;cursor:pointer}.session-extend-action{border-color:#237b50;background:#0a281a;color:#66e6a5}.session-swap-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;max-height:55vh;overflow-y:auto}.session-swap-target{min-height:66px;border:1px solid #303040;border-radius:9px;background:#202027;color:#f4f7fa;padding:10px;text-align:left;cursor:pointer}.session-swap-target span{display:block;font-weight:700}.session-swap-target small{display:block;margin-top:5px;color:#aab1b9}.session-swap-target.available{border-color:#237b50}.session-swap-target.available small{color:#66e6a5}.session-swap-target.occupied{border-color:#6f4bb6}.session-swap-target.occupied small{color:#d8b4fe}.session-swap-target:disabled{opacity:.5;cursor:default}@media(max-width:640px){.session-swap-grid{grid-template-columns:1fr}}.session-payments{gap:8px!important;margin-top:14px!important}.pay-action{min-height:32px;padding:0 10px;border:1px solid #ff174d;border-radius:7px;background:#0b2633;color:#ff174d;font-size:12px!important;font-weight:700;cursor:pointer}.pay-action:hover{filter:brightness(1.16)}.pay-action.cash{border-color:#237b50;background:#0a281a;color:#66e6a5}.pay-action.debt{border-color:#873044;background:#2a0d14;color:#ff8298}.session-device-card.busy{cursor:default}.session-ps-rounds{margin-top:10px;padding:10px;border:1px solid #3a3563;border-radius:9px;background:rgba(20,16,40,.72)}.session-ps-rounds-head{display:flex;justify-content:space-between;gap:8px;font-size:11px;color:#c9b8ff;margin-bottom:8px}.session-ps-rounds-controls{display:grid;grid-template-columns:40px 1fr 40px;gap:8px;align-items:center}.session-ps-round-btn{height:36px;border:1px solid #6f4bb6;border-radius:8px;background:#1c1431;color:#d8b4fe;display:grid;place-items:center;cursor:pointer}.session-ps-round-btn:disabled{opacity:.4;cursor:default}.session-ps-rounds-controls strong{text-align:center;font-size:22px;font-weight:800;color:#fff}.session-ps-rounds .session-running-footer{margin-top:10px;padding-top:8px}
      `}</style>
      <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between" >
        <div>
          <p className="mb-2 text-sm text-amber-300" >{"Session Control"}</p>
          <h1 className="text-3xl font-semibold" >{"Sessions & CS Rounds"}</h1>
          <p className="mt-2 text-sm text-white/45" >
            {"Groups, winners, and waiting list"}
          </p>
        </div>
        <button className="flex h-11 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-4 text-sm"
          onClick={() => void loadData(true)}
          
        >
          <RefreshCw className={loading ? "animate-spin" : ""} size={17}  />{" "}
          {"Refresh"}
        </button>
      </section>
      {error && (
        <div className="rounded-lg border border-rose-400/20 bg-rose-500/10 px-4 py-3 text-rose-200" >
          {error}
        </div>
      )}

      <section className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]" >
        <article className="session-control-panel session-group-panel rounded-xl border border-amber-400/20 bg-[#202020]" >
          <div className="border-b border-white/[0.08] p-5" >
            <h2 className="flex items-center gap-2 font-semibold text-amber-200" >
              <Users size={19} /> {"Start group round"}
            </h2>
            <p className="mt-1 text-xs text-white/35" >
              {"PC devices only - search players and set price per player"}
            </p>
          </div>
          <div className="p-5" >
            <div className="mb-3 flex h-11 items-center gap-2 rounded-lg border border-white/10 bg-[#1C1C1C] px-3" >
              <Search className="text-white/30" size={17}  />
              <input className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                value={groupSearch}
                onChange={(e) => setGroupSearch(e.target.value)}
                placeholder={"Search player name or username"}
                
              />
              <span className="text-xs text-white/30" >
                {groupResults.length}
              </span>
            </div>
            <div className="grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3" >
              {groupResults.map((player) => {
                const selectedIndex = selectedPlayers.indexOf(player.id);
                const isSelected = selectedIndex >= 0;
                const assignedDevice = isSelected ? availableGroupPcs[selectedIndex] : undefined;
                return (
                <button className={`rounded-lg border p-3 text-right ${selectedPlayers.includes(player.id) ? "border-amber-400/40 bg-amber-500/10" : "border-white/[0.08] bg-[#202020]"}`}
                  key={player.id}
                  onClick={() => toggleSelected(player.id)}
                  
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-2 truncate text-sm" >{player.image ? <img className="h-6 w-6 shrink-0 rounded-full object-cover" src={player.image} alt=""  /> : <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-amber-500/15 text-[10px] text-amber-200" >{player.name.slice(0, 1)}</span>}{player.name}</p>
                    {isSelected && (
                      <span dir="ltr" className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                        #{selectedIndex + 1} {assignedDevice ? `· ${assignedDevice.name}` : "· Waiting"}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 truncate text-xs text-white/35" dir="ltr" >
                    @{player.username}
                  </p>
                </button>
                );
              })}
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-2" >
              <input className={fieldClass}
                
                value={groupTitle}
                onChange={(e) => setGroupTitle(e.target.value)}
                placeholder={"Round title"}
              />
              <input className={fieldClass}
                dir="ltr"
                type="number"
                min="0.01"
                step="0.01"
                
                value={groupPrice}
                readOnly
                aria-label={"Fixed round price: 100 DA"}
              />
            </div>
            <button className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-amber-500 font-semibold text-white disabled:bg-[#8d1830] disabled:text-white"
              disabled={busy || !selectedPlayers.length}
              onClick={() => void startGroup()}
              
            >
              <Play size={17} /> {`Start ${selectedPlayers.length} players`}</button>
          </div>
        </article>

        <aside className="session-control-panel session-waiting-panel rounded-xl border border-amber-400/20 bg-[#202020]" >
          <div className="border-b border-white/[0.08] p-5" >
            <h2 className="flex items-center gap-2 font-semibold text-amber-200" >
              <ListOrdered size={18} /> {`Waiting list (${waiting.length})`}
            </h2>
            <p className="mt-1 text-xs text-white/35" >
              {"New players are added at the bottom"}
            </p>
            <div className="mt-3 flex flex-wrap gap-2" >
              <button className="flex h-9 items-center gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 text-xs font-semibold text-amber-200 hover:bg-amber-500/20"
                type="button"
                onClick={() => setShowWaitingPicker((open) => !open)}
                
              >
                <Plus size={15} /> {"Add player"}
              </button>
              <button className="flex h-9 items-center gap-2 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                type="button"
                disabled={busy || waiting.length === 0}
                onClick={() => void seatWaitingPlayers()}
                
              >
                <Play size={14} /> {"Fill available devices"}
              </button>
            </div>
          </div>
          <div className="p-5" >
            {showWaitingPicker && <div className="flex h-11 items-center gap-2 rounded-lg border border-white/10 bg-[#1C1C1C] px-3" >
              <Search className="text-white/30" size={17}  />
              <input className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                value={waitingSearch}
                onChange={(e) => setWaitingSearch(e.target.value)}
                placeholder={"Search to add player"}
                
              />
            </div>}
            {showWaitingPicker && waitingResults.length > 0 && (
              <div className="mt-2 max-h-48 space-y-2 overflow-y-auto rounded-lg border border-white/10 bg-[#1C1C1C] p-2" >
                {waitingResults.map((player) => (
                  <button className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm hover:bg-white/[0.05]"
                    key={player.id}
                    onClick={() => void addWaiting(player.id)}
                    
                  >
                    <span>{player.name}</span>
                    <Plus className="text-amber-300" size={15}  />
                  </button>
                ))}
              </div>
            )}
            {showWaitingPicker && waitingSearch.trim() && waitingResults.length === 0 && (
              <p className="mt-3 text-center text-xs text-white/35" >{"No eligible player found"}</p>
            )}
            <div className="mt-4 max-h-72 space-y-2 overflow-y-auto" >
              {waiting.map((item, index) => (
                <div className="flex items-center justify-between rounded-lg bg-white/[0.04] px-3 py-3 text-sm"
                  key={item.id}
                  
                >
                  <span>
                    <b className="ml-2 text-amber-300" >#{index + 1}</b>
                    {item.playerName}
                  </span>
                  <button className="text-rose-300"
                    onClick={() => void removeWaiting(item.id)}
                    
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
              {waiting.length === 0 && (
                <p className="py-8 text-center text-sm text-white/30" >
                  {"Waiting list is empty"}
                </p>
              )}
            </div>
          </div>
        </aside>
      </section>

      {groups.length > 0 && (
        <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" >
          {groups.map((group) => (
            <article className="rounded-xl border border-amber-400/20 bg-amber-500/[0.06] p-5"
              key={group.id}
              
            >
              <div className="flex justify-between" >
                <div>
                  <h3 className="font-semibold" >{group.title}</h3>
                  <p className="mt-1 text-xs text-white/40" >
                    {group.activeCount} {"active players"}
                  </p>
                </div>
                <span className="text-amber-300" >
                  {Number(group.fixedPrice).toFixed(2)} DA
                </span>
              </div>
              <button className="mt-4 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-amber-500/15 text-sm text-amber-300"
                onClick={() => openWinners(group)}
                
              >
                <Trophy size={16} /> {"Finish and choose winners"}
              </button>
            </article>
          ))}
        </section>
      )}

      {endingGroup && (
        <section className="rounded-xl border border-amber-400/30 bg-[#202020] p-5" >
          <div className="flex items-start justify-between" >
            <div>
              <h2 className="flex items-center gap-2 font-semibold text-amber-200" >
                <Trophy size={19} /> {"Choose next-round players"}
              </h2>
              <p className="mt-1 text-xs text-white/40" >{"Remaining slots will be filled from the waiting list"}
              </p>
            </div>
            <button className="text-white/40"
              onClick={() => setEndingGroup(null)}
              
            >
              {"Close"}
            </button>
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4" >
            {groupParticipants.map((player) => (
              <button className={`rounded-lg border p-3 text-right ${winnerIds.includes(player.playerId) ? "border-amber-400/50 bg-amber-500/15" : "border-white/10 bg-[#202020]"}`}
                key={player.playerId}
                onClick={() => toggleWinner(player.playerId)}
                
              >
                <p>{player.playerName}</p>
                <p className="mt-1 text-xs text-white/35" >
                  {player.deviceName}
                </p>
              </button>
            ))}
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2" >
            <button className="h-11 rounded-lg bg-amber-500 font-semibold text-black disabled:opacity-40"
              disabled={busy}
              onClick={() => void finishAndNext()}
              
            >
              {`Start next round (${winnerIds.length} winners)`}
            </button>
            <button className="h-11 rounded-lg bg-rose-500/15 text-rose-300 disabled:opacity-40"
              disabled={busy}
              onClick={() => void endOnly(endingGroup)}
              
            >
              {"End only & release devices"}
            </button>
          </div>
        </section>
      )}

      <section className="sessions-board" >
        <div className="sessions-board-head" >
          <div>
            <p className="sessions-eyebrow" >{"Single session"}</p>
            <h2>{"Choose a device"}</h2>
            <p>{"All devices are visible. Select an available device to add a player or a guest."}</p>
          </div>
          <div className="sessions-legend" ><span>{"Available"}</span><span>{"In Use"}</span><span>{"Maintenance"}</span></div>
        </div>
        {renderDeviceGroup("PCs", pcs, "cyan")}
        {playstations.length > 0 && renderDeviceGroup("PlayStations", playstations, "violet")}
      </section>

      {movingSession && <ModalPortal><div className="session-modal-backdrop" data-noxus-modal-layer=""  onMouseDown={() => setMovingSession(null)}><div className="session-start-modal session-swap-modal"  onMouseDown={(event) => event.stopPropagation()}><div className="session-modal-head" ><div><p>{"Move or swap session"}</p><h2>{movingSession.customerName}</h2><span>{movingSession.deviceName} — select the target device</span></div><button type="button" onClick={() => setMovingSession(null)}>×</button></div><div className="session-swap-grid" >{devices.filter((device) => device.id !== movingSession.deviceId && (device.status === "Available" || Boolean(sessionForDevice(device.id)))).map((device) => { const targetSession = sessionForDevice(device.id); return <button className={`session-swap-target ${targetSession ? "occupied" : "available"}`} key={device.id} type="button" disabled={busy} onClick={() => void swapSessionDevice(device)} ><span>{device.name}</span><small>{targetSession ? `Swap with ${targetSession.customerName}` : "Move to available device"}</small></button>; })}</div></div></div></ModalPortal>}

      {extendingSession && (
        <ModalPortal>
          <div className="session-modal-backdrop" data-noxus-modal-layer=""  onMouseDown={() => setExtendingSession(null)}>
            <form className="session-start-modal" onSubmit={extendRunningSession} onMouseDown={(event) => event.stopPropagation()} >
              <div className="session-modal-head" >
                <div>
                  <p>{"Extend session"}</p>
                  <h2>{extendingSession.customerName}</h2>
                  <span>
                    {extendingSession.deviceName}
                    {remainingLabel(extendingSession)
                      ? ` — left ${remainingLabel(extendingSession)}`
                      : " — open time"}
                  </span>
                </div>
                <button type="button" onClick={() => setExtendingSession(null)}>×</button>
              </div>
              <div className="session-type-toggle" >
                <button className={extendMode === "time" ? "selected" : ""} type="button" onClick={() => setExtendMode("time")} >{"Add time"}</button>
                <button className={extendMode === "budget" ? "selected" : ""} type="button" onClick={() => setExtendMode("budget")} >{"Add amount"}</button>
              </div>
              {extendMode === "time" ? (
                <div className="session-duration-block" >
                  <label className="session-duration-label" >{"Extra minutes"}</label>
                  <div className="session-duration-presets" >
                    {[15, 30, 60, 90, 120].map((value) => (
                      <button className={Number(extendMinutes) === value ? "selected" : ""}
                        key={value}
                        type="button"
                        
                        onClick={() => setExtendMinutes(String(value))}
                      >
                        +{value}m
                      </button>
                    ))}
                  </div>
                  <input className={fieldClass}
                    dir="ltr"
                    type="number"
                    min="1"
                    step="1"
                    
                    value={extendMinutes}
                    onChange={(event) => setExtendMinutes(event.target.value)}
                    placeholder={"Minutes to add"}
                  />
                </div>
              ) : (
                <div className="session-duration-block" >
                  <label className="session-duration-label" >{"Extra amount (DA)"}</label>
                  <div className="session-duration-presets session-budget-presets" >
                    {[500, 1000, 2000, 5000, 10000].map((value) => (
                      <button className={Number(extendBudget) === value ? "selected" : ""}
                        key={value}
                        type="button"
                        
                        onClick={() => setExtendBudget(String(value))}
                      >
                        +{value}
                      </button>
                    ))}
                  </div>
                  <input className={fieldClass}
                    dir="ltr"
                    type="number"
                    min="1"
                    step="1"
                    
                    value={extendBudget}
                    onChange={(event) => setExtendBudget(event.target.value)}
                    placeholder={"Example: 2000"}
                  />
                  <p className="session-duration-hint" >
                    {"Adds the matching extra time from this device hourly price. Auto-end and the 5-minute kiosk warning follow the new remaining time."}
                  </p>
                </div>
              )}
              <button className="session-start-button" disabled={busy} ><Clock3 size={17} /> {"Add to session"}</button>
            </form>
          </div>
        </ModalPortal>
      )}

      {sessionReceipt && (
        <ModalPortal>
          <div className="session-modal-backdrop" data-noxus-modal-layer=""  onMouseDown={() => setSessionReceipt(null)}>
            <div className="session-start-modal"  onMouseDown={(event) => event.stopPropagation()}>
              <div className="session-modal-head" >
                <div>
                  <p>{"Receipt"}</p>
                  <h2>{sessionReceipt.customerName}</h2>
                  <span>{`Session #${sessionReceipt.sessionId} — ${sessionReceipt.deviceName}`}</span>
                </div>
                <button type="button" onClick={() => setSessionReceipt(null)}>×</button>
              </div>
              <div className="session-receipt-rows" >
                <div><span>{"Start"}</span><b>{formatClock(sessionReceipt.startTime)}</b></div>
                <div><span>{"End"}</span><b>{formatClock(sessionReceipt.endTime)}</b></div>
                <div><span>{"Duration"}</span><b>{`${sessionReceipt.minutes} min`}</b></div>
                {Number(sessionReceipt.gameRounds || 0) > 0 && (
                  <div><span>{"Rounds"}</span><b>{`${sessionReceipt.gameRounds} × ${sessionReceipt.roundUnit} DA`}</b></div>
                )}
                <div><span>{"Payment"}</span><b>{sessionReceipt.paymentMethod}</b></div>
                <div><span>{"Cash"}</span><b>{money(sessionReceipt.cashPaid, sessionReceipt.currency)}</b></div>
                <div><span>{"Wallet"}</span><b>{money(sessionReceipt.walletPaid, sessionReceipt.currency)}</b></div>
                <div><span>{"Debt"}</span><b>{money(sessionReceipt.debtAdded, sessionReceipt.currency)}</b></div>
                {sessionReceipt.isVip && (
                  <div><span>{"VIP"}</span><b>{`-${sessionReceipt.discountPercent}%`}</b></div>
                )}
                <div className="session-receipt-total" ><span>{"Total"}</span><strong>{money(sessionReceipt.total, sessionReceipt.currency)}</strong></div>
              </div>
              <div className="session-type-toggle" >
                <button type="button" onClick={() => printSessionReceipt(sessionReceipt)}>{"Print"}</button>
                <button className="selected" type="button"  onClick={() => setSessionReceipt(null)}>{"Close"}</button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {selectedDeviceCard && (
        <ModalPortal><div className="session-modal-backdrop" data-noxus-modal-layer=""  onMouseDown={() => setSelectedDeviceCard(null)}>
          <form className="session-start-modal" onSubmit={startSingle} onMouseDown={(event) => event.stopPropagation()} >
            <div className="session-modal-head" ><div><p>{"New session"}</p><h2>{selectedDeviceCard.name}</h2><span>{selectedDeviceCard.type}</span></div><button type="button" onClick={() => setSelectedDeviceCard(null)}>×</button></div>
            <div className="session-type-toggle" ><button className={singleKind === "timed" ? "selected" : ""} type="button" onClick={() => setSingleKind("timed")} >{"Timed"}</button><button className={singleKind === "round" ? "selected round" : ""} type="button" onClick={() => setSingleKind("round")} >{"Fixed round"}</button></div>
            <div className="session-type-toggle" ><button className={singleCustomerType === "player" ? "selected player" : ""} type="button" onClick={() => setSingleCustomerType("player")} >{"Player"}</button><button className={singleCustomerType === "guest" ? "selected guest" : ""} type="button" onClick={() => setSingleCustomerType("guest")} >{"Guest"}</button></div>
            {singleCustomerType === "player" ? <><input className={fieldClass}  list="single-session-players" value={singlePlayerText} onChange={(event) => { const value = event.target.value; setSinglePlayerText(value); const player = players.find((item) => item.name.toLowerCase() === value.trim().toLowerCase() || item.username.toLowerCase() === value.trim().toLowerCase()); setSinglePlayer(player ? String(player.id) : ""); }} placeholder={"Select player or type name"} /><datalist id="single-session-players">{players.map((player) => <option key={player.id} value={player.name}>{player.username}</option>)}</datalist></> : <div className="session-guest-fields" ><input className={fieldClass}  value={singleGuestName} onChange={(event) => setSingleGuestName(event.target.value)} placeholder={"Guest name"} /><input className={fieldClass} dir="ltr"  value={singleGuestPhone} onChange={(event) => setSingleGuestPhone(event.target.value)} placeholder={"Phone (optional)"} /><input className={fieldClass}  value={singleGuestNotes} onChange={(event) => setSingleGuestNotes(event.target.value)} placeholder={"Note (optional)"} /></div>}
            {singleKind === "round" && <input className={fieldClass} dir="ltr" type="number" min="0.01" step="0.01"  value={singlePrice} readOnly aria-label={"Fixed round price: 100 DA"} />}
            {singleKind === "timed" && (
              <div className="session-duration-block" >
                <div className="session-type-toggle" >
                  <button className={singleLimitMode === "time" ? "selected" : ""}
                    type="button"
                    onClick={() => setSingleLimitMode("time")}
                    
                  >
                    {"By time"}
                  </button>
                  <button className={singleLimitMode === "budget" ? "selected" : ""}
                    type="button"
                    onClick={() => setSingleLimitMode("budget")}
                    
                  >
                    {"By amount"}
                  </button>
                </div>
                {singleLimitMode === "time" ? (
                  <>
                    <label className="session-duration-label" >{"Duration (minutes)"}</label>
                    <div className="session-duration-presets" >
                      <button className={!String(singleDurationMinutes || "").trim() ? "selected" : ""}
                        type="button"
                        
                        onClick={() => setSingleDurationMinutes("")}
                      >
                        {"Open"}
                      </button>
                      {[30, 60, 90, 120].map((value) => (
                        <button className={Number(singleDurationMinutes) === value ? "selected" : ""}
                          key={value}
                          type="button"
                          
                          onClick={() => setSingleDurationMinutes(String(value))}
                        >
                          {value}m
                        </button>
                      ))}
                    </div>
                    <input className={fieldClass}
                      dir="ltr"
                      type="number"
                      min="1"
                      step="1"
                      
                      value={singleDurationMinutes}
                      onChange={(event) => setSingleDurationMinutes(event.target.value)}
                      placeholder={"Leave empty for open time"}
                    />
                    <p className="session-duration-hint" >
                      {"Open = free time, no auto-lock. If you set minutes, kiosk locks when time ends and shows a reminder in the last 5 minutes."}
                    </p>
                  </>
                ) : (
                  <>
                    <label className="session-duration-label" >{"Budget (DA)"}</label>
                    <div className="session-duration-presets session-budget-presets" >
                      {[500, 1000, 2000, 5000, 10000].map((value) => (
                        <button className={Number(singleBudgetAmount) === value ? "selected" : ""}
                          key={value}
                          type="button"
                          
                          onClick={() => setSingleBudgetAmount(String(value))}
                        >
                          {value}
                        </button>
                      ))}
                    </div>
                    <input className={fieldClass}
                      dir="ltr"
                      type="number"
                      min="1"
                      step="1"
                      
                      value={singleBudgetAmount}
                      onChange={(event) => setSingleBudgetAmount(event.target.value)}
                      placeholder={"Example: 50000"}
                    />
                    {(() => {
                      const budget = Number(singleBudgetAmount);
                      const hourlyRate = Math.max(
                        0,
                        Number(selectedDeviceCard?.price || 0),
                      );
                      if (
                        !Number.isFinite(budget) ||
                        budget <= 0 ||
                        hourlyRate <= 0
                      ) {
                        return (
                          <p className="session-duration-hint" >
                            {hourlyRate <= 0
                              ? "Set an hourly price for this device in Devices first."
                              : "Enter an amount. Session length = amount ÷ hourly price. Auto-ends when that time is up; kiosk warns in the last 5 minutes."}
                          </p>
                        );
                      }
                      const minutesFromBudget = Math.max(
                        1,
                        Math.round((budget / hourlyRate) * 60),
                      );
                      const hours = Math.floor(minutesFromBudget / 60);
                      const mins = minutesFromBudget % 60;
                      const timeLabel =
                        hours > 0
                          ? `${hours}h ${String(mins).padStart(2, "0")}m`
                          : `${mins} min`;
                      return (
                        <p className="session-duration-hint" >
                          {`${budget} DA at ${hourlyRate} DA/h ≈ ${timeLabel}. Session auto-ends then; kiosk warns in the last 5 minutes.`}
                        </p>
                      );
                    })()}
                  </>
                )}
              </div>
            )}
            <button className="session-start-button" disabled={busy} ><Play size={17} /> {"Start session"}</button>
          </form>
        </div></ModalPortal>
      )}</div>
  );
}






