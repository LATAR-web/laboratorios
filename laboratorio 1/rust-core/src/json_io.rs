use crate::forensics::ForensicsReport;
use crate::metrics::StylometryReport;

pub fn escape_json_str(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn fmt_f64(v: f64) -> String {
    if v.is_finite() {
        format!("{:.6}", v)
    } else {
        "0.0".to_string()
    }
}

pub fn serialize_report(stylo: &StylometryReport, forensics: &ForensicsReport) -> String {
    let mut out = String::with_capacity(4096);
    out.push_str("{\n");
    out.push_str("  \"engine\": \"rust-stylometry-core\",\n");
    out.push_str("  \"version\": \"1.0.0\",\n");

    // Stylometry object
    out.push_str("  \"stylometry\": {\n");
    out.push_str(&format!("    \"char_count\": {},\n", stylo.char_count));
    out.push_str(&format!("    \"word_count\": {},\n", stylo.word_count));
    out.push_str(&format!("    \"sentence_count\": {},\n", stylo.sentence_count));
    out.push_str(&format!("    \"paragraph_count\": {},\n", stylo.paragraph_count));
    out.push_str(&format!("    \"avg_word_length\": {},\n", fmt_f64(stylo.avg_word_length)));
    out.push_str(&format!("    \"avg_sentence_length\": {},\n", fmt_f64(stylo.avg_sentence_length)));
    out.push_str(&format!("    \"sentence_length_std\": {},\n", fmt_f64(stylo.sentence_length_std)));
    out.push_str(&format!("    \"burstiness\": {},\n", fmt_f64(stylo.burstiness)));
    out.push_str(&format!("    \"paragraph_length_cv\": {},\n", fmt_f64(stylo.paragraph_length_cv)));
    out.push_str(&format!("    \"ttr\": {},\n", fmt_f64(stylo.ttr)));
    out.push_str(&format!("    \"mattr\": {},\n", fmt_f64(stylo.mattr)));
    out.push_str(&format!("    \"hapax_ratio\": {},\n", fmt_f64(stylo.hapax_ratio)));
    out.push_str(&format!("    \"yules_k\": {},\n", fmt_f64(stylo.yules_k)));
    out.push_str(&format!("    \"char_entropy\": {},\n", fmt_f64(stylo.char_entropy)));
    out.push_str(&format!("    \"word_entropy\": {},\n", fmt_f64(stylo.word_entropy)));
    out.push_str(&format!("    \"bigram_conditional_entropy\": {},\n", fmt_f64(stylo.bigram_conditional_entropy)));
    out.push_str(&format!("    \"sliding_entropy_std\": {},\n", fmt_f64(stylo.sliding_entropy_std)));
    out.push_str(&format!("    \"lzw_compression_ratio\": {},\n", fmt_f64(stylo.lzw_compression_ratio)));
    out.push_str(&format!("    \"repeated_trigram_ratio\": {},\n", fmt_f64(stylo.repeated_trigram_ratio)));
    out.push_str(&format!("    \"punctuation_ratio\": {},\n", fmt_f64(stylo.punctuation_ratio)));
    out.push_str(&format!("    \"comma_per_sentence\": {},\n", fmt_f64(stylo.comma_per_sentence)));
    out.push_str(&format!("    \"question_exclamation_ratio\": {},\n", fmt_f64(stylo.question_exclamation_ratio)));
    out.push_str(&format!("    \"uppercase_ratio\": {},\n", fmt_f64(stylo.uppercase_ratio)));
    out.push_str(&format!("    \"digit_ratio\": {},\n", fmt_f64(stylo.digit_ratio)));
    out.push_str(&format!("    \"stylometry_ai_score\": {}\n", fmt_f64(stylo.stylometry_ai_score)));
    out.push_str("  },\n");

    // Forensics object
    out.push_str("  \"forensics\": {\n");
    out.push_str(&format!("    \"zero_width_count\": {},\n", forensics.zero_width_count));
    out.push_str(&format!("    \"soft_hyphen_count\": {},\n", forensics.soft_hyphen_count));
    out.push_str(&format!("    \"narrow_nbsp_count\": {},\n", forensics.narrow_nbsp_count));
    out.push_str(&format!("    \"nbsp_count\": {},\n", forensics.nbsp_count));
    out.push_str(&format!("    \"em_dash_count\": {},\n", forensics.em_dash_count));
    out.push_str(&format!("    \"smart_quote_count\": {},\n", forensics.smart_quote_count));
    out.push_str(&format!("    \"homoglyph_count\": {},\n", forensics.homoglyph_count));
    out.push_str(&format!("    \"bidi_control_count\": {},\n", forensics.bidi_control_count));
    out.push_str(&format!("    \"forensic_risk_score\": {},\n", fmt_f64(forensics.forensic_risk_score)));

    out.push_str("    \"homoglyph_words\": [");
    for (i, w) in forensics.homoglyph_words.iter().enumerate() {
        if i > 0 {
            out.push_str(", ");
        }
        out.push_str(&escape_json_str(w));
    }
    out.push_str("],\n");

    out.push_str("    \"findings\": [");
    for (i, f) in forensics.findings.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&format!(
            "\n      {{\"code\": {}, \"severity\": {}, \"title\": {}, \"detail\": {}, \"count\": {}}}",
            escape_json_str(f.code),
            escape_json_str(f.severity),
            escape_json_str(f.title),
            escape_json_str(&f.detail),
            f.count
        ));
    }
    out.push_str("\n    ]\n");
    out.push_str("  },\n");

    // Sentences array
    out.push_str("  \"sentences\": [");
    for (i, s) in stylo.sentences.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&format!(
            "\n    {{\"index\": {}, \"text\": {}, \"start\": {}, \"end\": {}, \"word_count\": {}, \"avg_word_len\": {}, \"char_entropy\": {}, \"lexical_diversity\": {}, \"punctuation_density\": {}, \"local_uniformity_score\": {}}}",
            s.index,
            escape_json_str(&s.text),
            s.start,
            s.end,
            s.word_count,
            fmt_f64(s.avg_word_len),
            fmt_f64(s.char_entropy),
            fmt_f64(s.lexical_diversity),
            fmt_f64(s.punctuation_density),
            fmt_f64(s.local_uniformity_score)
        ));
    }
    out.push_str("\n  ]\n");
    out.push_str("}\n");
    out
}
