//! Realistic formant-synthesized calibration voice generator (Klatt-inspired).
//! Produces a natural-sounding male-register harmonic vocal phrase (/a/-/e/-/i/-/o/-/a/)
//! with realistic prosody (~118–138 Hz F0) and male vocal tract formants (F1/F2/F3)
//! so users and tests can immediately benchmark and audition the female voice modulator.

use std::f64::consts::PI;

use crate::wav::AudioBuffer;

struct Resonator {
    a1: f64,
    a2: f64,
    b0: f64,
    y1: f64,
    y2: f64,
}

impl Resonator {
    fn new(sr: f64, freq: f64, bw: f64) -> Self {
        let mut r = Self {
            a1: 0.0,
            a2: 0.0,
            b0: 1.0,
            y1: 0.0,
            y2: 0.0,
        };
        r.set(sr, freq, bw);
        r
    }

    fn set(&mut self, sr: f64, freq: f64, bw: f64) {
        let r = (-PI * bw / sr).exp();
        let w = 2.0 * PI * freq / sr;
        self.a1 = -2.0 * r * w.cos();
        self.a2 = r * r;
        self.b0 = 1.0 - self.a1.abs().min(0.0) + self.a2; // normalized below
        // Unity DC/peak normalization
        self.b0 = (1.0 - r) * (1.0 - 2.0 * r * w.cos() + r * r).sqrt() * 0.5;
    }

    #[inline]
    fn process(&mut self, x: f64) -> f64 {
        let y = self.b0 * x - self.a1 * self.y1 - self.a2 * self.y2;
        self.y2 = self.y1;
        self.y1 = y;
        y
    }
}

/// Generate a 3.2-second male-register vowel calibration phrase at `sample_rate`.
pub fn generate_demo_voice(sample_rate: u32, base_f0_hz: f64, duration_sec: f64) -> AudioBuffer {
    let sr = sample_rate as f64;
    let total = (sr * duration_sec.clamp(0.5, 10.0)).round() as usize;
    let mut samples = Vec::with_capacity(total);

    // Spanish vowel targets (Male vocal tract formants F1, F2, F3 in Hz)
    // /a/, /e/, /i/, /o/, /a/
    let vowels: [(f64, f64, f64); 5] = [
        (730.0, 1090.0, 2440.0), // /a/
        (530.0, 1840.0, 2480.0), // /e/
        (290.0, 2240.0, 2950.0), // /i/
        (510.0, 880.0, 2420.0),  // /o/
        (680.0, 1180.0, 2460.0), // /a/
    ];

    let mut r1 = Resonator::new(sr, 730.0, 80.0);
    let mut r2 = Resonator::new(sr, 1090.0, 110.0);
    let mut r3 = Resonator::new(sr, 2440.0, 160.0);

    let mut phase = 0.0f64;
    let mut prev_glottal = 0.0f64;

    for i in 0..total {
        let t = (i as f64) / sr;
        let progress = (i as f64) / (total as f64);

        // Syllabic amplitude envelope (5 smooth syllables with slight breath pauses)
        let syl_pos = progress * 5.0;
        let syl_idx = (syl_pos.floor() as usize).min(4);
        let syl_frac = syl_pos - (syl_idx as f64);
        let amp_env = if syl_frac < 0.08 {
            syl_frac / 0.08
        } else if syl_frac > 0.86 {
            ((1.0 - syl_frac) / 0.14).max(0.0)
        } else {
            1.0
        };
        let smooth_env = amp_env * amp_env * (3.0 - 2.0 * amp_env);

        // Smooth formant transition between syllables
        let (f1, f2, f3) = vowels[syl_idx];
        if i % 64 == 0 {
            r1.set(sr, f1, 75.0);
            r2.set(sr, f2, 105.0);
            r3.set(sr, f3, 155.0);
        }

        // Natural speech prosody: gentle intonation arch + subtle 5.2 Hz vibrato
        let arch = 1.0 + 0.08 * (PI * progress).sin() - 0.06 * progress;
        let vibrato = 1.0 + 0.008 * (2.0 * PI * 5.2 * t).sin();
        let f0 = (base_f0_hz * arch * vibrato).clamp(70.0, 320.0);

        phase += f0 / sr;
        if phase >= 1.0 {
            phase -= 1.0;
        }

        // Rosenberg-like asymmetric glottal pulse (rich vocal harmonics)
        let open_q = 0.62;
        let glottal = if phase < open_q {
            let x = phase / open_q;
            0.5 * (1.0 - (PI * x).cos()) * (1.0 - 0.35 * x)
        } else {
            0.0
        };
        // Lip radiation derivative (+6 dB/oct)
        let exc = (glottal - prev_glottal) * 18.0;
        prev_glottal = glottal;

        // Parallel + cascade vocal tract blend
        let c1 = r1.process(exc);
        let c2 = r2.process(c1 * 1.4 + exc * 0.45);
        let c3 = r3.process(c2 * 1.2 + exc * 0.25);
        let raw = (c1 * 0.55 + c2 * 0.42 + c3 * 0.30) * smooth_env;

        samples.push((raw * 0.72).clamp(-0.95, 0.95) as f32);
    }

    // Peak normalize to -3 dBFS (~0.70)
    let max_pk = samples.iter().fold(1e-6f32, |m, &x| m.max(x.abs()));
    let scale = 0.70 / max_pk;
    for s in samples.iter_mut() {
        *s *= scale;
    }

    AudioBuffer {
        sample_rate,
        samples,
    }
}
