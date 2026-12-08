use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone)]
pub struct SentenceMetrics {
    pub index: usize,
    pub text: String,
    pub start: usize,
    pub end: usize,
    pub word_count: usize,
    pub avg_word_len: f64,
    pub char_entropy: f64,
    pub lexical_diversity: f64,
    pub punctuation_density: f64,
    pub local_uniformity_score: f64,
}

#[derive(Debug, Clone)]
pub struct StylometryReport {
    pub char_count: usize,
    pub word_count: usize,
    pub sentence_count: usize,
    pub paragraph_count: usize,
    pub avg_word_length: f64,
    pub avg_sentence_length: f64,
    pub sentence_length_std: f64,
    pub burstiness: f64,
    pub paragraph_length_cv: f64,
    pub ttr: f64,
    pub mattr: f64,
    pub hapax_ratio: f64,
    pub yules_k: f64,
    pub char_entropy: f64,
    pub word_entropy: f64,
    pub bigram_conditional_entropy: f64,
    pub sliding_entropy_std: f64,
    pub lzw_compression_ratio: f64,
    pub repeated_trigram_ratio: f64,
    pub punctuation_ratio: f64,
    pub comma_per_sentence: f64,
    pub question_exclamation_ratio: f64,
    pub uppercase_ratio: f64,
    pub digit_ratio: f64,
    pub stylometry_ai_score: f64,
    pub sentences: Vec<SentenceMetrics>,
}

pub fn tokenize_words(text: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut current = String::new();
    for ch in text.chars() {
        if ch.is_alphabetic() || ch == '\'' || ch == '’' {
            for lc in ch.to_lowercase() {
                current.push(lc);
            }
        } else if !current.is_empty() {
            let trimmed = current.trim_matches(|c| c == '\'' || c == '’');
            if !trimmed.is_empty() {
                words.push(trimmed.to_string());
            }
            current.clear();
        }
    }
    if !current.is_empty() {
        let trimmed = current.trim_matches(|c| c == '\'' || c == '’');
        if !trimmed.is_empty() {
            words.push(trimmed.to_string());
        }
    }
    words
}

/// Shannon entropy in bits over characters.
pub fn shannon_char_entropy(text: &str) -> f64 {
    let mut counts: HashMap<char, usize> = HashMap::new();
    let mut total = 0usize;
    for ch in text.chars() {
        *counts.entry(ch).or_insert(0) += 1;
        total += 1;
    }
    if total == 0 {
        return 0.0;
    }
    let total_f = total as f64;
    counts
        .values()
        .map(|&c| {
            let p = (c as f64) / total_f;
            -p * p.log2()
        })
        .sum()
}

/// Shannon entropy in bits over word unigrams.
pub fn shannon_word_entropy(words: &[String]) -> f64 {
    if words.is_empty() {
        return 0.0;
    }
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for w in words {
        *counts.entry(w.as_str()).or_insert(0) += 1;
    }
    let total = words.len() as f64;
    counts
        .values()
        .map(|&c| {
            let p = (c as f64) / total;
            -p * p.log2()
        })
        .sum()
}

/// Conditional bigram entropy H(W_t | W_{t-1}) = H(W_{t-1}, W_t) - H(W_{t-1}).
pub fn bigram_conditional_entropy(words: &[String]) -> f64 {
    if words.len() < 2 {
        return 0.0;
    }
    let mut unigrams: HashMap<&str, usize> = HashMap::new();
    let mut bigrams: HashMap<(&str, &str), usize> = HashMap::new();
    let n = (words.len() - 1) as f64;
    for i in 0..words.len() - 1 {
        let a = words[i].as_str();
        let b = words[i + 1].as_str();
        *unigrams.entry(a).or_insert(0) += 1;
        *bigrams.entry((a, b)).or_insert(0) += 1;
    }
    let mut cond = 0.0;
    for ((a, _b), &ab_cnt) in &bigrams {
        let p_ab = (ab_cnt as f64) / n;
        let a_cnt = unigrams[a] as f64;
        let p_b_given_a = (ab_cnt as f64) / a_cnt;
        cond -= p_ab * p_b_given_a.log2();
    }
    cond
}

