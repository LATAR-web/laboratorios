"""Bilingual (Spanish + English) AI Discourse, Impersonal Syntax, Orthographic Naturalness & N-gram Perplexity Analyzer."""

from __future__ import annotations

import math
import re
from collections import Counter
from typing import Any, Dict, List, Tuple

# High-precision LLM discourse & structural markers (Spanish — classic AND subtle GPT-4/Claude/Gemini)
SPANISH_AI_MARKERS: List[Tuple[str, float, str]] = [
    (r"\bcabe (?:destacar|mencionar|recalcar|señalar) que\b", 0.28, "Muletilla académica típica de LLM ('cabe destacar/mencionar/recalcar que')"),
    (r"\bes (?:importante|fundamental|crucial|esencial|imprescindible) (?:señalar|destacar|mencionar|subrayar|recalcar) que\b", 0.28, "Fórmula de énfasis típica de LLM"),
    (r"\ben conclusión\b", 0.18, "Cierre estándar de resumen LLM ('en conclusión')"),
    (r"\ben resumen\b", 0.15, "Cierre estándar de resumen ('en resumen')"),
    (r"\ben definitiva\b", 0.16, "Conector de cierre formal frecuente en IA ('en definitiva')"),
    (r"\ben última instancia\b", 0.18, "Conector de síntesis frecuente en IA ('en última instancia')"),
    (r"\ben la actualidad\b", 0.16, "Apertura genérica muy usada por LLM ('en la actualidad')"),
    (r"\ba lo largo de la historia\b", 0.20, "Apertura enciclopédica cliché ('a lo largo de la historia')"),
    (r"\ben el ámbito de\b", 0.18, "Locución formal repetitiva ('en el ámbito de')"),
    (r"\bdesde el punto de vista de\b", 0.16, "Apertura analítica plantilla ('desde el punto de vista de')"),
    (r"\b(?:juega|desempeña) un (?:papel|rol) (?:crucial|fundamental|clave|indispensable|central)\b", 0.28, "Cliché LLM ('juega/desempeña un papel fundamental')"),
    (r"\bun enfoque (?:integral|holístico|equilibrado|proactivo)\b", 0.22, "Fórmula típica de IA ('un enfoque integral/equilibrado')"),
    (r"\bsin lugar a dudas\b", 0.16, "Refuerzo retórico frecuente en LLM ('sin lugar a dudas')"),
    (r"\bpor un lado\b.{5,220}\bpor otro lado\b", 0.24, "Estructura simétrica balanceada ('por un lado ... por otro lado')"),
    (r"\bno solo\b.{4,140}\bsino también\b", 0.18, "Paralelismo retórico frecuente en IA ('no solo ... sino también')"),
    (r"\bresulta (?:fundamental|imprescindible|esencial|determinante|clave|indispensable)\b", 0.18, "Fórmula evaluativa impersonal ('resulta fundamental/esencial')"),
    (r"\bpunto de inflexión\b", 0.18, "Metáfora frecuente en LLM ('punto de inflexión')"),
    (r"\bpilar fundamental\b", 0.20, "Metáfora cliché en LLM ('pilar fundamental')"),
    (r"\bsociedad contemporánea\b", 0.18, "Expresión enciclopédica genérica ('sociedad contemporánea')"),
    (r"\boportunidades sin precedentes\b", 0.25, "Cliché clásico de LLM ('oportunidades sin precedentes')"),
    (r"\bsin embargo,\s+(?:esto no significa|es importante|su impacto|la calidad|esta transición|esta arquitectura)\b", 0.22, "Giro adversativo plantilla de LLM ('Sin embargo, esto no significa / ...')"),
    (r"\ben consecuencia,\b", 0.14, "Conector consecutivo formal frecuente en LLM ('En consecuencia,')"),
    (r"\bpor consiguiente,\b", 0.16, "Conector consecutivo formal ('Por consiguiente,')"),
    (r"\bpor ello,\b", 0.13, "Conector causal formal frecuente en LLM ('Por ello,')"),
    (r"\bpor lo tanto,\b", 0.12, "Conector consecutivo estándar ('Por lo tanto,')"),
    (r"\bde esta (?:manera|forma),\b", 0.14, "Conector de cierre de párrafo típico de LLM ('De esta manera/forma,')"),
    (r"\bde este modo,\b", 0.15, "Conector conclusivo formal ('De este modo,')"),
    (r"\basimismo,\b", 0.13, "Conector aditivo formal sobreutilizado ('Asimismo,')"),
    (r"\bno obstante,\b", 0.12, "Conector adversativo formal ('No obstante,')"),
    (r"\badicionalmente,\b", 0.16, "Conector aditivo corporativo/LLM ('Adicionalmente,')"),
    (r"\bse (?:define|caracteriza|consolida|convierte|traduce) (?:como|por|en)\b", 0.14, "Construcción definitoria impersonal ('se define/caracteriza/consolida como')"),
    (r"\bse ha consolidado como\b", 0.18, "Fórmula de consolidación típica de LLM ('se ha consolidado como')"),
    (r"\bpermite (?:optimizar|garantizar|fortalecer|maximizar|reducir significativamente|identificar)\b", 0.16, "Verbo funcional típico de LLM ('permite optimizar/garantizar')"),
    (r"\bde (?:manera|forma) (?:significativa|eficiente|sostenible|constructiva|oportuna|decisiva)\b", 0.16, "Adverbialización formal típica de LLM ('de manera significativa/eficiente')"),
    (r"\bes (?:fundamental|clave|esencial|necesario|importante) (?:distinguir|comprender|entender|reconocer|analizar|recordar)\b", 0.22, "Fórmula expositiva típica de GPT-4/Claude ('es fundamental distinguir/comprender')"),
    (r"\bpara comprender (?:el|la|este|esta|mejor)\b", 0.16, "Apertura didáctica frecuente en LLM ('para comprender el alcance/...')"),
    (r"\ben este sentido,\b", 0.16, "Conector explicativo muy repetido por LLM ('En este sentido,')"),
    (r"\b(?:en gran medida|en mayor o menor medida)\b", 0.14, "Matizador formal frecuente en LLM ('en gran medida')"),
    (r"\bla (?:l[oó]gica|lecci[oó]n|respuesta|clave) es (?:simple|clara|evidente|directa)\b", 0.22, "Frase bisagra de síntesis típica de GPT-4/Claude ('la lógica/lección es clara')"),
    (r"\bno (?:son|es) ajen[oa]s? a este proceso\b", 0.24, "Transición retórica clásica de LLM ('no son ajenos a este proceso')"),
    (r"\bno (?:se trata|es|son|dependen|basta|han permanecido|ha permanecido) [^.;\n]{4,75},?\s+sino (?:que|de|en)\b", 0.20, "Contraste retórico característico de LLM ('no X, sino Y')"),
    (r"\ba nivel de (?:infraestructura|gobernanza|mercado|ecosistema|industria|regi[oó]n|sistema)\b", 0.15, "Apertura temática típica de LLM ('a nivel de infraestructura/mercado')"),
    (r"\b(?:un ejemplo de ello es|como señala un análisis|los límites del sistema nos recuerdan)\b", 0.16, "Conector ejemplificador típico de ensayo LLM"),
    (r"—[^—\n]{8,140}—", 0.20, "Inciso explicativo entre rayas largas (—...—), firma frecuente de ChatGPT/Claude en español"),
]

