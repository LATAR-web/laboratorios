//! Zero-crate dynamic FFI bridge to Rubber Band 4.0 Live R3 (`librubberband`).
//! Provides broadcast/studio-grade real-time vocal pitch + independent formant shifting
//! (`RubberBandLiveShifter`: WindowMedium + FormantPreserved + setFormantScale) with a
//! pre-shifter smooth Noise Gate and automatic fallback to pure-Rust LPC when unavailable.

use std::env;
use std::ffi::{c_char, c_int, c_uint, c_void, CString};
use std::ptr;

use crate::dsp::{ModulatorParams, VoiceModulator};
use crate::filters::VocalFinishingChain;

const RTLD_LAZY: c_int = 1;
const RB_LIVE_OPT_WINDOW_MEDIUM: c_int = 0x0010_0000;
const RB_LIVE_OPT_FORMANT_PRESERVED: c_int = 0x0100_0000;

#[cfg(target_os = "linux")]
#[link(name = "dl")]
extern "C" {
    fn dlopen(filename: *const c_char, flag: c_int) -> *mut c_void;
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
}

#[cfg(target_os = "macos")]
extern "C" {
    fn dlopen(filename: *const c_char, flag: c_int) -> *mut c_void;
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
}

type FnLiveNew = unsafe extern "C" fn(c_uint, c_uint, c_int) -> *mut c_void;
type FnLiveDelete = unsafe extern "C" fn(*mut c_void);
type FnLiveSetScale = unsafe extern "C" fn(*mut c_void, f64);
type FnLiveGetUint = unsafe extern "C" fn(*const c_void) -> c_uint;
type FnLiveShift = unsafe extern "C" fn(*mut c_void, *const *const f32, *const *mut f32);

struct RbApi {
    live_new: FnLiveNew,
    live_delete: FnLiveDelete,
    live_set_pitch_scale: FnLiveSetScale,
    live_set_formant_scale: FnLiveSetScale,
    live_get_block_size: FnLiveGetUint,
    live_get_start_delay: FnLiveGetUint,
    live_shift: FnLiveShift,
}

impl RbApi {
    fn load() -> Option<Self> {
        let mut candidates: Vec<String> = Vec::new();
        if let Ok(env_path) = env::var("VOXFEMINA_RUBBERBAND_LIB") {
            if !env_path.trim().is_empty() {
                candidates.push(env_path);
            }
        }
        #[cfg(target_os = "linux")]
        {
            candidates.push("librubberband.so.3".to_string());
            candidates.push("librubberband.so.2".to_string());
            candidates.push("librubberband.so".to_string());
        }
        #[cfg(target_os = "macos")]
        {
            candidates.push("librubberband.dylib".to_string());
            candidates.push("/opt/homebrew/lib/librubberband.dylib".to_string());
            candidates.push("/usr/local/lib/librubberband.dylib".to_string());
        }

        for path in candidates {
            let Ok(cpath) = CString::new(path) else {
                continue;
            };
            let handle = unsafe { dlopen(cpath.as_ptr(), RTLD_LAZY) };
            if handle.is_null() {
                continue;
            }
            unsafe {
                let sym = |name: &str| -> *mut c_void {
                    let Ok(cname) = CString::new(name) else {
                        return ptr::null_mut();
                    };
                    dlsym(handle, cname.as_ptr())
                };
                let p_new = sym("rubberband_live_new");
                let p_del = sym("rubberband_live_delete");
                let p_pitch = sym("rubberband_live_set_pitch_scale");
                let p_form = sym("rubberband_live_set_formant_scale");
                let p_blk = sym("rubberband_live_get_block_size");
                let p_dly = sym("rubberband_live_get_start_delay");
                let p_shift = sym("rubberband_live_shift");

                if !p_new.is_null()
                    && !p_del.is_null()
                    && !p_pitch.is_null()
                    && !p_form.is_null()
                    && !p_blk.is_null()
                    && !p_dly.is_null()
                    && !p_shift.is_null()
                {
                    return Some(Self {
                        live_new: std::mem::transmute(p_new),
                        live_delete: std::mem::transmute(p_del),
                        live_set_pitch_scale: std::mem::transmute(p_pitch),
                        live_set_formant_scale: std::mem::transmute(p_form),
                        live_get_block_size: std::mem::transmute(p_blk),
                        live_get_start_delay: std::mem::transmute(p_dly),
                        live_shift: std::mem::transmute(p_shift),
                    });
                }
            }
        }
        None
    }
}

