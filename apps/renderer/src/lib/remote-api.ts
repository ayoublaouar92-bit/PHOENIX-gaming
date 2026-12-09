const TOKEN_KEY = "noxus.staffToken";

async function requestJson(url: string, init: RequestInit = {}) {
  const token = localStorage.getItem(TOKEN_KEY) || "";
  const response = await fetch(url, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init.headers || {}),
    },
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok || json.ok === false) {
    throw new Error(json.error || `HTTP_${response.status}`);
  }
  return json;
}

async function invoke(channel: string, ...args: unknown[]) {
  const json = await requestJson("/api/invoke", {
    method: "POST",
    body: JSON.stringify({ channel, args }),
  });
  return json.result;
}

export function installRemoteApi() {
  if (window.api) return;

  const desktopOnly = async () => { throw new Error("PS5 Monitoring is available in the desktop app."); };

  window.api = {
    staffSetupRequired: async () => false,
    staffSetupAdmin: async () => { throw new Error("Open Noxus Manager to complete setup."); },
    getKioskPairingStatus: desktopOnly,
    issueKioskPairing: desktopOnly,
    revokeKioskPairing: desktopOnly,
    previewInput: desktopOnly,
    setPS5PreviewFullscreen: desktopOnly,
    startPreview: desktopOnly,
    readPreview: desktopOnly,
    stopPreview: desktopOnly,
    openPS5Monitoring: desktopOnly,
    pairPS5: desktopOnly,
    linkPS5Station: desktopOnly,
    startPS5NativeDiscovery: desktopOnly,
    getPS5NativeDiscovery: desktopOnly,
    getPS5Status: desktopOnly,
    startPS5: desktopOnly,
    stopPS5: desktopOnly,
    attachPS5Video: desktopOnly,
    updatePS5VideoBounds: desktopOnly,
    detachPS5Video: desktopOnly,
    isRemote: true,
    requestFocus: () => undefined,
    getDevices: () => invoke("get-devices"),
    addDevice: (device) => invoke("add-device", device),
    updateDevice: (data) => invoke("update-device", data),
    deleteDevice: (deviceId) => invoke("delete-device", deviceId),
    getCurrentStaff: async () => {
      const json = await requestJson("/api/staff/me");
      return json.user ?? null;
    },
    staffLogin: async (userIdOrPin, pin) => {
      const body =
        typeof userIdOrPin === "number"
          ? { userId: userIdOrPin, pin }
          : { pin: userIdOrPin };
      const json = await requestJson("/api/staff/login", {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (json.token) localStorage.setItem(TOKEN_KEY, String(json.token));
      return json.user;
    },
    staffLogout: async () => {
      try {
        await requestJson("/api/staff/logout", { method: "POST" });
      } finally {
        localStorage.removeItem(TOKEN_KEY);
      }
      return true;
    },
    listStaffUsers: async () => {
      const json = await requestJson("/api/staff/users");
      return json.users || [];
    },
    createStaffUser: (data) => invoke("staff:create-user", data),
    setStaffUserActive: (data) => invoke("staff:set-user-active", data),
    getAuditLog: () => invoke("staff:get-audit"),
    getSettings: () => invoke("settings:get"),
    updateSettings: (updates) => invoke("settings:update", updates),
    getBackupStatus: () => invoke("backup:status"),
    createBackupNow: () => invoke("backup:now"),
    chooseBackupFolder: () => Promise.reject(new Error("Use the PC Manager for this action")),
    openBackupFolder: () => Promise.reject(new Error("Use the PC Manager for this action")),
    restoreBackup: () => Promise.reject(new Error("Use the PC Manager for this action")),
    getCsConfig: () => invoke("cs:get-config"),
    getCsWorkshopConfig: desktopOnly,
    updateCsWorkshopConfig: desktopOnly,
    updateCsConfig: (data) => invoke("cs:update-config", data),
    getCsStatus: () => invoke("cs:get-status"),
    getCsCfgCommands: () => invoke("cs:get-cfg-commands"),
    updateCsCfgCommands: (data) => invoke("cs:update-cfg-commands", data),
    csAction: (data) => invoke("cs:action", data),
    sendCsCommand: (command) => invoke("cs:command", command),
    getCsProcessStatus: () => invoke("cs:process-status"),
    startCsServer: () => Promise.reject(new Error("Use the PC Manager for this action")),
    stopCsServer: () => Promise.reject(new Error("Use the PC Manager for this action")),
    checkCounterStrikeSharp: (data) => invoke("cs:check-counterstrikesharp", data),
    installCounterStrikeSharp: () => Promise.reject(new Error("Use the PC Manager for this action")),
    getKioskMode: () => invoke("kiosk:get-mode"),
    setKioskMode: (data) => invoke("kiosk:set-mode", data),
    setDeviceKioskMode: (data) => invoke("kiosk:set-device-mode", data),
    kioskAnnounce: (data) => invoke("kiosk:announce", data),
    startKioskVoice: (data) => invoke("kiosk:voice-start", data),
    sendKioskVoice: (data) => invoke("kiosk:voice-chunk", data),
    stopKioskVoice: () => invoke("kiosk:voice-stop"),
    listKioskUnlockRequests: () => invoke("kiosk:list-unlock-requests"),
    approveKioskUnlock: (data) => invoke("kiosk:approve-unlock", data),
    dismissKioskUnlock: (data) => invoke("kiosk:dismiss-unlock", data),
    getPlayers: () => invoke("finance:get-players"),
    addPlayer: (player) => invoke("finance:add-player", player),
    updatePlayer: (player) => invoke("finance:update-player", player),
    deletePlayer: (playerId) => invoke("finance:delete-player", playerId),
    topUpPlayer: (data) => invoke("finance:top-up-player", data),
    setPlayerWalletBalance: (data) => invoke("finance:set-player-wallet-balance", data),
    payPlayerDebt: (data) => invoke("finance:pay-player-debt", data),
    writeOffPlayerDebt: (data) => invoke("finance:write-off-player-debt", data),
    getPlayerTransactions: (playerId) => invoke("finance:get-transactions", playerId),
    startSession: (data) => invoke("finance:start-session", data),
    startRoundSession: (data) => invoke("finance:start-round-session", data),
    extendSession: (data) => invoke("finance:extend-session", data),
    getActiveSessions: () => invoke("finance:get-active-sessions"),
    adjustGameRounds: (data) => invoke("finance:adjust-game-rounds", data),
    swapSessionDevice: (data) => invoke("finance:swap-session-device", data),
    endSession: (data) => invoke("finance:end-session", data),
    getRoundState: () => invoke("rounds:get-state"),
    startRoundGroup: (data) => invoke("rounds:start-group", data),
    endRoundGroup: (groupId) => invoke("rounds:end-group", groupId),
    addWaitingPlayer: (playerId) => invoke("rounds:add-waiting-player", playerId),
    removeWaitingPlayer: (waitingId) => invoke("rounds:remove-waiting-player", waitingId),
    seatWaitingPlayers: (data) => invoke("rounds:seat-waiting-players", data),
    finishAndStartNextRound: (data) => invoke("rounds:finish-and-start-next", data),
    getVipOverview: () => invoke("vip:get-overview"),
    updateVipSettings: (data) => invoke("vip:update-settings", data),
    setManualVip: (data) => invoke("vip:set-manual", data),
    getGuestDebts: (query) => invoke("finance:get-guest-debts", query),
    settleGuestDebt: (data) => invoke("finance:settle-guest-debt", data),
    addGuestDebt: (data) => invoke("finance:add-guest-debt", data),
    getTournaments: () => invoke("tournaments:get-all"),
    createTournament: (data) => invoke("tournaments:create", data),
    setTournamentStatus: (data) => invoke("tournaments:set-status", data),
    getTournamentParticipants: (tournamentId) =>
      invoke("tournaments:get-participants", tournamentId),
    registerTournamentPlayer: (data) => invoke("tournaments:register-player", data),
    deleteTournament: (tournamentId) => invoke("tournaments:delete", tournamentId),
    getCategories: () => invoke("store:get-categories"),
    addCategory: (data) => invoke("store:add-category", data),
    updateCategory: (data) => invoke("store:update-category", data),
    deleteCategory: (categoryId) => invoke("store:delete-category", categoryId),
    getProducts: () => invoke("store:get-products"),
    addProduct: (data) => invoke("store:add-product", data),
    updateProduct: (data) => invoke("store:update-product", data),
    deleteProduct: (productId) => invoke("store:delete-product", productId),
    getProductMovements: (productId) => invoke("store:get-product-movements", productId),
    moveStock: (data) => invoke("store:move-stock", data),
    createSale: (data) => invoke("store:create-sale", data),
    getSales: () => invoke("store:get-sales"),
    getCurrentShift: () => invoke("billing:get-current-shift"),
    openShift: (data) => invoke("billing:open-shift", data),
    closeShift: (data) => invoke("billing:close-shift", data),
    getShiftHistory: () => invoke("billing:get-shift-history"),
    getBillingSummary: () => invoke("billing:get-summary"),
    getBillingDailyRevenue: () => invoke("billing:get-daily-revenue"),
    getBillingTransactions: (query) => invoke("billing:get-transactions", query),
    getBillingLedger: () => invoke("billing:get-ledger"),
    getExpenses: (query) => invoke("billing:get-expenses", query),
    addExpense: (data) => invoke("billing:add-expense", data),
    deleteExpense: (expenseId) => invoke("billing:delete-expense", expenseId),
    getReport: (payload) => invoke("reports:get", payload),
    getRemoteAccess: () => invoke("remote:status"),
    startRemoteAccess: () => invoke("remote:start"),
    stopRemoteAccess: () => invoke("remote:stop"),
  };
}
