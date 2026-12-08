/// Forensics module: detects invisible Unicode characters, LLM copy-paste artifacts,
/// and homoglyph/confusable obfuscation attacks commonly used to evade AI detectors.

#[derive(Debug, Clone)]
pub struct ForensicFinding {
    pub code: &'static str,
    pub severity: &'static str, // "low" | "medium" | "high"
    pub title: &'static str,
    pub detail: String,
    pub count: usize,
}

#[derive(Debug, Clone)]
pub struct ForensicsReport {
    pub zero_width_count: usize,
    pub soft_hyphen_count: usize,
    pub narrow_nbsp_count: usize,
    pub nbsp_count: usize,
    pub em_dash_count: usize,
    pub smart_quote_count: usize,
    pub homoglyph_count: usize,
    pub homoglyph_words: Vec<String>,
    pub bidi_control_count: usize,
    pub forensic_risk_score: f64, // 0.0..=1.0
    pub findings: Vec<ForensicFinding>,
}

/// Checks whether a character is a Cyrillic or Greek lookalike commonly substituted
/// into Latin words to spoof AI detectors or plagiarism checkers.
pub fn is_confusable_non_latin(c: char) -> bool {
    matches!(
        c,
        // Cyrillic lookalikes of Latin letters (а, е, о, р, с, х, у, і, ј, ѕ, ԁ, ԛ, ԝ and uppercase)
        '\u{0430}' // а
        | '\u{0435}' // е
        | '\u{043E}' // о
        | '\u{0440}' // р
        | '\u{0441}' // с
        | '\u{0445}' // х
        | '\u{0443}' // у
        | '\u{0456}' // і
        | '\u{0458}' // ј
        | '\u{0455}' // ѕ
        | '\u{0410}' // А
        | '\u{0412}' // В
        | '\u{0415}' // Е
        | '\u{041A}' // К
        | '\u{041C}' // М
        | '\u{041D}' // Н
        | '\u{041E}' // О
        | '\u{0420}' // Р
        | '\u{0421}' // С
        | '\u{0422}' // Т
        | '\u{0425}' // Х
        // Greek lookalikes
        | '\u{0391}' // Α
        | '\u{0392}' // Β
        | '\u{0395}' // Ε
        | '\u{0396}' // Ζ
        | '\u{0397}' // Η
        | '\u{0399}' // Ι
        | '\u{039A}' // Κ
        | '\u{039C}' // Μ
        | '\u{039D}' // Ν
        | '\u{039F}' // Ο
        | '\u{03A1}' // Ρ
        | '\u{03A4}' // Τ
        | '\u{03BF}' // ο
    )
}

fn is_latin_letter(c: char) -> bool {
    matches!(c, 'A'..='Z' | 'a'..='z' | '\u{00C0}'..='\u{024F}')
}

