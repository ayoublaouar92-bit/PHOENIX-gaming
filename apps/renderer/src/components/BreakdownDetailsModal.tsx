import { useEffect, useMemo, useState } from "react";
import ModalPortal from "./ModalPortal";

export type BreakdownProduct = {
  name: string;
  quantity: number;
  image?: string | null;
};

export type BreakdownDetailItem = {
  id: string;
  customer: string;
  subtitle: string;
  extra?: string;
  occurredAt: string;
  cash: number;
  wallet: number;
  debt: number;
  payment?: string;
  products?: BreakdownProduct[];
};

function money(value: number) {
  return `${Number(value || 0).toFixed(2)} DA`;
}

function clock(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-GB");
}

function dayKey(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function prettyDay(value: string) {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function BreakdownDetailsModal({
  title,
  items,
  onClose,
}: {
  title: string;
  items: BreakdownDetailItem[];
  onClose: () => void;
}) {
  const [dayFilter, setDayFilter] = useState("all");

  useEffect(() => {
    setDayFilter("all");
  }, [title]);

  const days = useMemo(() => {
    const unique = new Set<string>();
    for (const item of items) {
      const key = dayKey(item.occurredAt);
      if (key) unique.add(key);
    }
    return [...unique].sort((a, b) => (a < b ? 1 : -1));
  }, [items]);

  const visible = useMemo(
    () =>
      dayFilter === "all"
        ? items
        : items.filter((item) => dayKey(item.occurredAt) === dayFilter),
    [dayFilter, items],
  );

  const cash = visible.reduce((sum, item) => sum + Number(item.cash || 0), 0);
  const wallet = visible.reduce((sum, item) => sum + Number(item.wallet || 0), 0);
  const debt = visible.reduce((sum, item) => sum + Number(item.debt || 0), 0);

  return (
    <ModalPortal>
      <div className="noxus-modal-backdrop"  data-noxus-modal-layer="" onMouseDown={onClose}>
        <div className="w-full max-w-2xl rounded-xl border border-white/10 bg-[#07080a] p-5 text-white shadow-2xl"
          
          onMouseDown={(event) => event.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-3" >
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-amber-300" >Details</p>
              <h2 className="mt-1 text-lg font-semibold" >{title}</h2>
              <p className="mt-1 text-xs text-white/45" >{`${visible.length} record${visible.length === 1 ? "" : "s"}`}</p>
            </div>
            <button className="h-8 w-8 rounded-lg border border-white/10 text-lg leading-none"
              type="button"
              onClick={onClose}
              
            >
              ×
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2" >
            <button className={`h-9 rounded-lg px-3 text-xs ${
                dayFilter === "all" ? "bg-emerald-700" : "border border-white/10 bg-white/[0.04] text-white/70"
              }`}
              type="button"
              onClick={() => setDayFilter("all")}
              
            >
              All days
            </button>
            <select className="h-9 rounded-lg border border-white/10 bg-[#090a0c] px-3 text-xs text-white"
              value={dayFilter}
              onChange={(event) => setDayFilter(event.target.value)}
              
            >
              <option value="all">All days</option>
              {days.map((day) => (
                <option key={day} value={day}>
                  {prettyDay(day)}
                </option>
              ))}
            </select>
            <input className="h-9 rounded-lg border border-white/10 bg-[#090a0c] px-3 text-xs text-white"
              type="date"
              value={dayFilter === "all" ? "" : dayFilter}
              onChange={(event) => setDayFilter(event.target.value || "all")}
              
            />
          </div>

          <div className="mt-4 max-h-[420px] space-y-2 overflow-auto" >
            {visible.length === 0 && (
              <p className="rounded-lg border border-white/10 p-4 text-sm text-white/45" >
                No invoices in this line for the selected day.
              </p>
            )}
            {visible.map((item) => (
              <article className="rounded-lg border border-white/10 bg-white/[0.03] p-3" key={item.id} >
                <div className="flex items-start justify-between gap-3" >
                  <div className="min-w-0" >
                    <p className="truncate font-medium" >{item.customer}</p>
                    <p className="mt-1 truncate text-xs text-white/60" >{item.subtitle}</p>
                    {item.extra ? (
                      <p className="mt-1 truncate text-xs text-white/40" >{item.extra}</p>
                    ) : null}
                    <p className="mt-1 text-[11px] text-white/35" >{clock(item.occurredAt)}</p>
                  </div>
                  {item.payment ? (
                    <span className="shrink-0 rounded px-2 py-1 text-[10px] font-bold text-white/70" >
                      {item.payment}
                    </span>
                  ) : null}
                </div>
                {item.products && item.products.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-2" >
                    {item.products.map((product, index) => (
                      <div className="flex w-[92px] flex-col overflow-hidden rounded-lg border border-white/10 bg-black/30"
                        key={`${item.id}-${product.name}-${index}`}
                        
                      >
                        <div className="h-[72px] w-full overflow-hidden bg-white/[0.04]" >
                          {product.image ? (
                            <img className="h-full w-full object-cover"
                              src={product.image}
                              alt={product.name}
                              
                            />
                          ) : (
                            <div className="grid h-full place-items-center text-[10px] text-white/30" >
                              No photo
                            </div>
                          )}
                        </div>
                        <p className="truncate px-1.5 pt-1 text-[10px] text-white/80" >{product.name}</p>
                        <p className="px-1.5 pb-1 text-[10px] text-white/40" >{`x${product.quantity}`}</p>
                      </div>
                    ))}
                  </div>
                ) : null}
                <div className="mt-3 grid grid-cols-3 gap-2 text-[11px]" >
                  <div>
                    <p className="text-white/40" >Cash</p>
                    <p className="mt-1 text-emerald-300" dir="ltr" >{money(item.cash)}</p>
                  </div>
                  <div>
                    <p className="text-white/40" >Wallet</p>
                    <p className="mt-1 text-sky-300" dir="ltr" >{money(item.wallet)}</p>
                  </div>
                  <div>
                    <p className="text-white/40" >Debt</p>
                    <p className="mt-1 text-amber-300" dir="ltr" >{money(item.debt)}</p>
                  </div>
                </div>
              </article>
            ))}
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/10 pt-3 text-sm" >
            <div>
              <p className="text-xs text-white/40" >Cash</p>
              <p className="mt-1 font-semibold text-emerald-300" dir="ltr" >{money(cash)}</p>
            </div>
            <div>
              <p className="text-xs text-white/40" >Wallet</p>
              <p className="mt-1 font-semibold text-sky-300" dir="ltr" >{money(wallet)}</p>
            </div>
            <div>
              <p className="text-xs text-white/40" >Debt</p>
              <p className="mt-1 font-semibold text-amber-300" dir="ltr" >{money(debt)}</p>
            </div>
          </div>

          <button className="mt-4 h-10 w-full rounded-lg bg-emerald-700 font-semibold"
            type="button"
            onClick={onClose}
            
          >
            Close
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}