ENGLISH_AI_MARKERS: List[Tuple[str, float, str]] = [
    (r"\bdelve(?:s|d|ing)? into\b", 0.30, "High-frequency LLM lexical signature ('delve into')"),
    (r"\btapestry of\b", 0.30, "Classic LLM metaphor ('tapestry of')"),
    (r"\btestament to\b", 0.24, "Classic LLM phrasing ('testament to')"),
    (r"\bit is worth noting\b", 0.25, "LLM transition formula ('it is worth noting')"),
    (r"\bit is important to (?:note|emphasize|highlight)\b", 0.25, "LLM transition formula"),
    (r"\bin today'?s rapidly evolving\b", 0.28, "Classic LLM essay opener ('in today's rapidly evolving')"),
    (r"\bplays? a (?:pivotal|crucial|vital|key) role\b", 0.24, "LLM cliché ('plays a pivotal/crucial role')"),
    (r"\bin conclusion,\b", 0.16, "Standard LLM closing transition ('in conclusion')"),
    (r"\bin summary,\b", 0.14, "Standard LLM closing transition ('in summary')"),
    (r"\bfurthermore,\b", 0.14, "Overused formal LLM connector ('furthermore')"),
    (r"\bmoreover,\b", 0.14, "Overused formal LLM connector ('moreover')"),
    (r"\bconsequently,\b", 0.13, "Formal LLM connector ('consequently')"),
    (r"\badditionally,\b", 0.14, "Formal LLM connector ('additionally')"),
    (r"\bon one hand\b.{5,220}\bon the other hand\b", 0.24, "Symmetric contrast template ('on one hand ... on the other hand')"),
    (r"\bnot only\b.{4,140}\bbut also\b", 0.18, "Symmetric parallelism ('not only ... but also')"),
    (r"\bmultifaceted\b", 0.20, "High-frequency LLM adjective ('multifaceted')"),
    (r"\bcornerstone(?:s)? of\b", 0.20, "LLM metaphor ('cornerstone of')"),
    (r"\bseamless(?:ly)?\b", 0.16, "Corporate/LLM buzzword ('seamless')"),
    (r"\bcomprehensive overview\b", 0.22, "LLM summary phrase ('comprehensive overview')"),
    (r"\bultimately,\b", 0.12, "Frequent LLM concluding adverb ('ultimately')"),
]

