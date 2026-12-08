"""End-to-end automated test suite for Laboratorio 1 (LabIA)."""

from __future__ import annotations

import io
import sys
from pathlib import Path

import docx
from fastapi.testclient import TestClient

LAB_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(LAB_ROOT / "backend"))

from core.analyzer import analyze_submission, compare_authorship
from core.rust_bridge import run_rust_core
import main as backend_main


HUMAN_ES = (
    "El viernes pasado intentamos calibrar el sensor de temperatura del laboratorio de física "
    "y la verdad fue un relajo. La primera placa tenía un pin medio suelto y tiraba lecturas "
    "de -40 grados en pleno salón. ¿Te imaginas? Cambiamos el cableado, soldamos otra vez las "
    "terminales y ahí sí marcó 23.4 grados, bastante cerca del termómetro de mercurio que nos "
    "prestó la profe."
)

AI_ES = (
    "En la actualidad, la implementación de sensores inteligentes en entornos educativos "
    "representa un pilar fundamental para fortalecer la precisión experimental y optimizar "
    "la recopilación de datos científicos. Cabe destacar que la calibración sistemática de los "
    "instrumentos resulta imprescindible para garantizar mediciones confiables y reproducibles. "
    "Asimismo, es importante señalar que la integración tecnológica fomenta el pensamiento "
    "analítico de los estudiantes. En conclusión, adoptar un enfoque integral y riguroso juega "
    "un papel crucial en la formación académica contemporánea."
)

HOMOGLYPH_EVASION = (
    "En la actu\u0430lidad, este trab\u0430jo emple\u0430 trucos\u200B invisibles\u200B "
    "y esp\u0430cios\u202Festrechos\u200B para intentar evadir sistemas automáticos de "
    "evaluación académica. Cabe destacar que resulta fundamental analizar los caracteres Unicode."
)

AI_PYTHON_CODE = '''"""Module for calculating student averages."""
from typing import List


def calculate_average(input_data: List[float]) -> float:
    """Calculate arithmetic mean.

    Args:
        input_data: List of floats.

    Returns:
        Average value.
    """
    # Check if input list is empty
    if not input_data:
        raise ValueError("Empty input")
    # Initialize sum
    total = sum(input_data)
    # Calculate result
    result = total / len(input_data)
    # Return the result
    return result


# Example usage
if __name__ == "__main__":
    print(calculate_average([9.0, 8.5, 9.5]))
'''


def test_rust_core_runs_and_returns_expected_schema():
    res = run_rust_core(HUMAN_ES)
    assert res["engine"] == "rust-stylometry-core"
    assert res["stylometry"]["word_count"] > 40
    assert 0.0 <= res["stylometry"]["stylometry_ai_score"] <= 1.0
    assert len(res["sentences"]) >= 3


def test_distinguishes_human_vs_ai_spanish():
    res_h = analyze_submission(HUMAN_ES, mode="prose", filename="humano.txt")
    res_ai = analyze_submission(AI_ES, mode="prose", filename="ia.txt")
    assert res_ai["overall_ai_percent"] > res_h["overall_ai_percent"] + 25.0
    assert res_ai["overall_ai_percent"] >= 65.0
    assert res_h["overall_ai_percent"] <= 48.0


def test_detects_unicode_homoglyph_and_zero_width_evasion():
    res = analyze_submission(HOMOGLYPH_EVASION, mode="prose", filename="evasion.txt")
    foren = res["engines"]["forensics"]
    assert foren["unicode_counts"]["homoglyphs"] >= 4
    assert foren["unicode_counts"]["zero_width"] >= 3
    assert foren["unicode_counts"]["narrow_nbsp"] >= 1
    codes = {f["code"] for f in foren["findings"]}
    assert "HOMOGLYPH_EVASION" in codes
    assert "ZERO_WIDTH_CHARS" in codes


HUMAN_PYTHON_CODE = '''import csv, sys

def leer_notas(ruta):
    filas = []
    with open(ruta, encoding="utf-8") as f:
        for row in csv.reader(f):
            if not row or row[0].startswith("#"):
                continue
            filas.append(float(row[1]))
    return sum(filas) / len(filas) if filas else 0.0

print(leer_notas(sys.argv[1]))
'''


def test_code_analyzer_detects_ai_python_patterns():
    res_ai = analyze_submission(AI_PYTHON_CODE, mode="auto", filename="tarea.py")
    res_hum = analyze_submission(HUMAN_PYTHON_CODE, mode="auto", filename="script_alumno.py")
    assert res_ai["mode"] == "code"
    assert res_hum["mode"] == "code"
    code_ai = res_ai["engines"]["code_analysis"]
    code_hum = res_hum["engines"]["code_analysis"]
    assert code_ai is not None and code_hum is not None
    assert code_ai["ast_metrics"]["parsed_python_ast"] is True
    assert code_ai["code_ai_score"] >= 0.68
    assert code_hum["code_ai_score"] <= 0.35


def test_authorship_comparator_flags_style_jump():
    comp = compare_authorship(HUMAN_ES, AI_ES)
    assert comp["submission_summary"]["ai_percent"] > comp["baseline_summary"]["ai_percent"] + 20.0
    assert comp["stylometric_distance"] > 2.0
    assert len(comp["deltas"]) >= 5


