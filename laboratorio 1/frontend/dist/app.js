// frontend/src/api.ts
async function parseJson(res) {
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      if (err.detail) detail = err.detail;
    } catch {
    }
    throw new Error(detail);
  }
  return await res.json();
}
async function analyzeText(text, mode, filename = "Entrada directa") {
  const res = await fetch("/api/analyze/text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, mode, filename, save: true })
  });
  return parseJson(res);
}
async function analyzeFile(file, mode) {
  const form = new FormData();
  form.append("file", file);
  form.append("mode", mode);
  form.append("save", "true");
  const res = await fetch("/api/analyze/file", { method: "POST", body: form });
  return parseJson(res);
}
async function analyzeBatch(files) {
  const form = new FormData();
  Array.from(files).forEach((f) => form.append("files", f));
  const res = await fetch("/api/analyze/batch", { method: "POST", body: form });
  return parseJson(res);
}
async function compareTexts(baseline_text, submission_text) {
  const res = await fetch("/api/compare", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ baseline_text, submission_text })
  });
  return parseJson(res);
}
async function fetchModelInfo() {
  const res = await fetch("/api/model/info");
  return parseJson(res);
}
async function addTrainingSample(text, label, lang, category) {
  const res = await fetch("/api/model/sample", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, label, lang, category })
  });
  return parseJson(res);
}
async function retrainModel() {
  const res = await fetch("/api/model/retrain", { method: "POST" });
  return parseJson(res);
}
async function fetchHistory() {
  const res = await fetch("/api/history?limit=50");
  return parseJson(res);
}
async function fetchHistoryDetail(id) {
  const res = await fetch(`/api/history/${id}`);
  return parseJson(res);
}
async function clearHistory() {
  const res = await fetch("/api/history", { method: "DELETE" });
  await parseJson(res);
}
async function downloadPdfReport(report, style = "auto") {
  let res;
  if (report.history_id) {
    res = await fetch(`/api/report/${report.history_id}/pdf?style=${style}`);
  } else {
    res = await fetch("/api/report/pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(report)
    });
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      if (err.detail) detail = err.detail;
    } catch {
    }
    throw new Error(detail);
  }
  const cd = res.headers.get("Content-Disposition") ?? "";
  const match = cd.match(/filename="([^"]+)"/);
  const filename = match ? match[1] : `reporte_labia_${Date.now()}.pdf`;
  return { blob: await res.blob(), filename };
}

