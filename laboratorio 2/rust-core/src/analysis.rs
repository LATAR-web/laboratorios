//! Acoustic voice telemetry & feminization analyzer:
//! - YIN fundamental frequency (F0) pitch tracking
//! - Cepstral spectral envelope formant peak detection (F1, F2, F3)
//! - Spectral centroid, RMS/peak dBFS, voicing ratio, HNR/breathiness proxy
//! - Feminine acoustic zone assessment (Male / Androgynous / Female ranges)

use std::f64::consts::PI;

use crate::fft::{fft_in_place, hann_window, Complex};

#[derive(Clone, Debug)]
pub struct AcousticReport {
    pub sample_rate: u32,
    pub duration_sec: f64,
    pub rms_db: f64,
    pub peak_db: f64,
    pub voiced_ratio: f64,
    pub f0_median_hz: f64,
    pub f0_mean_hz: f64,
    pub f0_min_hz: f64,
    pub f0_max_hz: f64,
    pub f1_hz: f64,
    pub f2_hz: f64,
    pub f3_hz: f64,
    pub spectral_centroid_hz: f64,
    pub brightness_ratio: f64,
    pub voice_zone: String,
    pub feminine_score: f64,
    pub pitch_contour: Vec<f64>,
    pub spectrum_db: Vec<f64>,
    pub spectrum_freqs_hz: Vec<f64>,
    pub waveform_peaks: Vec<f64>,
}

/// YIN pitch estimator for a single mono frame.
fn yin_pitch_hz(frame: &[f32], sample_rate: u32, min_hz: f64, max_hz: f64) -> Option<f64> {
    let n = frame.len();
    let min_tau = ((sample_rate as f64) / max_hz).floor() as usize;
    let max_tau = (((sample_rate as f64) / min_hz).ceil() as usize).min(n / 2 - 1);
    if min_tau < 2 || max_tau <= min_tau {
        return None;
    }

    // Check frame energy (ignore silence)
    let energy: f64 = frame.iter().map(|&s| (s as f64) * (s as f64)).sum::<f64>() / (n as f64);
    if energy < 1e-5 {
        return None;
    }

    let half = n / 2;
    let mut diff = vec![0.0f64; max_tau + 1];
    for tau in 1..=max_tau {
        let mut sum = 0.0;
        for i in 0..half {
            let d = (frame[i] as f64) - (frame[i + tau] as f64);
            sum += d * d;
        }
        diff[tau] = sum;
    }

    // Cumulative mean normalized difference function (CMNDF)
    let mut cmndf = vec![1.0f64; max_tau + 1];
    let mut running_sum = 0.0;
    for tau in 1..=max_tau {
        running_sum += diff[tau];
        cmndf[tau] = if running_sum > 1e-12 {
            diff[tau] * (tau as f64) / running_sum
        } else {
            1.0
        };
    }

    // Absolute threshold search
    let threshold = 0.16;
    let mut best_tau: Option<usize> = None;
    let mut tau = min_tau;
    while tau <= max_tau {
        if cmndf[tau] < threshold {
            while tau + 1 <= max_tau && cmndf[tau + 1] < cmndf[tau] {
                tau += 1;
            }
            best_tau = Some(tau);
            break;
        }
        tau += 1;
    }

    // Fallback to global minimum if clearly periodic
    if best_tau.is_none() {
        let mut min_val = 0.30;
        for t in min_tau..=max_tau {
            if cmndf[t] < min_val {
                min_val = cmndf[t];
                best_tau = Some(t);
            }
        }
    }

    let t = best_tau?;
    // Parabolic interpolation around best_tau
    let refined_tau = if t > min_tau && t < max_tau {
        let y0 = cmndf[t - 1];
        let y1 = cmndf[t];
        let y2 = cmndf[t + 1];
        let denom = 2.0 * (2.0 * y1 - y2 - y0);
        if denom.abs() > 1e-12 {
            (t as f64) + (y0 - y2) / denom
        } else {
            t as f64
        }
    } else {
        t as f64
    };

    if refined_tau <= 1.0 {
        return None;
    }
    Some((sample_rate as f64) / refined_tau)
}

