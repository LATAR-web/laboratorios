// frontend/src/api.ts
async function parseJsonOrThrow(res) {
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body.detail) msg = body.detail;
    } catch {
    }
    throw new Error(msg);
  }
  return await res.json();
}
async function fetchPresets() {
  const res = await fetch("/api/presets");
  return parseJsonOrThrow(res);
}
async function saveCustomPreset(name, description, params) {
  const res = await fetch("/api/presets", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, description, params })
  });
  return parseJsonOrThrow(res);
}
async function deleteCustomPreset(id) {
  const res = await fetch(`/api/presets/${encodeURIComponent(id)}`, { method: "DELETE" });
  await parseJsonOrThrow(res);
}
async function runDemoProcess(baseF0Hz, params, presetName, lowLatency) {
  const res = await fetch("/api/demo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      base_f0_hz: baseF0Hz,
      duration_sec: 3.2,
      preset_name: presetName,
      params,
      low_latency: lowLatency
    })
  });
  return parseJsonOrThrow(res);
}
async function uploadAndProcessAudio(file, filename, params, presetName, lowLatency) {
  const fd = new FormData();
  fd.append("file", file, filename);
  fd.append("params_json", JSON.stringify(params));
  fd.append("preset_name", presetName);
  fd.append("low_latency", String(lowLatency));
  const res = await fetch("/api/process", { method: "POST", body: fd });
  return parseJsonOrThrow(res);
}
async function reprocessSession(sessionId, params, presetName, lowLatency) {
  const res = await fetch("/api/reprocess", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      session_id: sessionId,
      preset_name: presetName,
      params,
      low_latency: lowLatency
    })
  });
  return parseJsonOrThrow(res);
}
async function calibrateForVoice(sourceF0Hz, targetProfile) {
  const res = await fetch("/api/calibrate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source_f0_hz: sourceF0Hz, target_profile: targetProfile })
  });
  return parseJsonOrThrow(res);
}
async function fetchHistory() {
  const res = await fetch("/api/history");
  const data = await parseJsonOrThrow(res);
  return data.items;
}
async function deleteHistoryItem(id) {
  const res = await fetch(`/api/history/${encodeURIComponent(id)}`, { method: "DELETE" });
  await parseJsonOrThrow(res);
}
async function fetchPipeWireStatus() {
  const res = await fetch("/api/pipewire/status");
  return parseJsonOrThrow(res);
}
async function startPipeWireMic(sourceDevice, params, monitorHeadphones = false, bypass = false, engineMode = "dsp", rvcModel, rvcPitch2 = 9, rvcBlockSec = 0.36) {
  const res = await fetch("/api/pipewire/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source_device: sourceDevice,
      params,
      monitor_headphones: monitorHeadphones,
      bypass,
      engine_mode: engineMode,
      rvc_model: rvcModel || null,
      rvc_pitch: rvcPitch2,
      rvc_block_sec: rvcBlockSec
    })
  });
  return parseJsonOrThrow(res);
}
async function updatePipeWireParams(params, bypass, rvcPitch2, rvcModel) {
  const res = await fetch("/api/pipewire/params", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ params, bypass, rvc_pitch: rvcPitch2, rvc_model: rvcModel })
  });
  return parseJsonOrThrow(res);
}
async function convertSessionWithRvc(sessionId, modelId, pitchSemitones) {
  const res = await fetch("/api/rvc/convert", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      session_id: sessionId,
      model_id: modelId,
      pitch_semitones: pitchSemitones
    })
  });
  return parseJsonOrThrow(res);
}
async function stopPipeWireMic() {
  const res = await fetch("/api/pipewire/stop", { method: "POST" });
  return parseJsonOrThrow(res);
}
async function routeDiscordNow() {
  const res = await fetch("/api/pipewire/route-discord", { method: "POST" });
  return parseJsonOrThrow(res);
}
async function downloadEasyEffectsPreset(name, params) {
  const res = await fetch("/api/easyeffects/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, params })
  });
  if (!res.ok) throw new Error("No se pudo exportar el preset de EasyEffects");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
async function installEasyEffectsPreset(name, params) {
  const res = await fetch("/api/easyeffects/install", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, params })
  });
  return parseJsonOrThrow(res);
}

// frontend/src/charts.ts
function cssVar(name, fallback) {
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}
function setupCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(240, Math.round(rect.width || 500));
  const h = Math.max(120, Math.round(rect.height || 180));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}
