//! VoxFemina Core — Native Rust DSP Engine for Laboratorio 2.
//! Subcommands:
//!   process    --in <in.wav> --out <out.wav> [params...] [--low-latency]
//!   analyze    --in <in.wav>
//!   stream     --sr <rate> [--config <kv_file>] [params...] [--low-latency]
//!   synth-demo --out <out.wav> [--sr 48000] [--f0 122] [--duration 3.0]

mod analysis;
mod dsp;
mod fft;
mod filters;
mod rubberband;
mod synth;
mod wav;

use std::env;
use std::fs;
use std::io::{self, Read, Write};
use std::time::{Duration, Instant};

use analysis::{analyze_audio, report_to_json};
use dsp::ModulatorParams;
use rubberband::VoiceEngine;
use synth::generate_demo_voice;
use wav::{read_wav, write_wav, AudioBuffer};

fn parse_flag_f64(args: &[String], name: &str, default: f64) -> f64 {
    for i in 0..args.len() {
        if args[i] == name {
            if let Some(v) = args.get(i + 1) {
                if let Ok(parsed) = v.parse::<f64>() {
                    return parsed;
                }
            }
        }
    }
    default
}

fn parse_flag_u32(args: &[String], name: &str, default: u32) -> u32 {
    for i in 0..args.len() {
        if args[i] == name {
            if let Some(v) = args.get(i + 1) {
                if let Ok(parsed) = v.parse::<u32>() {
                    return parsed;
                }
            }
        }
    }
    default
}

fn parse_flag_str(args: &[String], name: &str) -> Option<String> {
    for i in 0..args.len() {
        if args[i] == name {
            return args.get(i + 1).cloned();
        }
    }
    None
}

fn has_flag(args: &[String], name: &str) -> bool {
    args.iter().any(|a| a == name)
}

fn parse_params(args: &[String]) -> ModulatorParams {
    let d = ModulatorParams::default();
    ModulatorParams {
        pitch_semitones: parse_flag_f64(args, "--pitch", d.pitch_semitones),
        formant_shift: parse_flag_f64(args, "--formant", d.formant_shift),
        breathiness: parse_flag_f64(args, "--breathiness", d.breathiness),
        chest_cut_db: parse_flag_f64(args, "--chest-cut", d.chest_cut_db),
        presence_db: parse_flag_f64(args, "--presence", d.presence_db),
        air_db: parse_flag_f64(args, "--air", d.air_db),
        deesser: parse_flag_f64(args, "--deesser", d.deesser),
        compression: parse_flag_f64(args, "--compression", d.compression),
        dry_wet: parse_flag_f64(args, "--dry-wet", d.dry_wet),
        output_gain_db: parse_flag_f64(args, "--gain", d.output_gain_db),
    }
    .clamped()
}

fn cmd_process(args: &[String]) -> Result<(), String> {
    let in_path = parse_flag_str(args, "--in").ok_or("Falta --in <archivo.wav>")?;
    let out_path = parse_flag_str(args, "--out").ok_or("Falta --out <archivo.wav>")?;
    let low_latency = has_flag(args, "--low-latency");
    let params = parse_params(args);

    let input = read_wav(&in_path)?;
    let t0 = Instant::now();
    let before = analyze_audio(&input.samples, input.sample_rate);

    let mut modulator = VoiceEngine::new(input.sample_rate, params.clone(), low_latency);
    let processed_samples = modulator.process_offline(&input.samples);
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;

    let out_buf = AudioBuffer {
        sample_rate: input.sample_rate,
        samples: processed_samples,
    };
    write_wav(&out_path, &out_buf).map_err(|e| format!("Error escribiendo WAV de salida: {e}"))?;
    let after = analyze_audio(&out_buf.samples, out_buf.sample_rate);

    let lat_ms = (modulator.latency_samples() as f64) * 1000.0 / (input.sample_rate as f64);

    println!(
        "{{\"engine\":\"{}\",\"processing_ms\":{:.2},\"latency_ms\":{:.2},\"before\":{},\"after\":{}}}",
        modulator.engine_name(),
        elapsed_ms,
        lat_ms,
        report_to_json(&before),
        report_to_json(&after)
    );
    Ok(())
}