fn median(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mid = sorted.len() / 2;
    if sorted.len() % 2 == 1 {
        sorted[mid]
    } else {
        0.5 * (sorted[mid - 1] + sorted[mid])
    }
}

/// Estimate smoothed spectral envelope and pick acoustic formant peaks F1, F2, F3.
fn estimate_formants_and_spectrum(
    samples: &[f32],
    sample_rate: u32,
) -> (f64, f64, f64, f64, f64, Vec<f64>, Vec<f64>) {
    let fft_size = 2048usize;
    let half = fft_size / 2;
    let hop = fft_size / 2;
    let window = hann_window(fft_size);
    let freq_per_bin = (sample_rate as f64) / (fft_size as f64);

    let mut avg_power = vec![0.0f64; half + 1];
    let mut active_frames = 0usize;
    let mut buf = vec![Complex::default(); fft_size];

    let mut pos = 0usize;
    while pos + fft_size <= samples.len() {
        let slice = &samples[pos..pos + fft_size];
        let energy: f64 = slice.iter().map(|&s| (s as f64) * (s as f64)).sum::<f64>() / (fft_size as f64);
        if energy > 2e-5 {
            for i in 0..fft_size {
                // Pre-emphasis (+6 dB/oct) helps highlight higher vocal formants F2/F3
                let prev = if i > 0 { slice[i - 1] as f64 } else { 0.0 };
                let pre = (slice[i] as f64) - 0.92 * prev;
                buf[i] = Complex::new(pre * window[i], 0.0);
            }
            fft_in_place(&mut buf, false);
            for k in 0..=half {
                let m = buf[k].mag();
                avg_power[k] += m * m;
            }
            active_frames += 1;
        }
        pos += hop;
    }

    if active_frames == 0 {
        return (0.0, 0.0, 0.0, 0.0, 0.0, vec![-90.0; 64], (0..64).map(|i| (i as f64) * 125.0).collect());
    }

    let mut avg_mag = vec![0.0f64; half + 1];
    for k in 0..=half {
        avg_mag[k] = (avg_power[k] / (active_frames as f64)).sqrt();
    }

    // Spectral centroid & brightness (> 2.5 kHz / total)
    let mut num = 0.0;
    let mut den = 0.0;
    let mut high_e = 0.0;
    let mut total_e = 0.0;
    for k in 1..=half {
        let f = (k as f64) * freq_per_bin;
        let m = avg_mag[k];
        num += f * m;
        den += m;
        let p = m * m;
        total_e += p;
        if f >= 2500.0 && f <= 9000.0 {
            high_e += p;
        }
    }
    let centroid = if den > 1e-12 { num / den } else { 0.0 };
    let brightness = if total_e > 1e-12 { high_e / total_e } else { 0.0 };

    // Real-cepstrum smoothed envelope to pick formant peaks F1, F2, F3
    let mut ceps = vec![Complex::default(); fft_size];
    for k in 0..=half {
        ceps[k] = Complex::new((avg_mag[k].max(1e-6)).ln(), 0.0);
    }
    for k in 1..half {
        ceps[fft_size - k] = ceps[k];
    }
    fft_in_place(&mut ceps, true);

    let lifter = ((sample_rate as f64 / 1350.0).round() as usize).clamp(14, 38);
    for q in 0..=half {
        let w = if q <= lifter {
            0.5 * (1.0 + (PI * (q as f64) / (lifter as f64)).cos())
        } else {
            0.0
        };
        ceps[q].re *= w;
        ceps[q].im = 0.0;
        if q > 0 && q < half {
            ceps[fft_size - q].re *= w;
            ceps[fft_size - q].im = 0.0;
        }
    }
    fft_in_place(&mut ceps, false);

    let env_db: Vec<f64> = (0..=half).map(|k| ceps[k].re * 8.685889638).collect();

    // Find prominent spectral peaks inside canonical vocal formant bands
    let find_peak_in = |lo_hz: f64, hi_hz: f64| -> f64 {
        let k_lo = ((lo_hz / freq_per_bin).floor() as usize).clamp(2, half - 2);
        let k_hi = ((hi_hz / freq_per_bin).ceil() as usize).clamp(k_lo + 1, half - 1);
        let mut best_k = k_lo;
        let mut best_v = f64::NEG_INFINITY;
        // Prefer local maxima first
        let mut found_local = false;
        for k in k_lo..=k_hi {
            if env_db[k] >= env_db[k - 1] && env_db[k] >= env_db[k + 1] && env_db[k] > best_v {
                best_v = env_db[k];
                best_k = k;
                found_local = true;
            }
        }
        if !found_local {
            for k in k_lo..=k_hi {
                if env_db[k] > best_v {
                    best_v = env_db[k];
                    best_k = k;
                }
            }
        }
        (best_k as f64) * freq_per_bin
    };

    let f1 = find_peak_in(260.0, 980.0);
    let f2 = find_peak_in((f1 + 280.0).max(900.0), 2650.0);
    let f3 = find_peak_in((f2 + 350.0).max(2200.0), 3900.0);

    // Build 64-bin spectrum preview from 60 Hz to 8000 Hz (log-spaced)
    let num_bins = 64usize;
    let f_min = 60.0f64;
    let f_max = (sample_rate as f64 * 0.45).min(8000.0);
    let mut spec_freqs = Vec::with_capacity(num_bins);
    let mut spec_db = Vec::with_capacity(num_bins);
    let max_mag = avg_mag.iter().copied().fold(1e-6f64, f64::max);

    for i in 0..num_bins {
        let frac = (i as f64) / ((num_bins - 1) as f64);
        let f = f_min * (f_max / f_min).powf(frac);
        spec_freqs.push((f * 10.0).round() / 10.0);
        let idx = ((f / freq_per_bin).round() as usize).clamp(1, half);
        let norm = (avg_mag[idx] / max_mag).max(1e-5);
        let db = (20.0 * norm.log10()).clamp(-72.0, 0.0);
        spec_db.push((db * 10.0).round() / 10.0);
    }

    (f1, f2, f3, centroid, brightness, spec_db, spec_freqs)
}

