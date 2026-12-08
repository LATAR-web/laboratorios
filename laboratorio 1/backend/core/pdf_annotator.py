"""PDF Markup & Report Generator for LabIA (Laboratorio 1).

Provides two capabilities:
1. `annotate_source_pdf`: Highlights and underlines flagged AI passages directly on the
   original uploaded PDF pages (translucent highlight + underline + [#N] badge + native
   PDF popup note with "Por qué"), and appends a full diagnostic appendix explaining
   every flagged part and why it was detected.
2. `generate_annotated_pdf_report`: Generates a standalone, publication-grade PDF report
   for any input (pasted text, DOCX, TXT, code, or PDF), including executive verdict,
   engine bars, full highlighted text with [#N] tags, and the "Qué partes y por qué" breakdown.
"""

from __future__ import annotations

import io
import os
import re
import unicodedata
from pathlib import Path
from typing import Any, Dict, List, Tuple
from xml.sax.saxutils import escape as xml_escape

from pdfminer.high_level import extract_pages
from pdfminer.layout import LTChar, LTTextContainer, LTTextLine
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject,
    DictionaryObject,
    FloatObject,
    NameObject,
    TextStringObject,
)
from reportlab.lib import colors
from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas as rl_canvas
from reportlab.platypus import (
    HRFlowable,
    KeepTogether,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

_FONTS_REGISTERED = False
FONT_REGULAR = "Helvetica"
FONT_BOLD = "Helvetica-Bold"
FONT_ITALIC = "Helvetica-Oblique"
FONT_MONO = "Courier"


def _register_unicode_fonts() -> None:
    """Registers DejaVu TrueType fonts so Spanish accents and Unicode symbols render crisply."""
    global _FONTS_REGISTERED, FONT_REGULAR, FONT_BOLD, FONT_ITALIC, FONT_MONO
    if _FONTS_REGISTERED:
        return

    search_dirs: List[Path] = []
    env_dir = os.environ.get("LABIA_FONT_DIR")
    if env_dir:
        search_dirs.append(Path(env_dir))
    search_dirs.extend([
        Path("/usr/share/fonts/truetype/dejavu"),       # Debian / Ubuntu
        Path("/usr/share/fonts/TTF"),                   # Arch Linux
        Path("/usr/share/fonts/dejavu-sans-fonts"),     # Fedora / RHEL
        Path("/usr/share/fonts/dejavu"),                # openSUSE / Gentoo
        Path("/Library/Fonts"),                         # macOS
        Path("/run/current-system/sw/share/X11/fonts"), # NixOS
    ])
    # Fallback scan in /nix/store for dejavu-fonts
    nix_store = Path("/nix/store")
    if nix_store.exists():
        for p in nix_store.glob("*-dejavu-fonts-*/share/fonts/truetype"):
            search_dirs.append(p)

    for d in search_dirs:
        reg = d / "DejaVuSans.ttf"
        bold = d / "DejaVuSans-Bold.ttf"
        ital = d / "DejaVuSans-Oblique.ttf"
        mono = d / "DejaVuSansMono.ttf"
        if reg.exists() and bold.exists():
            pdfmetrics.registerFont(TTFont("LabSans", str(reg)))
            pdfmetrics.registerFont(TTFont("LabSansBold", str(bold)))
            FONT_REGULAR = "LabSans"
            FONT_BOLD = "LabSansBold"
            if ital.exists():
                pdfmetrics.registerFont(TTFont("LabSansOblique", str(ital)))
                FONT_ITALIC = "LabSansOblique"
            else:
                FONT_ITALIC = FONT_REGULAR
            if mono.exists():
                pdfmetrics.registerFont(TTFont("LabMono", str(mono)))
                FONT_MONO = "LabMono"
            pdfmetrics.registerFontFamily(
                "LabSans",
                normal=FONT_REGULAR,
                bold=FONT_BOLD,
                italic=FONT_ITALIC,
                boldItalic=FONT_BOLD,
            )
            _FONTS_REGISTERED = True
            return

    _FONTS_REGISTERED = True


def _level_hex(level: str) -> str:
    if level == "high":
        return "#dc2626"
    if level == "medium":
        return "#d97706"
    return "#059669"


def _level_rgb(level: str) -> Tuple[float, float, float]:
    if level == "high":
        return (0.937, 0.267, 0.267)  # coral red
    if level == "medium":
        return (0.961, 0.620, 0.043)  # amber
    return (0.063, 0.725, 0.506)      # emerald


def _level_bg(level: str) -> colors.Color:
    if level == "high":
        return colors.HexColor("#fee2e2")
    if level == "medium":
        return colors.HexColor("#fef3c7")
    return colors.HexColor("#f8fafc")


def _clean_for_xml(text: str) -> str:
    """Escapes XML entities and makes invisible forensic characters visibly inspectable."""
    replacements = {
        "\u200b": "[ZWSP]",
        "\u200c": "[ZWNJ]",
        "\u200d": "[ZWJ]",
        "\ufeff": "[BOM]",
        "\u2060": "[WJ]",
        "\u00ad": "[SHY]",
        "\u202f": "[NNBSP]",
    }
    out = text
    for k, v in replacements.items():
        if k in out:
            out = out.replace(k, v)
    return xml_escape(out)


def _normalize_token(tok: str) -> str:
    """Normalizes Latin/accents/confusables for resilient PDF coordinate matching."""
    # Map common Cyrillic/Greek homoglyphs back to Latin so obfuscated PDFs still highlight!
    homo_map = str.maketrans({
        "\u0430": "a", "\u0435": "e", "\u043e": "o", "\u0440": "p", "\u0441": "c",
        "\u0445": "x", "\u0443": "y", "\u0456": "i", "\u0458": "j", "\u0455": "s",
        "\u0410": "a", "\u0412": "b", "\u0415": "e", "\u041a": "k", "\u041c": "m",
        "\u041d": "h", "\u041e": "o", "\u0420": "p", "\u0421": "c", "\u0422": "t",
        "\u0425": "x", "\u03bf": "o",
    })
    s = tok.translate(homo_map)
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]+", "", s.lower())


