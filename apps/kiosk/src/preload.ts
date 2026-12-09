import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("kioskApi", {
  start: (username: string) => ipcRenderer.invoke("kiosk:start", username),
  requestUnlock: (username: string) => ipcRenderer.invoke("kiosk:request-unlock", username),
  end: () => ipcRenderer.invoke("kiosk:end"),
  getInfo: () => ipcRenderer.invoke("kiosk:info"),
  voiceUrl: () => ipcRenderer.invoke("kiosk:voice-url"),
  setupInfo: () => ipcRenderer.invoke("kiosk:setup-info"),
  testConnection: (address: string) => ipcRenderer.invoke("kiosk:setup-test", address),
  saveStation: (input: { address: string; mac: string; code: string; launchAtLogin: boolean }) => ipcRenderer.invoke("kiosk:setup-save", input),
});

declare global {
  interface Window {
    kioskApi: {
      start: (username: string) => Promise<any>;
      requestUnlock: (username: string) => Promise<any>;
      end: () => Promise<any>;
      getInfo: () => Promise<any>;
    };
  }
}
