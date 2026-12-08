"""Document extraction and metadata forensics for .txt, .md, .pdf, .docx, and code files."""

from __future__ import annotations

import io
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List

CODE_EXTENSIONS = {
    ".py", ".js", ".ts", ".tsx", ".jsx", ".rs", ".go", ".java",
    ".c", ".cpp", ".cc", ".h", ".hpp", ".cs", ".php", ".rb", ".sh", ".sql",
}

TEXT_EXTENSIONS = {".txt", ".md", ".markdown", ".csv", ".json", ".tex", ".rst"}


def _safe_str(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def extract_document(filename: str, content: bytes) -> Dict[str, Any]:
    """Extracts plain text, detected mode (prose vs code), and forensic metadata findings."""
    ext = Path(filename).suffix.lower()
    metadata: Dict[str, Any] = {
        "filename": filename,
        "extension": ext or ".txt",
        "size_bytes": len(content),
    }
    findings: List[Dict[str, Any]] = []
    page_spans: List[Dict[str, int]] = []
    mode = "code" if ext in CODE_EXTENSIONS else "prose"

    if ext == ".pdf":
        text, pdf_meta, pdf_findings, page_spans = _extract_pdf(content)
        metadata.update(pdf_meta)
        findings.extend(pdf_findings)
    elif ext == ".docx":
        text, docx_meta, docx_findings = _extract_docx(content)
        metadata.update(docx_meta)
        findings.extend(docx_findings)
    else:
        try:
            text = content.decode("utf-8")
        except UnicodeDecodeError:
            text = content.decode("latin-1", errors="replace")
        metadata["format"] = "source_code" if mode == "code" else "plain_text"

    return {
        "text": text,
        "mode": mode,
        "metadata": metadata,
        "metadata_findings": findings,
        "page_spans": page_spans,
    }


def _extract_pdf(content: bytes) -> tuple[str, Dict[str, Any], List[Dict[str, Any]], List[Dict[str, int]]]:
    import re
    from pdfminer.high_level import extract_pages
    from pdfminer.layout import LTTextContainer, LTTextLine
    from pypdf import PdfReader

    # 1) Extract text cleanly with pdfminer.six (preserves word spaces on Word/LibreOffice/Docs PDFs
    #    where pypdf often concatenates words without spaces)
    pages_text: List[str] = []
    page_spans: List[Dict[str, int]] = []
    cursor = 0
    page_count = 0

    for page_num, page_layout in enumerate(extract_pages(io.BytesIO(content)), start=1):
        page_count = page_num
        blocks: List[str] = []
        for elem in page_layout:
            if not isinstance(elem, LTTextContainer):
                continue
            line_parts: List[str] = []
            for line in elem:
                if not isinstance(line, LTTextLine):
                    continue
                lt = line.get_text().strip()
                if not lt:
                    continue
                line_parts.append(lt)
            if not line_parts:
                continue
            # Join wrapped lines inside the same text box cleanly (de-hyphenate soft line breaks)
            joined = line_parts[0]
            for nxt in line_parts[1:]:
                if joined.endswith("-") and len(joined) > 2 and joined[-2].isalpha() and nxt[0].islower():
                    joined = joined[:-1] + nxt
                else:
                    joined = f"{joined} {nxt}"
            # Collapse repeated internal spaces while keeping readable text
            joined = re.sub(r"[ \t]{2,}", " ", joined).strip()
            if joined:
                blocks.append(joined)

        extracted = "\n\n".join(blocks).strip()
        if pages_text:
            cursor += 2  # "\n\n" page separator
        start = cursor
        end = start + len(extracted)
        page_spans.append({"page": page_num, "start": start, "end": end})
        pages_text.append(extracted)
        cursor = end

    text = "\n\n".join(pages_text).strip()

    # 2) Read PDF metadata with pypdf
    reader = PdfReader(io.BytesIO(content))
    if page_count == 0:
        page_count = len(reader.pages)
    raw_meta = reader.metadata or {}
    creator = _safe_str(raw_meta.get("/Creator"))
    producer = _safe_str(raw_meta.get("/Producer"))
    author = _safe_str(raw_meta.get("/Author"))
    creation_date = _safe_str(raw_meta.get("/CreationDate"))
    mod_date = _safe_str(raw_meta.get("/ModDate"))

    meta = {
        "format": "pdf",
        "page_count": page_count,
        "author": author,
        "creator": creator,
        "producer": producer,
        "creation_date": creation_date,
        "mod_date": mod_date,
    }

    findings: List[Dict[str, Any]] = []
    combined_tool = f"{creator} {producer}".lower()
    if any(k in combined_tool for k in ["chatgpt", "openai", "claude", "anthropic", "perplexity"]):
        findings.append({
            "code": "PDF_AI_PRODUCER",
            "severity": "high",
            "title": "Metadato PDF asociado a herramienta de IA",
            "detail": f"Creator/Producer contiene referencia directa: '{creator}' / '{producer}'.",
            "count": 1,
        })
    if not author and len(text.split()) >= 250:
        findings.append({
            "code": "PDF_NO_AUTHOR",
            "severity": "low",
            "title": "PDF sin metadato de autor",
            "detail": "El documento extenso no registra autor en los metadatos (común al exportar desde generadores web o imprimir desde navegador).",
            "count": 1,
        })
    if creation_date and mod_date and creation_date == mod_date and len(text.split()) >= 400:
        findings.append({
            "code": "PDF_SINGLE_SHOT_TIMESTAMP",
            "severity": "low",
            "title": "Creación y modificación idénticas en PDF extenso",
            "detail": "El archivo se generó en un único paso sin ediciones posteriores registradas (puede deberse a exportación limpia o pegado completo).",
            "count": 1,
        })

    return text, meta, findings, page_spans


def _extract_docx(content: bytes) -> tuple[str, Dict[str, Any], List[Dict[str, Any]]]:
    import docx

    doc = docx.Document(io.BytesIO(content))
    paragraphs = [p.text for p in doc.paragraphs if p.text.strip()]
    # Also extract table cell text if present
    for table in doc.tables:
        for row in table.rows:
            row_vals = [cell.text.strip() for cell in row.cells if cell.text.strip()]
            if row_vals:
                paragraphs.append(" | ".join(row_vals))
    text = "\n\n".join(paragraphs).strip()

    props = doc.core_properties
    author = _safe_str(props.author)
    last_modified_by = _safe_str(props.last_modified_by)
    revision = props.revision
    created = props.created
    modified = props.modified

    elapsed_minutes = None
    if isinstance(created, datetime) and isinstance(modified, datetime):
        elapsed_minutes = round(abs((modified - created).total_seconds()) / 60.0, 2)

    meta = {
        "format": "docx",
        "paragraph_count_raw": len(doc.paragraphs),
        "author": author,
        "last_modified_by": last_modified_by,
        "revision": revision,
        "created": created.isoformat() if isinstance(created, datetime) else "",
        "modified": modified.isoformat() if isinstance(modified, datetime) else "",
        "edit_span_minutes": elapsed_minutes,
    }

    findings: List[Dict[str, Any]] = []
    word_count = len(text.split())
    if word_count >= 300 and revision is not None and revision <= 1:
        findings.append({
            "code": "DOCX_SINGLE_REVISION",
            "severity": "medium",
            "title": "Documento extenso con una sola revisión",
            "detail": f"El archivo DOCX tiene {word_count} palabras pero solo {revision} revisión registrada (frecuente cuando se pega un texto completo ya redactado).",
            "count": 1,
        })
    if word_count >= 350 and elapsed_minutes is not None and elapsed_minutes < 3.0:
        findings.append({
            "code": "DOCX_RAPID_CREATION",
            "severity": "high",
            "title": "Tiempo de edición extremadamente breve para la extensión",
            "detail": f"Documento de {word_count} palabras con solo {elapsed_minutes:.1f} minutos entre creación y última modificación.",
            "count": 1,
        })

    return text, meta, findings