def _extract_page_words(source_pdf_bytes: bytes) -> Dict[int, List[Dict[str, Any]]]:
    """Extracts every word with exact PDF bounding box (x0, y0, x1, y1) per 1-indexed page.
    Handles both explicit space glyphs/LTAnno and kerning/horizontal-gap word breaks."""
    pages_words: Dict[int, List[Dict[str, Any]]] = {}

    def flush(words_out: List[Dict[str, Any]], chars: List[str], box: List[float] | None) -> None:
        if not chars or box is None:
            return
        raw = "".join(chars)
        norm = _normalize_token(raw)
        if norm:
            words_out.append({
                "raw": raw,
                "norm": norm,
                "x0": box[0],
                "y0": box[1],
                "x1": box[2],
                "y1": box[3],
            })

    for page_idx, page_layout in enumerate(extract_pages(io.BytesIO(source_pdf_bytes)), start=1):
        words: List[Dict[str, Any]] = []
        for elem in page_layout:
            if not isinstance(elem, LTTextContainer):
                continue
            for line in elem:
                if not isinstance(line, LTTextLine):
                    continue
                cur_chars: List[str] = []
                cur_box: List[float] | None = None
                for obj in line:
                    if isinstance(obj, LTChar):
                        ch = obj.get_text()
                        if ch.isspace():
                            flush(words, cur_chars, cur_box)
                            cur_chars = []
                            cur_box = None
                            continue
                        b = obj.bbox
                        # Split on significant horizontal jump even without explicit space char
                        if cur_box is not None:
                            char_h = max(6.0, cur_box[3] - cur_box[1])
                            gap = b[0] - cur_box[2]
                            if gap > max(1.8, char_h * 0.22):
                                flush(words, cur_chars, cur_box)
                                cur_chars = []
                                cur_box = None
                        cur_chars.append(ch)
                        if cur_box is None:
                            cur_box = [b[0], b[1], b[2], b[3]]
                        else:
                            cur_box[0] = min(cur_box[0], b[0])
                            cur_box[1] = min(cur_box[1], b[1])
                            cur_box[2] = max(cur_box[2], b[2])
                            cur_box[3] = max(cur_box[3], b[3])
                    else:
                        flush(words, cur_chars, cur_box)
                        cur_chars = []
                        cur_box = None
                flush(words, cur_chars, cur_box)
        pages_words[page_idx] = words
    return pages_words


