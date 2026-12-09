import { createHash } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Socket } from "node:net";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

type VoiceClient = {
  socket: Socket;
  buffer: Buffer;
  deviceId: number | null;
};

type VoiceMessage = {
  t: "s" | "v" | "e";
  r?: number;
  d?: string;
  id?: number | null;
};

const clients = new Set<VoiceClient>();

export function disconnectKioskVoiceStation(deviceId: number) {
  for (const client of clients) if (client.deviceId === deviceId) client.socket.destroy();
}
let voiceOpen = false;
let voiceTarget: number | null = null;
let voiceUntil = 0;

function acceptKey(key: string) {
  return createHash("sha1").update(key + GUID).digest("base64");
}

function encodeText(text: string) {
  const payload = Buffer.from(text, "utf8");
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function readFrame(buffer: Buffer) {
  if (buffer.length < 2) return null;
  const first = buffer.readUInt8(0);
  const second = buffer.readUInt8(1);
  const opcode = first & 0x0f;
  const masked = Boolean(second & 0x80);
  let length = second & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < 4) return null;
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buffer.length < 10) return null;
    length = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }
  if (masked) offset += 4;
  if (buffer.length < offset + length) return null;
  let payload = buffer.subarray(offset, offset + length);
  if (masked) {
    const mask = buffer.subarray(offset - 4, offset);
    payload = Buffer.from(payload);
    for (let index = 0; index < payload.length; index += 1) {
      payload.writeUInt8(payload.readUInt8(index) ^ mask.readUInt8(index % 4), index);
    }
  }
  return { opcode, payload, rest: buffer.subarray(offset + length) };
}

function sendJson(socket: Socket, message: VoiceMessage) {
  if (socket.destroyed) return;
  try {
    socket.write(encodeText(JSON.stringify(message)));
  } catch {
    /* ignore */
  }
}

export function broadcastKioskVoice(message: VoiceMessage) {
  const target = message.id ?? null;
  for (const client of clients) {
    if (target && client.deviceId !== target) continue;
    sendJson(client.socket, message);
  }
}

export function startLiveKioskVoice(targetDeviceId: number | null) {
  voiceOpen = true;
  voiceTarget = targetDeviceId;
  voiceUntil = Date.now() + 120_000;
  broadcastKioskVoice({ t: "s", id: targetDeviceId });
  return { ok: true, listeners: clients.size };
}

export function sendLiveKioskVoice(pcm: string, sampleRate: number, targetDeviceId?: number | null) {
  if (!voiceOpen || Date.now() > voiceUntil) throw new Error("VOICE_NOT_ACTIVE");
  if (!pcm || pcm.length > 120_000) throw new Error("VOICE_CHUNK_TOO_LARGE");
  voiceUntil = Date.now() + 120_000;
  const target = targetDeviceId == null ? voiceTarget : targetDeviceId;
  broadcastKioskVoice({ t: "v", r: sampleRate || 16000, d: pcm, id: target });
  return { ok: true };
}

export function stopLiveKioskVoice() {
  voiceOpen = false;
  voiceUntil = 0;
  broadcastKioskVoice({ t: "e", id: voiceTarget });
  return { ok: true };
}

export function isLiveKioskVoiceOpen() {
  return voiceOpen && Date.now() <= voiceUntil;
}

export function attachKioskVoice(
  server: Server,
  authorize: (url: URL, request: IncomingMessage, mac: string) => boolean,
  resolveDeviceId: (mac: string) => number | null,
) {
  server.on("upgrade", (req: IncomingMessage, socket: Socket) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      if (url.pathname !== "/api/kiosk/voice") {
        socket.destroy();
        return;
      }
      const mac = String(url.searchParams.get("mac") || "")
        .trim()
        .toUpperCase()
        .replace(/-/g, ":");
      if (!authorize(url, req, mac)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      const requestKey = String(req.headers["sec-websocket-key"] || "");
      if (!requestKey) {
        socket.destroy();
        return;
      }
      const accept = acceptKey(requestKey);
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\n" +
          "Upgrade: websocket\r\n" +
          "Connection: Upgrade\r\n" +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );

      const client: VoiceClient = {
        socket,
        buffer: Buffer.alloc(0),
        deviceId: resolveDeviceId(mac),
      };
      clients.add(client);
      socket.setNoDelay(true);

      socket.on("data", (chunk) => {
        client.buffer = Buffer.concat([client.buffer, chunk]);
        while (true) {
          const frame = readFrame(client.buffer);
          if (!frame) break;
          client.buffer = frame.rest;
          if (frame.opcode === 8) {
            socket.end();
            break;
          }
          if (frame.opcode === 9) {
            socket.write(Buffer.from([0x8a, 0x00]));
          }
        }
      });

      const drop = () => clients.delete(client);
      socket.on("close", drop);
      socket.on("error", drop);
    } catch {
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
    }
  });
}