pub fn analyze_audio(samples: &[f32], sample_rate: u32) -> AcousticReport {
    let duration_sec = if sample_rate > 0 {
        (samples.len() as f64) / (sample_rate as f64)
    } else {
        0.0
    };

    let mut sum_sq = 0.0f64;
    let mut peak = 0.0f64;
    for &s in samples {
        let v = s as f64;
        sum_sq += v * v;
        if v.abs() > peak {
            peak = v.abs();
        }
    }
    let rms = if !samples.is_empty() {
        (sum_sq / (samples.len() as f64)).sqrt()
    } else {
        0.0
    };
    let rms_db = 20.0 * rms.max(1e-6).log10();
    let peak_db = 20.0 * peak.max(1e-6).log10();

    // Pitch tracking with ~40ms window, ~20ms hop
    let win_len = ((sample_rate as f64 * 0.042).round() as usize).clamp(512, 4096);
    let hop_len = (win_len / 2).max(256);

    let mut f0_frames = Vec::new();
    let mut contour_raw = Vec::new();
    let mut total_frames = 0usize;

    let mut pos = 0usize;
    while pos + win_len <= samples.len() {
        total_frames += 1;
        if let Some(hz) = yin_pitch_hz(&samples[pos..pos + win_len], sample_rate, 65.0, 460.0) {
            f0_frames.push(hz);
            contour_raw.push(hz);
        } else {
            contour_raw.push(0.0);
        }
        pos += hop_len;
    }

    let voiced_ratio = if total_frames > 0 {
        (f0_frames.len() as f64) / (total_frames as f64)
    } else {
        0.0
    };

    // Trim extreme pitch outliers (5th..95th percentile) for robust stats
    let (f0_median_hz, f0_mean_hz, f0_min_hz, f0_max_hz) = if !f0_frames.is_empty() {
        let mut sorted = f0_frames.clone();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let lo_i = (sorted.len() as f64 * 0.05) as usize;
        let hi_i = ((sorted.len() as f64 * 0.95) as usize).max(lo_i + 1).min(sorted.len());
        let trimmed = &sorted[lo_i..hi_i];
        let med = median(trimmed);
        let mean = trimmed.iter().sum::<f64>() / (trimmed.len() as f64);
        let min_v = trimmed.first().copied().unwrap_or(0.0);
        let max_v = trimmed.last().copied().unwrap_or(0.0);
        (med, mean, min_v, max_v)
    } else {
        (0.0, 0.0, 0.0, 0.0)
    };

    // Downsample pitch contour to <= 80 points for UI chart
    let target_pts = 80usize;
    let pitch_contour = if contour_raw.len() <= target_pts {
        contour_raw.into_iter().map(|v| (v * 10.0).round() / 10.0).collect()
    } else {
        let mut out = Vec::with_capacity(target_pts);
        for i in 0..target_pts {
            let start = i * contour_raw.len() / target_pts;
            let end = ((i + 1) * contour_raw.len() / target_pts).max(start + 1);
            let voiced: Vec<f64> = contour_raw[start..end]
                .iter()
                .copied()
                .filter(|&x| x > 0.0)
                .collect();
            let v = if voiced.is_empty() { 0.0 } else { median(&voiced) };
            out.push((v * 10.0).round() / 10.0);
        }
        out
    };

    // Downsample waveform envelope to 120 bars
    let wave_bars = 120usize;
    let mut waveform_peaks = Vec::with_capacity(wave_bars);
    if !samples.is_empty() {
        for i in 0..wave_bars {
            let s0 = i * samples.len() / wave_bars;
            let s1 = ((i + 1) * samples.len() / wave_bars).max(s0 + 1).min(samples.len());
            let mut pk = 0.0f64;
            for &x in &samples[s0..s1] {
                let a = (x as f64).abs();
                if a > pk {
                    pk = a;
                }
            }
            waveform_peaks.push((pk * 1000.0).round() / 1000.0);
        }
    }

    let (f1_hz, f2_hz, f3_hz, spectral_centroid_hz, brightness_ratio, spectrum_db, spectrum_freqs_hz) =
        estimate_formants_and_spectrum(samples, sample_rate);

    // Acoustic zone & feminine alignment score (combining F0 + Formant vocal tract resonance)
    // Typical acoustic ranges:
    //   Male F0: 85–160 Hz, Androgynous: 160–185 Hz, Female: 185–265 Hz (Soprano up to 310 Hz)
    //   Female formant average (F1+F2+F3)/3 tends to be ~15-20% higher than male (~1550-1950 Hz)
    let f0_score = if f0_median_hz <= 0.0 {
        0.0
    } else if f0_median_hz < 185.0 {
        ((f0_median_hz - 105.0) / 80.0).clamp(0.0, 1.0) * 60.0
    } else if f0_median_hz <= 275.0 {
        60.0 + ((f0_median_hz - 185.0) / 65.0).clamp(0.0, 1.0) * 40.0
    } else {
        (100.0 - (f0_median_hz - 275.0) * 0.4).clamp(45.0, 100.0)
    };

    let formant_mean = (f1_hz + f2_hz + f3_hz) / 3.0;
    let formant_score = ((formant_mean - 1320.0) / 560.0).clamp(0.0, 1.0) * 100.0;
    let feminine_score = if f0_median_hz <= 0.0 {
        0.0
    } else {
        (0.62 * f0_score + 0.38 * formant_score).clamp(0.0, 100.0)
    };

    let voice_zone = if f0_median_hz <= 1.0 {
        "Sin voz detectada".to_string()
    } else if f0_median_hz < 155.0 {
        "Registro Grave / Masculino".to_string()
    } else if f0_median_hz < 185.0 {
        "Zona Andrógina / Transición".to_string()
    } else if f0_median_hz < 225.0 {
        "Registro Femenino Contralto / Medio".to_string()
    } else if f0_median_hz <= 290.0 {
        "Registro Femenino Soprano / Claro".to_string()
    } else {
        "Registro Agudo / Juvenil".to_string()
    };

    AcousticReport {
        sample_rate,
        duration_sec: (duration_sec * 1000.0).round() / 1000.0,
        rms_db: (rms_db * 10.0).round() / 10.0,
        peak_db: (peak_db * 10.0).round() / 10.0,
        voiced_ratio: (voiced_ratio * 1000.0).round() / 1000.0,
        f0_median_hz: (f0_median_hz * 10.0).round() / 10.0,
        f0_mean_hz: (f0_mean_hz * 10.0).round() / 10.0,
        f0_min_hz: (f0_min_hz * 10.0).round() / 10.0,
        f0_max_hz: (f0_max_hz * 10.0).round() / 10.0,
        f1_hz: f1_hz.round(),
        f2_hz: f2_hz.round(),
        f3_hz: f3_hz.round(),
        spectral_centroid_hz: spectral_centroid_hz.round(),
        brightness_ratio: (brightness_ratio * 1000.0).round() / 1000.0,
        voice_zone,
        feminine_score: (feminine_score * 10.0).round() / 10.0,
        pitch_contour,
        spectrum_db,
        spectrum_freqs_hz,
        waveform_peaks,
    }
}