# Authentic human colloquial / spoken / lived-experience markers (strongly reduce false positives)
HUMAN_AUTHENTICITY_MARKERS: List[Tuple[str, float]] = [
    # Spanish spoken & personal narrative cues
    (r"\b(?:bueno,|o sea|la verdad|sinceramente|al final|ni siquiera|casi que|medio |pues |ahí sí|no te queda de otra|para nada)\b", 0.16),
    (r"\b(?:ojo:|qué lío|un poco raro|se cayó|nos faltó|me di cuenta|en mi opinión|debemos de|ahora mismo|checa(?:mos|r)|jal[oó]|tron[oó])\b", 0.18),
    (r"\b(?:nos dimos cuenta|hicimos|medimos|probamos|vimos que|tuvimos que|creo que|me basar[eé]|eleg[ií]|me llam[oó] la atenci[oó]n)\b", 0.15),
    (r"\b(?:y es que|mejor conocid[oa] como|un algo|lo que hace que|aqu[ií] cuando|por lo que vi|en este trabajo se muestra)\b", 0.15),
    (r"[¿¡]", 0.08),
    # English conversational & first-person cues
    (r"\b(?:honestly,|kinda|turns out|weird|messy|hassle|rookie|heads up|barely|pretty much|sort of)\b", 0.16),
    (r"\b(?:i'm|don't|wasn't|didn't|can't|won't|it's|we're|they're|that's)\b", 0.09),
]

# Unambiguous Spanish words frequently written without tilde by humans (almost never by LLMs!)
SPANISH_MISSING_ACCENT_WORDS = {
    "tambien", "ademas", "despues", "segun", "asi", "aqui", "ahi", "traves",
    "economico", "economica", "economicos", "tecnologia", "informacion", "educacion",
    "solucion", "analisis", "metodo", "practica", "practicas", "caracteristicas",
    "basare", "podria", "deberia", "habia", "tenia", "podia", "seria", "estaria",
    "atencion", "posicion", "produccion", "competicion", "distribucion", "innovacion",
    "implementacion", "automatizacion", "comunicacion", "organizacion", "investigacion",
    "evaluacion", "participacion", "poblacion", "operacion", "situacion", "creacion",
    "relacion", "decision", "version", "funcion", "conclusion", "monopolizo",
    "sudafrica", "mexico", "america", "numero", "ultimo", "unico", "publico",
    "rapido", "facil", "dificil", "util", "logica", "fisico", "quimica", "musica",
    "pagina", "linea", "area", "pais", "paises", "ningun", "algun", "comun",
    "termodinamica", "analogico", "aguantaria", "elegi", "quedartelo", "dolares",
    "movio", "compañias", "companias", "tuberias", "mas" if False else "tambien",
}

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


def count_human_orthographic_quirks(text: str, lang: str) -> int:
    """Counts unmistakable human typing/accent/spacing imperfections rarely emitted by LLMs."""
    quirks = 0
    if lang == "es":
        tokens = re.findall(r"[a-zA-Záéíóúñü]+", text.lower())
        quirks += sum(1 for t in tokens if t in SPANISH_MISSING_ACCENT_WORDS)
    # Missing space after comma or period before lowercase letter (e.g., "hola,como" or "fin.esto")
    # Avoid matching decimals ("0.5") or domains ("example.com")
    quirks += len(re.findall(r"[a-záéíóúñ],[a-záéíóúñ]", text))
    # Digit typo inside word (e.g. "u7n"), ignoring common tech tokens like Web3/Capa1/L2/2024
    for m in re.finditer(r"\b([a-záéíóúñ]+\d[a-záéíóúñ]+)\b", text.lower()):
        tok = m.group(1)
        if tok not in {"b2b", "b2c", "p2p", "web3", "covid19", "h2o", "co2", "sha256", "utf8", "http2", "ipv4", "ipv6"}:
            quirks += 1
    return quirks