/// LZW compression ratio (compressed_codes_bytes / original_bytes).
/// Lower values mean higher algorithmic redundancy/compressibility.
pub fn lzw_compression_ratio(text: &str) -> f64 {
    let bytes = text.as_bytes();
    if bytes.len() < 16 {
        return 1.0;
    }
    let mut dict: HashMap<Vec<u8>, u32> = HashMap::with_capacity(4096);
    for b in 0..=255u8 {
        dict.insert(vec![b], b as u32);
    }
    let mut next_code: u32 = 256;
    let mut w: Vec<u8> = Vec::with_capacity(32);
    let mut codes_count: usize = 0;

    for &byte in bytes {
        let mut wc = w.clone();
        wc.push(byte);
        if dict.contains_key(&wc) {
            w = wc;
        } else {
            codes_count += 1;
            if next_code < 65535 {
                dict.insert(wc, next_code);
                next_code += 1;
            }
            w.clear();
            w.push(byte);
        }
    }
    if !w.is_empty() {
        codes_count += 1;
    }
    // Approximate bit-width per code (12-16 bits average ~ 1.5 bytes)
    let estimated_bytes = (codes_count as f64) * 1.5;
    (estimated_bytes / (bytes.len() as f64)).clamp(0.1, 1.5)
}

/// Sliding-window entropy standard deviation (measures local information burstiness).
pub fn sliding_entropy_std(words: &[String], window: usize) -> f64 {
    if words.len() < window + 5 {
        return 0.0;
    }
    let step = (window / 3).max(4);
    let mut entropies = Vec::new();
    let mut i = 0;
    while i + window <= words.len() {
        entropies.push(shannon_word_entropy(&words[i..i + window]));
        i += step;
    }
    std_dev(&entropies)
}

/// Moving-Average Type-Token Ratio (length-independent lexical diversity).
pub fn compute_mattr(words: &[String], window: usize) -> f64 {
    if words.is_empty() {
        return 0.0;
    }
    if words.len() <= window {
        let uniq: HashSet<&str> = words.iter().map(|s| s.as_str()).collect();
        return (uniq.len() as f64) / (words.len() as f64);
    }
    let mut freq: HashMap<&str, usize> = HashMap::new();
    for w in &words[0..window] {
        *freq.entry(w.as_str()).or_insert(0) += 1;
    }
    let mut sum_ttr = (freq.len() as f64) / (window as f64);
    let mut windows = 1usize;
    for i in window..words.len() {
        let out_w = words[i - window].as_str();
        if let Some(cnt) = freq.get_mut(out_w) {
            *cnt -= 1;
            if *cnt == 0 {
                freq.remove(out_w);
            }
        }
        *freq.entry(words[i].as_str()).or_insert(0) += 1;
        sum_ttr += (freq.len() as f64) / (window as f64);
        windows += 1;
    }
    sum_ttr / (windows as f64)
}

/// Yule's K lexical repetitiveness metric (higher = more repetitive vocabulary).
pub fn compute_yules_k(words: &[String]) -> f64 {
    let n = words.len() as f64;
    if n < 2.0 {
        return 0.0;
    }
    let mut freq: HashMap<&str, usize> = HashMap::new();
    for w in words {
        *freq.entry(w.as_str()).or_insert(0) += 1;
    }
    let mut spectrum: HashMap<usize, usize> = HashMap::new();
    for &f in freq.values() {
        *spectrum.entry(f).or_insert(0) += 1;
    }
    let m2: f64 = spectrum
        .iter()
        .map(|(&r, &vr)| (r as f64) * (r as f64) * (vr as f64))
        .sum();
    10_000.0 * (m2 - n) / (n * n)
}

pub fn mean(xs: &[f64]) -> f64 {
    if xs.is_empty() {
        0.0
    } else {
        xs.iter().sum::<f64>() / (xs.len() as f64)
    }
}

pub fn std_dev(xs: &[f64]) -> f64 {
    if xs.len() < 2 {
        return 0.0;
    }
    let m = mean(xs);
    let var = xs.iter().map(|x| (x - m).powi(2)).sum::<f64>() / (xs.len() as f64);
    var.sqrt()
}

