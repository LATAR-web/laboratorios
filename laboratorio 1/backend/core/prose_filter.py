"""Academic boilerplate filter (Turnitin-style): identifies cover pages, TOCs,
headings, page numbers, tables, and bibliography/reference citations so non-prose
scaffolding never distorts AI detection scores."""

from __future__ import annotations

import re

TOC_PATTERN = re.compile(r"[\.…]{2,}\s*\d+\s*$|[\.…]{4,}\s*\d*\s*$")
NUMBERED_HEADING_PATTERN = re.compile(r"^\d+(?:\.\d+)+\.?\s+")
URL_PATTERN = re.compile(r"https?://|www\.|doi\.org/|doi:\s*10\.", re.IGNORECASE)
APA_CITATION_PATTERN = re.compile(
    r"^[A-ZÁÉÍÓÚÑ][a-záéíóúñ\-]+,\s+[A-ZÁÉÍÓÚÑ]\.\s*(?:[A-ZÁÉÍÓÚÑ]\.\s*)?(?:&\s+[A-ZÁÉÍÓÚÑ]|.*?\(\d{4}\))"
)
COVER_METADATA_PATTERN = re.compile(
    r"^(?:instituto\s+polit[eé]cnico|universidad|unidad\s+profesional|facultad\s+de|escuela\s+superior|"
    r"ingenier[ií]a\s+en|licenciatura\s+en|realizado\s+por|elaborado\s+por|alumno|estudiante|docente|"
    r"profesor|materia|asignatura|fecha\s+de\s+entrega|grupo|semestre|boleta|matr[ií]cula|campus|"
    r"[ií]ndice|tabla\s+de\s+contenido|referencias|bibliograf[ií]a|fuentes\s+consultadas|anexos)\b",
    re.IGNORECASE,
)
REFERENCES_HEADING_PATTERN = re.compile(
    r"^(?:\d+\.?\s*)?(?:referencias(?:\s+bibliogr[aá]ficas)?|bibliograf[ií]a|fuentes(?:\s+consultadas)?|references|works\s+cited)\s*:?$",
    re.IGNORECASE,
)


def is_references_heading(sentence: str) -> bool:
    return bool(REFERENCES_HEADING_PATTERN.match(sentence.strip()))


def is_boilerplate_sentence(sentence: str, in_references_section: bool = False) -> bool:
    """Returns True if a sentence is non-prose academic scaffolding (cover, TOC, heading, citation)."""
    s = sentence.strip()
    if not s:
        return True
    if in_references_section:
        return True

    words = re.findall(r"[a-zA-ZáéíóúñüÁÉÍÓÚÑÜ0-9]+", s)
    if len(words) < 5:
        return True

    # Table of contents dot leaders
    if TOC_PATTERN.search(s):
        return True

    # URLs / DOI / APA reference lines
    if URL_PATTERN.search(s) or APA_CITATION_PATTERN.match(s):
        return True

    # Cover page metadata / ALL CAPS institutional titles
    if COVER_METADATA_PATTERN.match(s) and len(words) <= 22:
        return True

    letters = [c for c in s if c.isalpha()]
    if letters and (sum(1 for c in letters if c.isupper()) / len(letters)) > 0.72 and len(words) <= 25:
        return True

    # Short section heading without terminal sentence punctuation
    if len(words) <= 10 and not s.endswith((".", "!", "?", '"', "”")):
        return True
    if NUMBERED_HEADING_PATTERN.match(s) and len(words) <= 18 and not s.endswith((".", "!", "?")):
        return True
    # Title-case document title / subtitle without terminal period (e.g. cover page title)
    if len(words) <= 22 and not s.endswith((".", "!", "?", ":", ";")):
        cap_words = sum(1 for w in words if len(w) >= 4 and w[0].isupper())
        long_words = sum(1 for w in words if len(w) >= 4)
        if long_words >= 4 and (cap_words / long_words) >= 0.60:
            return True

    # Numeric-heavy table rows (> 35% digits)
    digits = sum(1 for c in s if c.isdigit())
    if len(s) > 0 and (digits / len(s)) > 0.30:
        return True

    return False
