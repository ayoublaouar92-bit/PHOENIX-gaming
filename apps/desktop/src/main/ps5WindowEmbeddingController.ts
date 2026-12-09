import { discoverTopLevelWindows } from "./ps5WindowEmbedding";
import {
  IsWindow,
  IsWindowVisible,
  GetParent,
  GetWindowThreadProcessId,
  SetParent,
  GetWindowLongPtrW,
  SetWindowLongPtrW,
  SetWindowPos,
  SetLastError,
  GetLastError,
  WINDOW_STYLE,
  WINDOW_POS_FLAGS,
  hwndFromHex,
} from "./ps5WindowEmbeddingNative";

export type Ps5TargetId = "one" | "two";

const TARGET_TITLES: Record<Ps5TargetId, string> = {
  one: "chiaki-ng:Noxus-PS5-ONE",
  two: "chiaki-ng:Noxus-PS5-TWO",
};

const STYLE_MASK =
  BigInt(WINDOW_STYLE.WS_POPUP) |
  BigInt(WINDOW_STYLE.WS_CAPTION) |
  BigInt(WINDOW_STYLE.WS_THICKFRAME) |
  BigInt(WINDOW_STYLE.WS_SYSMENU) |
  BigInt(WINDOW_STYLE.WS_MINIMIZEBOX) |
  BigInt(WINDOW_STYLE.WS_MAXIMIZEBOX);

const POSITION_FLAGS =
  WINDOW_POS_FLAGS.SWP_NOZORDER |
  WINDOW_POS_FLAGS.SWP_NOACTIVATE |
  WINDOW_POS_FLAGS.SWP_FRAMECHANGED;

interface OriginalWindowState {
  hwnd: bigint;
  pid: number;
  parent: bigint;
  style: number;
  exStyle: number;
  bounds: { left: number; top: number; right: number; bottom: number };
}

const savedStates = new Map<Ps5TargetId, OriginalWindowState>();

function assertTargetId(value: string): asserts value is Ps5TargetId {
  if (value !== "one" && value !== "two") {
    throw new Error("Invalid PS5 target ID.");
  }
}

function checkWindow(hwnd: bigint): void {
  if (!IsWindow(hwnd)) throw new Error("The native window is no longer valid.");
}

function setParentChecked(hwnd: bigint, parent: bigint): void {
  SetLastError(0);
  const previous = SetParent(hwnd, parent);
  const error = GetLastError();
  if ((previous === null || previous === 0n) && error !== 0) {
    throw new Error(`SetParent failed. Win32 error: ${error}`);
  }
}

function setLongChecked(hwnd: bigint, index: number, value: number): void {
  SetLastError(0);
  const previous = SetWindowLongPtrW(hwnd, index, value);
  const error = GetLastError();
  if (previous === 0 && error !== 0) {
    throw new Error(`SetWindowLongPtrW failed. Win32 error: ${error}`);
  }
}

function positionChecked(hwnd: bigint, x: number, y: number, width: number, height: number): void {
  if (![x, y, width, height].every(Number.isFinite) || width < 1 || height < 1) {
    throw new Error("Invalid native window dimensions.");
  }
  const success = SetWindowPos(
    hwnd, 0n, Math.round(x), Math.round(y), Math.round(width), Math.round(height), POSITION_FLAGS,
  );
  if (!success) throw new Error(`SetWindowPos failed. Win32 error: ${GetLastError()}`);
}

