"""Master Ensemble Analyzer (Turnitin-Style Sliding-Window Architecture).

Fixes the classic 'always ~45%' dilution bug on long documents by:
1. Filtering out non-prose academic scaffolding (cover pages, TOC, page numbers, bibliography)
2. Segmenting clean prose into overlapping Turnitin-style windows (~110-170 words) matching
   the exact distribution of the calibrated ML ensemble
3. Scoring each window independently (Rust stylometry + Discourse/Orthography + Calibrated ML)
4. Aggregating document AI % by word-weighted coverage of AI-flagged prose passages
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List

import numpy as np

from .code_analyzer import analyze_code, looks_like_code
from .discourse_analyzer import (
    analyze_discourse,
    count_human_orthographic_quirks,
    score_sentence_discourse,
)
from .ml_engine import extract_numeric_vector, ml_engine
from .prose_filter import is_boilerplate_sentence, is_references_heading
from .rust_bridge import run_rust_core

CONFUSABLE_CHARS = set(
    "\u0430\u0435\u043e\u0440\u0441\u0445\u0443\u0456\u0458\u0455"
    "\u0410\u0412\u0415\u041a\u041c\u041d\u041e\u0420\u0421\u0422\u0425"
    "\u0391\u0392\u0395\u0396\u0397\u0399\u039a\u039c\u039d\u039f\u03a1\u03a4\u03bf"
)
ZERO_WIDTH_CHARS = {"\u200b", "\u200c", "\u200d", "\ufeff", "\u2060", "\u180e"}


def _verdict_from_score(score: float) -> Dict[str, str]:
    pct = score * 100.0
    if pct >= 60.0:
        return {
            "label": "Alta Probabilidad de IA",
            "level": "high",
            "summary": "Una proporción elevada de los bloques analizados coincide con patrones estadísticos, léxicos y sintácticos de modelos de lenguaje.",
        }
    if pct >= 28.0:
        return {
            "label": "Mixto / Posible Edición con IA",
            "level": "medium",
            "summary": "El trabajo combina secciones con señales humanas y bloques con alta probabilidad de generación o edición asistida por IA.",
        }
    return {
        "label": "Probablemente Humano",
        "level": "low",
        "summary": "La variabilidad estilística, ortografía natural y transiciones léxicas son consistentes con autoría humana.",
    }


def _confidence_assessment(word_count: int, engine_scores: List[float]) -> Dict[str, Any]:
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
            f"Extensión moderada ({word_count} palabras). Para evaluaciones más estables se recomienda analizar al menos 100 palabras."
        )
    else:
        level = "alta"
        conf_val = 0.88

    if len(engine_scores) >= 2:
        spread = max(engine_scores) - min(engine_scores)
        if spread > 0.48:
            conf_val = max(0.35, conf_val - 0.18)
            level = "media" if level == "alta" else "baja"
            warnings.append(
                "Discrepancia entre motores (estilometría vs. ML/discurso): revisa los fragmentos subrayados manualmente."
            )

    warnings.append(
        "ADVERTENCIA: Este detector NO es seguro ni concluyente. Da falsos positivos (puede marcar texto humano como IA) y ningún detector de IA funciona al 100%. Úsalo únicamente como apoyo orientativo."
    )
    return {
        "level": level,
        "score": round(conf_val, 2),
        "warnings": warnings,
    }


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
        boost += 0.35
        reasons.append(
            f"Contiene {homos} caracter(es) cirílicos/griegos camuflados (homoglifos) para evadir detectores"
        )
    zw = sum(1 for c in s_txt if c in ZERO_WIDTH_CHARS)
    if zw > 0:
        boost += 0.26
        reasons.append(f"Contiene {zw} caracter(es) invisibles Zero-Width (marca de agua u ofuscación)")
    if "\u202f" in s_txt:
        boost += 0.15
        reasons.append("Contiene espacio estrecho sin salto (U+202F), artefacto frecuente al copiar de chats LLM")
    if "\u00ad" in s_txt:
        boost += 0.12
        reasons.append("Contiene guiones suaves invisibles (U+00AD)")
    if s_txt.count("—") >= 2:
        boost += 0.10
        reasons.append("Uso repetido de raya tipográfica (—), rasgo estilístico frecuente en LLM")
    return boost, reasons


def _build_prose_windows(
    prose_indices: List[int],
    sentences: List[Dict[str, Any]],
    target_words: int = 125,
    max_words: int = 185,
) -> List[List[int]]:
    """Builds overlapping Turnitin-style sliding windows over clean prose sentences."""
    if not prose_indices:
        return []
    total_words = sum(int(sentences[i]["word_count"]) for i in prose_indices)
    if total_words <= max_words or len(prose_indices) <= 5:
        return [prose_indices]

    windows: List[List[int]] = []
    pos = 0
    n = len(prose_indices)
    while pos < n:
        cur: List[int] = []
        w_sum = 0
        j = pos
        while j < n:
            wc = int(sentences[prose_indices[j]]["word_count"])
            if cur and (w_sum + wc > max_words) and w_sum >= 80:
                break
            cur.append(prose_indices[j])
            w_sum += wc
            j += 1
            if w_sum >= target_words and len(cur) >= 3:
                break
        if cur:
            windows.append(cur)
        if j >= n:
            break
        # Overlap by ~50% (stride at least 2 sentences)
        step = max(2, len(cur) // 2)
        pos += step
    return windows


def _score_prose_window(window_text: str) -> Dict[str, Any]:
    """Runs Rust stylometry + Discourse/LM + Calibrated ML Ensemble on a single in-distribution window."""
    rust_w = run_rust_core(window_text)
    disc_w = analyze_discourse(window_text, lm_model=ml_engine.lm_model)
    ml_w = ml_engine.predict(window_text, rust_w, disc_w)

    stylo_s = float(rust_w["stylometry"]["stylometry_ai_score"])
    ml_s = float(ml_w["ml_ensemble_prob"])
    disc_s = float(disc_w["discourse_ai_score"])

    # Calibrated fusion weighted toward the supervised ML ensemble & discourse/LM
    blended = 0.56 * ml_s + 0.28 * disc_s + 0.16 * stylo_s

    # Strong human orthographic/colloquial safeguard against false positives
    wc = max(int(rust_w["stylometry"]["word_count"]), 1)
    quirk_rate = float(disc_w.get("orthographic_quirks", 0)) * (100.0 / wc)
    human_rate = float(disc_w.get("human_cue_count", 0)) * (100.0 / wc)
    if quirk_rate >= 1.8:
        blended -= min(0.28, 0.08 * quirk_rate)
    if human_rate >= 2.0 and disc_w["marker_count"] == 0:
        blended -= min(0.20, 0.05 * human_rate)

    return {
        "score": max(0.01, min(0.99, blended)),
        "stylo_score": stylo_s,
        "ml_score": ml_s,
        "ml_details": ml_w,
        "disc_score": disc_s,
        "disc_details": disc_w,
        "word_count": wc,
    }


def analyze_submission(
    text: str,
    mode: str = "auto",
    filename: str | None = None,
    metadata: Dict[str, Any] | None = None,
    metadata_findings: List[Dict[str, Any]] | None = None,
    page_spans: List[Dict[str, int]] | None = None,
) -> Dict[str, Any]:
    """Runs the complete Turnitin-style sliding-window polyglot detection pipeline."""
    cleaned = text.strip()
    if not cleaned:
        raise ValueError("El texto a analizar está vacío.")

    if not ml_engine.is_trained:
        ml_engine.train()

    effective_mode = mode
    if mode == "auto":
        effective_mode = "code" if looks_like_code(cleaned) else "prose"

    # 1) Full-document Rust analysis (for sentence offsets, global counts, and Unicode forensics)
    rust_report = run_rust_core(cleaned)
    stylo = rust_report["stylometry"]
    forensics = rust_report["forensics"]
    raw_sentences: List[Dict[str, Any]] = rust_report.get("sentences", [])

    # Merge document metadata findings + LLM copy-paste artifacts into forensics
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

    # Detect unrendered Markdown (*...* / **...**) inside PDF/DOCX exports (strong LLM copy-paste signal)
    doc_fmt = str((metadata or {}).get("format", "")).lower()
    if effective_mode == "prose" and doc_fmt in ("pdf", "docx", ""):
        import re as _re
        md_artifacts = _re.findall(r"(?<!\w)\*{1,2}[A-Za-zÁÉÍÓÚÑáéíóúñ][^*\n]{2,55}\*{1,2}(?!\w)", cleaned)
        if len(md_artifacts) >= 2 and doc_fmt in ("pdf", "docx"):
            all_findings.append({
                "code": "LLM_MARKDOWN_RESIDUE",
                "severity": "high" if len(md_artifacts) >= 5 else "medium",
                "title": "Residuos de formato Markdown (*cursiva* / **negrita**) en documento exportado",
                "detail": f"Se hallaron {len(md_artifacts)} marcas literales de Markdown sin renderizar (ej. {md_artifacts[0][:40]}), huella frecuente al pegar salidas de ChatGPT/Claude en Word/PDF.",
                "count": len(md_artifacts),
            })
            meta_risk_boost += 0.22 if len(md_artifacts) >= 5 else 0.12
        em_clauses = _re.findall(r"—[^—\n]{8,150}—", cleaned)
        if len(em_clauses) >= 3:
            all_findings.append({
                "code": "LLM_EM_DASH_CLAUSES",
                "severity": "medium",
                "title": "Uso reiterado de incisos con raya tipográfica larga (—...—)",
                "detail": f"Se detectaron {len(em_clauses)} incisos explicativos entre rayas tipográficas (—), patrón estilístico muy frecuente en GPT-4/Claude en español.",
                "count": len(em_clauses),
            })
            meta_risk_boost += 0.14

    combined_forensic_risk = min(1.0, float(forensics["forensic_risk_score"]) + meta_risk_boost)

    # 2) Separate prose sentences from academic boilerplate (cover, TOC, headings, references)
    is_bp_flags: List[bool] = []
    prose_indices: List[int] = []
    in_refs = False
    for idx, sent in enumerate(raw_sentences):
        s_txt = sent["text"]
        if effective_mode == "prose":
            if is_references_heading(s_txt):
                in_refs = True
                is_bp_flags.append(True)
                continue
            bp = is_boilerplate_sentence(s_txt, in_references_section=in_refs)
            is_bp_flags.append(bp)
            if not bp:
                prose_indices.append(idx)
        else:
            is_bp_flags.append(False)
            prose_indices.append(idx)

    # Fallback if a short user input was entirely filtered as boilerplate
    if not prose_indices and raw_sentences:
        is_bp_flags = [False] * len(raw_sentences)
        prose_indices = list(range(len(raw_sentences)))

    clean_prose_text = " ".join(raw_sentences[i]["text"] for i in prose_indices) if prose_indices else cleaned

    # 3) Run global discourse on CLEAN prose (so cover/TOC/references don't pollute language & markers)
    discourse_report = analyze_discourse(clean_prose_text, lm_model=ml_engine.lm_model)
    lang = discourse_report["language"]

    # 4) Turnitin-style Sliding-Window evaluation for prose, OR Code AST mode for source code
    code_report = analyze_code(cleaned) if effective_mode == "code" else None
    window_results: List[Dict[str, Any]] = []
    sent_window_scores: Dict[int, List[float]] = {i: [] for i in prose_indices}

    if effective_mode == "code" and code_report is not None:
        ml_scores = ml_engine.predict(cleaned, rust_report, discourse_report)
        stylo_score = float(stylo["stylometry_ai_score"])
        ml_score = float(ml_scores["ml_ensemble_prob"])
        disc_score = float(discourse_report["discourse_ai_score"])
        code_score = float(code_report["code_ai_score"])
        final_score = max(
            0.01,
            min(
                0.99,
                0.58 * code_score + 0.18 * stylo_score + 0.14 * ml_score + 0.10 * combined_forensic_risk,
            ),
        )
        for i in prose_indices:
            sent_window_scores[i].append(final_score)
        engine_scores = [code_score, stylo_score, ml_score]
    else:
        windows = _build_prose_windows(prose_indices, raw_sentences)
        for w_indices in windows:
            w_text = " ".join(raw_sentences[i]["text"] for i in w_indices)
            w_res = _score_prose_window(w_text)
            window_results.append(w_res)
            for s_idx in w_indices:
                sent_window_scores[s_idx].append(w_res["score"])

        # Aggregate window-level engine diagnostics (weighted by word count)
        total_w_words = sum(w["word_count"] for w in window_results) or 1
        stylo_score = sum(w["stylo_score"] * w["word_count"] for w in window_results) / total_w_words
        ml_score = sum(w["ml_score"] * w["word_count"] for w in window_results) / total_w_words
        disc_score = sum(w["disc_score"] * w["word_count"] for w in window_results) / total_w_words
        avg_tfidf = sum(w["ml_details"]["tfidf_model_prob"] * w["word_count"] for w in window_results) / total_w_words
        avg_trees = sum(w["ml_details"]["stylometry_tree_prob"] * w["word_count"] for w in window_results) / total_w_words
        ml_scores = {
            "tfidf_model_prob": round(avg_tfidf, 4),
            "stylometry_tree_prob": round(avg_trees, 4),
            "ml_ensemble_prob": round(ml_score, 4),
        }
        engine_scores = [ml_score, disc_score, stylo_score]

    # 5) Score every individual sentence cleanly using its overlapping windows + local signals
    avg_doc_slen = float(stylo["avg_sentence_length"])
    annotated_sentences: List[Dict[str, Any]] = []
    flagged_parts: List[Dict[str, Any]] = []
    callout_counter = 0

    prose_words_total = 0
    high_ai_words = 0
    med_ai_words = 0

    for idx, sent in enumerate(raw_sentences):
        s_txt = sent["text"]
        wc = int(sent["word_count"])
        page_num = _page_for_offset(int(sent["start"]), page_spans)

        if is_bp_flags[idx]:
            annotated_sentences.append({
                "index": sent["index"],
                "callout_id": None,
                "page": page_num,
                "text": s_txt,
                "start": sent["start"],
                "end": sent["end"],
                "word_count": wc,
                "score": 0.0,
                "percent": 0.0,
                "band": "low",
                "boilerplate": True,
                "reasons": ["Elemento estructural (portada, índice, título o referencia bibliográfica) excluido del puntaje IA"],
            })
            continue

        prose_words_total += max(wc, 1)
        w_scores = sent_window_scores.get(idx) or [0.5]
        # Blend mean & max window probability so an AI passage surrounded by human text still stands out sharply
        win_mean = sum(w_scores) / len(w_scores)
        win_peak = max(w_scores)
        win_base = 0.65 * win_mean + 0.35 * win_peak

        disc_boost, disc_reasons = score_sentence_discourse(s_txt, lang)
        foren_boost, foren_reasons = _sentence_forensic_signals(s_txt)
        lm_sent_info = ml_engine.lm_model.score_text(s_txt)
        lm_sent = lm_sent_info["lm_ai_score"]

        # Keep sentence score tightly anchored to its Turnitin-style window probability
        sent_score = (
            0.72 * win_base
            + 0.16 * lm_sent
            + 0.12 * float(sent["local_uniformity_score"])
            + 0.70 * disc_boost
            + foren_boost
        )
        sent_score = max(0.01, min(0.99, sent_score))

        all_reasons: List[str] = []
        all_reasons.extend(foren_reasons)
        all_reasons.extend(disc_reasons)

        if win_base >= 0.70:
            all_reasons.append(
                f"Bloque contextual clasificado como probable IA ({win_base * 100:.0f}% según ensemble TF-IDF + GBDT + estilometría)"
            )
        elif win_base >= 0.52:
            all_reasons.append(
                f"Bloque contextual con señales mixtas / posible edición IA ({win_base * 100:.0f}%)"
            )
        if lm_sent >= 0.72:
            all_reasons.append(
                f"Transiciones léxicas altamente predecibles según modelo n-gram (perplejidad proxy: {lm_sent_info['perplexity_proxy']})"
            )
        if float(sent["local_uniformity_score"]) >= 0.65 and sent_score >= 0.52:
            all_reasons.append(
                f"Cadencia y extensión uniformes ({wc} palabras; media documental {avg_doc_slen:.1f})"
            )
        if float(sent["avg_word_len"]) >= 5.5 and wc >= 9 and sent_score >= 0.52:
            all_reasons.append(
                f"Densidad léxica formal elevada ({float(sent['avg_word_len']):.1f} caracteres/palabra)"
            )
        if effective_mode == "code" and code_report is not None:
            for sig in code_report.get("matched_signals", []):
                sample_tok = str(sig.get("sample", ""))
                if sample_tok and sample_tok in s_txt:
                    all_reasons.append(f"Código IA: {sig['signal']} ({sample_tok})")
        if not all_reasons:
            quirks = count_human_orthographic_quirks(s_txt, lang)
            if quirks > 0:
                all_reasons.append("Rasgos ortográficos/estilísticos naturales consistentes con escritura humana")
            else:
                all_reasons.append("Patrón estilístico consistente con autoría humana")

        band = "high" if sent_score >= 0.66 else ("medium" if sent_score >= 0.50 else "low")
        if band == "high":
            high_ai_words += max(wc, 1)
        elif band == "medium":
            med_ai_words += max(wc, 1)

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
            "word_count": wc,
            "score": round(sent_score, 4),
            "percent": round(sent_score * 100.0, 1),
            "band": band,
            "boilerplate": False,
            "reasons": all_reasons[:5],
        }
        annotated_sentences.append(entry)
        if callout_id is not None:
            flagged_parts.append(entry)

    # 6) Turnitin-style Final Document AI Percentage!
    if effective_mode != "code":
        if len(window_results) <= 1:
            # Single-window short text -> direct calibrated window probability
            raw_final = window_results[0]["score"] if window_results else 0.5
        else:
            # Multi-window document -> Turnitin-style word-weighted AI prose coverage!
            prose_denom = max(prose_words_total, 1)
            coverage = (high_ai_words + 0.55 * med_ai_words) / prose_denom
            mean_win = sum(w["score"] * w["word_count"] for w in window_results) / (
                sum(w["word_count"] for w in window_results) or 1
            )
            if coverage <= 0.03 and mean_win < 0.42:
                # Zero/near-zero flagged passages -> clean Turnitin-style low human score (e.g. 2%–14%)
                raw_final = min(0.18, mean_win * 0.45)
            else:
                raw_final = 0.68 * coverage + 0.32 * mean_win

        if combined_forensic_risk >= 0.20:
            raw_final = min(0.99, raw_final + 0.28 * combined_forensic_risk)
        final_score = max(0.01, min(0.99, raw_final))

    verdict = _verdict_from_score(final_score)
    confidence = _confidence_assessment(prose_words_total or int(stylo["word_count"]), engine_scores)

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
        "analysis_stats": {
            "total_words": int(stylo["word_count"]),
            "prose_words_evaluated": prose_words_total,
            "windows_evaluated": len(window_results),
            "high_ai_words": high_ai_words,
            "mixed_ai_words": med_ai_words,
            "boilerplate_sentences_skipped": sum(1 for f in is_bp_flags if f),
        },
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
    d_base = analyze_discourse(baseline_text, lm_model=ml_engine.lm_model)
    d_sub = analyze_discourse(submission_text, lm_model=ml_engine.lm_model)

    v_base = extract_numeric_vector(r_base, d_base)
    v_sub = extract_numeric_vector(r_sub, d_sub)

    if ml_engine.is_trained:
        vb_s = ml_engine.scaler.transform(v_base.reshape(1, -1))[0]
        vs_s = ml_engine.scaler.transform(v_sub.reshape(1, -1))[0]
    else:
        vb_s, vs_s = v_base, v_sub

    denom = float(np.linalg.norm(vb_s) * np.linalg.norm(vs_s))
    cosine_sim = float(np.dot(vb_s, vs_s) / denom) if denom > 1e-9 else 0.0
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
    stats = report.get("analysis_stats", {})
    lines = [
        "# Reporte Forense de Detección de IA — LabIA (Laboratorio 1)",
        "",
        f"- **Archivo / Origen:** {report['filename']}",
        f"- **Fecha (UTC):** {report['timestamp']}",
        f"- **Modo:** {report['mode']} | **Idioma detectado:** {report['language'].upper()}",
        f"- **Probabilidad estimada de IA:** **{report['overall_ai_percent']}%** ({report['verdict']['label']})",
        f"- **Nivel de confianza:** {report['confidence']['level'].upper()} ({int(report['confidence']['score'] * 100)}%)",
        f"- **Ventanas analizadas:** {stats.get('windows_evaluated', 1)} | **Palabras de prosa evaluadas:** {stats.get('prose_words_evaluated', stylo['word_count'])} (excluyendo portadas/índices/referencias)",
        "",
        "## Desglose por Motor",
        f"- **Motor Rust (Estilometría & Entropía):** {report['engines']['rust_stylometry']['percent']}%",
        f"- **Motor Python ML (Ensemble Calibrado):** {report['engines']['python_ml']['percent']}%",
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
