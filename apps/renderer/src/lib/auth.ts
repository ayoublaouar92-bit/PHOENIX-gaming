function errorField(error: unknown, key: "message" | "code") {
  return typeof error === "object" && error !== null && key in error
    ? String((error as Record<string, unknown>)[key] || "")
    : "";
}

export function isUnauthorizedError(err: unknown) {
  const msg = errorField(err, "message");
  const code = errorField(err, "code");
  return msg.includes("UNAUTHORIZED") || code === "UNAUTHORIZED";
}

export function handleUnauthorized(err: unknown) {
  if (!isUnauthorizedError(err)) return false;

  console.info("Please sign in from the Staff page first.");
  window.location.hash = "#/staff";
  return true;
}