// frontend/src/charts.ts
function levelColor(level) {
  if (level === "high") return "var(--sem-high)";
  if (level === "medium") return "var(--sem-med)";
  return "var(--sem-low)";
}
function scoreToLevel(percent) {
  if (percent >= 65) return "high";
  if (percent >= 30) return "medium";
  return "low";
}
function renderGaugeSvg(percent, label) {
  const clamped = Math.max(0, Math.min(100, percent));
  const level = scoreToLevel(clamped);
  const color = levelColor(level);
  const radius = 74;
  const circumference = Math.PI * radius;
  const offset = circumference * (1 - clamped / 100);
  return `
    <svg viewBox="0 0 200 124" class="gauge-svg" aria-label="Probabilidad IA ${clamped}%">
      <path d="M 26 102 A 74 74 0 0 1 174 102"
            fill="none" stroke="var(--ii-layer-highest)" stroke-width="14" stroke-linecap="round" />
      <path d="M 26 102 A 74 74 0 0 1 174 102"
            fill="none" stroke="${color}" stroke-width="14" stroke-linecap="round"
            stroke-dasharray="${circumference.toFixed(2)}"
            stroke-dashoffset="${offset.toFixed(2)}" />
      <text x="100" y="80" text-anchor="middle" fill="var(--ii-on-surface)" font-size="28" font-weight="700">${clamped.toFixed(1)}%</text>
      <text x="100" y="102" text-anchor="middle" fill="${color}" font-size="11" font-weight="600">${escapeHtml(label)}</text>
    </svg>
  `;
}
function renderEngineTile(title, subtitle, percent) {
  const clamped = Math.max(0, Math.min(100, percent));
  const color = levelColor(scoreToLevel(clamped));
  return `
    <div class="engine-tile">
      <div class="engine-top">
        <span class="engine-title">${escapeHtml(title)}</span>
        <span class="engine-val" style="color:${color}">${clamped.toFixed(1)}%</span>
      </div>
      <div class="engine-sub">${escapeHtml(subtitle)}</div>
      <div class="bar-track">
        <div class="bar-fill" style="width:${clamped}%; background:${color}"></div>
      </div>
    </div>
  `;
}
function renderFeatureBars(items) {
  const maxVal = Math.max(...items.map((i) => i.importance), 1e-3);
  return items.map((item) => {
    const width = item.importance / maxVal * 100;
    return `
        <div class="feat-row">
          <span class="feat-name">${escapeHtml(item.feature)}</span>
          <div class="feat-track">
            <div class="feat-fill" style="width:${width.toFixed(1)}%"></div>
          </div>
          <span class="feat-val">${(item.importance * 100).toFixed(1)}%</span>
        </div>
      `;
  }).join("");
}
function escapeHtml(str) {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// frontend/src/samples.ts
var SAMPLE_CASES = [
  {
    id: "human_es",
    label: "Trabajo Humano (ES)",
    mode: "prose",
    filename: "practica_redes_alumno.txt",
    text: `El martes pasado corrimos las pruebas de latencia en el laboratorio de redes y la verdad no sali\xF3 nada como esper\xE1bamos. El switch de la mesa 4 se reinici\xF3 dos veces cuando pasamos de cincuenta conexiones simult\xE1neas. Al principio cre\xEDmos que era culpa de nuestro script en Python, pero luego vimos con tcpdump que los paquetes se estaban descartando antes siquiera de llegar al servidor.

\xBFCu\xE1l fue el problema real? Alguien hab\xEDa dejado un bucle de cableado en un puerto viejo del rack y estaba inundando la subred. Desconectamos ese parche, repetimos las mediciones tres veces y la latencia promedio baj\xF3 de 240 ms a 11.4 ms. Nos falt\xF3 tiempo para probar IPv6, as\xED que lo dejamos anotado para la siguiente entrega.`
  },
  {
    id: "ai_es",
    label: "Ensayo IA (ES)",
    mode: "prose",
    filename: "ensayo_ia_generado.txt",
    text: `En la actualidad, la transformaci\xF3n digital se ha consolidado como un pilar fundamental en el \xE1mbito educativo y empresarial. Cabe destacar que la integraci\xF3n de herramientas basadas en inteligencia artificial ofrece oportunidades sin precedentes para optimizar procesos, personalizar el aprendizaje y potenciar la productividad institucional.

Sin embargo, es importante se\xF1alar que este avance tecnol\xF3gico tambi\xE9n conlleva desaf\xEDos \xE9ticos complejos relacionados con la integridad acad\xE9mica, la transparencia algor\xEDtmica y la equidad en el acceso. Por un lado, los modelos generativos facilitan la s\xEDntesis r\xE1pida de informaci\xF3n; por otro lado, su uso indiscriminado puede debilitar el desarrollo del pensamiento cr\xEDtico. En conclusi\xF3n, adoptar un enfoque integral y responsable juega un papel crucial para aprovechar sus beneficios de manera sostenible.`
  },
  {
    id: "homoglyph",
    label: "Ataque Homoglifos",
    mode: "prose",
    filename: "trabajo_ofuscado_evasion.txt",
    text: `En la actu\u0430lidad, la inteligenci\u0430 artificial desempe\xF1\u0430 un p\u0430pel fund\u0430mental en el \xE1mbito educ\u0430tivo.\u200B Cabe destac\u0430r que\u202Fsu implementaci\xF3n\u200B ofrece oportunidades sin precedentes para optimizar la gesti\xF3n acad\xE9mica.\u200B Sin embargo, es importante se\xF1alar que resulta imprescindible establecer un enfoque integral y responsable. En conclusi\xF3n, la innovaci\xF3n tecnol\xF3gica transforma profundamente la sociedad contempor\xE1nea.`
  },
  {
    id: "code_ai",
    label: "C\xF3digo IA (Python)",
    mode: "code",
    filename: "tarea_algoritmo.py",
    text: `"""Module for computing descriptive statistics on student grades."""

from typing import List, Dict


def calculate_average(input_data: List[float]) -> float:
    """Calculate the arithmetic mean of a list of numerical values.

    Args:
        input_data: A list of floating point numbers representing grades.

    Returns:
        The arithmetic average as a float.

    Raises:
        ValueError: If the input list is empty.
    """
    # Check if the input list is empty
    if not input_data:
        raise ValueError("Input data cannot be empty.")

    # Initialize the total sum variable
    total_sum = sum(input_data)

    # Calculate the average value
    result = total_sum / len(input_data)

    # Return the final result
    return result


def process_items(data_list: List[float]) -> Dict[str, float]:
    """Process a list of numbers and return summary statistics.

    Args:
        data_list: Numerical observations to summarize.

    Returns:
        Dictionary containing average, minimum, and maximum values.
    """
    # Validate input before processing
    if not data_list:
        raise ValueError("Data list cannot be empty.")

    # Define output dictionary
    processed_data = {
        "average": calculate_average(data_list),
        "minimum": min(data_list),
        "maximum": max(data_list),
    }

    # Return the processed dictionary
    return processed_data


# Example usage
if __name__ == "__main__":
    sample_values = [8.5, 9.0, 7.8, 9.4]
    output = process_items(sample_values)
    print(f"Summary statistics: {output}")
`
  },
  {
    id: "mixed_en",
    label: "Mixto / Formal (EN)",
    mode: "prose",
    filename: "draft_mixed_en.txt",
    text: `In today's rapidly evolving software ecosystem, automated testing plays a pivotal role in safeguarding production reliability. Furthermore, continuous integration pipelines enable teams to detect regressions early and maintain seamless deployment workflows.

That said, our own team still broke staging twice last Friday because nobody remembered to mock the Stripe webhook timeout. We ended up grabbing pizza at nine while patching the retry loop by hand\u2014not pretty, but at least Monday morning stayed quiet.`
  }
];

// frontend/src/theme.ts
var II_PRESETS = [
  { id: "terracotta", name: "Terracota", seed: "#d36322" },
  { id: "sage", name: "Salvia", seed: "#4f7a62" },
  { id: "pixel-blue", name: "Pixel Azul", seed: "#3b78e7" },
  { id: "lavender", name: "Lavanda", seed: "#7c5fd6" },
  { id: "honey", name: "\xC1mbar", seed: "#c28229" },
  { id: "rose", name: "Rosa", seed: "#c25478" }
];
var STORAGE_KEY = "labia_inir_material_theme_v6";
var cachedInir = null;
function hexToHsl(hex) {
  const clean = hex.replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  const r = (num >> 16 & 255) / 255;
  const g = (num >> 8 & 255) / 255;
  const b = (num & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h *= 60;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}
function hsl(h, s, l) {
  const hue = (h % 360 + 360) % 360;
  const sat = Math.max(0, Math.min(100, Math.round(s)));
  const lig = Math.max(0, Math.min(100, Math.round(l)));
  return `hsl(${hue} ${sat}% ${lig}%)`;
}
function hsla(h, s, l, a) {
  const hue = (h % 360 + 360) % 360;
  const sat = Math.max(0, Math.min(100, Math.round(s)));
  const lig = Math.max(0, Math.min(100, Math.round(l)));
  return `hsl(${hue} ${sat}% ${lig}% / ${a})`;
}
function loadThemeState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      const source = p.source === "custom" ? "custom" : "inir";
      const seed = typeof p.seed === "string" && /^#[0-9a-fA-F]{6}$/.test(p.seed) ? p.seed : II_PRESETS[0].seed;
      const mode = p.mode === "dark" ? "dark" : "light";
      return { source, seed, mode };
    }
  } catch {
  }
  return { source: "inir", seed: II_PRESETS[0].seed, mode: "light" };
}
function saveThemeState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
  }
}
function applyRawTokens(tokens, mode) {
  const root = document.documentElement;
  root.dataset.theme = mode;
  for (const [k, v] of Object.entries(tokens)) {
    root.style.setProperty(k, v);
  }
}
function applyGeneratedMaterial(seed, mode) {
  const { h, s } = hexToHsl(seed);
  const pSat = Math.max(40, Math.min(78, s));
  const sHue = (h + 18) % 360;
  const sSat = Math.max(22, Math.min(48, pSat * 0.58));
  const tHue = (h + 52) % 360;
  const tSat = Math.max(32, Math.min(62, pSat * 0.72));
  const nSat = Math.max(10, Math.min(26, s * 0.34));
  const tokens = mode === "light" ? {
    "--ii-primary": hsl(h, pSat, 36),
    "--ii-on-primary": "#ffffff",
    "--ii-primary-container": hsl(h, Math.min(92, pSat + 16), 90),
    "--ii-on-primary-container": hsl(h, pSat, 14),
    "--ii-secondary": hsl(sHue, sSat + 8, 36),
    "--ii-secondary-container": hsl(sHue, sSat + 16, 86),
    "--ii-on-secondary-container": hsl(sHue, sSat + 10, 20),
    "--ii-tertiary": hsl(tHue, tSat, 36),
    "--ii-tertiary-container": hsl(tHue, tSat + 10, 88),
    "--ii-on-tertiary-container": hsl(tHue, tSat, 15),
    "--ii-layer0": hsl(h, nSat + 18, 97),
    "--ii-layer-lowest": "#ffffff",
    "--ii-layer1": hsl(h, nSat + 18, 95),
    "--ii-layer2": hsl(h, nSat + 20, 91.5),
    "--ii-layer3": hsl(h, nSat + 22, 88),
    "--ii-layer-highest": hsl(h, nSat + 22, 84),
    "--ii-on-surface": hsl(h, 28, 16),
    "--ii-on-surface-variant": hsl(h, 18, 36),
    "--ii-outline": hsl(h, 16, 48),
    "--ii-outline-variant": hsla(h, 24, 42, 0.24),
    "--ii-inv-surface": hsl(h, 26, 12),
    "--ii-inv-on-surface": hsl(h, 18, 92),
    "--ii-ripple": hsla(h, pSat, 38, 0.14),
    "--sem-low": "#2f6b48",
    "--sem-low-bg": "#d1e8d5",
    "--sem-med": "#9c5910",
    "--sem-med-bg": "#fae2bc",
    "--sem-high": "#a63628",
    "--sem-high-bg": "#f9d6d0"
  } : {
    "--ii-primary": hsl(h, Math.min(82, pSat + 4), 76),
    "--ii-on-primary": hsl(h, pSat, 14),
    "--ii-primary-container": hsl(h, pSat * 0.72, 26),
    "--ii-on-primary-container": hsl(h, pSat, 92),
    "--ii-secondary": hsl(sHue, sSat, 76),
    "--ii-secondary-container": hsl(sHue, sSat, 24),
    "--ii-on-secondary-container": hsl(sHue, sSat, 90),
    "--ii-tertiary": hsl(tHue, tSat, 76),
    "--ii-tertiary-container": hsl(tHue, tSat * 0.72, 25),
    "--ii-on-tertiary-container": hsl(tHue, tSat, 92),
    "--ii-layer0": hsl(h, nSat, 9),
    "--ii-layer-lowest": hsl(h, nSat, 6.5),
    "--ii-layer1": hsl(h, nSat + 2, 12.5),
    "--ii-layer2": hsl(h, nSat + 3, 15.5),
    "--ii-layer3": hsl(h, nSat + 4, 19.5),
    "--ii-layer-highest": hsl(h, nSat + 5, 24),
    "--ii-on-surface": hsl(h, 14, 92),
    "--ii-on-surface-variant": hsl(h, 12, 70),
    "--ii-outline": hsl(h, 12, 50),
    "--ii-outline-variant": hsla(h, 18, 65, 0.2),
    "--ii-inv-surface": hsl(h, 14, 92),
    "--ii-inv-on-surface": hsl(h, 16, 14),
    "--ii-ripple": hsla(h, pSat, 84, 0.2),
    "--sem-low": "#72d89b",
    "--sem-low-bg": "rgba(114, 216, 155, 0.16)",
    "--sem-med": "#f2c46d",
    "--sem-med-bg": "rgba(242, 196, 109, 0.18)",
    "--sem-high": "#f48a80",
    "--sem-high-bg": "rgba(244, 138, 128, 0.2)"
  };
  applyRawTokens(tokens, mode);
}
function applyInirColorsJson(data) {
  if (!data.available || !data.colors) return false;
  const c = data.colors;
  const mode = data.mode === "dark" ? "dark" : "light";
  const tokens = {
    "--ii-primary": c.primary || "#874C2D",
    "--ii-on-primary": c.on_primary || "#FBF1ED",
    "--ii-primary-container": c.primary_container || "#FFDBCD",
    "--ii-on-primary-container": c.on_primary_container || "#2D1509",
    "--ii-secondary": c.secondary || "#7F512E",
    "--ii-secondary-container": c.secondary_container || "#EECBB4",
    "--ii-on-secondary-container": c.on_secondary_container || "#653F23",
    "--ii-tertiary": c.tertiary || "#70572E",
    "--ii-tertiary-container": c.tertiary_container || "#F5E0C2",
    "--ii-on-tertiary-container": c.on_tertiary_container || "#241A0A",
    "--ii-layer0": c.background || c.surface || "#FDF5F1",
    "--ii-layer-lowest": c.surface_container_lowest || "#FFFFFF",
    "--ii-layer1": c.surface_container_low || "#FAEEE9",
    "--ii-layer2": c.surface_container || "#F7E5DB",
    "--ii-layer3": c.surface_container_high || "#F5DFD1",
    "--ii-layer-highest": c.surface_container_highest || "#F2D7C7",
    "--ii-on-surface": c.on_surface || "#412918",
    "--ii-on-surface-variant": c.on_surface_variant || "#735641",
    "--ii-outline": c.outline || "#90705B",
    "--ii-outline-variant": c.outline_variant || "#CBA68E",
    "--ii-inv-surface": c.inverse_surface || "#180B04",
    "--ii-inv-on-surface": c.inverse_on_surface || "#FBF1ED",
    "--ii-ripple": mode === "light" ? "rgba(0, 0, 0, 0.1)" : "rgba(255, 255, 255, 0.16)",
    "--sem-low": c.success || (mode === "light" ? "#2f6b48" : "#72d89b"),
    "--sem-low-bg": c.success_container || (mode === "light" ? "#d1e8d5" : "rgba(114, 216, 155, 0.16)"),
    "--sem-med": mode === "light" ? "#b45309" : "#fbbf24",
    "--sem-med-bg": mode === "light" ? "rgba(245, 158, 11, 0.24)" : "rgba(251, 191, 36, 0.22)",
    "--sem-high": mode === "light" ? "#b91c1c" : "#f87171",
    "--sem-high-bg": mode === "light" ? "rgba(239, 68, 68, 0.22)" : "rgba(248, 113, 113, 0.24)"
  };
  applyRawTokens(tokens, mode);
  return true;
}
function presetSwatchGradient(seed) {
  const { h, s } = hexToHsl(seed);
  const c1 = hsl(h, Math.max(40, s), 50);
  const c2 = hsl((h + 18) % 360, Math.max(28, s * 0.6), 84);
  const c3 = hsl((h + 52) % 360, Math.max(36, s * 0.72), 36);
  return `conic-gradient(${c1} 0deg 180deg, ${c3} 180deg 270deg, ${c2} 270deg 360deg)`;
}
function initMaterialRipples() {
  document.addEventListener("pointerdown", (ev) => {
    const target = ev.target.closest(
      ".ii-btn, .ii-nav-item, .ii-chip, .ii-seg-btn, .ii-icon-btn, .ii-swatch"
    );
    if (!target || target.hasAttribute("disabled")) return;
    const rect = target.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2;
    const wave = document.createElement("span");
    wave.className = "ii-ripple";
    wave.style.width = `${size}px`;
    wave.style.height = `${size}px`;
    wave.style.left = `${ev.clientX - rect.left - size / 2}px`;
    wave.style.top = `${ev.clientY - rect.top - size / 2}px`;
    target.appendChild(wave);
    window.setTimeout(() => wave.remove(), 500);
  });
}
async function initThemeControls(onThemeChange) {
  let state = loadThemeState();
  try {
    const res = await fetch("/api/inir-theme");
    if (res.ok) {
      cachedInir = await res.json();
    }
  } catch {
    cachedInir = { available: false };
  }
  const popup = document.querySelector("#theme-popup");
  const openBtn = document.querySelector("#btn-open-theme");
  const modeBtn = document.querySelector("#btn-toggle-mode");
  const syncBtn = document.querySelector("#btn-sync-inir");
  const statusTag = document.querySelector("#theme-source-tag");
  const customInput = document.querySelector("#custom-color-seed");
  const customHex = document.querySelector("#custom-hex-label");
  const swatches = document.querySelector("#theme-swatches");
  const segLight = document.querySelector("#seg-light");
  const segDark = document.querySelector("#seg-dark");
  const applyCurrent = () => {
    if (state.source === "inir" && cachedInir?.available) {
      applyInirColorsJson(cachedInir);
      state.mode = cachedInir.mode === "dark" ? "dark" : "light";
      if (cachedInir.seed_color) state.seed = cachedInir.seed_color;
    } else {
      applyGeneratedMaterial(state.seed, state.mode);
    }
    syncUi();
    onThemeChange?.();
  };
  const syncUi = () => {
    if (customInput) customInput.value = state.seed;
    if (customHex) customHex.textContent = state.seed.toUpperCase();
    segLight?.classList.toggle("active", state.mode === "light");
    segDark?.classList.toggle("active", state.mode === "dark");
    syncBtn?.classList.toggle("active", state.source === "inir" && Boolean(cachedInir?.available));
    if (statusTag) {
      statusTag.textContent = state.source === "inir" && cachedInir?.available ? "Tema iNiR activo" : "Material personalizado";
    }
    swatches?.querySelectorAll("[data-seed]").forEach((b) => {
      const match = state.source === "custom" && b.dataset.seed?.toLowerCase() === state.seed.toLowerCase();
      b.classList.toggle("selected", match);
    });
  };
  if (swatches) {
    swatches.innerHTML = II_PRESETS.map(
      (p) => `
        <button type="button" class="ii-swatch" data-seed="${p.seed}" title="${p.name}">
          <span class="ii-swatch-dot" style="background:${presetSwatchGradient(p.seed)}"></span>
          <span class="ii-swatch-name">${p.name}</span>
        </button>
      `
    ).join("");
    swatches.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-seed]");
      if (!btn?.dataset.seed) return;
      state = { source: "custom", seed: btn.dataset.seed, mode: state.mode };
      saveThemeState(state);
      applyCurrent();
    });
  }
  customInput?.addEventListener("input", () => {
    state = { source: "custom", seed: customInput.value, mode: state.mode };
    saveThemeState(state);
    applyCurrent();
  });
  syncBtn?.addEventListener("click", async () => {
    try {
      const res = await fetch("/api/inir-theme");
      if (res.ok) cachedInir = await res.json();
    } catch {
    }
    if (cachedInir?.available) {
      state = { ...state, source: "inir" };
      saveThemeState(state);
      applyCurrent();
    }
  });
  const switchMode = (mode) => {
    state = { source: "custom", seed: state.seed, mode };
    saveThemeState(state);
    applyCurrent();
  };
  modeBtn?.addEventListener("click", () => {
    switchMode(state.mode === "light" ? "dark" : "light");
  });
  segLight?.addEventListener("click", () => switchMode("light"));
  segDark?.addEventListener("click", () => switchMode("dark"));
  openBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    popup?.classList.toggle("open");
  });
  document.addEventListener("click", (e) => {
    if (!popup?.classList.contains("open")) return;
    const t = e.target;
    if (!t.closest("#theme-popup") && !t.closest("#btn-open-theme")) {
      popup.classList.remove("open");
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") popup?.classList.remove("open");
  });
  applyCurrent();
}