/// Zero-dependency JSON serializer for AcousticReport.
pub fn report_to_json(r: &AcousticReport) -> String {
    fn arr_json(vals: &[f64]) -> String {
        let mut s = String::with_capacity(vals.len() * 7 + 2);
        s.push('[');
        for (i, v) in vals.iter().enumerate() {
            if i > 0 {
                s.push(',');
            }
            if v.is_finite() {
                s.push_str(&format!("{v}"));
            } else {
                s.push('0');
            }
        }
        s.push(']');
        s
    }

    format!(
        concat!(
            "{{",
            "\"sample_rate\":{},",
            "\"duration_sec\":{},",
            "\"rms_db\":{},",
            "\"peak_db\":{},",
            "\"voiced_ratio\":{},",
            "\"f0_median_hz\":{},",
            "\"f0_mean_hz\":{},",
            "\"f0_min_hz\":{},",
            "\"f0_max_hz\":{},",
            "\"f1_hz\":{},",
            "\"f2_hz\":{},",
            "\"f3_hz\":{},",
            "\"spectral_centroid_hz\":{},",
            "\"brightness_ratio\":{},",
            "\"voice_zone\":\"{}\",",
            "\"feminine_score\":{},",
            "\"pitch_contour\":{},",
            "\"spectrum_db\":{},",
            "\"spectrum_freqs_hz\":{},",
            "\"waveform_peaks\":{}",
            "}}"
        ),
        r.sample_rate,
        r.duration_sec,
        r.rms_db,
        r.peak_db,
        r.voiced_ratio,
        r.f0_median_hz,
        r.f0_mean_hz,
        r.f0_min_hz,
        r.f0_max_hz,
        r.f1_hz,
        r.f2_hz,
        r.f3_hz,
        r.spectral_centroid_hz,
        r.brightness_ratio,
        r.voice_zone.replace('"', "\\\""),
        r.feminine_score,
        arr_json(&r.pitch_contour),
        arr_json(&r.spectrum_db),
        arr_json(&r.spectrum_freqs_hz),
        arr_json(&r.waveform_peaks),
    )
}
