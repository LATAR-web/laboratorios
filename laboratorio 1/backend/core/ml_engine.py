"""Supervised scikit-learn ML Ensemble combining TF-IDF n-grams + Rust stylometric features."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Tuple

import numpy as np
from sklearn.ensemble import ExtraTreesClassifier
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedKFold, cross_val_predict
from sklearn.preprocessing import StandardScaler

from .discourse_analyzer import NgramPerplexityModel, analyze_discourse
from .rust_bridge import run_rust_core

DATA_DIR = Path(__file__).resolve().parents[1] / "data"
CORPUS_PATH = DATA_DIR / "corpus.json"
CUSTOM_CORPUS_PATH = DATA_DIR / "custom_samples.json"

NUMERIC_FEATURE_NAMES = [
    "avg_word_length",
    "avg_sentence_length",
    "burstiness",
    "paragraph_length_cv",
    "ttr",
    "mattr",
    "hapax_ratio",
    "yules_k",
    "char_entropy",
    "word_entropy",
    "bigram_conditional_entropy",
    "sliding_entropy_std",
    "lzw_compression_ratio",
    "repeated_trigram_ratio",
    "punctuation_ratio",
    "comma_per_sentence",
    "question_exclamation_ratio",
    "stylometry_ai_score",
    "discourse_marker_score",
    "discourse_marker_count",
    "human_cue_count",
]


def extract_numeric_vector(rust_report: Dict[str, Any], discourse_report: Dict[str, Any]) -> np.ndarray:
    s = rust_report["stylometry"]
    return np.array(
        [
            float(s["avg_word_length"]),
            float(s["avg_sentence_length"]),
            float(s["burstiness"]),
            float(s["paragraph_length_cv"]),
            float(s["ttr"]),
            float(s["mattr"]),
            float(s["hapax_ratio"]),
            float(s["yules_k"]),
            float(s["char_entropy"]),
            float(s["word_entropy"]),
            float(s["bigram_conditional_entropy"]),
            float(s["sliding_entropy_std"]),
            float(s["lzw_compression_ratio"]),
            float(s["repeated_trigram_ratio"]),
            float(s["punctuation_ratio"]),
            float(s["comma_per_sentence"]),
            float(s["question_exclamation_ratio"]),
            float(s["stylometry_ai_score"]),
            float(discourse_report["marker_score"]),
            float(discourse_report["marker_count"]),
            float(discourse_report["human_cue_count"]),
        ],
        dtype=np.float64,
    )


class LabMLEngine:
    """Trainable & inspectable hybrid ensemble (TF-IDF LogisticRegression + Rust-Feature ExtraTrees)."""

    def __init__(self) -> None:
        self.word_vec = TfidfVectorizer(
            ngram_range=(1, 2),
            min_df=1,
            max_features=2500,
            sublinear_tf=True,
        )
        self.char_vec = TfidfVectorizer(
            analyzer="char_wb",
            ngram_range=(3, 5),
            min_df=2,
            max_features=3500,
            sublinear_tf=True,
        )
        self.text_clf = LogisticRegression(C=2.2, max_iter=1000, random_state=42)
        self.scaler = StandardScaler()
        self.num_clf = ExtraTreesClassifier(
            n_estimators=160,
            max_depth=8,
            random_state=42,
        )
        self.lm_model = NgramPerplexityModel()
        self.samples: List[Dict[str, Any]] = []
        self.metrics: Dict[str, Any] = {}
        self.feature_importances: List[Dict[str, Any]] = []
        self.is_trained: bool = False

    def load_corpus(self) -> List[Dict[str, Any]]:
        base: List[Dict[str, Any]] = []
        if CORPUS_PATH.exists():
            base = json.loads(CORPUS_PATH.read_text(encoding="utf-8"))
        custom: List[Dict[str, Any]] = []
        if CUSTOM_CORPUS_PATH.exists():
            custom = json.loads(CUSTOM_CORPUS_PATH.read_text(encoding="utf-8"))
        return base + custom

    def add_custom_sample(self, text: str, label: int, lang: str = "es", category: str = "custom") -> Dict[str, Any]:
        custom: List[Dict[str, Any]] = []
        if CUSTOM_CORPUS_PATH.exists():
            custom = json.loads(CUSTOM_CORPUS_PATH.read_text(encoding="utf-8"))
        sample = {
            "id": f"custom_{len(custom) + 1:03d}",
            "label": 1 if int(label) == 1 else 0,
            "lang": lang,
            "category": category,
            "text": text.strip(),
        }
        custom.append(sample)
        CUSTOM_CORPUS_PATH.write_text(json.dumps(custom, ensure_ascii=False, indent=2), encoding="utf-8")
        return sample

    def _build_text_matrix(self, texts: List[str], fit: bool = False) -> np.ndarray:
        if fit:
            xw = self.word_vec.fit_transform(texts)
            xc = self.char_vec.fit_transform(texts)
        else:
            xw = self.word_vec.transform(texts)
            xc = self.char_vec.transform(texts)
        from scipy.sparse import hstack
        return hstack([xw, xc])

    def train(self) -> Dict[str, Any]:
        self.samples = self.load_corpus()
        texts = [s["text"] for s in self.samples]
        y = np.array([int(s["label"]) for s in self.samples], dtype=np.int32)

        # 1) Fit bigram perplexity LM
        self.lm_model.fit(self.samples)

        # 2) Extract Rust + Discourse numeric feature matrix for every training sample
        num_rows: List[np.ndarray] = []
        for txt in texts:
            rust_rep = run_rust_core(txt)
            disc_rep = analyze_discourse(txt, lm_model=None)
            num_rows.append(extract_numeric_vector(rust_rep, disc_rep))
        X_num = np.vstack(num_rows)

        # 3) Fit scalers & models
        X_text = self._build_text_matrix(texts, fit=True)
        X_num_scaled = self.scaler.fit_transform(X_num)

        # Cross-validated evaluation (5-fold stratified)
        n_splits = min(5, int(np.min(np.bincount(y))))
        skf = StratifiedKFold(n_splits=max(2, n_splits), shuffle=True, random_state=42)

        cv_text_probs = cross_val_predict(
            LogisticRegression(C=2.2, max_iter=1000, random_state=42),
            X_text,
            y,
            cv=skf,
            method="predict_proba",
        )[:, 1]
        cv_num_probs = cross_val_predict(
            ExtraTreesClassifier(n_estimators=160, max_depth=8, random_state=42),
            X_num_scaled,
            y,
            cv=skf,
            method="predict_proba",
        )[:, 1]
        cv_ensemble_probs = 0.50 * cv_text_probs + 0.50 * cv_num_probs
        cv_preds = (cv_ensemble_probs >= 0.5).astype(np.int32)

        cm = confusion_matrix(y, cv_preds, labels=[0, 1])
        self.metrics = {
            "sample_count": int(len(y)),
            "human_samples": int(np.sum(y == 0)),
            "ai_samples": int(np.sum(y == 1)),
            "cv_folds": int(max(2, n_splits)),
            "accuracy": round(float(accuracy_score(y, cv_preds)), 4),
            "precision": round(float(precision_score(y, cv_preds, zero_division=0)), 4),
            "recall": round(float(recall_score(y, cv_preds, zero_division=0)), 4),
            "f1_score": round(float(f1_score(y, cv_preds, zero_division=0)), 4),
            "roc_auc": round(float(roc_auc_score(y, cv_ensemble_probs)), 4),
            "confusion_matrix": {
                "tn": int(cm[0][0]),
                "fp": int(cm[0][1]),
                "fn": int(cm[1][0]),
                "tp": int(cm[1][1]),
            },
        }

        # Fit final production models on full corpus
        self.text_clf.fit(X_text, y)
        self.num_clf.fit(X_num_scaled, y)

        importances = self.num_clf.feature_importances_
        pairs = sorted(
            zip(NUMERIC_FEATURE_NAMES, importances),
            key=lambda kv: kv[1],
            reverse=True,
        )
        self.feature_importances = [
            {"feature": name, "importance": round(float(val), 4)}
            for name, val in pairs[:12]
        ]
        self.is_trained = True
        return self.get_model_info()

    def predict(self, text: str, rust_report: Dict[str, Any], discourse_report: Dict[str, Any]) -> Dict[str, float]:
        if not self.is_trained:
            self.train()
        X_text = self._build_text_matrix([text], fit=False)
        X_num = extract_numeric_vector(rust_report, discourse_report).reshape(1, -1)
        X_num_scaled = self.scaler.transform(X_num)

        p_text = float(self.text_clf.predict_proba(X_text)[0, 1])
        p_num = float(self.num_clf.predict_proba(X_num_scaled)[0, 1])
        p_ensemble = 0.48 * p_text + 0.52 * p_num

        return {
            "tfidf_model_prob": round(p_text, 4),
            "stylometry_tree_prob": round(p_num, 4),
            "ml_ensemble_prob": round(p_ensemble, 4),
        }

    def get_model_info(self) -> Dict[str, Any]:
        if not self.is_trained:
            self.train()
        return {
            "status": "ready",
            "architecture": "Hybrid Soft-Voting Ensemble (TF-IDF Word/Char LogReg + Rust Stylometry ExtraTrees + Bigram LM)",
            "metrics": self.metrics,
            "feature_importances": self.feature_importances,
        }


# Singleton engine instance shared across FastAPI workers
ml_engine = LabMLEngine()
