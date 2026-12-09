import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  Minus,
  Plus,
  RefreshCw,
  Search,
  ShoppingCart,
  Tags,
  UserRound,
  Image as ImageIcon,
} from "lucide-react";
import { handleUnauthorized } from "../lib/auth";
import ModalPortal from "../components/ModalPortal";
import { useNavigate, useSearchParams } from "react-router-dom";

const fieldClass =
  "h-10 w-full rounded-lg border border-white/10 bg-[#080b16] px-3 text-sm text-white outline-none placeholder:text-white/25 focus:border-violet-400/60";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}


type Category = {
  id: number;
  name: string;
  color: string | null;
  sortOrder: number;
  active: number;
};

type Product = {
  id: number;
  name: string;
  sku: string | null;
  unit: string;
  salePrice: number;
  stock: number;
  active: number;
  categoryId: number | null;
  categoryName?: string | null;
  categoryColor?: string | null;
  image?: string | null;
};

type Player = {
  id: number;
  name: string;
  username: string;
  walletBalance: number;
  debtBalance: number;
};

type CartItem = {
  productId: number;
  name: string;
  unit: string;
  unitPrice: number;
  quantity: number;
  stock: number;
  categoryName: string;
  image?: string | null;
};

function normalizeNumber(value: string) {
  const digitMap: Record<string, string> = {
    "&": "1",
    "Ã©": "2",
    '"': "3",
    "'": "4",
    "(": "5",
    "-": "6",
    "Ã¨": "7",
    "_": "8",
    "Ã§": "9",
    "Ã ": "0",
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

function money(value: number) {
  return `${Number(value || 0).toFixed(2)} DA`;
}

export default function Store() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const sessionPlayerId = searchParams.get("playerId");
  const returnTo = searchParams.get("returnTo");
  const sessionId = searchParams.get("sessionId");
  const api = window.api;

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkingOut, setCheckingOut] = useState(false);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<string>("ALL");
  const [cart, setCart] = useState<CartItem[]>([]);

  const [payment, setPayment] = useState<"cash" | "player">("cash");
  const [playerId, setPlayerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [note, setNote] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  async function loadData(showLoading = false) {
    try {
      if (showLoading) setLoading(true);
      setError("");

      const [p, c, pl] = await Promise.all([
        api.getProducts(),
        api.getCategories(),
        api.getPlayers(),
      ]);

      setProducts(p);
      setCategories(c);
      setPlayers(pl);
    } catch (e) {
      console.error(e);
      setError("Unable to load store data");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData(true);
  }, []);

  useEffect(() => {
    if (!sessionPlayerId || players.length === 0) return;
    const player = players.find((row) => Number(row.id) === Number(sessionPlayerId));
    if (!player) return;
    setPayment("player");
    setPlayerId(String(player.id));
    setCustomerName(player.name);
    setNote(sessionId ? `Session #${sessionId} store order` : "Session store order");
  }, [players, sessionPlayerId, sessionId]);

  const activeCategories = useMemo(
    () =>
      categories
        .filter((c) => Number(c.active) === 1)
        .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0)),
    [categories]
  );

  const activeProducts = useMemo(
    () => products.filter((p) => Number(p.active) === 1),
    [products]
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();

    return activeProducts
      .filter((p) => {
        const matchCategory =
          categoryId === "ALL"
            ? true
            : String(p.categoryId || "") === String(categoryId);

        const matchQuery =
          !q ||
          p.name?.toLowerCase().includes(q) ||
          p.sku?.toLowerCase().includes(q);

        return matchCategory && matchQuery;
      })
      .sort((a, b) => {
        const aEmpty = Number(a.stock || 0) <= 0 ? 1 : 0;
        const bEmpty = Number(b.stock || 0) <= 0 ? 1 : 0;
        if (aEmpty !== bEmpty) return aEmpty - bEmpty;
        return Number(b.id || 0) - Number(a.id || 0);
      });
  }, [activeProducts, categoryId, search]);

  const cartCount = cart.reduce((t, i) => t + i.quantity, 0);
  const subtotal = cart.reduce((t, i) => t + i.quantity * i.unitPrice, 0);
  const total = Number(subtotal.toFixed(2));

  function upsertCart(product: Product, delta: number) {
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === product.id);

      const stock = Number(product.stock || 0);
      const categoryName = product.categoryName || "Other";

      if (!existing) {
        const nextQty = Math.max(0, Math.min(stock, delta));
        if (nextQty === 0) return prev;

        return [
          ...prev,
          {
            productId: product.id,
            name: product.name,
            unit: product.unit || "pcs",
            unitPrice: Number(product.salePrice || 0),
            quantity: nextQty,
            stock,
            categoryName,
            image: product.image || null,
          },
        ];
      }

      const nextQty = Math.max(0, Math.min(stock, existing.quantity + delta));

      if (nextQty === 0) {
        return prev.filter((i) => i.productId !== product.id);
      }

      return prev.map((i) =>
        i.productId === product.id
          ? {
              ...i,
              quantity: nextQty,
              stock,
              unitPrice: Number(product.salePrice || 0),
              categoryName,
              image: product.image || null,
            }
          : i
      );
    });
  }

  function resolvePlayerId() {
    if (!playerId.trim()) return "";
    const direct = players.find((p) => String(p.id) === playerId.trim());
    if (direct) return String(direct.id);
    const typed = players.find((p) => p.name.trim().toLowerCase() === playerId.trim().toLowerCase());
    return typed ? String(typed.id) : "";
  }

  async function checkout(event: FormEvent) {
    event.preventDefault();

    if (cart.length === 0) {
      setError("Cart is empty");
      return;
    }

    const resolvedPlayerId = resolvePlayerId();

    if (payment === "player" && !resolvedPlayerId) {
      setError("Select a player from the list");
      return;
    }
    try {
      setCheckingOut(true);
      setError("");

      const payload =
        payment === "cash"
          ? {
              paymentType: "cash" as const,
              customerName: customerName.trim(),
              note: note.trim() || "Store sale",
              items: cart.map((i) => ({
                productId: i.productId,
                quantity: i.quantity,
                unitPrice: i.unitPrice,
              })),
            }
          : {
              paymentType: "player" as const,
              playerId: Number(resolvedPlayerId),
              customerName: customerName.trim(),
              note: note.trim() || "Store sale (player)",
              items: cart.map((i) => ({
                productId: i.productId,
                quantity: i.quantity,
                unitPrice: i.unitPrice,
              })),
            };

      const result = await api.createSale(payload);

      console.info(
        `Transaction completed\n` +
          `Total: ${money(result.total)}\n` +
          `Cash: ${money(result.cashPaid)}\n` +
          `From wallet: ${money(result.walletPaid)}\n` +
          `Added to debt: ${money(result.debtAdded)}`
      );

      setSuccessMessage(
        `Transaction completed
Total: ${money(result.total)}
Cash: ${money(result.cashPaid)}
From wallet: ${money(result.walletPaid)}
Added to debt: ${money(result.debtAdded)}`
      );

      setCart([]);
      setCustomerName("");
      setNote("");

      await loadData(true);
      if (returnTo === "sessions") navigate("/sessions");
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Unable to complete transaction (check inventory).");
    } finally {
      setCheckingOut(false);
    }
  }

  return (
    <div className="space-y-5 bg-[#1c1c1c] p-1 text-[#f4f7fa]" dir="ltr" >
      {sessionPlayerId && <div className="rounded-lg border border-sky-400/20 bg-sky-500/10 px-4 py-3 text-sm text-sky-100" dir="rtl" >Store request for the active session player - you will return to Sessions after completion.</div>}
      <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between" >
        <div dir="rtl">
          <p className="mb-2 text-sm text-violet-300" >Point of Sale</p>
          <h1 className="text-3xl font-semibold" >POS / Store</h1>
          <p className="mt-2 text-sm text-white/45" >
            Click a product to add it directly to the cart.
          </p>
        </div>

        <button className="flex h-11 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-4 text-sm"
          type="button"
          onClick={() => void loadData(true)}
          
        >
          <RefreshCw className={loading ? "animate-spin" : ""} size={17}  />
          Refresh
        </button>
      </section>

      {error && (
        <div className="rounded-lg border border-rose-400/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
          dir="rtl"
          
        >
          {error}
        </div>
      )}

      <section className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_300px]" >
        {/* PRODUCTS */}
        <div className="space-y-4" >
          <div className="rounded-xl border border-white/[0.08] bg-[#0c101d] p-4" >
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between" >
              <div className="flex h-10 items-center gap-2 rounded-lg border border-white/10 bg-[#080b16] px-3" >
                <Search className="text-white/25" size={16}  />
                <input className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search..."
                  
                />
              </div>

              <div className="flex items-center gap-2 text-xs text-white/35" >
                <ShoppingCart size={14} />
                {cartCount} in cart
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2" >
              <button className={`h-9 rounded-lg border px-3 text-xs transition ${
                  categoryId === "ALL"
                    ? "border-violet-400/30 bg-violet-600 text-white"
                    : "border-white/10 bg-white/[0.05] text-white/50"
                }`}
                type="button"
                onClick={() => setCategoryId("ALL")}
                
              >
                <span className="inline-flex items-center gap-2" >
                  <Tags size={14} />
                  ALL
                </span>
              </button>

              {activeCategories.map((c) => (
                <button className={`h-9 rounded-lg border px-3 text-xs transition ${
                    String(categoryId) === String(c.id)
                      ? "border-violet-400/30 bg-violet-600 text-white"
                      : "border-white/10 bg-white/[0.05] text-white/50"
                  }`}
                  key={c.id}
                  type="button"
                  onClick={() => setCategoryId(String(c.id))}
                  
                >
                  <span className="inline-flex items-center gap-2" >
                    <Tags size={14} />
                    {c.name}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-5" >
            {filteredProducts.map((p) => {
              const stock = Number(p.stock || 0);
              const inCart = cart.find((i) => i.productId === p.id)?.quantity || 0;

              return (
                <button className="group overflow-hidden rounded-xl border border-[#303030] bg-[#111111] text-left text-[#f4f7fa] shadow-lg transition hover:border-[#20b8ff] hover:bg-[#171717] disabled:opacity-40"
                  key={p.id}
                  type="button"
                  onClick={() => upsertCart(p, +1)}
                  disabled={stock <= 0}
                  
                >
                  <div className="relative h-[230px] w-full overflow-hidden bg-black/30" >
                    {p.image ? (
                      <img className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                        src={p.image}
                        alt={p.name}
                        
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-white/15" >
                        <ImageIcon />
                      </div>
                    )}

                    <span className={`absolute left-2 top-2 rounded-md px-2 py-1 text-[11px] font-black uppercase text-white shadow ${stock <= 0 ? "bg-rose-600" : stock >= 10 ? "bg-emerald-600" : "bg-amber-500"}`} >
                      {stock} {p.unit}
                    </span>

                    <span className="absolute bottom-2 left-2 rounded-md bg-black/65 px-2.5 py-1 text-xs font-black text-white shadow" dir="ltr" >
                      {money(p.salePrice)}
                    </span>
                  </div>

                  <div className="min-h-[82px] px-3 py-3" >
                    <p className="line-clamp-2 break-words text-sm font-black uppercase leading-5 text-white" >{p.name}</p>
                    <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-white/60" >{p.categoryName || "Other"}</p>
                    {inCart > 0 && (
                      <p className="mt-2 text-[11px] font-bold uppercase text-emerald-300" >{inCart} in order</p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* CHECKOUT */}
        <aside className="h-fit rounded-xl border border-[#303030] bg-[#202020]" >
          <div className="border-b border-white/[0.08] p-5"  dir="rtl">
            <div className="flex items-center justify-between" >
              <div>
                <h2 className="font-semibold" >Current Order</h2>
                <p className="mt-1 text-xs text-white/30" >
                  {cartCount} items - {money(total)}
                </p>
              </div>

              <button className="h-9 rounded-lg bg-white/[0.05] px-3 text-xs text-white/60"
                type="button"
                onClick={() => setCart([])}
                
              >
                Clear
              </button>
            </div>
          </div>

          <div className="p-5"  dir="rtl">
            <div className="rounded-xl border border-white/[0.08] bg-[#090d18]" >
              {cart.length === 0 ? (
                <div className="p-6 text-center text-sm text-white/35" >
                  Cart is empty
                  <br />
                  Add a product to get started.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.06]" >
                  {cart.map((i) => (
                    <div className="p-4" key={i.productId} >
                      <div className="flex items-start justify-between gap-3" >
                        <div className="min-w-0" >
                          <p className="truncate text-sm font-medium" >{i.name}</p>
                          <p className="mt-1 text-xs text-white/30" >
                            {i.categoryName} - {i.unit}
                          </p>
                        </div>

                        <p className="text-xs text-white/60" dir="ltr" >
                          {money(i.quantity * i.unitPrice)}
                        </p>
                      </div>

                      <div className="mt-3 flex items-center gap-2" >
                        <button className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/[0.05] text-white/70"
                          type="button"
                          onClick={() =>
                            setCart((prev) =>
                              prev
                                .map((x) =>
                                  x.productId === i.productId
                                    ? { ...x, quantity: Math.max(0, x.quantity - 1) }
                                    : x
                                )
                                .filter((x) => x.quantity > 0)
                            )
                          }
                          
                        >
                          <Minus size={16} />
                        </button>

                        <input className="h-9 w-20 shrink-0 rounded-lg border border-white/10 bg-[#080b16] px-2 text-sm outline-none text-center"
                          dir="ltr"
                          type="text"
                          inputMode="numeric"
                          value={String(i.quantity)}
                          onChange={(e) => {
                            const q = Number(normalizeNumber(e.target.value));
                            setCart((prev) =>
                              prev.map((x) =>
                                x.productId === i.productId
                                  ? {
                                      ...x,
                                      quantity: Math.max(
                                        1,
                                        Math.min(i.stock, Number.isFinite(q) ? q : 1)
                                      ),
                                    }
                                  : x
                              )
                            );
                          }}
                          
                        />

                        <button className="flex h-9 w-9 items-center justify-center rounded-lg bg-violet-600 text-white disabled:opacity-30"
                          type="button"
                          onClick={() =>
                            setCart((prev) =>
                              prev.map((x) =>
                                x.productId === i.productId
                                  ? { ...x, quantity: Math.min(i.stock, x.quantity + 1) }
                                  : x
                              )
                            )
                          }
                          disabled={i.quantity >= i.stock}
                          
                        >
                          <Plus size={16} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-4 rounded-xl border border-white/[0.08] bg-[#090d18] p-4 text-sm" >
              <div className="flex items-center justify-between text-white/60" >
                <span>Subtotal</span>
                <span dir="ltr">{money(total)}</span>
              </div>

              

              <div className="mt-3 flex items-center justify-between font-semibold" >
                <span>TOTAL</span>
                <span className="text-emerald-300" dir="ltr" >
                  {money(total)}
                </span>
              </div>
            </div>

            <form className="mt-4 space-y-3" onSubmit={checkout} >
              <div className="grid grid-cols-3 gap-2" >
                <button className={`h-11 rounded-lg text-xs ${
                    payment === "cash"
                      ? "bg-emerald-600 text-white"
                      : "bg-white/[0.05] text-white/50"
                  }`}
                  type="button"
                  onClick={() => setPayment("cash")}
                  
                >
                  CASH
                </button>

                <button className={`h-11 rounded-lg text-xs ${
                    payment === "player"
                      ? "bg-violet-600 text-white"
                      : "bg-white/[0.05] text-white/50"
                  }`}
                  type="button"
                  onClick={() => setPayment("player")}
                  
                >
                  WALLET
                </button>

                <button className={`h-11 rounded-lg text-xs ${
                    payment === "player"
                      ? "bg-violet-600 text-white"
                      : "bg-white/[0.05] text-white/50"
                  }`}
                  type="button"
                  onClick={() => setPayment("player")}
                  
                >
                  DEBT
                </button>
              </div>

              {payment === "player" && (
                <div className="flex items-center gap-2" >
                  <UserRound className="text-white/25" size={16}  />
                  <div className="w-full" >
                    <input className={fieldClass}
                      value={playerId}
                      onChange={(e) => setPlayerId(e.target.value)}
                      onBlur={() => {
                        const typed = players.find((p) => p.name.trim().toLowerCase() === playerId.trim().toLowerCase());
                        if (typed) setPlayerId(String(typed.id));
                      }}
                      list="store-player-list"
                      
                      placeholder="Select or type player name"
                    />
                    <datalist id="store-player-list">
                      {players.map((p) => (
                        <option key={p.id} value={p.name}>
                          Wallet {Number(p.walletBalance || 0).toFixed(2)} / Debt {Number(p.debtBalance || 0).toFixed(2)}
                        </option>
                      ))}
                    </datalist>
                  </div>
                </div>
              )}

              <input className={fieldClass}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                
                placeholder="Customer name (optional)"
              />

              <input className={fieldClass}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                
                placeholder="Note (optional)"
              />

              <button className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#16d878] text-sm font-black uppercase tracking-wide text-black shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-300 disabled:opacity-40"
                type="submit"
                disabled={checkingOut || cart.length === 0}
                
              >
                {checkingOut ? (
                  <RefreshCw className="animate-spin" size={16}  />
                ) : (
                  <ShoppingCart size={16} />
                )}
                Checkout
              </button>

              <p className="text-[10px] leading-5 text-white/30" >
                WALLET/DEBT: Deducts from wallet and automatically adds the remainder as debt.
              </p>
            </form>
          </div>
        </aside>
      </section>

      {successMessage && (
        <ModalPortal><div className="noxus-modal-backdrop" data-noxus-modal-layer="">
          <div className="w-full max-w-md rounded-xl border border-emerald-400/30 bg-[#202020] p-5 text-white shadow-2xl" dir="auto" >
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-2xl text-emerald-300" >✓</div>
            <h2 className="mt-4 text-center text-lg font-bold" >Transaction completed</h2>
            <p className="mt-3 whitespace-pre-line text-center text-sm leading-6 text-white/70" >{successMessage}</p>
            <button className="mt-5 h-11 w-full rounded-lg bg-[#16d878] text-sm font-black text-black hover:bg-emerald-300"
              type="button"
              onClick={() => setSuccessMessage("")}
              
            >
              OK
            </button>
          </div>
        </div></ModalPortal>
      )}
    </div>
  );
}

