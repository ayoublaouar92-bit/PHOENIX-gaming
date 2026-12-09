import { FormEvent, useEffect, useMemo, useState } from "react";
import BreakdownDetailsModal, {
  type BreakdownDetailItem,
} from "../components/BreakdownDetailsModal";
import {
  BarChart3,
  CalendarDays,
  Crown,
  RefreshCw,
  TrendingUp,
  Users,
  Wallet,
  CircleDollarSign,
  ShoppingBag,
  Boxes,
  Layers,
} from "lucide-react";

const fieldClass =
  "h-11 w-full rounded-lg border border-white/10 bg-[#080b16] px-4 text-sm text-white outline-none placeholder:text-white/25 focus:border-violet-400/60";

type Range = "today" | "week" | "month" | "custom";

type Report = {
  range: Range;
  start: string;
  end: string;

  sessions: {
    revenue: number;
    cashPaid: number;
    walletPaid: number;
    debtAdded: number;
    count: number;
  };

  rounds?: {
    revenue: number;
    cashPaid: number;
    walletPaid: number;
    debtAdded: number;
    count: number;
  };

  tournaments: {
    revenue: number;
    walletPaid: number;
    debtAdded: number;
    count: number;
  };

  store: {
    revenue: number;
    cashPaid: number;
    walletPaid: number;
    debtAdded: number;
    count: number;
  };

  topUps: {
    total: number;
    count: number;
  };

  guestDebtPaid: {
    total: number;
    count: number;
  };

  expenses: {
    total: number;
    count: number;
  };

  cashInflow: number;
  netCash: number;

  topPlayers: Array<{
    id: number;
    name: string;
    username: string;
    totalCharged: number;
  }>;

  topDebts: Array<{
    id: number;
    name: string;
    username: string;
    walletBalance: number;
    debtBalance: number;
  }>;

  storeAnalytics: {
    topProducts: Array<{
      productId: number;
      name: string;
      unit: string;
      quantity: number;
      revenue: number;
    }>;
    revenueByCategory: Array<{
      category: string;
      quantity: number;
      revenue: number;
    }>;
    profit: number;
    cogs: number;
    inventoryValuation: {
      valuationCost: number;
      valuationSale: number;
    };
  };
};

function formatMoney(value: number) {
  return `${Number(value || 0).toFixed(2)} DA`;
}

type ReportDetailKind = "sessions" | "rounds" | "store" | "tournaments" | "all";

type ReportLedgerItem = {
  id: string;
  type: string;
  typeLabel: string;
  customer: string;
  details: string;
  payment?: string;
  cashMovement: number;
  walletPaid: number;
  debtAdded: number;
  occurredAt: string;
  products?: Array<{ name: string; quantity: number; image?: string | null }>;
};

function reportDetailTitle(kind: ReportDetailKind) {
  if (kind === "sessions") return "Sessions";
  if (kind === "rounds") return "CS rounds";
  if (kind === "store") return "Store";
  if (kind === "tournaments") return "Tournaments";
  return "All invoices";
}

function matchesReportDetail(item: ReportLedgerItem, kind: ReportDetailKind) {
  if (kind === "all") return true;
  if (kind === "sessions") return item.type === "Session";
  if (kind === "rounds") return item.type === "Round";
  if (kind === "store") return item.type === "Store";
  return false;
}

function toReportBreakdownItem(item: ReportLedgerItem): BreakdownDetailItem {
  const store = item.type === "Store";
  return {
    id: item.id,
    customer: item.customer,
    subtitle: store ? item.typeLabel || "Store sale" : item.details || item.typeLabel,
    extra: store && item.details && item.details !== item.typeLabel ? item.details : "",
    occurredAt: item.occurredAt,
    cash: Number(item.cashMovement || 0),
    wallet: Number(item.walletPaid || 0),
    debt: Number(item.debtAdded || 0),
    ...(item.payment !== undefined && { payment: item.payment }),
    products: item.products || [],
  };
}

