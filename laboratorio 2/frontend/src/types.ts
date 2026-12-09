/** TypeScript contracts for VoxFemina Lab (Laboratorio 2). */

export interface ModulatorParams {
  pitch_semitones: number;
  formant_shift: number;
  breathiness: number;
  chest_cut_db: number;
  presence_db: number;
  air_db: number;
  deesser: number;
  compression: number;
  dry_wet: number;
  output_gain_db: number;
}

export interface VoicePreset {
  id: string;
  name: string;
  tag: string;
  description: string;
  target_f0_hz?: number;
  custom?: boolean;
  params: ModulatorParams;
}

export interface AcousticReport {
  sample_rate: number;
  duration_sec: number;
  rms_db: number;
  peak_db: number;
  voiced_ratio: number;
  f0_median_hz: number;
  f0_mean_hz: number;
  f0_min_hz: number;
  f0_max_hz: number;
  f1_hz: number;
  f2_hz: number;
  f3_hz: number;
  spectral_centroid_hz: number;
  brightness_ratio: number;
  voice_zone: string;
  feminine_score: number;
  pitch_contour: number[];
  spectrum_db: number[];
  spectrum_freqs_hz: number[];
  waveform_peaks: number[];
}

export interface ProcessResponse {
  session_id: string;
  label: string;
  preset_name: string;
  params: ModulatorParams;
  original_url: string;
  modulated_url: string;
  processing_ms: number;
  latency_ms: number;
  before: AcousticReport;
  after: AcousticReport;
}

export interface CalibrationResponse {
  source_f0_hz: number;
  target_f0_hz: number;
  profile: string;
  params: ModulatorParams;
  notes: string;
}

export interface PipeWireSource {
  name: string;
  description: string;
  state: string;
}

export interface PipeWireCapabilities {
  platform: string;
  pactl: boolean;
  pw_cat: boolean;
  easyeffects: boolean;
  rust_core: boolean;
  virtual_mic_supported: boolean;
}

export interface RvcModelInfo {
  id: string;
  name: string;
  filename: string;
  path: string;
  size_mb: number;
  ready: boolean;
}

export interface RvcStatus {
  runtime_available: boolean;
  providers: string[];
  hubert_ready: boolean;
  models_dir: string;
  models: RvcModelInfo[];
  ready: boolean;
}

export interface PipeWireStatus {
  active: boolean;
  virtual_mic_name: string;
  source_device: string;
  engine_mode?: "dsp" | "rvc";
  rvc_model?: string;
  rvc_pitch?: number;
  rvc_block_sec?: number;
  rvc?: RvcStatus;
  params: ModulatorParams;
  bypass: boolean;
  monitor_headphones: boolean;
  discord_streams?: Array<{ id: string; app: string; node: string; source_id: string }>;
  routed_apps?: Array<{ id: string; app: string; node: string; source_id: string }>;
  uptime_sec: number;
  last_error: string | null;
  capabilities: PipeWireCapabilities;
  input_sources: PipeWireSource[];
}

export interface HistoryItem {
  id: string;
  label: string;
  preset_name: string;
  duration_sec: number;
  f0_before_hz: number;
  f0_after_hz: number;
  feminine_score_after: number;
  params: ModulatorParams;
  created_at: number;
}

export interface RealtimeTelemetry {
  type: "telemetry";
  f0_in_hz: number;
  f0_out_hz: number;
  rms_in: number;
  rms_out: number;
}
