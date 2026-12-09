import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from "react";

export type AppLanguage = "en";
export type TranslationKey = string;

const messages: Record<string, string> = {
  today: "Today", sevenDays: "7 days", month: "Month", revenue: "Revenue", cashIn: "Cash in",
  debtsAdded: "Debts added", netCashMovement: "Net cash movement", allStaff: "All staff",
  allOperations: "All operations", gameSessions: "Gaming sessions", gameRounds: "Game rounds",
  debtPayments: "Debt payments", allPaymentMethods: "All payment methods", time: "Time",
  cashier: "Cashier", shift: "Shift", operation: "Operation", customer: "Customer", details: "Details",
  payment: "Payment", cashMovement: "Cash movement", last100Shifts: "Last 100 closed shifts",
  start: "Start", end: "End", dashboard: "Dashboard", devices: "Devices", sessions: "Sessions",
  players: "Players & VIP", tournaments: "Tournaments", billing: "Billing", store: "Store",
  inventory: "Inventory", guestDebts: "Guest Debts", reports: "Reports", staff: "Staff",
  settings: "Settings", counterStrike: "CS Server", control: "CONTROL", arena: "ARENA", business: "BUSINESS",
  systemOnline: "System Online", language: "Language", search: "Search pages, players, devices...",
  logout: "Log out", currentShift: "Current shift", noOpenShift: "No open shift", startCash: "Opening cash",
  openShift: "Open shift", shiftOpen: "Shift open", started: "Started", sessionCash: "Session cash",
  storeSales: "Store sales", walletTopups: "Wallet top-ups", debtCollection: "Debt collection",
  expenses: "Expenses", expectedCash: "Expected cash", actualCash: "Actual cash", closeShift: "Close shift",
  overallSummary: "Overall summary", noData: "No data", storeRevenue: "Store revenue", netCash: "Net cash",
  addExpense: "Add expense", todayOperations: "Today's operations and earnings", shiftHistory: "Shift history",
  expenseList: "Expenses", expenseDescription: "Expense description", amount: "Amount", save: "Save"
};

type LanguageContextValue = { language: AppLanguage; setLanguage: (language: AppLanguage) => void; t: (key: TranslationKey) => string; dir: "ltr"; locale: string };
const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<AppLanguage>("en");
  const setLanguage = (_language: AppLanguage) => setLanguageState("en");
  useEffect(() => { localStorage.setItem("noxus-language", "en"); document.documentElement.lang = "en"; document.documentElement.dir = "ltr"; }, []);
  const value = useMemo<LanguageContextValue>(() => ({ language, setLanguage, t: (key) => messages[key] ?? key, dir: "ltr", locale: "en-GB" }), [language]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useI18n() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("useI18n must be used within LanguageProvider");
  return context;
}

export function tr(english: string) { return english; }

export const useLanguage = useI18n;
