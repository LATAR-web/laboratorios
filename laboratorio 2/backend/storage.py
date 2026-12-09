"""SQLite persistence for custom voice presets and processing history (Laboratorio 2)."""

from __future__ import annotations

import json
import sqlite3
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

DATA_DIR = Path(__file__).resolve().parent / "data"
DB_PATH = DATA_DIR / "voxfemina_lab.db"


def _connect() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with _connect() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS custom_presets (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                params_json TEXT NOT NULL,
                created_at REAL NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS history (
                id TEXT PRIMARY KEY,
                label TEXT NOT NULL,
                preset_name TEXT NOT NULL,
                duration_sec REAL NOT NULL,
                f0_before_hz REAL NOT NULL,
                f0_after_hz REAL NOT NULL,
                feminine_score_after REAL NOT NULL,
                params_json TEXT NOT NULL,
                created_at REAL NOT NULL
            )
            """
        )
        conn.commit()


def list_custom_presets() -> List[Dict[str, Any]]:
    with _connect() as conn:
        rows = conn.execute(
            "SELECT id, name, description, params_json, created_at FROM custom_presets ORDER BY created_at DESC"
        ).fetchall()
    out = []
    for r in rows:
        out.append(
            {
                "id": r["id"],
                "name": r["name"],
                "tag": "Personalizado",
                "custom": True,
                "description": r["description"],
                "params": json.loads(r["params_json"]),
                "created_at": r["created_at"],
            }
        )
    return out


def save_custom_preset(preset_id: str, name: str, description: str, params: Dict[str, float]) -> Dict[str, Any]:
    now = time.time()
    with _connect() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO custom_presets (id, name, description, params_json, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (preset_id, name, description, json.dumps(params), now),
        )
        conn.commit()
    return {
        "id": preset_id,
        "name": name,
        "tag": "Personalizado",
        "custom": True,
        "description": description,
        "params": params,
        "created_at": now,
    }


def delete_custom_preset(preset_id: str) -> bool:
    with _connect() as conn:
        cur = conn.execute("DELETE FROM custom_presets WHERE id = ?", (preset_id,))
        conn.commit()
        return cur.rowcount > 0


def save_history(
    session_id: str,
    label: str,
    preset_name: str,
    duration_sec: float,
    f0_before_hz: float,
    f0_after_hz: float,
    feminine_score_after: float,
    params: Dict[str, float],
) -> None:
    now = time.time()
    with _connect() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO history
            (id, label, preset_name, duration_sec, f0_before_hz, f0_after_hz, feminine_score_after, params_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                session_id,
                label,
                preset_name,
                duration_sec,
                f0_before_hz,
                f0_after_hz,
                feminine_score_after,
                json.dumps(params),
                now,
            ),
        )
        conn.commit()


def list_history(limit: int = 30) -> List[Dict[str, Any]]:
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT id, label, preset_name, duration_sec, f0_before_hz, f0_after_hz,
                   feminine_score_after, params_json, created_at
            FROM history ORDER BY created_at DESC LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [
        {
            "id": r["id"],
            "label": r["label"],
            "preset_name": r["preset_name"],
            "duration_sec": r["duration_sec"],
            "f0_before_hz": r["f0_before_hz"],
            "f0_after_hz": r["f0_after_hz"],
            "feminine_score_after": r["feminine_score_after"],
            "params": json.loads(r["params_json"]),
            "created_at": r["created_at"],
        }
        for r in rows
    ]


def delete_history(session_id: str) -> bool:
    with _connect() as conn:
        cur = conn.execute("DELETE FROM history WHERE id = ?", (session_id,))
        conn.commit()
        return cur.rowcount > 0


def get_history_item(session_id: str) -> Optional[Dict[str, Any]]:
    with _connect() as conn:
        r = conn.execute(
            "SELECT id, label, preset_name, duration_sec, f0_before_hz, f0_after_hz, feminine_score_after, params_json, created_at FROM history WHERE id = ?",
            (session_id,),
        ).fetchone()
    if not r:
        return None
    return {
        "id": r["id"],
        "label": r["label"],
        "preset_name": r["preset_name"],
        "duration_sec": r["duration_sec"],
        "f0_before_hz": r["f0_before_hz"],
        "f0_after_hz": r["f0_after_hz"],
        "feminine_score_after": r["feminine_score_after"],
        "params": json.loads(r["params_json"]),
        "created_at": r["created_at"],
    }
