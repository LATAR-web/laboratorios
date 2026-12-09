/** Real-time Browser Microphone Streaming DSP (Web Audio + WebSocket) and Studio Recorder. */

import type { ModulatorParams, RealtimeTelemetry } from "./types";

export interface RealtimeCallbacks {
  onTelemetry: (t: RealtimeTelemetry) => void;
  onWaveFrame: (samples: Float32Array) => void;
  onStatus: (running: boolean, msg: string) => void;
}

export class RealtimeVoiceMonitor {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private ws: WebSocket | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private muteGain: GainNode | null = null;
  private nextPlayTime = 0;
  private running = false;
  private monitorOutput = true;

  public isRunning(): boolean {
    return this.running;
  }

  public setMonitorOutput(enabled: boolean): void {
    this.monitorOutput = enabled;
  }

  public updateParams(params: ModulatorParams): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "params", params }));
    }
  }

  public async start(params: ModulatorParams, callbacks: RealtimeCallbacks): Promise<void> {
    if (this.running) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Tu navegador no soporta captura de micrófono (getUserMedia).");
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    });
    this.stream = stream;

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx({ latencyHint: "interactive" });
    this.ctx = ctx;
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    this.nextPlayTime = ctx.currentTime + 0.06;

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/realtime`);
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "init", sample_rate: ctx.sampleRate, params }));
        resolve();
      };
      ws.onerror = () => reject(new Error("No se pudo conectar al canal WebSocket DSP."));
    });

    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        try {
          const msg = JSON.parse(ev.data) as RealtimeTelemetry | { type: string };
          if (msg.type === "telemetry") {
            callbacks.onTelemetry(msg as RealtimeTelemetry);
          }
        } catch {
          // ignore
        }
        return;
      }

      if (ev.data instanceof ArrayBuffer && this.ctx) {
        const floats = new Float32Array(ev.data);
        callbacks.onWaveFrame(floats);
        if (!this.monitorOutput || floats.length === 0) return;

        const audioBuf = this.ctx.createBuffer(1, floats.length, this.ctx.sampleRate);
        audioBuf.copyToChannel(floats, 0);
        const node = this.ctx.createBufferSource();
        node.buffer = audioBuf;
        node.connect(this.ctx.destination);

        const now = this.ctx.currentTime;
        if (this.nextPlayTime < now + 0.015 || this.nextPlayTime > now + 0.25) {
          this.nextPlayTime = now + 0.045;
        }
        node.start(this.nextPlayTime);
        this.nextPlayTime += audioBuf.duration;
      }
    };

    ws.onclose = () => {
      if (this.running) {
        this.stop();
        callbacks.onStatus(false, "Conexión en tiempo real cerrada.");
      }
    };

    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(2048, 1, 1);
    const muteGain = ctx.createGain();
    muteGain.gain.value = 0;

    processor.onaudioprocess = (ev) => {
      if (!this.running || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const input = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      this.ws.send(copy.buffer);
    };

    source.connect(processor);
    processor.connect(muteGain);
    muteGain.connect(ctx.destination);

    this.source = source;
    this.processor = processor;
    this.muteGain = muteGain;
    this.running = true;
    callbacks.onStatus(true, `Monitor activo a ${ctx.sampleRate} Hz (usa audífonos para evitar eco).`);
  }

  public stop(): void {
    this.running = false;
    try {
      this.processor?.disconnect();
      this.source?.disconnect();
      this.muteGain?.disconnect();
    } catch {
      // ignore
    }
    this.processor = null;
    this.source = null;
    this.muteGain = null;

    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }

    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}

/** Simple WAV PCM16 browser recorder for the Studio tab (works even without ffmpeg). */
export class StudioWavRecorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private muteGain: GainNode | null = null;
  private chunks: Float32Array[] = [];
  private sampleRate = 48000;
  private recording = false;

  public isRecording(): boolean {
    return this.recording;
  }

  public async start(): Promise<void> {
    if (this.recording) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("El navegador no permite grabar desde micrófono.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    this.stream = stream;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    this.ctx = ctx;
    this.sampleRate = ctx.sampleRate;
    this.chunks = [];

    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const muteGain = ctx.createGain();
    muteGain.gain.value = 0;

    processor.onaudioprocess = (ev) => {
      if (!this.recording) return;
      const ch = ev.inputBuffer.getChannelData(0);
      this.chunks.push(new Float32Array(ch));
    };

    source.connect(processor);
    processor.connect(muteGain);
    muteGain.connect(ctx.destination);

    this.source = source;
    this.processor = processor;
    this.muteGain = muteGain;
    this.recording = true;
  }

  public stop(): Blob {
    this.recording = false;
    try {
      this.processor?.disconnect();
      this.source?.disconnect();
      this.muteGain?.disconnect();
    } catch {
      // ignore
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.ctx) void this.ctx.close();

    const totalLen = this.chunks.reduce((acc, c) => acc + c.length, 0);
    const merged = new Float32Array(totalLen);
    let off = 0;
    for (const c of this.chunks) {
      merged.set(c, off);
      off += c.length;
    }
    this.chunks = [];
    return encodeFloat32ToWavBlob(merged, this.sampleRate);
  }
}

function encodeFloat32ToWavBlob(samples: Float32Array, sampleRate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buf);
  const writeStr = (offset: number, s: string): void => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let pos = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(pos, Math.round(s * 32767), true);
    pos += 2;
  }
  return new Blob([buf], { type: "audio/wav" });
}
