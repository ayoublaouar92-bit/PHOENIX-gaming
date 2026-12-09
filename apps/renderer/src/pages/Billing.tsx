import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import ModalPortal from "../components/ModalPortal";
import {
  Banknote,
  Clock3,
  CreditCard,
  FileText,
  History,
  ListFilter,
  LogIn,
  LogOut,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  UserRound,
  Users,
  Wallet,
} from "lucide-react";
import BreakdownDetailsModal, {
  type BreakdownDetailItem,
} from "../components/BreakdownDetailsModal";
import { handleUnauthorized } from "../lib/auth";
import { useLanguage } from "../lib/i18n";
import { isAdmin, loadCurrentStaff, type StaffUser } from "../lib/staff-ui";

const fieldClass =
  "h-11 w-full rounded-lg border border-white/10 bg-[#080b16] px-4 text-sm text-white outline-none placeholder:text-white/25 focus:border-violet-400/60";

type Summary = Record<string, unknown>;

type Expense = {
  id: number;
  title: string;
  category: string;
  amount: number;
  note?: string;
  spentAt: string;
  createdAt: string;
  shiftId: number | null;
  staffUserId: number | null;
  staffName?: string | null;
  staffRole?: string | null;
};

type Shift = {
  id: number;
  staffUserId: number;
  staffName: string;
  staffRole: "Admin" | "Staff";
  openingCash: number;
  openedAt: string;
  closedAt: string | null;
  actualCash: number | null;
  expectedCash: number;
  difference: number | null;
  status: "Open" | "Closed";
  sessionCash: number;
  storeCash: number;
  storeSales?: number;
  walletTopUps: number;
  playerDebtCash: number;
  guestDebtCash: number;
  cashCollected: number;
  expenses: number;
  timedSessionCash?: number;
  timedSessionWallet?: number;
  timedSessionDebt?: number;
  roundCash?: number;
  roundWallet?: number;
  roundDebt?: number;
  roundCount?: number;
  playstationCash?: number;
  playstationWallet?: number;
  playstationDebt?: number;
  playstationCount?: number;
  storeWallet?: number;
  storeDebt?: number;
  walletCharged?: number;
  debtAdded?: number;
};

type BillingTransaction = {
  id: string;
  sourceId: number;
  type:
    "Session" | "Round" | "Store" | "WalletTopUp" | "DebtPayment" | "Expense";
  typeLabel: string;
  customer: string;
  details: string;
  payment: "Cash" | "Wallet" | "Wallet + Debt" | "Cash out";
  revenue: number;
  cashMovement: number;
  walletPaid: number;
  debtAdded: number;
  amount: number;
  staffUserId: number | null;
  staffName: string;
  shiftId: number | null;
  occurredAt: string;
  startTime?: string;
  deviceType?: string | null;
  deviceName?: string | null;
  isPlayStation?: boolean;
  products?: Array<{ name: string; quantity: number; image?: string | null }>;
};

type BillingTransactionsData = {
  transactions: BillingTransaction[];
  staff: Array<{ id: number; name: string; role: string }>;
  totalCount?: number;
};

type ShiftDetailKind =
  | "sessions"
  | "rounds"
  | "playstation"
  | "store"
  | "topups"
  | "debt"
  | "all";

function isPlayStationTransaction(item: BillingTransaction) {
  if (typeof item.isPlayStation === "boolean") return item.isPlayStation;
  const text = `${item.deviceType || ""} ${item.deviceName || ""} ${item.details || ""}`.toLowerCase();
  return /playstation|ps\s*[0-9]|ps5|ps4/.test(text);
}

function shiftDetailTitle(kind: ShiftDetailKind) {
  if (kind === "sessions") return "Timed sessions";
  if (kind === "rounds") return "Fixed rounds";
  if (kind === "playstation") return "PlayStation";
  if (kind === "store") return "Store";
  if (kind === "topups") return "Wallet top-ups";
  if (kind === "debt") return "Debt collection";
  return "Shift invoices";
}

function belongsToShift(item: BillingTransaction, shift: Shift) {
  if (item.shiftId != null) return Number(item.shiftId) === Number(shift.id);
  const time = new Date(item.occurredAt).getTime();
  const start = new Date(shift.openedAt).getTime();
  if (Number.isNaN(time) || Number.isNaN(start)) return false;
  const end = shift.closedAt ? new Date(shift.closedAt).getTime() : Date.now() + 60_000;
  return time >= start && time <= end;
}

function matchesShiftDetail(item: BillingTransaction, kind: ShiftDetailKind) {
  if (kind === "all") {
    return ["Session", "Round", "Store", "WalletTopUp", "DebtPayment"].includes(item.type);
  }
  if (kind === "sessions") {
    return item.type === "Session" && !isPlayStationTransaction(item);
  }
  if (kind === "rounds") {
    return item.type === "Round" && !isPlayStationTransaction(item);
  }
  if (kind === "playstation") {
    return (
      (item.type === "Session" || item.type === "Round") &&
      isPlayStationTransaction(item)
    );
  }
  if (kind === "store") return item.type === "Store";
  if (kind === "topups") return item.type === "WalletTopUp";
  return item.type === "DebtPayment";
}

function toBreakdownItem(item: BillingTransaction): BreakdownDetailItem {
  const store = item.type === "Store";
  const startLabel = item.startTime
    ? `Start ${new Date(item.startTime).toLocaleString("en-GB")}`
    : "";
  const extra = store
    ? item.details && item.details !== item.typeLabel
      ? item.details
      : ""
    : startLabel;
  return {
    id: item.id,
    customer: item.customer,
    subtitle: store ? item.typeLabel || "Store sale" : item.details || item.typeLabel,
    extra,
    occurredAt: item.occurredAt,
    cash: Number(item.cashMovement || 0),
    wallet: Number(item.walletPaid || 0),
    debt: Number(item.debtAdded || 0),
    payment: item.payment,
    products: item.products || [],
  };
}

type Player = {
  id: number;
  name: string;
  username: string;
  debtBalance: number;
  walletBalance?: number;
  image?: string | null;
  createdAt?: string;
  lastDebtAt?: string | null;
};

type MemberDebtReceiptItem = {
  id: number;
  type: string;
  label: string;
  amount: number;
  originalAmount: number;
  createdAt: string;
  sessionId: number | null;
};

type MemberDebtReceipt = {
  playerId: number;
  playerName: string;
  username: string;
  paidAt: string;
  currency: string;
  previousDebt: number;
  cashPaid: number;
  remainingDebt: number;
  items: MemberDebtReceiptItem[];
};

const expenseCategories = [
  "Stock purchase",
  "Cleaning",
  "Maintenance",
  "Internet",
  "Electricity",
  "Wages",
  "Other expenses",
] as const;

function normalizeNumber(value: string) {
  const digitMap: Record<string, string> = {
    "\u0660": "0",
    "\u0661": "1",
    "\u0662": "2",
    "\u0663": "3",
    "\u0664": "4",
    "\u0665": "5",
    "\u0666": "6",
    "\u0667": "7",
    "\u0668": "8",
    "\u0669": "9",
    "\u06F0": "0",
    "\u06F1": "1",
    "\u06F2": "2",
    "\u06F3": "3",
    "\u06F4": "4",
    "\u06F5": "5",
    "\u06F6": "6",
    "\u06F7": "7",
    "\u06F8": "8",
    "\u06F9": "9",
  };

  let normalized = value
    .split("")
    .map((c) => digitMap[c] ?? c)
    .join("")
    .replace(",", ".")
    .replace(/[^\d.]/g, "");

  const parts = normalized.split(".");
  if (parts.length > 1) normalized = `${parts[0]}.` + parts.slice(1).join("");
  return normalized;
}

function money(n: number) {
  return `${Math.round(Number(n || 0)).toLocaleString("fr-FR")} DA`;
}

function receiptMoney(n: number, currency = "DA") {
  return `${Number(n || 0).toFixed(2)} ${currency}`;
}