class NgramPerplexityModel:
    """Smoothed bigram+trigram cross-entropy model trained on the lab corpus."""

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
        alpha = 0.22
        total_uni = sum(uni.values()) + alpha * self.vocab_size
        nll = 0.0
        count = 0
        for i in range(1, len(toks)):
            prev, curr = toks[i - 1], toks[i]
            bi_count = bi.get((prev, curr), 0)
            prev_count = uni.get(prev, 0)
            p_bi = (bi_count + alpha) / (prev_count + alpha * self.vocab_size)
            p_uni = (uni.get(curr, 0) + alpha) / total_uni
            p = 0.68 * p_bi + 0.32 * p_uni
            nll += -math.log2(max(p, 1e-12))
            count += 1
        return nll / max(count, 1)

    def score_text(self, text: str) -> Dict[str, float]:
        toks = ["<s>"] + self._tokenize(text) + ["</s>"]
        ce_human = self._cross_entropy(toks, self.human_uni, self.human_bi)
        ce_ai = self._cross_entropy(toks, self.ai_uni, self.ai_bi)
        delta = ce_human - ce_ai
        # Calibrated logistic mapping (moderate slope avoids topic overfitting on unseen domains)
        ai_prob = 1.0 / (1.0 + math.exp(-3.0 * delta))
        return {
            "human_cross_entropy": round(ce_human, 4),
            "ai_cross_entropy": round(ce_ai, 4),
            "perplexity_proxy": round(min(2.0 ** ce_ai, 9999.0), 2),
            "lm_delta": round(delta, 4),
            "lm_ai_score": round(ai_prob, 4),
        }


def analyze_discourse(text: str, lm_model: NgramPerplexityModel | None = None) -> Dict[str, Any]:
    """Analyzes lexical/discourse markers, structural templates, orthographic quirks & LM perplexity."""
    lang = detect_language(text)
    lower = text.lower()
    words = re.findall(r"[a-zA-Záéíóúñü]+", lower)
    word_count = max(len(words), 1)

    markers = SPANISH_AI_MARKERS if lang == "es" else ENGLISH_AI_MARKERS
    secondary = ENGLISH_AI_MARKERS if lang == "es" else SPANISH_AI_MARKERS

    matched_markers: List[Dict[str, Any]] = []
    ai_weight_sum = 0.0

    for pattern, weight, reason in markers + secondary:
        matches = list(re.finditer(pattern, lower, flags=re.DOTALL))
        if matches:
            count = len(matches)
            contribution = weight * (1.0 + 0.45 * (count - 1))
            ai_weight_sum += contribution
            matched_markers.append({
                "phrase": matches[0].group(0)[:60],
                "count": count,
                "weight": round(contribution, 3),
                "reason": reason,
            })

    bold_bullet_matches = re.findall(r"(?:^|\n)\s*(?:[-*•]|\d+\.)\s+\*\*[^*\n]{2,50}\*\*\s*:", text)
    if len(bold_bullet_matches) >= 2:
        w = min(0.45, 0.16 * len(bold_bullet_matches))
        ai_weight_sum += w
        matched_markers.append({
            "phrase": bold_bullet_matches[0].strip()[:50],
            "count": len(bold_bullet_matches),
            "weight": round(w, 3),
            "reason": "Patrón de lista con encabezados en negrita (**Tema:** ...) muy típico de ChatGPT/Claude",
        })

    tri_pattern = (
        r"\b[a-záéíóúñ]{4,}\s*,\s*[a-záéíóúñ]{4,}\s+y\s+[a-záéíóúñ]{4,}\b"
        if lang == "es"
        else r"\b[a-z]{4,}\s*,\s*[a-z]{4,}\s*,?\s+and\s+[a-z]{4,}\b"
    )
    tri_hits = len(re.findall(tri_pattern, lower))
    if tri_hits >= 2:
        w = min(0.28, 0.09 * tri_hits)
        ai_weight_sum += w
        matched_markers.append({
            "phrase": f"{tri_hits} enumeraciones tripartitas",
            "count": tri_hits,
            "weight": round(w, 3),
            "reason": "Cadencia repetitiva en tríadas ('A, B y C'), muy habitual en prosa generada por IA",
        })

    # Unrendered Markdown emphasis (*text* or **text**) left over from LLM copy-paste
    md_inline_hits = re.findall(r"(?<!\w)\*{1,2}[A-Za-zÁÉÍÓÚÑáéíóúñ][^*\n]{2,55}\*{1,2}(?!\w)", text)
    if md_inline_hits:
        w = min(0.38, 0.16 * len(md_inline_hits))
        ai_weight_sum += w
        matched_markers.append({
            "phrase": md_inline_hits[0][:50],
            "count": len(md_inline_hits),
            "weight": round(w, 3),
            "reason": "Residuo de formato Markdown (*cursiva* / **negrita**) típico de copiar desde ChatGPT/Claude",
        })

    # Human authenticity cues + orthographic imperfections
    human_weight_sum = 0.0
    human_hits = 0
    for pattern, weight in HUMAN_AUTHENTICITY_MARKERS:
        hits = len(re.findall(pattern, lower))
        if hits:
            human_hits += hits
            human_weight_sum += weight * min(hits, 5)

    ortho_quirks = count_human_orthographic_quirks(text, lang)
    # Per-100-word densities (length-invariant!)
    per_100 = 100.0 / max(word_count, 40)
    ai_density = ai_weight_sum * per_100
    human_density = (human_weight_sum + 0.18 * ortho_quirks) * per_100

    # Calibrated logistic mapping: neutral formal prose (0 AI / 0 human) ~ 0.35; AI markers -> 0.85..0.98; human cues/quirks -> 0.04..0.18
    z = 3.1 * (ai_density - 0.20) - 2.8 * human_density
    marker_score = 1.0 / (1.0 + math.exp(-max(-10.0, min(10.0, z))))

    lm_metrics = lm_model.score_text(text) if lm_model is not None else {
        "human_cross_entropy": 0.0,
        "ai_cross_entropy": 0.0,
        "perplexity_proxy": 0.0,
        "lm_delta": 0.0,
        "lm_ai_score": 0.5,
    }

    combined_score = (0.74 * marker_score + 0.26 * lm_metrics["lm_ai_score"]) if lm_model is not None else marker_score

    return {
        "language": lang,
        "marker_count": len(matched_markers),
        "human_cue_count": human_hits,
        "orthographic_quirks": ortho_quirks,
        "ai_density": round(ai_density, 4),
        "human_density": round(human_density, 4),
        "matched_markers": matched_markers[:15],
        "marker_score": round(marker_score, 4),
        "lm_metrics": lm_metrics,
        "discourse_ai_score": round(max(0.01, min(0.99, combined_score)), 4),
    }