fn cmd_analyze(args: &[String]) -> Result<(), String> {
    let in_path = parse_flag_str(args, "--in").ok_or("Falta --in <archivo.wav>")?;
    let input = read_wav(&in_path)?;
    let report = analyze_audio(&input.samples, input.sample_rate);
    println!("{}", report_to_json(&report));
    Ok(())
}

fn cmd_synth_demo(args: &[String]) -> Result<(), String> {
    let out_path = parse_flag_str(args, "--out").ok_or("Falta --out <archivo.wav>")?;
    let sr = parse_flag_u32(args, "--sr", 48000);
    let f0 = parse_flag_f64(args, "--f0", 122.0);
    let dur = parse_flag_f64(args, "--duration", 3.2);

    let buf = generate_demo_voice(sr, f0, dur);
    write_wav(&out_path, &buf).map_err(|e| format!("Error escribiendo WAV demo: {e}"))?;
    let report = analyze_audio(&buf.samples, buf.sample_rate);
    println!("{}", report_to_json(&report));
    Ok(())
}

/// Real-time raw f32le mono PCM streaming processor (stdin -> stdout).
/// Optionally reloads parameters live from `--config <file>` every 120ms for PipeWire / WebSocket use.
fn cmd_stream(args: &[String]) -> Result<(), String> {
    let sr = parse_flag_u32(args, "--sr", 48000);
    let low_latency = !has_flag(args, "--high-quality");
    let config_path = parse_flag_str(args, "--config");
    let mut params = parse_params(args);

    if let Some(ref cp) = config_path {
        if let Ok(content) = fs::read_to_string(cp) {
            params.apply_kv_str(&content);
        }
    }

    let mut modulator = VoiceEngine::new(sr, params.clone(), low_latency);
    let mut stdin = io::stdin().lock();
    let mut stdout = io::stdout().lock();

    // Match the active engine's native block_size (RubberBandLive = 512, Rust LPC = 512) -> zero xruns!
    let chunk_samples = modulator.block_size().clamp(256, 2048);
    let mut raw_in = vec![0u8; chunk_samples * 4];
    let mut f32_in = vec![0.0f32; chunk_samples];
    let mut raw_out = Vec::<u8>::with_capacity(chunk_samples * 8);
    let mut last_cfg_check = Instant::now();
    let mut last_cfg_text = String::new();

    loop {
        // Hot-reload live parameters from config file if changed
        if let Some(ref cp) = config_path {
            if last_cfg_check.elapsed() >= Duration::from_millis(120) {
                last_cfg_check = Instant::now();
                if let Ok(content) = fs::read_to_string(cp) {
                    if content != last_cfg_text {
                        last_cfg_text = content.clone();
                        params.apply_kv_str(&content);
                        modulator.update_params(params.clone());
                    }
                }
            }
        }

        // Read exactly one chunk (or stop cleanly on EOF)
        let mut filled = 0usize;
        while filled < raw_in.len() {
            match stdin.read(&mut raw_in[filled..]) {
                Ok(0) => break,
                Ok(n) => filled += n,
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(format!("Error leyendo stdin PCM: {e}")),
            }
        }
        let n_samples = filled / 4;
        if n_samples == 0 {
            break;
        }

        for i in 0..n_samples {
            let b = &raw_in[i * 4..i * 4 + 4];
            f32_in[i] = f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
        }

        let out_samples = modulator.process_chunk(&f32_in[..n_samples]);
        if !out_samples.is_empty() {
            raw_out.clear();
            for s in out_samples {
                raw_out.extend_from_slice(&s.to_le_bytes());
            }
            if let Err(e) = stdout.write_all(&raw_out) {
                if e.kind() == io::ErrorKind::BrokenPipe {
                    break;
                }
                return Err(format!("Error escribiendo stdout PCM: {e}"));
            }
            let _ = stdout.flush();
        }
    }

    Ok(())
}

