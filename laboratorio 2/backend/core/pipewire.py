"""Persistent PipeWire Virtual Microphone (pw-loopback) & automatic Vesktop/Discord live routing."""

from __future__ import annotations

import atexit
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from core.dsp_bridge import get_rust_binary, params_to_cli_flags, params_to_kv_text, rust_binary_available
from core.presets import DEFAULT_PARAMS, build_easyeffects_preset, clamp_params
from core.rvc_engine import MODELS_DIR, list_rvc_models, rvc_status

SINK_NAME = "voxfemina_sink"
SOURCE_NAME = "voxfemina_mic"
VIRTUAL_MIC_DESC = "VoxFemina Virtual Mic"
RVC_STREAM_SCRIPT = Path(__file__).resolve().parent / "rvc_stream.py"

DISCORD_APP_KEYWORDS = ("vesktop", "discord", "armcord", "webcord", "dorion", "equibop")


def _c_env() -> Dict[str, str]:
    env = dict(os.environ)
    env["LC_ALL"] = "C"
    env["LANG"] = "C"
    return env


class PipeWireVirtualMicManager:
    """Persistent PipeWire Virtual Microphone using pw-loopback + voxfemina-core + automatic Vesktop/Discord routing."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._active = False
        self._p_loopback: Optional[subprocess.Popen] = None
        self._p_rec: Optional[subprocess.Popen] = None
        self._p_dsp: Optional[subprocess.Popen] = None
        self._p_play: Optional[subprocess.Popen] = None
        self._p_mon: Optional[subprocess.Popen] = None
        self._p_tee_thread: Optional[threading.Thread] = None
        self._config_file: Optional[Path] = None
        self._source_device: str = ""
        self._params: Dict[str, float] = dict(DEFAULT_PARAMS)
        self._engine_mode: str = "dsp"  # "dsp" (RubberBand R3) or "rvc" (AI Neural ONNX RVC v2)
        self._rvc_model: str = ""
        self._rvc_pitch: float = 8.0
        self._rvc_block_sec: float = 0.72
        self._bypass: bool = False
        self._monitor_headphones: bool = False
        self._routed_apps: List[Dict[str, str]] = []
        self._started_at: Optional[float] = None
        self._last_error: Optional[str] = None
        atexit.register(self.stop)

    @staticmethod
    def capabilities() -> Dict[str, Any]:
        pactl = shutil.which("pactl") is not None
        pw_cat = shutil.which("pw-cat") is not None
        pw_loopback = shutil.which("pw-loopback") is not None
        pw_link = shutil.which("pw-link") is not None
        easyeffects = shutil.which("easyeffects") is not None
        return {
            "platform": os.uname().sysname if hasattr(os, "uname") else "unknown",
            "pactl": pactl,
            "pw_cat": pw_cat,
            "pw_loopback": pw_loopback,
            "pw_link": pw_link,
            "easyeffects": easyeffects,
            "rust_core": rust_binary_available(),
            "virtual_mic_supported": pactl and pw_cat and pw_loopback and rust_binary_available(),
        }

    @staticmethod
    def default_input_source() -> str:
        if shutil.which("pactl") is None:
            return ""
        try:
            out = subprocess.check_output(
                ["pactl", "get-default-source"], text=True, env=_c_env(), timeout=4
            ).strip()
            if out and not out.endswith(".monitor") and SOURCE_NAME not in out and SINK_NAME not in out:
                return out
        except Exception:
            pass
        return ""

    @staticmethod
    def list_input_sources() -> List[Dict[str, str]]:
        """List physical PipeWire/PulseAudio microphone sources (locale-independent via LC_ALL=C)."""
        if shutil.which("pactl") is None:
            return []
        try:
            proc = subprocess.run(
                ["pactl", "list", "sources"],
                capture_output=True,
                text=True,
                env=_c_env(),
                timeout=5,
            )
            if proc.returncode != 0:
                return []
        except Exception:
            return []

        default_src = PipeWireVirtualMicManager.default_input_source()
        sources: List[Dict[str, str]] = []
        current_name = ""
        current_desc = ""
        current_state = ""

        def flush() -> None:
            nonlocal current_name, current_desc, current_state
            if (
                current_name
                and not current_name.endswith(".monitor")
                and SOURCE_NAME not in current_name
                and SINK_NAME not in current_name
            ):
                sources.append(
                    {
                        "name": current_name,
                        "description": current_desc or current_name,
                        "state": current_state or "IDLE",
                        "is_default": "true" if current_name == default_src else "false",
                    }
                )
            current_name = ""
            current_desc = ""
            current_state = ""

        for raw_line in proc.stdout.splitlines():
            line = raw_line.strip()
            if line.startswith("Source #"):
                flush()
            elif line.startswith("Name:"):
                current_name = line.split(":", 1)[1].strip()
            elif line.startswith("Description:"):
                current_desc = line.split(":", 1)[1].strip()
            elif line.startswith("State:"):
                current_state = line.split(":", 1)[1].strip()
        flush()

        sources.sort(key=lambda s: (s["is_default"] != "true", s["state"] != "RUNNING"))
        return sources

    @staticmethod
    def list_discord_source_outputs() -> List[Dict[str, str]]:
        """Find live PipeWire recording streams belonging to Vesktop / Discord."""
        if shutil.which("pactl") is None:
            return []
        try:
            proc = subprocess.run(
                ["pactl", "list", "source-outputs"],
                capture_output=True,
                text=True,
                env=_c_env(),
                timeout=5,
            )
            if proc.returncode != 0:
                return []
        except Exception:
            return []

        found: List[Dict[str, str]] = []
        cur_id = ""
        cur_app = ""
        cur_node = ""
        cur_src = ""

        def flush() -> None:
            nonlocal cur_id, cur_app, cur_node, cur_src
            haystack = f"{cur_app} {cur_node}".lower()
            if cur_id and any(k in haystack for k in DISCORD_APP_KEYWORDS):
                found.append(
                    {
                        "id": cur_id,
                        "app": cur_app or cur_node,
                        "node": cur_node or cur_app,
                        "source_id": cur_src,
                    }
                )
            cur_id = ""
            cur_app = ""
            cur_node = ""
            cur_src = ""

        for raw_line in proc.stdout.splitlines():
            line = raw_line.strip()
            if line.startswith("Source Output #"):
                flush()
                cur_id = line.split("#", 1)[1].strip()
            elif line.startswith("Source:"):
                cur_src = line.split(":", 1)[1].strip()
            elif line.startswith("application.name ="):
                cur_app = line.split("=", 1)[1].strip().strip('"')
            elif line.startswith("node.name ="):
                cur_node = line.split("=", 1)[1].strip().strip('"')
        flush()
        return found

    def _effective_params(self) -> Dict[str, float]:
        if self._bypass:
            p = dict(self._params)
            p["dry_wet"] = 0.0
            return p
        return dict(self._params)

    def _write_live_config(self) -> None:
        if self._config_file and self._config_file.exists():
            if self._engine_mode == "rvc":
                lines = [
                    f"pitch_semitones={self._rvc_pitch}",
                    f"dry_wet={self._params.get('dry_wet', 1.0)}",
                    f"bypass={'1' if self._bypass else '0'}",
                    f"rvc_model={self._rvc_model}",
                ]
                self._config_file.write_text("\n".join(lines) + "\n", encoding="utf-8")
            else:
                self._config_file.write_text(params_to_kv_text(self._effective_params()), encoding="utf-8")

    def _route_discord_unlocked(self, target_source: str) -> List[Dict[str, str]]:
        """Move all live Vesktop / Discord recording streams to `target_source`."""
        streams = self.list_discord_source_outputs()
        moved: List[Dict[str, str]] = []
        for s in streams:
            res = subprocess.run(
                ["pactl", "move-source-output", s["id"], target_source],
                capture_output=True,
                text=True,
                env=_c_env(),
                timeout=4,
            )
            if res.returncode == 0:
                moved.append(s)
        return moved

    def route_discord_now(self) -> Dict[str, Any]:
        """Public endpoint to immediately attach active Vesktop/Discord voice streams to VoxFemina Virtual Mic."""
        with self._lock:
            if not self._active:
                raise RuntimeError("Activa primero el Micrófono Virtual antes de conectar Vesktop/Discord.")
            self._routed_apps = self._route_discord_unlocked(SOURCE_NAME)
        return self.status()

    def status(self) -> Dict[str, Any]:
        with self._lock:
            if self._active:
                alive = (
                    self._p_loopback is not None and self._p_loopback.poll() is None
                    and self._p_rec is not None and self._p_rec.poll() is None
                    and self._p_dsp is not None and self._p_dsp.poll() is None
                    and self._p_play is not None and self._p_play.poll() is None
                )
                if not alive:
                    self._last_error = "El pipeline de audio de PipeWire se detuvo inesperadamente."
                    self._stop_unlocked()

            discord_streams = self.list_discord_source_outputs()
            return {
                "active": self._active,
                "virtual_mic_name": VIRTUAL_MIC_DESC,
                "source_device": self._source_device,
                "engine_mode": self._engine_mode,
                "rvc_model": self._rvc_model,
                "rvc_pitch": self._rvc_pitch,
                "rvc_block_sec": self._rvc_block_sec,
                "rvc": rvc_status(),
                "params": self._params,
                "bypass": self._bypass,
                "monitor_headphones": self._monitor_headphones,
                "discord_streams": discord_streams,
                "routed_apps": self._routed_apps,
                "uptime_sec": round(time.time() - self._started_at, 1) if self._started_at and self._active else 0.0,
                "last_error": self._last_error,
                "capabilities": self.capabilities(),
                "input_sources": self.list_input_sources(),
            }

    def start(
        self,
        source_device: Optional[str],
        params: Dict[str, float],
        monitor_headphones: bool = False,
        bypass: bool = False,
        engine_mode: str = "dsp",
        rvc_model: Optional[str] = None,
        rvc_pitch: float = 9.0,
        rvc_block_sec: float = 0.36,
    ) -> Dict[str, Any]:
        with self._lock:
            caps = self.capabilities()
            if not caps["virtual_mic_supported"]:
                raise RuntimeError(
                    "Se requiere PipeWire ('pw-loopback', 'pw-cat', 'pactl') + 'voxfemina-core' para el micrófono virtual."
                )

            if self._active:
                self._stop_unlocked()

            self._params = clamp_params(params)
            self._monitor_headphones = bool(monitor_headphones)
            self._bypass = bool(bypass)
            self._engine_mode = "rvc" if engine_mode == "rvc" else "dsp"
            self._rvc_pitch = max(-12.0, min(16.0, float(rvc_pitch)))
            self._rvc_block_sec = max(0.32, min(1.20, float(rvc_block_sec)))
            self._last_error = None
            self._routed_apps = []

            chosen_rvc_path = ""
            if self._engine_mode == "rvc":
                r_st = rvc_status()
                if not r_st["ready"]:
                    raise RuntimeError(
                        "El motor IA RVC todavía está descargando los modelos (.onnx) o falta onnxruntime."
                    )
                models = list_rvc_models()
                picked = models[0]
                if rvc_model:
                    for m in models:
                        if m["id"] == rvc_model or m["filename"] == rvc_model:
                            picked = m
                            break
                self._rvc_model = picked["id"]
                chosen_rvc_path = picked["path"]

            chosen_source = (source_device or "").strip()
            if not chosen_source:
                srcs = self.list_input_sources()
                if not srcs:
                    raise RuntimeError("No se detectó ningún micrófono físico en PipeWire.")
                chosen_source = srcs[0]["name"]
            self._source_device = chosen_source

            # 1. Start persistent pw-loopback virtual mic (Audio/Sink -> Audio/Source).
            #    Never disappears or gets garbage-collected while running!
            try:
                self._p_loopback = subprocess.Popen(
                    [
                        "pw-loopback",
                        f"--capture-props=media.class=Audio/Sink node.name={SINK_NAME} node.description=VoxFemina_Bus audio.channels=1 audio.position=[MONO]",
                        f'--playback-props=media.class=Audio/Source node.name={SOURCE_NAME} node.description="{VIRTUAL_MIC_DESC}" audio.channels=1 audio.position=[MONO]',
                    ],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )

                # Wait until PipeWire registers voxfemina_mic & voxfemina_sink
                ready = False
                for _ in range(25):
                    time.sleep(0.08)
                    out = subprocess.check_output(
                        ["pactl", "list", "short", "sources"], text=True, env=_c_env(), timeout=4
                    )
                    if SOURCE_NAME in out:
                        ready = True
                        break
                if not ready:
                    raise RuntimeError("PipeWire no registró el dispositivo voxfemina_mic a tiempo.")
            except Exception as exc:
                self._stop_unlocked()
                raise RuntimeError(f"Error creando micrófono virtual con pw-loopback: {exc}") from exc

            # 2. Write hot-reloadable DSP config file
            fd, cfg_path = tempfile.mkstemp(prefix="voxfemina_live_", suffix=".cfg")
            os.close(fd)
            self._config_file = Path(cfg_path)
            self._write_live_config()

            # 3. Start ultra-low-latency RAW f32le 48kHz MONO pipeline:
            #    physical mic -> [voxfemina-core OR rvc_stream.py] -> voxfemina_sink -> (loopback) -> voxfemina_mic -> Vesktop
            try:
                if self._engine_mode == "rvc":
                    rec_lat = "2048"
                    play_lat = "48000"  # 1.0s PipeWire ring buffer absorbs 720ms FCPE+RVC hops with ZERO cutouts!
                    dsp_cmd = [
                        sys.executable,
                        str(RVC_STREAM_SCRIPT),
                        "--sr", "48000",
                        "--model", chosen_rvc_path,
                        "--config", str(self._config_file),
                        "--pitch", str(self._rvc_pitch),
                        "--dry-wet", str(self._params.get("dry_wet", 1.0)),
                        "--block-sec", str(self._rvc_block_sec),
                    ]
                    pump_bytes = 8192
                else:
                    rec_lat = "512"
                    play_lat = "1024"
                    bin_path = get_rust_binary()
                    dsp_cmd = [
                        str(bin_path), "stream",
                        "--sr", "48000",
                        "--config", str(self._config_file),
                        *params_to_cli_flags(self._effective_params()),
                    ]
                    pump_bytes = 2048

                rec_cmd = [
                    "pw-cat", "--record", "--raw",
                    "--target", chosen_source,
                    "-P", "node.name=voxfemina_in",
                    "--rate", "48000",
                    "--channels", "1",
                    "--channel-map", "MONO",
                    "--format", "f32",
                    "--latency", rec_lat,
                    "-",
                ]
                play_cmd = [
                    "pw-cat", "--playback", "--raw",
                    "--target", SINK_NAME,
                    "-P", "node.name=voxfemina_out",
                    "--rate", "48000",
                    "--channels", "1",
                    "--channel-map", "MONO",
                    "--format", "f32",
                    "--latency", play_lat,
                    "-",
                ]

                self._p_rec = subprocess.Popen(rec_cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
                self._p_dsp = subprocess.Popen(
                    dsp_cmd,
                    stdin=self._p_rec.stdout,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL,
                )
                if self._p_rec.stdout:
                    self._p_rec.stdout.close()

                self._p_play = subprocess.Popen(
                    play_cmd,
                    stdin=subprocess.PIPE,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )

                if self._monitor_headphones:
                    mon_cmd = [
                        "pw-cat", "--playback", "--raw",
                        "-P", "node.name=voxfemina_monitor",
                        "--rate", "48000",
                        "--channels", "1",
                        "--channel-map", "MONO",
                        "--format", "f32",
                        "--latency", "20ms",
                        "-",
                    ]
                    self._p_mon = subprocess.Popen(
                        mon_cmd,
                        stdin=subprocess.PIPE,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )

                dsp_out = self._p_dsp.stdout
                play_in = self._p_play.stdin
                mon_in = self._p_mon.stdin if self._p_mon else None

                def pump_audio() -> None:
                    assert dsp_out is not None
                    try:
                        while True:
                            chunk = dsp_out.read(pump_bytes)
                            if not chunk:
                                break
                            if play_in:
                                try:
                                    play_in.write(chunk)
                                    play_in.flush()
                                except BrokenPipeError:
                                    break
                            if mon_in:
                                try:
                                    mon_in.write(chunk)
                                    mon_in.flush()
                                except BrokenPipeError:
                                    pass
                    except Exception:
                        pass

                self._p_tee_thread = threading.Thread(target=pump_audio, daemon=True)
                self._p_tee_thread.start()

                time.sleep(0.35 if self._engine_mode == "dsp" else 1.5)
                if (
                    self._p_loopback.poll() is not None
                    or self._p_rec.poll() is not None
                    or self._p_dsp.poll() is not None
                    or self._p_play.poll() is not None
                ):
                    raise RuntimeError("El flujo de audio de PipeWire terminó al iniciar.")

                # Ensure voxfemina_out is explicitly linked to voxfemina_sink (safety check)
                if shutil.which("pw-link"):
                    subprocess.run(
                        ["pw-link", "voxfemina_out:output_MONO", f"{SINK_NAME}:playback_MONO"],
                        capture_output=True,
                        timeout=3,
                    )

                # Automatically route any running Vesktop / Discord voice stream directly into VoxFemina Virtual Mic!
                self._routed_apps = self._route_discord_unlocked(SOURCE_NAME)

                self._active = True
                self._started_at = time.time()
            except Exception as exc:
                self._stop_unlocked()
                raise RuntimeError(f"Error iniciando pipeline PipeWire: {exc}") from exc

        return self.status()

    def update_live_params(
        self,
        params: Optional[Dict[str, float]] = None,
        bypass: Optional[bool] = None,
        rvc_pitch: Optional[float] = None,
        rvc_model: Optional[str] = None,
    ) -> Dict[str, Any]:
        with self._lock:
            if params is not None:
                self._params = clamp_params(params)
            if bypass is not None:
                self._bypass = bool(bypass)
            if rvc_pitch is not None:
                self._rvc_pitch = max(-12.0, min(16.0, float(rvc_pitch)))
            if rvc_model is not None and rvc_model.strip():
                self._rvc_model = rvc_model.strip()
            self._write_live_config()
        return self.status()

    def _stop_unlocked(self) -> None:
        # Restore Vesktop / Discord back to the user's real microphone before tearing down virtual mic
        if self._source_device and shutil.which("pactl") is not None:
            try:
                self._route_discord_unlocked(self._source_device)
            except Exception:
                pass

        for proc in (self._p_rec, self._p_dsp, self._p_play, self._p_mon, self._p_loopback):
            if proc is not None and proc.poll() is None:
                try:
                    proc.terminate()
                    proc.wait(timeout=1.5)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass
        self._p_rec = None
        self._p_dsp = None
        self._p_play = None
        self._p_mon = None
        self._p_loopback = None
        self._p_tee_thread = None
        self._routed_apps = []

        if self._config_file:
            self._config_file.unlink(missing_ok=True)
            self._config_file = None

        self._active = False
        self._started_at = None

    def stop(self) -> Dict[str, Any]:
        with self._lock:
            self._stop_unlocked()
        return self.status()

    @staticmethod
    def install_easyeffects_preset(params: Dict[str, float], name: str = "VoxFemina_Lab2") -> Dict[str, Any]:
        safe_name = "".join(c if c.isalnum() or c in ("_", "-") else "_" for c in name).strip("_") or "VoxFemina_Lab2"
        preset_data = build_easyeffects_preset(params, safe_name)
        ee_dir = Path.home() / ".config" / "easyeffects" / "input"
        ee_dir.mkdir(parents=True, exist_ok=True)
        dest = ee_dir / f"{safe_name}.json"
        dest.write_text(json.dumps(preset_data, indent=2, ensure_ascii=False), encoding="utf-8")
        return {
            "installed": True,
            "path": str(dest),
            "preset_name": safe_name,
        }


pipewire_manager = PipeWireVirtualMicManager()