def _merge_word_boxes_to_lines(word_items: List[Dict[str, Any]]) -> List[Tuple[float, float, float, float]]:
    """Groups adjacent words on the same visual line into clean highlight rectangles."""
    if not word_items:
        return []
    rects: List[Tuple[float, float, float, float]] = []
    cur = [word_items[0]["x0"], word_items[0]["y0"], word_items[0]["x1"], word_items[0]["y1"]]
    for w in word_items[1:]:
        same_line = abs(w["y0"] - cur[1]) <= 6.5
        reasonable_gap = w["x0"] >= cur[0] - 5.0 and (w["x0"] - cur[2]) <= 40.0
        if same_line and reasonable_gap:
            cur[0] = min(cur[0], w["x0"])
            cur[1] = min(cur[1], w["y0"])
            cur[2] = max(cur[2], w["x1"])
            cur[3] = max(cur[3], w["y1"])
        else:
            rects.append((cur[0], cur[1], cur[2], cur[3]))
            cur = [w["x0"], w["y0"], w["x1"], w["y1"]]
    rects.append((cur[0], cur[1], cur[2], cur[3]))
    return rects


def _find_sentence_rects_on_page(
    sentence_text: str, page_words: List[Dict[str, Any]]
) -> List[Tuple[float, float, float, float]]:
    """Finds the best matching contiguous word sequence on a PDF page for a flagged sentence.
    Handles normal sentences, long sentences, minor hyphenation/punctuation drift, and page wraps."""
    sent_tokens = [_normalize_token(t) for t in re.split(r"\s+", sentence_text) if _normalize_token(t)]
    if len(sent_tokens) < 2 or not page_words:
        return []

    page_norms = [w["norm"] for w in page_words]
    n_sent = len(sent_tokens)
    n_page = len(page_norms)

    def _align_subsequence(tokens: List[str], min_ratio: float) -> Tuple[float, Tuple[int, int] | None]:
        nt = len(tokens)
        if nt < 2:
            return 0.0, None
        anchor_set = set(tokens[: min(4, nt)])
        best_sc = 0.0
        best_sp: Tuple[int, int] | None = None
        for i in range(n_page):
            if page_norms[i] not in anchor_set:
                continue
            win_end = min(n_page, i + int(nt * 1.3) + 4)
            s_idx = 0
            matched: List[int] = []
            for j in range(i, win_end):
                if s_idx >= nt:
                    break
                p_tok = page_norms[j]
                if p_tok == tokens[s_idx]:
                    matched.append(j)
                    s_idx += 1
                elif s_idx + 1 < nt and p_tok == tokens[s_idx + 1]:
                    matched.append(j)
                    s_idx += 2
                elif s_idx + 2 < nt and p_tok == tokens[s_idx + 2]:
                    matched.append(j)
                    s_idx += 3
            ratio = len(matched) / nt
            if ratio > best_sc and ratio >= min_ratio and len(matched) >= 2:
                best_sc = ratio
                best_sp = (matched[0], matched[-1] + 1)
                if ratio >= 0.9:
                    break
        return best_sc, best_sp

    # 1) Full sentence match
    _, span = _align_subsequence(sent_tokens, 0.42)
    if span is not None:
        return _merge_word_boxes_to_lines(page_words[span[0]: span[1]])

    # 2) Fallback for sentences split across a page break or with noisy headers: match first/last half
    if n_sent >= 8:
        mid = n_sent // 2
        for chunk in (sent_tokens[:mid], sent_tokens[mid:]):
            _, sp = _align_subsequence(chunk, 0.65)
            if sp is not None:
                return _merge_word_boxes_to_lines(page_words[sp[0]: sp[1]])

    return []


