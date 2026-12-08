"""SQLite persistence for Laboratorio 1 analysis history and optional source PDFs."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any, Dict, List

DATA_DIR = Path(__file__).resolve().parent / "data"
DB_PATH = DATA_DIR / "lab_history.db"
PDF_UPLOADS_DIR = DATA_DIR / "uploaded_pdfs"


def init_db() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    PDF_UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS analyses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                filename TEXT NOT NULL,
                mode TEXT NOT NULL,
                language TEXT NOT NULL,
                word_count INTEGER NOT NULL,
                ai_percent REAL NOT NULL,
                verdict TEXT NOT NULL,
                forensic_alerts INTEGER NOT NULL,
                excerpt TEXT NOT NULL,
                report_json TEXT NOT NULL
            )
            """
        )
        conn.commit()


def save_analysis(text: str, report: Dict[str, Any], source_pdf_bytes: bytes | None = None) -> int:
    init_db()
    excerpt = " ".join(text.strip().split())[:180]
    word_count = int(report["engines"]["rust_stylometry"]["metrics"]["word_count"])
    alerts = len(report["engines"]["forensics"]["findings"])
    with sqlite3.connect(DB_PATH) as conn:
        cur = conn.execute(
            """
            INSERT INTO analyses
            (timestamp, filename, mode, language, word_count, ai_percent, verdict, forensic_alerts, excerpt, report_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                report["timestamp"],
                report["filename"],
                report["mode"],
                report["language"],
                word_count,
                float(report["overall_ai_percent"]),
                report["verdict"]["label"],
                alerts,
                excerpt,
                json.dumps(report, ensure_ascii=False),
            ),
        )
        conn.commit()
        item_id = int(cur.lastrowid)

    if source_pdf_bytes:
        pdf_path = PDF_UPLOADS_DIR / f"{item_id}.pdf"
        pdf_path.write_bytes(source_pdf_bytes)
    return item_id


def get_source_pdf(item_id: int) -> bytes | None:
    pdf_path = PDF_UPLOADS_DIR / f"{item_id}.pdf"
    if pdf_path.exists():
        return pdf_path.read_bytes()
    return None


def list_history(limit: int = 50) -> List[Dict[str, Any]]:
    init_db()
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            """
            SELECT id, timestamp, filename, mode, language, word_count, ai_percent, verdict, forensic_alerts, excerpt
            FROM analyses
            ORDER BY id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [dict(r) for r in rows]


def get_history_item(item_id: int) -> Dict[str, Any] | None:
    init_db()
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute("SELECT report_json FROM analyses WHERE id = ?", (item_id,)).fetchone()
    if not row:
        return None
    data = json.loads(row[0])
    data["history_id"] = item_id
    data["has_source_pdf"] = (PDF_UPLOADS_DIR / f"{item_id}.pdf").exists()
    return data


def clear_history() -> None:
    init_db()
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("DELETE FROM analyses")
        conn.commit()
    if PDF_UPLOADS_DIR.exists():
        for pdf_file in PDF_UPLOADS_DIR.glob("*.pdf"):
            pdf_file.unlink(missing_ok=True)
