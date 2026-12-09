import { app } from "electron";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { invokeIpcChannel, hasIpcChannel } from "./ipcRegistry";
import { MANAGER_HTTP_PORT, getLanUrls, isRemoteDeniedChannel } from "./remoteAccess";
import {
  getCurrentStaff,
  listPublicStaffUsers,
  loginRemoteStaff,
  logoutRemoteToken,
  resolveRemoteToken,
  runWithStaff,
  runWithStaffAsync,
  toPublicStaff,
} from "./staff";

type SqliteDatabase = {
  prepare: (sql: string) => {
    get: (...params: unknown[]) => unknown;
    all: (...params: unknown[]) => unknown[];
    run: (...params: unknown[]) => unknown;
  };
  exec: (sql: string) => void;
};

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

const loginAttempts = new Map<string, number[]>();

function cors(res: http.ServerResponse) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET,POST,OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type,authorization");
  res.setHeader("cache-control", "no-store");
}

function send(res: http.ServerResponse, status: number, body: unknown) {
  cors(res);
  const payload = JSON.stringify(body ?? {});
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(payload);
}

function sendFile(res: http.ServerResponse, filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  cors(res);
  res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
}

function readJson(req: http.IncomingMessage) {
  return new Promise<any>((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += String(chunk);
      if (data.length > 2 * 1024 * 1024) reject(new Error("Request too large"));
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function bearerToken(req: http.IncomingMessage) {
  const header = String(req.headers.authorization || "");
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() ?? "";
}

function clientKey(req: http.IncomingMessage) {
  return String(req.socket.remoteAddress || "unknown");
}

function tooManyLogins(ip: string) {
  const now = Date.now();
  const recent = (loginAttempts.get(ip) || []).filter((at) => now - at < 60_000);
  recent.push(now);
  loginAttempts.set(ip, recent);
  return recent.length > 12;
}

function errorStatus(error: unknown) {
  const err = error as { message?: string; code?: string };
  const text = String(err?.message || error || "");
  const code = String(err?.code || "");
  if (code === "UNAUTHORIZED" || text === "UNAUTHORIZED" || text.includes("UNAUTHORIZED")) return 401;
  if (code === "FORBIDDEN" || text === "FORBIDDEN") return 403;
  return 400;
}

function rendererDir() {
  const candidates = [
    path.join(__dirname, "../renderer"),
    path.join(app.getAppPath(), "out/renderer"),
    path.join(process.cwd(), "out/renderer"),
  ];
  return candidates.find((dir) => fs.existsSync(path.join(dir, "index.html"))) ?? path.join(__dirname, "../renderer");
}

function safeJoin(root: string, pathname: string) {
  const relative = decodeURIComponent(pathname).replace(/^\/+/, "");
  const resolved = path.normalize(path.join(root, relative));
  if (!resolved.startsWith(path.normalize(root))) return null;
  return resolved;
}

async function proxyDev(req: http.IncomingMessage, res: http.ServerResponse) {
  const base = process.env.ELECTRON_RENDERER_URL;
  if (!base) return false;
  try {
    const target = new URL(req.url || "/", base);
    const proxied = await fetch(target, {
      method: "GET",
      headers: { accept: String(req.headers.accept || "*/*") },
    });
    cors(res);
    res.writeHead(proxied.status, {
      "content-type": proxied.headers.get("content-type") || "text/html; charset=utf-8",
    });
    const buffer = Buffer.from(await proxied.arrayBuffer());
    res.end(buffer);
    return true;
  } catch {
    return false;
  }
}

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string) {
  const root = rendererDir();
  const requested = pathname === "/" ? "/index.html" : pathname;
  const filePath = safeJoin(root, requested);
  if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    sendFile(res, filePath);
    return true;
  }
  const indexPath = path.join(root, "index.html");
  if (fs.existsSync(indexPath) && !pathname.startsWith("/api/")) {
    sendFile(res, indexPath);
    return true;
  }
  return false;
}

export function startMobileServer(db: SqliteDatabase) {
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === "OPTIONS") {
        cors(res);
        res.writeHead(204);
        res.end();
        return;
      }

      const url = new URL(req.url || "/", "http://localhost");
      const pathname = url.pathname;

      if (pathname === "/manifest.webmanifest") {
        send(res, 200, {
          name: "Noxus Arena Manager",
          short_name: "Noxus",
          display: "standalone",
          start_url: "/",
          background_color: "#050711",
          theme_color: "#050711",
        });
        return;
      }

      if (pathname === "/api/staff/users" && req.method === "GET") {
        send(res, 200, { ok: true, users: listPublicStaffUsers(db) });
        return;
      }

      if (pathname === "/api/staff/login" && req.method === "POST") {
        if (tooManyLogins(clientKey(req))) {
          send(res, 429, { ok: false, error: "Too many login attempts. Wait a minute." });
          return;
        }
        const body = await readJson(req);
        const result = loginRemoteStaff(db, body);
        send(res, 200, { ok: true, ...result });
        return;
      }

      if (pathname === "/api/staff/logout" && req.method === "POST") {
        logoutRemoteToken(db, bearerToken(req));
        send(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/staff/me" && req.method === "GET") {
        const session = resolveRemoteToken(db, bearerToken(req));
        if (!session) {
          send(res, 200, { ok: true, user: null });
          return;
        }
        const user = runWithStaff(
          { userId: session.userId, sessionId: session.sessionId, remote: true },
          () => getCurrentStaff(db),
        );
        send(res, 200, { ok: true, user: user ? toPublicStaff(user) : null });
        return;
      }

      if (pathname === "/api/invoke" && req.method === "POST") {
        const session = resolveRemoteToken(db, bearerToken(req));
        if (!session) {
          send(res, 401, { ok: false, error: "UNAUTHORIZED" });
          return;
        }
        const body = await readJson(req);
        const channel = String(body.channel || "").trim();
        const args = Array.isArray(body.args) ? body.args : [];
        if (!channel || !hasIpcChannel(channel)) {
          send(res, 404, { ok: false, error: `UNKNOWN_CHANNEL:${channel}` });
          return;
        }
        if (isRemoteDeniedChannel(channel)) {
          send(res, 403, { ok: false, error: "Use the PC Manager for this action" });
          return;
        }
        const result = await runWithStaffAsync(
          { userId: session.userId, sessionId: session.sessionId, remote: true },
          () => invokeIpcChannel(channel, ...args),
        );
        send(res, 200, { ok: true, result });
        return;
      }

      if (pathname.startsWith("/api/")) {
        send(res, 404, { ok: false, error: "NOT_FOUND" });
        return;
      }

      if (serveStatic(req, res, pathname)) return;
      if (await proxyDev(req, res)) return;
      send(res, 503, {
        ok: false,
        error: "Manager UI is not built yet. Run the Windows app after pnpm run build, or open during pnpm dev.",
        lanUrls: getLanUrls(),
      });
    } catch (error: unknown) {
      send(res, errorStatus(error), {
        ok: false,
        error: String((error as { message?: string })?.message || error),
      });
    }
  });

  server.on("error", (error) => {
    console.error("Manager HTTP server error", error);
  });

  server.listen(MANAGER_HTTP_PORT, "0.0.0.0", () => {
    console.log(`Manager HTTP listening on 0.0.0.0:${MANAGER_HTTP_PORT}`);
  });

  return server;
}