function formatReceiptClock(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function escapeReceiptHtml(value: string) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function printMemberDebtReceipt(receipt: MemberDebtReceipt) {
  const popup = window.open("", "noxus-debt-receipt", "width=420,height=720");
  if (!popup) return;
  const itemRows = receipt.items
    .map(
      (item) =>
        `<div class="row"><span>${escapeReceiptHtml(item.label)}<small>${escapeReceiptHtml(formatReceiptClock(item.createdAt))}</small></span><b>${receiptMoney(item.amount, receipt.currency)}</b></div>`,
    )
    .join("");
  popup.document.write(`<!doctype html><html><head><title>Noxus Arena debt receipt</title><style>
      body{font-family:Segoe UI,Arial,sans-serif;background:#111;color:#fff;margin:0;padding:24px}
      h1{font-size:18px;margin:0 0 4px} p{margin:6px 0;color:#bbb;font-size:13px}
      .row{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid #333}
      .row span{display:flex;flex-direction:column;gap:2px} small{color:#888;font-size:11px}
      .total{font-size:20px;font-weight:800;color:#16d878;margin-top:14px}
    </style></head><body>
    <h1>Noxus Arena</h1>
    <p>Member debt receipt</p>
    <div class="row"><span>Member</span><b>${escapeReceiptHtml(receipt.playerName)}</b></div>
    <div class="row"><span>Username</span><b>@${escapeReceiptHtml(receipt.username)}</b></div>
    <div class="row"><span>Paid at</span><b>${escapeReceiptHtml(formatReceiptClock(receipt.paidAt))}</b></div>
    <p>Debt items</p>
    ${itemRows || `<div class="row"><span>Outstanding debt</span><b>${receiptMoney(receipt.previousDebt, receipt.currency)}</b></div>`}
    <div class="row"><span>Previous debt</span><b>${receiptMoney(receipt.previousDebt, receipt.currency)}</b></div>
    <div class="row"><span>Cash paid</span><b>${receiptMoney(receipt.cashPaid, receipt.currency)}</b></div>
    <div class="row"><span>Remaining</span><b>${receiptMoney(receipt.remainingDebt, receipt.currency)}</b></div>
    <div class="total">${receiptMoney(receipt.cashPaid, receipt.currency)}</div>
    </body></html>`);
  popup.document.close();
  popup.focus();
  popup.print();
}

function transactionBadge(item: BillingTransaction) {
  if (Number(item.debtAdded || 0) > 0 || item.payment === "Wallet + Debt") return "DEBT";
  if (item.type === "DebtPayment") return "DEBT_PAYMENT";
  return "CASH";
}

function ledgerTime(item: BillingTransaction) {
  const time = new Date(item.occurredAt).getTime();
  // Debt payments are saved one hour behind the local app time.
  // Correct them in the ledger so settlement stays in its real place.
  return item.type === "DebtPayment" ? time + 60 * 60 * 1000 : time;
}

function ledgerDate(item: BillingTransaction) {
  return new Date(ledgerTime(item));
}

function formatDate(value?: string | null) {
  return value ? new Date(value).toLocaleString("en-GB") : "-";
}

function friendlyError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "");
  if (message.includes("SHIFT_ALREADY_OPEN"))
    return "An open shift already exists.";
  if (message.includes("SHIFT_REQUIRED"))
    return "Open a shift before performing any financial operation.";
  if (message.includes("NO_OPEN_SHIFT")) return "No open shift.";
  if (message.includes("SHIFT_OWNED_BY_ANOTHER_STAFF"))
    return "This shift belongs to another cashier and must be closed by its owner.";
  if (message.includes("Invalid opening cash")) return "Opening cash is invalid.";
  if (message.includes("Invalid actual cash")) return "Actual cash is invalid.";
  return "Unable to perform operation.";
}

