import {
  addTrainingSample,
  analyzeBatch,
  analyzeFile,
  analyzeText,
  clearHistory,
  compareTexts,
  downloadPdfReport,
  fetchHistory,
  fetchHistoryDetail,
  fetchModelInfo,
  retrainModel,
} from "./api";
import {
  escapeHtml,
  levelColor,
  renderEngineTile,
  renderFeatureBars,
  renderGaugeSvg,
  scoreToLevel,
} from "./charts";
import { SAMPLE_CASES } from "./samples";
import { initMaterialRipples, initThemeControls } from "./theme";
import type { AnalysisReport, BatchItem, CompareReport, ModelInfo } from "./types";

let currentReport: AnalysisReport | null = null;
let lastBatchResults: BatchItem[] = [];

function qs<T extends HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`Elemento no encontrado: ${selector}`);
  return el;
}

function showToast(msg: string, isError = false): void {
  const toast = qs<HTMLDivElement>("#toast");
  toast.textContent = msg;
  toast.className = `ii-snackbar show ${isError ? "error" : ""}`;
  window.setTimeout(() => {
    toast.className = "ii-snackbar";
  }, 3200);
}

function setLoading(el: HTMLButtonElement, loading: boolean, label: string): void {
  el.disabled = loading;
  const span = el.querySelector("span");
  if (span) {
    span.textContent = loading ? "Analizando..." : label;
  } else {
    el.textContent = loading ? "Analizando..." : label;
  }
}

/* ==================== SIDEBAR NAVIGATION ==================== */
function initTabs(): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>(".ii-nav-item");
  const panels = document.querySelectorAll<HTMLElement>(".tab-panel");
  const titleEl = qs<HTMLHeadingElement>("#stage-title");
  const subEl = qs<HTMLParagraphElement>("#stage-sub");

  buttons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      if (!target) return;
      buttons.forEach((b) => b.classList.toggle("active", b === btn));
      panels.forEach((p) => p.classList.toggle("active", p.id === `tab-${target}`));
      if (btn.dataset.title) titleEl.textContent = btn.dataset.title;
      if (btn.dataset.sub) subEl.textContent = btn.dataset.sub;
      if (target === "ml") void loadModelInfo();
      if (target === "history") void loadHistory();
    });
  });
}

function activateTab(tabName: string): void {
  const btn = document.querySelector<HTMLButtonElement>(`.ii-nav-item[data-tab="${tabName}"]`);
  btn?.click();
}

async function refreshHistoryCount(): Promise<void> {
  try {
    const data = await fetchHistory();
    const badge = document.querySelector<HTMLSpanElement>("#nav-hist-count");
    if (badge) badge.textContent = String(data.items.length);
  } catch {
    // ignore
  }
}

/* ==================== MODE SEGMENTED & SAMPLES ==================== */
function setModeValue(mode: "auto" | "prose" | "code"): void {
  qs<HTMLInputElement>("#input-mode").value = mode;
  document.querySelectorAll<HTMLButtonElement>("#mode-segmented .ii-seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.modeVal === mode);
  });
}

function initModeSegmented(): void {
  qs<HTMLDivElement>("#mode-segmented").addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-mode-val]");
    if (btn?.dataset.modeVal) {
      setModeValue(btn.dataset.modeVal as "auto" | "prose" | "code");
    }
  });
}

function initSamples(): void {
  const container = qs<HTMLDivElement>("#sample-buttons");
  container.innerHTML = SAMPLE_CASES.map(
    (s) => `<button type="button" class="ii-chip" data-sample="${s.id}">${escapeHtml(s.label)}</button>`
  ).join("");

  container.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-sample]");
    if (!btn?.dataset.sample) return;
    const sample = SAMPLE_CASES.find((s) => s.id === btn.dataset.sample);
    if (!sample) return;
    qs<HTMLTextAreaElement>("#input-text").value = sample.text;
    setModeValue(sample.mode);
    qs<HTMLInputElement>("#input-filename").value = sample.filename;
    qs<HTMLSpanElement>("#active-doc-title").textContent = sample.filename;
    updateWordCounter();
    showToast(`Cargado: ${sample.label}`);
  });
}

