/** VoxFemina Lab (Laboratorio 2) — Main Interactive Controller. */

import {
  calibrateForVoice,
  convertSessionWithRvc,
  deleteCustomPreset,
  deleteHistoryItem,
  downloadEasyEffectsPreset,
  fetchHistory,
  fetchPipeWireStatus,
  fetchPresets,
  installEasyEffectsPreset,
  reprocessSession,
  routeDiscordNow,
  runDemoProcess,
  saveCustomPreset,
  startPipeWireMic,
  stopPipeWireMic,
  updatePipeWireParams,
  uploadAndProcessAudio,
} from "./api";
import {
  drawFormantSpaceChart,
  drawLiveOscilloscope,
  drawPitchContourChart,
  drawSpectrumOverlay,
} from "./charts";
import { RealtimeVoiceMonitor, StudioWavRecorder } from "./realtime";
import { initMaterialRipples, initThemeControls } from "./theme";
import type {
  HistoryItem,
  ModulatorParams,
  PipeWireStatus,
  ProcessResponse,
  VoicePreset,
} from "./types";

const DEFAULT_PARAMS: ModulatorParams = {
  pitch_semitones: 4.2,
  formant_shift: 1.11,
  breathiness: 0.11,
  chest_cut_db: 2.4,
  presence_db: 1.8,
  air_db: 1.3,
  deesser: 0.42,
  compression: 0.3,
  dry_wet: 1.0,
  output_gain_db: 0.5,
};

let currentParams: ModulatorParams = { ...DEFAULT_PARAMS };
let currentPresetId = "natural-female";
let currentPresetName = "Femenina Natural";
let allPresets: VoicePreset[] = [];
let customPresets: VoicePreset[] = [];
let lastProcess: ProcessResponse | null = null;
let abMode: "original" | "modulated" = "modulated";
let pwActive = false;
let pwBypass = false;
let pwEngineMode: "dsp" | "rvc" = "rvc";
let rvcReady = false;
let rvcPitch = 8.0;
let pwUpdateTimer: number | null = null;

const rtMonitor = new RealtimeVoiceMonitor();
const recorder = new StudioWavRecorder();

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Elemento DOM faltante: #${id}`);
  return el;
}