export default function Reports() {
  const api = window.api;

  const [range, setRange] = useState<Range>("today");
  const [start, setStart] = useState(() => new Date().toISOString().slice(0, 16));
  const [end, setEnd] = useState(() => new Date().toISOString().slice(0, 16));

  const [loading, setLoading] = useState(true);
  const [report, setReport] = useState<Report | null>(null);
  const [ledger, setLedger] = useState<ReportLedgerItem[]>([]);
  const [error, setError] = useState("");
  const [detailKind, setDetailKind] = useState<ReportDetailKind | null>(null);

  async function loadReport(showLoading = false) {
    try {
      if (showLoading) setLoading(true);
      setError("");

      const payload =
        range === "custom"
          ? {
              range,
              start: new Date(start).toISOString(),
              end: new Date(end).toISOString(),
            }
          : { range };

      const result = await api.getReport(payload);
      const transactions = await api.getBillingTransactions({
        range: "custom",
        start: result.start,
        end: result.end,
      });
      setReport(result);
      setLedger((transactions?.transactions || []) as ReportLedgerItem[]);
    } catch (loadError) {
      console.error(loadError);
      setError("Unable to generate report");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadReport(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range]);

  const headerSubtitle = useMemo(() => {
    if (!report) return "";
    return `${new Date(report.start).toLocaleString("en-GB")} â†’ ${new Date(report.end).toLocaleString("en-GB")}`;
  }, [report]);

  const detailItems = useMemo(() => {
    if (!detailKind) return [];
    return ledger
      .filter((item) => matchesReportDetail(item, detailKind))
      .sort(
        (a, b) =>
          new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
      )
      .map(toReportBreakdownItem);
  }, [detailKind, ledger]);

  function onCustomSubmit(event: FormEvent) {
    event.preventDefault();
    void loadReport(true);
  }

  const totalRevenue =
    (report?.sessions.revenue || 0) +
    (report?.tournaments.revenue || 0) +
    (report?.store.revenue || 0);

  const statCards = report
    ? [
        {
          label: "Revenue (sessions + tournaments + store)",
          value: totalRevenue,
          icon: TrendingUp,
          surface: "bg-emerald-500/10",
          color: "text-emerald-300",
        },
        {
          label: "Cash flow",
          value: report.cashInflow,
          icon: Wallet,
          surface: "bg-sky-500/10",
          color: "text-sky-300",
        },
        {
          label: "Debts added",
          value: report.sessions.debtAdded + report.tournaments.debtAdded + report.store.debtAdded,
          icon: CircleDollarSign,
          surface: "bg-rose-500/10",
          color: "text-rose-300",
        },
        {
          label: "Expenses",
          value: report.expenses.total,
          icon: BarChart3,
          surface: "bg-amber-500/10",
          color: "text-amber-300",
        },
      ]
    : [];

  return (
    <div className="space-y-6" dir="rtl" >
      <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between" >
        <div>
          <p className="mb-2 text-sm text-violet-300" >Insights</p>
          <h1 className="text-3xl font-semibold" >Reports</h1>
          <p className="mt-2 text-sm text-white/45" >Reports by period, store, profit, and inventory</p>
          {headerSubtitle && <p className="mt-2 text-xs text-white/30" >{headerSubtitle}</p>}
        </div>

        <button className="flex h-11 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-4 text-sm"
          type="button"
          onClick={() => void loadReport(true)}
          disabled={loading}
          
        >
          <RefreshCw className={loading ? "animate-spin" : ""} size={17}  />
          Refresh
        </button>
      </section>

      <section className="rounded-xl border border-white/[0.08] bg-[#0c101d] p-5" >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between" >
          <div className="flex flex-wrap gap-2" >
            {(["today", "week", "month", "custom"] as Range[]).map((value) => (
              <button className={`h-10 rounded-lg px-4 text-xs ${
                  range === value ? "bg-violet-600" : "bg-white/[0.05] text-white/45"
                }`}
                key={value}
                type="button"
                onClick={() => setRange(value)}
                
              >
                {value === "today" && "Today"}
                {value === "week" && "Last 7 days"}
                {value === "month" && "Last 30 days"}
                {value === "custom" && "Custom"}
              </button>
            ))}
          </div>

          {range === "custom" && (
            <form className="flex flex-col gap-2 sm:flex-row" onSubmit={onCustomSubmit} >
              <div className="flex items-center gap-2" >
                <CalendarDays className="text-white/25" size={16}  />
                <input className={fieldClass}
                  type="datetime-local"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                  
                />
              </div>

              <div className="flex items-center gap-2" >
                <CalendarDays className="text-white/25" size={16}  />
                <input className={fieldClass}
                  type="datetime-local"
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                  
                />
              </div>

              <button className="h-11 rounded-lg bg-violet-600 px-4 text-sm font-medium" type="submit" >
                Create
              </button>
            </form>
          )}
        </div>
      </section>

      {error && (
        <div className="rounded-lg border border-rose-400/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-200" >
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex min-h-60 items-center justify-center text-white/35" >Generating report...</div>
      ) : !report ? (
        <div className="flex min-h-60 items-center justify-center text-white/35" >No data</div>
      ) : (
        <>
          <section className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4" >
            {statCards.map((stat) => {
              const Icon = stat.icon;
              return (
                <article className="rounded-xl border border-white/[0.08] bg-[#0c101d] p-5" key={stat.label} >
                  <div className="flex items-start justify-between" >
                    <div className={`flex h-11 w-11 items-center justify-center rounded-lg ${stat.surface}`} >
                      <Icon className={stat.color} size={21}  />
                    </div>
                    <p className="text-xl font-semibold" dir="ltr" >
                      {formatMoney(stat.value)}
                    </p>
                  </div>
                  <p className="mt-5 text-sm" >{stat.label}</p>
                </article>
              );
            })}
          </section>

          <section className="rounded-xl border border-white/[0.08] bg-[#0c101d]" >
            <div className="border-b border-white/[0.08] p-5" >
              <h2 className="font-semibold" >Cash, wallet, and debt</h2>
              <p className="mt-1 text-xs text-white/30" >How revenue was paid this period, including CS rounds</p>
            </div>
            <div className="overflow-x-auto" >
              <table className="w-full min-w-[560px] text-sm" >
                <thead className="text-xs text-white/40" >
                  <tr className="border-b border-white/[0.08]" >
                    <th className="p-4 text-left font-medium" >Source</th>
                    <th className="p-4 text-right font-medium" >Cash</th>
                    <th className="p-4 text-right font-medium" >Wallet</th>
                    <th className="p-4 text-right font-medium" >Debt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]" >
                  <tr className="cursor-pointer hover:bg-white/[0.05]"  onClick={() => setDetailKind("sessions")}>
                    <td className="p-4 text-white/70" >Sessions</td>
                    <td className="p-4 text-right text-emerald-300" dir="ltr" >{formatMoney(report.sessions.cashPaid - Number(report.rounds?.cashPaid || 0))}</td>
                    <td className="p-4 text-right text-sky-300" dir="ltr" >{formatMoney(report.sessions.walletPaid - Number(report.rounds?.walletPaid || 0))}</td>
                    <td className="p-4 text-right text-amber-300" dir="ltr" >{formatMoney(report.sessions.debtAdded - Number(report.rounds?.debtAdded || 0))}</td>
                  </tr>
                  <tr className="cursor-pointer hover:bg-white/[0.05]"  onClick={() => setDetailKind("rounds")}>
                    <td className="p-4 text-white/70" >{`CS rounds (${Number(report.rounds?.count || 0)})`}</td>
                    <td className="p-4 text-right text-emerald-300" dir="ltr" >{formatMoney(Number(report.rounds?.cashPaid || 0))}</td>
                    <td className="p-4 text-right text-sky-300" dir="ltr" >{formatMoney(Number(report.rounds?.walletPaid || 0))}</td>
                    <td className="p-4 text-right text-amber-300" dir="ltr" >{formatMoney(Number(report.rounds?.debtAdded || 0))}</td>
                  </tr>
                  <tr className="cursor-pointer hover:bg-white/[0.05]"  onClick={() => setDetailKind("store")}>
                    <td className="p-4 text-white/70" >Store</td>
                    <td className="p-4 text-right text-emerald-300" dir="ltr" >{formatMoney(report.store.cashPaid)}</td>
                    <td className="p-4 text-right text-sky-300" dir="ltr" >{formatMoney(report.store.walletPaid)}</td>
                    <td className="p-4 text-right text-amber-300" dir="ltr" >{formatMoney(report.store.debtAdded)}</td>
                  </tr>
                  <tr>
                    <td className="p-4 text-white/70" >Tournaments</td>
                    <td className="p-4 text-right text-emerald-300" dir="ltr" >{formatMoney(0)}</td>
                    <td className="p-4 text-right text-sky-300" dir="ltr" >{formatMoney(report.tournaments.walletPaid)}</td>
                    <td className="p-4 text-right text-amber-300" dir="ltr" >{formatMoney(report.tournaments.debtAdded)}</td>
                  </tr>
                  <tr className="cursor-pointer bg-white/[0.03] font-semibold hover:bg-white/[0.06]"  onClick={() => setDetailKind("all")}>
                    <td className="p-4" >Total</td>
                    <td className="p-4 text-right text-emerald-300" dir="ltr" >{formatMoney(report.sessions.cashPaid + report.store.cashPaid)}</td>
                    <td className="p-4 text-right text-sky-300" dir="ltr" >{formatMoney(report.sessions.walletPaid + report.store.walletPaid + report.tournaments.walletPaid)}</td>
                    <td className="p-4 text-right text-amber-300" dir="ltr" >{formatMoney(report.sessions.debtAdded + report.store.debtAdded + report.tournaments.debtAdded)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="px-5 pb-4 text-[11px] text-white/35" >Click a line to see customer names, devices, and products.</p>
          </section>

          {/* NEW: Store analytics */}
          <section className="grid gap-6 xl:grid-cols-2" >
            <article className="rounded-xl border border-white/[0.08] bg-[#0c101d]" >
              <div className="border-b border-white/[0.08] p-5" >
                <div className="flex items-center gap-2" >
                  <ShoppingBag className="text-violet-300"  size={18} />
                  <h2 className="font-semibold" >Store - profit and sales</h2>
                </div>
                <p className="mt-1 text-xs text-white/30" >Store revenue / profit</p>
              </div>

              <div className="grid gap-3 p-5 sm:grid-cols-2" >
                <div className="rounded-lg bg-white/[0.03] p-4" >
                  <p className="text-xs text-white/35" >Store revenue</p>
                  <p className="mt-2 text-emerald-300" dir="ltr" >
                    {formatMoney(report.store.revenue)}
                  </p>
                </div>

                <div className="rounded-lg bg-white/[0.03] p-4" >
                  <p className="text-xs text-white/35" >Store invoices</p>
                  <p className="mt-2 text-sky-300" >{report.store.count}</p>
                </div>

                <div className="rounded-lg bg-white/[0.03] p-4" >
                  <p className="text-xs text-white/35" >Cost of goods sold (COGS)</p>
                  <p className="mt-2 text-amber-300" dir="ltr" >
                    {formatMoney(report.storeAnalytics.cogs)}
                  </p>
                </div>

                <div className="rounded-lg bg-white/[0.03] p-4" >
                  <p className="text-xs text-white/35" >Profit</p>
                  <p className="mt-2 font-semibold text-emerald-300" dir="ltr" >
                    {formatMoney(report.storeAnalytics.profit)}
                  </p>
                </div>
              </div>
            </article>

            <article className="rounded-xl border border-white/[0.08] bg-[#0c101d]" >
              <div className="border-b border-white/[0.08] p-5" >
                <div className="flex items-center gap-2" >
                  <Boxes className="text-violet-300"  size={18} />
                  <h2 className="font-semibold" >Current inventory value</h2>
                </div>
                <p className="mt-1 text-xs text-white/30" >Inventory valuation snapshot</p>
              </div>

              <div className="grid gap-3 p-5 sm:grid-cols-2" >
                <div className="rounded-lg bg-white/[0.03] p-4" >
                  <p className="text-xs text-white/35" >Cost valuation</p>
                  <p className="mt-2 text-amber-300" dir="ltr" >
                    {formatMoney(report.storeAnalytics.inventoryValuation.valuationCost)}
                  </p>
                </div>

                <div className="rounded-lg bg-white/[0.03] p-4" >
                  <p className="text-xs text-white/35" >Sale valuation</p>
                  <p className="mt-2 text-emerald-300" dir="ltr" >
                    {formatMoney(report.storeAnalytics.inventoryValuation.valuationSale)}
                  </p>
                </div>
              </div>
            </article>

            <article className="rounded-xl border border-white/[0.08] bg-[#0c101d]" >
              <div className="border-b border-white/[0.08] p-5" >
                <div className="flex items-center gap-2" >
                  <Layers className="text-violet-300"  size={18} />
                  <h2 className="font-semibold" >Top products</h2>
                </div>
                <p className="mt-1 text-xs text-white/30" >Top products</p>
              </div>

              <div className="divide-y divide-white/[0.06]" >
                {report.storeAnalytics.topProducts.length === 0 ? (
                  <div className="p-10 text-center text-white/30" >No data</div>
                ) : (
                  report.storeAnalytics.topProducts.map((p, idx) => (
                    <div className="flex items-center justify-between gap-3 p-4" key={p.productId} >
                      <div className="min-w-0" >
                        <p className="truncate text-sm font-medium" >
                          {idx + 1}. {p.name}
                        </p>
                        <p className="mt-1 text-xs text-white/30" >
                          Qty: {Number(p.quantity || 0).toFixed(2)} {p.unit}
                        </p>
                      </div>
                      <p className="text-sm font-semibold text-emerald-300" dir="ltr" >
                        {formatMoney(p.revenue)}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </article>

            <article className="rounded-xl border border-white/[0.08] bg-[#0c101d]" >
              <div className="border-b border-white/[0.08] p-5" >
                <div className="flex items-center gap-2" >
                  <BarChart3 className="text-violet-300"  size={18} />
                  <h2 className="font-semibold" >Sales by category</h2>
                </div>
                <p className="mt-1 text-xs text-white/30" >Revenue by category</p>
              </div>

              <div className="divide-y divide-white/[0.06]" >
                {report.storeAnalytics.revenueByCategory.length === 0 ? (
                  <div className="p-10 text-center text-white/30" >No data</div>
                ) : (
                  report.storeAnalytics.revenueByCategory.map((c) => (
                    <div className="flex items-center justify-between gap-3 p-4" key={c.category} >
                      <div className="min-w-0" >
                        <p className="truncate text-sm font-medium" >{c.category}</p>
                        <p className="mt-1 text-xs text-white/30" >
                          Qty: {Number(c.quantity || 0).toFixed(2)}
                        </p>
                      </div>
                      <p className="text-sm font-semibold text-emerald-300" dir="ltr" >
                        {formatMoney(c.revenue)}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </article>
          </section>

          {/* Existing blocks (players/debts) */}
          <section className="grid gap-6 xl:grid-cols-2" >
            <article className="rounded-xl border border-white/[0.08] bg-[#0c101d]" >
              <div className="border-b border-white/[0.08] p-5" >
                <h2 className="font-semibold" >Top players (spending)</h2>
                <p className="mt-1 text-xs text-white/30" >Top spenders</p>
              </div>

              <div className="divide-y divide-white/[0.06]" >
                {report.topPlayers.length === 0 ? (
                  <div className="p-10 text-center text-white/30" >No data</div>
                ) : (
                  report.topPlayers.map((player, index) => (
                    <div className="flex items-center gap-3 p-4" key={player.id} >
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-violet-500/10 text-violet-300" >
                        <Crown size={16} />
                      </div>
                      <div className="min-w-0 flex-1" >
                        <p className="truncate text-sm" >
                          {index + 1}. {player.name}
                        </p>
                        <p className="mt-1 text-xs text-white/30" dir="ltr" >
                          @{player.username}
                        </p>
                      </div>
                      <p className="text-sm font-semibold text-emerald-300" dir="ltr" >
                        {formatMoney(player.totalCharged)}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </article>

            <article className="rounded-xl border border-white/[0.08] bg-[#0c101d]" >
              <div className="border-b border-white/[0.08] p-5" >
                <h2 className="font-semibold" >Largest debts (current)</h2>
                <p className="mt-1 text-xs text-white/30" >Top debts now</p>
              </div>

              <div className="grid gap-3 p-5 md:grid-cols-2" >
                {report.topDebts.length === 0 ? (
                  <div className="col-span-full p-8 text-center text-white/30" >No debts</div>
                ) : (
                  report.topDebts.map((player) => (
                    <div className="rounded-lg border border-white/[0.08] bg-[#090d18] p-4" key={player.id} >
                      <div className="flex items-center gap-3" >
                        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-rose-500/10 text-rose-300" >
                          <Users size={18} />
                        </div>
                        <div className="min-w-0 flex-1" >
                          <p className="truncate text-sm font-medium" >{player.name}</p>
                          <p className="mt-1 text-xs text-white/30" dir="ltr" >
                            @{player.username}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 grid grid-cols-2 gap-2 text-xs" >
                        <div className="rounded-lg bg-emerald-500/[0.06] p-3" >
                          <p className="text-white/30" >Wallet</p>
                          <p className="mt-1 text-emerald-300" dir="ltr" >
                            {formatMoney(player.walletBalance)}
                          </p>
                        </div>

                        <div className="rounded-lg bg-rose-500/[0.06] p-3" >
                          <p className="text-white/30" >Debt</p>
                          <p className="mt-1 text-rose-300" dir="ltr" >
                            {formatMoney(player.debtBalance)}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </article>
          </section>
        </>
      )}
      {detailKind && (
        <BreakdownDetailsModal
          title={reportDetailTitle(detailKind)}
          items={detailItems}
          onClose={() => setDetailKind(null)}
        />
      )}
    </div>
  );
}

