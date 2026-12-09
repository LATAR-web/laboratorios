//! Pure-Rust Radix-2 Cooley-Tukey FFT/IFFT and windowing primitives.

use std::f64::consts::PI;

#[derive(Clone, Copy, Debug, Default)]
pub struct Complex {
    pub re: f64,
    pub im: f64,
}

impl Complex {
    #[inline]
    pub fn new(re: f64, im: f64) -> Self {
        Self { re, im }
    }

    #[inline]
    pub fn mag(self) -> f64 {
        (self.re * self.re + self.im * self.im).sqrt()
    }

    #[inline]
    pub fn phase(self) -> f64 {
        self.im.atan2(self.re)
    }

    #[inline]
    pub fn from_polar(mag: f64, phase: f64) -> Self {
        Self {
            re: mag * phase.cos(),
            im: mag * phase.sin(),
        }
    }
}

/// In-place radix-2 Cooley-Tukey FFT. `buf.len()` must be a power of two.
pub fn fft_in_place(buf: &mut [Complex], inverse: bool) {
    let n = buf.len();
    assert!(n.is_power_of_two(), "FFT length must be power of two");
    if n <= 1 {
        return;
    }

    // Bit-reversal permutation
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            buf.swap(i, j);
        }
    }

    let sign = if inverse { 1.0 } else { -1.0 };
    let mut len = 2usize;
    while len <= n {
        let half = len >> 1;
        let angle = sign * 2.0 * PI / (len as f64);
        let wlen_re = angle.cos();
        let wlen_im = angle.sin();

        let mut i = 0usize;
        while i < n {
            let mut w_re = 1.0;
            let mut w_im = 0.0;
            for k in 0..half {
                let u = buf[i + k];
                let v_raw = buf[i + k + half];
                let v_re = v_raw.re * w_re - v_raw.im * w_im;
                let v_im = v_raw.re * w_im + v_raw.im * w_re;

                buf[i + k] = Complex::new(u.re + v_re, u.im + v_im);
                buf[i + k + half] = Complex::new(u.re - v_re, u.im - v_im);

                let next_w_re = w_re * wlen_re - w_im * wlen_im;
                w_im = w_re * wlen_im + w_im * wlen_re;
                w_re = next_w_re;
            }
            i += len;
        }
        len <<= 1;
    }

    if inverse {
        let inv_n = 1.0 / (n as f64);
        for c in buf.iter_mut() {
            c.re *= inv_n;
            c.im *= inv_n;
        }
    }
}

pub fn hann_window(n: usize) -> Vec<f64> {
    (0..n)
        .map(|i| 0.5 * (1.0 - (2.0 * PI * (i as f64) / (n as f64)).cos()))
        .collect()
}

pub fn wrap_phase(mut phase: f64) -> f64 {
    let two_pi = 2.0 * PI;
    phase = (phase + PI).rem_euclid(two_pi) - PI;
    phase
}
