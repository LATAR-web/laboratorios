import type {
  AnalysisReport,
  BatchItem,
  CompareReport,
  HistoryItem,
  ModelInfo,
} from "./types";

async function parseJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = (await res.json()) as { detail?: string };
      if (err.detail) detail = err.detail;
    } catch {
      // ignore json parse failure
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export async function analyzeText(
  text: string,
  mode: "auto" | "prose" | "code",
  filename = "Entrada directa"
): Promise<AnalysisReport> {
  const res = await fetch("/api/analyze/text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, mode, filename, save: true }),
  });
  return parseJson<AnalysisReport>(res);
}

export async function analyzeFile(
  file: File,
  mode: "auto" | "prose" | "code"
): Promise<AnalysisReport> {
  const form = new FormData();
  form.append("file", file);
  form.append("mode", mode);
  form.append("save", "true");
  const res = await fetch("/api/analyze/file", { method: "POST", body: form });
  return parseJson<AnalysisReport>(res);
}

export async function analyzeBatch(
  files: FileList
): Promise<{ count: number; results: BatchItem[] }> {
  const form = new FormData();
  Array.from(files).forEach((f) => form.append("files", f));
  const res = await fetch("/api/analyze/batch", { method: "POST", body: form });
  return parseJson<{ count: number; results: BatchItem[] }>(res);
}

export async function compareTexts(
  baseline_text: string,
  submission_text: string
): Promise<CompareReport> {
  const res = await fetch("/api/compare", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ baseline_text, submission_text }),
  });
  return parseJson<CompareReport>(res);
}

export async function fetchModelInfo(): Promise<ModelInfo> {
  const res = await fetch("/api/model/info");
  return parseJson<ModelInfo>(res);
}

export async function addTrainingSample(
  text: string,
  label: 0 | 1,
  lang: "es" | "en",
  category: string
): Promise<{ model: ModelInfo }> {
  const res = await fetch("/api/model/sample", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, label, lang, category }),
  });
  return parseJson<{ model: ModelInfo }>(res);
}

export async function retrainModel(): Promise<ModelInfo> {
  const res = await fetch("/api/model/retrain", { method: "POST" });
  return parseJson<ModelInfo>(res);
}

export async function fetchHistory(): Promise<{ items: HistoryItem[] }> {
  const res = await fetch("/api/history?limit=50");
  return parseJson<{ items: HistoryItem[] }>(res);
}

export async function fetchHistoryDetail(id: number): Promise<AnalysisReport> {
  const res = await fetch(`/api/history/${id}`);
  return parseJson<AnalysisReport>(res);
}

export async function clearHistory(): Promise<void> {
  const res = await fetch("/api/history", { method: "DELETE" });
  await parseJson(res);
}

export async function downloadPdfReport(
  report: AnalysisReport,
  style: "auto" | "markup" | "report" = "auto"
): Promise<{ blob: Blob; filename: string }> {
  let res: Response;
  if (report.history_id) {
    res = await fetch(`/api/report/${report.history_id}/pdf?style=${style}`);
  } else {
    res = await fetch("/api/report/pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(report),
    });
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = (await res.json()) as { detail?: string };
      if (err.detail) detail = err.detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  const cd = res.headers.get("Content-Disposition") ?? "";
  const match = cd.match(/filename="([^"]+)"/);
  const filename = match ? match[1] : `reporte_labia_${Date.now()}.pdf`;
  return { blob: await res.blob(), filename };
}
