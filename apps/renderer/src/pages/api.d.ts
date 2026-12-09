export {};

declare global {
  interface Window {
    api: NoxusApi;
  }
}

type StaffRole = "Admin" | "Staff";
type ShiftRange = "today" | "week" | "month" | "custom";
type GuestDebtStatus = "Open" | "Paid" | "All";
type TournamentStatus = "Draft" | "Registration" | "Running" | "Completed";

type StoreSaleItem = {
  productId: number;
  quantity: number;
  unitPrice: number;
};

type CreateSalePayload =
  | {
      paymentType: "cash";
      customerName?: string;
      note?: string;
      items: StoreSaleItem[];
    }
  | {
      paymentType: "player";
      playerId: number;
      customerName?: string;
      note?: string;
      items: StoreSaleItem[];
    };

type NoxusApi = {
  getDevices: () => Promise<any>;
  addDevice: (device: {
    name: string;
    type: string;
    ip?: string;
    mac?: string;
    price: string;
  }) => Promise<any>;
  updateDevice: (data: {
    deviceId: number;
    name: string;
    type: string;
    ip?: string;
    mac?: string;
    price: string;
    status?: "Available" | "Busy";
  }) => Promise<any>;
  deleteDevice: (deviceId: number) => Promise<any>;

  getCurrentStaff: () => Promise<any>;
  staffLogin: (userIdOrPin: number | string, pin?: string) => Promise<any>;
  staffLogout: () => Promise<any>;
  listStaffUsers: () => Promise<any>;
  createStaffUser: (data: { name: string; role: StaffRole; pin: string }) => Promise<any>;
  setStaffUserActive: (data: { userId: number; active: boolean }) => Promise<any>;
  getAuditLog: () => Promise<any>;

  getSettings: () => Promise<any>;
  updateSettings: (updates: {
    currency?: string;
    roundingMode?: "minute" | "quarter_hour" | "hour";
    minimumMinutes?: number;
    defaultGuestPayment?: "cash" | "debt";
    debtLimit?: number;
  }) => Promise<any>;
  getBackupStatus: () => Promise<{
    folder: string;
    lastAt: string | null;
    lastPath: string | null;
    backups: Array<{ name: string; path: string; size: number; mtime: string }>;
  }>;
  createBackupNow: () => Promise<any>;
  chooseBackupFolder: () => Promise<any>;
  openBackupFolder: () => Promise<any>;
  restoreBackup: (filePath: string) => Promise<any>;

  getCsConfig: () => Promise<any>;
  getCsWorkshopConfig: (data?: { gameBinPath?: string }) => Promise<{
    exists: boolean;
    configPath: string;
    serverAddonIds: string[];
    clientAddonIds: string[];
    defaultWorkshopId: string;
    multiAddonManagerInstalled: boolean;
    nyriumSkinsInstalled: boolean;
  }>;
  updateCsWorkshopConfig: (data: { gameBinPath?: string; workshopId: string }) => Promise<{
    exists: boolean;
    configPath: string;
    serverAddonIds: string[];
    clientAddonIds: string[];
    defaultWorkshopId: string;
    multiAddonManagerInstalled: boolean;
    nyriumSkinsInstalled: boolean;
    backupPath: string | null;
  }>;
  updateCsConfig: (data: { host?: string; port?: number; password?: string }) => Promise<any>;
  getCsStatus: () => Promise<any>;
  getCsCfgCommands: () => Promise<{ commands: string; gameBinPath?: string }>;
  updateCsCfgCommands: (data: { commands: string; gameBinPath?: string }) => Promise<{ commands: string; cfgPath?: string; skipped?: string[]; mapGroupWarning?: string }>;
  csAction: (data: { action: string; value?: string | number | boolean; gameBinPath?: string }) => Promise<any>;
  sendCsCommand: (command: string) => Promise<any>;
  getCsProcessStatus: () => Promise<any>;
  startCsServer: (data?: { gameBinPath?: string; map?: string; hostname?: string; rconPassword?: string; port?: number; lan?: boolean }) => Promise<any>;
  stopCsServer: () => Promise<any>;
  checkCounterStrikeSharp: (data?: { gameBinPath?: string }) => Promise<any>;
  installCounterStrikeSharp: (data?: { gameBinPath?: string }) => Promise<any>;

  getKioskMode: () => Promise<any>;
  setKioskMode: (data: { enabled: boolean; force?: boolean }) => Promise<any>;
  setDeviceKioskMode: (data: { deviceId: number; enabled: boolean; force?: boolean }) => Promise<any>;
  kioskAnnounce: (data: { sound: string; targetDeviceId?: number | null }) => Promise<any>;
  startKioskVoice: (data: { targetDeviceId?: number | null }) => Promise<any>;
  sendKioskVoice: (data: { pcm: string; sampleRate?: number; targetDeviceId?: number | null }) => Promise<any>;
  stopKioskVoice: () => Promise<any>;
  listKioskUnlockRequests: () => Promise<any>;
  approveKioskUnlock: (data: { id: string }) => Promise<any>;
  dismissKioskUnlock: (data: { id: string }) => Promise<any>;

  getPlayers: () => Promise<any>;
  addPlayer: (player: {
    name: string;
    username: string;
    phone?: string;
    initialDeposit?: number;
    image?: string;
  }) => Promise<any>;
  updatePlayer: (player: {
    playerId: number;
    name: string;
    username: string;
    phone?: string;
    image?: string | null;
  }) => Promise<any>;
  deletePlayer: (playerId: number) => Promise<any>;
  topUpPlayer: (data: { playerId: number; amount: number; note?: string }) => Promise<any>;
  setPlayerWalletBalance: (data: { playerId: number; newBalance: number; reason?: string }) => Promise<any>;
  payPlayerDebt: (data: { playerId: number; amount: number; note?: string }) => Promise<any>;
  writeOffPlayerDebt: (data: {
    playerId: number;
    amount?: number;
    note?: string;
  }) => Promise<any>;
  getPlayerTransactions: (playerId: number) => Promise<any>;

  startSession: (data: {
    deviceId: number;
    playerId?: number | null;
    customerName?: string;
    guestPhone?: string;
    guestNotes?: string;
    plannedMinutes?: number | null;
    plannedBudget?: number | null;
    allowOverLimit?: boolean;
  }) => Promise<any>;
  startRoundSession: (data: {
    deviceId: number;
    playerId?: number | null;
    customerName?: string;
    guestPhone?: string;
    guestNotes?: string;
    fixedPrice: number;
    roundTitle?: string;
    allowOverLimit?: boolean;
  }) => Promise<any>;
  extendSession: (data: {
    sessionId: number;
    extraMinutes?: number | null;
    extraBudget?: number | null;
  }) => Promise<any>;
  getActiveSessions: () => Promise<any>;
  adjustGameRounds: (data: {
    sessionId: number;
    delta: number;
  }) => Promise<any>;
  swapSessionDevice: (data: { sessionId: number; targetDeviceId: number }) => Promise<any>;
  endSession: (data: {
    sessionId: number;
    guestPaymentMethod?: "cash" | "debt";
    playerPaymentMethod?: "cash" | "wallet";
  }) => Promise<any>;

  getRoundState: () => Promise<any>;
  startRoundGroup: (data: { playerIds: number[]; fixedPrice: number; title?: string; allowOverLimit?: boolean }) => Promise<any>;
  endRoundGroup: (groupId: number) => Promise<any>;
  addWaitingPlayer: (playerId: number) => Promise<any>;
  removeWaitingPlayer: (waitingId: number) => Promise<any>;
  seatWaitingPlayers: (data?: { allowOverLimit?: boolean }) => Promise<any>;
  finishAndStartNextRound: (data: { groupId: number; winnerPlayerIds: number[] }) => Promise<any>;

  getVipOverview: () => Promise<any>;
  updateVipSettings: (data: {
    spendPerPoint: number;
    roundPoints: number;
    autoVipThreshold: number;
  }) => Promise<any>;
  setManualVip: (data: { playerId: number; enabled: boolean }) => Promise<any>;

  getGuestDebts: (query?: {
    query?: string;
    status?: GuestDebtStatus;
    start?: string;
    end?: string;
    limit?: number;
  }) => Promise<any>;
  settleGuestDebt: (data: { debtId: number; paidAmount: number; note?: string }) => Promise<any>;
  addGuestDebt: (data: {
    guestName: string;
    phone?: string;
    identityNotes?: string;
    amount: number;
    note?: string;
  }) => Promise<any>;

  getTournaments: () => Promise<any>;
  createTournament: (data: {
    name: string;
    game: string;
    startAt: string;
    maxPlayers: number;
    entryFee: number;
    prize: number;
  }) => Promise<any>;
  setTournamentStatus: (data: { tournamentId: number; status: TournamentStatus }) => Promise<any>;
  getTournamentParticipants: (tournamentId: number) => Promise<any>;
  registerTournamentPlayer: (data: { tournamentId: number; playerId: number }) => Promise<any>;
  deleteTournament: (tournamentId: number) => Promise<any>;

  getCategories: () => Promise<any>;
  addCategory: (data: { name: string; color?: string; sortOrder?: number; active?: boolean }) => Promise<any>;
  updateCategory: (data: {
    categoryId: number;
    name?: string;
    color?: string;
    sortOrder?: number;
    active?: boolean;
  }) => Promise<any>;
  deleteCategory: (categoryId: number) => Promise<any>;

  getProducts: () => Promise<any>;
  addProduct: (data: {
    name: string;
    sku?: string;
    unit?: string;
    salePrice: number;
    costPrice?: number;
    initialStock?: number;
    active?: boolean;
    categoryId?: number | null;
    image?: string | null;
  }) => Promise<any>;
  updateProduct: (data: {
    productId: number;
    name?: string;
    sku?: string;
    unit?: string;
    salePrice?: number;
    costPrice?: number;
    active?: boolean;
    categoryId?: number | null;
    image?: string | null;
  }) => Promise<any>;
  deleteProduct: (productId: number) => Promise<any>;
  getProductMovements: (productId: number) => Promise<any>;
  moveStock: (data: {
    productId: number;
    quantity: number;
    mode?: "delta" | "set";
    reason: "PURCHASE" | "ADJUSTMENT" | "RETURN";
    note?: string;
  }) => Promise<any>;
  createSale: (data: CreateSalePayload) => Promise<any>;
  getSales: () => Promise<any>;

  getCurrentShift: () => Promise<any>;
  openShift: (data: { openingCash: number }) => Promise<any>;
  closeShift: (data: { actualCash: number }) => Promise<any>;
  getShiftHistory: () => Promise<any>;
  getBillingSummary: () => Promise<any>;
  getBillingDailyRevenue: () => Promise<any>;
  getBillingTransactions: (query?: {
    range?: ShiftRange;
    start?: string;
    end?: string;
    staffUserId?: number | null;
    shiftId?: number | null;
    type?: string;
    payment?: string;
    search?: string;
    limit?: number;
    offset?: number;
    newestFirst?: boolean;
  }) => Promise<any>;
  getBillingLedger: () => Promise<any>;
  getExpenses: (query?: { limit?: number; offset?: number }) => Promise<{ items: any[]; total: number }>;
  addExpense: (data: {
    title: string;
    category: string;
    amount: number;
    note?: string;
    spentAt?: string;
  }) => Promise<any>;
  deleteExpense: (expenseId: number) => Promise<any>;

  getReport: (payload: { range: ShiftRange; start?: string; end?: string }) => Promise<any>;

  requestFocus: () => void;
  isRemote?: boolean;
  getRemoteAccess: () => Promise<{
    running: boolean;
    starting?: boolean;
    url: string | null;
    error: string | null;
    port: number;
    lanUrls: string[];
  }>;
  startRemoteAccess: () => Promise<any>;
  stopRemoteAccess: () => Promise<any>;

  // PS5 Monitoring
  staffSetupRequired: () => Promise<boolean>;
  staffSetupAdmin: (data: { name: string; pin: string }) => Promise<{ id: number }>;
  getKioskPairingStatus: () => Promise<{ urls: string[]; stations: Array<{ id: number; name: string; paired: 0 | 1; lastSeen: number | null }> }>;
  issueKioskPairing: (deviceId: number) => Promise<{ code: string; expiresAt: number; name: string }>;
  revokeKioskPairing: (deviceId: number) => Promise<void>;

  previewInput: (token: number, ...values: number[]) => Promise<void>;
  setPS5PreviewFullscreen: (enabled: boolean) => Promise<boolean>;
  startPreview: (mac: string) => Promise<number>;
  readPreview: (token: number) => Promise<Uint8Array[]>;
  stopPreview: (token: number) => Promise<void>;
  openPS5Monitoring: () => Promise<any>;
  pairPS5: (mac: string, account: string, pin: string) => Promise<void>;
  linkPS5Station: (id: number, mac: string) => Promise<void>;
  startPS5NativeDiscovery: () => Promise<{
    searching: boolean;
    networkAvailable: boolean;
    permissionDenied: boolean;
    visited: number;
    targets: number;
    devices: Array<{ name: string; ip: string; mac: string; paired: boolean }>;
    error?: string;
  }>;
  getPS5NativeDiscovery: () => Promise<{
    searching: boolean;
    networkAvailable: boolean;
    permissionDenied: boolean;
    visited: number;
    targets: number;
    devices: Array<{ name: string; ip: string; mac: string; paired: boolean }>;
    error?: string;
  }>;
  getPS5Status: () => Promise<Array<{
    deviceId: number;
    name: string;
    ip: string | null;
    type: string;
    running: boolean;
    pid: number | null;
    startedAt: string | null;
    error: string | null;
    externalRunning?: boolean;
    connected?: boolean;
    connectedIp?: string | null;
    connectionState?: "connected" | "not-connected";
    processState?: "managed" | "external" | "stopped";
    canStop?: boolean;
    canStart?: boolean;
  }>>;
  startPS5: (deviceId: number) => Promise<any>;
  stopPS5: (deviceId: number) => Promise<any>;

  attachPS5Video: (targetId: "one" | "two", bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
    devicePixelRatio: number;
  }) => Promise<{
    success: boolean;
    attached: boolean;
    pid?: number;
  }>;

  updatePS5VideoBounds: (targetId: "one" | "two", bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
    devicePixelRatio: number;
  }) => Promise<{
    success: boolean;
    attached: boolean;
    resized: boolean;
    pid?: number;
  }>;

  detachPS5Video: (targetId: "one" | "two") => Promise<{
    success: boolean;
    attached: boolean;
  }>;
};



