"""Scientifically calibrated female voice presets (anti-chipmunk), F0 auto-calibrator, and EasyEffects builder."""

from __future__ import annotations

import math
from typing import Any, Dict, List

DEFAULT_PARAMS: Dict[str, float] = {
    "pitch_semitones": 4.6,
    "formant_shift": 1.07,
    "breathiness": 0.09,
    "chest_cut_db": 2.2,
    "presence_db": -2.6,
    "air_db": -0.8,
    "deesser": 0.58,
    "compression": 0.30,
    "dry_wet": 1.0,
    "output_gain_db": 0.8,
}

BUILTIN_PRESETS: List[Dict[str, Any]] = [
    {
        "id": "natural-female",
        "name": "Femenina Equilibrada (Sweet Spot)",
        "tag": "Recomendado",
        "target_f0_hz": 198,
        "description": "Punto exacto entre voz femenina y cero ardilla: +4.6 st, formantes 1.07x, aligera pecho (-2.2 dB) y corta el chillido nasal (-2.6 dB @ 2.8 kHz).",
        "params": {
            "pitch_semitones": 4.6,
            "formant_shift": 1.07,
            "breathiness": 0.09,
            "chest_cut_db": 2.2,
            "presence_db": -2.6,
            "air_db": -0.8,
            "deesser": 0.58,
            "compression": 0.30,
            "dry_wet": 1.0,
            "output_gain_db": 0.8,
        },
    },
    {
        "id": "female-strong-warm",
        "name": "Más Femenina (Cálida · +5.4 st)",
        "tag": "Más Mujer",
        "target_f0_hz": 210,
        "description": "Sube más hacia registro femenino (+5.4 st, formantes 1.10x) pero con fuerte control anti-ardilla (-3.2 dB en 2.8 kHz) y aire suave.",
        "params": {
            "pitch_semitones": 5.4,
            "formant_shift": 1.10,
            "breathiness": 0.11,
            "chest_cut_db": 2.8,
            "presence_db": -3.2,
            "air_db": -1.2,
            "deesser": 0.62,
            "compression": 0.32,
            "dry_wet": 1.0,
            "output_gain_db": 1.0,
        },
    },
    {
        "id": "female-contralto-real",
        "name": "Mujer Voz Grave / Contralto (+4.0 st)",
        "tag": "Muy Creíble",
        "target_f0_hz": 188,
        "description": "Voz de mujer adulta de tono medio-grave (+4.0 st, formantes 1.05x). Suena natural y femenina sin chillar.",
        "params": {
            "pitch_semitones": 4.0,
            "formant_shift": 1.05,
            "breathiness": 0.08,
            "chest_cut_db": 1.8,
            "presence_db": -2.4,
            "air_db": -0.8,
            "deesser": 0.55,
            "compression": 0.28,
            "dry_wet": 1.0,
            "output_gain_db": 0.7,
        },
    },
    {
        "id": "female-soft-airy",
        "name": "Femenina Suave / Dulce (+5.0 st)",
        "tag": "Suave / Aire",
        "target_f0_hz": 205,
        "description": "Más aire glótico (14%) y suavidad vocal (+5.0 st, formantes 1.08x) con corte nasal (-3.0 dB).",
        "params": {
            "pitch_semitones": 5.0,
            "formant_shift": 1.08,
            "breathiness": 0.14,
            "chest_cut_db": 2.6,
            "presence_db": -3.0,
            "air_db": -0.6,
            "deesser": 0.65,
            "compression": 0.36,
            "dry_wet": 1.0,
            "output_gain_db": 0.9,
        },
    },
    {
        "id": "female-high-controlled",
        "name": "Femenina Aguda Controlada (+6.2 st)",
        "tag": "Máximo DSP",
        "target_f0_hz": 222,
        "description": "Máximo empuje femenino en DSP (+6.2 st, formantes 1.11x) compensando el pico de ardilla (-3.8 dB @ 2.8 kHz).",
        "params": {
            "pitch_semitones": 6.2,
            "formant_shift": 1.11,
            "breathiness": 0.12,
            "chest_cut_db": 3.4,
            "presence_db": -3.8,
            "air_db": -1.6,
            "deesser": 0.68,
            "compression": 0.34,
            "dry_wet": 1.0,
            "output_gain_db": 1.0,
        },
    },
    {
        "id": "warm-human-low-formant",
        "name": "Andrógina Cálida (+3.2 st · 1.01x)",
        "tag": "Sutil",
        "target_f0_hz": 178,
        "description": "Punto suave de transición (+3.2 st, formantes 1.01x) sin nada de ardilla.",
        "params": {
            "pitch_semitones": 3.2,
            "formant_shift": 1.01,
            "breathiness": 0.05,
            "chest_cut_db": 1.0,
            "presence_db": -2.0,
            "air_db": -0.8,
            "deesser": 0.50,
            "compression": 0.25,
            "dry_wet": 1.0,
            "output_gain_db": 0.6,
        },
    },
]