function updateWordCounter(): void {
  const txt = qs<HTMLTextAreaElement>("#input-text").value.trim();
  const words = txt ? txt.split(/\s+/).length : 0;
  qs<HTMLSpanElement>("#word-counter").textContent = `${words} palabras`;
}

/* ==================== RESULTS RENDERING ==================== */
function renderReport(report: AnalysisReport): void {
  currentReport = report;
  const container = qs<HTMLDivElement>("#results-panel");
  container.classList.remove("hidden");

  const stylo = report.engines.rust_stylometry.metrics;
  const ml = report.engines.python_ml;
  const disc = report.engines.discourse_and_lm;
  const foren = report.engines.forensics;
  const code = report.engines.code_analysis;

  const pdfButtonsHtml =
    report.has_source_pdf && report.history_id
      ? `
        <button type="button" class="ii-btn filled" id="btn-pdf-markup">Descargar PDF rayado</button>
        <button type="button" class="ii-btn tertiary sm" id="btn-pdf-report">Reporte PDF</button>
      `
      : `
        <button type="button" class="ii-btn filled" id="btn-pdf-report">Generar PDF rayado</button>
      `;

  const engineTilesHtml = [
    renderEngineTile(
      "Estilometría (Rust)",
      `Burstiness ${stylo.burstiness.toFixed(2)} · LZW ${stylo.lzw_compression_ratio.toFixed(2)}`,
      report.engines.rust_stylometry.percent
    ),
    renderEngineTile(
      "Ensemble ML (Python)",
      `TF-IDF ${(ml.details.tfidf_model_prob * 100).toFixed(0)}% · Árboles ${(ml.details.stylometry_tree_prob * 100).toFixed(0)}%`,
      ml.percent
    ),
    renderEngineTile(
      "Discurso y perplejidad",
      `${disc.details.marker_count} marcadores · Perplejidad ${disc.details.lm_metrics.perplexity_proxy}`,
      disc.percent
    ),
    renderEngineTile(
      "Forense Unicode / Archivo",
      `Homoglifos: ${foren.unicode_counts.homoglyphs} · Alertas: ${foren.findings.length}`,
      foren.percent
    ),
    code
      ? renderEngineTile(
          "Código fuente (AST)",
          `Comentarios ${(code.comment_ratio * 100).toFixed(0)}% · ${code.matched_signals.length} señales`,
          code.code_ai_score * 100
        )
      : "",
  ].join("");

  const heatmapHtml = report.sentences
    .map((s) => {
      const tag = s.callout_id ? `<sup class="callout-sup">[#${s.callout_id}]</sup>` : "";
      return `<span class="sent-span band-${s.band}" data-sidx="${s.index}" title="${(s.score * 100).toFixed(0)}% IA">${tag}${escapeHtml(s.text)}</span> `;
    })
    .join("");

  const flaggedParts =
    report.flagged_parts ?? report.sentences.filter((s) => s.band === "high" || s.band === "medium");

  const flaggedPartsHtml =
    flaggedParts.length > 0
      ? flaggedParts
          .map((part, i) => {
            const cid = part.callout_id ?? i + 1;
            const pct = (part.percent ?? part.score * 100).toFixed(1);
            const bandLabel = part.band === "high" ? "Alta señal IA" : "Mixto / revisar";
            const pageChip = part.page ? `<span class="chip">Pág. ${part.page}</span>` : "";
            const reasonsHtml = part.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join("");
            return `
              <div class="part-card" data-jump-sidx="${part.index}">
                <div class="part-num sev-${part.band}">#${cid}</div>
                <div>
                  <div class="part-top">
                    <span class="badge sev-${part.band}">${bandLabel}</span>
                    <strong class="mono">${pct}% IA</strong>
                    ${pageChip}
                    <span class="muted small">${part.word_count} palabras</span>
                  </div>
                  <blockquote class="part-quote">“${escapeHtml(part.text)}”</blockquote>
                  <div class="part-why">
                    <ul>${reasonsHtml}</ul>
                  </div>
                </div>
              </div>
            `;
          })
          .join("")
      : `<p class="muted small">Sin fragmentos individuales por encima del umbral de sospecha (≥ 52%).</p>`;

  const findingsHtml =
    foren.findings.length > 0
      ? foren.findings
          .map(
            (f) => `
          <div class="finding-row">
            <span class="badge sev-${f.severity}">${f.severity.toUpperCase()}</span>
            <strong> ${escapeHtml(f.title)}</strong> — <span class="muted">${escapeHtml(f.detail)}</span>
          </div>
        `
          )
          .join("")
      : `<p class="muted small">Sin alertas forenses Unicode ni anomalías de metadatos.</p>`;

  const markersHtml =
    disc.details.matched_markers.length > 0
      ? disc.details.matched_markers
          .map(
            (m) => `
          <div class="finding-row">
            <code>${escapeHtml(m.phrase)}</code>
            <span class="chip">${m.count}x</span>
            <span class="muted"> ${escapeHtml(m.reason)}</span>
          </div>
        `
          )
          .join("")
      : `<p class="muted small">Sin muletillas discursivas características de IA.</p>`;

  const metricsGrid = [
    ["Palabras", String(stylo.word_count)],
    ["Oraciones", String(stylo.sentence_count)],
    ["Burstiness", stylo.burstiness.toFixed(3)],
    ["Media oración", `${stylo.avg_sentence_length.toFixed(1)} pal.`],
    ["Entropía", `${stylo.word_entropy.toFixed(2)} bits`],
    ["Compresión LZW", stylo.lzw_compression_ratio.toFixed(3)],
    ["MATTR", stylo.mattr.toFixed(3)],
    ["Hapax ratio", stylo.hapax_ratio.toFixed(3)],
    ["Yule's K", stylo.yules_k.toFixed(1)],
    ["Signos ? / !", stylo.question_exclamation_ratio.toFixed(2)],
  ]
    .map(
      ([k, v]) => `
      <div class="metric-tile">
        <span class="metric-label">${escapeHtml(k)}</span>
        <span class="metric-val">${escapeHtml(v)}</span>
      </div>
    `
    )
    .join("");

  const noteLine = report.confidence.warnings[0] ?? "";
  const st = report.analysis_stats;
  const statsLine =
    st && st.windows_evaluated > 0
      ? `${st.windows_evaluated} bloque(s) de prosa · ${st.prose_words_evaluated} palabras evaluadas` +
        (st.boilerplate_sentences_skipped > 0
          ? ` · ${st.boilerplate_sentences_skipped} líneas de portada/índice/referencias omitidas`
          : "")
      : "";

  container.innerHTML = `
    <div class="ii-card verdict-card">
      <div>${renderGaugeSvg(report.overall_ai_percent, report.verdict.label)}</div>
      <div class="verdict-copy">
        <div class="footer-left">
          <span class="chip">${escapeHtml(report.filename)}</span>
          <span class="chip">${escapeHtml(report.mode.toUpperCase())} · ${escapeHtml(report.language.toUpperCase())}</span>
          <span class="chip">Confianza ${escapeHtml(report.confidence.level)}</span>
        </div>
        <p class="verdict-summary">${escapeHtml(report.verdict.summary)}</p>
        ${statsLine ? `<p class="muted small" style="margin:0">${escapeHtml(statsLine)}</p>` : ""}
        <div class="footer-left">
          ${pdfButtonsHtml}
          <button type="button" class="ii-btn outlined sm" id="btn-export-md">MD</button>
          <button type="button" class="ii-btn outlined sm" id="btn-export-json">JSON</button>
        </div>
        ${noteLine ? `<p class="verdict-note">${escapeHtml(noteLine)}</p>` : ""}
      </div>
    </div>

    <div class="engines-grid">${engineTilesHtml}</div>

    <div class="ii-card">
      <div class="card-head">
        <div>
          <div class="card-title">Texto resaltado</div>
          <div class="card-sub">Toca cualquier oración para inspeccionar su puntaje y motivos</div>
        </div>
        <div class="legend">
          <span class="dot medium"></span> Mixto
          <span class="dot high"></span> Señal IA
        </div>
      </div>
      <div class="heatmap-box" id="heatmap-box">${heatmapHtml}</div>
      <div class="sentence-inspector" id="sentence-inspector">
        Toca una oración resaltada para inspeccionar sus motivos.
      </div>
    </div>

    <div class="ii-card">
      <div>
        <div class="card-title">Qué partes se detectaron y por qué (${flaggedParts.length})</div>
        <div class="card-sub">Estas etiquetas <code>[#N]</code> coinciden con el PDF rayado/generado</div>
      </div>
      <div class="parts-list" id="flagged-parts-box">${flaggedPartsHtml}</div>
    </div>

    <details class="ii-drawer">
      <summary>Detalles forenses y métricas estilométricas (Rust Core)</summary>
      <div class="drawer-content">
        <div>
          <div class="micro-label" style="margin-bottom:0.45rem">ALERTAS FORENSES</div>
          <div class="parts-list">${findingsHtml}</div>
        </div>
        <div>
          <div class="micro-label" style="margin-bottom:0.45rem">MARCADORES DISCURSIVOS</div>
          <div class="parts-list">${markersHtml}</div>
        </div>
        <div>
          <div class="micro-label" style="margin-bottom:0.45rem">MÉTRICAS ESTILOMÉTRICAS</div>
          <div class="metrics-grid">${metricsGrid}</div>
        </div>
      </div>
    </details>
  `;

  qs<HTMLDivElement>("#heatmap-box").addEventListener("click", (ev) => {
    const span = (ev.target as HTMLElement).closest<HTMLElement>("[data-sidx]");
    if (!span) return;
    const idx = Number(span.dataset.sidx);
    const sent = report.sentences.find((s) => s.index === idx);
    if (!sent) return;
    document.querySelectorAll(".sent-span.selected").forEach((el) => el.classList.remove("selected"));
    span.classList.add("selected");
    qs<HTMLDivElement>("#sentence-inspector").innerHTML = `
      <div class="inspector-head">
        <strong>Oración #${sent.index + 1}</strong>
        <span class="badge sev-${sent.band}">${sent.boilerplate ? "Omitido (portada/índice/refs)" : `${(sent.score * 100).toFixed(1)}% IA`}</span>
        <span class="muted small">${sent.word_count} palabras</span>
      </div>
      <div class="inspector-reasons">
        ${sent.reasons.map((r) => `<span class="chip">${escapeHtml(r)}</span>`).join("")}
      </div>
    `;
  });

  qs<HTMLDivElement>("#flagged-parts-box").addEventListener("click", (ev) => {
    const card = (ev.target as HTMLElement).closest<HTMLElement>("[data-jump-sidx]");
    if (!card) return;
    const targetSpan = document.querySelector<HTMLElement>(`#heatmap-box [data-sidx="${card.dataset.jumpSidx}"]`);
    if (targetSpan) {
      targetSpan.click();
      targetSpan.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  });

  const bindPdfBtn = (selector: string, style: "markup" | "report", idleLabel: string): void => {
    const btn = document.querySelector<HTMLButtonElement>(selector);
    if (!btn) return;
    btn.addEventListener("click", async () => {
      if (!currentReport) return;
      btn.disabled = true;
      btn.textContent = "Generando PDF...";
      try {
        const { blob, filename } = await downloadPdfReport(currentReport, style);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
        showToast(`PDF listo: ${filename}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Error generando PDF", true);
      } finally {
        btn.disabled = false;
        btn.textContent = idleLabel;
      }
    });
  };
  bindPdfBtn("#btn-pdf-markup", "markup", "Descargar PDF rayado");
  bindPdfBtn(
    "#btn-pdf-report",
    "report",
    report.has_source_pdf && report.history_id ? "Reporte PDF" : "Generar PDF rayado"
  );

  qs<HTMLButtonElement>("#btn-export-md").addEventListener("click", () => {
    if (!currentReport) return;
    downloadBlob(currentReport.markdown_report, `reporte_labia_${Date.now()}.md`, "text/markdown");
  });
  qs<HTMLButtonElement>("#btn-export-json").addEventListener("click", () => {
    if (!currentReport) return;
    downloadBlob(
      JSON.stringify(currentReport, null, 2),
      `reporte_labia_${Date.now()}.json`,
      "application/json"
    );
  });

  void refreshHistoryCount();
}

function downloadBlob(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/* ==================== COMPARE ==================== */
function renderCompare(rep: CompareReport): void {
  const box = qs<HTMLDivElement>("#compare-result");
  box.classList.remove("hidden");
  const color = levelColor(rep.risk_level);
  const rows = rep.deltas
    .map(
      (d) => `
      <tr>
        <td>${escapeHtml(d.metric)}</td>
        <td class="mono">${d.baseline}</td>
        <td class="mono">${d.submission}</td>
        <td class="mono">${d.delta >= 0 ? "+" : ""}${d.delta}</td>
      </tr>
    `
    )
    .join("");

  box.innerHTML = `
    <div class="ii-card">
      <div class="metrics-grid">
        <div class="metric-tile"><span class="metric-label">Consistencia</span><span class="metric-val" style="color:${color}">${rep.style_consistency_percent}%</span></div>
        <div class="metric-tile"><span class="metric-label">Base (IA)</span><span class="metric-val">${rep.baseline_summary.ai_percent}%</span></div>
        <div class="metric-tile"><span class="metric-label">Entrega (IA)</span><span class="metric-val">${rep.submission_summary.ai_percent}%</span></div>
        <div class="metric-tile"><span class="metric-label">Distancia</span><span class="metric-val">${rep.stylometric_distance}</span></div>
      </div>
      <p class="compare-verdict" style="border-left: 4px solid ${color}">${escapeHtml(rep.assessment)}</p>
      <table class="lab-table">
        <thead><tr><th>Métrica</th><th>Base</th><th>Entrega</th><th>Δ</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

/* ==================== ML LAB ==================== */
async function loadModelInfo(): Promise<void> {
  try {
    renderModelInfo(await fetchModelInfo());
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Error cargando métricas ML", true);
  }
}

function renderModelInfo(info: ModelInfo): void {
  const m = info.metrics;
  const cm = m.confusion_matrix;
  qs<HTMLDivElement>("#ml-metrics-box").innerHTML = `
    <div class="ii-card">
      <div class="card-head">
        <div>
          <div class="card-title">Validación cruzada (${m.cv_folds}-Fold)</div>
          <div class="card-sub">${escapeHtml(info.architecture)}</div>
        </div>
        <button type="button" class="ii-btn tonal sm" id="btn-retrain-ml">Re-entrenar</button>
      </div>
      <div class="metrics-grid">
        <div class="metric-tile"><span class="metric-label">Muestras</span><span class="metric-val">${m.sample_count}</span></div>
        <div class="metric-tile"><span class="metric-label">Accuracy</span><span class="metric-val">${(m.accuracy * 100).toFixed(1)}%</span></div>
        <div class="metric-tile"><span class="metric-label">Precisión</span><span class="metric-val">${(m.precision * 100).toFixed(1)}%</span></div>
        <div class="metric-tile"><span class="metric-label">Recall</span><span class="metric-val">${(m.recall * 100).toFixed(1)}%</span></div>
        <div class="metric-tile"><span class="metric-label">F1-Score</span><span class="metric-val">${(m.f1_score * 100).toFixed(1)}%</span></div>
        <div class="metric-tile"><span class="metric-label">ROC-AUC</span><span class="metric-val">${(m.roc_auc * 100).toFixed(1)}%</span></div>
      </div>
      <div class="two-col">
        <div>
          <div class="micro-label" style="margin-bottom:0.45rem">MATRIZ DE CONFUSIÓN</div>
          <div class="cm-grid">
            <div class="cm-cell cm-good"><span class="metric-label">Humanos OK (TN)</span><span class="metric-val">${cm.tn}</span></div>
            <div class="cm-cell cm-bad"><span class="metric-label">Falsos Pos. (FP)</span><span class="metric-val">${cm.fp}</span></div>
            <div class="cm-cell cm-bad"><span class="metric-label">Falsos Neg. (FN)</span><span class="metric-val">${cm.fn}</span></div>
            <div class="cm-cell cm-good"><span class="metric-label">IA OK (TP)</span><span class="metric-val">${cm.tp}</span></div>
          </div>
        </div>
        <div>
          <div class="micro-label" style="margin-bottom:0.45rem">SEÑALES MÁS INFLUYENTES</div>
          <div class="feat-list">${renderFeatureBars(info.feature_importances)}</div>
        </div>
      </div>
    </div>
  `;

  qs<HTMLButtonElement>("#btn-retrain-ml").addEventListener("click", async () => {
    const btn = qs<HTMLButtonElement>("#btn-retrain-ml");
    setLoading(btn, true, "Re-entrenar");
    try {
      renderModelInfo(await retrainModel());
      showToast("Modelo re-entrenado.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Error re-entrenando", true);
    } finally {
      setLoading(btn, false, "Re-entrenar");
    }
  });
}

/* ==================== BATCH ==================== */
function renderBatch(items: BatchItem[]): void {
  lastBatchResults = items;
  const box = qs<HTMLDivElement>("#batch-results");
  box.classList.remove("hidden");
  const rows = items
    .map((item, i) => {
      if (item.error) {
        return `<tr><td>${escapeHtml(item.filename)}</td><td colspan="4" class="muted">Error: ${escapeHtml(item.error)}</td></tr>`;
      }
      const pct = item.ai_percent ?? 0;
      const color = levelColor(scoreToLevel(pct));
      return `
        <tr>
          <td><strong>${escapeHtml(item.filename)}</strong></td>
          <td class="mono">${item.word_count ?? 0}</td>
          <td class="mono" style="color:${color};font-weight:700">${pct.toFixed(1)}%</td>
          <td>${escapeHtml(item.verdict ?? "")}</td>
          <td>
            <button type="button" class="ii-btn tonal sm" data-batch-idx="${i}">Ver</button>
            ${item.history_id ? `<a class="ii-btn outlined sm" href="/api/report/${item.history_id}/pdf?style=auto" target="_blank">PDF</a>` : ""}
          </td>
        </tr>
      `;
    })
    .join("");

  box.innerHTML = `
    <div class="ii-card">
      <div class="micro-label">RESULTADOS (${items.length} ARCHIVOS)</div>
      <table class="lab-table">
        <thead><tr><th>Archivo</th><th>Palabras</th><th>IA %</th><th>Veredicto</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;

  box.querySelectorAll<HTMLButtonElement>("[data-batch-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = lastBatchResults[Number(btn.dataset.batchIdx)];
      if (item?.report) {
        renderReport(item.report);
        activateTab("analyzer");
      }
    });
  });
  void refreshHistoryCount();
}

/* ==================== HISTORY ==================== */
async function loadHistory(): Promise<void> {
  const box = qs<HTMLDivElement>("#history-list");
  try {
    const data = await fetchHistory();
    const badge = document.querySelector<HTMLSpanElement>("#nav-hist-count");
    if (badge) badge.textContent = String(data.items.length);

    if (data.items.length === 0) {
      box.innerHTML = `<p class="muted small">Sin análisis guardados todavía.</p>`;
      return;
    }
    const rows = data.items
      .map((item) => {
        const color = levelColor(scoreToLevel(item.ai_percent));
        const dateStr = new Date(item.timestamp).toLocaleString("es-MX");
        return `
          <tr>
            <td class="mono small muted">${dateStr}</td>
            <td><strong>${escapeHtml(item.filename)}</strong><div class="muted small">${escapeHtml(item.excerpt)}</div></td>
            <td class="mono" style="color:${color};font-weight:700">${item.ai_percent.toFixed(1)}%</td>
            <td>
              <button type="button" class="ii-btn tonal sm" data-hist-id="${item.id}">Abrir</button>
              <a class="ii-btn outlined sm" href="/api/report/${item.id}/pdf?style=auto" target="_blank">PDF</a>
            </td>
          </tr>
        `;
      })
      .join("");

    box.innerHTML = `
      <table class="lab-table">
        <thead><tr><th>Fecha</th><th>Documento</th><th>IA %</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    `;

    box.querySelectorAll<HTMLButtonElement>("[data-hist-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const rep = await fetchHistoryDetail(Number(btn.dataset.histId));
        renderReport(rep);
        activateTab("analyzer");
      });
    });
  } catch (err) {
    box.innerHTML = `<p class="muted small">Error cargando historial: ${escapeHtml(String(err))}</p>`;
  }
}

/* ==================== FILE UPLOAD + DRAG & DROP ==================== */
async function processUploadedFile(file: File): Promise<void> {
  const btn = qs<HTMLButtonElement>("#btn-analyze");
  setLoading(btn, true, "Analizar");
  try {
    const mode = qs<HTMLInputElement>("#input-mode").value as "auto" | "prose" | "code";
    const rep = await analyzeFile(file, mode);
    qs<HTMLInputElement>("#input-filename").value = file.name;
    qs<HTMLSpanElement>("#active-doc-title").textContent = file.name;
    renderReport(rep);
    showToast(`Listo: ${file.name}`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Error procesando archivo", true);
  } finally {
    setLoading(btn, false, "Analizar");
  }
}

function initDropzone(): void {
  const dropzone = qs<HTMLDivElement>("#dropzone-card");
  const fileInput = qs<HTMLInputElement>("#input-file");

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (file) void processUploadedFile(file);
  });

  ["dragenter", "dragover"].forEach((evName) => {
    dropzone.addEventListener(evName, (ev) => {
      ev.preventDefault();
      dropzone.classList.add("dragover");
    });
  });

  ["dragleave", "drop"].forEach((evName) => {
    dropzone.addEventListener(evName, (ev) => {
      ev.preventDefault();
      dropzone.classList.remove("dragover");
    });
  });

  dropzone.addEventListener("drop", (ev) => {
    const file = ev.dataTransfer?.files?.[0];
    if (file) void processUploadedFile(file);
  });
}

/* ==================== BOOTSTRAP ==================== */
function bootstrap(): void {
  // Self-heal if browser served a stale cached legacy HTML page
  if (!document.querySelector("#ii-shell")) {
    window.location.replace(`/app?v=${Date.now()}`);
    return;
  }

  void initThemeControls();
  initMaterialRipples();
  initTabs();
  initModeSegmented();
  initSamples();
  initDropzone();
  void refreshHistoryCount();

  const textarea = qs<HTMLTextAreaElement>("#input-text");
  textarea.addEventListener("input", updateWordCounter);

  qs<HTMLButtonElement>("#btn-clear-input").addEventListener("click", () => {
    textarea.value = "";
    qs<HTMLInputElement>("#input-filename").value = "Entrada directa";
    qs<HTMLSpanElement>("#active-doc-title").textContent = "Entrada directa";
    qs<HTMLDivElement>("#results-panel").classList.add("hidden");
    updateWordCounter();
    showToast("Entrada limpiada.");
  });

  qs<HTMLButtonElement>("#btn-analyze").addEventListener("click", async () => {
    const text = textarea.value.trim();
    if (text.length < 10) {
      showToast("Pega al menos 10 caracteres o elige una prueba rápida.", true);
      return;
    }
    const btn = qs<HTMLButtonElement>("#btn-analyze");
    setLoading(btn, true, "Analizar");
    try {
      const mode = qs<HTMLInputElement>("#input-mode").value as "auto" | "prose" | "code";
      const fname = qs<HTMLInputElement>("#input-filename").value.trim() || "Entrada directa";
      const rep = await analyzeText(text, mode, fname);
      renderReport(rep);
      showToast(`Análisis listo: ${rep.overall_ai_percent}% IA`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Error analizando texto", true);
    } finally {
      setLoading(btn, false, "Analizar");
    }
  });

  qs<HTMLButtonElement>("#btn-compare").addEventListener("click", async () => {
    const base = qs<HTMLTextAreaElement>("#compare-baseline").value.trim();
    const sub = qs<HTMLTextAreaElement>("#compare-submission").value.trim();
    if (base.length < 20 || sub.length < 20) {
      showToast("Ingresa al menos 20 caracteres en ambos textos.", true);
      return;
    }
    const btn = qs<HTMLButtonElement>("#btn-compare");
    setLoading(btn, true, "Comparar estilo");
    try {
      const rep = await compareTexts(base, sub);
      renderCompare(rep);
      showToast(`Consistencia: ${rep.style_consistency_percent}%`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Error comparando", true);
    } finally {
      setLoading(btn, false, "Comparar estilo");
    }
  });

  qs<HTMLButtonElement>("#btn-compare-sample").addEventListener("click", () => {
    qs<HTMLTextAreaElement>("#compare-baseline").value = SAMPLE_CASES[0].text;
    qs<HTMLTextAreaElement>("#compare-submission").value = SAMPLE_CASES[1].text;
    showToast("Ejemplo cargado.");
  });

  qs<HTMLButtonElement>("#btn-batch-run").addEventListener("click", async () => {
    const files = qs<HTMLInputElement>("#batch-files").files;
    if (!files || files.length === 0) {
      showToast("Selecciona uno o más archivos.", true);
      return;
    }
    const btn = qs<HTMLButtonElement>("#btn-batch-run");
    setLoading(btn, true, "Analizar lote");
    try {
      const res = await analyzeBatch(files);
      renderBatch(res.results);
      showToast(`Lote listo (${res.count} archivos).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Error en lote", true);
    } finally {
      setLoading(btn, false, "Analizar lote");
    }
  });

  qs<HTMLButtonElement>("#btn-add-sample").addEventListener("click", async () => {
    const txt = qs<HTMLTextAreaElement>("#ml-sample-text").value.trim();
    const label = Number(qs<HTMLSelectElement>("#ml-sample-label").value) as 0 | 1;
    const lang = qs<HTMLSelectElement>("#ml-sample-lang").value as "es" | "en";
    if (txt.length < 30) {
      showToast("La muestra requiere al menos 30 caracteres.", true);
      return;
    }
    const btn = qs<HTMLButtonElement>("#btn-add-sample");
    setLoading(btn, true, "Guardar y re-entrenar");
    try {
      const res = await addTrainingSample(txt, label, lang, "custom_lab");
      renderModelInfo(res.model);
      qs<HTMLTextAreaElement>("#ml-sample-text").value = "";
      showToast("Muestra guardada y modelo re-entrenado.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Error guardando muestra", true);
    } finally {
      setLoading(btn, false, "Guardar y re-entrenar");
    }
  });

  qs<HTMLButtonElement>("#btn-clear-history").addEventListener("click", async () => {
    await clearHistory();
    await loadHistory();
    showToast("Historial limpiado.");
  });
}

document.addEventListener("DOMContentLoaded", bootstrap);
