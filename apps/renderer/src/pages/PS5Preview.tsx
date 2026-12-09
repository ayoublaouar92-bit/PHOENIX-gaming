import { PS5Controller } from "./PS5Controller";
import { useEffect, useRef, useState } from "react";
import { Maximize, Minimize } from "lucide-react";

// Remote Play supplies Annex B access units. WebCodecs needs the IDR flag
// and the profile/level from the SPS before accepting the first picture.
function inspectFrame(data: Uint8Array) {
  let key = false;
  let codec = "";
  for (let i = 2; i + 1 < data.length; i++) {
    if (data[i] !== 1 || data[i - 1] || data[i - 2]) continue;
    const type = (data[i + 1] ?? 0) & 31;
    if (type === 5 || type === 1) { key = type === 5; break; }
    if (type === 7 && i + 4 < data.length)
      codec = "avc1." + Array.from(data.subarray(i + 2, i + 5), n => n.toString(16).padStart(2, "0")).join("");
  }
  return { key, codec };
}

export function PS5Preview({ mac }: { mac: string }) {
  const [control, setControl] = useState(false);
  const sessionToken = useRef<number | undefined>(undefined);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [active, setActive] = useState(false);
  const [message, setMessage] = useState("");
  async function toggleFullScreen() {
    try {
      const result = await window.api.setPS5PreviewFullscreen(!fullScreen);
      setFullScreen(result);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not switch to full screen.");
    }
  }
  useEffect(() => {
    if (!fullScreen) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        void window.api.setPS5PreviewFullscreen(false).then(() => setFullScreen(false)).catch(() => {});
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [fullScreen]);
  useEffect(() => {
    if (!active) return;
    let closed = false;
    let token: number | undefined;
    let decoder: VideoDecoder | undefined;
    let timer: number;
    let config = "";
    let lastPicture = performance.now();
    let first = true;
    function fail(reason: unknown) {
      if (closed) return;
      setMessage(reason instanceof Error ? reason.message : "Preview failed.");
      setActive(false);
    }
    async function read() {
      try {
        if (decoder && decoder.decodeQueueSize >= 6 && performance.now() - lastPicture < 30000) {
          timer = window.setTimeout(read, 4);
          return;
        }
        const frames = await window.api.readPreview(token!);
        if (closed) return;
        if (performance.now() - lastPicture > 30000) throw new Error("No video received for 30 seconds. Check Remote Play on the console and retry.");
        for (const data of frames) {
          const { key, codec } = inspectFrame(data);
          if (key && codec && codec !== config) {
            decoder!.configure({ codec, optimizeForLatency: true });
            config = codec;
          }
          if (config) decoder!.decode(new EncodedVideoChunk({
            type: key ? "key" : "delta", timestamp: Math.round(performance.now() * 1000), data
          }));
        }
        timer = window.setTimeout(read, frames.length ? 0 : 6);
      } catch (error) { fail(error); }
    }
    async function start() {
      try {
        const ctx = canvas.current?.getContext("2d");
        if (!ctx || typeof VideoDecoder === "undefined") throw new Error("The video decoder is unavailable.");
        decoder = new VideoDecoder({
          output(frame) {
            try {
              if (closed) return;
              if (ctx.canvas.width !== frame.displayWidth || ctx.canvas.height !== frame.displayHeight) {
                ctx.canvas.width = frame.displayWidth;
                ctx.canvas.height = frame.displayHeight;
              }
              ctx.drawImage(frame, 0, 0);
              lastPicture = performance.now();
              if (first) { setMessage("Live"); first = false; }
            } finally { frame.close(); }
          },
          error: fail
        });
        token = await window.api.startPreview(mac);
        if (closed) { await window.api.stopPreview(token); return; }
        sessionToken.current = token;
        void read();
      } catch (error) { fail(error); }
    }
    void start();
    return () => {
      closed = true;
      sessionToken.current = undefined;
      setControl(false);
      window.clearTimeout(timer);
      if (decoder && decoder.state !== "closed") decoder.close();
      if (token !== undefined) void window.api.stopPreview(token).catch(() => {});
    };
  }, [active, mac]);
  return <div className="mt-3">
    <button className="rounded-lg bg-violet-600 px-4 py-2 text-sm" onClick={() => {
      setMessage(active ? "" : "Connecting to PS5…"); setActive(!active);
    }}>{active ? "Stop preview" : "Watch live"}</button>
    {active && message === "Live" && <button className="ml-2 rounded-lg bg-neutral-700 px-4 py-2 text-sm"
      aria-pressed={control} onClick={() => setControl(!control)}>{control ? "Hide controller" : "Control"}</button>}
    {message && <p role="status" className="my-2 text-sm">{message}</p>}
    {active && <div ref={stage} className="ps5-preview-stage">
      <button type="button" className="ps5-fullscreen-button" aria-label={fullScreen ? "Exit full screen" : "Full screen"}
        title={fullScreen ? "Exit full screen" : "Full screen"} onClick={() => void toggleFullScreen()}>
        {fullScreen ? <Minimize size={18} /> : <Maximize size={18} />}
      </button>
      <canvas ref={canvas} className="aspect-video w-full rounded-lg bg-black" />
    </div>}
    {active && control && sessionToken.current !== undefined && <PS5Controller token={sessionToken.current} />}
  </div>;
}
