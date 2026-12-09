//! Audio EQ biquads, vocal breathiness generator, de-esser, and soft-knee compressor/limiter.

use std::f64::consts::PI;

#[derive(Clone, Debug)]
pub struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl Biquad {
    pub fn bypass() -> Self {
        Self {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    pub fn high_pass(sample_rate: f64, freq: f64, q: f64) -> Self {
        let f = freq.clamp(20.0, sample_rate * 0.45);
        let w0 = 2.0 * PI * f / sample_rate;
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q.max(0.1));
        let a0 = 1.0 + alpha;
        Self {
            b0: ((1.0 + cos_w0) * 0.5) / a0,
            b1: (-(1.0 + cos_w0)) / a0,
            b2: ((1.0 + cos_w0) * 0.5) / a0,
            a1: (-2.0 * cos_w0) / a0,
            a2: (1.0 - alpha) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    pub fn band_pass(sample_rate: f64, freq: f64, q: f64) -> Self {
        let f = freq.clamp(40.0, sample_rate * 0.45);
        let w0 = 2.0 * PI * f / sample_rate;
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q.max(0.1));
        let a0 = 1.0 + alpha;
        Self {
            b0: alpha / a0,
            b1: 0.0,
            b2: -alpha / a0,
            a1: (-2.0 * cos_w0) / a0,
            a2: (1.0 - alpha) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    pub fn peaking(sample_rate: f64, freq: f64, q: f64, gain_db: f64) -> Self {
        if gain_db.abs() < 0.01 {
            return Self::bypass();
        }
        let f = freq.clamp(30.0, sample_rate * 0.45);
        let a = 10.0f64.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * f / sample_rate;
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q.max(0.1));
        let a0 = 1.0 + alpha / a;
        Self {
            b0: (1.0 + alpha * a) / a0,
            b1: (-2.0 * cos_w0) / a0,
            b2: (1.0 - alpha * a) / a0,
            a1: (-2.0 * cos_w0) / a0,
            a2: (1.0 - alpha / a) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    pub fn high_shelf(sample_rate: f64, freq: f64, slope: f64, gain_db: f64) -> Self {
        if gain_db.abs() < 0.01 {
            return Self::bypass();
        }
        let f = freq.clamp(500.0, sample_rate * 0.45);
        let a = 10.0f64.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * f / sample_rate;
        let cos_w0 = w0.cos();
        let sin_w0 = w0.sin();
        let alpha = sin_w0 / 2.0 * ((a + 1.0 / a) * (1.0 / slope.max(0.1) - 1.0) + 2.0).max(0.01).sqrt();
        let two_sqrt_a_alpha = 2.0 * a.sqrt() * alpha;

        let a0 = (a + 1.0) - (a - 1.0) * cos_w0 + two_sqrt_a_alpha;
        Self {
            b0: (a * ((a + 1.0) + (a - 1.0) * cos_w0 + two_sqrt_a_alpha)) / a0,
            b1: (-2.0 * a * ((a - 1.0) + (a + 1.0) * cos_w0)) / a0,
            b2: (a * ((a + 1.0) + (a - 1.0) * cos_w0 - two_sqrt_a_alpha)) / a0,
            a1: (2.0 * ((a - 1.0) - (a + 1.0) * cos_w0)) / a0,
            a2: ((a + 1.0) - (a - 1.0) * cos_w0 - two_sqrt_a_alpha) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    pub fn update_coeffs(&mut self, other: &Biquad) {
        self.b0 = other.b0;
        self.b1 = other.b1;
        self.b2 = other.b2;
        self.a1 = other.a1;
        self.a2 = other.a2;
    }

    #[inline]
    pub fn process(&mut self, x: f64) -> f64 {
        // Direct Form II Transposed
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

/// Deterministic Xorshift64 PRNG for zero-dependency vocal aspiration noise.
#[derive(Clone, Debug)]
pub struct FastRng {
    state: u64,
}

impl FastRng {
    pub fn new(seed: u64) -> Self {
        Self {
            state: if seed == 0 { 0x9E3779B97F4A7C15 } else { seed },
        }
    }

    #[inline]
    pub fn next_f64_signed(&mut self) -> f64 {
        let mut x = self.state;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.state = x;
        let norm = (x >> 11) as f64 / ((1u64 << 53) as f64);
        norm * 2.0 - 1.0
    }
}

/// Vocal finishing chain: Rumble HPF, Chest Cut, Presence, Air Shelf, Breathiness, De-Esser, Compressor & Limiter.
#[derive(Clone, Debug)]
pub struct VocalFinishingChain {
    sample_rate: f64,
    hpf: Biquad,
    chest_eq: Biquad,
    presence_eq: Biquad,
    air_shelf: Biquad,
    breath_bp: Biquad,
    sibilance_bp: Biquad,
    rng: FastRng,
    voice_env: f64,
    sib_env: f64,
    comp_env: f64,
    breathiness: f64,
    deesser: f64,
    compression: f64,
    output_gain: f64,
}

impl VocalFinishingChain {
    pub fn new(
        sample_rate: u32,
        chest_cut_db: f64,
        presence_db: f64,
        air_db: f64,
        breathiness: f64,
        deesser: f64,
        compression: f64,
        output_gain_db: f64,
    ) -> Self {
        let sr = sample_rate as f64;
        Self {
            sample_rate: sr,
            hpf: Biquad::high_pass(sr, 70.0, 0.707),
            chest_eq: Biquad::peaking(sr, 210.0, 1.0, -chest_cut_db.abs()),
            presence_eq: Biquad::peaking(sr, 2800.0, 1.1, presence_db),
            air_shelf: Biquad::high_shelf(sr, 7500.0, 0.8, air_db),
            breath_bp: Biquad::band_pass(sr, 4400.0, 0.9),
            sibilance_bp: Biquad::band_pass(sr, 6800.0, 1.6),
            rng: FastRng::new(0xF0C5_FE11_A202_6001),
            voice_env: 0.0,
            sib_env: 0.0,
            comp_env: 0.0,
            breathiness: breathiness.clamp(0.0, 1.0),
            deesser: deesser.clamp(0.0, 1.0),
            compression: compression.clamp(0.0, 1.0),
            output_gain: 10.0f64.powf(output_gain_db.clamp(-18.0, 18.0) / 20.0),
        }
    }

    pub fn update_params(
        &mut self,
        chest_cut_db: f64,
        presence_db: f64,
        air_db: f64,
        breathiness: f64,
        deesser: f64,
        compression: f64,
        output_gain_db: f64,
    ) {
        let sr = self.sample_rate;
        self.chest_eq
            .update_coeffs(&Biquad::peaking(sr, 210.0, 1.0, -chest_cut_db.abs()));
        self.presence_eq
            .update_coeffs(&Biquad::peaking(sr, 2800.0, 1.1, presence_db));
        self.air_shelf
            .update_coeffs(&Biquad::high_shelf(sr, 7500.0, 0.8, air_db));
        self.breathiness = breathiness.clamp(0.0, 1.0);
        self.deesser = deesser.clamp(0.0, 1.0);
        self.compression = compression.clamp(0.0, 1.0);
        self.output_gain = 10.0f64.powf(output_gain_db.clamp(-18.0, 18.0) / 20.0);
    }

    #[inline]
    pub fn process_sample(&mut self, input: f64) -> f64 {
        let mut x = self.hpf.process(input);
        x = self.chest_eq.process(x);
        x = self.presence_eq.process(x);
        x = self.air_shelf.process(x);

        // Envelope follower for voice-gated glottal breathiness
        let abs_x = x.abs();
        let atk = (-1.0 / (0.008 * self.sample_rate)).exp();
        let rel = (-1.0 / (0.065 * self.sample_rate)).exp();
        if abs_x > self.voice_env {
            self.voice_env = atk * self.voice_env + (1.0 - atk) * abs_x;
        } else {
            self.voice_env = rel * self.voice_env + (1.0 - rel) * abs_x;
        }

        if self.breathiness > 0.001 && self.voice_env > 0.004 {
            let noise = self.rng.next_f64_signed();
            let air = self.breath_bp.process(noise);
            // Smoothly gated aspiration proportional to speech loudness
            let gate = ((self.voice_env - 0.004) / 0.04).clamp(0.0, 1.0);
            x += air * self.voice_env * gate * (0.28 * self.breathiness);
        }

        // Dynamic split-band De-Esser around 6.8 kHz
        let sib = self.sibilance_bp.process(x);
        let sib_abs = sib.abs();
        let s_atk = (-1.0 / (0.002 * self.sample_rate)).exp();
        let s_rel = (-1.0 / (0.040 * self.sample_rate)).exp();
        if sib_abs > self.sib_env {
            self.sib_env = s_atk * self.sib_env + (1.0 - s_atk) * sib_abs;
        } else {
            self.sib_env = s_rel * self.sib_env + (1.0 - s_rel) * sib_abs;
        }
        if self.deesser > 0.001 {
            let thresh = 0.045;
            if self.sib_env > thresh {
                let excess = (self.sib_env - thresh) / (self.sib_env + 1e-6);
                let atten = (excess * self.deesser * 0.82).clamp(0.0, 0.78);
                x -= sib * atten;
            }
        }

        // Soft-knee vocal compressor + make-up
        if self.compression > 0.001 {
            let level = x.abs();
            let c_atk = (-1.0 / (0.006 * self.sample_rate)).exp();
            let c_rel = (-1.0 / (0.110 * self.sample_rate)).exp();
            if level > self.comp_env {
                self.comp_env = c_atk * self.comp_env + (1.0 - c_atk) * level;
            } else {
                self.comp_env = c_rel * self.comp_env + (1.0 - c_rel) * level;
            }
            let env_db = 20.0 * (self.comp_env.max(1e-6)).log10();
            let thresh_db = -18.0 - 8.0 * self.compression;
            let ratio = 1.0 + 3.5 * self.compression;
            let gain_red_db = if env_db > thresh_db {
                (thresh_db + (env_db - thresh_db) / ratio) - env_db
            } else {
                0.0
            };
            let makeup_db = 3.2 * self.compression;
            let lin_gain = 10.0f64.powf((gain_red_db + makeup_db) / 20.0);
            x *= lin_gain;
        }

        x *= self.output_gain;

        // Soft saturation limiter at -0.3 dBFS
        let ceiling = 0.96;
        if x.abs() > ceiling {
            x = ceiling * (x / ceiling).tanh();
        }
        x
    }
}
