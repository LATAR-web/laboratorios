"""Bilingual (Spanish + English) AI Discourse, Structural Pattern & N-gram Perplexity Analyzer."""

from __future__ import annotations

import math
import re
from collections import Counter
from typing import Any, Dict, List, Tuple

# Curated high-precision LLM discourse markers (Spanish & English)
SPANISH_AI_MARKERS: List[Tuple[str, float, str]] = [
    (r"\bcabe destacar que\b", 0.22, "Muletilla académica típica de LLM ('cabe destacar que')"),
    (r"\bes importante señalar que\b", 0.22, "Transición fórmula de LLM ('es importante señalar que')"),
    (r"\bes fundamental destacar\b", 0.20, "Énfasis fórmula de LLM ('es fundamental destacar')"),
    (r"\ben conclusión\b", 0.14, "Cierre estándar de resumen LLM ('en conclusión')"),
    (r"\ben resumen\b", 0.12, "Cierre estándar de resumen ('en resumen')"),
    (r"\ben definitiva\b", 0.14, "Conector de cierre formal ('en definitiva')"),
    (r"\ben última instancia\b", 0.16, "Conector de síntesis frecuente en IA ('en última instancia')"),
    (r"\ben la actualidad\b", 0.14, "Apertura genérica muy usada por LLM ('en la actualidad')"),
    (r"\ba lo largo de la historia\b", 0.18, "Apertura enciclopédica cliché ('a lo largo de la historia')"),
    (r"\ben el ámbito de\b", 0.16, "Locución formal repetitiva ('en el ámbito de')"),
    (r"\bjuega un papel (?:crucial|fundamental|clave|indispensable)\b", 0.24, "Cliché LLM ('juega un papel crucial/fundamental')"),
    (r"\bdesempeña un (?:papel|rol) (?:crucial|fundamental|clave|indispensable)\b", 0.24, "Cliché LLM ('desempeña un papel/rol fundamental')"),
    (r"\bun enfoque integral\b", 0.20, "Fórmula corporativa/IA ('un enfoque integral')"),
    (r"\bsin lugar a dudas\b", 0.15, "Refuerzo retórico frecuente en LLM ('sin lugar a dudas')"),
    (r"\bpor un lado\b.{5,220}\bpor otro lado\b", 0.22, "Estructura simétrica balanceada ('por un lado ... por otro lado')"),
    (r"\bno solo\b.{4,140}\bsino también\b", 0.18, "Paralelismo retórico frecuente en IA ('no solo ... sino también')"),
    (r"\bresulta (?:fundamental|imprescindible|esencial|determinante)\b", 0.16, "Fórmula evaluativa impersonal ('resulta fundamental/esencial')"),
    (r"\bpunto de inflexión\b", 0.16, "Metáfora frecuente en LLM ('punto de inflexión')"),
    (r"\bpilar fundamental\b", 0.18, "Metáfora cliché en LLM ('pilar fundamental')"),
    (r"\bsociedad contemporánea\b", 0.16, "Expresión enciclopédica genérica ('sociedad contemporánea')"),
    (r"\boportunidades sin precedentes\b", 0.22, "Cliché clásico de LLM ('oportunidades sin precedentes')"),
    (r"\basimismo,\b", 0.10, "Conector aditivo formal sobreutilizado ('asimismo')"),
    (r"\bno obstante,\b", 0.09, "Conector adversativo formal ('no obstante')"),
    (r"\bpor consiguiente,\b", 0.14, "Conector consecutivo formal ('por consiguiente')"),
]