def test_fastapi_endpoints_and_docx_forensics():
    with TestClient(backend_main.app) as client:
        r_health = client.get("/api/health")
        assert r_health.status_code == 200
        assert r_health.json()["model_ready"] is True

        r_idx = client.get("/")
        assert r_idx.status_code == 200
        assert "LabIA" in r_idx.text

        r_text = client.post("/api/analyze/text", json={"text": AI_ES, "mode": "prose", "save": True})
        assert r_text.status_code == 200
        body = r_text.json()
        assert body["overall_ai_percent"] >= 65.0
        assert "markdown_report" in body

        # Generate an in-memory .docx file with 350+ words and revision=1
        d = docx.Document()
        d.core_properties.author = "Estudiante Prueba"
        d.core_properties.revision = 1
        for _ in range(5):
            d.add_paragraph(AI_ES)
        buf = io.BytesIO()
        d.save(buf)
        buf.seek(0)

        r_file = client.post(
            "/api/analyze/file",
            files={"file": ("ensayo_entregado.docx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
            data={"mode": "auto", "save": "false"},
        )
        assert r_file.status_code == 200
        file_body = r_file.json()
        assert file_body["metadata"]["format"] == "docx"
        finding_codes = {f["code"] for f in file_body["engines"]["forensics"]["findings"]}
        assert "DOCX_SINGLE_REVISION" in finding_codes

        r_model = client.get("/api/model/info")
        assert r_model.status_code == 200
        metrics = r_model.json()["metrics"]
        assert metrics["accuracy"] >= 0.80
        assert metrics["roc_auc"] >= 0.85

        r_hist = client.get("/api/history")
        assert r_hist.status_code == 200
        assert len(r_hist.json()["items"]) >= 1


def test_pdf_markup_and_generated_pdf_reports():
    from pypdf import PdfReader
    from reportlab.lib.pagesizes import LETTER
    from reportlab.pdfgen import canvas as rl_canvas

    # 1) Create a real in-memory PDF document with mixed human + AI paragraphs
    pdf_buf = io.BytesIO()
    c = rl_canvas.Canvas(pdf_buf, pagesize=LETTER)
    c.setFont("Helvetica", 11)
    y = 740
    lines = [
        "Informe de Practica Universitaria",
        "",
        "En la actualidad, la inteligencia artificial se ha consolidado como un pilar fundamental",
        "en el ambito educativo contemporaneo. Cabe destacar que su implementacion ofrece",
        "oportunidades sin precedentes para optimizar procesos y personalizar el aprendizaje.",
        "En conclusion, adoptar un enfoque integral juega un papel crucial en la sociedad.",
        "",
        "El martes pasado corrimos las pruebas en el laboratorio y el sensor fallo dos veces.",
    ]
    for ln in lines:
        c.drawString(56, y, ln)
        y -= 18
    c.showPage()
    c.save()
    sample_pdf_bytes = pdf_buf.getvalue()

    with TestClient(backend_main.app) as client:
        # Upload PDF to /api/analyze/file
        r_upload = client.post(
            "/api/analyze/file",
            files={"file": ("trabajo_alumno.pdf", sample_pdf_bytes, "application/pdf")},
            data={"mode": "prose", "save": "true"},
        )
        assert r_upload.status_code == 200
        rep = r_upload.json()
        assert rep["has_source_pdf"] is True
        assert rep["history_id"] is not None
        assert len(rep["flagged_parts"]) >= 1
        assert rep["flagged_parts"][0]["page"] == 1
        assert len(rep["flagged_parts"][0]["reasons"]) >= 1

        hist_id = rep["history_id"]

        # 2) Download MARKED-UP original PDF (style=markup / style=auto)
        r_markup = client.get(f"/api/report/{hist_id}/pdf?style=markup")
        assert r_markup.status_code == 200
        assert r_markup.headers["content-type"] == "application/pdf"
        assert r_markup.content.startswith(b"%PDF-")

        marked_reader = PdfReader(io.BytesIO(r_markup.content))
        # Original 1 page + at least 1 appended diagnostic page
        assert len(marked_reader.pages) >= 2
        # Original page should have interactive sticky-note annotations explaining WHY
        annots = marked_reader.pages[0].get("/Annots")
        assert annots is not None and len(annots) >= 1
        # Appended pages should explain what parts & why
        appendix_text = "\n".join((p.extract_text() or "") for p in marked_reader.pages[1:])
        assert "Detectadas y Por Qu" in appendix_text or "Por qu" in appendix_text

        # 3) Download STANDALONE GENERATED PDF report (style=report)
        r_gen = client.get(f"/api/report/{hist_id}/pdf?style=report")
        assert r_gen.status_code == 200
        assert r_gen.content.startswith(b"%PDF-")
        gen_reader = PdfReader(io.BytesIO(r_gen.content))
        gen_text = "\n".join((p.extract_text() or "") for p in gen_reader.pages)
        assert "Texto Completo Rayado" in gen_text
        assert "Detectadas y Por Qu" in gen_text

        # 4) Direct POST /api/report/pdf for unsaved text analysis
        r_post_pdf = client.post("/api/report/pdf", json=rep)
        assert r_post_pdf.status_code == 200
        assert r_post_pdf.content.startswith(b"%PDF-")
