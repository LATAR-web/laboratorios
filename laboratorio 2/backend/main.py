"""FastAPI Backend Server for VoxFemina Lab (Laboratorio 2 — Modulador de Voz Femenina)."""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import tempfile
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, Optional

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import storage
from core.dsp_bridge import (
    analyze_wav,
    cleanup_session_files,
    create_session_dir,
    ensure_wav_file,
    ffmpeg_available,
    get_rust_binary,
    get_session_audio_path,
    params_to_cli_flags,
    params_to_kv_text,
    process_wav_session,
    rust_binary_available,
    synth_demo_session,
)
from core.pipewire import pipewire_manager
from core.presets import (
    BUILTIN_PRESETS,
    DEFAULT_PARAMS,
    auto_calibrate_params,
    build_easyeffects_preset,
    clamp_params,
)
from core.rvc_engine import get_rvc_engine, rvc_status

LAB_ROOT = Path(__file__).resolve().parents[1]
FRONTEND_STATIC = LAB_ROOT / "frontend" / "static"
FRONTEND_DIST = LAB_ROOT / "frontend" / "dist"
BUILD_TOKEN = str(int(time.time()))


@asynccontextmanager
async def lifespan(_app: FastAPI):
    storage.init_db()
    if os.environ.get("VOXFEMINA_AUTO_DISCORD") == "1":
        try:
            preferred_engine = os.environ.get("VOXFEMINA_ENGINE", "auto")
            if preferred_engine == "auto":
                preferred_engine = "rvc" if rvc_status()["ready"] else "dsp"
            pipewire_manager.start(
                None,
                DEFAULT_PARAMS,
                monitor_headphones=False,
                bypass=False,
                engine_mode=preferred_engine,
                rvc_model="woman_1",
                rvc_pitch=8.0,
                rvc_block_sec=0.72,
            )
        except Exception as exc:
            print(f"[VoxFemina] Aviso al auto-iniciar Mic Virtual Discord: {exc}")
    yield
    pipewire_manager.stop()


app = FastAPI(
    title="VoxFemina Lab — Laboratorio 2 de Modulación de Voz Femenina",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def disable_static_cache(request, call_next):
    response = await call_next(request)
    if request.url.path in ("/", "/app") or request.url.path.startswith(("/static/", "/dist/")):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
    return response


class ParamsPayload(BaseModel):
    pitch_semitones: float = Field(DEFAULT_PARAMS["pitch_semitones"], ge=-12.0, le=12.0)
    formant_shift: float = Field(DEFAULT_PARAMS["formant_shift"], ge=0.70, le=1.50)
    breathiness: float = Field(DEFAULT_PARAMS["breathiness"], ge=0.0, le=1.0)
    chest_cut_db: float = Field(DEFAULT_PARAMS["chest_cut_db"], ge=0.0, le=12.0)
    presence_db: float = Field(DEFAULT_PARAMS["presence_db"], ge=-6.0, le=10.0)
    air_db: float = Field(DEFAULT_PARAMS["air_db"], ge=-6.0, le=10.0)
    deesser: float = Field(DEFAULT_PARAMS["deesser"], ge=0.0, le=1.0)
    compression: float = Field(DEFAULT_PARAMS["compression"], ge=0.0, le=1.0)
    dry_wet: float = Field(DEFAULT_PARAMS["dry_wet"], ge=0.0, le=1.0)
    output_gain_db: float = Field(DEFAULT_PARAMS["output_gain_db"], ge=-12.0, le=12.0)


class DemoProcessRequest(BaseModel):
    base_f0_hz: float = Field(122.0, ge=80.0, le=260.0)
    duration_sec: float = Field(3.2, ge=1.0, le=8.0)
    preset_name: str = "Femenina Natural"
    params: ParamsPayload = Field(default_factory=ParamsPayload)
    low_latency: bool = False


class ReprocessSessionRequest(BaseModel):
    session_id: str
    preset_name: str = "Personalizado"
    params: ParamsPayload = Field(default_factory=ParamsPayload)
    low_latency: bool = False


class CalibrateRequest(BaseModel):
    source_f0_hz: float = Field(..., ge=70.0, le=340.0)
    target_profile: str = Field("natural", pattern="^(contralto|natural|soprano|juvenil)$")


class SavePresetRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=60)
    description: str = Field("", max_length=240)
    params: ParamsPayload