def score_sentence_discourse(sentence: str, lang: str) -> Tuple[float, List[str]]:
    """Returns (boost_score, detailed_reasons) for a single sentence."""
    lower = sentence.lower()
    reasons: List[str] = []
    boost = 0.0
    primary = SPANISH_AI_MARKERS if lang == "es" else ENGLISH_AI_MARKERS
    secondary = ENGLISH_AI_MARKERS if lang == "es" else SPANISH_AI_MARKERS
    for pattern, weight, reason in primary + secondary:
        m = re.search(pattern, lower, flags=re.DOTALL)
        if m:
            matched_txt = m.group(0).strip()[:48]
            boost += weight * 0.85
            reasons.append(f'{reason} -> "{matched_txt}"')
    if re.search(r"\*\*[^*\n]{2,50}\*\*\s*:", sentence):
        boost += 0.25
        reasons.append("Formato de viñeta con encabezado en negrita (**Tema:**) muy típico de LLM")
    elif re.search(r"(?<!\w)\*{1,2}[A-Za-zÁÉÍÓÚÑáéíóúñ][^*\n]{2,55}\*{1,2}(?!\w)", sentence):
        boost += 0.20
        reasons.append("Residuo de formato Markdown (*texto* / **texto**) típico de copiar desde ChatGPT/Claude")
    tri_pattern = (
        r"\b[a-záéíóúñ]{4,}\s*,\s*[a-záéíóúñ]{4,}\s+y\s+[a-záéíóúñ]{4,}\b"
        if lang == "es"
        else r"\b[a-z]{4,}\s*,\s*[a-z]{4,}\s*,?\s+and\s+[a-z]{4,}\b"
    )
    if re.search(tri_pattern, lower):
        boost += 0.08
        reasons.append("Enumeración tripartita simétrica ('A, B y C') habitual en redacción de IA")
    for pattern, weight in HUMAN_AUTHENTICITY_MARKERS:
        if re.search(pattern, lower):
            boost -= weight * 1.15
    quirks = count_human_orthographic_quirks(sentence, lang)
    if quirks > 0:
        boost -= min(0.32, 0.16 * quirks)
    return boost, reasons[:4]
