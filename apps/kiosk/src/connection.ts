import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function managerAddress(value: string) {
  const address = value.trim();
  const url = new URL(address.includes("://") ? address : `http://${address}`);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) throw new Error("Enter a Manager address and port.");
  if (!url.port) url.port = "3939";
  return url.origin;
}

export function sign(key: string, message: string) {
  return createHmac("sha256", key).update(message).digest("hex");
}

export function requestProof(secret: string, mac: string, method: string, resource: string, body = "") {
  const time = String(Date.now());
  const nonce = randomBytes(16).toString("hex");
  const hash = createHash("sha256").update(body).digest("hex");
  const signature = sign(secret, [mac, time, nonce, method, resource, hash].join("\n"));
  return { time, nonce, signature };
}

export function verifyResponse(secret: string, nonce: string, status: number, body: string, signature: string | null) {
  const actual = Buffer.from(signature ?? "");
  const hash = createHash("sha256").update(body).digest("hex");
  const expected = Buffer.from(sign(secret, `response:${nonce}:${status}:${hash}`));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new Error("Manager response could not be verified. Check the connection or pair this station again.");
  }
}

export async function setupRequest(url: string, init: RequestInit = {}) {
  const response = await fetch(url, {
    ...init, signal: AbortSignal.timeout(5000), redirect: "error",
  });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

function verifyManager(result: unknown, secret: string, mac: string, nonce: string) {
  const actual = Buffer.from(typeof result === "string" ? result : "");
  const expected = Buffer.from(sign(secret, `manager:${mac}:${nonce}`));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new Error("The Manager identity could not be verified.");
  }
}

export async function acceptInvitation(origin: string, mac: string, code: string) {
  if (!/^\d{5}$/.test(code)) throw new Error("Enter the complete pairing code shown in Manager.");
  const nonce = randomBytes(16).toString("hex");
  const secret = sign(code, `station:${mac}`);
  const result = await setupRequest(`${origin}/api/kiosk/pair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mac, nonce, proof: sign(code, `pair:${mac}:${nonce}`) }),
  });
  verifyManager(result.proof, secret, mac, nonce);
  return { secret, name: String(result.name || "Kiosk") };
}

export async function confirmManager(origin: string, mac: string, secret: string) {
  const nonce = randomBytes(16).toString("hex");
  const result = await setupRequest(`${origin}/api/kiosk/identity?mac=${encodeURIComponent(mac)}&nonce=${nonce}`);
  verifyManager(result.proof, secret, mac, nonce);
}
