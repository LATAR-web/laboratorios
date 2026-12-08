"""Master Ensemble Analyzer: fuses Rust core, Python ML, Discourse/LM, Forensics & Code engines."""

from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any, Dict, List

import numpy as np

from .code_analyzer import analyze_code, looks_like_code
from .discourse_analyzer import analyze_discourse, score_sentence_discourse
from .ml_engine import extract_numeric_vector, ml_engine
from .rust_bridge import run_rust_core


def _verdict_from_score(score: float) -> Dict[str, str]:
    pct = score * 100.0
    if pct >= 68.0:
        return {
            "label": "Alta Probabilidad de IA",
            "level": "high",
            "summary": "Múltiples indicadores estadísticos, léxicos y estructurales coinciden con texto generado por modelos de lenguaje.",
        }
    if pct >= 42.0:
        return {
            "label": "Mixto / Posible Edición con IA",
            "level": "medium",
            "summary": "El trabajo presenta señales mixtas; podría ser redacción humana muy formal o texto asistido/editado parcialmente con IA.",
        }
    return {
        "label": "Probablemente Humano",
        "level": "low",
        "summary": "La variabilidad estilística (burstiness), entropía y marcadores discursivos son consistentes con autoría humana.",
    }


def _confidence_assessment(word_count: int, engine_scores: List[float]) -> Dict[str, Any]:
    """Computes scientific confidence & warns about short texts or engine disagreement."""
    warnings: List[str] = []
    if word_count < 35:
        level = "baja"
        conf_val = 0.35
        warnings.append(
            f"Texto muy corto ({word_count} palabras). Los detectores de IA pierden fiabilidad por debajo de 60 palabras."
        )
    elif word_count < 70:
        level = "media"
        conf_val = 0.65
        warnings.append(
            f"Extensión moderada ({word_count} palabras). Para evaluaciones formales se recomienda analizar al menos 100 palabras."
        )
    else:
        level = "alta"
        conf_val = 0.88

    if len(engine_scores) >= 2:
        spread = max(engine_scores) - min(engine_scores)
        if spread > 0.42:
            conf_val = max(0.30, conf_val - 0.20)
            level = "media" if level == "alta" else "baja"
            warnings.append(
                "Discrepancia notable entre motores (estilometría vs. ML/discurso): revisar manualmente el mapa de oraciones."
            )

    warnings.append(
        "ADVERTENCIA: Este detector NO es seguro ni concluyente. Da falsos positivos (puede marcar texto humano como IA) y ningún detector de IA funciona al 100%. Úsalo únicamente como apoyo orientativo."
    )
    return {
        "level": level,
        "score": round(conf_val, 2),
        "warnings": warnings,
    }


CONFUSABLE_CHARS = set(
    "\u0430\u0435\u043e\u0440\u0441\u0445\u0443\u0456\u0458\u0455"
    "\u0410\u0412\u0415\u041a\u041c\u041d\u041e\u0420\u0421\u0422\u0425"
    "\u0391\u0392\u0395\u0396\u0397\u0399\u039a\u039c\u039d\u039f\u03a1\u03a4\u03bf"
)
ZERO_WIDTH_CHARS = {"\u200b", "\u200c", "\u200d", "\ufeff", "\u2060", "\u180e"}


def _page_for_offset(start_idx: int, page_spans: List[Dict[str, int]] | None) -> int | None:
    if not page_spans:
        return None
    for sp in page_spans:
        if sp["start"] <= start_idx <= sp["end"] + 2:
            return int(sp["page"])
    return int(page_spans[-1]["page"])


