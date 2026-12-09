/** Typed REST client for VoxFemina Lab backend. */

import type {
  CalibrationResponse,
  HistoryItem,
  ModulatorParams,
  PipeWireStatus,
  ProcessResponse,
  VoicePreset,
} from "./types";

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) msg = body.detail;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export async function fetchPresets(): Promise<{
  builtin: VoicePreset[];
  custom: VoicePreset[];
  defaults: ModulatorParams;
}> {
  const res = await fetch("/api/presets");
  return parseJsonOrThrow(res);
}

export async function saveCustomPreset(
  name: string,
  description: string,
  params: ModulatorParams
): Promise<VoicePreset> {
  const res = await fetch("/api/presets", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, description, params }),
  });
  return parseJsonOrThrow(res);
}

export async function deleteCustomPreset(id: string): Promise<void> {
  const res = await fetch(`/api/presets/${encodeURIComponent(id)}`, { method: "DELETE" });
  await parseJsonOrThrow(res);
}

export async function runDemoProcess(
  baseF0Hz: number,
  params: ModulatorParams,
  presetName: string,
  lowLatency: boolean
): Promise<ProcessResponse> {
  const res = await fetch("/api/demo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      base_f0_hz: baseF0Hz,
      duration_sec: 3.2,
      preset_name: presetName,
      params,
      low_latency: lowLatency,
    }),
  });
  return parseJsonOrThrow(res);
}

export async function uploadAndProcessAudio(
  file: Blob,
  filename: string,
  params: ModulatorParams,
  presetName: string,
  lowLatency: boolean
): Promise<ProcessResponse> {
  const fd = new FormData();
  fd.append("file", file, filename);
  fd.append("params_json", JSON.stringify(params));
  fd.append("preset_name", presetName);
  fd.append("low_latency", String(lowLatency));

  const res = await fetch("/api/process", { method: "POST", body: fd });
  return parseJsonOrThrow(res);
}

export async function reprocessSession(
  sessionId: string,
  params: ModulatorParams,
  presetName: string,
  lowLatency: boolean
): Promise<ProcessResponse> {
  const res = await fetch("/api/reprocess", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      session_id: sessionId,
      preset_name: presetName,
      params,
      low_latency: lowLatency,
    }),
  });
  return parseJsonOrThrow(res);
}

export async function calibrateForVoice(
  sourceF0Hz: number,
  targetProfile: "contralto" | "natural" | "soprano" | "juvenil"
): Promise<CalibrationResponse> {
  const res = await fetch("/api/calibrate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source_f0_hz: sourceF0Hz, target_profile: targetProfile }),
  });
  return parseJsonOrThrow(res);
}

export async function fetchHistory(): Promise<HistoryItem[]> {
  const res = await fetch("/api/history");
  const data = await parseJsonOrThrow<{ items: HistoryItem[] }>(res);
  return data.items;
}

export async function deleteHistoryItem(id: string): Promise<void> {
  const res = await fetch(`/api/history/${encodeURIComponent(id)}`, { method: "DELETE" });
  await parseJsonOrThrow(res);
}

export async function fetchPipeWireStatus(): Promise<PipeWireStatus> {
  const res = await fetch("/api/pipewire/status");
  return parseJsonOrThrow(res);
}

export async function startPipeWireMic(
  sourceDevice: string | null,
  params: ModulatorParams,
  monitorHeadphones = false,
  bypass = false,
  engineMode: "dsp" | "rvc" = "dsp",
  rvcModel?: string,
  rvcPitch = 9.0,
  rvcBlockSec = 0.36
): Promise<PipeWireStatus> {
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
      rvc_pitch: rvcPitch,
      rvc_block_sec: rvcBlockSec,
    }),
  });
  return parseJsonOrThrow(res);
}

export async function updatePipeWireParams(
  params?: ModulatorParams,
  bypass?: boolean,
  rvcPitch?: number,
  rvcModel?: string
): Promise<PipeWireStatus> {
  const res = await fetch("/api/pipewire/params", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ params, bypass, rvc_pitch: rvcPitch, rvc_model: rvcModel }),
  });
  return parseJsonOrThrow(res);
}

export async function convertSessionWithRvc(
  sessionId: string,
  modelId: string | null,
  pitchSemitones: number
): Promise<ProcessResponse> {
  const res = await fetch("/api/rvc/convert", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      session_id: sessionId,
      model_id: modelId,
      pitch_semitones: pitchSemitones,
    }),
  });
  return parseJsonOrThrow(res);
}

export async function stopPipeWireMic(): Promise<PipeWireStatus> {
  const res = await fetch("/api/pipewire/stop", { method: "POST" });
  return parseJsonOrThrow(res);
}

export async function routeDiscordNow(): Promise<PipeWireStatus> {
  const res = await fetch("/api/pipewire/route-discord", { method: "POST" });
  return parseJsonOrThrow(res);
}

export async function downloadEasyEffectsPreset(
  name: string,
  params: ModulatorParams
): Promise<void> {
  const res = await fetch("/api/easyeffects/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, params }),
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

export async function installEasyEffectsPreset(
  name: string,
  params: ModulatorParams
): Promise<{ installed: boolean; path: string; preset_name: string }> {
  const res = await fetch("/api/easyeffects/install", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, params }),
  });
  return parseJsonOrThrow(res);
}