def _build_overlay_pdf(
    page_width: float,
    page_height: float,
    page_marks: List[Dict[str, Any]],
    origin_x: float = 0.0,
    origin_y: float = 0.0,
) -> bytes:
    """Creates a transparent single-page PDF overlay with highlights, crisp underlines and [#N] badges."""
    _register_unicode_fonts()
    buf = io.BytesIO()
    c = rl_canvas.Canvas(buf, pagesize=(page_width, page_height))

    used_left_ys: List[float] = []
    for mark in page_marks:
        r, g, b = _level_rgb(mark["band"])
        rects: List[Tuple[float, float, float, float]] = mark["rects"]
        callout = f"#{mark['callout_id']}"
        for idx, (x0, y0, x1, y1) in enumerate(rects):
            rx0 = x0 - origin_x
            ry0 = y0 - origin_y
            rx1 = x1 - origin_x
            ry1 = y1 - origin_y

            # 1) Translucent highlight fill
            c.saveState()
            c.setFillColorRGB(r, g, b)
            c.setFillAlpha(0.28)
            c.rect(rx0 - 1.5, ry0 - 1.8, (rx1 - rx0) + 3.0, (ry1 - ry0) + 3.6, stroke=0, fill=1)
            c.restoreState()

            # 2) Bold crisp bottom underline ("subrayado / rayado")
            c.saveState()
            c.setStrokeColorRGB(r, g, b)
            c.setStrokeAlpha(0.95)
            c.setLineWidth(2.0)
            c.line(rx0 - 1.0, ry0 - 2.0, rx1 + 1.0, ry0 - 2.0)
            c.restoreState()

            # 3) Numbered callout badge [#N] neatly aligned in the LEFT margin (never overlaps text!)
            if idx == 0:
                badge_w = 24.0 if len(callout) <= 3 else 30.0
                badge_h = 12.0
                bx = 16.0
                by = ry0 + max(0.0, ((ry1 - ry0) - badge_h) / 2.0)
                # Avoid vertical collision if two flagged sentences start on the same visual line
                while any(abs(by - uy) < 13.0 for uy in used_left_ys):
                    by -= 13.5
                used_left_ys.append(by)
                c.saveState()
                c.setFillColorRGB(r, g, b)
                c.setFillAlpha(0.95)
                c.roundRect(bx, by, badge_w, badge_h, 3.0, stroke=0, fill=1)
                c.setFillColorRGB(1, 1, 1)
                c.setFont(FONT_BOLD, 7.0)
                c.drawCentredString(bx + badge_w / 2.0, by + 3.0, callout)
                c.restoreState()

    # Subtle top stamp noting LabIA markup
    c.saveState()
    c.setFillColorRGB(0.15, 0.14, 0.12)
    c.setFillAlpha(0.75)
    c.setFont(FONT_BOLD, 7.5)
    c.drawRightString(
        page_width - 16,
        page_height - 14,
        "LabIA (Laboratorio 1) · Documento revisado y subrayado · Ver diagnóstico al final",
    )
    c.restoreState()

    c.showPage()
    c.save()
    return buf.getvalue()


def _attach_pdf_note_annotation(
    writer: PdfWriter,
    page_index: int,
    x: float,
    y: float,
    title: str,
    body: str,
    band: str,
) -> None:
    """Attaches a native clickable PDF sticky-note annotation with the 'Por qué' explanation."""
    r, g, b = _level_rgb(band)
    annot = DictionaryObject({
        NameObject("/Type"): NameObject("/Annot"),
        NameObject("/Subtype"): NameObject("/Text"),
        NameObject("/Rect"): ArrayObject([
            FloatObject(max(2.0, x)),
            FloatObject(max(2.0, y)),
            FloatObject(max(2.0, x) + 16.0),
            FloatObject(max(2.0, y) + 16.0),
        ]),
        NameObject("/Contents"): TextStringObject(body),
        NameObject("/T"): TextStringObject(title),
        NameObject("/Name"): NameObject("/Comment"),
        NameObject("/C"): ArrayObject([FloatObject(r), FloatObject(g), FloatObject(b)]),
        NameObject("/F"): FloatObject(4),
    })
    writer.add_annotation(page_number=page_index, annotation=annot)


def _draw_page_footer(c: rl_canvas.Canvas, doc: Any) -> None:
    c.saveState()
    c.setFont(FONT_REGULAR, 8)
    c.setFillColor(colors.HexColor("#64748b"))
    c.drawString(1.8 * cm, 1.15 * cm, "LabIA — Laboratorio 1 de Detección de IA en Trabajos")
    c.drawRightString(LETTER[0] - 1.8 * cm, 1.15 * cm, f"Página {doc.page}")
    c.restoreState()