class PipeWireStartRequest(BaseModel):
    source_device: Optional[str] = None
    params: ParamsPayload = Field(default_factory=ParamsPayload)
    monitor_headphones: bool = False
    bypass: bool = False
    engine_mode: str = Field("dsp", pattern="^(dsp|rvc)$")
    rvc_model: Optional[str] = None
    rvc_pitch: float = Field(8.0, ge=-12.0, le=16.0)
    rvc_block_sec: float = Field(0.72, ge=0.32, le=1.20)


class PipeWireUpdateRequest(BaseModel):
    params: Optional[ParamsPayload] = None
    bypass: Optional[bool] = None
    rvc_pitch: Optional[float] = Field(None, ge=-12.0, le=16.0)
    rvc_model: Optional[str] = None


class RvcConvertSessionRequest(BaseModel):
    session_id: str
    model_id: Optional[str] = None
    pitch_semitones: float = Field(9.0, ge=-12.0, le=16.0)


class EasyEffectsRequest(BaseModel):
    name: str = Field("VoxFemina_Lab2", min_length=2, max_length=48)
    params: ParamsPayload = Field(default_factory=ParamsPayload)


@app.get("/api/health")
def api_health():
    return {
        "status": "ok",
        "lab": "Laboratorio 2 — VoxFemina Lab",
        "rust_core_ready": rust_binary_available(),
        "ffmpeg_ready": ffmpeg_available(),
        "pipewire": pipewire_manager.capabilities(),
        "stack": [
            "Rust (voxfemina-core DSP: Phase Vocoder + Cepstral Formant Warping)",
            "Python (FastAPI + WebSocket + PipeWire Bridge)",
            "TypeScript (iNiR Material UI + Web Audio)",
        ],
    }


@app.get("/api/inir-theme")
def api_inir_theme():
    """Reads the active Material 3 palette generated by iNiR Shell if present on the host."""
    gen_dir = Path.home() / ".local" / "state" / "quickshell" / "user" / "generated"
    colors_file = gen_dir / "colors.json"
    meta_file = gen_dir / "theme-meta.json"
    if not colors_file.exists():
        return {"available": False}
    try:
        palette = json.loads(colors_file.read_text(encoding="utf-8"))
        meta = json.loads(meta_file.read_text(encoding="utf-8")) if meta_file.exists() else {}
        return {
            "available": True,
            "mode": meta.get("mode", "dark"),
            "seed_color": meta.get("seed_color", palette.get("primary", "#c25478")),
            "scheme": meta.get("scheme", "scheme-tonal-spot"),
            "colors": palette,
        }
    except Exception:
        return {"available": False}


@app.get("/api/presets")
def api_list_presets():
    return {
        "builtin": BUILTIN_PRESETS,
        "custom": storage.list_custom_presets(),
        "defaults": DEFAULT_PARAMS,
    }


@app.post("/api/presets")
def api_save_preset(req: SavePresetRequest):
    pid = "custom-" + uuid.uuid4().hex[:8]
    saved = storage.save_custom_preset(
        preset_id=pid,
        name=req.name.strip(),
        description=req.description.strip(),
        params=clamp_params(req.params.model_dump()),
    )
    return saved


@app.delete("/api/presets/{preset_id}")
def api_delete_preset(preset_id: str):
    if not storage.delete_custom_preset(preset_id):
        raise HTTPException(status_code=404, detail="Preset personalizado no encontrado")
    return {"deleted": True, "id": preset_id}


@app.post("/api/calibrate")
def api_calibrate(req: CalibrateRequest):
    return auto_calibrate_params(req.source_f0_hz, req.target_profile)