ENGLISH_AI_MARKERS: List[Tuple[str, float, str]] = [
    (r"\bdelve(?:s|d|ing)? into\b", 0.28, "High-frequency LLM lexical signature ('delve into')"),
    (r"\btapestry of\b", 0.28, "Classic LLM metaphor ('tapestry of')"),
    (r"\btestament to\b", 0.22, "Classic LLM phrasing ('testament to')"),
    (r"\bit is worth noting\b", 0.22, "LLM transition formula ('it is worth noting')"),
    (r"\bit is important to (?:note|emphasize|highlight)\b", 0.22, "LLM transition formula"),
    (r"\bin today'?s rapidly evolving\b", 0.26, "Classic LLM essay opener ('in today's rapidly evolving')"),
    (r"\bplays? a (?:pivotal|crucial|vital|key) role\b", 0.22, "LLM cliché ('plays a pivotal/crucial role')"),
    (r"\bin conclusion,\b", 0.14, "Standard LLM closing transition ('in conclusion')"),
    (r"\bin summary,\b", 0.12, "Standard LLM closing transition ('in summary')"),
    (r"\bfurthermore,\b", 0.11, "Overused formal LLM connector ('furthermore')"),
    (r"\bmoreover,\b", 0.11, "Overused formal LLM connector ('moreover')"),
    (r"\bon one hand\b.{5,220}\bon the other hand\b", 0.22, "Symmetric contrast template ('on one hand ... on the other hand')"),
    (r"\bnot only\b.{4,140}\bbut also\b", 0.16, "Symmetric parallelism ('not only ... but also')"),
    (r"\bmultifaceted\b", 0.18, "High-frequency LLM adjective ('multifaceted')"),
    (r"\bcornerstone(?:s)? of\b", 0.18, "LLM metaphor ('cornerstone of')"),
    (r"\bseamless(?:ly)?\b", 0.14, "Corporate/LLM buzzword ('seamless')"),
    (r"\bcomprehensive overview\b", 0.20, "LLM summary phrase ('comprehensive overview')"),
    (r"\bultimately,\b", 0.10, "Frequent LLM concluding adverb ('ultimately')"),
]

# Authentic human colloquial / lived-experience markers (reduce false positives!)
HUMAN_AUTHENTICITY_MARKERS: List[Tuple[str, float]] = [
    # Spanish
    (r"\b(?:bueno,|o sea|la verdad|sinceramente|al final|ni siquiera|casi que|medio )\b", 0.10),
    (r"\b(?:ojo:|qué lío|un poco raro|se cayó|nos faltó|me di cuenta|en mi opinión)\b", 0.12),
    (r"[¿¡]", 0.08),
    # English
    (r"\b(?:honestly,|kinda|turns out|weird|messy|hassle|rookie|heads up|barely)\b", 0.12),
    (r"\b(?:i'm|don't|wasn't|didn't|can't|won't|it's|we're)\b", 0.07),
]

SPANISH_STOPWORDS = {
    "el", "la", "los", "las", "de", "del", "en", "y", "a", "que", "es", "por",
    "con", "para", "una", "un", "como", "más", "pero", "sus", "al", "se", "su",
}
ENGLISH_STOPWORDS = {
    "the", "of", "and", "to", "in", "is", "that", "for", "it", "with", "as",
    "on", "was", "are", "be", "this", "by", "from", "or", "an", "but", "not",
}


def detect_language(text: str) -> str:
    tokens = re.findall(r"[a-zA-ZáéíóúñüÁÉÍÓÚÑÜ]+", text.lower())
    es_hits = sum(1 for t in tokens if t in SPANISH_STOPWORDS)
    en_hits = sum(1 for t in tokens if t in ENGLISH_STOPWORDS)
    if es_hits == 0 and en_hits == 0:
        return "es"
    return "es" if es_hits >= en_hits else "en"