def generate_annotated_pdf_report(
    report: Dict[str, Any],
    include_full_highlighted_text: bool = True,
) -> bytes:
    """Generates a complete, styled PDF report showing highlighted passages and WHY each was flagged."""
    _register_unicode_fonts()
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=LETTER,
        leftMargin=1.8 * cm,
        rightMargin=1.8 * cm,
        topMargin=1.7 * cm,
        bottomMargin=2.0 * cm,
        title=f"Reporte Forense LabIA - {report.get('filename', 'Trabajo')}",
        author="LabIA — Laboratorio 1",
    )

    styles = getSampleStyleSheet()
    s_title = ParagraphStyle(
        "LabTitle", parent=styles["Heading1"], fontName=FONT_BOLD, fontSize=16,
        leading=20, textColor=colors.white, spaceAfter=4,
    )
    s_sub = ParagraphStyle(
        "LabSub", parent=styles["Normal"], fontName=FONT_REGULAR, fontSize=9.2,
        leading=13, textColor=colors.HexColor("#cbd5e1"),
    )
    s_h2 = ParagraphStyle(
        "LabH2", parent=styles["Heading2"], fontName=FONT_BOLD, fontSize=12.5,
        leading=16, textColor=colors.HexColor("#0f172a"), spaceBefore=12, spaceAfter=6,
    )
    s_body = ParagraphStyle(
        "LabBody", parent=styles["Normal"], fontName=FONT_REGULAR, fontSize=9.5,
        leading=14, textColor=colors.HexColor("#1e293b"),
    )
    s_small = ParagraphStyle(
        "LabSmall", parent=styles["Normal"], fontName=FONT_REGULAR, fontSize=8.3,
        leading=11.5, textColor=colors.HexColor("#475569"),
    )
    s_quote = ParagraphStyle(
        "LabQuote", parent=styles["Normal"], fontName=FONT_ITALIC, fontSize=9.2,
        leading=13.5, textColor=colors.HexColor("#0f172a"),
    )

    story: List[Any] = []
    verdict = report["verdict"]
    ai_pct = float(report["overall_ai_percent"])
    v_hex = _level_hex(verdict["level"])
    stylo = report["engines"]["rust_stylometry"]["metrics"]
    foren = report["engines"]["forensics"]
    disc = report["engines"]["discourse_and_lm"]
    ml = report["engines"]["python_ml"]
    code = report["engines"].get("code_analysis")

    # 1) Header Banner
    banner_data = [[
        Paragraph("LabIA — Reporte Forense de Detección de IA", s_title),
        Paragraph(
            f"<font color='{v_hex}' size='18'><b>{ai_pct:.1f}%</b></font><br/>"
            f"<font color='#e2e8f0' size='8.5'><b>{_clean_for_xml(verdict['label'])}</b></font>",
            ParagraphStyle("RightVerdict", parent=s_sub, alignment=2),
        ),
    ], [
        Paragraph(
            f"<b>Documento:</b> {_clean_for_xml(str(report.get('filename', 'Entrada directa')))} &nbsp;|&nbsp; "
            f"<b>Modo:</b> {str(report.get('mode', 'prose')).upper()} &nbsp;|&nbsp; "
            f"<b>Idioma:</b> {str(report.get('language', 'es')).upper()} &nbsp;|&nbsp; "
            f"<b>Confianza:</b> {str(report['confidence']['level']).upper()}",
            s_sub,
        ),
        Paragraph(f"UTC: {_clean_for_xml(str(report.get('timestamp', ''))[:19])}", ParagraphStyle("RightTs", parent=s_sub, alignment=2, fontSize=7.5)),
    ]]
    banner = Table(banner_data, colWidths=[12.6 * cm, 5.2 * cm])
    banner.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#0f172a")),
        ("TOPPADDING", (0, 0), (-1, -1), 10),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 10),
        ("LEFTPADDING", (0, 0), (-1, -1), 12),
        ("RIGHTPADDING", (0, 0), (-1, -1), 12),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("ROUNDEDCORNERS", [6, 6, 6, 6]),
    ]))
    story.append(banner)
    story.append(Spacer(1, 0.25 * cm))
    disclaimer_tbl = Table(
        [[Paragraph(
            "<font color='#9a3412'><b>ADVERTENCIA — RESULTADO NO CONCLUYENTE:</b></font> "
            "Esta herramienta <b>no es segura</b>, genera <b>falsos positivos</b> (puede señalar texto 100% humano como IA) "
            "y <b>ningún detector de IA funciona al 100%</b>. Usa este documento únicamente como guía orientativa, nunca como prueba definitiva.",
            s_small,
        )]],
        colWidths=[17.8 * cm],
    )
    disclaimer_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#fef3c7")),
        ("LINEBEFORE", (0, 0), (0, -1), 3.4, colors.HexColor("#d97706")),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
    ]))
    story.append(disclaimer_tbl)
    story.append(Spacer(1, 0.25 * cm))
    story.append(Paragraph(f"<b>Resumen ejecutivo:</b> {_clean_for_xml(verdict['summary'])}", s_body))
    story.append(Spacer(1, 0.25 * cm))

    # 2) Multi-engine summary table
    story.append(Paragraph("Desglose Multi-Motor (Rust + Python ML + Forense)", s_h2))
    eng_rows = [
        ["Motor / Dimensión", "Señal IA", "Indicadores clave"],
        [
            "Rust — Estilometría & Entropía",
            f"{report['engines']['rust_stylometry']['percent']:.1f}%",
            f"Burstiness {stylo['burstiness']:.2f} · LZW {stylo['lzw_compression_ratio']:.2f} · MATTR {stylo['mattr']:.2f} · Entropía {stylo['word_entropy']:.2f} bits",
        ],
        [
            "Python ML — Ensemble Calibrado",
            f"{ml['percent']:.1f}%",
            f"TF-IDF LogReg {ml['details']['tfidf_model_prob']*100:.0f}% · ExtraTrees {ml['details']['stylometry_tree_prob']*100:.0f}%",
        ],
        [
            "Discurso Bilingüe & Perplejidad",
            f"{disc['percent']:.1f}%",
            f"Marcadores IA: {disc['details']['marker_count']} · Señales humanas: {disc['details']['human_cue_count']} · Perplejidad proxy: {disc['details']['lm_metrics']['perplexity_proxy']}",
        ],
        [
            "Forense Unicode y Metadatos",
            f"{foren['percent']:.1f}%",
            f"Homoglifos: {foren['unicode_counts']['homoglyphs']} · Zero-Width: {foren['unicode_counts']['zero_width']} · Alertas: {len(foren['findings'])}",
        ],
    ]
    if code:
        eng_rows.append([
            "Analizador AST de Código Fuente",
            f"{code['code_ai_score']*100:.1f}%",
            f"Comentarios {code['comment_ratio']*100:.0f}% · Señales IA: {len(code['matched_signals'])}",
        ])

    eng_table_data = []
    for r_idx, row in enumerate(eng_rows):
        if r_idx == 0:
            eng_table_data.append([Paragraph(f"<b>{c}</b>", s_small) for c in row])
        else:
            eng_table_data.append([
                Paragraph(f"<b>{_clean_for_xml(row[0])}</b>", s_small),
                Paragraph(f"<b>{_clean_for_xml(row[1])}</b>", ParagraphStyle("Ctr", parent=s_small, alignment=1)),
                Paragraph(_clean_for_xml(row[2]), s_small),
            ])
    eng_table = Table(eng_table_data, colWidths=[5.4 * cm, 2.3 * cm, 10.1 * cm])
    eng_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e2e8f0")),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ]))
    story.append(eng_table)

    # Forensic alerts if present
    if foren["findings"]:
        story.append(Paragraph("Alertas Forenses (Unicode / Evasión / Metadatos)", s_h2))
        for f in foren["findings"]:
            f_col = _level_hex(f["severity"])
            alert_tbl = Table(
                [[Paragraph(
                    f"<font color='{f_col}'><b>[{_clean_for_xml(f['severity'].upper())}]</b></font> "
                    f"<b>{_clean_for_xml(f['title'])}</b> — {_clean_for_xml(f['detail'])}",
                    s_small,
                )]],
                colWidths=[17.8 * cm],
            )
            alert_tbl.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, -1), _level_bg(f["severity"])),
                ("LINEBEFORE", (0, 0), (0, -1), 3.2, colors.HexColor(f_col)),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
            ]))
            story.append(alert_tbl)
            story.append(Spacer(1, 0.15 * cm))

    # 3) Full Annotated / Highlighted Text section (when generating standalone report)
    sentences = report.get("sentences", [])
    if include_full_highlighted_text and sentences:
        story.append(Paragraph("Texto Completo Rayado / Resaltado", s_h2))
        story.append(Paragraph(
            "<font color='#dc2626'><b>■ Rojo:</b> Alta señal de IA (≥ 66%)</font> &nbsp;&nbsp; "
            "<font color='#d97706'><b>■ Ámbar:</b> Señal mixta / revisar (46%–65%)</font> &nbsp;&nbsp; "
            "<font color='#059669'><b>■ Sin marca:</b> Consistente con autoría humana</font>",
            s_small,
        ))
        story.append(Spacer(1, 0.2 * cm))

        for sent in sentences:
            band = sent.get("band", "low")
            cid = sent.get("callout_id")
            pct = float(sent.get("percent", sent.get("score", 0.0) * 100.0))
            txt_xml = _clean_for_xml(sent["text"])
            if band in ("high", "medium") and cid is not None:
                c_hex = _level_hex(band)
                tag_lbl = "IA" if band == "high" else "MIXTO"
                p = Paragraph(
                    f"<font color='{c_hex}'><b>[#{cid} · {pct:.0f}% {tag_lbl}]</b></font> {txt_xml}",
                    s_body,
                )
                row_tbl = Table([[p]], colWidths=[17.8 * cm])
                row_tbl.setStyle(TableStyle([
                    ("BACKGROUND", (0, 0), (-1, -1), _level_bg(band)),
                    ("LINEBEFORE", (0, 0), (0, -1), 3.0, colors.HexColor(c_hex)),
                    ("LINEBELOW", (0, 0), (-1, -1), 0.7, colors.HexColor(c_hex)),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ("LEFTPADDING", (0, 0), (-1, -1), 7),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                ]))
                story.append(row_tbl)
                story.append(Spacer(1, 0.12 * cm))
            else:
                story.append(Paragraph(txt_xml, s_body))
                story.append(Spacer(1, 0.1 * cm))

    # 4) Detailed "Qué partes fueron detectadas y por qué" section
    flagged = report.get("flagged_parts") or [s for s in sentences if s.get("band") in ("high", "medium")]
    story.append(PageBreak() if include_full_highlighted_text and len(sentences) > 5 else Spacer(1, 0.35 * cm))
    story.append(Paragraph(f"Qué Partes Fueron Detectadas y Por Qué ({len(flagged)} fragmentos señalados)", s_h2))

    if not flagged:
        story.append(Paragraph(
            "No se detectaron fragmentos individuales por encima del umbral de sospecha (≥ 46%). "
            "El documento presenta variación estilométrica y léxica consistente con redacción humana.",
            s_body,
        ))
    else:
        for idx, part in enumerate(flagged, start=1):
            cid = part.get("callout_id") or idx
            band = part.get("band", "medium")
            c_hex = _level_hex(band)
            pct = float(part.get("percent", part.get("score", 0.0) * 100.0))
            lvl_txt = "ALTA SEÑAL DE IA" if band == "high" else "SEÑAL MIXTA / REVISAR"
            page_txt = f" · Página {part['page']}" if part.get("page") else ""

            reasons_bullets = "<br/>".join(
                f"• {_clean_for_xml(r)}" for r in part.get("reasons", [])
            )
            card_content = [
                [Paragraph(
                    f"<font color='{c_hex}'><b>[#{cid}] {lvl_txt} — {pct:.1f}% IA</b></font>"
                    f"<font color='#475569'>{_clean_for_xml(page_txt)} · {part.get('word_count', 0)} palabras</font>",
                    s_small,
                )],
                [Paragraph(f"“{_clean_for_xml(part['text'])}”", s_quote)],
                [Paragraph(f"<b>¿Por qué se marcó esta parte?</b><br/>{reasons_bullets}", s_small)],
            ]
            card = Table(card_content, colWidths=[17.8 * cm])
            card.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), _level_bg(band)),
                ("BACKGROUND", (0, 1), (-1, -1), colors.white),
                ("BOX", (0, 0), (-1, -1), 0.7, colors.HexColor("#cbd5e1")),
                ("LINEBEFORE", (0, 0), (0, -1), 3.6, colors.HexColor(c_hex)),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("LEFTPADDING", (0, 0), (-1, -1), 9),
                ("RIGHTPADDING", (0, 0), (-1, -1), 9),
            ]))
            story.append(KeepTogether([card, Spacer(1, 0.22 * cm)]))

    # Ethical & methodological disclaimer
    story.append(Spacer(1, 0.25 * cm))
    story.append(HRFlowable(width="100%", thickness=0.6, color=colors.HexColor("#cbd5e1")))
    story.append(Spacer(1, 0.15 * cm))
    for w in report.get("confidence", {}).get("warnings", []):
        story.append(Paragraph(f"• {_clean_for_xml(w)}", s_small))

    doc.build(story, onFirstPage=_draw_page_footer, onLaterPages=_draw_page_footer)
    return buf.getvalue()


