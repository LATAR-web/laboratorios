/**
 * iNiR Shell Material (ii) Theme Engine for LabIA (Laboratorio 1).
 * - Automatically syncs with the user's live iNiR Shell Material 3 palette (/api/inir-theme)
 * - Supports switching to any Material preset or custom seed color + Light/Dark mode
 * - Maps directly to iNiR's Appearance.qml layer hierarchy (colLayer0..colLayer3 + m3 roles)
 */

export interface MaterialPreset {
  id: string;
  name: string;
  seed: string;
}

export const II_PRESETS: MaterialPreset[] = [
  { id: "terracotta", name: "Terracota", seed: "#d36322" },
  { id: "sage", name: "Salvia", seed: "#4f7a62" },
  { id: "pixel-blue", name: "Pixel Azul", seed: "#3b78e7" },
  { id: "lavender", name: "Lavanda", seed: "#7c5fd6" },
  { id: "honey", name: "Ámbar", seed: "#c28229" },
  { id: "rose", name: "Rosa", seed: "#c25478" },
];

export type ColorMode = "light" | "dark";
export type ThemeSource = "inir" | "custom";

export interface IIThemeState {
  source: ThemeSource;
  seed: string;
  mode: ColorMode;
}

interface InirThemeResponse {
  available: boolean;
  mode?: ColorMode;
  seed_color?: string;
  colors?: Record<string, string>;
}

const STORAGE_KEY = "voxfemina_inir_material_theme_v1";
let cachedInir: InirThemeResponse | null = null;

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean.split("").map((c) => c + c).join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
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

function hsl(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(100, Math.round(s)));
  const lig = Math.max(0, Math.min(100, Math.round(l)));
  return `hsl(${hue} ${sat}% ${lig}%)`;
}

function hsla(h: number, s: number, l: number, a: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(100, Math.round(s)));
  const lig = Math.max(0, Math.min(100, Math.round(l)));
  return `hsl(${hue} ${sat}% ${lig}% / ${a})`;
}

export function loadThemeState(): IIThemeState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<IIThemeState>;
      const source: ThemeSource = p.source === "custom" ? "custom" : "inir";
      const seed =
        typeof p.seed === "string" && /^#[0-9a-fA-F]{6}$/.test(p.seed)
          ? p.seed
          : II_PRESETS[0].seed;
      const mode: ColorMode = p.mode === "dark" ? "dark" : "light";
      return { source, seed, mode };
    }
  } catch {
    // ignore
  }
  return { source: "inir", seed: II_PRESETS[0].seed, mode: "light" };
}

export function saveThemeState(state: IIThemeState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

function applyRawTokens(tokens: Record<string, string>, mode: ColorMode): void {
  const root = document.documentElement;
  root.dataset.theme = mode;
  for (const [k, v] of Object.entries(tokens)) {
    root.style.setProperty(k, v);
  }
}

export function applyGeneratedMaterial(seed: string, mode: ColorMode): void {
  const { h, s } = hexToHsl(seed);
  const pSat = Math.max(40, Math.min(78, s));
  const sHue = (h + 18) % 360;
  const sSat = Math.max(22, Math.min(48, pSat * 0.58));
  const tHue = (h + 52) % 360;
  const tSat = Math.max(32, Math.min(62, pSat * 0.72));
  const nSat = Math.max(10, Math.min(26, s * 0.34));

  const tokens: Record<string, string> =
    mode === "light"
      ? {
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
          "--sem-high-bg": "#f9d6d0",
        }
      : {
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
          "--sem-high-bg": "rgba(244, 138, 128, 0.2)",
        };

  applyRawTokens(tokens, mode);
}

function applyInirColorsJson(data: InirThemeResponse): boolean {
  if (!data.available || !data.colors) return false;
  const c = data.colors;
  const mode: ColorMode = data.mode === "dark" ? "dark" : "light";
  const tokens: Record<string, string> = {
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
    "--sem-high-bg": mode === "light" ? "rgba(239, 68, 68, 0.22)" : "rgba(248, 113, 113, 0.24)",
  };
  applyRawTokens(tokens, mode);
  return true;
}

export function presetSwatchGradient(seed: string): string {
  const { h, s } = hexToHsl(seed);
  const c1 = hsl(h, Math.max(40, s), 50);
  const c2 = hsl((h + 18) % 360, Math.max(28, s * 0.6), 84);
  const c3 = hsl((h + 52) % 360, Math.max(36, s * 0.72), 36);
  return `conic-gradient(${c1} 0deg 180deg, ${c3} 180deg 270deg, ${c2} 270deg 360deg)`;
}

export function initMaterialRipples(): void {
  document.addEventListener("pointerdown", (ev) => {
    const target = (ev.target as HTMLElement).closest<HTMLElement>(
      ".ii-btn, .ii-nav-item, .ii-chip, .ii-seg-btn, .ii-icon-btn, .ii-swatch"
    );
    if (!target || target.hasAttribute("disabled")) return;
    const rect = target.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2.0;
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

export async function initThemeControls(onThemeChange?: () => void): Promise<void> {
  let state = loadThemeState();

  // Fetch live iNiR Shell wallpaper palette
  try {
    const res = await fetch("/api/inir-theme");
    if (res.ok) {
      cachedInir = (await res.json()) as InirThemeResponse;
    }
  } catch {
    cachedInir = { available: false };
  }

  const popup = document.querySelector<HTMLDivElement>("#theme-popup");
  const openBtn = document.querySelector<HTMLButtonElement>("#btn-open-theme");
  const modeBtn = document.querySelector<HTMLButtonElement>("#btn-toggle-mode");
  const syncBtn = document.querySelector<HTMLButtonElement>("#btn-sync-inir");
  const statusTag = document.querySelector<HTMLSpanElement>("#theme-source-tag");
  const customInput = document.querySelector<HTMLInputElement>("#custom-color-seed");
  const customHex = document.querySelector<HTMLSpanElement>("#custom-hex-label");
  const swatches = document.querySelector<HTMLDivElement>("#theme-swatches");
  const segLight = document.querySelector<HTMLButtonElement>("#seg-light");
  const segDark = document.querySelector<HTMLButtonElement>("#seg-dark");

  const applyCurrent = (): void => {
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

  const syncUi = (): void => {
    if (customInput) customInput.value = state.seed;
    if (customHex) customHex.textContent = state.seed.toUpperCase();
    segLight?.classList.toggle("active", state.mode === "light");
    segDark?.classList.toggle("active", state.mode === "dark");
    syncBtn?.classList.toggle("active", state.source === "inir" && Boolean(cachedInir?.available));
    if (statusTag) {
      statusTag.textContent =
        state.source === "inir" && cachedInir?.available ? "Tema iNiR activo" : "Material personalizado";
    }
    swatches?.querySelectorAll<HTMLButtonElement>("[data-seed]").forEach((b) => {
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
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-seed]");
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
      if (res.ok) cachedInir = (await res.json()) as InirThemeResponse;
    } catch {
      // ignore
    }
    if (cachedInir?.available) {
      state = { ...state, source: "inir" };
      saveThemeState(state);
      applyCurrent();
    }
  });

  const switchMode = (mode: ColorMode): void => {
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
    const t = e.target as HTMLElement;
    if (!t.closest("#theme-popup") && !t.closest("#btn-open-theme")) {
      popup.classList.remove("open");
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") popup?.classList.remove("open");
  });

  applyCurrent();
}