/// Segments text into sentences keeping exact UTF-8 char offsets.
pub fn segment_sentences(text: &str) -> Vec<(String, usize, usize)> {
    let mut results = Vec::new();
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut start_char_idx = 0usize;
    let mut start_byte_idx = 0usize;
    let mut i = 0usize;

    while i < chars.len() {
        let (byte_pos, ch) = chars[i];
        let is_newline_break = ch == '\n'
            && i + 1 < chars.len()
            && chars[i + 1].1 == '\n';
        let is_sentence_punct = matches!(ch, '.' | '!' | '?')
            && (i + 1 == chars.len()
                || chars[i + 1].1.is_whitespace()
                || matches!(chars[i + 1].1, '"' | '\'' | '”' | ')' | ']'));

        // Avoid splitting common abbreviations like "Dr.", "Sr.", "etc.", "e.g.", "p."
        let mut is_abbrev = false;
        if ch == '.' && byte_pos > start_byte_idx {
            let slice = &text[start_byte_idx..byte_pos];
            let last_tok = slice.split_whitespace().last().unwrap_or("");
            let lower = last_tok.to_lowercase();
            if matches!(
                lower.as_str(),
                "dr" | "sr" | "sra" | "ing" | "lic" | "prof" | "etc" | "ej" | "fig" | "p" | "pp"
                    | "vs" | "mr" | "mrs" | "ms" | "st" | "no" | "vol" | "e.g" | "i.e"
            ) || (last_tok.len() == 1 && last_tok.chars().all(|c| c.is_alphabetic()))
            {
                is_abbrev = true;
            }
        }

        if (is_sentence_punct && !is_abbrev) || is_newline_break {
            let end_byte = byte_pos + ch.len_utf8();
            let raw = &text[start_byte_idx..end_byte];
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                let lead_chars = raw.chars().take_while(|c| c.is_whitespace()).count();
                let trail_chars = raw.chars().rev().take_while(|c| c.is_whitespace()).count();
                let total_chars = raw.chars().count();
                let s_char = start_char_idx + lead_chars;
                let e_char = start_char_idx + total_chars.saturating_sub(trail_chars);
                results.push((trimmed.to_string(), s_char, e_char));
            }
            // Advance past whitespace/newlines
            i += 1;
            while i < chars.len() && chars[i].1.is_whitespace() {
                i += 1;
            }
            if i < chars.len() {
                start_char_idx = i;
                start_byte_idx = chars[i].0;
            } else {
                start_char_idx = chars.len();
                start_byte_idx = text.len();
            }
            continue;
        }
        i += 1;
    }

    if start_byte_idx < text.len() {
        let raw = &text[start_byte_idx..];
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            let lead_chars = raw.chars().take_while(|c| c.is_whitespace()).count();
            let trail_chars = raw.chars().rev().take_while(|c| c.is_whitespace()).count();
            let total_chars = raw.chars().count();
            let s_char = start_char_idx + lead_chars;
            let e_char = start_char_idx + total_chars.saturating_sub(trail_chars);
            results.push((trimmed.to_string(), s_char, e_char));
        }
    }

    results
}