function showToast(msg: string): void {
  const toast = $("vox-toast");
  toast.textContent = msg;
  toast.classList.add("show");
  window.setTimeout(() => toast.classList.remove("show"), 3200);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtSigned(v: number, suffix: string, decimals = 1): string {
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(decimals)} ${suffix}`;
}

function syncSlidersFromParams(): void {
  const setSlider = (id: string, val: number): void => {
    (document.getElementById(id) as HTMLInputElement).value = String(val);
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

  // Keep Discord Live quick-sliders in sync too
  const pwMap: Array<[string, string, number, string]> = [
    ["pw-sl-pitch", "pw-val-pitch", currentParams.pitch_semitones, fmtSigned(currentParams.pitch_semitones, "st", 1)],
    ["pw-sl-formant", "pw-val-formant", currentParams.formant_shift, `${currentParams.formant_shift.toFixed(2)}x`],
    ["pw-sl-breath", "pw-val-breath", currentParams.breathiness, `${Math.round(currentParams.breathiness * 100)}%`],
    ["pw-sl-chest", "pw-val-chest", currentParams.chest_cut_db, `-${currentParams.chest_cut_db.toFixed(1)} dB`],
    ["pw-sl-presence", "pw-val-presence", currentParams.presence_db, fmtSigned(currentParams.presence_db, "dB", 1)],
  ];
  pwMap.forEach(([slId, valId, num, txt]) => {
    const sl = document.getElementById(slId) as HTMLInputElement | null;
    const vl = document.getElementById(valId);
    if (sl) sl.value = String(num);
    if (vl) vl.textContent = txt;
  });
}

function readParamsFromSliders(): ModulatorParams {
  const num = (id: string): number =>
    parseFloat((document.getElementById(id) as HTMLInputElement).value);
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
    output_gain_db: num("sl-gain"),
  };
}

function pushLiveParamUpdates(): void {
  if (rtMonitor.isRunning()) {
    rtMonitor.updateParams(currentParams);
  }
  if (pwActive) {
    if (pwUpdateTimer !== null) window.clearTimeout(pwUpdateTimer);
    pwUpdateTimer = window.setTimeout(() => {
      void updatePipeWireParams(currentParams, pwBypass).catch(() => {});
    }, 80);
  }
}

function renderPresetStrip(): void {
  const merged = [...allPresets, ...customPresets];
  const html = merged
    .map(
      (p) => `
      <button type="button" class="vox-preset-pill ${p.id === currentPresetId ? "active" : ""}" data-preset-id="${escapeHtml(p.id)}">
        <span>${escapeHtml(p.name)}</span>
        <span class="vox-pill-tag">${escapeHtml(p.tag)}</span>
      </button>
    `
    )
    .join("");
  $("preset-strip").innerHTML = html;
  const pwStrip = document.getElementById("pw-preset-strip");
  if (pwStrip) pwStrip.innerHTML = html;
}

function renderCustomPresetsList(): void {
  const box = $("custom-presets-list");
  if (!customPresets.length) {
    box.innerHTML = `<div class="vox-card-sub">Aún no has guardado presets personalizados.</div>`;
    return;
  }
  box.innerHTML = customPresets
    .map(
      (p) => `
      <div class="vox-list-item">
        <div class="vox-list-meta">
          <strong>${escapeHtml(p.name)}</strong>
          <span>Pitch ${fmtSigned(p.params.pitch_semitones, "st")} · Formantes ${p.params.formant_shift.toFixed(2)}x · Aire ${Math.round(p.params.breathiness * 100)}%</span>
        </div>
        <div class="vox-action-row">
          <button type="button" class="ii-btn tonal sm" data-load-preset="${escapeHtml(p.id)}">Cargar</button>
          <button type="button" class="ii-btn outlined sm" data-del-preset="${escapeHtml(p.id)}">Borrar</button>
        </div>
      </div>
    `
    )
    .join("");
}

function applyPresetById(id: string): void {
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

function updateAudioPlayerSource(): void {
  if (!lastProcess) return;
  const player = document.getElementById("ab-audio-player") as HTMLAudioElement;
  const wasPlaying = !player.paused;
  const curTime = player.currentTime || 0;
  player.src = abMode === "original" ? lastProcess.original_url : lastProcess.modulated_url;
  $("ab-btn-orig").classList.toggle("active", abMode === "original");
  $("ab-btn-mod").classList.toggle("active", abMode === "modulated");
  player.onloadedmetadata = () => {
    if (curTime > 0 && curTime < player.duration) {
      player.currentTime = curTime;
    }
    if (wasPlaying) void player.play().catch(() => {});
  };
}

function renderProcessResult(res: ProcessResponse): void {
  lastProcess = res;
  (document.getElementById("btn-reprocess") as HTMLButtonElement).disabled = false;
  const rvcBtn = document.getElementById("btn-reprocess-rvc") as HTMLButtonElement | null;
  if (rvcBtn) rvcBtn.disabled = !rvcReady;

  const dl = document.getElementById("btn-download-wav") as HTMLAnchorElement;
  dl.href = res.modulated_url;
  dl.download = `voxfemina_${res.session_id}.wav`;
  dl.style.display = "inline-flex";

  $("session-meta").textContent = `${res.label} · ${res.after.duration_sec.toFixed(1)}s · Preset: ${res.preset_name}`;
  $("zone-pill").textContent = res.after.voice_zone;
  $("zone-pill").className = res.after.feminine_score >= 62 ? "vox-badge-ok" : "vox-badge-warn";

  $("kpi-f0").textContent = res.after.f0_median_hz > 0 ? `${res.after.f0_median_hz.toFixed(1)} Hz` : "— Hz";
  $("kpi-f0-delta").textContent = `Original: ${res.before.f0_median_hz.toFixed(1)} Hz`;

  $("kpi-score").textContent = `${res.after.feminine_score.toFixed(0)} / 100`;
  const scoreDiff = res.after.feminine_score - res.before.feminine_score;
  $("kpi-score-delta").textContent = `Mejora: ${scoreDiff >= 0 ? "+" : ""}${scoreDiff.toFixed(1)} pts`;

  $("kpi-formants").textContent = `${Math.round(res.after.f1_hz)} / ${Math.round(res.after.f2_hz)} Hz`;
  $("kpi-speed").textContent = `Rust: ${res.processing_ms.toFixed(0)} ms (lat. ${res.latency_ms.toFixed(1)} ms)`;

  updateAudioPlayerSource();
  redrawAllCharts();
}

function redrawAllCharts(): void {
  if (!lastProcess) return;
  drawPitchContourChart(
    document.getElementById("chart-pitch") as HTMLCanvasElement,
    lastProcess.before,
    lastProcess.after
  );
  drawSpectrumOverlay(
    document.getElementById("chart-spectrum") as HTMLCanvasElement,
    lastProcess.before,
    lastProcess.after
  );
  drawFormantSpaceChart(
    document.getElementById("chart-formants") as HTMLCanvasElement,
    lastProcess.before,
    lastProcess.after
  );
}

async function triggerReprocess(): Promise<void> {
  if (!lastProcess) return;
  $("studio-status").textContent = "Procesando con motor Rust DSP...";
  try {
    const res = await reprocessSession(lastProcess.session_id, currentParams, currentPresetName, false);
    renderProcessResult(res);
    $("studio-status").textContent = `Listo en ${res.processing_ms.toFixed(0)} ms — cambia entre A (Original) y B (Voz Femenina).`;
    await refreshHistory();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    $("studio-status").textContent = `Error: ${msg}`;
    showToast(msg);
  }
}

async function refreshHistory(): Promise<void> {
  try {
    const items = await fetchHistory();
    $("nav-hist-count").textContent = String(items.length);
    renderHistory(items);
  } catch {
    // ignore
  }
}

function renderHistory(items: HistoryItem[]): void {
  const box = $("history-list");
  if (!items.length) {
    box.innerHTML = `<div class="vox-card-sub">Todavía no hay sesiones guardadas.</div>`;
    return;
  }
  box.innerHTML = items
    .map(
      (h) => `
      <div class="vox-list-item">
        <div class="vox-list-meta">
          <strong>${escapeHtml(h.label)} · ${escapeHtml(h.preset_name)}</strong>
          <span>F0: ${h.f0_before_hz.toFixed(0)} Hz → ${h.f0_after_hz.toFixed(0)} Hz · Índice femenino: ${h.feminine_score_after.toFixed(0)}/100 · ${h.duration_sec.toFixed(1)}s</span>
        </div>
        <div class="vox-action-row">
          <button type="button" class="ii-btn tonal sm" data-reload-session="${escapeHtml(h.id)}">Cargar</button>
          <a class="ii-btn outlined sm" href="/api/audio/${encodeURIComponent(h.id)}/modulated" download>WAV</a>
          <button type="button" class="ii-btn outlined sm" data-del-session="${escapeHtml(h.id)}">Borrar</button>
        </div>
      </div>
    `
    )
    .join("");
}

function syncEngineModeUi(): void {
  document.getElementById("eng-btn-rvc")?.classList.toggle("active", pwEngineMode === "rvc");
  document.getElementById("eng-btn-dsp")?.classList.toggle("active", pwEngineMode === "dsp");
  const rvcBox = document.getElementById("rvc-config-box");
  if (rvcBox) rvcBox.style.display = pwEngineMode === "rvc" ? "flex" : "none";
}

function renderPipeWireStatus(st: PipeWireStatus): void {
  pwActive = st.active;
  pwBypass = Boolean(st.bypass);
  if (st.active && st.engine_mode) {
    pwEngineMode = st.engine_mode;
  }
  if (typeof st.rvc_pitch === "number") {
    rvcPitch = st.rvc_pitch;
    const sl = document.getElementById("pw-rvc-pitch") as HTMLInputElement | null;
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

  const rvcSel = document.getElementById("pw-rvc-model") as HTMLSelectElement | null;
  if (rvcSel) {
    const models = st.rvc?.models || [];
    const prevModel = rvcSel.value || st.rvc_model || "";
    if (!models.length) {
      rvcSel.innerHTML = `<option value="">Sin modelos .onnx en backend/data/models/</option>`;
    } else {
      rvcSel.innerHTML = models
        .map(
          (m) =>
            `<option value="${escapeHtml(m.id)}" ${m.id === prevModel ? "selected" : ""}>${escapeHtml(m.name)} (${m.size_mb} MB)</option>`
        )
        .join("");
    }
  }
  const rvcStudioBtn = document.getElementById("btn-reprocess-rvc") as HTMLButtonElement | null;
  if (rvcStudioBtn && lastProcess) rvcStudioBtn.disabled = !rvcReady;
  syncEngineModeUi();

  const badge = $("pw-state-badge");
  const navBadge = $("nav-pw-badge");
  const engLabel = st.engine_mode === "rvc" ? "IA RVC" : "DSP";
  badge.textContent = st.active
    ? pwBypass
      ? `Activo (${engLabel} · Bypass)`
      : `EN VIVO · ${engLabel} (${st.uptime_sec.toFixed(0)}s)`
    : "Inactivo";
  badge.className = st.active ? (pwBypass ? "vox-badge-warn" : "vox-badge-ok") : "vox-badge-off";
  navBadge.textContent = st.active ? (pwBypass ? "BYP" : st.engine_mode === "rvc" ? "IA" : "DSP") : "OFF";

  const startBtn = document.getElementById("btn-pw-start") as HTMLButtonElement;
  const stopBtn = document.getElementById("btn-pw-stop") as HTMLButtonElement;
  const bypassBtn = document.getElementById("btn-pw-bypass") as HTMLButtonElement;
  const routeBtn = document.getElementById("btn-pw-route") as HTMLButtonElement | null;
  const monChk = document.getElementById("pw-monitor-chk") as HTMLInputElement;
  startBtn.disabled = st.active || !st.capabilities.virtual_mic_supported;
  stopBtn.disabled = !st.active;
  bypassBtn.disabled = !st.active;
  if (routeBtn) routeBtn.disabled = !st.active;
  bypassBtn.textContent = pwBypass ? "Voz Femenina: PAUSA (Normal)" : "Voz Femenina: ON";
  monChk.checked = Boolean(st.monitor_headphones);
  monChk.disabled = st.active;

  const sel = document.getElementById("pw-source-select") as HTMLSelectElement;
  const prevVal = sel.value || st.source_device;
  if (!st.input_sources.length) {
    sel.innerHTML = `<option value="">No se detectaron micrófonos físicos PipeWire</option>`;
  } else {
    sel.innerHTML = st.input_sources
      .map(
        (src) =>
          `<option value="${escapeHtml(src.name)}" ${src.name === prevVal ? "selected" : ""}>${escapeHtml(src.description)} (${escapeHtml(src.state)})</option>`
      )
      .join("");
  }

  if (!st.capabilities.virtual_mic_supported) {
    $("pw-info-msg").textContent =
      "Micrófono virtual no disponible en este sistema (se requiere PipeWire con pw-loopback + pw-cat + pactl).";
  } else if (st.last_error) {
    $("pw-info-msg").textContent = `Aviso: ${st.last_error}`;
  } else if (st.active) {
    const routedCount = st.routed_apps?.length || 0;
    const routedNote =
      routedCount > 0
        ? `<strong>Vesktop/Discord conectado automáticamente (${routedCount} flujo activo).</strong> `
        : `En Vesktop/Discord elige <strong>VoxFemina Virtual Mic</strong> (o pulsa «Conectar Vesktop ahora» al entrar a un canal). `;
    $("pw-info-msg").innerHTML =
      `${routedNote}Ajusta los sliders de la derecha en vivo; para voz grave a medio-aguda usa entre <strong>+3.0 y +4.5 st</strong> y formantes <strong>1.08x–1.12x</strong>.`;
  }
}

function setupTabs(): void {
  const navBtns = Array.from(document.querySelectorAll<HTMLButtonElement>(".ii-nav-item"));
  const panels = Array.from(document.querySelectorAll<HTMLElement>(".ii-panel"));
  navBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab || "studio";
      navBtns.forEach((b) => b.classList.toggle("active", b === btn));
      panels.forEach((p) => p.classList.toggle("active", p.id === `tab-${tab}`));
      $("stage-title").textContent = btn.dataset.title || "VoxFemina Lab";
      $("stage-sub").textContent = btn.dataset.sub || "";
      if (tab === "studio") redrawAllCharts();
      if (tab === "pipewire") void fetchPipeWireStatus().then(renderPipeWireStatus).catch(() => {});
      if (tab === "library") void refreshHistory();
    });
  });
}

function bindEvents(): void {
  // Preset pill clicks (Studio & Discord Live strips)
  const onPresetClick = (ev: Event): void => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>("[data-preset-id]");
    if (!btn?.dataset.presetId) return;
    applyPresetById(btn.dataset.presetId);
  };
  $("preset-strip").addEventListener("click", onPresetClick);
  document.getElementById("pw-preset-strip")?.addEventListener("click", onPresetClick);

  // Discord Live quick-sliders synced bi-directionally with Studio sliders
  const pwLiveSliders: Array<[string, keyof ModulatorParams]> = [
    ["pw-sl-pitch", "pitch_semitones"],
    ["pw-sl-formant", "formant_shift"],
    ["pw-sl-breath", "breathiness"],
    ["pw-sl-chest", "chest_cut_db"],
    ["pw-sl-presence", "presence_db"],
  ];
  pwLiveSliders.forEach(([id, key]) => {
    document.getElementById(id)?.addEventListener("input", (ev) => {
      const val = parseFloat((ev.target as HTMLInputElement).value);
      currentParams = { ...currentParams, [key]: val };
      currentPresetId = "custom";
      currentPresetName = "Personalizado";
      syncSlidersFromParams();
      renderPresetStrip();
      pushLiveParamUpdates();
    });
  });

  // All 10 DSP sliders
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
    "sl-gain",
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
    showToast("Parámetros restablecidos a Femenina Natural");
  });

  $("btn-reprocess").addEventListener("click", () => void triggerReprocess());

  document.getElementById("btn-reprocess-rvc")?.addEventListener("click", async () => {
    if (!lastProcess) return;
    const rvcSel = document.getElementById("pw-rvc-model") as HTMLSelectElement | null;
    $("studio-status").textContent = "Convirtiendo tu voz con IA Neuronal RVC (ONNX/OpenVINO)...";
    try {
      const res = await convertSessionWithRvc(lastProcess.session_id, rvcSel?.value || null, rvcPitch);
      abMode = "modulated";
      renderProcessResult(res);
      $("studio-status").textContent = `Conversión IA RVC lista en ${res.processing_ms.toFixed(0)} ms. Compara A (Original) vs B (IA Mujer).`;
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
    rvcPitch = parseFloat((ev.target as HTMLInputElement).value);
    const vl = document.getElementById("pw-rvc-pitch-val");
    if (vl) vl.textContent = fmtSigned(rvcPitch, "st", 1);
    if (pwActive && pwEngineMode === "rvc") {
      if (pwUpdateTimer !== null) window.clearTimeout(pwUpdateTimer);
      pwUpdateTimer = window.setTimeout(() => {
        const rvcSel = document.getElementById("pw-rvc-model") as HTMLSelectElement | null;
        void updatePipeWireParams(undefined, pwBypass, rvcPitch, rvcSel?.value || undefined).catch(() => {});
      }, 100);
    }
  });

  document.getElementById("pw-rvc-model")?.addEventListener("change", () => {
    if (pwActive && pwEngineMode === "rvc") {
      const rvcSel = document.getElementById("pw-rvc-model") as HTMLSelectElement | null;
      const chosen = rvcSel?.value || undefined;
      void updatePipeWireParams(undefined, pwBypass, rvcPitch, chosen)
        .then(() => showToast(`Modelo IA cambiado en vivo a «${chosen || "default"}»`))
        .catch(() => {});
    }
  });

  // A/B toggle
  $("ab-btn-orig").addEventListener("click", () => {
    abMode = "original";
    updateAudioPlayerSource();
  });
  $("ab-btn-mod").addEventListener("click", () => {
    abMode = "modulated";
    updateAudioPlayerSource();
  });

  // Demo voice synthesis & modulation
  $("btn-run-demo").addEventListener("click", async () => {
    $("studio-status").textContent = "Sintetizando frase de calibración (122 Hz) y modulando en Rust...";
    try {
      const res = await runDemoProcess(122.0, currentParams, currentPresetName, false);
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

  // Upload audio file
  const fileInput = document.getElementById("audio-file-input") as HTMLInputElement;
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    $("studio-status").textContent = `Procesando «${file.name}» con motor Rust DSP...`;
    try {
      const res = await uploadAndProcessAudio(file, file.name, currentParams, currentPresetName, false);
      abMode = "modulated";
      renderProcessResult(res);
      $("studio-status").textContent = `«${file.name}» modulado correctamente.`;
      await refreshHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      $("studio-status").textContent = `Error: ${msg}`;
      showToast(msg);
    } finally {
      fileInput.value = "";
    }
  });

  // Studio microphone recorder
  $("btn-record-toggle").addEventListener("click", async () => {
    const btn = $("btn-record-toggle");
    const lbl = $("record-btn-label");
    if (!recorder.isRecording()) {
      try {
        await recorder.start();
        btn.classList.add("vox-recording");
        lbl.textContent = "Detener grabación";
        $("studio-status").textContent = "Grabando desde tu micrófono... habla una frase natural y pulsa Detener.";
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    } else {
      const wavBlob = recorder.stop();
      btn.classList.remove("vox-recording");
      lbl.textContent = "Grabar micrófono";
      $("studio-status").textContent = "Procesando tu grabación en Rust DSP...";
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
        $("studio-status").textContent = "Grabación procesada. Escucha y compara A/B o pulsa Auto-calibrar.";
        await refreshHistory();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        $("studio-status").textContent = `Error: ${msg}`;
        showToast(msg);
      }
    }
  });

  // Auto-calibrate button
  $("btn-autocalibrate").addEventListener("click", async () => {
    const baseF0 = lastProcess?.before.f0_median_hz || 122.0;
    try {
      const cal = await calibrateForVoice(baseF0 > 65 ? baseF0 : 122.0, "natural");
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

  // Real-time Browser Monitor
  const rtChk = document.getElementById("rt-monitor-chk") as HTMLInputElement;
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
            drawLiveOscilloscope(document.getElementById("chart-live-osc") as HTMLCanvasElement, samples);
          },
          onTelemetry: (t) => {
            $("rt-f0-in").textContent = t.f0_in_hz > 0 ? `${t.f0_in_hz.toFixed(0)} Hz` : "— Hz";
            $("rt-f0-out").textContent = t.f0_out_hz > 0 ? `${t.f0_out_hz.toFixed(0)} Hz` : "— Hz";
            $("rt-vu-in").style.width = `${Math.min(100, Math.round(t.rms_in * 420))}%`;
            $("rt-vu-out").style.width = `${Math.min(100, Math.round(t.rms_out * 420))}%`;

            if (t.f0_out_hz > 60) {
              const pct = Math.max(2, Math.min(98, ((t.f0_out_hz - 80) / 240) * 100));
              $("rt-needle").style.left = `${pct}%`;
              if (t.f0_out_hz < 160) $("rt-zone-label").textContent = "Registro Grave";
              else if (t.f0_out_hz < 185) $("rt-zone-label").textContent = "Zona Andrógina";
              else if (t.f0_out_hz <= 265) $("rt-zone-label").textContent = "Zona Femenina ✓";
              else $("rt-zone-label").textContent = "Registro Agudo";
            }
          },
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

  // PipeWire Virtual Mic controls
  $("btn-pw-refresh").addEventListener("click", () => {
    void fetchPipeWireStatus()
      .then((st) => {
        renderPipeWireStatus(st);
        showToast("Lista de micrófonos actualizada");
      })
      .catch((e) => showToast(String(e)));
  });

  $("btn-pw-start").addEventListener("click", async () => {
    const sel = document.getElementById("pw-source-select") as HTMLSelectElement;
    const monChk = document.getElementById("pw-monitor-chk") as HTMLInputElement;
    const rvcSel = document.getElementById("pw-rvc-model") as HTMLSelectElement | null;
    try {
      const st = await startPipeWireMic(
        sel.value || null,
        currentParams,
        monChk.checked,
        false,
        pwEngineMode,
        rvcSel?.value || undefined,
        rvcPitch,
        0.72
      );
      renderPipeWireStatus(st);
      showToast(
        pwEngineMode === "rvc"
          ? "IA Neuronal RVC EN VIVO conectada a Vesktop/Discord"
          : "Micrófono virtual DSP EN VIVO conectado a Vesktop/Discord"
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
        count > 0
          ? `Vesktop/Discord conectado a VoxFemina Virtual Mic (${count})`
          : "No se detectó un canal de voz activo en Vesktop (entra a un canal o prueba mic en Ajustes)"
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  });

  $("btn-pw-stop").addEventListener("click", async () => {
    try {
      const st = await stopPipeWireMic();
      renderPipeWireStatus(st);
      showToast("Micrófono virtual detenido");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  });

  // EasyEffects Export / Install
  $("btn-ee-download").addEventListener("click", async () => {
    const name = (document.getElementById("ee-preset-name") as HTMLInputElement).value.trim() || "VoxFemina_Lab2";
    try {
      await downloadEasyEffectsPreset(name, currentParams);
      showToast(`Preset ${name}.json descargado`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  });

  $("btn-ee-install").addEventListener("click", async () => {
    const name = (document.getElementById("ee-preset-name") as HTMLInputElement).value.trim() || "VoxFemina_Lab2";
    try {
      const res = await installEasyEffectsPreset(name, currentParams);
      $("ee-status-msg").textContent = `Instalado en ${res.path}. Abre EasyEffects → Entrada → Presets → ${res.preset_name}.`;
      showToast("Preset instalado en EasyEffects");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  });

  // Save custom preset
  $("btn-save-preset").addEventListener("click", async () => {
    const nameEl = document.getElementById("save-preset-name") as HTMLInputElement;
    const descEl = document.getElementById("save-preset-desc") as HTMLInputElement;
    const name = nameEl.value.trim();
    if (name.length < 2) {
      showToast("Escribe un nombre para el preset (mínimo 2 caracteres).");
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
      showToast(`Preset «${saved.name}» guardado`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  });

  $("custom-presets-list").addEventListener("click", async (ev) => {
    const target = ev.target as HTMLElement;
    const loadBtn = target.closest<HTMLButtonElement>("[data-load-preset]");
    if (loadBtn?.dataset.loadPreset) {
      applyPresetById(loadBtn.dataset.loadPreset);
      showToast("Preset cargado en el Estudio");
      return;
    }
    const delBtn = target.closest<HTMLButtonElement>("[data-del-preset]");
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
    const target = ev.target as HTMLElement;
    const reloadBtn = target.closest<HTMLButtonElement>("[data-reload-session]");
    if (reloadBtn?.dataset.reloadSession) {
      const sid = reloadBtn.dataset.reloadSession;
      try {
        const res = await reprocessSession(sid, currentParams, currentPresetName, false);
        renderProcessResult(res);
        document.querySelector<HTMLButtonElement>('.ii-nav-item[data-tab="studio"]')?.click();
        showToast("Sesión cargada en el Estudio");
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    const delBtn = target.closest<HTMLButtonElement>("[data-del-session]");
    if (delBtn?.dataset.delSession) {
      await deleteHistoryItem(delBtn.dataset.delSession);
      await refreshHistory();
      showToast("Sesión eliminada");
    }
  });

  window.addEventListener("resize", () => redrawAllCharts());
}

async function boot(): Promise<void> {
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
    // ignore
  }

  await refreshHistory();
}

void boot();