def _sentence_forensic_signals(s_txt: str) -> tuple[float, List[str]]:
    reasons: List[str] = []
    boost = 0.0
    homos = sum(1 for c in s_txt if c in CONFUSABLE_CHARS)
    if homos > 0:
        boost += 0.30
        reasons.append(
            f"Contiene {homos} caracter(es) cirílicos/griegos camuflados (homoglifos) para evadir detectores"
        )
    zw = sum(1 for c in s_txt if c in ZERO_WIDTH_CHARS)
    if zw > 0:
        boost += 0.22
        reasons.append(f"Contiene {zw} caracter(es) invisibles Zero-Width (marca de agua u ofuscación)")
    if "\u202f" in s_txt:
        boost += 0.14
        reasons.append("Contiene espacio estrecho sin salto (U+202F), artefacto frecuente al copiar de chats LLM")
    if "\u00ad" in s_txt:
        boost += 0.12
        reasons.append("Contiene guiones suaves invisibles (U+00AD)")
    if s_txt.count("—") >= 2:
        boost += 0.10
        reasons.append("Uso repetido de raya tipográfica (—), rasgo estilístico frecuente en LLM")
    return boost, reasons


def analyze_submission(
    text: str,
    mode: str = "auto",
    filename: str | None = None,
    metadata: Dict[str, Any] | None = None,
    metadata_findings: List[Dict[str, Any]] | None = None,
    page_spans: List[Dict[str, int]] | None = None,
) -> Dict[str, Any]:
    """Runs the complete polyglot detection pipeline on a text or extracted document."""
    cleaned = text.strip()
    if not cleaned:
        raise ValueError("El texto a analizar está vacío.")

    if not ml_engine.is_trained:
        ml_engine.train()

    # Determine mode (prose vs code)
    effective_mode = mode
    if mode == "auto":
        effective_mode = "code" if looks_like_code(cleaned) else "prose"

    # 1) Rust high-performance stylometry & Unicode forensics
    rust_report = run_rust_core(cleaned)
    stylo = rust_report["stylometry"]
    forensics = rust_report["forensics"]

    # Merge document metadata findings into forensics
    all_findings = list(forensics.get("findings", []))
    meta_risk_boost = 0.0
    if metadata_findings:
        all_findings.extend(metadata_findings)
        for mf in metadata_findings:
            if mf.get("severity") == "high":
                meta_risk_boost += 0.25
            elif mf.get("severity") == "medium":
                meta_risk_boost += 0.14
            else:
                meta_risk_boost += 0.05

    combined_forensic_risk = min(1.0, float(forensics["forensic_risk_score"]) + meta_risk_boost)

    # 2) Bilingual discourse + N-gram LM perplexity
    discourse_report = analyze_discourse(cleaned, lm_model=ml_engine.lm_model)

    # 3) Python scikit-learn ML ensemble
    ml_scores = ml_engine.predict(cleaned, rust_report, discourse_report)

    # 4) Optional Source Code Analyzer
    code_report = analyze_code(cleaned) if effective_mode == "code" else None

    # 5) Calibrated Fusion
    stylo_score = float(stylo["stylometry_ai_score"])
    ml_score = float(ml_scores["ml_ensemble_prob"])
    disc_score = float(discourse_report["discourse_ai_score"])

    if effective_mode == "code" and code_report is not None:
        code_score = float(code_report["code_ai_score"])
        raw_final = (
            0.55 * code_score
            + 0.20 * stylo_score
            + 0.15 * ml_score
            + 0.10 * combined_forensic_risk
        )
        engine_scores = [code_score, stylo_score, ml_score]
    else:
        raw_final = (
            0.46 * ml_score
            + 0.28 * disc_score
            + 0.26 * stylo_score
        )
        # Forensic evasion/watermark boost (e.g. homoglyphs or zero-width obfuscation strongly raises suspicion)
        if combined_forensic_risk >= 0.30:
            raw_final = min(0.99, raw_final + 0.18 * combined_forensic_risk)
        engine_scores = [ml_score, disc_score, stylo_score]

    final_score = max(0.01, min(0.99, raw_final))
    verdict = _verdict_from_score(final_score)
    confidence = _confidence_assessment(int(stylo["word_count"]), engine_scores)

    # 6) Per-sentence heatmap & detailed "qué partes y por qué" diagnostics
    lang = discourse_report["language"]
    avg_doc_slen = float(stylo["avg_sentence_length"])
    annotated_sentences: List[Dict[str, Any]] = []
    flagged_parts: List[Dict[str, Any]] = []
    callout_counter = 0

    for sent in rust_report.get("sentences", []):
        s_txt = sent["text"]
        s_uniformity = float(sent["local_uniformity_score"])
        disc_boost, reasons = score_sentence_discourse(s_txt, lang)
        foren_boost, foren_reasons = _sentence_forensic_signals(s_txt)
        lm_sent_info = ml_engine.lm_model.score_text(s_txt)
        lm_sent = lm_sent_info["lm_ai_score"]

        # Blend document prior gently with sentence-specific signals
        sent_score = (
            0.34 * s_uniformity
            + 0.28 * lm_sent
            + 0.20 * final_score
            + disc_boost
            + foren_boost
        )
        sent_score = max(0.02, min(0.98, sent_score))

        all_reasons: List[str] = []
        all_reasons.extend(foren_reasons)
        all_reasons.extend(reasons)

        if lm_sent >= 0.68:
            all_reasons.append(
                f"Transiciones léxicas altamente predecibles según el modelo n-gram (perplejidad proxy baja: {lm_sent_info['perplexity_proxy']})"
            )
        if s_uniformity >= 0.62:
            all_reasons.append(
                f"Cadencia y extensión uniformes ({sent['word_count']} palabras frente a una media documental de {avg_doc_slen:.1f})"
            )
        if float(sent["avg_word_len"]) >= 5.5 and int(sent["word_count"]) >= 8:
            all_reasons.append(
                f"Densidad léxica formal elevada ({float(sent['avg_word_len']):.1f} caracteres/palabra en promedio)"
            )
        if effective_mode == "code" and code_report is not None:
            for sig in code_report.get("matched_signals", []):
                sample_tok = str(sig.get("sample", ""))
                if sample_tok and sample_tok in s_txt:
                    all_reasons.append(f"Código IA: {sig['signal']} ({sample_tok})")
        if not all_reasons:
            all_reasons.append("Patrón estilístico dentro de rango normal")

        band = "high" if sent_score >= 0.66 else ("medium" if sent_score >= 0.46 else "low")
        page_num = _page_for_offset(int(sent["start"]), page_spans)

        callout_id: int | None = None
        if band in ("high", "medium"):
            callout_counter += 1
            callout_id = callout_counter

        entry = {
            "index": sent["index"],
            "callout_id": callout_id,
            "page": page_num,
            "text": s_txt,
            "start": sent["start"],
            "end": sent["end"],
            "word_count": sent["word_count"],
            "score": round(sent_score, 4),
            "percent": round(sent_score * 100.0, 1),
            "band": band,
            "reasons": all_reasons[:5],
        }
        annotated_sentences.append(entry)
        if callout_id is not None:
            flagged_parts.append(entry)

    report = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "filename": filename or "Entrada directa",
        "mode": effective_mode,
        "language": lang,
        "has_source_pdf": (metadata or {}).get("format") == "pdf",
        "overall_ai_probability": round(final_score, 4),
        "overall_ai_percent": round(final_score * 100.0, 1),
        "verdict": verdict,
        "confidence": confidence,
        "engines": {
            "rust_stylometry": {
                "score": round(stylo_score, 4),
                "percent": round(stylo_score * 100.0, 1),
                "metrics": stylo,
            },
            "python_ml": {
                "score": round(ml_score, 4),
                "percent": round(ml_score * 100.0, 1),
                "details": ml_scores,
            },
            "discourse_and_lm": {
                "score": round(disc_score, 4),
                "percent": round(disc_score * 100.0, 1),
                "details": discourse_report,
            },
            "forensics": {
                "risk_score": round(combined_forensic_risk, 4),
                "percent": round(combined_forensic_risk * 100.0, 1),
                "unicode_counts": {
                    "zero_width": forensics["zero_width_count"],
                    "soft_hyphen": forensics["soft_hyphen_count"],
                    "narrow_nbsp": forensics["narrow_nbsp_count"],
                    "homoglyphs": forensics["homoglyph_count"],
                    "em_dashes": forensics["em_dash_count"],
                    "bidi_controls": forensics["bidi_control_count"],
                },
                "homoglyph_words": forensics.get("homoglyph_words", []),
                "findings": all_findings,
            },
            "code_analysis": code_report,
        },
        "metadata": metadata or {"format": "direct_input", "size_bytes": len(cleaned.encode("utf-8"))},
        "sentences": annotated_sentences,
        "flagged_parts": flagged_parts,
    }
    report["markdown_report"] = build_markdown_report(report)
    return report