def clamp_params(raw: Dict[str, Any]) -> Dict[str, float]:
    """Validate and clamp modulator parameters to safe DSP bounds."""
    bounds = {
        "pitch_semitones": (-12.0, 12.0),
        "formant_shift": (0.75, 1.40),
        "breathiness": (0.0, 1.0),
        "chest_cut_db": (0.0, 12.0),
        "presence_db": (-6.0, 10.0),
        "air_db": (-6.0, 10.0),
        "deesser": (0.0, 1.0),
        "compression": (0.0, 1.0),
        "dry_wet": (0.0, 1.0),
        "output_gain_db": (-12.0, 12.0),
    }
    clean: Dict[str, float] = {}
    for key, (lo, hi) in bounds.items():
        val = raw.get(key, DEFAULT_PARAMS[key])
        try:
            fval = float(val)
        except (TypeError, ValueError):
            fval = DEFAULT_PARAMS[key]
        if not math.isfinite(fval):
            fval = DEFAULT_PARAMS[key]
        clean[key] = round(max(lo, min(hi, fval)), 4)
    return clean


def auto_calibrate_params(source_f0_hz: float, target_profile: str = "natural") -> Dict[str, Any]:
    """Compute realistic anti-chipmunk pitch semitones & formant ratio tailored to the speaker's F0."""
    src_f0 = max(75.0, min(320.0, float(source_f0_hz)))

    targets = {
        "contralto": (185.0, 1.07, 0.09, 2.0, 1.3, 1.0),
        "natural": (198.0, 1.11, 0.11, 2.5, 1.8, 1.3),
        "soprano": (222.0, 1.15, 0.15, 3.4, 2.3, 1.8),
        "juvenil": (240.0, 1.17, 0.16, 4.0, 2.6, 2.0),
    }
    target_f0, base_formant, breath, chest_cut, presence, air = targets.get(
        target_profile, targets["natural"]
    )

    semitones = 12.0 * math.log2(target_f0 / src_f0)
    # Keep within realistic non-chipmunk range
    semitones = max(-4.0, min(9.5, semitones))

    if src_f0 < 115.0:
        formant = min(1.17, base_formant + 0.03)
        chest_cut = min(5.0, chest_cut + 1.0)
    elif src_f0 > 148.0:
        formant = max(1.05, base_formant - 0.03)
        chest_cut = max(1.4, chest_cut - 0.8)
    else:
        formant = base_formant

    params = clamp_params({
        "pitch_semitones": round(semitones, 2),
        "formant_shift": round(formant, 3),
        "breathiness": breath,
        "chest_cut_db": chest_cut,
        "presence_db": presence,
        "air_db": air,
        "deesser": 0.42,
        "compression": 0.30,
        "dry_wet": 1.0,
        "output_gain_db": 0.5,
    })

    return {
        "source_f0_hz": round(src_f0, 1),
        "target_f0_hz": target_f0,
        "profile": target_profile,
        "params": params,
        "notes": (
            f"Calibrado anti-ardilla para tu F0 base ({round(src_f0, 1)} Hz) → {int(target_f0)} Hz "
            f"({params['pitch_semitones']:+.2f} st) con formantes {params['formant_shift']:.2f}x."
        ),
    }