pub fn analyze_stylometry(text: &str) -> StylometryReport {
    let char_count = text.chars().count();
    let words = tokenize_words(text);
    let word_count = words.len();

    let raw_sentences = segment_sentences(text);
    let sentence_count = raw_sentences.len();

    let paragraphs: Vec<&str> = text
        .split("\n\n")
        .map(|p| p.trim())
        .filter(|p| !p.is_empty())
        .collect();
    let paragraph_count = paragraphs.len().max(if word_count > 0 { 1 } else { 0 });

    let para_lengths: Vec<f64> = paragraphs
        .iter()
        .map(|p| tokenize_words(p).len() as f64)
        .filter(|&n| n > 0.0)
        .collect();
    let para_mean = mean(&para_lengths);
    let paragraph_length_cv = if para_mean > 0.0 && para_lengths.len() >= 2 {
        std_dev(&para_lengths) / para_mean
    } else {
        0.5
    };

    let avg_word_length = if word_count > 0 {
        words.iter().map(|w| w.chars().count() as f64).sum::<f64>() / (word_count as f64)
    } else {
        0.0
    };

    let mut sent_word_counts: Vec<f64> = Vec::with_capacity(raw_sentences.len());
    let mut pre_sentences: Vec<(usize, String, usize, usize, Vec<String>)> =
        Vec::with_capacity(raw_sentences.len());
    for (idx, (s_text, start, end)) in raw_sentences.into_iter().enumerate() {
        let sw = tokenize_words(&s_text);
        if !sw.is_empty() {
            sent_word_counts.push(sw.len() as f64);
        }
        pre_sentences.push((idx, s_text, start, end, sw));
    }

    let avg_sentence_length = mean(&sent_word_counts);
    let sentence_length_std = std_dev(&sent_word_counts);
    // Burstiness = coefficient of variation of sentence lengths (humans usually > 0.45, LLMs often 0.15..0.38)
    let burstiness = if avg_sentence_length > 0.0 && sent_word_counts.len() >= 2 {
        sentence_length_std / avg_sentence_length
    } else {
        0.4
    };

    // Lexical diversity
    let mut freq: HashMap<&str, usize> = HashMap::new();
    for w in &words {
        *freq.entry(w.as_str()).or_insert(0) += 1;
    }
    let unique_words = freq.len();
    let ttr = if word_count > 0 {
        (unique_words as f64) / (word_count as f64)
    } else {
        0.0
    };
    let mattr = compute_mattr(&words, 45);
    let hapax_count = freq.values().filter(|&&c| c == 1).count();
    let hapax_ratio = if word_count > 0 {
        (hapax_count as f64) / (word_count as f64)
    } else {
        0.0
    };
    let yules_k = compute_yules_k(&words);

    // Information-theoretic measures
    let char_entropy = shannon_char_entropy(text);
    let word_entropy = shannon_word_entropy(&words);
    let bigram_cond = bigram_conditional_entropy(&words);
    let sliding_ent_std = sliding_entropy_std(&words, 24);
    let lzw_ratio = lzw_compression_ratio(text);

    // Repeated 3-gram ratio
    let repeated_trigram_ratio = if words.len() >= 6 {
        let mut trigrams: HashMap<(&str, &str, &str), usize> = HashMap::new();
        let total_tri = words.len() - 2;
        for i in 0..total_tri {
            *trigrams
                .entry((words[i].as_str(), words[i + 1].as_str(), words[i + 2].as_str()))
                .or_insert(0) += 1;
        }
        let repeated = trigrams.values().filter(|&&c| c > 1).map(|&c| c - 1).sum::<usize>();
        (repeated as f64) / (total_tri as f64)
    } else {
        0.0
    };

    // Character & punctuation distribution
    let mut punct_count = 0usize;
    let mut comma_count = 0usize;
    let mut q_excl_count = 0usize;
    let mut upper_count = 0usize;
    let mut alpha_count = 0usize;
    let mut digit_count = 0usize;
    for ch in text.chars() {
        if ch.is_ascii_punctuation() || matches!(ch, '—' | '–' | '¡' | '¿' | '«' | '»') {
            punct_count += 1;
        }
        if ch == ',' {
            comma_count += 1;
        }
        if matches!(ch, '?' | '!' | '¿' | '¡') {
            q_excl_count += 1;
        }
        if ch.is_alphabetic() {
            alpha_count += 1;
            if ch.is_uppercase() {
                upper_count += 1;
            }
        }
        if ch.is_ascii_digit() {
            digit_count += 1;
        }
    }

    let chars_f = (char_count.max(1)) as f64;
    let punctuation_ratio = (punct_count as f64) / chars_f;
    let comma_per_sentence = (comma_count as f64) / (sentence_count.max(1) as f64);
    let question_exclamation_ratio = (q_excl_count as f64) / (sentence_count.max(1) as f64);
    let uppercase_ratio = (upper_count as f64) / (alpha_count.max(1) as f64);
    let digit_ratio = (digit_count as f64) / chars_f;

    // Build per-sentence metrics
    let sentences: Vec<SentenceMetrics> = pre_sentences
        .into_iter()
        .map(|(index, s_text, start, end, sw)| {
            let wc = sw.len();
            let s_avg_wl = if wc > 0 {
                sw.iter().map(|w| w.chars().count() as f64).sum::<f64>() / (wc as f64)
            } else {
                0.0
            };
            let s_ent = shannon_char_entropy(&s_text);
            let uniq: HashSet<&str> = sw.iter().map(|s| s.as_str()).collect();
            let s_lex = if wc > 0 {
                (uniq.len() as f64) / (wc as f64)
            } else {
                0.0
            };
            let s_punct = s_text
                .chars()
                .filter(|c| c.is_ascii_punctuation() || matches!(c, '—' | '–'))
                .count() as f64
                / (s_text.chars().count().max(1) as f64);

            // Local uniformity: sentences right in the LLM sweet-spot (14-28 words, long avg word, low deviation from doc mean)
            let len_dev = if avg_sentence_length > 1.0 {
                ((wc as f64) - avg_sentence_length).abs() / avg_sentence_length
            } else {
                0.5
            };
            let mut local_score: f64 = 0.0;
            if (13..=30).contains(&wc) {
                local_score += 0.35;
            }
            if len_dev < 0.25 && sent_word_counts.len() >= 3 {
                local_score += 0.25;
            }
            if s_avg_wl >= 5.1 {
                local_score += 0.20;
            }
            if s_text.contains('—') || s_text.contains(':') || s_text.contains(';') {
                local_score += 0.15;
            }
            if !s_text.contains('?') && !s_text.contains('!') && wc >= 10 {
                local_score += 0.05;
            }

            SentenceMetrics {
                index,
                text: s_text,
                start,
                end,
                word_count: wc,
                avg_word_len: s_avg_wl,
                char_entropy: s_ent,
                lexical_diversity: s_lex,
                punctuation_density: s_punct,
                local_uniformity_score: local_score.clamp(0.0, 1.0),
            }
        })
        .collect();

    // Composite Rust stylometric AI score (calibrated heuristics on orthogonal signals)
    // 1) Low burstiness -> AI signal
    let burstiness_signal = ((0.52 - burstiness) / 0.35).clamp(0.0, 1.0);
    // 2) Uniform paragraph lengths -> AI signal (only meaningful with >= 2 paragraphs)
    let para_signal = if para_lengths.len() >= 2 {
        ((0.45 - paragraph_length_cv) / 0.35).clamp(0.0, 1.0)
    } else {
        0.45
    };
    // 3) Smooth sliding-window entropy -> AI signal
    let entropy_smooth_signal = if words.len() >= 40 {
        ((0.28 - sliding_ent_std) / 0.22).clamp(0.0, 1.0)
    } else {
        0.45
    };
    // 4) Sentence length in polished LLM band (16..27 words)
    let slen_signal = if (16.0..=27.0).contains(&avg_sentence_length) {
        0.75
    } else if (12.0..=32.0).contains(&avg_sentence_length) {
        0.45
    } else {
        0.15
    };
    // 5) Elevated average word length (formal academic LLM prose > 5.2 chars)
    let wlen_signal = ((avg_word_length - 4.4) / 1.4).clamp(0.0, 1.0);
    // 6) Absence of expressive punctuation (? / !)
    let expressiveness_signal = if question_exclamation_ratio < 0.05 && sentence_count >= 3 {
        0.70
    } else if question_exclamation_ratio < 0.15 {
        0.40
    } else {
        0.10
    };
    // 7) High compressibility (lower LZW ratio indicates higher predictability)
    let compress_signal = ((0.88 - lzw_ratio) / 0.32).clamp(0.0, 1.0);

    let stylometry_ai_score = (0.28 * burstiness_signal
        + 0.14 * para_signal
        + 0.14 * entropy_smooth_signal
        + 0.12 * slen_signal
        + 0.12 * wlen_signal
        + 0.08 * expressiveness_signal
        + 0.12 * compress_signal)
        .clamp(0.0, 1.0);

    StylometryReport {
        char_count,
        word_count,
        sentence_count,
        paragraph_count,
        avg_word_length,
        avg_sentence_length,
        sentence_length_std,
        burstiness,
        paragraph_length_cv,
        ttr,
        mattr,
        hapax_ratio,
        yules_k,
        char_entropy,
        word_entropy,
        bigram_conditional_entropy: bigram_cond,
        sliding_entropy_std: sliding_ent_std,
        lzw_compression_ratio: lzw_ratio,
        repeated_trigram_ratio,
        punctuation_ratio,
        comma_per_sentence,
        question_exclamation_ratio,
        uppercase_ratio,
        digit_ratio,
        stylometry_ai_score,
        sentences,
    }
}