def compare_authorship(baseline_text: str, submission_text: str) -> Dict[str, Any]:
    """Compares a known baseline sample against a submitted work using stylometric vector distance."""
    base_res = analyze_submission(baseline_text, mode="prose", filename="Muestra base")
    sub_res = analyze_submission(submission_text, mode="prose", filename="Trabajo entregado")

    r_base = run_rust_core(baseline_text)
    r_sub = run_rust_core(submission_text)
    d_base = analyze_discourse(baseline_text, lm_model=None)
    d_sub = analyze_discourse(submission_text, lm_model=None)

    v_base = extract_numeric_vector(r_base, d_base)
    v_sub = extract_numeric_vector(r_sub, d_sub)

    # Standardize using the trained scaler for fair distance across feature scales
    if ml_engine.is_trained:
        vb_s = ml_engine.scaler.transform(v_base.reshape(1, -1))[0]
        vs_s = ml_engine.scaler.transform(v_sub.reshape(1, -1))[0]
    else:
        vb_s, vs_s = v_base, v_sub

    denom = float(np.linalg.norm(vb_s) * np.linalg.norm(vs_s))
    cosine_sim = float(np.dot(vb_s, vs_s) / denom) if denom > 1e-9 else 0.0
    # Map cosine similarity [-1, 1] -> style consistency [0, 100]
    style_consistency_pct = round(((cosine_sim + 1.0) / 2.0) * 100.0, 1)
    euclid = float(np.linalg.norm(vb_s - vs_s))

    sb = r_base["stylometry"]
    ss = r_sub["stylometry"]
    deltas = [
        {
            "metric": "Burstiness (variación de oraciones)",
            "baseline": round(sb["burstiness"], 3),
            "submission": round(ss["burstiness"], 3),
            "delta": round(ss["burstiness"] - sb["burstiness"], 3),
        },
        {
            "metric": "Longitud media de oración (palabras)",
            "baseline": round(sb["avg_sentence_length"], 2),
            "submission": round(ss["avg_sentence_length"], 2),
            "delta": round(ss["avg_sentence_length"] - sb["avg_sentence_length"], 2),
        },
        {
            "metric": "Longitud media de palabra (caracteres)",
            "baseline": round(sb["avg_word_length"], 2),
            "submission": round(ss["avg_word_length"], 2),
            "delta": round(ss["avg_word_length"] - sb["avg_word_length"], 2),
        },
        {
            "metric": "Riqueza léxica (MATTR)",
            "baseline": round(sb["mattr"], 3),
            "submission": round(ss["mattr"], 3),
            "delta": round(ss["mattr"] - sb["mattr"], 3),
        },
        {
            "metric": "Ratio de compresión LZW",
            "baseline": round(sb["lzw_compression_ratio"], 3),
            "submission": round(ss["lzw_compression_ratio"], 3),
            "delta": round(ss["lzw_compression_ratio"] - sb["lzw_compression_ratio"], 3),
        },
        {
            "metric": "Probabilidad IA (%)",
            "baseline": base_res["overall_ai_percent"],
            "submission": sub_res["overall_ai_percent"],
            "delta": round(sub_res["overall_ai_percent"] - base_res["overall_ai_percent"], 1),
        },
    ]

    ai_jump = sub_res["overall_ai_percent"] - base_res["overall_ai_percent"]
    if style_consistency_pct < 55.0 and ai_jump >= 25.0:
        assessment = "Salto estilístico fuerte: el trabajo entregado diverge notablemente del estilo base y eleva fuertemente las señales de IA."
        risk = "high"
    elif style_consistency_pct < 70.0 or ai_jump >= 18.0:
        assessment = "Divergencia moderada: existen cambios apreciables en cadencia y vocabulario respecto a la muestra base."
        risk = "medium"
    else:
        assessment = "Estilo consistente: las huellas estilométricas del trabajo entregado son coherentes con la muestra de referencia."
        risk = "low"

    return {
        "style_consistency_percent": style_consistency_pct,
        "cosine_similarity": round(cosine_sim, 4),
        "stylometric_distance": round(euclid, 3),
        "risk_level": risk,
        "assessment": assessment,
        "baseline_summary": {
            "ai_percent": base_res["overall_ai_percent"],
            "verdict": base_res["verdict"]["label"],
            "word_count": sb["word_count"],
        },
        "submission_summary": {
            "ai_percent": sub_res["overall_ai_percent"],
            "verdict": sub_res["verdict"]["label"],
            "word_count": ss["word_count"],
        },
        "deltas": deltas,
    }