pub fn analyze_forensics(text: &str, word_count: usize) -> ForensicsReport {
    let mut zero_width_count = 0usize;
    let mut soft_hyphen_count = 0usize;
    let mut narrow_nbsp_count = 0usize;
    let mut nbsp_count = 0usize;
    let mut em_dash_count = 0usize;
    let mut smart_quote_count = 0usize;
    let mut bidi_control_count = 0usize;

    for c in text.chars() {
        match c {
            '\u{200B}' | '\u{200C}' | '\u{200D}' | '\u{FEFF}' | '\u{2060}' | '\u{180E}' => {
                zero_width_count += 1;
            }
            '\u{00AD}' => soft_hyphen_count += 1,
            '\u{202F}' => narrow_nbsp_count += 1,
            '\u{00A0}' => nbsp_count += 1,
            '\u{2014}' => em_dash_count += 1,
            '\u{201C}' | '\u{201D}' | '\u{2018}' | '\u{2019}' => smart_quote_count += 1,
            '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' => bidi_control_count += 1,
            _ => {}
        }
    }

    // Detect mixed-script homoglyph tokens (words mixing Latin + confusable Cyrillic/Greek)
    let mut homoglyph_count = 0usize;
    let mut homoglyph_words: Vec<String> = Vec::new();
    for raw_token in text.split_whitespace() {
        let token = raw_token.trim_matches(|c: char| !c.is_alphanumeric());
        if token.is_empty() {
            continue;
        }
        let has_latin = token.chars().any(is_latin_letter);
        let confusable_in_token = token.chars().filter(|&c| is_confusable_non_latin(c)).count();
        if has_latin && confusable_in_token > 0 {
            homoglyph_count += confusable_in_token;
            if homoglyph_words.len() < 12 {
                homoglyph_words.push(token.to_string());
            }
        }
    }

    let mut findings: Vec<ForensicFinding> = Vec::new();
    let mut risk: f64 = 0.0;

    if homoglyph_count > 0 {
        findings.push(ForensicFinding {
            code: "HOMOGLYPH_EVASION",
            severity: "high",
            title: "Sustitución de homoglifos detectada (evasión)",
            detail: format!(
                "Se encontraron {} caracteres cirílicos/griegos camuflados dentro de palabras latinas (ej.: {}). Técnica común para engañar detectores de IA.",
                homoglyph_count,
                homoglyph_words.iter().take(5).cloned().collect::<Vec<_>>().join(", ")
            ),
            count: homoglyph_count,
        });
        risk += 0.45;
    }

    if zero_width_count > 0 {
        findings.push(ForensicFinding {
            code: "ZERO_WIDTH_CHARS",
            severity: if zero_width_count >= 3 { "high" } else { "medium" },
            title: "Caracteres invisibles de ancho cero (Zero-Width)",
            detail: format!(
                "Se detectaron {} caracteres invisibles (U+200B/200C/200D/FEFF/2060). Pueden indicar marcas de agua ocultas o intento de ofuscación.",
                zero_width_count
            ),
            count: zero_width_count,
        });
        risk += if zero_width_count >= 3 { 0.35 } else { 0.20 };
    }

    if bidi_control_count > 0 {
        findings.push(ForensicFinding {
            code: "BIDI_CONTROLS",
            severity: "high",
            title: "Caracteres de control bidireccional ocultos",
            detail: format!(
                "Se encontraron {} caracteres de control BiDi Unicode inusuales en texto estándar.",
                bidi_control_count
            ),
            count: bidi_control_count,
        });
        risk += 0.35;
    }

    if soft_hyphen_count >= 2 {
        findings.push(ForensicFinding {
            code: "SOFT_HYPHENS",
            severity: "medium",
            title: "Guiones suaves invisibles (U+00AD)",
            detail: format!(
                "Se detectaron {} guiones suaves ocultos; frecuentemente aparecen al copiar de generadores o al intentar romper tokenizadores.",
                soft_hyphen_count
            ),
            count: soft_hyphen_count,
        });
        risk += 0.18;
    }

    if narrow_nbsp_count >= 1 {
        findings.push(ForensicFinding {
            code: "NARROW_NBSP_ARTIFACT",
            severity: if narrow_nbsp_count >= 3 { "medium" } else { "low" },
            title: "Espacios estrechos sin salto (U+202F)",
            detail: format!(
                "Se detectaron {} caracteres U+202F. Modelos LLM recientes suelen emitirlos al copiar texto directamente desde interfaces de chat.",
                narrow_nbsp_count
            ),
            count: narrow_nbsp_count,
        });
        risk += if narrow_nbsp_count >= 3 { 0.22 } else { 0.10 };
    }

    let words_f = (word_count.max(1)) as f64;
    let em_dash_per_100 = (em_dash_count as f64) * 100.0 / words_f;
    if em_dash_count >= 3 && em_dash_per_100 >= 1.2 {
        findings.push(ForensicFinding {
            code: "EM_DASH_OVERUSE",
            severity: "low",
            title: "Uso elevado de raya tipográfica (—)",
            detail: format!(
                "Se encontraron {} rayas tipográficas (—) ({:.2} por cada 100 palabras), un patrón estilístico frecuente en textos generados por LLM.",
                em_dash_count, em_dash_per_100
            ),
            count: em_dash_count,
        });
        risk += 0.12;
    }

    ForensicsReport {
        zero_width_count,
        soft_hyphen_count,
        narrow_nbsp_count,
        nbsp_count,
        em_dash_count,
        smart_quote_count,
        homoglyph_count,
        homoglyph_words,
        bidi_control_count,
        forensic_risk_score: risk.min(1.0),
        findings,
    }
}