// frontend/src/app.ts
var currentReport = null;
var lastBatchResults = [];
function qs(selector) {
  const el = document.querySelector(selector);
  if (!el) throw new Error(`Elemento no encontrado: ${selector}`);
  return el;
}
function showToast(msg, isError = false) {
  const toast = qs("#toast");
  toast.textContent = msg;
  toast.className = `ii-snackbar show ${isError ? "error" : ""}`;
  window.setTimeout(() => {
    toast.className = "ii-snackbar";
  }, 3200);
}
function setLoading(el, loading, label) {
  el.disabled = loading;
  const span = el.querySelector("span");
  if (span) {
    span.textContent = loading ? "Analizando..." : label;
  } else {
    el.textContent = loading ? "Analizando..." : label;
  }
}
function initTabs() {
  const buttons = document.querySelectorAll(".ii-nav-item");
  const panels = document.querySelectorAll(".tab-panel");
  const titleEl = qs("#stage-title");
  const subEl = qs("#stage-sub");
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
function activateTab(tabName) {
  const btn = document.querySelector(`.ii-nav-item[data-tab="${tabName}"]`);
  btn?.click();
}
async function refreshHistoryCount() {
  try {
    const data = await fetchHistory();
    const badge = document.querySelector("#nav-hist-count");
    if (badge) badge.textContent = String(data.items.length);
  } catch {
  }
}
function setModeValue(mode) {
  qs("#input-mode").value = mode;
  document.querySelectorAll("#mode-segmented .ii-seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.modeVal === mode);
  });
}
function initModeSegmented() {
  qs("#mode-segmented").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-mode-val]");
    if (btn?.dataset.modeVal) {
      setModeValue(btn.dataset.modeVal);
    }
  });
}
function initSamples() {
  const container = qs("#sample-buttons");
  container.innerHTML = SAMPLE_CASES.map(
    (s) => `<button type="button" class="ii-chip" data-sample="${s.id}">${escapeHtml(s.label)}</button>`
  ).join("");
  container.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-sample]");
    if (!btn?.dataset.sample) return;
    const sample = SAMPLE_CASES.find((s) => s.id === btn.dataset.sample);
    if (!sample) return;
    qs("#input-text").value = sample.text;
    setModeValue(sample.mode);
    qs("#input-filename").value = sample.filename;
    qs("#active-doc-title").textContent = sample.filename;
    updateWordCounter();
    showToast(`Cargado: ${sample.label}`);
  });
}
function updateWordCounter() {
  const txt = qs("#input-text").value.trim();
  const words = txt ? txt.split(/\s+/).length : 0;
  qs("#word-counter").textContent = `${words} palabras`;
}
function renderReport(report) {
  currentReport = report;
  const container = qs("#results-panel");
  container.classList.remove("hidden");
  const stylo = report.engines.rust_stylometry.metrics;
  const ml = report.engines.python_ml;
  const disc = report.engines.discourse_and_lm;
  const foren = report.engines.forensics;
  const code = report.engines.code_analysis;
  const pdfButtonsHtml = report.has_source_pdf && report.history_id ? `
        <button type="button" class="ii-btn filled" id="btn-pdf-markup">Descargar PDF rayado</button>
        <button type="button" class="ii-btn tertiary sm" id="btn-pdf-report">Reporte PDF</button>
      ` : `
        <button type="button" class="ii-btn filled" id="btn-pdf-report">Generar PDF rayado</button>
      `;
  const engineTilesHtml = [
    renderEngineTile(
      "Estilometr\xEDa (Rust)",
      `Burstiness ${stylo.burstiness.toFixed(2)} \xB7 LZW ${stylo.lzw_compression_ratio.toFixed(2)}`,
      report.engines.rust_stylometry.percent
    ),
    renderEngineTile(
      "Ensemble ML (Python)",
      `TF-IDF ${(ml.details.tfidf_model_prob * 100).toFixed(0)}% \xB7 \xC1rboles ${(ml.details.stylometry_tree_prob * 100).toFixed(0)}%`,
      ml.percent
    ),
    renderEngineTile(
      "Discurso y perplejidad",
      `${disc.details.marker_count} marcadores \xB7 Perplejidad ${disc.details.lm_metrics.perplexity_proxy}`,
      disc.percent
    ),
    renderEngineTile(
      "Forense Unicode / Archivo",
      `Homoglifos: ${foren.unicode_counts.homoglyphs} \xB7 Alertas: ${foren.findings.length}`,
      foren.percent
    ),
    code ? renderEngineTile(
      "C\xF3digo fuente (AST)",
      `Comentarios ${(code.comment_ratio * 100).toFixed(0)}% \xB7 ${code.matched_signals.length} se\xF1ales`,
      code.code_ai_score * 100
    ) : ""
  ].join("");
  const heatmapHtml = report.sentences.map((s) => {
    const tag = s.callout_id ? `<sup class="callout-sup">[#${s.callout_id}]</sup>` : "";
    return `<span class="sent-span band-${s.band}" data-sidx="${s.index}" title="${(s.score * 100).toFixed(0)}% IA">${tag}${escapeHtml(s.text)}</span> `;
  }).join("");
  const flaggedParts = report.flagged_parts ?? report.sentences.filter((s) => s.band === "high" || s.band === "medium");
  const flaggedPartsHtml = flaggedParts.length > 0 ? flaggedParts.map((part, i) => {
    const cid = part.callout_id ?? i + 1;
    const pct = (part.percent ?? part.score * 100).toFixed(1);
    const bandLabel = part.band === "high" ? "Alta se\xF1al IA" : "Mixto / revisar";
    const pageChip = part.page ? `<span class="chip">P\xE1g. ${part.page}</span>` : "";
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
                  <blockquote class="part-quote">\u201C${escapeHtml(part.text)}\u201D</blockquote>
                  <div class="part-why">
                    <ul>${reasonsHtml}</ul>
                  </div>
                </div>
              </div>
            `;
  }).join("") : `<p class="muted small">Sin fragmentos individuales por encima del umbral de sospecha (\u2265 52%).</p>`;
  const findingsHtml = foren.findings.length > 0 ? foren.findings.map(
    (f) => `
          <div class="finding-row">
            <span class="badge sev-${f.severity}">${f.severity.toUpperCase()}</span>
            <strong> ${escapeHtml(f.title)}</strong> \u2014 <span class="muted">${escapeHtml(f.detail)}</span>
          </div>
        `
  ).join("") : `<p class="muted small">Sin alertas forenses Unicode ni anomal\xEDas de metadatos.</p>`;
  const markersHtml = disc.details.matched_markers.length > 0 ? disc.details.matched_markers.map(
    (m) => `
          <div class="finding-row">
            <code>${escapeHtml(m.phrase)}</code>
            <span class="chip">${m.count}x</span>
            <span class="muted"> ${escapeHtml(m.reason)}</span>
          </div>
        `
  ).join("") : `<p class="muted small">Sin muletillas discursivas caracter\xEDsticas de IA.</p>`;
  const metricsGrid = [
    ["Palabras", String(stylo.word_count)],
    ["Oraciones", String(stylo.sentence_count)],
    ["Burstiness", stylo.burstiness.toFixed(3)],
    ["Media oraci\xF3n", `${stylo.avg_sentence_length.toFixed(1)} pal.`],
    ["Entrop\xEDa", `${stylo.word_entropy.toFixed(2)} bits`],
    ["Compresi\xF3n LZW", stylo.lzw_compression_ratio.toFixed(3)],
    ["MATTR", stylo.mattr.toFixed(3)],
    ["Hapax ratio", stylo.hapax_ratio.toFixed(3)],
    ["Yule's K", stylo.yules_k.toFixed(1)],
    ["Signos ? / !", stylo.question_exclamation_ratio.toFixed(2)]
  ].map(
    ([k, v]) => `
      <div class="metric-tile">
        <span class="metric-label">${escapeHtml(k)}</span>
        <span class="metric-val">${escapeHtml(v)}</span>
      </div>
    `
  ).join("");
  const noteLine = report.confidence.warnings[0] ?? "";
  const st = report.analysis_stats;
  const statsLine = st && st.windows_evaluated > 0 ? `${st.windows_evaluated} bloque(s) de prosa \xB7 ${st.prose_words_evaluated} palabras evaluadas` + (st.boilerplate_sentences_skipped > 0 ? ` \xB7 ${st.boilerplate_sentences_skipped} l\xEDneas de portada/\xEDndice/referencias omitidas` : "") : "";
  container.innerHTML = `
    <div class="ii-card verdict-card">
      <div>${renderGaugeSvg(report.overall_ai_percent, report.verdict.label)}</div>
      <div class="verdict-copy">
        <div class="footer-left">
          <span class="chip">${escapeHtml(report.filename)}</span>
          <span class="chip">${escapeHtml(report.mode.toUpperCase())} \xB7 ${escapeHtml(report.language.toUpperCase())}</span>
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
          <div class="card-sub">Toca cualquier oraci\xF3n para inspeccionar su puntaje y motivos</div>
        </div>
        <div class="legend">
          <span class="dot medium"></span> Mixto
          <span class="dot high"></span> Se\xF1al IA
        </div>
      </div>
      <div class="heatmap-box" id="heatmap-box">${heatmapHtml}</div>
      <div class="sentence-inspector" id="sentence-inspector">
        Toca una oraci\xF3n resaltada para inspeccionar sus motivos.
      </div>
    </div>

    <div class="ii-card">
      <div>
        <div class="card-title">Qu\xE9 partes se detectaron y por qu\xE9 (${flaggedParts.length})</div>
        <div class="card-sub">Estas etiquetas <code>[#N]</code> coinciden con el PDF rayado/generado</div>
      </div>
      <div class="parts-list" id="flagged-parts-box">${flaggedPartsHtml}</div>
    </div>

    <details class="ii-drawer">
      <summary>Detalles forenses y m\xE9tricas estilom\xE9tricas (Rust Core)</summary>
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
          <div class="micro-label" style="margin-bottom:0.45rem">M\xC9TRICAS ESTILOM\xC9TRICAS</div>
          <div class="metrics-grid">${metricsGrid}</div>
        </div>
      </div>
    </details>
  `;
  qs("#heatmap-box").addEventListener("click", (ev) => {
    const span = ev.target.closest("[data-sidx]");
    if (!span) return;
    const idx = Number(span.dataset.sidx);
    const sent = report.sentences.find((s) => s.index === idx);
    if (!sent) return;
    document.querySelectorAll(".sent-span.selected").forEach((el) => el.classList.remove("selected"));
    span.classList.add("selected");
    qs("#sentence-inspector").innerHTML = `
      <div class="inspector-head">
        <strong>Oraci\xF3n #${sent.index + 1}</strong>
        <span class="badge sev-${sent.band}">${sent.boilerplate ? "Omitido (portada/\xEDndice/refs)" : `${(sent.score * 100).toFixed(1)}% IA`}</span>
        <span class="muted small">${sent.word_count} palabras</span>
      </div>
      <div class="inspector-reasons">
        ${sent.reasons.map((r) => `<span class="chip">${escapeHtml(r)}</span>`).join("")}
      </div>
    `;
  });
  qs("#flagged-parts-box").addEventListener("click", (ev) => {
    const card = ev.target.closest("[data-jump-sidx]");
    if (!card) return;
    const targetSpan = document.querySelector(`#heatmap-box [data-sidx="${card.dataset.jumpSidx}"]`);
    if (targetSpan) {
      targetSpan.click();
      targetSpan.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  });
  const bindPdfBtn = (selector, style, idleLabel) => {
    const btn = document.querySelector(selector);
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
  qs("#btn-export-md").addEventListener("click", () => {
    if (!currentReport) return;
    downloadBlob(currentReport.markdown_report, `reporte_labia_${Date.now()}.md`, "text/markdown");
  });
  qs("#btn-export-json").addEventListener("click", () => {
    if (!currentReport) return;
    downloadBlob(
      JSON.stringify(currentReport, null, 2),
      `reporte_labia_${Date.now()}.json`,
      "application/json"
    );
  });
  void refreshHistoryCount();
}
function downloadBlob(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
function renderCompare(rep) {
  const box = qs("#compare-result");
  box.classList.remove("hidden");
  const color = levelColor(rep.risk_level);
  const rows = rep.deltas.map(
    (d) => `
      <tr>
        <td>${escapeHtml(d.metric)}</td>
        <td class="mono">${d.baseline}</td>
        <td class="mono">${d.submission}</td>
        <td class="mono">${d.delta >= 0 ? "+" : ""}${d.delta}</td>
      </tr>
    `
  ).join("");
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
        <thead><tr><th>M\xE9trica</th><th>Base</th><th>Entrega</th><th>\u0394</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}
async function loadModelInfo() {
  try {
    renderModelInfo(await fetchModelInfo());
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Error cargando m\xE9tricas ML", true);
  }
}
function renderModelInfo(info) {
  const m = info.metrics;
  const cm = m.confusion_matrix;
  qs("#ml-metrics-box").innerHTML = `
    <div class="ii-card">
      <div class="card-head">
        <div>
          <div class="card-title">Validaci\xF3n cruzada (${m.cv_folds}-Fold)</div>
          <div class="card-sub">${escapeHtml(info.architecture)}</div>
        </div>
        <button type="button" class="ii-btn tonal sm" id="btn-retrain-ml">Re-entrenar</button>
      </div>
      <div class="metrics-grid">
        <div class="metric-tile"><span class="metric-label">Muestras</span><span class="metric-val">${m.sample_count}</span></div>
        <div class="metric-tile"><span class="metric-label">Accuracy</span><span class="metric-val">${(m.accuracy * 100).toFixed(1)}%</span></div>
        <div class="metric-tile"><span class="metric-label">Precisi\xF3n</span><span class="metric-val">${(m.precision * 100).toFixed(1)}%</span></div>
        <div class="metric-tile"><span class="metric-label">Recall</span><span class="metric-val">${(m.recall * 100).toFixed(1)}%</span></div>
        <div class="metric-tile"><span class="metric-label">F1-Score</span><span class="metric-val">${(m.f1_score * 100).toFixed(1)}%</span></div>
        <div class="metric-tile"><span class="metric-label">ROC-AUC</span><span class="metric-val">${(m.roc_auc * 100).toFixed(1)}%</span></div>
      </div>
      <div class="two-col">
        <div>
          <div class="micro-label" style="margin-bottom:0.45rem">MATRIZ DE CONFUSI\xD3N</div>
          <div class="cm-grid">
            <div class="cm-cell cm-good"><span class="metric-label">Humanos OK (TN)</span><span class="metric-val">${cm.tn}</span></div>
            <div class="cm-cell cm-bad"><span class="metric-label">Falsos Pos. (FP)</span><span class="metric-val">${cm.fp}</span></div>
            <div class="cm-cell cm-bad"><span class="metric-label">Falsos Neg. (FN)</span><span class="metric-val">${cm.fn}</span></div>
            <div class="cm-cell cm-good"><span class="metric-label">IA OK (TP)</span><span class="metric-val">${cm.tp}</span></div>
          </div>
        </div>
        <div>
          <div class="micro-label" style="margin-bottom:0.45rem">SE\xD1ALES M\xC1S INFLUYENTES</div>
          <div class="feat-list">${renderFeatureBars(info.feature_importances)}</div>
        </div>
      </div>
    </div>
  `;
  qs("#btn-retrain-ml").addEventListener("click", async () => {
    const btn = qs("#btn-retrain-ml");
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
function renderBatch(items) {
  lastBatchResults = items;
  const box = qs("#batch-results");
  box.classList.remove("hidden");
  const rows = items.map((item, i) => {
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
  }).join("");
  box.innerHTML = `
    <div class="ii-card">
      <div class="micro-label">RESULTADOS (${items.length} ARCHIVOS)</div>
      <table class="lab-table">
        <thead><tr><th>Archivo</th><th>Palabras</th><th>IA %</th><th>Veredicto</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
  box.querySelectorAll("[data-batch-idx]").forEach((btn) => {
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
async function loadHistory() {
  const box = qs("#history-list");
  try {
    const data = await fetchHistory();
    const badge = document.querySelector("#nav-hist-count");
    if (badge) badge.textContent = String(data.items.length);
    if (data.items.length === 0) {
      box.innerHTML = `<p class="muted small">Sin an\xE1lisis guardados todav\xEDa.</p>`;
      return;
    }
    const rows = data.items.map((item) => {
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
    }).join("");
    box.innerHTML = `
      <table class="lab-table">
        <thead><tr><th>Fecha</th><th>Documento</th><th>IA %</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    `;
    box.querySelectorAll("[data-hist-id]").forEach((btn) => {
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
async function processUploadedFile(file) {
  const btn = qs("#btn-analyze");
  setLoading(btn, true, "Analizar");
  try {
    const mode = qs("#input-mode").value;
    const rep = await analyzeFile(file, mode);
    qs("#input-filename").value = file.name;
    qs("#active-doc-title").textContent = file.name;
    renderReport(rep);
    showToast(`Listo: ${file.name}`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Error procesando archivo", true);
  } finally {
    setLoading(btn, false, "Analizar");
  }
}
function initDropzone() {
  const dropzone = qs("#dropzone-card");
  const fileInput = qs("#input-file");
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
function bootstrap() {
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
  const textarea = qs("#input-text");
  textarea.addEventListener("input", updateWordCounter);
  qs("#btn-clear-input").addEventListener("click", () => {
    textarea.value = "";
    qs("#input-filename").value = "Entrada directa";
    qs("#active-doc-title").textContent = "Entrada directa";
    qs("#results-panel").classList.add("hidden");
    updateWordCounter();
    showToast("Entrada limpiada.");
  });
  qs("#btn-analyze").addEventListener("click", async () => {
    const text = textarea.value.trim();
    if (text.length < 10) {
      showToast("Pega al menos 10 caracteres o elige una prueba r\xE1pida.", true);
      return;
    }
    const btn = qs("#btn-analyze");
    setLoading(btn, true, "Analizar");
    try {
      const mode = qs("#input-mode").value;
      const fname = qs("#input-filename").value.trim() || "Entrada directa";
      const rep = await analyzeText(text, mode, fname);
      renderReport(rep);
      showToast(`An\xE1lisis listo: ${rep.overall_ai_percent}% IA`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Error analizando texto", true);
    } finally {
      setLoading(btn, false, "Analizar");
    }
  });
  qs("#btn-compare").addEventListener("click", async () => {
    const base = qs("#compare-baseline").value.trim();
    const sub = qs("#compare-submission").value.trim();
    if (base.length < 20 || sub.length < 20) {
      showToast("Ingresa al menos 20 caracteres en ambos textos.", true);
      return;
    }
    const btn = qs("#btn-compare");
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
  qs("#btn-compare-sample").addEventListener("click", () => {
    qs("#compare-baseline").value = SAMPLE_CASES[0].text;
    qs("#compare-submission").value = SAMPLE_CASES[1].text;
    showToast("Ejemplo cargado.");
  });
  qs("#btn-batch-run").addEventListener("click", async () => {
    const files = qs("#batch-files").files;
    if (!files || files.length === 0) {
      showToast("Selecciona uno o m\xE1s archivos.", true);
      return;
    }
    const btn = qs("#btn-batch-run");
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
  qs("#btn-add-sample").addEventListener("click", async () => {
    const txt = qs("#ml-sample-text").value.trim();
    const label = Number(qs("#ml-sample-label").value);
    const lang = qs("#ml-sample-lang").value;
    if (txt.length < 30) {
      showToast("La muestra requiere al menos 30 caracteres.", true);
      return;
    }
    const btn = qs("#btn-add-sample");
    setLoading(btn, true, "Guardar y re-entrenar");
    try {
      const res = await addTrainingSample(txt, label, lang, "custom_lab");
      renderModelInfo(res.model);
      qs("#ml-sample-text").value = "";
      showToast("Muestra guardada y modelo re-entrenado.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Error guardando muestra", true);
    } finally {
      setLoading(btn, false, "Guardar y re-entrenar");
    }
  });
  qs("#btn-clear-history").addEventListener("click", async () => {
    await clearHistory();
    await loadHistory();
    showToast("Historial limpiado.");
  });
}
document.addEventListener("DOMContentLoaded", bootstrap);
//# sourceMappingURL=app.js.map
