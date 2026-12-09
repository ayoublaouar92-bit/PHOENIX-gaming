type TalkSession = {
  stop: () => Promise<void>;
};

function downsampleToPcm16(input: Float32Array, fromRate: number, toRate: number) {
  const ratio = fromRate / toRate;
  const length = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(length);
  for (let index = 0; index < length; index += 1) {
    const sample = Math.max(-1, Math.min(1, input[Math.floor(index * ratio)] || 0));
    out[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return out;
}

function int16ToBase64(pcm: Int16Array) {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index] ?? 0);
  }
  return btoa(binary);
}

export async function startKioskLiveTalk(
  api: Window["api"],
  targetDeviceId: number | null,
): Promise<TalkSession> {
  const AudioCtx = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("Microphone audio is not supported here");
  }
  const ctx = new AudioCtx();

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      channelCount: 1,
    },
    video: false,
  });

  try {
    await api.startKioskVoice({ targetDeviceId });
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    try {
      await ctx.close();
    } catch {
      /* ignore */
    }
    throw error;
  }

  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      /* ignore */
    }
  }
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const mute = ctx.createGain();
  mute.gain.value = 0;
  source.connect(processor);
  processor.connect(mute);
  mute.connect(ctx.destination);

  let sending = false;
  processor.onaudioprocess = (event) => {
    if (sending) return;
    const input = event.inputBuffer.getChannelData(0);
    const pcm = downsampleToPcm16(input, ctx.sampleRate || 48000, 16000);
    const payload = int16ToBase64(pcm);
    sending = true;
    void api
      .sendKioskVoice({ pcm: payload, sampleRate: 16000, targetDeviceId })
      .catch(() => undefined)
      .finally(() => {
        sending = false;
      });
  };

  let stopped = false;
  return {
    stop: async () => {
      if (stopped) return;
      stopped = true;
      processor.onaudioprocess = null;
      try {
        processor.disconnect();
      } catch {
        /* ignore */
      }
      try {
        source.disconnect();
      } catch {
        /* ignore */
      }
      try {
        mute.disconnect();
      } catch {
        /* ignore */
      }
      stream.getTracks().forEach((track) => track.stop());
      try {
        await ctx.close();
      } catch {
        /* ignore */
      }
      try {
        await api.stopKioskVoice();
      } catch {
        /* ignore */
      }
    },
  };
}