@app.post("/api/demo")
def api_demo_process(req: DemoProcessRequest):
    """Synthesize a realistic male-register calibration voice and modulate it with Rust DSP."""
    try:
        params = clamp_params(req.params.model_dump())
        sid, orig_wav, _ = synth_demo_session(req.base_f0_hz, req.duration_sec)
        out_wav = orig_wav.parent / "modulated.wav"
        dsp_result = process_wav_session(orig_wav, out_wav, params, low_latency=req.low_latency)

        label = f"Muestra calibración ({int(req.base_f0_hz)} Hz)"
        storage.save_history(
            session_id=sid,
            label=label,
            preset_name=req.preset_name,
            duration_sec=dsp_result["after"]["duration_sec"],
            f0_before_hz=dsp_result["before"]["f0_median_hz"],
            f0_after_hz=dsp_result["after"]["f0_median_hz"],
            feminine_score_after=dsp_result["after"]["feminine_score"],
            params=params,
        )
        return {
            "session_id": sid,
            "label": label,
            "preset_name": req.preset_name,
            "params": params,
            "original_url": f"/api/audio/{sid}/original",
            "modulated_url": f"/api/audio/{sid}/modulated",
            **dsp_result,
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/process")
async def api_process_upload(
    file: UploadFile = File(...),
    params_json: str = Form("{}"),
    preset_name: str = Form("Personalizado"),
    low_latency: bool = Form(False),
):
    """Upload or record audio (WAV/WebM/MP3/OGG/M4A), process via Rust DSP, return telemetry & audio URLs."""
    raw = await file.read()
    if len(raw) < 64:
        raise HTTPException(status_code=400, detail="Archivo de audio vacío o demasiado pequeño.")
    if len(raw) > 40 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Archivo demasiado grande (máximo 40 MB).")

    try:
        parsed_params = json.loads(params_json) if params_json else {}
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail=f"params_json inválido: {exc}") from exc

    params = clamp_params(parsed_params)
    sid, sdir = create_session_dir()
    orig_wav = sdir / "original.wav"
    out_wav = sdir / "modulated.wav"

    try:
        ensure_wav_file(raw, file.filename or "grabacion.webm", orig_wav)
        dsp_result = process_wav_session(orig_wav, out_wav, params, low_latency=low_latency)
    except ValueError as exc:
        cleanup_session_files(sid)
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        cleanup_session_files(sid)
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    label = file.filename or "Grabación de micrófono"
    storage.save_history(
        session_id=sid,
        label=label,
        preset_name=preset_name,
        duration_sec=dsp_result["after"]["duration_sec"],
        f0_before_hz=dsp_result["before"]["f0_median_hz"],
        f0_after_hz=dsp_result["after"]["f0_median_hz"],
        feminine_score_after=dsp_result["after"]["feminine_score"],
        params=params,
    )

    return {
        "session_id": sid,
        "label": label,
        "preset_name": preset_name,
        "params": params,
        "original_url": f"/api/audio/{sid}/original",
        "modulated_url": f"/api/audio/{sid}/modulated",
        **dsp_result,
    }


@app.post("/api/reprocess")
def api_reprocess(req: ReprocessSessionRequest):
    """Re-modulate an existing session's original audio instantly with updated sliders."""
    orig_wav = get_session_audio_path(req.session_id, "original")
    if orig_wav is None:
        raise HTTPException(status_code=404, detail="Sesión de audio no encontrada.")

    params = clamp_params(req.params.model_dump())
    out_wav = orig_wav.parent / "modulated.wav"
    try:
        dsp_result = process_wav_session(orig_wav, out_wav, params, low_latency=req.low_latency)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    hist = storage.get_history_item(req.session_id)
    label = hist["label"] if hist else f"Sesión {req.session_id}"
    storage.save_history(
        session_id=req.session_id,
        label=label,
        preset_name=req.preset_name,
        duration_sec=dsp_result["after"]["duration_sec"],
        f0_before_hz=dsp_result["before"]["f0_median_hz"],
        f0_after_hz=dsp_result["after"]["f0_median_hz"],
        feminine_score_after=dsp_result["after"]["feminine_score"],
        params=params,
    )
    ts = int(time.time() * 1000)
    return {
        "session_id": req.session_id,
        "label": label,
        "preset_name": req.preset_name,
        "params": params,
        "original_url": f"/api/audio/{req.session_id}/original?t={ts}",
        "modulated_url": f"/api/audio/{req.session_id}/modulated?t={ts}",
        **dsp_result,
    }