/// Smooth soft-knee vocal noise gate placed BEFORE the pitch shifter to prevent amplified mic hiss.
struct PreNoiseGate {
    env: f64,
    gain: f64,
    atk: f64,
    rel: f64,
    thresh: f64,
}

impl PreNoiseGate {
    fn new(sr: u32) -> Self {
        let s = sr as f64;
        Self {
            env: 0.0,
            gain: 1.0,
            atk: (-1.0 / (0.004 * s)).exp(),
            rel: (-1.0 / (0.090 * s)).exp(),
            thresh: 0.0045, // ~ -47 dBFS: removes room hiss, never cuts quiet consonants
        }
    }

    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        let a = (x as f64).abs();
        if a > self.env {
            self.env = self.atk * self.env + (1.0 - self.atk) * a;
        } else {
            self.env = self.rel * self.env + (1.0 - self.rel) * a;
        }
        let target = if self.env >= self.thresh {
            1.0
        } else {
            let ratio = (self.env / self.thresh).clamp(0.0, 1.0);
            0.12 + 0.88 * ratio * ratio
        };
        let smooth = if target > self.gain { 0.08 } else { 0.003 };
        self.gain += (target - self.gain) * smooth;
        (x as f64 * self.gain) as f32
    }
}

pub struct RubberBandLiveEngine {
    api: RbApi,
    state: *mut c_void,
    block_size: usize,
    start_delay: usize,
    params: ModulatorParams,
    gate: PreNoiseGate,
    finishing: VocalFinishingChain,
    in_fifo: Vec<f32>,
    dry_fifo: Vec<f32>,
    out_block: Vec<f32>,
}

impl RubberBandLiveEngine {
    pub fn try_new(sample_rate: u32, params: ModulatorParams) -> Option<Self> {
        let api = RbApi::load()?;
        let params = params.clamped();
        let opts = RB_LIVE_OPT_WINDOW_MEDIUM | RB_LIVE_OPT_FORMANT_PRESERVED;
        let state = unsafe { (api.live_new)(sample_rate as c_uint, 1, opts) };
        if state.is_null() {
            return None;
        }

        let mut engine = Self {
            api,
            state,
            block_size: 512,
            start_delay: 0,
            params: params.clone(),
            gate: PreNoiseGate::new(sample_rate),
            finishing: VocalFinishingChain::new(
                sample_rate,
                params.chest_cut_db,
                params.presence_db,
                params.air_db,
                params.breathiness,
                params.deesser,
                params.compression,
                params.output_gain_db,
            ),
            in_fifo: Vec::with_capacity(2048),
            dry_fifo: Vec::with_capacity(2048),
            out_block: Vec::new(),
        };

        engine.apply_rb_scales();
        engine.block_size = unsafe { (engine.api.live_get_block_size)(engine.state) as usize }.max(64);
        engine.start_delay = unsafe { (engine.api.live_get_start_delay)(engine.state) as usize };
        engine.out_block = vec![0.0f32; engine.block_size];
        Some(engine)
    }

    fn apply_rb_scales(&mut self) {
        let pitch_scale = 2.0f64.powf(self.params.pitch_semitones / 12.0);
        // CRITICAL Rubber Band 4.0 semantics (RubberBandLiveShifter.h):
        // setFormantScale is RELATIVE to the shifted pitch!
        // Passing (desired_formant_ratio / pitch_scale) produces EXACT independent formant shifting:
        //   formant_shift = 1.00 -> 100% preserved vocal tract (ZERO chipmunk!)
        //   formant_shift = 1.10 -> subtle, realistic +10% shorter female vocal tract!
        let rb_formant_scale = (self.params.formant_shift / pitch_scale).clamp(0.45, 2.0);
        unsafe {
            (self.api.live_set_pitch_scale)(self.state, pitch_scale);
            (self.api.live_set_formant_scale)(self.state, rb_formant_scale);
        }
    }

