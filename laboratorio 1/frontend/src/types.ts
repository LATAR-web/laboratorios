export interface ForensicFinding {
  code: string;
  severity: "low" | "medium" | "high";
  title: string;
  detail: string;
  count: number;
}

export interface SentenceAnnotation {
  index: number;
  callout_id?: number | null;
  page?: number | null;
  text: string;
  start: number;
  end: number;
  word_count: number;
  score: number;
  percent?: number;
  band: "low" | "medium" | "high";
  boilerplate?: boolean;
  reasons: string[];
}

export interface StylometryMetrics {
  char_count: number;
  word_count: number;
  sentence_count: number;
  paragraph_count: number;
  avg_word_length: number;
  avg_sentence_length: number;
  sentence_length_std: number;
  burstiness: number;
  paragraph_length_cv: number;
  ttr: number;
  mattr: number;
  hapax_ratio: number;
  yules_k: number;
  char_entropy: number;
  word_entropy: number;
  bigram_conditional_entropy: number;
  sliding_entropy_std: number;
  lzw_compression_ratio: number;
  repeated_trigram_ratio: number;
  punctuation_ratio: number;
  comma_per_sentence: number;
  question_exclamation_ratio: number;
  stylometry_ai_score: number;
}

export interface DiscourseMarker {
  phrase: string;
  count: number;
  weight: number;
  reason: string;
}

export interface CodeAnalysis {
  is_code: boolean;
  line_count: number;
  non_empty_lines: number;
  comment_lines: number;
  comment_ratio: number;
  line_length_cv: number;
  generic_identifiers: string[];
  ast_metrics: Record<string, unknown>;
  matched_signals: Array<{ signal: string; count: number; sample: string }>;
  code_ai_score: number;
}

export interface AnalysisReport {
  history_id?: number;
  has_source_pdf?: boolean;
  timestamp: string;
  filename: string;
  mode: "prose" | "code";
  language: string;
  overall_ai_probability: number;
  overall_ai_percent: number;
  verdict: {
    label: string;
    level: "low" | "medium" | "high";
    summary: string;
  };
  confidence: {
    level: string;
    score: number;
    warnings: string[];
  };
  engines: {
    rust_stylometry: {
      score: number;
      percent: number;
      metrics: StylometryMetrics;
    };
    python_ml: {
      score: number;
      percent: number;
      details: {
        tfidf_model_prob: number;
        stylometry_tree_prob: number;
        ml_ensemble_prob: number;
      };
    };
    discourse_and_lm: {
      score: number;
      percent: number;
      details: {
        language: string;
        marker_count: number;
        human_cue_count: number;
        matched_markers: DiscourseMarker[];
        marker_score: number;
        lm_metrics: {
          human_cross_entropy: number;
          ai_cross_entropy: number;
          perplexity_proxy: number;
          lm_delta: number;
          lm_ai_score: number;
        };
        discourse_ai_score: number;
      };
    };
    forensics: {
      risk_score: number;
      percent: number;
      unicode_counts: {
        zero_width: number;
        soft_hyphen: number;
        narrow_nbsp: number;
        homoglyphs: number;
        em_dashes: number;
        bidi_controls: number;
      };
      homoglyph_words: string[];
      findings: ForensicFinding[];
    };
    code_analysis: CodeAnalysis | null;
  };
  metadata: Record<string, unknown>;
  analysis_stats?: {
    total_words: number;
    prose_words_evaluated: number;
    windows_evaluated: number;
    high_ai_words: number;
    mixed_ai_words: number;
    boilerplate_sentences_skipped: number;
  };
  sentences: SentenceAnnotation[];
  flagged_parts?: SentenceAnnotation[];
  markdown_report: string;
}

export interface CompareReport {
  style_consistency_percent: number;
  cosine_similarity: number;
  stylometric_distance: number;
  risk_level: "low" | "medium" | "high";
  assessment: string;
  baseline_summary: { ai_percent: number; verdict: string; word_count: number };
  submission_summary: { ai_percent: number; verdict: string; word_count: number };
  deltas: Array<{
    metric: string;
    baseline: number;
    submission: number;
    delta: number;
  }>;
}

export interface ModelInfo {
  status: string;
  architecture: string;
  metrics: {
    sample_count: number;
    human_samples: number;
    ai_samples: number;
    cv_folds: number;
    accuracy: number;
    precision: number;
    recall: number;
    f1_score: number;
    roc_auc: number;
    confusion_matrix: { tn: number; fp: number; fn: number; tp: number };
  };
  feature_importances: Array<{ feature: string; importance: number }>;
}

export interface BatchItem {
  history_id?: number;
  filename: string;
  mode?: string;
  language?: string;
  word_count?: number;
  ai_percent?: number;
  verdict?: string;
  level?: "low" | "medium" | "high";
  forensic_alerts?: number;
  error?: string;
  report?: AnalysisReport;
}

export interface HistoryItem {
  id: number;
  timestamp: string;
  filename: string;
  mode: string;
  language: string;
  word_count: number;
  ai_percent: number;
  verdict: string;
  forensic_alerts: number;
  excerpt: string;
}
