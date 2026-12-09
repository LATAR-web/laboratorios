//! Minimal zero-dependency WAV reader and writer (PCM 16/24-bit & IEEE float 32-bit).

use std::fs::File;
use std::io::{self, Read, Write};
use std::path::Path;

#[derive(Clone, Debug)]
pub struct AudioBuffer {
    pub sample_rate: u32,
    pub samples: Vec<f32>,
}

pub fn read_wav<P: AsRef<Path>>(path: P) -> Result<AudioBuffer, String> {
    let mut file = File::open(path).map_err(|e| format!("No se pudo abrir WAV: {e}"))?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)
        .map_err(|e| format!("Error leyendo WAV: {e}"))?;
    decode_wav_bytes(&bytes)
}

pub fn decode_wav_bytes(bytes: &[u8]) -> Result<AudioBuffer, String> {
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("Archivo WAV inválido (encabezado RIFF/WAVE ausente)".to_string());
    }

    let mut pos = 12usize;
    let mut audio_format: u16 = 0;
    let mut num_channels: u16 = 0;
    let mut sample_rate: u32 = 0;
    let mut bits_per_sample: u16 = 0;
    let mut data_slice: Option<&[u8]> = None;

    while pos + 8 <= bytes.len() {
        let chunk_id = &bytes[pos..pos + 4];
        let chunk_size = u32::from_le_bytes([
            bytes[pos + 4],
            bytes[pos + 5],
            bytes[pos + 6],
            bytes[pos + 7],
        ]) as usize;
        pos += 8;

        let end = pos.saturating_add(chunk_size).min(bytes.len());
        let payload = &bytes[pos..end];

        if chunk_id == b"fmt " && payload.len() >= 16 {
            audio_format = u16::from_le_bytes([payload[0], payload[1]]);
            num_channels = u16::from_le_bytes([payload[2], payload[3]]);
            sample_rate = u32::from_le_bytes([payload[4], payload[5], payload[6], payload[7]]);
            bits_per_sample = u16::from_le_bytes([payload[14], payload[15]]);
            // Handle WAVE_FORMAT_EXTENSIBLE (0xFFFE)
            if audio_format == 0xFFFE && payload.len() >= 26 {
                audio_format = u16::from_le_bytes([payload[24], payload[25]]);
            }
        } else if chunk_id == b"data" {
            data_slice = Some(payload);
        }

        // Chunks are word-aligned
        pos = end + (chunk_size & 1);
    }

    let data = data_slice.ok_or_else(|| "Chunk 'data' no encontrado en el WAV".to_string())?;
    if num_channels == 0 || sample_rate == 0 {
        return Err("Metadatos WAV inválidos (canales o frecuencia = 0)".to_string());
    }

    let ch = num_channels as usize;
    let mut mono = Vec::new();

    match (audio_format, bits_per_sample) {
        (1, 16) => {
            let frame_bytes = ch * 2;
            let num_frames = data.len() / frame_bytes;
            mono.reserve(num_frames);
            for f in 0..num_frames {
                let mut acc = 0.0f32;
                for c in 0..ch {
                    let off = f * frame_bytes + c * 2;
                    let s = i16::from_le_bytes([data[off], data[off + 1]]);
                    acc += (s as f32) / 32768.0;
                }
                mono.push(acc / (ch as f32));
            }
        }
        (1, 24) => {
            let frame_bytes = ch * 3;
            let num_frames = data.len() / frame_bytes;
            mono.reserve(num_frames);
            for f in 0..num_frames {
                let mut acc = 0.0f32;
                for c in 0..ch {
                    let off = f * frame_bytes + c * 3;
                    let b0 = data[off] as i32;
                    let b1 = (data[off + 1] as i32) << 8;
                    let b2 = ((data[off + 2] as i8) as i32) << 16;
                    let val = b0 | b1 | b2;
                    acc += (val as f32) / 8388608.0;
                }
                mono.push(acc / (ch as f32));
            }
        }
        (1, 32) => {
            let frame_bytes = ch * 4;
            let num_frames = data.len() / frame_bytes;
            mono.reserve(num_frames);
            for f in 0..num_frames {
                let mut acc = 0.0f32;
                for c in 0..ch {
                    let off = f * frame_bytes + c * 4;
                    let val = i32::from_le_bytes([data[off], data[off + 1], data[off + 2], data[off + 3]]);
                    acc += (val as f32) / 2147483648.0;
                }
                mono.push(acc / (ch as f32));
            }
        }
        (3, 32) => {
            let frame_bytes = ch * 4;
            let num_frames = data.len() / frame_bytes;
            mono.reserve(num_frames);
            for f in 0..num_frames {
                let mut acc = 0.0f32;
                for c in 0..ch {
                    let off = f * frame_bytes + c * 4;
                    let val = f32::from_le_bytes([data[off], data[off + 1], data[off + 2], data[off + 3]]);
                    acc += val;
                }
                mono.push(acc / (ch as f32));
            }
        }
        (1, 8) => {
            let frame_bytes = ch;
            let num_frames = data.len() / frame_bytes;
            mono.reserve(num_frames);
            for f in 0..num_frames {
                let mut acc = 0.0f32;
                for c in 0..ch {
                    let val = data[f * frame_bytes + c];
                    acc += ((val as f32) - 128.0) / 128.0;
                }
                mono.push(acc / (ch as f32));
            }
        }
        _ => {
            return Err(format!(
                "Formato WAV no soportado directamente: format={audio_format}, bits={bits_per_sample}"
            ));
        }
    }

    Ok(AudioBuffer {
        sample_rate,
        samples: mono,
    })
}

pub fn write_wav<P: AsRef<Path>>(path: P, buf: &AudioBuffer) -> io::Result<()> {
    let mut file = File::create(path)?;
    let bytes = encode_wav_pcm16(buf);
    file.write_all(&bytes)
}

pub fn encode_wav_pcm16(buf: &AudioBuffer) -> Vec<u8> {
    let num_samples = buf.samples.len();
    let data_bytes = (num_samples * 2) as u32;
    let riff_size = 36u32.saturating_add(data_bytes);
    let byte_rate = buf.sample_rate * 2;
    let block_align: u16 = 2;

    let mut out = Vec::with_capacity(44 + num_samples * 2);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_size.to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // Mono
    out.extend_from_slice(&buf.sample_rate.to_le_bytes());
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&block_align.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());

    for &s in &buf.samples {
        let clamped = s.clamp(-1.0, 1.0);
        let q = (clamped * 32767.0).round() as i16;
        out.extend_from_slice(&q.to_le_bytes());
    }
    out
}
