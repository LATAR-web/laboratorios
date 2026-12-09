"""Calibrated Length-Invariant ML Ensemble (Word/Char TF-IDF + GBDT + ExtraTrees + Bigram LM)."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Dict, List

import numpy as np
from sklearn.ensemble import ExtraTreesClassifier, GradientBoostingClassifier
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
from sklearn.model_selection import StratifiedKFold
from sklearn.preprocessing import StandardScaler

from .discourse_analyzer import NgramPerplexityModel, analyze_discourse
from .rust_bridge import run_rust_core

DATA_DIR = Path(__file__).resolve().parents[1] / "data"
CORPUS_PATH = DATA_DIR / "corpus.json"
CUSTOM_CORPUS_PATH = DATA_DIR / "custom_samples.json"

# Strictly length-invariant & zero-leakage features (no in-sample lm_delta!)
NUMERIC_FEATURE_NAMES = [
    "avg_word_length",
    "avg_sentence_length",
    "burstiness",
    "mattr",
    "sliding_entropy_std",
    "repeated_trigram_ratio",
    "punctuation_ratio",
    "comma_per_sentence",
    "question_exclamation_ratio",
    "stylometry_ai_score",
    "discourse_marker_score",
    "ai_marker_density",
    "human_cue_density",
    "ortho_quirk_density",
]


def extract_numeric_vector(rust_report: Dict[str, Any], discourse_report: Dict[str, Any]) -> np.ndarray:
    s = rust_report["stylometry"]
    wc = max(float(s["word_count"]), 40.0)
    ortho_density = float(discourse_report.get("orthographic_quirks", 0)) * (100.0 / wc)
    return np.array(
        [
            float(s["avg_word_length"]),
            float(s["avg_sentence_length"]),
            float(s["burstiness"]),
            float(s["mattr"]),
            float(s["sliding_entropy_std"]),
            float(s["repeated_trigram_ratio"]),
            float(s["punctuation_ratio"]),
            float(s["comma_per_sentence"]),
            float(s["question_exclamation_ratio"]),
            float(s["stylometry_ai_score"]),
            float(discourse_report["marker_score"]),
            float(discourse_report.get("ai_density", 0.0)),
            float(discourse_report.get("human_density", 0.0)),
            ortho_density,
        ],
        dtype=np.float64,
    )


def _sharpen_prob(p: float, temperature: float = 0.68) -> float:
    """Applies temperature scaling in log-odds space so ensemble probabilities aren't compressed near 0.50."""
    p_c = max(1e-4, min(1.0 - 1e-4, p))
    logit = math.log(p_c / (1.0 - p_c))
    scaled = logit / temperature
    return 1.0 / (1.0 + math.exp(-max(-12.0, min(12.0, scaled))))


class LabMLEngine:
    """Calibrated hybrid ensemble (Word/Char TF-IDF LogReg + GBDT + ExtraTrees + Bigram LM)."""

    def __init__(self) -> None:
        self.word_vec = TfidfVectorizer(
            ngram_range=(1, 3),
            min_df=2,
            max_features=3500,
            sublinear_tf=True,
        )
        self.char_vec = TfidfVectorizer(
            analyzer="char_wb",
            ngram_range=(3, 5),
            min_df=2,
            max_features=5000,
            sublinear_tf=True,
        )
        self.text_clf = LogisticRegression(C=2.2, max_iter=1200, random_state=42)
        self.scaler = StandardScaler()
        self.gb_clf = GradientBoostingClassifier(
            n_estimators=100,
            learning_rate=0.07,
            max_depth=3,
            random_state=42,
        )
        self.et_clf = ExtraTreesClassifier(
            n_estimators=180,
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

    def _build_text_matrix(self, texts: List[str], fit: bool = False) -> Any:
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

        # 2) Extract strictly length-invariant & zero-leakage Rust + Discourse numeric feature matrix
        num_rows: List[np.ndarray] = []
        for txt in texts:
            rust_rep = run_rust_core(txt)
            disc_rep = analyze_discourse(txt, lm_model=None)
            num_rows.append(extract_numeric_vector(rust_rep, disc_rep))
        X_num = np.vstack(num_rows)

        # 3) Strictly leak-free Stratified K-Fold CV (fits TF-IDF & StandardScaler inside each fold)
        n_splits = min(5, int(np.min(np.bincount(y))))
        skf = StratifiedKFold(n_splits=max(2, n_splits), shuffle=True, random_state=42)

        cv_ensemble_probs = np.zeros(len(y), dtype=np.float64)
        from scipy.sparse import hstack

        for train_idx, val_idx in skf.split(X_num, y):
            tr_texts = [texts[i] for i in train_idx]
            va_texts = [texts[i] for i in val_idx]
            y_tr = y[train_idx]

            wv = TfidfVectorizer(ngram_range=(1, 3), min_df=2, max_features=3500, sublinear_tf=True)
            cv_vec = TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), min_df=2, max_features=5000, sublinear_tf=True)
            X_tr_txt = hstack([wv.fit_transform(tr_texts), cv_vec.fit_transform(tr_texts)])
            X_va_txt = hstack([wv.transform(va_texts), cv_vec.transform(va_texts)])

            sc = StandardScaler()
            X_tr_num = sc.fit_transform(X_num[train_idx])
            X_va_num = sc.transform(X_num[val_idx])

            t_clf = LogisticRegression(C=2.2, max_iter=1200, random_state=42).fit(X_tr_txt, y_tr)
            g_clf = GradientBoostingClassifier(n_estimators=100, learning_rate=0.07, max_depth=3, random_state=42).fit(X_tr_num, y_tr)
            e_clf = ExtraTreesClassifier(n_estimators=180, max_depth=8, random_state=42).fit(X_tr_num, y_tr)

            p_txt = t_clf.predict_proba(X_va_txt)[:, 1]
            p_gb = g_clf.predict_proba(X_va_num)[:, 1]
            p_et = e_clf.predict_proba(X_va_num)[:, 1]
            p_raw = 0.42 * p_txt + 0.32 * p_gb + 0.26 * p_et
            cv_ensemble_probs[val_idx] = np.array([_sharpen_prob(float(p)) for p in p_raw])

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

        # 4) Fit final production models on full corpus
        X_text = self._build_text_matrix(texts, fit=True)
        X_num_scaled = self.scaler.fit_transform(X_num)
        self.text_clf.fit(X_text, y)
        self.gb_clf.fit(X_num_scaled, y)
        self.et_clf.fit(X_num_scaled, y)

        importances = 0.5 * self.et_clf.feature_importances_ + 0.5 * self.gb_clf.feature_importances_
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
        p_gb = float(self.gb_clf.predict_proba(X_num_scaled)[0, 1])
        p_et = float(self.et_clf.predict_proba(X_num_scaled)[0, 1])
        p_trees = 0.55 * p_gb + 0.45 * p_et
        p_raw = 0.42 * p_text + 0.58 * p_trees
        p_calibrated = _sharpen_prob(p_raw, temperature=0.68)

        return {
            "tfidf_model_prob": round(p_text, 4),
            "stylometry_tree_prob": round(p_trees, 4),
            "ml_ensemble_prob": round(p_calibrated, 4),
        }

    def get_model_info(self) -> Dict[str, Any]:
        if not self.is_trained:
            self.train()
        return {
            "status": "ready",
            "architecture": "Turnitin-Style Sliding-Window Calibrated Ensemble (TF-IDF Word/Char LogReg + GBDT + ExtraTrees + Bigram LM)",
            "metrics": self.metrics,
            "feature_importances": self.feature_importances,
        }


ml_engine = LabMLEngine()