def build_markdown_report(report: Dict[str, Any]) -> str:
    stylo = report["engines"]["rust_stylometry"]["metrics"]
    forensics = report["engines"]["forensics"]
    disc = report["engines"]["discourse_and_lm"]["details"]
    lines = [
        "# Reporte Forense de Detección de IA — LabIA (Laboratorio 1)",
        "",
        f"- **Archivo / Origen:** {report['filename']}",
        f"- **Fecha (UTC):** {report['timestamp']}",
        f"- **Modo:** {report['mode']} | **Idioma detectado:** {report['language'].upper()}",
        f"- **Probabilidad estimada de IA:** **{report['overall_ai_percent']}%** ({report['verdict']['label']})",
        f"- **Nivel de confianza:** {report['confidence']['level'].upper()} ({int(report['confidence']['score'] * 100)}%)",
        "",
        "## Desglose por Motor",
        f"- **Motor Rust (Estilometría & Entropía):** {report['engines']['rust_stylometry']['percent']}%",
        f"- **Motor Python ML (Ensemble TF-IDF + ExtraTrees):** {report['engines']['python_ml']['percent']}%",
        f"- **Discurso Bilingüe & Perplejidad N-gram:** {report['engines']['discourse_and_lm']['percent']}%",
        f"- **Riesgo Forense (Unicode / Metadatos):** {forensics['percent']}%",
        "",
        "## Métricas Estilométricas Clave (Rust Core)",
        f"- Palabras: {stylo['word_count']} | Oraciones: {stylo['sentence_count']} | Párrafos: {stylo['paragraph_count']}",
        f"- Burstiness (CV longitud de oración): `{stylo['burstiness']:.3f}`",
        f"- Entropía Shannon (palabras): `{stylo['word_entropy']:.3f} bits` | Varianza ventana deslizante: `{stylo['sliding_entropy_std']:.3f}`",
        f"- Compresibilidad LZW: `{stylo['lzw_compression_ratio']:.3f}`",
        f"- Riqueza léxica MATTR: `{stylo['mattr']:.3f}` | Hapax ratio: `{stylo['hapax_ratio']:.3f}`",
        "",
    ]
    if forensics["findings"]:
        lines.append("## Alertas Forenses")
        for f in forensics["findings"]:
            lines.append(f"- **[{f['severity'].upper()}] {f['title']}**: {f['detail']}")
        lines.append("")
    if disc["matched_markers"]:
        lines.append("## Marcadores Discursivos Detectados")
        for m in disc["matched_markers"][:8]:
            lines.append(f"- `{m['phrase']}` ({m['count']}x) — {m['reason']}")
        lines.append("")
    lines.append("> **ADVERTENCIA IMPORTANTE:** Este reporte **NO es seguro ni definitivo**, produce **falsos positivos** y **ningún detector de IA funciona al 100%**. Úsalo únicamente como referencia orientativa y nunca como prueba única.")
    return "\n".join(lines)