def build_easyeffects_preset(params: Dict[str, float], name: str = "VoxFemina_Lab2") -> Dict[str, Any]:
    """Generate a ready-to-import EasyEffects Input JSON preset approximating the current DSP settings."""
    p = clamp_params(params)
    semitones = int(round(p["pitch_semitones"]))
    cents = int(round((p["pitch_semitones"] - semitones) * 100))

    return {
        "input": {
            "blocklist": [],
            "plugins_order": [
                "filter#0",
                "pitch#0",
                "equalizer#0",
                "deesser#0",
                "compressor#0",
                "limiter#0",
            ],
            "filter#0": {
                "bypass": False,
                "frequency": 105.0,
                "gain": 0.0,
                "input-gain": 0.0,
                "mode": "RLC (BT)",
                "output-gain": 0.0,
                "quality": 0.707,
                "slope": "x2",
                "type": "High-pass",
            },
            "pitch#0": {
                "anti-aliasing": False,
                "bypass": False,
                "cents": cents,
                "formant-preserving": True,
                "input-gain": 0.0,
                "mode": "HighConsistency",
                "octaves": 0,
                "output-gain": 0.0,
                "quick-seek": False,
                "rate-difference": 0.0,
                "semitones": semitones,
                "sequence-length": 40,
                "seek-window": 15,
                "overlap-length": 8,
            },
            "equalizer#0": {
                "balance": 0.0,
                "bypass": False,
                "input-gain": 0.0,
                "left": {
                    "band0": {"frequency": 185.0, "gain": -round(p["chest_cut_db"], 2), "mode": "RLC (BT)", "q": 1.15, "type": "Bell"},
                    "band1": {"frequency": 3350.0, "gain": round(p["presence_db"], 2), "mode": "RLC (BT)", "q": 1.05, "type": "Bell"},
                    "band2": {"frequency": 7800.0, "gain": round(p["air_db"], 2), "mode": "RLC (BT)", "q": 0.8, "type": "Hi-shelf"},
                },
                "mode": "IIR",
                "num-bands": 3,
                "output-gain": round(p["output_gain_db"], 2),
                "pitch-left": 0.0,
                "pitch-right": 0.0,
                "right": {
                    "band0": {"frequency": 185.0, "gain": -round(p["chest_cut_db"], 2), "mode": "RLC (BT)", "q": 1.15, "type": "Bell"},
                    "band1": {"frequency": 3350.0, "gain": round(p["presence_db"], 2), "mode": "RLC (BT)", "q": 1.05, "type": "Bell"},
                    "band2": {"frequency": 7800.0, "gain": round(p["air_db"], 2), "mode": "RLC (BT)", "q": 0.8, "type": "Hi-shelf"},
                },
                "split-channels": False,
            },
            "deesser#0": {
                "bypass": p["deesser"] < 0.05,
                "detection": "RMS",
                "f1-freq": 5500.0,
                "f1-level": 0.0,
                "f2-freq": 7200.0,
                "f2-level": round(-10.0 * p["deesser"], 2),
                "f2-q": 1.5,
                "input-gain": 0.0,
                "laxity": 15,
                "makeup": 0.0,
                "mode": "Split",
                "output-gain": 0.0,
                "ratio": round(2.0 + 4.0 * p["deesser"], 2),
                "sc-listen": False,
                "threshold": -22.0,
            },
            "compressor#0": {
                "attack": 8.0,
                "boost-amount": round(3.0 * p["compression"], 2),
                "boost-threshold": -60.0,
                "bypass": p["compression"] < 0.05,
                "dry": -100.0,
                "input-gain": 0.0,
                "knee": -6.0,
                "makeup": round(2.5 * p["compression"], 2),
                "mode": "Downward",
                "output-gain": 0.0,
                "ratio": round(1.5 + 3.0 * p["compression"], 2),
                "release": 110.0,
                "release-threshold": -100.0,
                "threshold": round(-18.0 - 6.0 * p["compression"], 2),
                "wet": 0.0,
            },
            "limiter#0": {
                "alr": False,
                "attack": 2.0,
                "bypass": False,
                "dithering": "None",
                "gain-boost": False,
                "input-gain": 0.0,
                "lookahead": 3.0,
                "mode": "Herm Thin",
                "output-gain": 0.0,
                "oversampling": "None",
                "release": 30.0,
                "threshold": -0.5,
            },
            "_meta": {
                "generator": "VoxFemina Lab (Laboratorio 2)",
                "preset_name": name,
            },
        }
    }
