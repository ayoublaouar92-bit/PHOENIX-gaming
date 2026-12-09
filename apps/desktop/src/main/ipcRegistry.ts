import { ipcMain, type IpcMainInvokeEvent } from "electron";

type IpcHandler = (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => unknown;

const handlers = new Map<string, IpcHandler>();
const originalHandle = ipcMain.handle.bind(ipcMain);
const originalRemoveHandler = ipcMain.removeHandler.bind(ipcMain);

ipcMain.handle = ((
  channel: string,
  listener: IpcHandler,
) => {
  handlers.set(channel, listener);
  return originalHandle(channel, listener);
}) as typeof ipcMain.handle;

ipcMain.removeHandler = ((channel: string) => {
  handlers.delete(channel);
  return originalRemoveHandler(channel);
}) as typeof ipcMain.removeHandler;

export function hasIpcChannel(channel: string) {
  return handlers.has(channel);
}

export async function invokeIpcChannel(channel: string, ...args: unknown[]) {
  const handler = handlers.get(channel);
  if (!handler) throw new Error(`UNKNOWN_CHANNEL:${channel}`);
  return await handler({} as IpcMainInvokeEvent, ...args);
}