class NgramPerplexityModel:
    """Smoothed character/word bigram cross-entropy model trained on the lab corpus.
    Computes how much closer an input text's token transitions are to AI vs. Human reference distributions."""

    def __init__(self) -> None:
        self.human_uni: Counter[str] = Counter()
        self.human_bi: Counter[Tuple[str, str]] = Counter()
        self.ai_uni: Counter[str] = Counter()
        self.ai_bi: Counter[Tuple[str, str]] = Counter()
        self.vocab_size: int = 1

    @staticmethod
    def _tokenize(text: str) -> List[str]:
        return re.findall(r"[a-zA-Záéíóúñü0-9]+", text.lower())

    def fit(self, samples: List[Dict[str, Any]]) -> None:
        self.human_uni.clear()
        self.human_bi.clear()
        self.ai_uni.clear()
        self.ai_bi.clear()
        vocab = set()
        for item in samples:
            toks = ["<s>"] + self._tokenize(item["text"]) + ["</s>"]
            vocab.update(toks)
            is_ai = int(item["label"]) == 1
            uni = self.ai_uni if is_ai else self.human_uni
            bi = self.ai_bi if is_ai else self.human_bi
            for i, tok in enumerate(toks):
                uni[tok] += 1
                if i > 0:
                    bi[(toks[i - 1], tok)] += 1
        self.vocab_size = max(len(vocab), 10)

    def _cross_entropy(self, toks: List[str], uni: Counter[str], bi: Counter[Tuple[str, str]]) -> float:
        if len(toks) < 2:
            return 10.0
        alpha = 0.25
        total_uni = sum(uni.values()) + alpha * self.vocab_size
        nll = 0.0
        count = 0
        for i in range(1, len(toks)):
            prev, curr = toks[i - 1], toks[i]
            bi_count = bi.get((prev, curr), 0)
            prev_count = uni.get(prev, 0)
            # Interpolated Laplace-smoothed bigram + unigram backoff
            p_bi = (bi_count + alpha) / (prev_count + alpha * self.vocab_size)
            p_uni = (uni.get(curr, 0) + alpha) / total_uni
            p = 0.65 * p_bi + 0.35 * p_uni
            nll += -math.log2(max(p, 1e-12))
            count += 1
        return nll / max(count, 1)

    def score_text(self, text: str) -> Dict[str, float]:
        toks = ["<s>"] + self._tokenize(text) + ["</s>"]
        ce_human = self._cross_entropy(toks, self.human_uni, self.human_bi)
        ce_ai = self._cross_entropy(toks, self.ai_uni, self.ai_bi)
        # Positive delta => lower perplexity under AI language model => more AI-like
        delta = ce_human - ce_ai
        # Sigmoid mapping to 0..1
        ai_prob = 1.0 / (1.0 + math.exp(-2.8 * delta))
        return {
            "human_cross_entropy": round(ce_human, 4),
            "ai_cross_entropy": round(ce_ai, 4),
            "perplexity_proxy": round(min(2.0 ** ce_ai, 9999.0), 2),
            "lm_delta": round(delta, 4),
            "lm_ai_score": round(ai_prob, 4),
        }


