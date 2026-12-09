"""Bridge between FastAPI and the native Rust DSP binary (voxfemina-core)."""

from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import uuid
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from core.presets import clamp_params

LAB_ROOT = Path(__file__).resolve().parents[2]
RUST_RELEASE_BIN = LAB_ROOT / "rust-core" / "target" / "release" / "voxfemina-core"
RUST_DEBUG_BIN = LAB_ROOT / "rust-core" / "target" / "debug" / "voxfemina-core"
SESSIONS_DIR = LAB_ROOT / "backend" / "data" / "sessions"


def get_rust_binary() -> Path:
    if RUST_RELEASE_BIN.exists():
        return RUST_RELEASE_BIN
    if RUST_DEBUG_BIN.exists():
        return RUST_DEBUG_BIN
    raise RuntimeError(
        "No se encontró el binario nativo 'voxfemina-core'. Compílalo con './run.sh --build'."
    )


def rust_binary_available() -> bool:
    return RUST_RELEASE_BIN.exists() or RUST_DEBUG_BIN.exists()


def ffmpeg_available() -> bool:
    return shutil.which("ffmpeg") is not None


def params_to_cli_flags(params: Dict[str, float]) -> list[str]:
    p = clamp_params(params)
    return [
        "--pitch", str(p["pitch_semitones"]),
        "--formant", str(p["formant_shift"]),
        "--breathiness", str(p["breathiness"]),
        "--chest-cut", str(p["chest_cut_db"]),
        "--presence", str(p["presence_db"]),
        "--air", str(p["air_db"]),
        "--deesser", str(p["deesser"]),
        "--compression", str(p["compression"]),
        "--dry-wet", str(p["dry_wet"]),
        "--gain", str(p["output_gain_db"]),
    ]


def params_to_kv_text(params: Dict[str, float]) -> str:
    p = clamp_params(params)
    return "\n".join(f"{k}={v}" for k, v in p.items()) + "\n"


def _is_standard_wav(raw_bytes: bytes) -> bool:
    return len(raw_bytes) >= 44 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WAVE"


def ensure_wav_file(raw_bytes: bytes, filename: str, dest_wav: Path, target_sr: int = 48000) -> Path:
    """Convert any uploaded audio (WebM, Opus, MP3, OGG, M4A, WAV) to a clean mono WAV."""
    dest_wav.parent.mkdir(parents=True, exist_ok=True)
    suffix = Path(filename or "audio.wav").suffix.lower() or ".bin"

    # If ffmpeg is present, normalize everything (including browser WebM/Opus and stereo WAVs) to 48kHz mono PCM16
    if ffmpeg_available():
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(raw_bytes)
            tmp_path = Path(tmp.name)
        try:
            proc = subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-v", "error",
                    "-i", str(tmp_path),
                    "-ac", "1",
                    "-ar", str(target_sr),
                    "-c:a", "pcm_s16le",
                    str(dest_wav),
                ],
                capture_output=True,
                text=True,
                timeout=30,
            )
            if proc.returncode == 0 and dest_wav.exists() and dest_wav.stat().st_size > 44:
                return dest_wav
            # Fall back to direct WAV write if ffmpeg failed on a valid WAV
            if _is_standard_wav(raw_bytes):
                dest_wav.write_bytes(raw_bytes)
                return dest_wav
            raise ValueError(f"Error decodificando audio con ffmpeg: {proc.stderr.strip()}")
        finally:
            tmp_path.unlink(missing_ok=True)

    # Without ffmpeg, accept standard WAV directly
    if _is_standard_wav(raw_bytes):
        dest_wav.write_bytes(raw_bytes)
        return dest_wav

    raise ValueError(
        "El archivo no es WAV PCM y 'ffmpeg' no está instalado para decodificar WebM/MP3/OGG."
    )


def create_session_dir(session_id: Optional[str] = None) -> Tuple[str, Path]:
    sid = session_id or uuid.uuid4().hex[:12]
    sdir = SESSIONS_DIR / sid
    sdir.mkdir(parents=True, exist_ok=True)
    return sid, sdir


def get_session_audio_path(session_id: str, kind: str) -> Optional[Path]:
    safe_id = "".join(c for c in session_id if c.isalnum() or c in ("-", "_"))
    if not safe_id or kind not in ("original", "modulated"):
        return None
    p = SESSIONS_DIR / safe_id / f"{kind}.wav"
    return p if p.exists() else None


def synth_demo_session(base_f0_hz: float = 122.0, duration_sec: float = 3.2) -> Tuple[str, Path, Dict[str, Any]]:
    """Generate a realistic formant-synthesized male calibration voice via Rust."""
    sid, sdir = create_session_dir()
    orig_wav = sdir / "original.wav"
    bin_path = get_rust_binary()
    proc = subprocess.run(
        [
            str(bin_path),
            "synth-demo",
            "--out", str(orig_wav),
            "--sr", "48000",
            "--f0", str(max(80.0, min(260.0, base_f0_hz))),
            "--duration", str(max(1.0, min(8.0, duration_sec))),
        ],
        capture_output=True,
        text=True,
        timeout=20,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"Error sintetizando muestra demo: {proc.stderr.strip()}")
    report = json.loads(proc.stdout)
    return sid, orig_wav, report


def analyze_wav(wav_path: Path) -> Dict[str, Any]:
    bin_path = get_rust_binary()
    proc = subprocess.run(
        [str(bin_path), "analyze", "--in", str(wav_path)],
        capture_output=True,
        text=True,
        timeout=30,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"Error analizando audio: {proc.stderr.strip()}")
    return json.loads(proc.stdout)


def process_wav_session(
    orig_wav: Path,
    out_wav: Path,
    params: Dict[str, float],
    low_latency: bool = False,
) -> Dict[str, Any]:
    """Run Rust DSP modulator on orig_wav -> out_wav and return full before/after telemetry."""
    bin_path = get_rust_binary()
    cmd = [
        str(bin_path),
        "process",
        "--in", str(orig_wav),
        "--out", str(out_wav),
        *params_to_cli_flags(params),
    ]
    if low_latency:
        cmd.append("--low-latency")

    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        timeout=60,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"Error procesando audio en Rust DSP: {proc.stderr.strip()}")
    return json.loads(proc.stdout)


def cleanup_session_files(session_id: str) -> None:
    safe_id = "".join(c for c in session_id if c.isalnum() or c in ("-", "_"))
    if not safe_id:
        return
    sdir = SESSIONS_DIR / safe_id
    if sdir.exists():
        shutil.rmtree(sdir, ignore_errors=True)
