import koffi from "koffi";

const user32 = koffi.load("user32.dll");

const RECT = koffi.struct("RECT", {
  left: "int32_t",
  top: "int32_t",
  right: "int32_t",
  bottom: "int32_t",
});

const GetWindowThreadProcessId = user32.func(
  "uint32_t __stdcall GetWindowThreadProcessId(void *hWnd, _Out_ uint32_t *lpdwProcessId)"
);

const IsWindow = user32.func(
  "int __stdcall IsWindow(void *hWnd)"
);

const IsWindowVisible = user32.func(
  "int __stdcall IsWindowVisible(void *hWnd)"
);

const GetParent = user32.func(
  "void * __stdcall GetParent(void *hWnd)"
);

const GetWindowRect = user32.func(
  "int __stdcall GetWindowRect(void *hWnd, _Out_ RECT *lpRect)"
);

const GetWindowTextW = user32.func(
  "int __stdcall GetWindowTextW(void *hWnd, _Out_ uint16_t *lpString, int nMaxCount)"
);

const EnumWindowsProc = koffi.proto(
  "int __stdcall EnumWindowsProc(void *hwnd, intptr_t lParam)"
);

export interface DiscoveredWindow {
  hwnd: string;
  pid: number;
  visible: boolean;
  parent: string;
  title: string;
  bounds: {
    left: number;
    top: number;
    right: number;
    bottom: number;
  } | null;
}

function pointerToHex(value: bigint | null): string {
  if (value === null || value === 0n) return "0x0";
  return `0x${value.toString(16)}`;
}

export function discoverTopLevelWindows(): DiscoveredWindow[] {
  const windows: DiscoveredWindow[] = [];

  const callback = koffi.register(
    (hwnd: bigint, _lParam: bigint): number => {
      try {
        if (!IsWindow(hwnd)) return 1;

        const pidBuffer = [0];
        GetWindowThreadProcessId(hwnd, pidBuffer);

        const pid = pidBuffer[0] ?? 0;
        const visible = Boolean(IsWindowVisible(hwnd));
        const parent = GetParent(hwnd);

        const titleBuffer = Buffer.alloc(1024);
        GetWindowTextW(hwnd, titleBuffer, 512);

        const title = titleBuffer
          .toString("utf16le")
          .replace(/\0.*$/, "");

        const rect = {
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
        };

        const hasRect = Boolean(GetWindowRect(hwnd, rect));

        windows.push({
          hwnd: pointerToHex(hwnd),
          pid,
          visible,
          parent: pointerToHex(parent),
          title,
          bounds: hasRect ? rect : null,
        });
      } catch {
        // Do not allow a JS exception to cross the native callback boundary.
      }

      return 1;
    },
    koffi.pointer(EnumWindowsProc)
  );

  try {
    const EnumWindows = user32.func(
      "int __stdcall EnumWindows(EnumWindowsProc *lpEnumFunc, intptr_t lParam)"
    );

    EnumWindows(callback, 0);
  } finally {
    koffi.unregister(callback);
  }

  return windows;
}
