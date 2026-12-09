import koffi from "koffi";

const user32 = koffi.load("user32.dll");
const kernel32 = koffi.load("kernel32.dll");

const RECT = koffi.struct("PS5_EMBED_RECT", {
  left: "int32_t",
  top: "int32_t",
  right: "int32_t",
  bottom: "int32_t",
});


// Window validation
export const IsWindow = user32.func(
  "int __stdcall IsWindow(void *hWnd)"
);

export const IsWindowVisible = user32.func(
  "int __stdcall IsWindowVisible(void *hWnd)"
);

export const GetParent = user32.func(
  "void * __stdcall GetParent(void *hWnd)"
);

export const GetWindowThreadProcessId = user32.func(
  "uint32_t __stdcall GetWindowThreadProcessId(void *hWnd, _Out_ uint32_t *lpdwProcessId)"
);

// Window hierarchy
export const SetParent = user32.func(
  "void * __stdcall SetParent(void *hWndChild, void *hWndNewParent)"
);

// Window styles — pointer-sized values on 64-bit Windows
export const GetWindowLongPtrW = user32.func(
  "intptr_t __stdcall GetWindowLongPtrW(void *hWnd, int nIndex)"
);

export const SetWindowLongPtrW = user32.func(
  "intptr_t __stdcall SetWindowLongPtrW(void *hWnd, int nIndex, intptr_t dwNewLong)"
);

// Position and geometry
export const SetWindowPos = user32.func(
  "int __stdcall SetWindowPos(void *hWnd, void *hWndInsertAfter, int X, int Y, int cx, int cy, uint32_t uFlags)"
);

export const GetWindowRect = user32.func(
  "int __stdcall GetWindowRect(void *hWnd, _Out_ RECT *lpRect)"
);

// Error handling
export const SetLastError = kernel32.func(
  "void __stdcall SetLastError(uint32_t dwErrCode)"
);

export const GetLastError = kernel32.func(
  "uint32_t __stdcall GetLastError()"
);

export const WINDOW_STYLE = {
  GWL_STYLE: -16,
  GWL_EXSTYLE: -20,
  WS_CHILD: 0x40000000,
  WS_POPUP: 0x80000000,
  WS_CAPTION: 0x00C00000,
  WS_THICKFRAME: 0x00040000,
  WS_SYSMENU: 0x00080000,
  WS_MINIMIZEBOX: 0x00020000,
  WS_MAXIMIZEBOX: 0x00010000,
} as const;

export const WINDOW_POS_FLAGS = {
  SWP_NOZORDER: 0x0004,
  SWP_NOACTIVATE: 0x0010,
  SWP_FRAMECHANGED: 0x0020,
  SWP_SHOWWINDOW: 0x0040,
} as const;

export function hwndFromHex(value: string): bigint {
  if (!/^0x[0-9a-f]+$/i.test(value)) {
    throw new Error("Invalid HWND format");
  }
  return BigInt(value);
}