function drawPitchContourChart(canvas, before, after) {
  const setup = setupCanvas(canvas);
  if (!setup) return;
  const { ctx, w, h } = setup;
  const primary = cssVar("--ii-primary", "#c25478");
  const muted = cssVar("--ii-outline", "#888");
  const gridCol = cssVar("--ii-outline-variant", "rgba(128,128,128,0.22)");
  const textCol = cssVar("--ii-on-surface-variant", "#666");
  const pad = { top: 18, right: 16, bottom: 26, left: 46 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const minHz = 70;
  const maxHz = 340;
  const yOf = (hz) => pad.top + plotH * (1 - Math.max(0, Math.min(1, (hz - minHz) / (maxHz - minHz))));
  const yFemTop = yOf(255);
  const yFemBot = yOf(185);
  ctx.fillStyle = "rgba(194, 84, 120, 0.14)";
  ctx.fillRect(pad.left, yFemTop, plotW, yFemBot - yFemTop);
  ctx.fillStyle = primary;
  ctx.font = "600 10px 'Geist Mono', monospace";
  ctx.fillText("Zona Femenina (185\u2013255 Hz)", pad.left + 8, yFemTop + 12);
  ctx.strokeStyle = gridCol;
  ctx.lineWidth = 1;
  ctx.font = "10px 'Geist Mono', monospace";
  ctx.fillStyle = textCol;
  for (const hz of [100, 150, 185, 220, 255, 300]) {
    const y = yOf(hz);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.stroke();
    ctx.fillText(`${hz}Hz`, 4, y + 3);
  }
  const plotLine = (pts, color, dashed, width) => {
    if (!pts.length) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dashed) ctx.setLineDash([5, 4]);
    ctx.beginPath();
    let started = false;
    pts.forEach((hz, i) => {
      if (hz <= 1) {
        started = false;
        return;
      }
      const x = pad.left + i / Math.max(1, pts.length - 1) * plotW;
      const y = yOf(hz);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
    ctx.restore();
  };
  plotLine(before.pitch_contour, muted, true, 1.8);
  plotLine(after.pitch_contour, primary, false, 2.5);
  ctx.font = "11px 'Rubik', sans-serif";
  ctx.fillStyle = muted;
  ctx.fillText("--- Original", w - 165, 13);
  ctx.fillStyle = primary;
  ctx.fillText("\u2501\u2501 Modulada", w - 88, 13);
}
function drawSpectrumOverlay(canvas, before, after) {
  const setup = setupCanvas(canvas);
  if (!setup) return;
  const { ctx, w, h } = setup;
  const primary = cssVar("--ii-primary", "#c25478");
  const muted = cssVar("--ii-outline", "#888");
  const gridCol = cssVar("--ii-outline-variant", "rgba(128,128,128,0.22)");
  const textCol = cssVar("--ii-on-surface-variant", "#666");
  const pad = { top: 18, right: 16, bottom: 26, left: 42 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const yOf = (db) => pad.top + plotH * (1 - Math.max(0, Math.min(1, (db + 72) / 72)));
  ctx.strokeStyle = gridCol;
  ctx.lineWidth = 1;
  ctx.font = "10px 'Geist Mono', monospace";
  ctx.fillStyle = textCol;
  for (const db of [0, -24, -48, -72]) {
    const y = yOf(db);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.stroke();
    ctx.fillText(`${db}dB`, 4, y + 3);
  }
  const drawCurve = (vals, stroke, fill, width) => {
    if (!vals.length) return;
    ctx.beginPath();
    vals.forEach((db, i) => {
      const x = pad.left + i / Math.max(1, vals.length - 1) * plotW;
      const y = yOf(db);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.lineTo(pad.left + plotW, pad.top + plotH);
    ctx.lineTo(pad.left, pad.top + plotH);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };
  drawCurve(before.spectrum_db, muted, "rgba(130,130,130,0.10)", 1.6);
  drawCurve(after.spectrum_db, primary, "rgba(194,84,120,0.16)", 2.2);
  const freqs = after.spectrum_freqs_hz;
  if (freqs.length >= 64) {
    ctx.fillStyle = textCol;
    for (const idx of [0, 14, 28, 42, 54, 63]) {
      const f = freqs[idx];
      const x = pad.left + idx / (freqs.length - 1) * plotW;
      const lbl = f >= 1e3 ? `${(f / 1e3).toFixed(1)}k` : `${Math.round(f)}`;
      ctx.fillText(lbl, Math.min(w - 28, x - 10), h - 7);
    }
  }
}
function drawFormantSpaceChart(canvas, before, after) {
  const setup = setupCanvas(canvas);
  if (!setup) return;
  const { ctx, w, h } = setup;
  const primary = cssVar("--ii-primary", "#c25478");
  const muted = cssVar("--ii-outline", "#888");
  const gridCol = cssVar("--ii-outline-variant", "rgba(128,128,128,0.22)");
  const textCol = cssVar("--ii-on-surface-variant", "#666");
  const pad = { top: 20, right: 20, bottom: 28, left: 48 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const xOf = (f2) => pad.left + Math.max(0, Math.min(1, (f2 - 800) / 1900)) * plotW;
  const yOf = (f1) => pad.top + (1 - Math.max(0, Math.min(1, (f1 - 250) / 700))) * plotH;
  ctx.strokeStyle = gridCol;
  ctx.lineWidth = 1;
  ctx.font = "10px 'Geist Mono', monospace";
  ctx.fillStyle = textCol;
  for (const f1 of [350, 550, 750]) {
    const y = yOf(f1);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.stroke();
    ctx.fillText(`F1 ${f1}`, 2, y + 3);
  }
  for (const f2 of [1e3, 1500, 2e3, 2500]) {
    const x = xOf(f2);
    ctx.beginPath();
    ctx.moveTo(x, pad.top);
    ctx.lineTo(x, h - pad.bottom);
    ctx.stroke();
    ctx.fillText(`${f2}`, x - 12, h - 8);
  }
  ctx.fillStyle = "rgba(100, 130, 180, 0.14)";
  ctx.beginPath();
  ctx.ellipse(xOf(1450), yOf(500), plotW * 0.16, plotH * 0.22, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = muted;
  ctx.fillText("Tracto Masculino", xOf(1450) - 42, yOf(500) + 4);
  ctx.fillStyle = "rgba(194, 84, 120, 0.16)";
  ctx.beginPath();
  ctx.ellipse(xOf(1780), yOf(615), plotW * 0.18, plotH * 0.24, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = primary;
  ctx.fillText("Tracto Femenino", xOf(1780) - 40, yOf(615) - 6);
  const bx = xOf(before.f2_hz || 1300);
  const by = yOf(before.f1_hz || 480);
  const ax = xOf(after.f2_hz || 1650);
  const ay = yOf(after.f1_hz || 580);
  ctx.strokeStyle = primary;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(ax, ay);
  ctx.stroke();
  ctx.fillStyle = muted;
  ctx.beginPath();
  ctx.arc(bx, by, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillText("Antes", bx + 9, by + 3);
  ctx.fillStyle = primary;
  ctx.beginPath();
  ctx.arc(ax, ay, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillText("Despu\xE9s", ax + 10, ay + 3);
}
function drawLiveOscilloscope(canvas, samples) {
  const setup = setupCanvas(canvas);
  if (!setup) return;
  const { ctx, w, h } = setup;
  const primary = cssVar("--ii-primary", "#c25478");
  const gridCol = cssVar("--ii-outline-variant", "rgba(128,128,128,0.22)");
  ctx.strokeStyle = gridCol;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();
  if (!samples.length) return;
  ctx.strokeStyle = primary;
  ctx.lineWidth = 2;
  ctx.beginPath();
  const step = Math.max(1, Math.floor(samples.length / w));
  let x = 0;
  for (let i = 0; i < samples.length && x < w; i += step, x += 1) {
    const y = h / 2 - samples[i] * (h * 0.44);
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

// frontend/src/realtime.ts
var RealtimeVoiceMonitor = class {
  ctx = null;
  stream = null;
  ws = null;
  processor = null;
  source = null;
  muteGain = null;
  nextPlayTime = 0;
  running = false;
  monitorOutput = true;
  isRunning() {
    return this.running;
  }
  setMonitorOutput(enabled) {
    this.monitorOutput = enabled;
  }
  updateParams(params) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "params", params }));
    }
  }
  async start(params, callbacks) {
    if (this.running) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Tu navegador no soporta captura de micr\xF3fono (getUserMedia).");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1
      }
    });
    this.stream = stream;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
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
    await new Promise((resolve, reject) => {
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "init", sample_rate: ctx.sampleRate, params }));
        resolve();
      };
      ws.onerror = () => reject(new Error("No se pudo conectar al canal WebSocket DSP."));
    });
    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "telemetry") {
            callbacks.onTelemetry(msg);
          }
        } catch {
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
        callbacks.onStatus(false, "Conexi\xF3n en tiempo real cerrada.");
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
    callbacks.onStatus(true, `Monitor activo a ${ctx.sampleRate} Hz (usa aud\xEDfonos para evitar eco).`);
  }
  stop() {
    this.running = false;
    try {
      this.processor?.disconnect();
      this.source?.disconnect();
      this.muteGain?.disconnect();
    } catch {
    }
    this.processor = null;
    this.source = null;
    this.muteGain = null;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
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
};
var StudioWavRecorder = class {
  ctx = null;
  stream = null;
  source = null;
  processor = null;
  muteGain = null;
  chunks = [];
  sampleRate = 48e3;
  recording = false;
  isRecording() {
    return this.recording;
  }
  async start() {
    if (this.recording) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("El navegador no permite grabar desde micr\xF3fono.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 }
    });
    this.stream = stream;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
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
  stop() {
    this.recording = false;
    try {
      this.processor?.disconnect();
      this.source?.disconnect();
      this.muteGain?.disconnect();
    } catch {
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
};
function encodeFloat32ToWavBlob(samples, sampleRate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buf);
  const writeStr = (offset, s) => {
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

// frontend/src/theme.ts
var II_PRESETS = [
  { id: "terracotta", name: "Terracota", seed: "#d36322" },
  { id: "sage", name: "Salvia", seed: "#4f7a62" },
  { id: "pixel-blue", name: "Pixel Azul", seed: "#3b78e7" },
  { id: "lavender", name: "Lavanda", seed: "#7c5fd6" },
  { id: "honey", name: "\xC1mbar", seed: "#c28229" },
  { id: "rose", name: "Rosa", seed: "#c25478" }
];
var STORAGE_KEY = "voxfemina_inir_material_theme_v1";
var cachedInir = null;
function hexToHsl(hex) {
  const clean = hex.replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  const r = (num >> 16 & 255) / 255;
  const g = (num >> 8 & 255) / 255;
  const b = (num & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h *= 60;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}
function hsl(h, s, l) {
  const hue = (h % 360 + 360) % 360;
  const sat = Math.max(0, Math.min(100, Math.round(s)));
  const lig = Math.max(0, Math.min(100, Math.round(l)));
  return `hsl(${hue} ${sat}% ${lig}%)`;
}
function hsla(h, s, l, a) {
  const hue = (h % 360 + 360) % 360;
  const sat = Math.max(0, Math.min(100, Math.round(s)));
  const lig = Math.max(0, Math.min(100, Math.round(l)));
  return `hsl(${hue} ${sat}% ${lig}% / ${a})`;
}
function loadThemeState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      const source = p.source === "custom" ? "custom" : "inir";
      const seed = typeof p.seed === "string" && /^#[0-9a-fA-F]{6}$/.test(p.seed) ? p.seed : II_PRESETS[0].seed;
      const mode = p.mode === "dark" ? "dark" : "light";
      return { source, seed, mode };
    }
  } catch {
  }
  return { source: "inir", seed: II_PRESETS[0].seed, mode: "light" };
}
function saveThemeState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
  }
}
function applyRawTokens(tokens, mode) {
  const root = document.documentElement;
  root.dataset.theme = mode;
  for (const [k, v] of Object.entries(tokens)) {
    root.style.setProperty(k, v);
  }
}
function applyGeneratedMaterial(seed, mode) {
  const { h, s } = hexToHsl(seed);
  const pSat = Math.max(40, Math.min(78, s));
  const sHue = (h + 18) % 360;
  const sSat = Math.max(22, Math.min(48, pSat * 0.58));
  const tHue = (h + 52) % 360;
  const tSat = Math.max(32, Math.min(62, pSat * 0.72));
  const nSat = Math.max(10, Math.min(26, s * 0.34));
  const tokens = mode === "light" ? {
    "--ii-primary": hsl(h, pSat, 36),
    "--ii-on-primary": "#ffffff",
    "--ii-primary-container": hsl(h, Math.min(92, pSat + 16), 90),
    "--ii-on-primary-container": hsl(h, pSat, 14),
    "--ii-secondary": hsl(sHue, sSat + 8, 36),
    "--ii-secondary-container": hsl(sHue, sSat + 16, 86),
    "--ii-on-secondary-container": hsl(sHue, sSat + 10, 20),
    "--ii-tertiary": hsl(tHue, tSat, 36),
    "--ii-tertiary-container": hsl(tHue, tSat + 10, 88),
    "--ii-on-tertiary-container": hsl(tHue, tSat, 15),
    "--ii-layer0": hsl(h, nSat + 18, 97),
    "--ii-layer-lowest": "#ffffff",
    "--ii-layer1": hsl(h, nSat + 18, 95),
    "--ii-layer2": hsl(h, nSat + 20, 91.5),
    "--ii-layer3": hsl(h, nSat + 22, 88),
    "--ii-layer-highest": hsl(h, nSat + 22, 84),
    "--ii-on-surface": hsl(h, 28, 16),
    "--ii-on-surface-variant": hsl(h, 18, 36),
    "--ii-outline": hsl(h, 16, 48),
    "--ii-outline-variant": hsla(h, 24, 42, 0.24),
    "--ii-inv-surface": hsl(h, 26, 12),
    "--ii-inv-on-surface": hsl(h, 18, 92),
    "--ii-ripple": hsla(h, pSat, 38, 0.14),
    "--sem-low": "#2f6b48",
    "--sem-low-bg": "#d1e8d5",
    "--sem-med": "#9c5910",
    "--sem-med-bg": "#fae2bc",
    "--sem-high": "#a63628",
    "--sem-high-bg": "#f9d6d0"
  } : {
    "--ii-primary": hsl(h, Math.min(82, pSat + 4), 76),
    "--ii-on-primary": hsl(h, pSat, 14),
    "--ii-primary-container": hsl(h, pSat * 0.72, 26),
    "--ii-on-primary-container": hsl(h, pSat, 92),
    "--ii-secondary": hsl(sHue, sSat, 76),
    "--ii-secondary-container": hsl(sHue, sSat, 24),
    "--ii-on-secondary-container": hsl(sHue, sSat, 90),
    "--ii-tertiary": hsl(tHue, tSat, 76),
    "--ii-tertiary-container": hsl(tHue, tSat * 0.72, 25),
    "--ii-on-tertiary-container": hsl(tHue, tSat, 92),
    "--ii-layer0": hsl(h, nSat, 9),
    "--ii-layer-lowest": hsl(h, nSat, 6.5),
    "--ii-layer1": hsl(h, nSat + 2, 12.5),
    "--ii-layer2": hsl(h, nSat + 3, 15.5),
    "--ii-layer3": hsl(h, nSat + 4, 19.5),
    "--ii-layer-highest": hsl(h, nSat + 5, 24),
    "--ii-on-surface": hsl(h, 14, 92),
    "--ii-on-surface-variant": hsl(h, 12, 70),
    "--ii-outline": hsl(h, 12, 50),
    "--ii-outline-variant": hsla(h, 18, 65, 0.2),
    "--ii-inv-surface": hsl(h, 14, 92),
    "--ii-inv-on-surface": hsl(h, 16, 14),
    "--ii-ripple": hsla(h, pSat, 84, 0.2),
    "--sem-low": "#72d89b",
    "--sem-low-bg": "rgba(114, 216, 155, 0.16)",
    "--sem-med": "#f2c46d",
    "--sem-med-bg": "rgba(242, 196, 109, 0.18)",
    "--sem-high": "#f48a80",
    "--sem-high-bg": "rgba(244, 138, 128, 0.2)"
  };
  applyRawTokens(tokens, mode);
}
function applyInirColorsJson(data) {
  if (!data.available || !data.colors) return false;
  const c = data.colors;
  const mode = data.mode === "dark" ? "dark" : "light";
  const tokens = {
    "--ii-primary": c.primary || "#874C2D",
    "--ii-on-primary": c.on_primary || "#FBF1ED",
    "--ii-primary-container": c.primary_container || "#FFDBCD",
    "--ii-on-primary-container": c.on_primary_container || "#2D1509",
    "--ii-secondary": c.secondary || "#7F512E",
    "--ii-secondary-container": c.secondary_container || "#EECBB4",
    "--ii-on-secondary-container": c.on_secondary_container || "#653F23",
    "--ii-tertiary": c.tertiary || "#70572E",
    "--ii-tertiary-container": c.tertiary_container || "#F5E0C2",
    "--ii-on-tertiary-container": c.on_tertiary_container || "#241A0A",
    "--ii-layer0": c.background || c.surface || "#FDF5F1",
    "--ii-layer-lowest": c.surface_container_lowest || "#FFFFFF",
    "--ii-layer1": c.surface_container_low || "#FAEEE9",
    "--ii-layer2": c.surface_container || "#F7E5DB",
    "--ii-layer3": c.surface_container_high || "#F5DFD1",
    "--ii-layer-highest": c.surface_container_highest || "#F2D7C7",
    "--ii-on-surface": c.on_surface || "#412918",
    "--ii-on-surface-variant": c.on_surface_variant || "#735641",
    "--ii-outline": c.outline || "#90705B",
    "--ii-outline-variant": c.outline_variant || "#CBA68E",
    "--ii-inv-surface": c.inverse_surface || "#180B04",
    "--ii-inv-on-surface": c.inverse_on_surface || "#FBF1ED",
    "--ii-ripple": mode === "light" ? "rgba(0, 0, 0, 0.1)" : "rgba(255, 255, 255, 0.16)",
    "--sem-low": c.success || (mode === "light" ? "#2f6b48" : "#72d89b"),
    "--sem-low-bg": c.success_container || (mode === "light" ? "#d1e8d5" : "rgba(114, 216, 155, 0.16)"),
    "--sem-med": mode === "light" ? "#b45309" : "#fbbf24",
    "--sem-med-bg": mode === "light" ? "rgba(245, 158, 11, 0.24)" : "rgba(251, 191, 36, 0.22)",
    "--sem-high": mode === "light" ? "#b91c1c" : "#f87171",
    "--sem-high-bg": mode === "light" ? "rgba(239, 68, 68, 0.22)" : "rgba(248, 113, 113, 0.24)"
  };
  applyRawTokens(tokens, mode);
  return true;
}
function presetSwatchGradient(seed) {
  const { h, s } = hexToHsl(seed);
  const c1 = hsl(h, Math.max(40, s), 50);
  const c2 = hsl((h + 18) % 360, Math.max(28, s * 0.6), 84);
  const c3 = hsl((h + 52) % 360, Math.max(36, s * 0.72), 36);
  return `conic-gradient(${c1} 0deg 180deg, ${c3} 180deg 270deg, ${c2} 270deg 360deg)`;
}
function initMaterialRipples() {
  document.addEventListener("pointerdown", (ev) => {
    const target = ev.target.closest(
      ".ii-btn, .ii-nav-item, .ii-chip, .ii-seg-btn, .ii-icon-btn, .ii-swatch"
    );
    if (!target || target.hasAttribute("disabled")) return;
    const rect = target.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2;
    const wave = document.createElement("span");
    wave.className = "ii-ripple";
    wave.style.width = `${size}px`;
    wave.style.height = `${size}px`;
    wave.style.left = `${ev.clientX - rect.left - size / 2}px`;
    wave.style.top = `${ev.clientY - rect.top - size / 2}px`;
    target.appendChild(wave);
    window.setTimeout(() => wave.remove(), 500);
  });
}
async function initThemeControls(onThemeChange) {
  let state = loadThemeState();
  try {
    const res = await fetch("/api/inir-theme");
    if (res.ok) {
      cachedInir = await res.json();
    }
  } catch {
    cachedInir = { available: false };
  }
  const popup = document.querySelector("#theme-popup");
  const openBtn = document.querySelector("#btn-open-theme");
  const modeBtn = document.querySelector("#btn-toggle-mode");
  const syncBtn = document.querySelector("#btn-sync-inir");
  const statusTag = document.querySelector("#theme-source-tag");
  const customInput = document.querySelector("#custom-color-seed");
  const customHex = document.querySelector("#custom-hex-label");
  const swatches = document.querySelector("#theme-swatches");
  const segLight = document.querySelector("#seg-light");
  const segDark = document.querySelector("#seg-dark");
  const applyCurrent = () => {
    if (state.source === "inir" && cachedInir?.available) {
      applyInirColorsJson(cachedInir);
      state.mode = cachedInir.mode === "dark" ? "dark" : "light";
      if (cachedInir.seed_color) state.seed = cachedInir.seed_color;
    } else {
      applyGeneratedMaterial(state.seed, state.mode);
    }
    syncUi();
    onThemeChange?.();
  };
  const syncUi = () => {
    if (customInput) customInput.value = state.seed;
    if (customHex) customHex.textContent = state.seed.toUpperCase();
    segLight?.classList.toggle("active", state.mode === "light");
    segDark?.classList.toggle("active", state.mode === "dark");
    syncBtn?.classList.toggle("active", state.source === "inir" && Boolean(cachedInir?.available));
    if (statusTag) {
      statusTag.textContent = state.source === "inir" && cachedInir?.available ? "Tema iNiR activo" : "Material personalizado";
    }
    swatches?.querySelectorAll("[data-seed]").forEach((b) => {
      const match = state.source === "custom" && b.dataset.seed?.toLowerCase() === state.seed.toLowerCase();
      b.classList.toggle("selected", match);
    });
  };
  if (swatches) {
    swatches.innerHTML = II_PRESETS.map(
      (p) => `
        <button type="button" class="ii-swatch" data-seed="${p.seed}" title="${p.name}">
          <span class="ii-swatch-dot" style="background:${presetSwatchGradient(p.seed)}"></span>
          <span class="ii-swatch-name">${p.name}</span>
        </button>
      `
    ).join("");
    swatches.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-seed]");
      if (!btn?.dataset.seed) return;
      state = { source: "custom", seed: btn.dataset.seed, mode: state.mode };
      saveThemeState(state);
      applyCurrent();
    });
  }
  customInput?.addEventListener("input", () => {
    state = { source: "custom", seed: customInput.value, mode: state.mode };
    saveThemeState(state);
    applyCurrent();
  });
  syncBtn?.addEventListener("click", async () => {
    try {
      const res = await fetch("/api/inir-theme");
      if (res.ok) cachedInir = await res.json();
    } catch {
    }
    if (cachedInir?.available) {
      state = { ...state, source: "inir" };
      saveThemeState(state);
      applyCurrent();
    }
  });
  const switchMode = (mode) => {
    state = { source: "custom", seed: state.seed, mode };
    saveThemeState(state);
    applyCurrent();
  };
  modeBtn?.addEventListener("click", () => {
    switchMode(state.mode === "light" ? "dark" : "light");
  });
  segLight?.addEventListener("click", () => switchMode("light"));
  segDark?.addEventListener("click", () => switchMode("dark"));
  openBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    popup?.classList.toggle("open");
  });
  document.addEventListener("click", (e) => {
    if (!popup?.classList.contains("open")) return;
    const t = e.target;
    if (!t.closest("#theme-popup") && !t.closest("#btn-open-theme")) {
      popup.classList.remove("open");
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") popup?.classList.remove("open");
  });
  applyCurrent();
}

