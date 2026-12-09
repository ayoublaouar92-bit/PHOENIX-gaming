import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from "react";
import {
  Box,
  Palette,
  Plus,
  RefreshCw,
  Trash2,
  Tags,
  Image as ImageIcon,
  X,
  Pencil,
  Save,
  ToggleLeft,
  ToggleRight,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { handleUnauthorized } from "../lib/auth";
import ModalPortal from "../components/ModalPortal";
import { isAdmin, loadCurrentStaff, type StaffUser } from "../lib/staff-ui";

const fieldClass =
  "h-11 w-full rounded-lg border border-[#303030] bg-[#080b16] px-4 text-sm text-white outline-none placeholder:text-white/25 focus:border-[#20b8ff]";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}


type Category = {
  id: number;
  name: string;
  color: string | null;
  sortOrder: number;
  active: number;
  createdAt: string;
};

type Product = {
  id: number;
  name: string;
  sku: string | null;
  unit: string;
  salePrice: number;
  costPrice: number;
  stock: number;
  active: number;
  categoryId: number | null;
  categoryName?: string | null;
  categoryColor?: string | null;
  image?: string | null;
  createdAt: string;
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

export default function Inventory() {
  const api = window.api;

  const [current, setCurrent] = useState<StaffUser | null>(null);
  const canEdit = useMemo(() => isAdmin(current), [current]);

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);

  const [productSearch, setProductSearch] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [filterStatus, setFilterStatus] = useState<"all" | "active" | "inactive" | "low" | "out">("all");

  const [loading, setLoading] = useState(true);
  const [savingProduct, setSavingProduct] = useState(false);
  const [savingCategory, setSavingCategory] = useState(false);
  const [error, setError] = useState("");

  // Product add form
  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [unit, setUnit] = useState("pcs");
  const [salePrice, setSalePrice] = useState("0");
  const [costPrice, setCostPrice] = useState("0");
  const [initialStock, setInitialStock] = useState("0");
  const [categoryId, setCategoryId] = useState<string>("");
  const [image, setImage] = useState<string>("");

  // Category form
  const [catName, setCatName] = useState("");
  const [catColor, setCatColor] = useState("#64748b");
  const [catSort, setCatSort] = useState("0");

  // Edit modal state
  const [editing, setEditing] = useState<Product | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  const [editName, setEditName] = useState("");
  const [editSku, setEditSku] = useState("");
  const [editUnit, setEditUnit] = useState("pcs");
  const [editSalePrice, setEditSalePrice] = useState("0");
  const [editCostPrice, setEditCostPrice] = useState("0");
  const [editCategoryId, setEditCategoryId] = useState<string>("");
  const [editImage, setEditImage] = useState<string>("");
  const [editActive, setEditActive] = useState(true);

  const [stockEditing, setStockEditing] = useState<Product | null>(null);
  const [stockQuantity, setStockQuantity] = useState("1");
  const [stockReason, setStockReason] = useState<"PURCHASE" | "ADJUSTMENT" | "RETURN">("ADJUSTMENT");
  const [stockNote, setStockNote] = useState("");
  const [stockSaving, setStockSaving] = useState(false);

  async function load(showLoading = false) {
    try {
      if (showLoading) setLoading(true);
      setError("");

      const [staffUser, p, c] = await Promise.all([
        loadCurrentStaff(api),
        api.getProducts(),
        api.getCategories(),
      ]);

      setCurrent(staffUser);
      setProducts(p);
      setCategories(c);
    } catch (e) {
      console.error(e);
      setError("Unable to load inventory");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function chooseImage(setter: (value: string) => void) {
    return (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file) return;

      if (!file.type.startsWith("image/")) {
        setError("Choose a valid image");
        return;
      }

      if (file.size > 2 * 1024 * 1024) {
        setError("Image size must not exceed 2MB");
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        setter(String(reader.result || ""));
        setError("");
      };
      reader.onerror = () => setError("Unable to read image");
      reader.readAsDataURL(file);
    };
  }

  function guardAdmin() {
    if (canEdit) return true;
    window.alert("Inventory management is Admin only");
    window.location.hash = "#/staff";
    return false;
  }

  async function addCategory(event: FormEvent) {
    event.preventDefault();
    if (!guardAdmin()) return;

    if (!catName.trim()) {
      setError("Enter category name");
      return;
    }

    try {
      setSavingCategory(true);
      setError("");

      await api.addCategory({
        name: catName.trim(),
        color: catColor.trim(),
        sortOrder: Number(catSort || 0),
        active: true,
      });

      setCatName("");
      setCatColor("#64748b");
      setCatSort("0");

      await load(true);
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Unable to add category (it may already exist)");
    } finally {
      setSavingCategory(false);
    }
  }

  async function deleteCategory(category: Category) {
    if (!guardAdmin()) return;
    if (!(await window.noxusConfirm(`Delete category: ${category.name}?`))) return;

    try {
      await api.deleteCategory(category.id);
      await load(true);
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Unable to delete/disable category");
    }
  }

  async function addProduct(event: FormEvent) {
    event.preventDefault();
    if (!guardAdmin()) return;

    if (!name.trim()) {
      setError("Enter product name");
      return;
    }

    try {
      setSavingProduct(true);
      setError("");

      await api.addProduct({
        name: name.trim(),
        sku: sku.trim(),
        unit: unit.trim(),
        salePrice: Number(salePrice || 0),
        costPrice: Number(costPrice || 0),
        initialStock: Number(initialStock || 0),
        active: true,
        categoryId: categoryId ? Number(categoryId) : null,
        image: image || null,
      });

      setName("");
      setSku("");
      setUnit("pcs");
      setSalePrice("0");
      setCostPrice("0");
      setInitialStock("0");
      setCategoryId("");
      setImage("");

      await load(true);
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Unable to add product");
    } finally {
      setSavingProduct(false);
    }
  }

  async function removeProduct(product: Product) {
    if (!guardAdmin()) return;
    if (!(await window.noxusConfirm(`Delete/disable product: ${product.name}?`))) return;

    try {
      await api.deleteProduct(product.id);
      await load(true);
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Unable to delete/disable product");
    }
  }

  async function quickStock(product: Product, quantity: number) {
    if (!guardAdmin()) return;

    try {
      await api.moveStock({
        productId: product.id,
        quantity,
        reason: "ADJUSTMENT",
        note: "Quick adjust",
      });

      await load();
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Unable to update inventory");
    }
  }

  function scrollInventoryPopupIntoView() {
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
      const scrollContainers = document.querySelectorAll("main, [data-radix-scroll-area-viewport], .overflow-auto, .overflow-y-auto");
      scrollContainers.forEach((container) => {
        if (container instanceof HTMLElement) {
          container.scrollTop = 0;
          container.scrollLeft = 0;
        }
      });
    });
  }

  function openStockEdit(product: Product) {
    if (!guardAdmin()) return;
    scrollInventoryPopupIntoView();
    setStockEditing(product);
    setStockQuantity(String(Number(product.stock || 0)));
    setStockReason("ADJUSTMENT");
    setStockNote("");
  }

  function closeStockEdit() {
    setStockEditing(null);
  }

  async function saveStockEdit(event: FormEvent) {
    event.preventDefault();
    if (!guardAdmin() || !stockEditing) return;

    const targetStock = Number(stockQuantity);
    if (!Number.isFinite(targetStock) || targetStock < 0) {
      setError("Enter a valid stock quantity (0 or more)");
      return;
    }

    try {
      setStockSaving(true);
      setError("");
      await api.moveStock({
        productId: stockEditing.id,
        quantity: targetStock,
        mode: "set",
        reason: stockReason,
        note: stockNote.trim() || `Set stock to ${targetStock}`,
      });
      closeStockEdit();
      await load(true);
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Unable to update inventory");
    } finally {
      setStockSaving(false);
    }
  }

  function openEdit(product: Product) {
    if (!guardAdmin()) return;

    scrollInventoryPopupIntoView();
    setEditing(product);
    setEditName(product.name || "");
    setEditSku(product.sku || "");
    setEditUnit(product.unit || "pcs");
    setEditSalePrice(String(Number(product.salePrice || 0)));
    setEditCostPrice(String(Number(product.costPrice || 0)));
    setEditCategoryId(product.categoryId ? String(product.categoryId) : "");
    setEditImage(product.image || "");
    setEditActive(Number(product.active) === 1);
  }

  function closeEdit() {
    setEditing(null);
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (!guardAdmin()) return;

    if (!editing) return;
    if (!editName.trim()) {
      setError("Product name is required");
      return;
    }

    try {
      setEditSaving(true);
      setError("");

      await api.updateProduct({
        productId: editing.id,
        name: editName.trim(),
        sku: editSku.trim(),
        unit: editUnit.trim(),
        salePrice: Number(editSalePrice || 0),
        costPrice: Number(editCostPrice || 0),
        categoryId: editCategoryId ? Number(editCategoryId) : null,
        image: editImage ? editImage : null,
        active: editActive,
      });

      closeEdit();
      await load(true);
    } catch (e: unknown) {
      console.error(e);
      if (handleUnauthorized(e)) return;
      setError("Unable to save changes");
    } finally {
      setEditSaving(false);
    }
  }

  const activeCount = useMemo(() => products.filter((p) => Number(p.active) === 1).length, [products]);
  const filteredProducts = useMemo(() => {
    const search = productSearch.trim().toLowerCase();
    return products.filter((product) => {
      const stock = Number(product.stock || 0);
      const matchesSearch = !search || [product.name, product.sku || "", product.categoryName || ""].join(" ").toLowerCase().includes(search);
      const matchesCategory = !filterCategory || String(product.categoryId || "") === filterCategory;
      const matchesStatus =
        filterStatus === "all" ||
        (filterStatus === "active" && Number(product.active) === 1) ||
        (filterStatus === "inactive" && Number(product.active) !== 1) ||
        (filterStatus === "low" && stock > 0 && stock <= 5) ||
        (filterStatus === "out" && stock <= 0);
      return matchesSearch && matchesCategory && matchesStatus;
    });
  }, [products, productSearch, filterCategory, filterStatus]);

  return (
    <div className="space-y-6" dir="rtl" >
      <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between" >
        <div>
          <p className="mb-2 text-sm text-sky-300" >Stock & Categories</p>
          <h1 className="text-3xl font-semibold" >Inventory</h1>
          <p className="mt-2 text-sm text-white/45" >
            {canEdit ? `Manage products and categories (Active: ${activeCount})` : `Staff: view only (Active: ${activeCount})`}
          </p>
        </div>

        <button className="flex h-11 items-center gap-2 rounded-lg border border-[#303030] bg-[#111111] px-4 text-sm text-white/80 hover:border-[#20b8ff]"
          type="button"
          onClick={() => void load(true)}
          
        >
          <RefreshCw className={loading ? "animate-spin" : ""} size={17}  />
          Refresh
        </button>
      </section>

      {!canEdit && (
        <div className="rounded-lg border border-amber-400/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-200" >
          Inventory management is Admin only.
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-400/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-200" >
          {error}
        </div>
      )}

      <section className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]" >
        {/* PRODUCTS LIST (visible to all) */}
        <article className="rounded-xl border border-[#303030] bg-[#202020]" >
          <div className="border-b border-[#303030] p-5" >
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between" >
              <div className="flex items-center gap-2 text-sm text-sky-300" >
                <Box size={16} />
                Products
                <span className="rounded-full bg-[#080b16] px-2 py-0.5 text-xs text-white/45" >{filteredProducts.length}</span>
              </div>

              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px_150px] lg:w-[680px]" >
                <label className="flex h-10 items-center gap-2 rounded-lg border border-[#303030] bg-[#080b16] px-3" >
                  <Search className="text-white/35" size={15}  />
                  <input className="w-full bg-transparent text-sm text-white outline-none placeholder:text-white/30" value={productSearch} onChange={(e) => setProductSearch(e.target.value)} placeholder="Search products..."  />
                </label>
                <select className="h-10 rounded-lg border border-[#303030] bg-[#080b16] px-3 text-sm text-white outline-none" value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} >
                  <option value="">All categories</option>
                  {categories.filter((c) => Number(c.active) === 1).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <select className="h-10 rounded-lg border border-[#303030] bg-[#080b16] px-3 text-sm text-white outline-none" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)} >
                  <option value="all">All stock</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                  <option value="low">Low stock</option>
                  <option value="out">Out of stock</option>
                </select>
              </div>
            </div>
          </div>

          <div className="grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-3" >
            {filteredProducts.map((p) => (
              <div className="overflow-hidden rounded-xl border border-[#303030] bg-[#111111] shadow-lg" key={p.id} >
                

                <div className="-mt-12 px-4" >
                  <div className="h-24 w-24 overflow-hidden rounded-xl border-4 border-[#202020] bg-[#080b16]" >
                    {p.image ? (
                      <img className="h-full w-full object-cover" src={p.image} alt={p.name}  />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-white/20" >
                        <ImageIcon />
                      </div>
                    )}
                  </div>
                </div>

                <div className="px-4 pb-4" >
                  <div className="flex items-start justify-between gap-2" >
                    <div className="min-w-0" >
                      <p className="truncate font-semibold" >{p.name}</p>
                      <p className="mt-1 flex items-center gap-2 text-xs text-white/35" >
                        
                        <span>Category: {p.categoryName || "Other"} - Unit: {p.unit}</span>
                      </p>
                    </div>

                    {canEdit && (
                      <button className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#111111] text-white/70"
                        type="button"
                        onClick={() => openEdit(p)}
                        
                        title="Edit"
                      >
                        <Pencil size={16} />
                      </button>
                    )}
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs" >
                    <div className="rounded-lg bg-[#080b16] p-3" >
                      <p className="text-white/30" >Sale price</p>
                      <p className="mt-1 text-emerald-300" dir="ltr" >
                        {money(p.salePrice)}
                      </p>
                    </div>

                    <div className="rounded-lg bg-[#080b16] p-3" >
                      <p className="text-white/30" >Inventory</p>
                      <p className="mt-1 text-sky-300" >
                        {Number(p.stock || 0)} {p.unit}
                      </p>
                    </div>
                  </div>

                  {canEdit && (
                    <>
                      <button className="mt-3 flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-emerald-500/15 text-xs font-semibold text-emerald-300"
                        type="button"
                        onClick={() => openStockEdit(p)}
                        
                      >
                        <SlidersHorizontal size={15} />
                        Edit stock
                      </button>

                      <button className="mt-3 flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-rose-500/10 text-xs text-rose-300"
                        type="button"
                        onClick={() => void removeProduct(p)}
                        
                      >
                        <Trash2 size={15} />
                        Delete / disable
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </article>

        {/* RIGHT SIDE: Admin-only forms */}
        {canEdit ? (
          <aside className="space-y-6" >
            {/* CATEGORIES */}
            <article className="rounded-xl border border-[#303030] bg-[#202020]" >
              <div className="border-b border-[#303030] p-5" >
                <div className="flex items-center gap-3" >
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#111111] text-sky-300" >
                    <Tags size={18} />
                  </div>
                  <div>
                    <h2 className="font-semibold" >Categories</h2>
                    <p className="mt-1 text-xs text-white/30" >Add / delete / sort</p>
                  </div>
                </div>
              </div>

              <form className="space-y-4 p-5" onSubmit={addCategory} >
                <label className="block" >
                  <span className="mb-2 block text-xs text-white/45" >Category name</span>
                  <input className={fieldClass} value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="Example: Drinks"  />
                </label>

                <div className="grid grid-cols-2 gap-2" >
                  <label className="block" >
                    <span className="mb-2 block text-xs text-white/45" >Color (optional)</span>
                    <div className="flex items-center gap-2 rounded-lg border border-[#303030] bg-[#080b16] px-3" >
                      <Palette className="text-white/25" size={16}  />
                      <input className="h-10 w-full bg-transparent text-sm outline-none"
                        dir="ltr"
                        type="text"
                        value={catColor}
                        onChange={(e) => setCatColor(e.target.value)}
                        
                        placeholder="#64748b"
                      />
                    </div>
                  </label>

                  <label className="block" >
                    <span className="mb-2 block text-xs text-white/45" >Sort order</span>
                    <input className={fieldClass}
                      dir="ltr"
                      type="text"
                      inputMode="numeric"
                      value={catSort}
                      onChange={(e) => setCatSort(normalizeNumber(e.target.value).replace(".", ""))}
                      placeholder="0"
                      
                    />
                  </label>
                </div>

                <button className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#2563eb] text-sm font-medium disabled:opacity-50"
                  type="submit"
                  disabled={savingCategory}
                  
                >
                  {savingCategory ? <RefreshCw className="animate-spin" size={17}  /> : <Plus size={17} />}
                  Add category
                </button>

                <div className="rounded-xl border border-[#303030] bg-[#111111]" >
                  <div className="p-3 text-xs text-white/35" >Current categories</div>

                  <div className="divide-y divide-white/[0.06]" >
                    {categories.map((c) => (
                      <div className="flex items-center justify-between gap-3 p-3" key={c.id} >
                        <div className="min-w-0" >
                          <p className="truncate text-sm font-medium" >{c.name}</p>
                          <p className="mt-1 flex items-center gap-2 text-[10px] text-white/30" >
                            
                            <span>{c.color || "#64748b"} - Order {Number(c.sortOrder || 0)}</span>
                          </p>
                        </div>

                        <button className="flex h-9 w-9 items-center justify-center rounded-lg bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"
                          type="button"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            void deleteCategory(c);
                          }}
                          
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </form>
            </article>

            {/* ADD PRODUCT */}
            <article className="rounded-xl border border-[#303030] bg-[#202020]" >
              <div className="border-b border-[#303030] p-5" >
                <div className="flex items-center gap-3" >
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#111111] text-sky-300" >
                    <Plus size={18} />
                  </div>
                  <div>
                    <h2 className="font-semibold" >Add product</h2>
                    <p className="mt-1 text-xs text-white/30" >Enter clear information</p>
                  </div>
                </div>
              </div>

              <form className="space-y-4 p-5" onSubmit={addProduct} >
                <div className="rounded-xl border border-[#303030] bg-[#111111] p-4" >
                  <div className="mb-3 flex items-center justify-between" >
                    <p className="text-sm font-medium" >Product image</p>

                    {image && (
                      <button className="flex h-9 w-9 items-center justify-center rounded-lg bg-rose-500/10 text-rose-300"
                        type="button"
                        onClick={() => setImage("")}
                        
                      >
                        <X size={16} />
                      </button>
                    )}
                  </div>

                  <label className="block cursor-pointer" >
                    <div className="flex h-36 items-center justify-center overflow-hidden rounded-lg border border-dashed border-[#303030] bg-[#080b16]" >
                      {image ? (
                        <img className="h-full w-full object-cover" src={image} alt="Preview"  />
                      ) : (
                        <div className="text-center" >
                          <ImageIcon className="mx-auto text-white/25"  />
                          <p className="mt-2 text-xs text-white/35" >Choose image</p>
                        </div>
                      )}
                    </div>

                    <input className="hidden" type="file" accept="image/*" onChange={chooseImage(setImage)}  />
                  </label>

                  <p className="mt-2 text-[10px] text-white/30" >Maximum 2MB</p>
                </div>

                <label className="block" >
                  <span className="mb-2 block text-xs text-white/45" >Product name</span>
                  <input className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Example: Lays Chips"  />
                </label>

                <label className="block" >
                  <span className="mb-2 block text-xs text-white/45" >Category</span>
                  <select className={fieldClass} value={categoryId} onChange={(e) => setCategoryId(e.target.value)} >
                    <option value="">Other (Default)</option>
                    {categories.filter((c) => Number(c.active) === 1).map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </label>

                <div className="grid grid-cols-2 gap-2" >
                  <label className="block" >
                    <span className="mb-2 block text-xs text-white/45" >SKU (optional)</span>
                    <input className={fieldClass} dir="ltr" value={sku} onChange={(e) => setSku(e.target.value)} placeholder="12345"  />
                  </label>

                  <label className="block" >
                    <span className="mb-2 block text-xs text-white/45" >Unit</span>
                    <input className={fieldClass} dir="ltr" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="pcs"  />
                  </label>
                </div>

                <div className="rounded-xl border border-[#303030] bg-[#111111] p-4" >
                  <p className="text-sm font-medium" >Pricing and stock</p>

                  <div className="mt-3 grid grid-cols-2 gap-2" >
                    <label className="block" >
                      <span className="mb-2 block text-xs text-white/45" >Sale price (DA)</span>
                      <input className={fieldClass} dir="ltr" type="text" inputMode="decimal" value={salePrice} onChange={(e) => setSalePrice(normalizeNumber(e.target.value))}  />
                    </label>

                    <label className="block" >
                      <span className="mb-2 block text-xs text-white/45" >Purchase cost (DA)</span>
                      <input className={fieldClass} dir="ltr" type="text" inputMode="decimal" value={costPrice} onChange={(e) => setCostPrice(normalizeNumber(e.target.value))}  />
                    </label>

                    <label className="block sm:col-span-2" >
                      <span className="mb-2 block text-xs text-white/45" >Quantity (opening stock)</span>
                      <input className={fieldClass} dir="ltr" type="text" inputMode="decimal" value={initialStock} onChange={(e) => setInitialStock(normalizeNumber(e.target.value))}  />
                    </label>
                  </div>
                </div>

                <button className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#2563eb] text-sm font-medium disabled:opacity-50"
                  type="submit"
                  disabled={savingProduct}
                  
                >
                  {savingProduct ? <RefreshCw className="animate-spin" size={17}  /> : <Plus size={17} />}
                  Add product
                </button>
              </form>
            </article>
          </aside>
        ) : (
          <aside className="rounded-xl border border-[#303030] bg-[#202020] p-5 text-sm text-white/45" >
            These options are hidden because you are Staff (view only).
          </aside>
        )}
      </section>


      {/* STOCK EDIT MODAL (admin only) */}
      {canEdit && stockEditing && (
        <ModalPortal><div className="noxus-modal-backdrop" data-noxus-modal-layer="">
          <div className="mx-auto w-full max-w-md overflow-y-auto overflow-x-hidden rounded-xl border border-[#303030] bg-[#202020] shadow-2xl" >
            <div className="flex items-center justify-between border-b border-[#303030] p-5" >
              <div>
                <h2 className="font-semibold" >Edit stock</h2>
                <p className="mt-1 text-xs text-white/30" >{stockEditing.name} - Current: {Number(stockEditing.stock || 0)} {stockEditing.unit}</p>
              </div>
              <button className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#111111]" type="button" onClick={closeStockEdit} >
                <X size={17} />
              </button>
            </div>

            <form className="space-y-4 p-5" onSubmit={saveStockEdit} >
              <label className="block" >
                <span className="mb-2 block text-xs text-white/45" >Final stock quantity</span>
                <input className={fieldClass} dir="ltr" type="text" inputMode="decimal" value={stockQuantity} onChange={(e) => setStockQuantity(normalizeNumber(e.target.value))}  placeholder="Example: 25" />
                <p className="mt-2 text-[11px] text-white/35" >
                  Replaces the current stock with this exact number. Example: current 10, enter 25 → stock becomes 25.
                </p>
              </label>
              <label className="block" >
                <span className="mb-2 block text-xs text-white/45" >Reason</span>
                <select className={fieldClass} value={stockReason} onChange={(e) => setStockReason(e.target.value as typeof stockReason)} >
                  <option value="ADJUSTMENT">Adjustment</option>
                  <option value="PURCHASE">Purchase</option>
                  <option value="RETURN">Return</option>
                </select>
              </label>
              <label className="block" >
                <span className="mb-2 block text-xs text-white/45" >Note</span>
                <input className={fieldClass} value={stockNote} onChange={(e) => setStockNote(e.target.value)}  placeholder="Optional note" />
              </label>
              <button className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 text-sm font-medium disabled:opacity-50" type="submit" disabled={stockSaving} >
                {stockSaving ? <RefreshCw className="animate-spin" size={17}  /> : <Save size={17} />}
                Save stock
              </button>
            </form>
          </div>
        </div></ModalPortal>
      )}

      {/* EDIT MODAL (admin only) */}
      {canEdit && editing && (
        <ModalPortal><div className="noxus-modal-backdrop" data-noxus-modal-layer="">
          <div className="mx-auto w-full max-w-3xl overflow-y-auto overflow-x-hidden rounded-xl border border-[#303030] bg-[#202020] shadow-2xl" >
            <div className="flex items-center justify-between border-b border-[#303030] p-5" >
              <div>
                <h2 className="font-semibold" >Edit product</h2>
                <p className="mt-1 text-xs text-white/30" >{editing.name}</p>
              </div>

              <button className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#111111]" type="button" onClick={closeEdit} >
                <X size={17} />
              </button>
            </div>

            <form className="space-y-4 p-5" onSubmit={saveEdit} >
              <div className="grid gap-4 lg:grid-cols-2" >
                <div className="rounded-xl border border-[#303030] bg-[#111111] p-4" >
                  <div className="mb-3 flex items-center justify-between" >
                    <p className="text-sm font-medium" >Image</p>

                    {editImage && (
                      <button className="flex h-9 w-9 items-center justify-center rounded-lg bg-rose-500/10 text-rose-300"
                        type="button"
                        onClick={() => setEditImage("")}
                        
                        title="Delete image"
                      >
                        <X size={16} />
                      </button>
                    )}
                  </div>

                  <label className="block cursor-pointer" >
                    <div className="flex h-40 items-center justify-center overflow-hidden rounded-lg border border-dashed border-[#303030] bg-[#080b16]" >
                      {editImage ? (
                        <img className="h-full w-full object-cover" src={editImage} alt="Preview"  />
                      ) : (
                        <div className="text-center" >
                          <ImageIcon className="mx-auto text-white/25"  />
                          <p className="mt-2 text-xs text-white/35" >Choose image</p>
                        </div>
                      )}
                    </div>

                    <input className="hidden" type="file" accept="image/*" onChange={chooseImage(setEditImage)}  />
                  </label>
                </div>

                <div className="space-y-4" >
                  <label className="block" >
                    <span className="mb-2 block text-xs text-white/45" >Name</span>
                    <input className={fieldClass} value={editName} onChange={(e) => setEditName(e.target.value)}  />
                  </label>

                  <label className="block" >
                    <span className="mb-2 block text-xs text-white/45" >Category</span>
                    <select className={fieldClass} value={editCategoryId} onChange={(e) => setEditCategoryId(e.target.value)} >
                      <option value="">Other (Default)</option>
                      {categories.filter((c) => Number(c.active) === 1).map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </label>

                  <div className="grid grid-cols-2 gap-2" >
                    <label className="block" >
                      <span className="mb-2 block text-xs text-white/45" >SKU</span>
                      <input className={fieldClass} dir="ltr" value={editSku} onChange={(e) => setEditSku(e.target.value)}  />
                    </label>

                    <label className="block" >
                      <span className="mb-2 block text-xs text-white/45" >Unit</span>
                      <input className={fieldClass} dir="ltr" value={editUnit} onChange={(e) => setEditUnit(e.target.value)}  />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2" >
                    <label className="block" >
                      <span className="mb-2 block text-xs text-white/45" >Sale price</span>
                      <input className={fieldClass} dir="ltr" type="text" inputMode="decimal" value={editSalePrice} onChange={(e) => setEditSalePrice(normalizeNumber(e.target.value))}  />
                    </label>

                    <label className="block" >
                      <span className="mb-2 block text-xs text-white/45" >Cost price</span>
                      <input className={fieldClass} dir="ltr" type="text" inputMode="decimal" value={editCostPrice} onChange={(e) => setEditCostPrice(normalizeNumber(e.target.value))}  />
                    </label>
                  </div>

                  <button className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#111111] text-sm"
                    type="button"
                    onClick={() => setEditActive((v) => !v)}
                    
                  >
                    {editActive ? (
                      <>
                        <ToggleRight className="text-emerald-300" size={18}  />
                        Active (Enabled)
                      </>
                    ) : (
                      <>
                        <ToggleLeft className="text-rose-300" size={18}  />
                        Inactive (Disabled)
                      </>
                    )}
                  </button>
                </div>
              </div>

              <button className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#2563eb] text-sm font-medium disabled:opacity-50"
                type="submit"
                disabled={editSaving}
                
              >
                {editSaving ? <RefreshCw className="animate-spin" size={17}  /> : <Save size={17} />}
                Save changes
              </button>
            </form>
          </div>
        </div></ModalPortal>
      )}
    </div>
  );
}

