"""Bridge between Python FastAPI/ML layer and the compiled Rust stylometry-core binary."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path
from typing import Any, Dict

LAB_ROOT = Path(__file__).resolve().parents[2]
RUST_BIN_CANDIDATES = [
    LAB_ROOT / "rust-core" / "target" / "release" / "stylometry-core",
    LAB_ROOT / "rust-core" / "target" / "debug" / "stylometry-core",
]


def get_rust_binary_path() -> Path:
    env_override = os.environ.get("LABIA_RUST_BIN")
    if env_override:
        p = Path(env_override)
        if p.exists():
            return p
    for candidate in RUST_BIN_CANDIDATES:
        if candidate.exists():
            return candidate
    raise FileNotFoundError(
        "No se encontró el binario compilado 'stylometry-core' de Rust. "
        "Ejecuta 'cargo build --release' dentro de rust-core/ o inicia con ./run.sh"
    )


def run_rust_core(text: str, timeout_seconds: float = 15.0) -> Dict[str, Any]:
    """Executes the native Rust stylometry & forensics binary and returns parsed JSON."""
    binary = get_rust_binary_path()
    proc = subprocess.run(
        [str(binary)],
        input=text.encode("utf-8"),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=timeout_seconds,
        check=False,
    )
    if proc.returncode != 0:
        err_msg = proc.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"Error en motor Rust stylometry-core (exit {proc.returncode}): {err_msg}")
    return json.loads(proc.stdout.decode("utf-8"))