// frontend/src/app.ts
var DEFAULT_PARAMS = {
  pitch_semitones: 4.2,
  formant_shift: 1.11,
  breathiness: 0.11,
  chest_cut_db: 2.4,
  presence_db: 1.8,
  air_db: 1.3,
  deesser: 0.42,
  compression: 0.3,
  dry_wet: 1,
  output_gain_db: 0.5
};
var currentParams = { ...DEFAULT_PARAMS };
var currentPresetId = "natural-female";
var currentPresetName = "Femenina Natural";
var allPresets = [];
var customPresets = [];
var lastProcess = null;
var abMode = "modulated";
var pwActive = false;
var pwBypass = false;
var pwEngineMode = "rvc";
var rvcReady = false;
var rvcPitch = 8;
var pwUpdateTimer = null;
var rtMonitor = new RealtimeVoiceMonitor();
var recorder = new StudioWavRecorder();
function $(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Elemento DOM faltante: #${id}`);
  return el;
}
function showToast(msg) {
  const toast = $("vox-toast");
  toast.textContent = msg;
  toast.classList.add("show");
  window.setTimeout(() => toast.classList.remove("show"), 3200);
}
function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function fmtSigned(v, suffix, decimals = 1) {
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(decimals)} ${suffix}`;
}
function syncSlidersFromParams() {
  const setSlider = (id, val) => {
    document.getElementById(id).value = String(val);
  };
  setSlider("sl-pitch", currentParams.pitch_semitones);
  setSlider("sl-formant", currentParams.formant_shift);
  setSlider("sl-breath", currentParams.breathiness);
  setSlider("sl-chest", currentParams.chest_cut_db);
  setSlider("sl-presence", currentParams.presence_db);
  setSlider("sl-air", currentParams.air_db);
  setSlider("sl-deesser", currentParams.deesser);
  setSlider("sl-comp", currentParams.compression);
  setSlider("sl-wet", currentParams.dry_wet);
  setSlider("sl-gain", currentParams.output_gain_db);
  $("val-pitch").textContent = fmtSigned(currentParams.pitch_semitones, "st", 1);
  $("val-formant").textContent = `${currentParams.formant_shift.toFixed(2)}x`;
  $("val-breath").textContent = `${Math.round(currentParams.breathiness * 100)}%`;
  $("val-chest").textContent = `-${currentParams.chest_cut_db.toFixed(1)} dB`;
  $("val-presence").textContent = fmtSigned(currentParams.presence_db, "dB", 1);
  $("val-air").textContent = fmtSigned(currentParams.air_db, "dB", 1);
  $("val-deesser").textContent = `${Math.round(currentParams.deesser * 100)}%`;
  $("val-comp").textContent = `${Math.round(currentParams.compression * 100)}%`;
  $("val-wet").textContent = `${Math.round(currentParams.dry_wet * 100)}%`;
  $("val-gain").textContent = fmtSigned(currentParams.output_gain_db, "dB", 1);
  const pwMap = [
    ["pw-sl-pitch", "pw-val-pitch", currentParams.pitch_semitones, fmtSigned(currentParams.pitch_semitones, "st", 1)],
    ["pw-sl-formant", "pw-val-formant", currentParams.formant_shift, `${currentParams.formant_shift.toFixed(2)}x`],
    ["pw-sl-breath", "pw-val-breath", currentParams.breathiness, `${Math.round(currentParams.breathiness * 100)}%`],
    ["pw-sl-chest", "pw-val-chest", currentParams.chest_cut_db, `-${currentParams.chest_cut_db.toFixed(1)} dB`],
    ["pw-sl-presence", "pw-val-presence", currentParams.presence_db, fmtSigned(currentParams.presence_db, "dB", 1)]
  ];
  pwMap.forEach(([slId, valId, num, txt]) => {
    const sl = document.getElementById(slId);
    const vl = document.getElementById(valId);
    if (sl) sl.value = String(num);
    if (vl) vl.textContent = txt;
  });
}
function readParamsFromSliders() {
  const num = (id) => parseFloat(document.getElementById(id).value);
  return {
    pitch_semitones: num("sl-pitch"),
    formant_shift: num("sl-formant"),
    breathiness: num("sl-breath"),
    chest_cut_db: num("sl-chest"),
    presence_db: num("sl-presence"),
    air_db: num("sl-air"),
    deesser: num("sl-deesser"),
    compression: num("sl-comp"),
    dry_wet: num("sl-wet"),
    output_gain_db: num("sl-gain")
  };
}
function pushLiveParamUpdates() {
  if (rtMonitor.isRunning()) {
    rtMonitor.updateParams(currentParams);
  }
  if (pwActive) {
    if (pwUpdateTimer !== null) window.clearTimeout(pwUpdateTimer);
    pwUpdateTimer = window.setTimeout(() => {
      void updatePipeWireParams(currentParams, pwBypass).catch(() => {
      });
    }, 80);
  }
}
function renderPresetStrip() {
  const merged = [...allPresets, ...customPresets];
  const html = merged.map(
    (p) => `
      <button type="button" class="vox-preset-pill ${p.id === currentPresetId ? "active" : ""}" data-preset-id="${escapeHtml(p.id)}">
        <span>${escapeHtml(p.name)}</span>
        <span class="vox-pill-tag">${escapeHtml(p.tag)}</span>
      </button>
    `
  ).join("");
  $("preset-strip").innerHTML = html;
  const pwStrip = document.getElementById("pw-preset-strip");
  if (pwStrip) pwStrip.innerHTML = html;
}
function renderCustomPresetsList() {
  const box = $("custom-presets-list");
  if (!customPresets.length) {
    box.innerHTML = `<div class="vox-card-sub">A\xFAn no has guardado presets personalizados.</div>`;
    return;
  }
  box.innerHTML = customPresets.map(
    (p) => `
      <div class="vox-list-item">
        <div class="vox-list-meta">
          <strong>${escapeHtml(p.name)}</strong>
          <span>Pitch ${fmtSigned(p.params.pitch_semitones, "st")} \xB7 Formantes ${p.params.formant_shift.toFixed(2)}x \xB7 Aire ${Math.round(p.params.breathiness * 100)}%</span>
        </div>
        <div class="vox-action-row">
          <button type="button" class="ii-btn tonal sm" data-load-preset="${escapeHtml(p.id)}">Cargar</button>
          <button type="button" class="ii-btn outlined sm" data-del-preset="${escapeHtml(p.id)}">Borrar</button>
        </div>
      </div>
    `
  ).join("");
}
function applyPresetById(id) {
  const found = [...allPresets, ...customPresets].find((p) => p.id === id);
  if (!found) return;
  currentPresetId = found.id;
  currentPresetName = found.name;
  currentParams = { ...found.params };
  $("preset-desc").textContent = found.description || `Preset personalizado: ${found.name}`;
  syncSlidersFromParams();
  renderPresetStrip();
  pushLiveParamUpdates();
  if (lastProcess) {
    void triggerReprocess();
  }
}
function updateAudioPlayerSource() {
  if (!lastProcess) return;
  const player = document.getElementById("ab-audio-player");
  const wasPlaying = !player.paused;
  const curTime = player.currentTime || 0;
  player.src = abMode === "original" ? lastProcess.original_url : lastProcess.modulated_url;
  $("ab-btn-orig").classList.toggle("active", abMode === "original");
  $("ab-btn-mod").classList.toggle("active", abMode === "modulated");
  player.onloadedmetadata = () => {
    if (curTime > 0 && curTime < player.duration) {
      player.currentTime = curTime;
    }
    if (wasPlaying) void player.play().catch(() => {
    });
  };
}
function renderProcessResult(res) {
  lastProcess = res;
  document.getElementById("btn-reprocess").disabled = false;
  const rvcBtn = document.getElementById("btn-reprocess-rvc");
  if (rvcBtn) rvcBtn.disabled = !rvcReady;
  const dl = document.getElementById("btn-download-wav");
  dl.href = res.modulated_url;
  dl.download = `voxfemina_${res.session_id}.wav`;
  dl.style.display = "inline-flex";
  $("session-meta").textContent = `${res.label} \xB7 ${res.after.duration_sec.toFixed(1)}s \xB7 Preset: ${res.preset_name}`;
  $("zone-pill").textContent = res.after.voice_zone;
  $("zone-pill").className = res.after.feminine_score >= 62 ? "vox-badge-ok" : "vox-badge-warn";
  $("kpi-f0").textContent = res.after.f0_median_hz > 0 ? `${res.after.f0_median_hz.toFixed(1)} Hz` : "\u2014 Hz";
  $("kpi-f0-delta").textContent = `Original: ${res.before.f0_median_hz.toFixed(1)} Hz`;
  $("kpi-score").textContent = `${res.after.feminine_score.toFixed(0)} / 100`;
  const scoreDiff = res.after.feminine_score - res.before.feminine_score;
  $("kpi-score-delta").textContent = `Mejora: ${scoreDiff >= 0 ? "+" : ""}${scoreDiff.toFixed(1)} pts`;
  $("kpi-formants").textContent = `${Math.round(res.after.f1_hz)} / ${Math.round(res.after.f2_hz)} Hz`;
  $("kpi-speed").textContent = `Rust: ${res.processing_ms.toFixed(0)} ms (lat. ${res.latency_ms.toFixed(1)} ms)`;
  updateAudioPlayerSource();
  redrawAllCharts();
}
function redrawAllCharts() {
  if (!lastProcess) return;
  drawPitchContourChart(
    document.getElementById("chart-pitch"),
    lastProcess.before,
    lastProcess.after
  );
  drawSpectrumOverlay(
    document.getElementById("chart-spectrum"),
    lastProcess.before,
    lastProcess.after
  );
  drawFormantSpaceChart(
    document.getElementById("chart-formants"),
    lastProcess.before,
    lastProcess.after
  );
}
async function triggerReprocess() {
  if (!lastProcess) return;
  $("studio-status").textContent = "Procesando con motor Rust DSP...";
  try {
    const res = await reprocessSession(lastProcess.session_id, currentParams, currentPresetName, false);
    renderProcessResult(res);
    $("studio-status").textContent = `Listo en ${res.processing_ms.toFixed(0)} ms \u2014 cambia entre A (Original) y B (Voz Femenina).`;
    await refreshHistory();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    $("studio-status").textContent = `Error: ${msg}`;
    showToast(msg);
  }
}
async function refreshHistory() {
  try {
    const items = await fetchHistory();
    $("nav-hist-count").textContent = String(items.length);
    renderHistory(items);
  } catch {
  }
}
function renderHistory(items) {
  const box = $("history-list");
  if (!items.length) {
    box.innerHTML = `<div class="vox-card-sub">Todav\xEDa no hay sesiones guardadas.</div>`;
    return;
  }
  box.innerHTML = items.map(
    (h) => `
      <div class="vox-list-item">
        <div class="vox-list-meta">
          <strong>${escapeHtml(h.label)} \xB7 ${escapeHtml(h.preset_name)}</strong>
          <span>F0: ${h.f0_before_hz.toFixed(0)} Hz \u2192 ${h.f0_after_hz.toFixed(0)} Hz \xB7 \xCDndice femenino: ${h.feminine_score_after.toFixed(0)}/100 \xB7 ${h.duration_sec.toFixed(1)}s</span>
        </div>
        <div class="vox-action-row">
          <button type="button" class="ii-btn tonal sm" data-reload-session="${escapeHtml(h.id)}">Cargar</button>
          <a class="ii-btn outlined sm" href="/api/audio/${encodeURIComponent(h.id)}/modulated" download>WAV</a>
          <button type="button" class="ii-btn outlined sm" data-del-session="${escapeHtml(h.id)}">Borrar</button>
        </div>
      </div>
    `
  ).join("");
}
function syncEngineModeUi() {
  document.getElementById("eng-btn-rvc")?.classList.toggle("active", pwEngineMode === "rvc");
  document.getElementById("eng-btn-dsp")?.classList.toggle("active", pwEngineMode === "dsp");
  const rvcBox = document.getElementById("rvc-config-box");
  if (rvcBox) rvcBox.style.display = pwEngineMode === "rvc" ? "flex" : "none";
}
function renderPipeWireStatus(st) {
  pwActive = st.active;
  pwBypass = Boolean(st.bypass);
  if (st.active && st.engine_mode) {
    pwEngineMode = st.engine_mode;
  }
  if (typeof st.rvc_pitch === "number") {
    rvcPitch = st.rvc_pitch;
    const sl = document.getElementById("pw-rvc-pitch");
    if (sl) sl.value = String(rvcPitch);
    const vl = document.getElementById("pw-rvc-pitch-val");
    if (vl) vl.textContent = fmtSigned(rvcPitch, "st", 1);
  }
  rvcReady = Boolean(st.rvc?.ready);
  const rvcBadge = document.getElementById("rvc-ready-badge");
  if (rvcBadge) {
    if (rvcReady) {
      const prov = st.rvc?.providers?.includes("OpenVINOExecutionProvider") ? "OpenVINO Intel" : "ONNX CPU";
      rvcBadge.textContent = `IA Lista (${prov})`;
      rvcBadge.className = "vox-badge-ok";
    } else {
      rvcBadge.textContent = "Descargando modelos IA...";
      rvcBadge.className = "vox-badge-warn";
    }
  }
  const rvcSel = document.getElementById("pw-rvc-model");
  if (rvcSel) {
    const models = st.rvc?.models || [];
    const prevModel = rvcSel.value || st.rvc_model || "";
    if (!models.length) {
      rvcSel.innerHTML = `<option value="">Sin modelos .onnx en backend/data/models/</option>`;
    } else {
      rvcSel.innerHTML = models.map(
        (m) => `<option value="${escapeHtml(m.id)}" ${m.id === prevModel ? "selected" : ""}>${escapeHtml(m.name)} (${m.size_mb} MB)</option>`
      ).join("");
    }
  }
  const rvcStudioBtn = document.getElementById("btn-reprocess-rvc");
  if (rvcStudioBtn && lastProcess) rvcStudioBtn.disabled = !rvcReady;
  syncEngineModeUi();
  const badge = $("pw-state-badge");
  const navBadge = $("nav-pw-badge");
  const engLabel = st.engine_mode === "rvc" ? "IA RVC" : "DSP";
  badge.textContent = st.active ? pwBypass ? `Activo (${engLabel} \xB7 Bypass)` : `EN VIVO \xB7 ${engLabel} (${st.uptime_sec.toFixed(0)}s)` : "Inactivo";
  badge.className = st.active ? pwBypass ? "vox-badge-warn" : "vox-badge-ok" : "vox-badge-off";
  navBadge.textContent = st.active ? pwBypass ? "BYP" : st.engine_mode === "rvc" ? "IA" : "DSP" : "OFF";
  const startBtn = document.getElementById("btn-pw-start");
  const stopBtn = document.getElementById("btn-pw-stop");
  const bypassBtn = document.getElementById("btn-pw-bypass");
  const routeBtn = document.getElementById("btn-pw-route");
  const monChk = document.getElementById("pw-monitor-chk");
  startBtn.disabled = st.active || !st.capabilities.virtual_mic_supported;
  stopBtn.disabled = !st.active;
  bypassBtn.disabled = !st.active;
  if (routeBtn) routeBtn.disabled = !st.active;
  bypassBtn.textContent = pwBypass ? "Voz Femenina: PAUSA (Normal)" : "Voz Femenina: ON";
  monChk.checked = Boolean(st.monitor_headphones);
  monChk.disabled = st.active;
  const sel = document.getElementById("pw-source-select");
  const prevVal = sel.value || st.source_device;
  if (!st.input_sources.length) {
    sel.innerHTML = `<option value="">No se detectaron micr\xF3fonos f\xEDsicos PipeWire</option>`;
  } else {
    sel.innerHTML = st.input_sources.map(
      (src) => `<option value="${escapeHtml(src.name)}" ${src.name === prevVal ? "selected" : ""}>${escapeHtml(src.description)} (${escapeHtml(src.state)})</option>`
    ).join("");
  }
  if (!st.capabilities.virtual_mic_supported) {
    $("pw-info-msg").textContent = "Micr\xF3fono virtual no disponible en este sistema (se requiere PipeWire con pw-loopback + pw-cat + pactl).";
  } else if (st.last_error) {
    $("pw-info-msg").textContent = `Aviso: ${st.last_error}`;
  } else if (st.active) {
    const routedCount = st.routed_apps?.length || 0;
    const routedNote = routedCount > 0 ? `<strong>Vesktop/Discord conectado autom\xE1ticamente (${routedCount} flujo activo).</strong> ` : `En Vesktop/Discord elige <strong>VoxFemina Virtual Mic</strong> (o pulsa \xABConectar Vesktop ahora\xBB al entrar a un canal). `;
    $("pw-info-msg").innerHTML = `${routedNote}Ajusta los sliders de la derecha en vivo; para voz grave a medio-aguda usa entre <strong>+3.0 y +4.5 st</strong> y formantes <strong>1.08x\u20131.12x</strong>.`;
  }
}
function setupTabs() {
  const navBtns = Array.from(document.querySelectorAll(".ii-nav-item"));
  const panels = Array.from(document.querySelectorAll(".ii-panel"));
  navBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab || "studio";
      navBtns.forEach((b) => b.classList.toggle("active", b === btn));
      panels.forEach((p) => p.classList.toggle("active", p.id === `tab-${tab}`));
      $("stage-title").textContent = btn.dataset.title || "VoxFemina Lab";
      $("stage-sub").textContent = btn.dataset.sub || "";
      if (tab === "studio") redrawAllCharts();
      if (tab === "pipewire") void fetchPipeWireStatus().then(renderPipeWireStatus).catch(() => {
      });
      if (tab === "library") void refreshHistory();
    });
  });
}
function bindEvents() {
  const onPresetClick = (ev) => {
    const btn = ev.target.closest("[data-preset-id]");
    if (!btn?.dataset.presetId) return;
    applyPresetById(btn.dataset.presetId);
  };
  $("preset-strip").addEventListener("click", onPresetClick);
  document.getElementById("pw-preset-strip")?.addEventListener("click", onPresetClick);
  const pwLiveSliders = [
    ["pw-sl-pitch", "pitch_semitones"],
    ["pw-sl-formant", "formant_shift"],
    ["pw-sl-breath", "breathiness"],
    ["pw-sl-chest", "chest_cut_db"],
    ["pw-sl-presence", "presence_db"]
  ];
  pwLiveSliders.forEach(([id, key]) => {
    document.getElementById(id)?.addEventListener("input", (ev) => {
      const val = parseFloat(ev.target.value);
      currentParams = { ...currentParams, [key]: val };
      currentPresetId = "custom";
      currentPresetName = "Personalizado";
      syncSlidersFromParams();
      renderPresetStrip();
      pushLiveParamUpdates();
    });
  });
  const sliderIds = [
    "sl-pitch",
    "sl-formant",
    "sl-breath",
    "sl-chest",
    "sl-presence",
    "sl-air",
    "sl-deesser",
    "sl-comp",
    "sl-wet",
    "sl-gain"
  ];
  sliderIds.forEach((id) => {
    document.getElementById(id)?.addEventListener("input", () => {
      currentParams = readParamsFromSliders();
      currentPresetId = "custom";
      currentPresetName = "Personalizado";
      syncSlidersFromParams();
      renderPresetStrip();
      pushLiveParamUpdates();
    });
  });
  $("btn-reset-params").addEventListener("click", () => {
    applyPresetById("natural-female");
    showToast("Par\xE1metros restablecidos a Femenina Natural");
  });
  $("btn-reprocess").addEventListener("click", () => void triggerReprocess());
  document.getElementById("btn-reprocess-rvc")?.addEventListener("click", async () => {
    if (!lastProcess) return;
    const rvcSel = document.getElementById("pw-rvc-model");
    $("studio-status").textContent = "Convirtiendo tu voz con IA Neuronal RVC (ONNX/OpenVINO)...";
    try {
      const res = await convertSessionWithRvc(lastProcess.session_id, rvcSel?.value || null, rvcPitch);
      abMode = "modulated";
      renderProcessResult(res);
      $("studio-status").textContent = `Conversi\xF3n IA RVC lista en ${res.processing_ms.toFixed(0)} ms. Compara A (Original) vs B (IA Mujer).`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      $("studio-status").textContent = `Error IA RVC: ${msg}`;
      showToast(msg);
    }
  });
  document.getElementById("eng-btn-rvc")?.addEventListener("click", () => {
    pwEngineMode = "rvc";
    syncEngineModeUi();
  });
  document.getElementById("eng-btn-dsp")?.addEventListener("click", () => {
    pwEngineMode = "dsp";
    syncEngineModeUi();
  });
  document.getElementById("pw-rvc-pitch")?.addEventListener("input", (ev) => {
    rvcPitch = parseFloat(ev.target.value);
    const vl = document.getElementById("pw-rvc-pitch-val");
    if (vl) vl.textContent = fmtSigned(rvcPitch, "st", 1);
    if (pwActive && pwEngineMode === "rvc") {
      if (pwUpdateTimer !== null) window.clearTimeout(pwUpdateTimer);
      pwUpdateTimer = window.setTimeout(() => {
        const rvcSel = document.getElementById("pw-rvc-model");
        void updatePipeWireParams(void 0, pwBypass, rvcPitch, rvcSel?.value || void 0).catch(() => {
        });
      }, 100);
    }
  });
  document.getElementById("pw-rvc-model")?.addEventListener("change", () => {
    if (pwActive && pwEngineMode === "rvc") {
      const rvcSel = document.getElementById("pw-rvc-model");
      const chosen = rvcSel?.value || void 0;
      void updatePipeWireParams(void 0, pwBypass, rvcPitch, chosen).then(() => showToast(`Modelo IA cambiado en vivo a \xAB${chosen || "default"}\xBB`)).catch(() => {
      });
    }
  });
  $("ab-btn-orig").addEventListener("click", () => {
    abMode = "original";
    updateAudioPlayerSource();
  });
  $("ab-btn-mod").addEventListener("click", () => {
    abMode = "modulated";
    updateAudioPlayerSource();
  });
  $("btn-run-demo").addEventListener("click", async () => {
    $("studio-status").textContent = "Sintetizando frase de calibraci\xF3n (122 Hz) y modulando en Rust...";
    try {
      const res = await runDemoProcess(122, currentParams, currentPresetName, false);
      abMode = "modulated";
      renderProcessResult(res);
      $("studio-status").textContent = "Voz demo modulada. Pulsa Play y alterna entre A (Original) y B (Voz Femenina).";
      await refreshHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      $("studio-status").textContent = `Error: ${msg}`;
      showToast(msg);
    }
  });
  const fileInput = document.getElementById("audio-file-input");
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    $("studio-status").textContent = `Procesando \xAB${file.name}\xBB con motor Rust DSP...`;
    try {
      const res = await uploadAndProcessAudio(file, file.name, currentParams, currentPresetName, false);
      abMode = "modulated";
      renderProcessResult(res);
      $("studio-status").textContent = `\xAB${file.name}\xBB modulado correctamente.`;
      await refreshHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      $("studio-status").textContent = `Error: ${msg}`;
      showToast(msg);
    } finally {
      fileInput.value = "";
    }
  });
  $("btn-record-toggle").addEventListener("click", async () => {
    const btn = $("btn-record-toggle");
    const lbl = $("record-btn-label");
    if (!recorder.isRecording()) {
      try {
        await recorder.start();
        btn.classList.add("vox-recording");
        lbl.textContent = "Detener grabaci\xF3n";
        $("studio-status").textContent = "Grabando desde tu micr\xF3fono... habla una frase natural y pulsa Detener.";
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    } else {
      const wavBlob = recorder.stop();
      btn.classList.remove("vox-recording");
      lbl.textContent = "Grabar micr\xF3fono";
      $("studio-status").textContent = "Procesando tu grabaci\xF3n en Rust DSP...";
      try {
        const res = await uploadAndProcessAudio(
          wavBlob,
          "grabacion_mic.wav",
          currentParams,
          currentPresetName,
          false
        );
        abMode = "modulated";
        renderProcessResult(res);
        $("studio-status").textContent = "Grabaci\xF3n procesada. Escucha y compara A/B o pulsa Auto-calibrar.";
        await refreshHistory();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        $("studio-status").textContent = `Error: ${msg}`;
        showToast(msg);
      }
    }
  });
  $("btn-autocalibrate").addEventListener("click", async () => {
    const baseF0 = lastProcess?.before.f0_median_hz || 122;
    try {
      const cal = await calibrateForVoice(baseF0 > 65 ? baseF0 : 122, "natural");
      currentParams = { ...cal.params };
      currentPresetId = "calibrated";
      currentPresetName = "Auto-calibrado";
      syncSlidersFromParams();
      renderPresetStrip();
      pushLiveParamUpdates();
      showToast(cal.notes);
      if (lastProcess) await triggerReprocess();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  });
  const rtChk = document.getElementById("rt-monitor-chk");
  rtChk.addEventListener("change", () => rtMonitor.setMonitorOutput(rtChk.checked));
  $("btn-rt-toggle").addEventListener("click", async () => {
    const btn = $("btn-rt-toggle");
    if (!rtMonitor.isRunning()) {
      rtMonitor.setMonitorOutput(rtChk.checked);
      try {
        await rtMonitor.start(currentParams, {
          onStatus: (running, msg) => {
            btn.textContent = running ? "Detener Monitor en Vivo" : "Iniciar Monitor en Vivo";
            btn.classList.toggle("vox-recording", running);
            $("rt-status-text").textContent = msg;
          },
          onWaveFrame: (samples) => {
            drawLiveOscilloscope(document.getElementById("chart-live-osc"), samples);
          },
          onTelemetry: (t) => {
            $("rt-f0-in").textContent = t.f0_in_hz > 0 ? `${t.f0_in_hz.toFixed(0)} Hz` : "\u2014 Hz";
            $("rt-f0-out").textContent = t.f0_out_hz > 0 ? `${t.f0_out_hz.toFixed(0)} Hz` : "\u2014 Hz";
            $("rt-vu-in").style.width = `${Math.min(100, Math.round(t.rms_in * 420))}%`;
            $("rt-vu-out").style.width = `${Math.min(100, Math.round(t.rms_out * 420))}%`;
            if (t.f0_out_hz > 60) {
              const pct = Math.max(2, Math.min(98, (t.f0_out_hz - 80) / 240 * 100));
              $("rt-needle").style.left = `${pct}%`;
              if (t.f0_out_hz < 160) $("rt-zone-label").textContent = "Registro Grave";
              else if (t.f0_out_hz < 185) $("rt-zone-label").textContent = "Zona Andr\xF3gina";
              else if (t.f0_out_hz <= 265) $("rt-zone-label").textContent = "Zona Femenina \u2713";
              else $("rt-zone-label").textContent = "Registro Agudo";
            }
          }
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    } else {
      rtMonitor.stop();
      btn.textContent = "Iniciar Monitor en Vivo";
      btn.classList.remove("vox-recording");
      $("rt-status-text").textContent = "Monitor detenido.";
    }
  });
  $("btn-pw-refresh").addEventListener("click", () => {
    void fetchPipeWireStatus().then((st) => {
      renderPipeWireStatus(st);
      showToast("Lista de micr\xF3fonos actualizada");
    }).catch((e) => showToast(String(e)));
  });
  $("btn-pw-start").addEventListener("click", async () => {
    const sel = document.getElementById("pw-source-select");
    const monChk = document.getElementById("pw-monitor-chk");
    const rvcSel = document.getElementById("pw-rvc-model");
    try {
      const st = await startPipeWireMic(
        sel.value || null,
        currentParams,
        monChk.checked,
        false,
        pwEngineMode,
        rvcSel?.value || void 0,
        rvcPitch,
        0.72
      );
      renderPipeWireStatus(st);
      showToast(
        pwEngineMode === "rvc" ? "IA Neuronal RVC EN VIVO conectada a Vesktop/Discord" : "Micr\xF3fono virtual DSP EN VIVO conectado a Vesktop/Discord"
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  });
  $("btn-pw-bypass").addEventListener("click", async () => {
    try {
      const st = await updatePipeWireParams(currentParams, !pwBypass);
      renderPipeWireStatus(st);
      showToast(st.bypass ? "Bypass activado (voz normal)" : "Voz femenina activada en vivo");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  });
  document.getElementById("btn-pw-route")?.addEventListener("click", async () => {
    try {
      const st = await routeDiscordNow();
      renderPipeWireStatus(st);
      const count = st.routed_apps?.length || 0;
      showToast(
        count > 0 ? `Vesktop/Discord conectado a VoxFemina Virtual Mic (${count})` : "No se detect\xF3 un canal de voz activo en Vesktop (entra a un canal o prueba mic en Ajustes)"
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  });
  $("btn-pw-stop").addEventListener("click", async () => {
    try {
      const st = await stopPipeWireMic();
      renderPipeWireStatus(st);
      showToast("Micr\xF3fono virtual detenido");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  });
  $("btn-ee-download").addEventListener("click", async () => {
    const name = document.getElementById("ee-preset-name").value.trim() || "VoxFemina_Lab2";
    try {
      await downloadEasyEffectsPreset(name, currentParams);
      showToast(`Preset ${name}.json descargado`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  });
  $("btn-ee-install").addEventListener("click", async () => {
    const name = document.getElementById("ee-preset-name").value.trim() || "VoxFemina_Lab2";
    try {
      const res = await installEasyEffectsPreset(name, currentParams);
      $("ee-status-msg").textContent = `Instalado en ${res.path}. Abre EasyEffects \u2192 Entrada \u2192 Presets \u2192 ${res.preset_name}.`;
      showToast("Preset instalado en EasyEffects");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  });
  $("btn-save-preset").addEventListener("click", async () => {
    const nameEl = document.getElementById("save-preset-name");
    const descEl = document.getElementById("save-preset-desc");
    const name = nameEl.value.trim();
    if (name.length < 2) {
      showToast("Escribe un nombre para el preset (m\xEDnimo 2 caracteres).");
      return;
    }
    try {
      const saved = await saveCustomPreset(name, descEl.value.trim(), currentParams);
      customPresets.unshift(saved);
      currentPresetId = saved.id;
      currentPresetName = saved.name;
      nameEl.value = "";
      descEl.value = "";
      renderPresetStrip();
      renderCustomPresetsList();
      showToast(`Preset \xAB${saved.name}\xBB guardado`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  });
  $("custom-presets-list").addEventListener("click", async (ev) => {
    const target = ev.target;
    const loadBtn = target.closest("[data-load-preset]");
    if (loadBtn?.dataset.loadPreset) {
      applyPresetById(loadBtn.dataset.loadPreset);
      showToast("Preset cargado en el Estudio");
      return;
    }
    const delBtn = target.closest("[data-del-preset]");
    if (delBtn?.dataset.delPreset) {
      const id = delBtn.dataset.delPreset;
      await deleteCustomPreset(id);
      customPresets = customPresets.filter((p) => p.id !== id);
      renderPresetStrip();
      renderCustomPresetsList();
      showToast("Preset eliminado");
    }
  });
  $("btn-refresh-history").addEventListener("click", () => void refreshHistory());
  $("history-list").addEventListener("click", async (ev) => {
    const target = ev.target;
    const reloadBtn = target.closest("[data-reload-session]");
    if (reloadBtn?.dataset.reloadSession) {
      const sid = reloadBtn.dataset.reloadSession;
      try {
        const res = await reprocessSession(sid, currentParams, currentPresetName, false);
        renderProcessResult(res);
        document.querySelector('.ii-nav-item[data-tab="studio"]')?.click();
        showToast("Sesi\xF3n cargada en el Estudio");
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    const delBtn = target.closest("[data-del-session]");
    if (delBtn?.dataset.delSession) {
      await deleteHistoryItem(delBtn.dataset.delSession);
      await refreshHistory();
      showToast("Sesi\xF3n eliminada");
    }
  });
  window.addEventListener("resize", () => redrawAllCharts());
}
async function boot() {
  initMaterialRipples();
  await initThemeControls(() => redrawAllCharts());
  setupTabs();
  bindEvents();
  try {
    const data = await fetchPresets();
    allPresets = data.builtin;
    customPresets = data.custom;
    if (allPresets.length > 0) {
      currentPresetId = allPresets[0].id;
      currentPresetName = allPresets[0].name;
      currentParams = { ...allPresets[0].params };
      $("preset-desc").textContent = allPresets[0].description;
    }
    syncSlidersFromParams();
    renderPresetStrip();
    renderCustomPresetsList();
  } catch (err) {
    showToast(`Error cargando presets: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    const pw = await fetchPipeWireStatus();
    renderPipeWireStatus(pw);
    $("engine-status-pill").textContent = pw.capabilities.rust_core ? "Rust DSP listo" : "Falta Rust DSP";
    $("engine-status-pill").className = pw.capabilities.rust_core ? "vox-badge-ok" : "vox-badge-warn";
  } catch {
  }
  await refreshHistory();
}
void boot();
//# sourceMappingURL=app.js.map
