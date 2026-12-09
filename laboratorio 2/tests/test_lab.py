"""End-to-end integration tests for VoxFemina Lab (Laboratorio 2)."""

from __future__ import annotations

import io
import json
import sys
import wave
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

LAB_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(LAB_ROOT / "backend"))

import main  # noqa: E402
import storage  # noqa: E402


@pytest.fixture(scope="module")
def client():
    storage.init_db()
    with TestClient(main.app) as c:
        yield c


def _make_harmonic_wav_bytes(f0_hz: float = 120.0, duration_sec: float = 1.5, sr: int = 48000) -> bytes:
    """Synthesize a clean harmonic vocal-like test WAV in memory."""
    t = np.arange(int(sr * duration_sec), dtype=np.float64) / sr
    sig = (
        0.55 * np.sin(2.0 * np.pi * f0_hz * t)
        + 0.35 * np.sin(2.0 * np.pi * 2.0 * f0_hz * t)
        + 0.25 * np.sin(2.0 * np.pi * 3.0 * f0_hz * t)
        + 0.18 * np.sin(2.0 * np.pi * 5.0 * f0_hz * t)
        + 0.12 * np.sin(2.0 * np.pi * 8.0 * f0_hz * t)
    )
    sig = sig / np.max(np.abs(sig)) * 0.7
    pcm16 = (sig * 32767.0).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm16.tobytes())
    return buf.getvalue()


def test_health_and_frontend_served(client: TestClient):
    r = client.get("/api/health")
    assert r.status_code == 200
    data = r.json()
    assert data["status"] == "ok"
    assert data["rust_core_ready"] is True

    html = client.get("/app")
    assert html.status_code == 200
    assert "VoxFemina" in html.text


def test_presets_and_custom_preset_crud(client: TestClient):
    r = client.get("/api/presets")
    assert r.status_code == 200
    body = r.json()
    assert len(body["builtin"]) >= 5

    create = client.post(
        "/api/presets",
        json={
            "name": "Test Femenina Clara",
            "description": "Preset de prueba automatizada",
            "params": {
                "pitch_semitones": 7.0,
                "formant_shift": 1.18,
                "breathiness": 0.2,
                "chest_cut_db": 4.0,
                "presence_db": 2.5,
                "air_db": 2.0,
                "deesser": 0.35,
                "compression": 0.3,
                "dry_wet": 1.0,
                "output_gain_db": 0.5,
            },
        },
    )
    assert create.status_code == 200
    pid = create.json()["id"]

    delete = client.delete(f"/api/presets/{pid}")
    assert delete.status_code == 200
    assert delete.json()["deleted"] is True


def test_auto_calibrator_hits_female_target(client: TestClient):
    r = client.post("/api/calibrate", json={"source_f0_hz": 120.0, "target_profile": "natural"})
    assert r.status_code == 200
    cal = r.json()
    # 120 Hz -> ~198 Hz is ~8.7 semitones, anti-chipmunk formant ratio 1.08..1.16
    assert 7.5 <= cal["params"]["pitch_semitones"] <= 9.5
    assert 1.07 <= cal["params"]["formant_shift"] <= 1.18


def test_demo_synthesis_and_female_voice_modulation(client: TestClient):
    r = client.post(
        "/api/demo",
        json={
            "base_f0_hz": 122.0,
            "duration_sec": 2.0,
            "preset_name": "Femenina Natural",
            "params": {
                "pitch_semitones": 9.0,
                "formant_shift": 1.19,
                "breathiness": 0.18,
                "chest_cut_db": 4.2,
                "presence_db": 2.6,
                "air_db": 2.2,
                "deesser": 0.38,
                "compression": 0.3,
                "dry_wet": 1.0,
                "output_gain_db": 0.5,
            },
        },
    )
    assert r.status_code == 200
    res = r.json()
    sid = res["session_id"]

    assert 105.0 <= res["before"]["f0_median_hz"] <= 145.0
    assert 185.0 <= res["after"]["f0_median_hz"] <= 255.0
    assert res["after"]["feminine_score"] > res["before"]["feminine_score"] + 25.0

    # Audio playback endpoints return valid WAV headers
    wav_orig = client.get(res["original_url"])
    wav_mod = client.get(res["modulated_url"])
    assert wav_orig.status_code == 200 and wav_orig.content[:4] == b"RIFF"
    assert wav_mod.status_code == 200 and wav_mod.content[:4] == b"RIFF"

    # Reprocess same session with soprano settings
    r2 = client.post(
        "/api/reprocess",
        json={
            "session_id": sid,
            "preset_name": "Soprano Clara",
            "params": {
                "pitch_semitones": 10.5,
                "formant_shift": 1.23,
                "breathiness": 0.22,
                "chest_cut_db": 5.0,
                "presence_db": 3.2,
                "air_db": 3.0,
                "deesser": 0.45,
                "compression": 0.32,
                "dry_wet": 1.0,
                "output_gain_db": 0.5,
            },
        },
    )
    assert r2.status_code == 200
    assert r2.json()["after"]["f0_median_hz"] > res["after"]["f0_median_hz"]

    # Clean up test session from history
    del_r = client.delete(f"/api/history/{sid}")
    assert del_r.status_code == 200


def test_upload_wav_processing(client: TestClient):
    wav_bytes = _make_harmonic_wav_bytes(f0_hz=125.0, duration_sec=1.2)
    params = {
        "pitch_semitones": 8.0,
        "formant_shift": 1.18,
        "breathiness": 0.15,
        "chest_cut_db": 3.5,
        "presence_db": 2.4,
        "air_db": 2.0,
        "deesser": 0.35,
        "compression": 0.25,
        "dry_wet": 1.0,
        "output_gain_db": 0.5,
    }
    r = client.post(
        "/api/process",
        files={"file": ("test_voice.wav", wav_bytes, "audio/wav")},
        data={"params_json": json.dumps(params), "preset_name": "Test Upload"},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["after"]["f0_median_hz"] > body["before"]["f0_median_hz"] + 55.0
    client.delete(f"/api/history/{body['session_id']}")


def test_pipewire_status_and_easyeffects_export(client: TestClient):
    st = client.get("/api/pipewire/status")
    assert st.status_code == 200
    assert "capabilities" in st.json()

    ee = client.post(
        "/api/easyeffects/export",
        json={"name": "Test_EE", "params": {"pitch_semitones": 6.5, "formant_shift": 1.17}},
    )
    assert ee.status_code == 200
    payload = ee.json()
    assert "input" in payload
    assert "pitch#0" in payload["input"]


def test_realtime_websocket_streaming(client: TestClient):
    sr = 48000
    t = np.arange(4096, dtype=np.float32) / sr
    chunk = (0.4 * np.sin(2.0 * np.pi * 125.0 * t)).astype(np.float32)

    with client.websocket_connect("/ws/realtime") as ws:
        ws.send_text(
            json.dumps(
                {
                    "type": "init",
                    "sample_rate": sr,
                    "params": {"pitch_semitones": 7.0, "formant_shift": 1.18},
                }
            )
        )
        ready = json.loads(ws.receive_text())
        assert ready["type"] == "ready"

        ws.send_bytes(chunk.tobytes())
        ws.send_bytes(chunk.tobytes())

        # Receive at least one modulated PCM binary frame back from Rust stream
        got_audio = False
        for _ in range(6):
            msg = ws.receive()
            if msg.get("bytes"):
                arr = np.frombuffer(msg["bytes"], dtype=np.float32)
                assert len(arr) > 0
                assert np.all(np.isfinite(arr))
                got_audio = True
                break
        assert got_audio, "Expected modulated PCM bytes from /ws/realtime"