def annotate_source_pdf(source_pdf_bytes: bytes, report: Dict[str, Any]) -> bytes:
    """Marks up the original uploaded PDF with highlights, underlines, [#N] badges,
    native popup comments explaining WHY, and appends the complete diagnostic summary pages."""
    pages_words = _extract_page_words(source_pdf_bytes)
    reader = PdfReader(io.BytesIO(source_pdf_bytes))
    writer = PdfWriter()

    flagged = report.get("flagged_parts") or [
        s for s in report.get("sentences", []) if s.get("band") in ("high", "medium")
    ]

    # Match each flagged sentence to its exact PDF page & bounding boxes
    marks_by_page: Dict[int, List[Dict[str, Any]]] = {}
    for idx, part in enumerate(flagged, start=1):
        cid = part.get("callout_id") or idx
        preferred_page = part.get("page")
        candidate_pages: List[int] = []
        if preferred_page and preferred_page in pages_words:
            candidate_pages.append(int(preferred_page))
        for pno in sorted(pages_words.keys()):
            if pno not in candidate_pages:
                candidate_pages.append(pno)

        for pno in candidate_pages:
            rects = _find_sentence_rects_on_page(part["text"], pages_words[pno])
            if rects:
                part["page"] = pno
                marks_by_page.setdefault(pno, []).append({
                    "callout_id": cid,
                    "band": part["band"],
                    "percent": float(part.get("percent", part.get("score", 0.0) * 100.0)),
                    "reasons": part.get("reasons", []),
                    "rects": rects,
                })
                break

    # Apply vector highlights & native popup annotations to each original PDF page
    for page_idx, orig_page in enumerate(reader.pages):
        pno = page_idx + 1
        page_w = float(orig_page.mediabox.width)
        page_h = float(orig_page.mediabox.height)
        origin_x = float(orig_page.mediabox.left)
        origin_y = float(orig_page.mediabox.bottom)
        page_marks = marks_by_page.get(pno, [])

        # Attach page to writer BEFORE merging overlay (required by pypdf >= 7.0)
        writer_page = writer.add_page(orig_page)

        if page_marks:
            overlay_bytes = _build_overlay_pdf(
                page_w,
                page_h,
                page_marks,
                origin_x=origin_x,
                origin_y=origin_y,
            )
            overlay_page = PdfReader(io.BytesIO(overlay_bytes)).pages[0]
            writer_page.merge_page(overlay_page, over=True)

        # Attach interactive sticky-note popup cleanly in the RIGHT margin (never covers text!)
        used_right_ys: List[float] = []
        for mark in page_marks:
            first_x0, first_y0, first_x1, first_y1 = mark["rects"][0]
            note_y = first_y0
            while any(abs(note_y - uy) < 17.0 for uy in used_right_ys):
                note_y -= 17.5
            used_right_ys.append(note_y)
            reasons_txt = "\n".join(f"- {r}" for r in mark["reasons"])
            note_body = (
                f"[#{mark['callout_id']}] Probabilidad IA: {mark['percent']:.1f}%\n"
                f"Por qué se marcó:\n{reasons_txt}"
            )
            _attach_pdf_note_annotation(
                writer=writer,
                page_index=page_idx,
                x=page_w - 24.0,
                y=max(16.0, note_y),
                title=f"LabIA #{mark['callout_id']} ({mark['percent']:.0f}% IA)",
                body=note_body,
                band=mark["band"],
            )

    # Append the full Diagnostic Summary & "Qué partes y por qué" appendix pages
    appendix_bytes = generate_annotated_pdf_report(
        report,
        include_full_highlighted_text=False,
    )
    appendix_reader = PdfReader(io.BytesIO(appendix_bytes))
    for app_page in appendix_reader.pages:
        writer.add_page(app_page)

    out_buf = io.BytesIO()
    writer.write(out_buf)
    return out_buf.getvalue()