function findTarget(targetId: Ps5TargetId) {
  const targetTitle = TARGET_TITLES[targetId];
  const matches = discoverTopLevelWindows().filter((window) =>
    window.title === targetTitle && window.visible && window.parent === "0x0" && window.bounds !== null,
  );
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one visible independent ${targetId.toUpperCase()} Chiaki window; found ${matches.length}.`);
  }
  const target = matches[0];
  if (!target) throw new Error("No matching Chiaki window.");
  const hwnd = hwndFromHex(target.hwnd);
  checkWindow(hwnd);
  if (!IsWindowVisible(hwnd)) throw new Error("Chiaki window is not visible.");
  const pidBuffer = [0];
  GetWindowThreadProcessId(hwnd, pidBuffer);
  if (pidBuffer[0] !== target.pid) throw new Error("Chiaki PID changed during validation.");
  return { target, hwnd };
}

export function attachChiakiWindow(
  targetId: Ps5TargetId,
  hostHwnd: bigint,
  bounds: { x: number; y: number; width: number; height: number },
): { success: true; pid: number } {
  assertTargetId(targetId);
  if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) || bounds.width < 1 || bounds.height < 1) {
    throw new Error("Invalid initial embedding bounds.");
  }
  if (savedStates.has(targetId)) throw new Error(`${targetId.toUpperCase()} is already attached.`);
  checkWindow(hostHwnd);
  const { target, hwnd } = findTarget(targetId);
  if (hwnd === hostHwnd) throw new Error("Host and child HWND cannot be identical.");
  const parent = GetParent(hwnd);
  if (parent !== null && parent !== 0n) throw new Error("Chiaki already has a parent window.");
  if (!target.bounds) throw new Error("Original Chiaki bounds are unavailable.");

  const original: OriginalWindowState = {
    hwnd,
    pid: target.pid,
    parent: parent ?? 0n,
    style: GetWindowLongPtrW(hwnd, WINDOW_STYLE.GWL_STYLE),
    exStyle: GetWindowLongPtrW(hwnd, WINDOW_STYLE.GWL_EXSTYLE),
    bounds: target.bounds,
  };
  savedStates.set(targetId, original);
  try {
    const childStyle = Number(BigInt.asIntN(32,
      (BigInt(original.style) & ~STYLE_MASK) | BigInt(WINDOW_STYLE.WS_CHILD),
    ));
    setLongChecked(hwnd, WINDOW_STYLE.GWL_STYLE, childStyle);
    setParentChecked(hwnd, hostHwnd);
    positionChecked(hwnd, bounds.x, bounds.y, bounds.width, bounds.height);
    return { success: true, pid: original.pid };
  } catch (error) {
    try {
      restoreOriginalWindow(targetId);
    } catch (restoreError) {
      throw new Error(`Attach failed: ${String(error)}. Automatic restore also failed: ${String(restoreError)}`);
    }
    throw error;
  }
}

export function resizeChiakiWindow(
  targetId: Ps5TargetId, x: number, y: number, width: number, height: number,
): void {
  assertTargetId(targetId);
  const saved = savedStates.get(targetId);
  if (!saved) throw new Error(`No ${targetId.toUpperCase()} Chiaki window is attached.`);
  checkWindow(saved.hwnd);
  positionChecked(saved.hwnd, x, y, width, height);
}

function restoreOriginalWindow(targetId: Ps5TargetId): void {
  const original = savedStates.get(targetId);
  if (!original) return;
  checkWindow(original.hwnd);
  setParentChecked(original.hwnd, original.parent);
  setLongChecked(original.hwnd, WINDOW_STYLE.GWL_STYLE, original.style);
  setLongChecked(original.hwnd, WINDOW_STYLE.GWL_EXSTYLE, original.exStyle);
  positionChecked(
    original.hwnd,
    original.bounds.left,
    original.bounds.top,
    original.bounds.right - original.bounds.left,
    original.bounds.bottom - original.bounds.top,
  );
  savedStates.delete(targetId);
}

export function detachChiakiWindow(targetId: Ps5TargetId): void {
  assertTargetId(targetId);
  restoreOriginalWindow(targetId);
}

export function detachAllChiakiWindows(): void {
  const errors: string[] = [];
  for (const targetId of ["one", "two"] as const) {
    try { restoreOriginalWindow(targetId); }
    catch (error) { errors.push(`${targetId.toUpperCase()}: ${String(error)}`); }
  }
  if (errors.length) throw new Error(errors.join(" | "));
}

export function isChiakiWindowAttached(targetId: Ps5TargetId): boolean {
  assertTargetId(targetId);
  const saved = savedStates.get(targetId);
  return saved !== undefined && Boolean(IsWindow(saved.hwnd));
}