export default function Billing() {
  const { dir, t } = useLanguage();
  const api = window.api;

  const [current, setCurrent] = useState<StaffUser | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [expenseTotalCount, setExpenseTotalCount] = useState(0);
  const [loadingMoreExpenses, setLoadingMoreExpenses] = useState(false);
  const [currentShift, setCurrentShift] = useState<Shift | null>(null);
  const [shiftHistory, setShiftHistory] = useState<Shift[]>([]);
  const [transactionData, setTransactionData] =
    useState<BillingTransactionsData>({ transactions: [], staff: [] });
  const [players, setPlayers] = useState<Player[]>([]);
  const [settlingPlayer, setSettlingPlayer] = useState<Player | null>(null);
  const [settleAmount, setSettleAmount] = useState("0");
  const [clearingPlayer, setClearingPlayer] = useState<Player | null>(null);
  const [clearAmount, setClearAmount] = useState("0");
  const [debtReceipt, setDebtReceipt] = useState<MemberDebtReceipt | null>(null);
  const [shiftDetail, setShiftDetail] = useState<ShiftDetailKind | null>(null);
  const [shiftDebtOpen, setShiftDebtOpen] = useState(false);
  const [ledgerDetail, setLedgerDetail] = useState<BillingTransaction | null>(null);
  const [ledgerVisibleCount, setLedgerVisibleCount] = useState(50);
  const [loadingMoreInvoices, setLoadingMoreInvoices] = useState(false);
  const [loadingInvoices, setLoadingInvoices] = useState(false);
  const [selectedInvoiceDay, setSelectedInvoiceDay] = useState("");
  const invoiceLoadVersion = useRef(0);
  const [invoiceOffset, setInvoiceOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [shiftSaving, setShiftSaving] = useState(false);
  const [error, setError] = useState("");

  const [openingCash, setOpeningCash] = useState("0");
  const [actualCash, setActualCash] = useState("0");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Other expenses");
  const [amount, setAmount] = useState("0");
  const [note, setNote] = useState("");
  const [typeFilter, setTypeFilter] = useState("All");
  const [paymentFilter, setPaymentFilter] = useState("All");
  const [transactionSearch, setTransactionSearch] = useState("");
  const [ledgerTab, setLedgerTab] = useState<"ALL" | "PAID" | "DEBT">("ALL");
  const canEdit = useMemo(() => isAdmin(current), [current]);
  const ownsCurrentShift = useMemo(
    () =>
      Boolean(
        current &&
        currentShift &&
        Number(current.id) === Number(currentShift.staffUserId),
      ),
    [current, currentShift],
  );
  const canAddExpense = Boolean(current && ownsCurrentShift);
  const canCloseCurrentShift = Boolean(current && (ownsCurrentShift || canEdit));

  function invoicePageQuery(day: string, offset: number) {
    return {
      range: "custom" as const,
      start: day || "2000-01-01",
      end: day || "2100-12-31",
      limit: 50,
      offset,
      newestFirst: true,
    };
  }

  async function loadInvoicesForDay(day: string) {
    const requestVersion = ++invoiceLoadVersion.current;
    setSelectedInvoiceDay(day);
    setLoadingMoreInvoices(false);
    setLoadingInvoices(true);
    setLedgerVisibleCount(50);
    setInvoiceOffset(0);
    setTransactionData({ transactions: [], staff: [], totalCount: 0 });
    try {
      const page = await api.getBillingTransactions(invoicePageQuery(day, 0));
      if (requestVersion !== invoiceLoadVersion.current) return;
      setTransactionData(page);
      setInvoiceOffset(page.transactions.length);
    } catch (loadError) {
      if (requestVersion === invoiceLoadVersion.current) {
        console.error(loadError);
        setError("Unable to load invoices for this day");
      }
    } finally {
      if (requestVersion === invoiceLoadVersion.current) setLoadingInvoices(false);
    }
  }

  async function loadAll(showLoading = false) {
    const requestVersion = ++invoiceLoadVersion.current;
    setLoadingInvoices(true);
    setLoadingMoreInvoices(false);
    try {
      if (showLoading) setLoading(true);
      setError("");

      const [staffUser, s, e, activeShift, history, playerRows] = await Promise.all([
        loadCurrentStaff(api),
        api.getBillingSummary(),
        api.getExpenses({ limit: 50, offset: 0 }),
        api.getCurrentShift(),
        api.getShiftHistory(),
        api.getPlayers ? api.getPlayers() : Promise.resolve([]),
      ]);

      setCurrent(staffUser);
      setSummary(s);
      setExpenses(e.items || []);
      setExpenseTotalCount(Number(e.total || 0));
      setCurrentShift(activeShift);
      setShiftHistory(history);
      setPlayers(playerRows || []);

      if (activeShift) {
        setActualCash(String(Number(activeShift.expectedCash || 0).toFixed(2)));
      } else if (history.length > 0 && history[0].actualCash !== null) {
        setOpeningCash(String(Number(history[0].actualCash || 0).toFixed(2)));
      }

      try {
        const transactions = await api.getBillingTransactions({
          ...invoicePageQuery(selectedInvoiceDay, 0),
        });
        if (requestVersion === invoiceLoadVersion.current) {
          setTransactionData(transactions);
          setInvoiceOffset(transactions.transactions.length);
          setLedgerVisibleCount(50);
        }
      } catch (txError) {
        if (requestVersion !== invoiceLoadVersion.current) return;
        console.error(txError);
        if (handleUnauthorized(txError)) return;
        setError("Unable to load billing data");
      }
    } catch (e) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Unable to load billing data");
    } finally {
      if (requestVersion === invoiceLoadVersion.current) setLoadingInvoices(false);
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const netCash = useMemo(() => Number(summary?.netCash || 0), [summary]);

  const filteredTransactions = useMemo(() => {
    const search = transactionSearch.trim().toLowerCase();
    return transactionData.transactions.filter((item) => {
      if (typeFilter !== "All" && item.type !== typeFilter) return false;
      if (paymentFilter !== "All" && item.payment !== paymentFilter)
        return false;
      if (
        search &&
        !`${item.customer} ${item.details} ${item.staffName}`
          .toLowerCase()
          .includes(search)
      )
        return false;
      return true;
    });
  }, [
    paymentFilter,
    transactionData.transactions,
    transactionSearch,
    typeFilter,
  ]);

  const transactionTotals = useMemo(
    () =>
      filteredTransactions.reduce(
        (totals, item) => {
          totals.revenue += Number(item.revenue || 0);
          totals.cashMovement += Number(item.cashMovement || 0);
          totals.cashIn += Math.max(0, Number(item.cashMovement || 0));
          totals.wallet += Number(item.walletPaid || 0);
          totals.debt += Number(item.debtAdded || 0);
          if (item.type === "Expense")
            totals.expenses += Number(item.amount || 0);
          return totals;
        },
        {
          revenue: 0,
          cashIn: 0,
          cashMovement: 0,
          wallet: 0,
          debt: 0,
          expenses: 0,
        },
      ),
    [filteredTransactions],
  );

  const debtMembers = useMemo(
    () =>
      [...players]
        .filter((player) => Math.round(Number(player.debtBalance || 0)) > 0)
        .sort((a, b) => {
          const timeA = new Date(a.lastDebtAt || a.createdAt || 0).getTime();
          const timeB = new Date(b.lastDebtAt || b.createdAt || 0).getTime();
          const safeA = Number.isFinite(timeA) ? timeA : 0;
          const safeB = Number.isFinite(timeB) ? timeB : 0;
          if (safeA !== safeB) return safeB - safeA;
          return Number(b.id || 0) - Number(a.id || 0);
        }),
    [players],
  );
  const outstandingDebtTotal = useMemo(
    () => debtMembers.reduce((total, player) => total + Number(player.debtBalance || 0), 0),
    [debtMembers],
  );

  const shiftDetailItems = useMemo(() => {
    if (!currentShift || !shiftDetail) return [];
    const groups = new Map<
      string,
      {
        id: string;
        customer: string;
        cash: number;
        wallet: number;
        debt: number;
        count: number;
        occurredAt: string;
        latestTime: number;
        types: Set<string>;
      }
    >();

    for (const item of transactionData.transactions) {
      if (!belongsToShift(item, currentShift) || !matchesShiftDetail(item, shiftDetail)) {
        continue;
      }
      const customer = item.customer?.trim() || "Guest";
      const key = customer.toLowerCase();
      const time = ledgerTime(item);
      const group = groups.get(key) || {
        id: `player-${key}`,
        customer,
        cash: 0,
        wallet: 0,
        debt: 0,
        count: 0,
        occurredAt: item.occurredAt,
        latestTime: time,
        types: new Set<string>(),
      };
      group.cash += Number(item.cashMovement || 0);
      group.wallet += Number(item.walletPaid || 0);
      group.debt += Number(item.debtAdded || 0);
      group.count += 1;
      group.types.add(item.typeLabel || item.type);
      if (time >= group.latestTime) {
        group.latestTime = time;
        group.occurredAt = item.occurredAt;
      }
      groups.set(key, group);
    }

    return [...groups.values()]
      .sort((a, b) => b.latestTime - a.latestTime || a.customer.localeCompare(b.customer))
      .map((group) => ({
        id: group.id,
        customer: group.customer,
        subtitle:
          group.count === 1
            ? [...group.types][0] || shiftDetailTitle(shiftDetail)
            : `${group.count} payments · ${[...group.types].slice(0, 2).join(", ")}`,
        extra: `Last ${new Date(group.occurredAt).toLocaleString("en-GB")}`,
        occurredAt: group.occurredAt,
        cash: group.cash,
        wallet: group.wallet,
        debt: group.debt,
        payment: "Total",
      }));
  }, [currentShift, shiftDetail, transactionData.transactions]);

  const shiftDebtPeople = useMemo(() => {
    if (!currentShift) return [];
    const groups = new Map<
      string,
      { name: string; amount: number; items: BillingTransaction[] }
    >();
    for (const item of transactionData.transactions) {
      const amount = Number(item.debtAdded || 0);
      if (amount <= 0 || !belongsToShift(item, currentShift)) continue;
      const name = item.customer?.trim() || "Guest";
      const key = name.toLowerCase();
      const group = groups.get(key) || { name, amount: 0, items: [] };
      group.amount += amount;
      group.items.push(item);
      groups.set(key, group);
    }
    return [...groups.values()]
      .map((group) => ({
        ...group,
        items: [...group.items].sort((a, b) => ledgerTime(b) - ledgerTime(a)),
        latestAt: group.items.reduce(
          (latest, item) => Math.max(latest, ledgerTime(item)),
          0,
        ),
      }))
      .sort(
        (a, b) =>
          b.latestAt - a.latestAt ||
          b.amount - a.amount ||
          a.name.localeCompare(b.name),
      );
  }, [currentShift, transactionData.transactions]);

  const ledgerRows = useMemo(() => {
    return filteredTransactions
      .filter((item) => {
        const badge = transactionBadge(item);
        if (ledgerTab === "DEBT" && badge !== "DEBT") return false;
        if (ledgerTab === "PAID" && badge === "DEBT") return false;
        return true;
      })
      .map((item) => {
        const badge = transactionBadge(item);
        return {
          item,
          time: ledgerTime(item),
          priority: badge === "CASH" || badge === "DEBT_PAYMENT" ? 0 : 1,
        };
      })
      .sort((a, b) => b.time - a.time || a.priority - b.priority)
      .map(({ item }) => item);
  }, [filteredTransactions, ledgerTab]);

  const visibleLedgerRows = useMemo(
    () => ledgerRows.slice(0, ledgerVisibleCount),
    [ledgerRows, ledgerVisibleCount],
  );

  async function loadMoreInvoices() {
    if (loadingInvoices || loadingMoreInvoices || invoiceOffset >= Number(transactionData.totalCount || 0)) return;
    const requestVersion = invoiceLoadVersion.current;
    try {
      setLoadingMoreInvoices(true);
      const page = await api.getBillingTransactions({
        ...invoicePageQuery(selectedInvoiceDay, invoiceOffset),
      });
      if (invoiceLoadVersion.current !== requestVersion) return;
      const incoming = page.transactions || [];
      setTransactionData((currentData) => {
        const byId = new Map(currentData.transactions.map((item) => [item.id, item]));
        for (const item of incoming) byId.set(item.id, item);
        return { ...page, transactions: [...byId.values()] };
      });
      setInvoiceOffset(incoming.length ? invoiceOffset + incoming.length : Number(page.totalCount || 0));
      setLedgerVisibleCount((count) => count + incoming.length);
    } catch (loadError) {
      if (invoiceLoadVersion.current !== requestVersion) return;
      console.error(loadError);
      setError("Unable to load more invoices");
    } finally {
      if (invoiceLoadVersion.current === requestVersion) setLoadingMoreInvoices(false);
    }
  }

  async function loadMoreExpenses() {
    if (loadingMoreExpenses || expenses.length >= expenseTotalCount) return;
    try {
      setLoadingMoreExpenses(true);
      const page = await api.getExpenses({ limit: 50, offset: expenses.length });
      setExpenses((currentRows) => [...currentRows, ...(page.items || [])]);
    } catch (loadError) {
      console.error(loadError);
      setError("Unable to load more expenses");
    } finally {
      setLoadingMoreExpenses(false);
    }
  }

  async function openShift(event: FormEvent) {
    event.preventDefault();
    if (!current) {
      window.alert("Sign in from the Staff page first.");
      window.location.hash = "#/staff";
      return;
    }

    try {
      setShiftSaving(true);
      setError("");
      await api.openShift({ openingCash: Number(openingCash || 0) });
      await loadAll(true);
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError(friendlyError(e));
    } finally {
      setShiftSaving(false);
    }
  }

  async function closeShift(event: FormEvent) {
    event.preventDefault();
    if (!(await window.noxusConfirm("Close the shift and confirm actual cash?"))) return;

    try {
      setShiftSaving(true);
      setError("");
      await api.closeShift({ actualCash: Number(actualCash || 0) });
      await loadAll(true);
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError(friendlyError(e));
    } finally {
      setShiftSaving(false);
    }
  }

  async function addExpense(event: FormEvent) {
    event.preventDefault();

    if (!canAddExpense) {
      setError("Your shift must be open before adding an expense.");
      return;
    }

    try {
      setSaving(true);
      setError("");
      await api.addExpense({
        title: title.trim(),
        category: category.trim(),
        amount: Number(amount || 0),
        note: note.trim(),
      });

      setTitle("");
      setCategory("Other expenses");
      setAmount("0");
      setNote("");
      await loadAll(true);
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError(friendlyError(e));
    } finally {
      setSaving(false);
    }
  }

  async function removeExpense(id: number) {
    if (!canEdit) {
      window.alert("Deleting expenses is Admin only.");
      window.location.hash = "#/staff";
      return;
    }
    if (!(await window.noxusConfirm("Delete expense?"))) return;

    try {
      setError("");
      await api.deleteExpense(id);
      await loadAll(true);
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Unable to delete expense");
    }
  }


  async function settleMemberDebt(event: FormEvent) {
    event.preventDefault();
    if (!settlingPlayer) return;
    const amountToPay = Number(settleAmount || settlingPlayer.debtBalance || 0);
    if (!Number.isFinite(amountToPay) || amountToPay <= 0) {
      setError("Enter a valid amount to settle the debt");
      return;
    }
    try {
      setSaving(true);
      setError("");
      const result = await api.payPlayerDebt({
        playerId: settlingPlayer.id,
        amount: Math.min(amountToPay, Number(settlingPlayer.debtBalance || 0)),
        note: "Settled from Billing Member Debt",
      });
      setSettlingPlayer(null);
      setSettleAmount("0");
      if (result?.receipt) setDebtReceipt(result.receipt as MemberDebtReceipt);
      await loadAll(true);
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Unable to settle member debt");
    } finally {
      setSaving(false);
    }
  }

  function openClearMemberDebt(member: Player) {
    if (!canEdit) {
      window.alert("Clearing debt without payment is Admin only.");
      window.location.hash = "#/staff";
      return;
    }
    setSettlingPlayer(null);
    setClearingPlayer(member);
    setClearAmount(String(Math.round(Number(member.debtBalance || 0))));
  }

  async function clearMemberDebt(event: FormEvent) {
    event.preventDefault();
    if (!clearingPlayer) return;
    if (!canEdit) {
      window.alert("Clearing debt without payment is Admin only.");
      window.location.hash = "#/staff";
      return;
    }

    const remaining = Number(clearingPlayer.debtBalance || 0);
    const amountToClear = Number(clearAmount || remaining);
    if (!Number.isFinite(amountToClear) || amountToClear <= 0) {
      setError("Enter a valid amount to clear");
      return;
    }
    if (amountToClear > remaining) {
      setError("Clear amount cannot exceed remaining debt");
      return;
    }

    if (
      !(await window.noxusConfirm(
        `Clear ${money(amountToClear)} from ${clearingPlayer.name}'s debt?\n\nThis will NOT count as cash, sales, or revenue.`,
      ))
    ) {
      return;
    }

    try {
      setSaving(true);
      setError("");
      await api.writeOffPlayerDebt({
        playerId: clearingPlayer.id,
        amount: amountToClear,
        note: "Debt cleared from Billing without collection",
      });
      setClearingPlayer(null);
      setClearAmount("0");
      if (settlingPlayer?.id === clearingPlayer.id) {
        setSettlingPlayer(null);
        setSettleAmount("0");
      }
      await loadAll(true);
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError(
        e instanceof Error ? e.message : "Unable to clear member debt",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6" dir={dir} >
      <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between" >
        <div>
          <p className="mb-2 text-sm text-violet-300" >{t("business")}</p>
          <h1 className="text-3xl font-semibold" >{t("billing")}</h1>
          <p className="mt-2 text-sm text-white/45" >
            {current ? `Current staff: ${current.name}` : "Not signed in"}
          </p>
        </div>

        <button className="flex h-11 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-4 text-sm"
          type="button"
          onClick={() => void loadAll(true)}
          
        >
          <RefreshCw className={loading ? "animate-spin" : ""} size={17}  />
          Refresh
        </button>
      </section>

      {error && (
        <div className="rounded-lg border border-rose-400/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-200" >
          {error}
        </div>
      )}

      <section className="rounded-xl border border-violet-400/20 bg-[#0c101d]" >
        <div className="flex items-center gap-3 border-b border-white/[0.08] p-5" >
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-500/10 text-violet-300" >
            <Clock3 size={19} />
          </div>
          <div>
            <h2 className="font-semibold" >{t("currentShift")}</h2>
          </div>
        </div>

        {!currentShift ? (
          <form className="grid gap-4 p-5 lg:grid-cols-[1fr_240px_auto] lg:items-end"
            onSubmit={openShift}
            
          >
            <div>
              <p className="text-sm font-medium" >{t("noOpenShift")}</p>
              <p className="mt-1 text-xs text-white/35" >
                Open one shift for the current cashier before recording cash transactions.
              </p>
            </div>
            <label className="space-y-2" >
              <span className="text-xs text-white/45" >
                {t("startCash")}
              </span>
              <input className={fieldClass}
                dir="ltr"
                value={openingCash}
                onChange={(e) =>
                  setOpeningCash(normalizeNumber(e.target.value))
                }
                
                disabled={!current || shiftSaving}
              />
            </label>
            <button className="flex h-11 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-5 text-sm font-medium disabled:opacity-50"
              type="submit"
              disabled={!current || shiftSaving}
              
            >
              {shiftSaving ? (
                <RefreshCw className="animate-spin" size={17}  />
              ) : (
                <LogIn size={17} />
              )}
              {t("openShift")}
            </button>
          </form>
        ) : (
          <div className="space-y-5 p-5" >
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between" >
              <div className="flex items-center gap-3" >
                <UserRound className="text-violet-300" size={18}  />
                <div>
                  <p className="font-medium" >{currentShift.staffName}</p>
                  <p className="mt-1 text-xs text-white/35" >
                    {t("started")}: {formatDate(currentShift.openedAt)}
                  </p>
                </div>
              </div>
              <span className="w-fit rounded-full bg-emerald-500/10 px-3 py-1 text-xs text-emerald-300" >
                {t("shiftOpen")}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" >
              <div className="rounded-lg bg-white/[0.03] p-4" >
                <div className="flex items-center gap-2" >
                  <Banknote className="text-emerald-300" size={16}  />
                  <p className="text-xs text-white/35" >Cash</p>
                </div>
                <p className="mt-2 text-lg font-semibold text-emerald-300" dir="ltr" >
                  {money(Number(currentShift.cashCollected || 0))}
                </p>
              </div>
              <div className="rounded-lg bg-white/[0.03] p-4" >
                <div className="flex items-center gap-2" >
                  <Wallet className="text-sky-300" size={16}  />
                  <p className="text-xs text-white/35" >Wallet</p>
                </div>
                <p className="mt-2 text-lg font-semibold text-sky-300" dir="ltr" >
                  {money(Number(currentShift.walletCharged || 0))}
                </p>
              </div>
              <button className="cursor-pointer rounded-lg border border-amber-400/25 bg-amber-500/[0.08] p-4 text-left transition hover:border-amber-300/50 hover:bg-amber-500/[0.14]"
                type="button"
                onClick={() => setShiftDebtOpen(true)}
                
              >
                <div className="flex items-center justify-between gap-2" >
                  <div className="flex items-center gap-2" >
                    <CreditCard className="text-amber-300" size={16}  />
                    <p className="text-xs text-amber-100/80" >Debt</p>
                  </div>
                  <span className="rounded bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-200" >
                    OPEN
                  </span>
                </div>
                <p className="mt-2 text-lg font-semibold text-amber-300" dir="ltr" >
                  {money(Number(currentShift.debtAdded || 0))}
                </p>
                <p className="mt-1 text-[10px] text-amber-100/55" >Tap to see who took debt</p>
              </button>
            </div>

            <div className="overflow-x-auto rounded-lg border border-white/[0.08]" >
              <table className="w-full min-w-[560px] text-sm" >
                <thead className="text-xs text-white/40" >
                  <tr className="border-b border-white/[0.08]" >
                    <th className="p-3 text-left font-medium" >Shift breakdown</th>
                    <th className="p-3 text-right font-medium" >Cash</th>
                    <th className="p-3 text-right font-medium" >Wallet</th>
                    <th className="p-3 text-right font-medium" >Debt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]" >
                  {([
                    { kind: "sessions" as const, label: "Timed sessions", cash: currentShift.timedSessionCash ?? currentShift.sessionCash, wallet: currentShift.timedSessionWallet, debt: currentShift.timedSessionDebt },
                    { kind: "rounds" as const, label: `Fixed rounds (${Number(currentShift.roundCount || 0)})`, cash: currentShift.roundCash, wallet: currentShift.roundWallet, debt: currentShift.roundDebt },
                    { kind: "playstation" as const, label: `PlayStation (${Number(currentShift.playstationCount || 0)})`, cash: currentShift.playstationCash, wallet: currentShift.playstationWallet, debt: currentShift.playstationDebt },
                    { kind: "store" as const, label: "Store", cash: currentShift.storeCash, wallet: currentShift.storeWallet, debt: currentShift.storeDebt },
                    { kind: "topups" as const, label: "Wallet top-ups", cash: currentShift.walletTopUps, wallet: 0, debt: 0 },
                    { kind: "debt" as const, label: "Debt collection", cash: Number(currentShift.guestDebtCash || 0) + Number(currentShift.playerDebtCash || 0), wallet: 0, debt: 0 },
                  ]).map((row) => (
                    <tr className="cursor-pointer hover:bg-white/[0.05]"
                      key={row.kind}
                      
                      onClick={() => setShiftDetail(row.kind)}
                    >
                      <td className="p-3 text-white/70" >{row.label}</td>
                      <td className="p-3 text-right text-emerald-300" dir="ltr" >{money(Number(row.cash || 0))}</td>
                      <td className="p-3 text-right text-sky-300" dir="ltr" >{money(Number(row.wallet || 0))}</td>
                      <td className="p-3 text-right text-amber-300" dir="ltr" >{money(Number(row.debt || 0))}</td>
                    </tr>
                  ))}
                  <tr className="cursor-pointer bg-white/[0.03] font-semibold hover:bg-white/[0.06]"
                    
                    onClick={() => setShiftDetail("all")}
                  >
                    <td className="p-3" >Total</td>
                    <td className="p-3 text-right text-emerald-300" dir="ltr" >{money(Number(currentShift.cashCollected || 0))}</td>
                    <td className="p-3 text-right text-sky-300" dir="ltr" >{money(Number(currentShift.walletCharged || 0))}</td>
                    <td className="p-3 text-right text-amber-300" dir="ltr" >{money(Number(currentShift.debtAdded || 0))}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-white/35" >Click a line to see customer names, devices, and products.</p>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" >
              {[
                [t("startCash"), currentShift.openingCash, "text-white"],
                [t("expenses"), currentShift.expenses, "text-rose-300"],
                [t("storeSales"), Number(currentShift.storeSales ?? currentShift.storeCash ?? 0), "text-emerald-300"],
                [t("expectedCash"), currentShift.expectedCash, "text-amber-300"],
              ].map(([label, value, color]) => (
                <div className="rounded-lg bg-white/[0.03] p-4"
                  key={String(label)}
                  
                >
                  <p className="text-xs text-white/35" >{label}</p>
                  <p className={`mt-2 text-sm font-semibold ${color}`}
                    dir="ltr"
                    
                  >
                    {money(Number(value))}
                  </p>
                </div>
              ))}
            </div>

            <div className="grid gap-4 rounded-lg border border-amber-400/15 bg-amber-500/[0.05] p-4 lg:grid-cols-[1fr_240px_auto] lg:items-end" >
              <div>
                <p className="text-xs text-white/40" >{t("expectedCash")}</p>
                <p className="mt-1 text-2xl font-semibold text-amber-300"
                  dir="ltr"
                  
                >
                  {money(currentShift.expectedCash)}
                </p>
                {!ownsCurrentShift && (
                  <p className="mt-2 text-xs text-rose-300" >
                    The shift belongs to {currentShift.staffName} and another staff member cannot
                    close it.
                  </p>
                )}
              </div>
              <label className="space-y-2" >
                <span className="text-xs text-white/45" >
                  {t("actualCash")}
                </span>
                <input className={fieldClass}
                  dir="ltr"
                  value={actualCash}
                  onChange={(e) =>
                    setActualCash(normalizeNumber(e.target.value))
                  }
                  
                  disabled={!ownsCurrentShift || shiftSaving}
                />
              </label>
              <form onSubmit={closeShift}>
                <button className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-rose-600 px-5 text-sm font-medium disabled:opacity-50"
                  type="submit"
                  disabled={!ownsCurrentShift || shiftSaving}
                  
                >
                  {shiftSaving ? (
                    <RefreshCw className="animate-spin" size={17}  />
                  ) : (
                    <LogOut size={17} />
                  )}
                  {t("closeShift")}
                </button>
              </form>
            </div>
          </div>
        )}
      </section>

      <section className="billing-ledger-redesign" >
        <div className="mb-3 grid grid-cols-1 gap-3 lg:grid-cols-4" >
          <TopMetric iconClass="bg-emerald-500/10 text-emerald-400 shadow-[0_0_24px_rgba(16,185,129,.18)]" icon={<Banknote size={18} />} title="TOTAL REVENUE" value={money(Number(summary?.earnedRevenue || transactionTotals.revenue))} />
          <TopMetric iconClass="bg-blue-500/10 text-blue-400 shadow-[0_0_24px_rgba(59,130,246,.18)]" icon={<FileText size={18} />} title="TOTAL INVOICES" value={String(transactionData.totalCount ?? filteredTransactions.length)} />
          <TopMetric iconClass="bg-amber-500/10 text-amber-400 shadow-[0_0_24px_rgba(245,158,11,.18)]" icon={<Clock3 size={18} />} title="OUTSTANDING DEBT" value={money(outstandingDebtTotal)} />
          <TopMetric iconClass="bg-red-500/10 text-red-300 shadow-[0_0_24px_rgba(239,68,68,.14)]" icon={<Users size={18} />} title="DEBT MEMBERS" value={String(debtMembers.length)} />
        </div>

        <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_282px]" >
          <article className="billCard overflow-hidden" >
            <div className="flex flex-col gap-3 border-b border-white/10 p-3 lg:flex-row lg:items-center lg:justify-between" >
              <div className="flex items-start gap-2" ><FileText className="mt-1 text-white/75" size={16} /><div><h2 className="text-[13px] font-black leading-none" >Sales Ledger</h2><p className="tiny muted mt-1" >Search invoices and reprint receipts.</p></div></div>
              <div className="flex flex-wrap gap-2" >
                <label className="flex h-9 items-center gap-2 rounded-lg border border-white/10 bg-[#090a0c] px-3" title="Filter invoices by day">
                  <input className="w-[145px] border-0 bg-transparent p-0 text-sm text-white outline-none [color-scheme:dark]" aria-label="Filter invoices by day" type="date" value={selectedInvoiceDay} onChange={(event) => void loadInvoicesForDay(event.target.value)} />
                </label>
                {selectedInvoiceDay && <button className="billPill border border-white/10 text-white/70" type="button" onClick={() => void loadInvoicesForDay("")}>All days</button>}
                <label className="flex h-9 w-[185px] items-center gap-2 rounded-lg border border-white/10 bg-[#090a0c] px-3" ><Search className="text-white/55" size={15} /><input className="w-full border-0 bg-transparent p-0 text-white outline-none placeholder:text-white/35" value={transactionSearch} onChange={(e)=>setTransactionSearch(e.target.value)} placeholder="Search invoices..." /></label>
                <div className="flex rounded-lg border border-white/10 p-1" >{(["ALL","PAID","DEBT"] as const).map((item)=><button className={`billPill ${ledgerTab===item?"bg-white/14 text-white":"text-white/65"}`} key={item} type="button" onClick={()=>setLedgerTab(item)} >{item}</button>)}</div>
              </div>
            </div>
            <div className="billScroll max-h-[610px] overflow-auto" >
              {(loading || loadingInvoices) && <div className="p-6 muted" >Loading billing ledger...</div>}
              {!loading && !loadingInvoices && visibleLedgerRows.map((item) => {
                const badge = transactionBadge(item);
                return <div className="billRow flex cursor-pointer items-center gap-3 px-3 py-4 hover:bg-white/[0.04]" key={item.id}  onClick={() => setLedgerDetail(item)}>
                  <div className="min-w-0 flex-1" >
                    <div className="flex items-center gap-2" ><b className="text-[13px]" >{item.customer}</b><span className={`rounded px-2 py-1 text-[10px] font-black ${badgeClass(badge)}`} >{badge}</span></div>
                    <p className="tiny muted mt-1 truncate" >{item.id} - {ledgerDate(item).toLocaleString("en-GB")}</p>
                    <p className="tiny mt-1 truncate text-white/70" >{item.type === "Store" ? item.typeLabel : item.details}</p>
                  </div>
                  <b className={badge === "DEBT" ? "amount text-[15px]" : "text-[15px] text-white"} >{money(Math.max(Number(item.revenue || 0), Number(item.cashMovement || 0), Number(item.amount || 0), Number(item.debtAdded || 0)))}</b>
                  <button className="printBtn" type="button"  title="View details" onClick={(event) => { event.stopPropagation(); setLedgerDetail(item); }}><Printer size={14}/></button>
                </div>;
              })}
              {!loading && !loadingInvoices && !ledgerRows.length && <div className="p-6 muted">No invoices found for this filter.</div>}
              {!loading && !loadingInvoices && ledgerVisibleCount < ledgerRows.length && (
                <button className="billing-load-more" type="button" onClick={() => setLedgerVisibleCount((count) => count + 50)}>
                  Load 50 more invoices ({ledgerRows.length - ledgerVisibleCount} remaining)
                </button>
              )}
              {!loading && !loadingInvoices && invoiceOffset < Number(transactionData.totalCount || 0) && (
                <button className="billing-load-more" type="button" onClick={() => void loadMoreInvoices()} disabled={loadingMoreInvoices}>
                  {loadingMoreInvoices ? "Loading invoices..." : `Load next invoices (${Number(transactionData.totalCount || 0) - invoiceOffset} remaining)`}
                </button>
              )}
            </div>
          </article>

          <aside className="billCard overflow-hidden" >
            <div className="flex items-start justify-between border-b border-white/10 p-3" >
              <div className="flex items-start gap-2" ><UserRound className="mt-1" size={15} /><div><h2 className="text-[13px] font-black leading-none" >Member Debt</h2><p className="tiny muted mt-1" >Settle debt when a member pays at the counter.</p></div></div>
              <span className="rounded-md bg-amber-500/20 px-2 py-1 text-[10px] font-black text-amber-400" >{debtMembers.length}</span>
            </div>
            <div className="billScroll max-h-[660px] overflow-auto px-2 pb-2" >
              {debtMembers.map((member, i)=><div className="member flex items-center gap-3 py-3 first:border-t-0" key={member.id} >
                <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${["bg-sky-100","bg-amber-100","bg-cyan-100","bg-orange-100","bg-yellow-100","bg-slate-200","bg-violet-100","bg-rose-100"][i % 8]} text-slate-700`} ><UserRound size={18}/></div>
                <div className="min-w-0 flex-1" ><b className="block truncate text-[12px]" >{member.name}</b><span className="tiny muted block truncate" >@{member.username}</span></div>
                <div className="text-right" >
                  <b className="amount block text-[12px]" >{money(member.debtBalance)}</b>
                  <div className="mt-1 flex justify-end gap-1" >
                    <button className="greenBtn"
                      type="button"
                      onClick={() => {
                        setClearingPlayer(null);
                        setSettlingPlayer(member);
                        setSettleAmount(String(Math.round(Number(member.debtBalance || 0))));
                      }}
                      
                      disabled={saving}
                    >
                      SETTLE
                    </button>
                    <button className="clearBtn"
                      type="button"
                      onClick={() => openClearMemberDebt(member)}
                      
                      disabled={saving}
                      title="Clear full or partial debt without cash or revenue"
                    >
                      CLEAR
                    </button>
                  </div>
                </div>
              </div>)}
              {!debtMembers.length && <div className="p-5 muted" >No member debt.</div>}
            </div>
          </aside>
        </div>
      </section>

      <section className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]" >
        <article className="rounded-xl border border-white/[0.08] bg-[#0c101d] p-5" >
          <h2 className="font-semibold" >{t("overallSummary")}</h2>
          {!summary ? (
            <p className="mt-3 text-sm text-white/35" >{t("noData")}</p>
          ) : (
            <div className="mt-4 grid grid-cols-2 gap-3 text-sm" >
              <div className="rounded-lg bg-white/[0.03] p-4" >
                <p className="text-xs text-white/35" >{t("storeRevenue")}</p>
                <p className="mt-1 text-emerald-300" dir="ltr" >
                  {money(Number(summary.storeRevenue || 0))}
                </p>
              </div>
              <div className="rounded-lg bg-white/[0.03] p-4" >
                <p className="text-xs text-white/35" >{t("expenses")}</p>
                <p className="mt-1 text-rose-300" dir="ltr" >
                  {money(Number(summary.expenses || 0))}
                </p>
              </div>
              <div className="col-span-2 rounded-lg bg-white/[0.03] p-4" >
                <p className="text-xs text-white/35" >{t("netCash")}</p>
                <p className="mt-1 font-semibold text-amber-300" dir="ltr" >
                  {money(netCash)}
                </p>
              </div>
            </div>
          )}
        </article>

        <aside className="rounded-xl border border-violet-400/15 bg-[#0c101d]" >
          <div className="border-b border-white/[0.08] p-5" >
            <h2 className="font-semibold" >{t("addExpense")}</h2>
            <p className="mt-1 text-xs text-white/30" >
              Automatically recorded under the current cashier and shift
            </p>
          </div>
          <form className="space-y-4 p-5" onSubmit={addExpense} >
            <input className={fieldClass}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Expense title"
              
              disabled={!canAddExpense}
            />
            <select className={fieldClass}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              
              disabled={!canAddExpense}
            >
              {expenseCategories.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
            <input className={fieldClass}
              dir="ltr"
              value={amount}
              onChange={(e) => setAmount(normalizeNumber(e.target.value))}
              placeholder="Amount"
              
              disabled={!canAddExpense}
            />
            <input className={fieldClass}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note (optional)"
              
              disabled={!canAddExpense}
            />
            <button className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 text-sm font-medium disabled:opacity-50"
              type="submit"
              disabled={!canAddExpense || saving}
              
            >
              {saving ? (
                <RefreshCw className="animate-spin" size={17}  />
              ) : (
                <Plus size={17} />
              )}
              Add
            </button>
            {!canAddExpense && (
              <p className="text-center text-xs text-amber-300/80" >
                Open your shift first to add expenses.
              </p>
            )}
          </form>
        </aside>
      </section>

      <section className="rounded-xl border border-white/[0.08] bg-[#0c101d]" >
        <div className="flex items-center gap-3 border-b border-white/[0.08] p-5" >
          <History className="text-violet-300" size={18}  />
          <div>
            <h2 className="font-semibold" >Shift history</h2>
            <p className="mt-1 text-xs text-white/30" >Last 100 closed shifts</p>
          </div>
        </div>
        <div className="overflow-x-auto" >
          <table className="w-full min-w-[900px] text-sm" >
            <thead className="text-xs text-white/35" >
              <tr className="border-b border-white/[0.06]" >
                <th className="p-4 text-right font-medium" >Cashier</th>
                <th className="p-4 text-right font-medium" >Start</th>
                <th className="p-4 text-right font-medium" >End</th>
                <th className="p-4 text-right font-medium" >Opening</th>
                <th className="p-4 text-right font-medium" >Cash</th>
                <th className="p-4 text-right font-medium" >Wallet</th>
                <th className="p-4 text-right font-medium" >Debt</th>
                <th className="p-4 text-right font-medium" >Expected</th>
                <th className="p-4 text-right font-medium" >Actual</th>
                <th className="p-4 text-right font-medium" >Difference</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]" >
              {shiftHistory.map((shift) => (
                <tr key={shift.id}>
                  <td className="p-4 font-medium" >{shift.staffName}</td>
                  <td className="p-4 text-white/55" >
                    {formatDate(shift.openedAt)}
                  </td>
                  <td className="p-4 text-white/55" >
                    {formatDate(shift.closedAt)}
                  </td>
                  <td className="p-4" dir="ltr" >
                    {money(shift.openingCash)}
                  </td>
                  <td className="p-4 text-emerald-300" dir="ltr" >
                    {money(Number(shift.cashCollected || 0))}
                  </td>
                  <td className="p-4 text-sky-300" dir="ltr" >
                    {money(Number(shift.walletCharged || 0))}
                  </td>
                  <td className="p-4 text-amber-300" dir="ltr" >
                    {money(Number(shift.debtAdded || 0))}
                  </td>
                  <td className="p-4 text-amber-300" dir="ltr" >
                    {money(shift.expectedCash)}
                  </td>
                  <td className="p-4" dir="ltr" >
                    {money(Number(shift.actualCash || 0))}
                  </td>
                  <td className={`p-4 font-semibold ${differenceClass(Number(shift.difference || 0))}`}
                    dir="ltr"
                    
                  >
                    {money(Number(shift.difference || 0))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shiftHistory.length === 0 && (
            <div className="p-8 text-center text-sm text-white/35" >
              No closed shifts yet
            </div>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-white/[0.08] bg-[#0c101d]" >
        <div className="border-b border-white/[0.08] p-5" >
          <h2 className="font-semibold" >Expenses</h2>
          <p className="mt-1 text-xs text-white/30" >Expenses</p>
        </div>
        <div className="divide-y divide-white/[0.06]" >
          {expenses.map((expense) => (
            <div className="flex items-center justify-between gap-3 p-4"
              key={expense.id}
              
            >
              <div className="min-w-0" >
                <p className="truncate text-sm font-medium" >{expense.title}</p>
                <p className="mt-1 text-xs text-white/35" >
                  {expense.category} - {formatDate(expense.spentAt)}
                </p>
              </div>
              <div className="flex items-center gap-3" >
                <p className="text-sm font-semibold text-rose-300" dir="ltr" >
                  {money(Number(expense.amount || 0))}
                </p>
                {canEdit && (
                  <button className="flex h-9 w-9 items-center justify-center rounded-lg bg-rose-500/10 text-rose-300"
                    type="button"
                    onClick={() => void removeExpense(expense.id)}
                    
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            </div>
          ))}
          {expenses.length === 0 && (
            <div className="p-8 text-center text-sm text-white/35" >
              No expenses
            </div>
          )}
        </div>
        {expenses.length < expenseTotalCount && (
          <div className="border-t border-white/[0.07] p-3 text-center">
            <button className="billing-load-more" type="button" onClick={() => void loadMoreExpenses()} disabled={loadingMoreExpenses}>
              {loadingMoreExpenses ? "Loading…" : `Load 50 more expenses (${expenseTotalCount - expenses.length} remaining)`}
            </button>
          </div>
        )}
      </section>


      {ledgerDetail && (
        <BreakdownDetailsModal
          title={ledgerDetail.customer}
          items={[toBreakdownItem(ledgerDetail)]}
          onClose={() => setLedgerDetail(null)}
        />
      )}

      {shiftDetail && (
        <BreakdownDetailsModal
          title={shiftDetailTitle(shiftDetail)}
          items={shiftDetailItems}
          onClose={() => setShiftDetail(null)}
        />
      )}

      {shiftDebtOpen && currentShift && (
        <ModalPortal>
          <div className="noxus-modal-backdrop"  data-noxus-modal-layer="" onMouseDown={() => setShiftDebtOpen(false)}>
            <div className="w-full max-w-lg rounded-xl border border-white/10 bg-[#07080a] p-5 text-white shadow-2xl"
              
              onMouseDown={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3" >
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-amber-300" >Current shift</p>
                  <h2 className="mt-1 text-lg font-semibold" >Debt added</h2>
                  <p className="mt-1 text-xs text-white/45" >
                    {`${shiftDebtPeople.length} ${shiftDebtPeople.length === 1 ? "person" : "people"} since ${formatDate(currentShift.openedAt)}`}
                  </p>
                </div>
                <button className="h-8 w-8 rounded-lg border border-white/10 text-lg leading-none"
                  type="button"
                  onClick={() => setShiftDebtOpen(false)}
                  
                >
                  ×
                </button>
              </div>
              <div className="mt-4 max-h-[420px] space-y-2 overflow-auto" >
                {shiftDebtPeople.length === 0 && (
                  <p className="rounded-lg border border-white/10 p-4 text-sm text-white/45" >
                    No debt was added in this shift.
                  </p>
                )}
                {shiftDebtPeople.map((person) => (
                  <article className="rounded-lg border border-white/10 bg-white/[0.03] p-3" key={person.name} >
                    <div className="flex items-center justify-between gap-3" >
                      <p className="truncate font-medium" >{person.name}</p>
                      <p className="shrink-0 font-semibold text-amber-300" dir="ltr" >
                        {money(person.amount)}
                      </p>
                    </div>
                    <div className="mt-2 space-y-1" >
                      {person.items.map((item) => (
                        <div className="flex items-start justify-between gap-3 text-xs text-white/55" key={item.id} >
                          <span className="min-w-0" >
                            <span className="block truncate text-white/75" >{item.typeLabel}</span>
                            <span className="block truncate" >{item.details}</span>
                            <span className="block text-white/35" >{formatDate(item.occurredAt)}</span>
                          </span>
                          <span className="shrink-0 text-amber-200" dir="ltr" >
                            {money(Number(item.debtAdded || 0))}
                          </span>
                        </div>
                      ))}
                    </div>
                  </article>
                ))}
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3 text-sm" >
                <span className="text-white/50" >Total debt this shift</span>
                <b className="text-amber-300" dir="ltr" >
                  {money(shiftDebtPeople.reduce((total, person) => total + person.amount, 0))}
                </b>
              </div>
              <button className="mt-4 h-10 w-full rounded-lg bg-emerald-700 font-semibold"
                type="button"
                onClick={() => setShiftDebtOpen(false)}
                
              >
                Close
              </button>
            </div>
          </div>
        </ModalPortal>
      )}

      {settlingPlayer && (
        <ModalPortal><div className="noxus-modal-backdrop" data-noxus-modal-layer="">
          <form className="w-full max-w-md rounded-xl border border-white/10 bg-[#07080a] p-5 text-white shadow-2xl" onSubmit={settleMemberDebt} >
            <h2 className="text-lg font-semibold" >Settle member debt</h2>
            <p className="mt-2 text-sm text-white/50" >
              {settlingPlayer.name} - Remaining {money(Number(settlingPlayer.debtBalance || 0))}
            </p>
            <input className={fieldClass + " mt-4"}
              dir="ltr"
              value={settleAmount}
              onChange={(event) => setSettleAmount(normalizeNumber(event.target.value))}
              
              placeholder="Amount"
            />
            <div className="mt-5 grid grid-cols-2 gap-3" >
              <button className="h-10 rounded-lg border border-white/10 bg-white/[0.04]" type="button" onClick={() => setSettlingPlayer(null)} >Cancel</button>
              <button className="h-10 rounded-lg bg-emerald-700 font-semibold disabled:opacity-50" type="submit" disabled={saving} >SETTLE</button>
            </div>
          </form>
        </div></ModalPortal>
      )}

      {clearingPlayer && (
        <ModalPortal>
          <div className="noxus-modal-backdrop" data-noxus-modal-layer="">
            <form className="w-full max-w-md rounded-xl border border-rose-400/20 bg-[#07080a] p-5 text-white shadow-2xl"
              onSubmit={clearMemberDebt}
              
            >
              <h2 className="text-lg font-semibold" >Clear member debt</h2>
              <p className="mt-2 text-sm text-white/50" >
                {clearingPlayer.name} - Remaining{" "}
                {money(Number(clearingPlayer.debtBalance || 0))}
              </p>
              <p className="mt-2 text-xs text-rose-200/80" >
                Partial or full clear. Not counted as cash, sales, or revenue.
              </p>
              <input className={fieldClass + " mt-4"}
                dir="ltr"
                value={clearAmount}
                onChange={(event) =>
                  setClearAmount(normalizeNumber(event.target.value))
                }
                
                placeholder="Amount to clear"
              />
              <div className="mt-5 grid grid-cols-2 gap-3" >
                <button className="h-10 rounded-lg border border-white/10 bg-white/[0.04]"
                  type="button"
                  onClick={() => {
                    setClearingPlayer(null);
                    setClearAmount("0");
                  }}
                  
                >
                  Cancel
                </button>
                <button className="h-10 rounded-lg bg-rose-700 font-semibold disabled:opacity-50"
                  type="submit"
                  disabled={saving}
                  
                >
                  CLEAR
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {debtReceipt && (
        <ModalPortal>
          <div className="noxus-modal-backdrop"  data-noxus-modal-layer="" onMouseDown={() => setDebtReceipt(null)}>
            <div className="w-full max-w-md rounded-xl border border-white/10 bg-[#07080a] p-5 text-white shadow-2xl"
              
              onMouseDown={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3" >
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-amber-300" >Receipt</p>
                  <h2 className="mt-1 text-lg font-semibold" >{debtReceipt.playerName}</h2>
                  <span className="text-sm text-white/50" >{`@${debtReceipt.username}`}</span>
                </div>
                <button className="h-8 w-8 rounded-lg border border-white/10 text-lg leading-none" type="button" onClick={() => setDebtReceipt(null)} >×</button>
              </div>
              <p className="mt-3 text-xs text-white/45" >{formatReceiptClock(debtReceipt.paidAt)}</p>
              <div className="mt-4 max-h-[280px] space-y-2 overflow-auto border-t border-white/10 pt-3" >
                {debtReceipt.items.length === 0 && (
                  <div className="flex justify-between text-sm" ><span className="text-white/55" >Outstanding debt</span><b>{receiptMoney(debtReceipt.previousDebt, debtReceipt.currency)}</b></div>
                )}
                {debtReceipt.items.map((item) => (
                  <div className="flex items-start justify-between gap-3 text-sm" key={`${item.type}-${item.id}`} >
                    <span>
                      <b className="block" >{item.label}</b>
                      <small className="text-white/40" >{formatReceiptClock(item.createdAt)}</small>
                    </span>
                    <b className="shrink-0 text-amber-300" >{receiptMoney(item.amount, debtReceipt.currency)}</b>
                  </div>
                ))}
              </div>
              <div className="mt-4 space-y-2 border-t border-white/10 pt-3 text-sm" >
                <div className="flex justify-between" ><span className="text-white/55" >Previous debt</span><b>{receiptMoney(debtReceipt.previousDebt, debtReceipt.currency)}</b></div>
                <div className="flex justify-between" ><span className="text-white/55" >Cash paid</span><b>{receiptMoney(debtReceipt.cashPaid, debtReceipt.currency)}</b></div>
                <div className="flex justify-between" ><span className="text-white/55" >Remaining</span><b>{receiptMoney(debtReceipt.remainingDebt, debtReceipt.currency)}</b></div>
                <div className="flex justify-between pt-1 text-base" ><span>Total collected</span><strong className="text-emerald-400" >{receiptMoney(debtReceipt.cashPaid, debtReceipt.currency)}</strong></div>
              </div>
              <div className="mt-5 grid grid-cols-2 gap-3" >
                <button className="h-10 rounded-lg border border-white/10 bg-white/[0.04]" type="button" onClick={() => printMemberDebtReceipt(debtReceipt)} >Print</button>
                <button className="h-10 rounded-lg bg-emerald-700 font-semibold" type="button" onClick={() => setDebtReceipt(null)} >Close</button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}

function TopMetric({icon, iconClass, title, value}:{icon:any;iconClass:string;title:string;value:string}) {
  return <article className="billCard p-4" ><div className="flex items-center gap-3" ><div className={`billIcon ${iconClass}`} >{icon}</div><div><p className="tiny font-black text-white/55" >{title}</p><p className="mt-2 text-lg font-black text-white" >{value}</p></div></div></article>;
}


function badgeClass(label: string) {
  if (label === "DEBT") return "bg-amber-500/20 text-amber-400";
  if (label === "DEBT_PAYMENT") return "bg-emerald-500/20 text-emerald-300";
  return "bg-emerald-500/15 text-emerald-300";
}

function differenceClass(value: number) {
  if (value > 0) return "text-emerald-300";
  if (value < 0) return "text-rose-300";
  return "text-sky-300";
}
