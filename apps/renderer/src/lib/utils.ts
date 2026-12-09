function deviceNumber(name: string) {
  const match = String(name || "").match(/(\d+)/);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

export function compareDeviceNames(a: string, b: string) {
  const label = (name: string) => name.replace(/\d+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  return label(a).localeCompare(label(b)) || deviceNumber(a) - deviceNumber(b) || a.localeCompare(b);
}

export function sortDevices<T extends { id?: number; name?: string }>(devices: T[]) {
  return [...devices].sort(
    (a, b) => compareDeviceNames(String(a.name || ""), String(b.name || "")) || Number(a.id || 0) - Number(b.id || 0),
  );
}