    pub fn update_params(&mut self, params: ModulatorParams) {
        self.params = params.clamped();
        self.apply_rb_scales();
        self.finishing.update_params(
            self.params.chest_cut_db,
            self.params.presence_db,
            self.params.air_db,
            self.params.breathiness,
            self.params.deesser,
            self.params.compression,
            self.params.output_gain_db,
        );
    }

    pub fn latency_samples(&self) -> usize {
        self.start_delay
    }

    pub fn block_size(&self) -> usize {
        self.block_size
    }

    pub fn process_chunk(&mut self, input: &[f32]) -> Vec<f32> {
        let mut out = Vec::with_capacity(input.len() + self.block_size);
        for &s in input {
            self.dry_fifo.push(s);
            self.in_fifo.push(self.gate.process(s));

            if self.in_fifo.len() >= self.block_size {
                let in_ptr = self.in_fifo.as_ptr();
                let out_ptr = self.out_block.as_mut_ptr();
                unsafe {
                    (self.api.live_shift)(self.state, &in_ptr, &out_ptr);
                }

                let wet_mix = self.params.dry_wet;
                let dry_mix = 1.0 - wet_mix;
                for i in 0..self.block_size {
                    let wet = self.finishing.process_sample(self.out_block[i] as f64);
                    let dry = self.dry_fifo[i] as f64;
                    let mixed = (wet * wet_mix + dry * dry_mix).clamp(-1.0, 1.0);
                    out.push(mixed as f32);
                }
                self.in_fifo.drain(0..self.block_size);
                self.dry_fifo.drain(0..self.block_size);
            }
        }
        out
    }

    pub fn process_offline(&mut self, input: &[f32]) -> Vec<f32> {
        let pad_len = self.start_delay + self.block_size * 2;
        let mut padded = Vec::with_capacity(input.len() + pad_len);
        padded.extend_from_slice(input);
        padded.resize(input.len() + pad_len, 0.0);

        let raw = self.process_chunk(&padded);
        let start = self.start_delay.min(raw.len());
        let end = (start + input.len()).min(raw.len());
        let mut out = raw[start..end].to_vec();
        if out.len() < input.len() {
            out.resize(input.len(), 0.0);
        }
        out
    }
}

impl Drop for RubberBandLiveEngine {
    fn drop(&mut self) {
        if !self.state.is_null() {
            unsafe { (self.api.live_delete)(self.state) };
            self.state = ptr::null_mut();
        }
    }
}

/// Unified voice processor: prefers Rubber Band 4.0 Live R3 when available, else falls back to pure-Rust LPC.
pub enum VoiceEngine {
    RubberBand(RubberBandLiveEngine),
    RustLpc(VoiceModulator),
}

impl VoiceEngine {
    pub fn new(sample_rate: u32, params: ModulatorParams, low_latency: bool) -> Self {
        if let Some(rb) = RubberBandLiveEngine::try_new(sample_rate, params.clone()) {
            Self::RubberBand(rb)
        } else {
            Self::RustLpc(VoiceModulator::new(sample_rate, params, low_latency))
        }
    }

    pub fn engine_name(&self) -> &'static str {
        match self {
            Self::RubberBand(_) => "Rubber Band 4.0 Live R3 (Studio Formant-Preserved)",
            Self::RustLpc(_) => "Rust LPC Phase Vocoder (Fallback)",
        }
    }

    pub fn block_size(&self) -> usize {
        match self {
            Self::RubberBand(e) => e.block_size(),
            Self::RustLpc(_) => 512,
        }
    }

    pub fn latency_samples(&self) -> usize {
        match self {
            Self::RubberBand(e) => e.latency_samples(),
            Self::RustLpc(e) => e.latency_samples(),
        }
    }

    pub fn update_params(&mut self, params: ModulatorParams) {
        match self {
            Self::RubberBand(e) => e.update_params(params),
            Self::RustLpc(e) => e.update_params(params),
        }
    }

    pub fn process_chunk(&mut self, input: &[f32]) -> Vec<f32> {
        match self {
            Self::RubberBand(e) => e.process_chunk(input),
            Self::RustLpc(e) => e.process_chunk(input),
        }
    }

    pub fn process_offline(&mut self, input: &[f32]) -> Vec<f32> {
        match self {
            Self::RubberBand(e) => e.process_offline(input),
            Self::RustLpc(e) => e.process_offline(input),
        }
    }
}