fn cmd_info() -> Result<(), String> {
    let eng = VoiceEngine::new(48000, ModulatorParams::default(), true);
    let lat_ms = (eng.latency_samples() as f64) * 1000.0 / 48000.0;
    println!(
        "{{\"engine\":\"{}\",\"block_size\":{},\"latency_ms\":{:.2}}}",
        eng.engine_name(),
        eng.block_size(),
        lat_ms
    );
    Ok(())
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        eprintln!("Uso: voxfemina-core <process|analyze|stream|synth-demo|info> [opciones]");
        std::process::exit(1);
    }

    let result = match args[1].as_str() {
        "process" => cmd_process(&args[2..]),
        "analyze" => cmd_analyze(&args[2..]),
        "stream" => cmd_stream(&args[2..]),
        "synth-demo" => cmd_synth_demo(&args[2..]),
        "info" => cmd_info(),
        other => Err(format!("Subcomando desconocido: {other}")),
    };

    if let Err(err) = result {
        eprintln!("ERROR: {err}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_fft_roundtrip_accuracy() {
        let n = 1024;
        let mut buf: Vec<fft::Complex> = (0..n)
            .map(|i| fft::Complex::new(((i as f64) * 0.13).sin() + 0.5 * ((i as f64) * 0.37).cos(), 0.0))
            .collect();
        let orig: Vec<f64> = buf.iter().map(|c| c.re).collect();

        fft::fft_in_place(&mut buf, false);
        fft::fft_in_place(&mut buf, true);

        let max_err = buf
            .iter()
            .zip(orig.iter())
            .map(|(c, &o)| (c.re - o).abs())
            .fold(0.0f64, f64::max);
        assert!(max_err < 1e-10, "FFT roundtrip error too high: {max_err}");
    }

    #[test]
    fn test_pitch_and_formant_feminization_on_demo_voice() {
        let demo = generate_demo_voice(48000, 122.0, 2.0);
        let before = analyze_audio(&demo.samples, demo.sample_rate);
        assert!(
            before.f0_median_hz > 105.0 && before.f0_median_hz < 145.0,
            "Demo male F0 expected ~122Hz, got {}",
            before.f0_median_hz
        );

        let params = ModulatorParams {
            pitch_semitones: 9.0, // ~122 * 2^(9/12) ≈ 205 Hz (female zone!)
            formant_shift: 1.18,
            breathiness: 0.18,
            chest_cut_db: 4.0,
            presence_db: 2.5,
            air_db: 2.0,
            deesser: 0.35,
            compression: 0.30,
            dry_wet: 1.0,
            output_gain_db: 0.5,
        };
        let mut modulator = VoiceEngine::new(demo.sample_rate, params, false);
        let out = modulator.process_offline(&demo.samples);
        assert_eq!(out.len(), demo.samples.len());
        assert!(out.iter().all(|s| s.is_finite()));

        let after = analyze_audio(&out, demo.sample_rate);
        assert!(
            after.f0_median_hz > 180.0 && after.f0_median_hz < 250.0,
            "Feminized F0 expected ~205Hz, got {}",
            after.f0_median_hz
        );
        assert!(
            after.feminine_score > before.feminine_score + 25.0,
            "Feminine acoustic score should rise markedly: before={}, after={}",
            before.feminine_score,
            after.feminine_score
        );
    }

    #[test]
    fn test_wav_encode_decode_roundtrip() {
        let demo = generate_demo_voice(24000, 130.0, 0.6);
        let bytes = wav::encode_wav_pcm16(&demo);
        let decoded = wav::decode_wav_bytes(&bytes).expect("decode wav");
        assert_eq!(decoded.sample_rate, 24000);
        assert_eq!(decoded.samples.len(), demo.samples.len());
    }

    #[test]
    fn test_streaming_chunk_continuity() {
        let demo = generate_demo_voice(48000, 125.0, 1.0);
        let mut modulator = VoiceEngine::new(48000, ModulatorParams::default(), true);
        let mut streamed = Vec::new();
        for chunk in demo.samples.chunks(512) {
            streamed.extend(modulator.process_chunk(chunk));
        }
        assert!(streamed.len() > 40000);
        assert!(streamed.iter().all(|s| s.is_finite() && s.abs() <= 1.0));
    }
}
