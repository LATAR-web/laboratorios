"""Specialized Source Code AI Pattern & AST Analyzer for programming assignments."""

from __future__ import annotations

import ast
import math
import re
from typing import Any, Dict, List

AI_COMMENT_PATTERNS = [
    (r"#\s*(?:Initialize|Define|Calculate|Check if|Iterate through|Return the|Handle|Ensure|Example usage|Main execution)", "Comentario narrativo paso a paso muy típico de código generado por LLM"),
    (r"//\s*(?:Initialize|Define|Calculate|Check if|Iterate through|Return the|Handle|Ensure|Example usage)", "Comentario narrativo redundante paso a paso estilo LLM"),
    (r"#\s*(?:Inicializar|Definir|Calcular|Verificar si|Iterar sobre|Retornar el|Manejar|Ejemplo de uso)", "Comentario obvio en español paso a paso estilo LLM"),
    (r"//\s*(?:Inicializar|Definir|Calcular|Verificar si|Iterar sobre|Retornar el|Manejar|Ejemplo de uso)", "Comentario obvio paso a paso estilo LLM"),
    (r"(?:Args:|Returns:|Raises:|Parameters:|Example:)", "Docstring enciclopédico completo estilo Google/NumPy"),
]

GENERIC_AI_IDENTIFIERS = {
    "result", "output", "temp_value", "processed_data", "input_data", "data_list",
    "calculate_average", "process_items", "handle_request", "validate_input",
    "resultado", "datos_entrada", "datos_procesados", "calcular_promedio",
}


def looks_like_code(text: str) -> bool:
    """Heuristically detects whether pasted text is source code."""
    code_tokens = [
        r"\bdef\s+\w+\s*\(",
        r"\bclass\s+\w+[\s:(]",
        r"\bfunction\s+\w+\s*\(",
        r"\bconst\s+\w+\s*=",
        r"\bfn\s+\w+\s*\(",
        r"\bpublic\s+(?:static\s+)?\w+",
        r"#include\s*<",
        r"\bimport\s+[\w.{}, ]+",
        r"=>\s*\{",
    ]
    hits = sum(1 for pat in code_tokens if re.search(pat, text))
    brace_lines = sum(1 for line in text.splitlines() if line.strip().endswith((";", "{", "}", ":")))
    total_lines = max(len(text.splitlines()), 1)
    return hits >= 2 or (hits >= 1 and brace_lines / total_lines > 0.25)


def analyze_code(text: str) -> Dict[str, Any]:
    """Analyzes source code for LLM-generated structural, comment, and AST signatures."""
    lines = text.splitlines()
    non_empty = [ln for ln in lines if ln.strip()]
    total_lines = max(len(non_empty), 1)

    comment_lines = [
        ln for ln in non_empty
        if ln.strip().startswith(("#", "//", "/*", "*", "'''", '"""'))
    ]
    comment_ratio = len(comment_lines) / total_lines

    # Line length uniformity
    lengths = [len(ln) for ln in non_empty]
    mean_len = sum(lengths) / len(lengths) if lengths else 0.0
    std_len = math.sqrt(sum((x - mean_len) ** 2 for x in lengths) / len(lengths)) if len(lengths) > 1 else 0.0
    cv_len = (std_len / mean_len) if mean_len > 0 else 0.5

    # Step-by-step AI comment pattern matches
    matched_signals: List[Dict[str, Any]] = []
    pattern_score = 0.0
    for pat, desc in AI_COMMENT_PATTERNS:
        hits = re.findall(pat, text)
        if hits:
            pattern_score += min(0.55, 0.16 * len(hits))
            matched_signals.append({
                "signal": desc,
                "count": len(hits),
                "sample": hits[0][:60],
            })

    # Generic identifiers
    identifiers = re.findall(r"\b[a-zA-Z_][a-zA-Z0-9_]{2,}\b", text)
    generic_hits = sorted({ident for ident in identifiers if ident.lower() in GENERIC_AI_IDENTIFIERS})
    if len(generic_hits) >= 2:
        matched_signals.append({
            "signal": "Identificadores genéricos frecuentes en plantillas de IA",
            "count": len(generic_hits),
            "sample": ", ".join(generic_hits[:5]),
        })

    # Python AST deep inspection if valid Python
    ast_info: Dict[str, Any] = {"parsed_python_ast": False}
    ast_score = 0.0
    try:
        tree = ast.parse(text)
        funcs = [n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))]
        documented = sum(1 for f in funcs if ast.get_docstring(f))
        typed_args = 0
        total_args = 0
        for f in funcs:
            for arg in f.args.args:
                total_args += 1
                if arg.annotation is not None:
                    typed_args += 1
        doc_coverage = (documented / len(funcs)) if funcs else 0.0
        type_coverage = (typed_args / total_args) if total_args else 0.0
        has_main_guard = "__name__" in text and "__main__" in text
        ast_info = {
            "parsed_python_ast": True,
            "function_count": len(funcs),
            "docstring_coverage": round(doc_coverage, 3),
            "type_annotation_coverage": round(type_coverage, 3),
            "has_main_guard": has_main_guard,
        }
        if len(funcs) >= 1 and doc_coverage >= 0.9:
            ast_score += 0.30
            matched_signals.append({
                "signal": "100% de funciones con docstrings formales completos",
                "count": documented,
                "sample": f"{documented}/{len(funcs)} funciones documentadas",
            })
        if total_args >= 1 and type_coverage >= 0.85:
            ast_score += 0.18
        if has_main_guard and len(funcs) >= 1 and comment_ratio > 0.15:
            ast_score += 0.18
    except SyntaxError:
        pass

    # Comment ratio signal: LLM tutorial/homework code often has 20%-45% explanatory comments
    comment_signal = 0.0
    if 0.18 <= comment_ratio <= 0.50:
        comment_signal = 0.78
    elif comment_ratio > 0.50:
        comment_signal = 0.88
    elif comment_ratio >= 0.10:
        comment_signal = 0.42
    else:
        comment_signal = 0.14

    # Uniformity signal
    uniformity_signal = max(0.0, min(1.0, (0.65 - cv_len) / 0.40))
    generic_signal = min(1.0, len(generic_hits) / 3.0)

    code_ai_score = max(
        0.05,
        min(
            0.97,
            0.24 * comment_signal
            + 0.34 * min(1.0, pattern_score)
            + 0.12 * uniformity_signal
            + 0.14 * generic_signal
            + 0.16 * min(1.0, ast_score * 1.5),
        ),
    )

    return {
        "is_code": True,
        "line_count": len(lines),
        "non_empty_lines": len(non_empty),
        "comment_lines": len(comment_lines),
        "comment_ratio": round(comment_ratio, 4),
        "line_length_cv": round(cv_len, 4),
        "generic_identifiers": generic_hits[:8],
        "ast_metrics": ast_info,
        "matched_signals": matched_signals,
        "code_ai_score": round(code_ai_score, 4),
    }