def analyze_discourse(text: str, lm_model: NgramPerplexityModel | None = None) -> Dict[str, Any]:
    """Analyzes lexical/discourse markers, structural templates, and n-gram perplexity."""
    lang = detect_language(text)
    lower = text.lower()
    words = re.findall(r"[a-zA-Záéíóúñü]+", lower)
    word_count = max(len(words), 1)

    markers = SPANISH_AI_MARKERS if lang == "es" else ENGLISH_AI_MARKERS
    # Also scan secondary language lightly in case of bilingual/mixed documents
    secondary = ENGLISH_AI_MARKERS if lang == "es" else SPANISH_AI_MARKERS

    matched_markers: List[Dict[str, Any]] = []
    ai_weight_sum = 0.0

    for pattern, weight, reason in markers + secondary:
        matches = list(re.finditer(pattern, lower, flags=re.DOTALL))
        if matches:
            count = len(matches)
            contribution = weight * (1.0 + 0.35 * (count - 1))
            ai_weight_sum += contribution
            matched_markers.append({
                "phrase": matches[0].group(0)[:60],
                "count": count,
                "weight": round(contribution, 3),
                "reason": reason,
            })

    # Structural Markdown / LLM list templates: e.g. "- **Concepto:** explicación..."
    bold_bullet_matches = re.findall(r"(?:^|\n)\s*(?:[-*•]|\d+\.)\s+\*\*[^*\n]{2,50}\*\*\s*:", text)
    if len(bold_bullet_matches) >= 2:
        w = min(0.35, 0.14 * len(bold_bullet_matches))
        ai_weight_sum += w
        matched_markers.append({
            "phrase": bold_bullet_matches[0].strip()[:50],
            "count": len(bold_bullet_matches),
            "weight": round(w, 3),
            "reason": "Patrón de lista con encabezados en negrita (**Tema:** ...) muy típico de ChatGPT/Claude",
        })

    # Tripartite enumeration symmetry: "X, Y y Z" / "X, Y, and Z"
    tri_pattern = (
        r"\b[a-záéíóúñ]{4,}\s*,\s*[a-záéíóúñ]{4,}\s+y\s+[a-záéíóúñ]{4,}\b"
        if lang == "es"
        else r"\b[a-z]{4,}\s*,\s*[a-z]{4,}\s*,?\s+and\s+[a-z]{4,}\b"
    )
    tri_hits = len(re.findall(tri_pattern, lower))
    if tri_hits >= 2:
        w = min(0.24, 0.08 * tri_hits)
        ai_weight_sum += w
        matched_markers.append({
            "phrase": f"{tri_hits} enumeraciones tripartitas",
            "count": tri_hits,
            "weight": round(w, 3),
            "reason": "Cadencia repetitiva en tríadas ('A, B y C'), muy habitual en prosa generada por IA",
        })

    # Human authenticity cues (dampen false positives)
    human_weight_sum = 0.0
    human_hits = 0
    for pattern, weight in HUMAN_AUTHENTICITY_MARKERS:
        hits = len(re.findall(pattern, lower))
        if hits:
            human_hits += hits
            human_weight_sum += weight * min(hits, 4)

    # Normalize discourse score by document length so long essays aren't unfairly penalized
    length_norm = math.sqrt(max(word_count / 90.0, 0.6))
    normalized_ai = ai_weight_sum / length_norm
    normalized_human = human_weight_sum / length_norm

    raw_discourse = 0.38 + (normalized_ai * 0.72) - (normalized_human * 0.45)
    marker_score = max(0.02, min(0.98, raw_discourse))

    lm_metrics = lm_model.score_text(text) if lm_model is not None else {
        "human_cross_entropy": 0.0,
        "ai_cross_entropy": 0.0,
        "perplexity_proxy": 0.0,
        "lm_delta": 0.0,
        "lm_ai_score": 0.5,
    }

    combined_score = (0.62 * marker_score + 0.38 * lm_metrics["lm_ai_score"]) if lm_model is not None else marker_score

    return {
        "language": lang,
        "marker_count": len(matched_markers),
        "human_cue_count": human_hits,
        "matched_markers": matched_markers[:15],
        "marker_score": round(marker_score, 4),
        "lm_metrics": lm_metrics,
        "discourse_ai_score": round(max(0.0, min(1.0, combined_score)), 4),
    }


def score_sentence_discourse(sentence: str, lang: str) -> Tuple[float, List[str]]:
    """Returns (boost_score, detailed_reasons) for a single sentence in the heatmap & PDF report."""
    lower = sentence.lower()
    reasons: List[str] = []
    boost = 0.0
    primary = SPANISH_AI_MARKERS if lang == "es" else ENGLISH_AI_MARKERS
    secondary = ENGLISH_AI_MARKERS if lang == "es" else SPANISH_AI_MARKERS
    for pattern, weight, reason in primary + secondary:
        m = re.search(pattern, lower, flags=re.DOTALL)
        if m:
            matched_txt = m.group(0).strip()[:48]
            boost += weight * 1.15
            reasons.append(f"{reason} -> \"{matched_txt}\"")
    if re.search(r"\*\*[^*\n]{2,50}\*\*\s*:", sentence):
        boost += 0.25
        reasons.append("Formato de viñeta con encabezado en negrita (**Tema:**) muy típico de LLM")
    # Check tripartite enumeration inside sentence
    tri_pattern = (
        r"\b[a-záéíóúñ]{4,}\s*,\s*[a-záéíóúñ]{4,}\s+y\s+[a-záéíóúñ]{4,}\b"
        if lang == "es"
        else r"\b[a-z]{4,}\s*,\s*[a-z]{4,}\s*,?\s+and\s+[a-z]{4,}\b"
    )
    if re.search(tri_pattern, lower):
        boost += 0.09
        reasons.append("Enumeración tripartita simétrica ('A, B y C') habitual en redacción de IA")
    for pattern, weight in HUMAN_AUTHENTICITY_MARKERS:
        if re.search(pattern, lower):
            boost -= weight * 0.9
    return boost, reasons[:4]