@app.get("/api/audio/{session_id}/{kind}")
def api_get_audio(session_id: str, kind: str):
    path = get_session_audio_path(session_id, kind)
    if path is None:
        raise HTTPException(status_code=404, detail="Archivo de audio no encontrado.")
    filename = f"voxfemina_{session_id}_{kind}.wav"
    return FileResponse(
        path=str(path),
        media_type="audio/wav",
        filename=filename,
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/history")
def api_history():
    return {"items": storage.list_history(limit=40)}


@app.delete("/api/history/{session_id}")
def api_delete_history(session_id: str):
    cleanup_session_files(session_id)
    deleted = storage.delete_history(session_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Registro no encontrado")
    return {"deleted": True, "id": session_id}


# ==================== PIPEWIRE VIRTUAL MICROPHONE & EASYEFFECTS ====================

@app.get("/api/pipewire/status")
def api_pipewire_status():
    return pipewire_manager.status()


@app.post("/api/pipewire/start")
def api_pipewire_start(req: PipeWireStartRequest):
    try:
        return pipewire_manager.start(
            req.source_device,
            req.params.model_dump(),
            monitor_headphones=req.monitor_headphones,
            bypass=req.bypass,
            engine_mode=req.engine_mode,
            rvc_model=req.rvc_model,
            rvc_pitch=req.rvc_pitch,
            rvc_block_sec=req.rvc_block_sec,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/pipewire/params")
def api_pipewire_params(req: PipeWireUpdateRequest):
    return pipewire_manager.update_live_params(
        params=req.params.model_dump() if req.params is not None else None,
        bypass=req.bypass,
        rvc_pitch=req.rvc_pitch,
        rvc_model=req.rvc_model,
    )


@app.get("/api/rvc/status")
def api_rvc_status():
    return rvc_status()


@app.post("/api/rvc/convert")
def api_rvc_convert_session(req: RvcConvertSessionRequest):
    """Run neural RVC v2 ONNX conversion on an existing Studio session WAV and return before/after telemetry."""
    import wave

    orig_wav = get_session_audio_path(req.session_id, "original")
    if orig_wav is None:
        raise HTTPException(status_code=404, detail="Sesión de audio no encontrada.")

    try:
        with wave.open(str(orig_wav), "rb") as wf:
            sr = wf.getframerate()
            ch = wf.getnchannels()
            sw = wf.getsampwidth()
            raw = wf.readframes(wf.getnframes())
        if sw == 2:
            arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        else:
            raise ValueError("Formato WAV de sesión no soportado para RVC.")
        if ch > 1:
            arr = arr.reshape(-1, ch).mean(axis=1)

        engine = get_rvc_engine(req.model_id)
        before = analyze_wav(orig_wav)
        converted, meta = engine.convert(arr, sr, f0_up_key=req.pitch_semitones)

        out_wav = orig_wav.parent / "modulated.wav"
        pcm16 = (np.clip(converted, -1.0, 1.0) * 32767.0).astype(np.int16)
        with wave.open(str(out_wav), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(pcm16.tobytes())

        after = analyze_wav(out_wav)
        ts = int(time.time() * 1000)
        return {
            "session_id": req.session_id,
            "label": f"IA RVC ({meta['model']})",
            "preset_name": f"IA RVC · {meta['model']} ({req.pitch_semitones:+.1f} st)",
            "params": DEFAULT_PARAMS,
            "original_url": f"/api/audio/{req.session_id}/original?t={ts}",
            "modulated_url": f"/api/audio/{req.session_id}/modulated?t={ts}",
            "processing_ms": meta["inference_ms"],
            "latency_ms": meta["inference_ms"],
            "before": before,
            "after": after,
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/pipewire/stop")
def api_pipewire_stop():
    return pipewire_manager.stop()


@app.post("/api/pipewire/route-discord")
def api_pipewire_route_discord():
    try:
        return pipewire_manager.route_discord_now()
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/easyeffects/export")
def api_easyeffects_export(req: EasyEffectsRequest):
    preset = build_easyeffects_preset(req.params.model_dump(), req.name)
    return JSONResponse(
        content=preset,
        headers={"Content-Disposition": f'attachment; filename="{req.name}.json"'},
    )


@app.post("/api/easyeffects/install")
def api_easyeffects_install(req: EasyEffectsRequest):
    try:
        return pipewire_manager.install_easyeffects_preset(req.params.model_dump(), req.name)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


# ==================== REAL-TIME BROWSER WEBSOCKET DSP ====================

def _quick_f0_autocorr(samples: np.ndarray, sr: int) -> float:
    """Fast autocorrelation pitch tracker for real-time live gauge (~1ms)."""
    n = len(samples)
    if n < 512:
        return 0.0
    rms = float(np.sqrt(np.mean(samples * samples)))
    if rms < 0.012:
        return 0.0
    x = samples - np.mean(samples)
    spec = np.fft.rfft(x, n=2 * n)
    ac = np.fft.irfft(spec * np.conj(spec))[:n]
    if ac[0] <= 1e-8:
        return 0.0
    ac /= ac[0]
    min_lag = max(16, int(sr / 430.0))
    max_lag = min(n // 2, int(sr / 70.0))
    if max_lag <= min_lag:
        return 0.0
    seg = ac[min_lag:max_lag]
    idx = int(np.argmax(seg))
    peak = float(seg[idx])
    if peak < 0.35:
        return 0.0
    return round(sr / float(min_lag + idx), 1)


@app.websocket("/ws/realtime")
async def ws_realtime_dsp(websocket: WebSocket):
    """Low-latency bidirectional WebSocket streaming raw float32 PCM through voxfemina-core."""
    await websocket.accept()
    sr = 48000
    params = dict(DEFAULT_PARAMS)
    cfg_fd, cfg_path_str = tempfile.mkstemp(prefix="voxfemina_ws_", suffix=".cfg")
    os.close(cfg_fd)
    cfg_path = Path(cfg_path_str)
    cfg_path.write_text(params_to_kv_text(params), encoding="utf-8")

    proc: Optional[asyncio.subprocess.Process] = None
    reader_task: Optional[asyncio.Task] = None
    in_ring = np.zeros(0, dtype=np.float32)
    out_ring = np.zeros(0, dtype=np.float32)

    async def start_dsp_process(sample_rate: int, initial_params: Dict[str, float]) -> None:
        nonlocal proc, reader_task
        if proc is not None and proc.returncode is None:
            proc.terminate()
            await proc.wait()
        if reader_task is not None:
            reader_task.cancel()

        bin_path = get_rust_binary()
        cfg_path.write_text(params_to_kv_text(initial_params), encoding="utf-8")
        proc = await asyncio.create_subprocess_exec(
            str(bin_path),
            "stream",
            "--sr", str(sample_rate),
            "--config", str(cfg_path),
            *params_to_cli_flags(initial_params),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )

        async def pump_stdout() -> None:
            nonlocal out_ring
            assert proc is not None and proc.stdout is not None
            chunk_bytes = 2048 * 4  # 2048 f32 samples
            last_meter = time.monotonic()
            try:
                while True:
                    data = await proc.stdout.read(chunk_bytes)
                    if not data:
                        break
                    await websocket.send_bytes(data)

                    # Lightweight live telemetry every ~140ms
                    arr = np.frombuffer(data, dtype=np.float32)
                    out_ring = np.concatenate([out_ring[-2048:], arr])
                    now = time.monotonic()
                    if now - last_meter >= 0.14:
                        last_meter = now
                        f0_in = _quick_f0_autocorr(in_ring[-2048:], sample_rate)
                        f0_out = _quick_f0_autocorr(out_ring[-2048:], sample_rate)
                        rms_in = float(np.sqrt(np.mean(in_ring[-1024:] ** 2))) if len(in_ring) >= 128 else 0.0
                        rms_out = float(np.sqrt(np.mean(out_ring[-1024:] ** 2))) if len(out_ring) >= 128 else 0.0
                        await websocket.send_text(
                            json.dumps(
                                {
                                    "type": "telemetry",
                                    "f0_in_hz": f0_in,
                                    "f0_out_hz": f0_out,
                                    "rms_in": round(rms_in, 4),
                                    "rms_out": round(rms_out, 4),
                                }
                            )
                        )
            except asyncio.CancelledError:
                pass
            except Exception:
                pass

        reader_task = asyncio.create_task(pump_stdout())

    try:
        while True:
            msg = await websocket.receive()
            if msg["type"] == "websocket.disconnect":
                break
            if "text" in msg and msg["text"]:
                payload = json.loads(msg["text"])
                mtype = payload.get("type")
                if mtype == "init":
                    sr = int(payload.get("sample_rate", 48000))
                    sr = max(16000, min(96000, sr))
                    params = clamp_params(payload.get("params", params))
                    await start_dsp_process(sr, params)
                    await websocket.send_text(json.dumps({"type": "ready", "sample_rate": sr}))
                elif mtype == "params":
                    params = clamp_params(payload.get("params", params))
                    cfg_path.write_text(params_to_kv_text(params), encoding="utf-8")
            elif "bytes" in msg and msg["bytes"]:
                raw_pcm = msg["bytes"]
                if proc is None:
                    await start_dsp_process(sr, params)
                arr = np.frombuffer(raw_pcm, dtype=np.float32)
                in_ring = np.concatenate([in_ring[-2048:], arr])
                if proc is not None and proc.stdin is not None and proc.returncode is None:
                    proc.stdin.write(raw_pcm)
                    await proc.stdin.drain()
    except WebSocketDisconnect:
        pass
    finally:
        if reader_task is not None:
            reader_task.cancel()
        if proc is not None and proc.returncode is None:
            try:
                if proc.stdin:
                    proc.stdin.close()
                proc.terminate()
                await asyncio.wait_for(proc.wait(), timeout=1.5)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
        cfg_path.unlink(missing_ok=True)


# ==================== STATIC FRONTEND & FONTS SERVING ====================

GEIST_FONT_DIR = os.environ.get("VOXFEMINA_GEIST_DIR") or os.environ.get("LABIA_GEIST_DIR")
if GEIST_FONT_DIR and Path(GEIST_FONT_DIR).exists():
    app.mount("/fonts", StaticFiles(directory=GEIST_FONT_DIR), name="fonts")

INIR_FONT_CANDIDATES = [
    Path.home() / ".config" / "quickshell" / "inir" / "assets" / "fonts",
    Path.home() / ".local" / "share" / "fonts" / "inir",
]
for _inir_dir in INIR_FONT_CANDIDATES:
    if _inir_dir.exists():
        app.mount("/inir-fonts", StaticFiles(directory=str(_inir_dir), follow_symlink=True), name="inir-fonts")
        break

if FRONTEND_STATIC.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_STATIC)), name="static")
if FRONTEND_DIST.exists():
    app.mount("/dist", StaticFiles(directory=str(FRONTEND_DIST)), name="dist")


@app.get("/", response_class=HTMLResponse)
@app.get("/app", response_class=HTMLResponse)
def serve_frontend():
    index_path = FRONTEND_STATIC / "index.html"
    if not index_path.exists():
        return HTMLResponse("<h1>VoxFemina Lab — Frontend no encontrado</h1>", status_code=500)
    html = index_path.read_text(encoding="utf-8").replace("__CACHE_BUST__", BUILD_TOKEN)
    return HTMLResponse(html)
