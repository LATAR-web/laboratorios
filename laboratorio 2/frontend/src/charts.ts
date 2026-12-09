/** Theme-aware Canvas acoustic charts for VoxFemina Lab (Laboratorio 2). */

import type { AcousticReport } from "./types";

function cssVar(name: string, fallback: string): string {
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

function setupCanvas(canvas: HTMLCanvasElement): {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
} | null {
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(240, Math.round(rect.width || 500));
  const h = Math.max(120, Math.round(rect.height || 180));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

/** Draws Before vs After F0 Pitch Contour with highlighted Female Target Band (185–255 Hz). */
export function drawPitchContourChart(
  canvas: HTMLCanvasElement,
  before: AcousticReport,
  after: AcousticReport
): void {
  const setup = setupCanvas(canvas);
  if (!setup) return;
  const { ctx, w, h } = setup;

  const primary = cssVar("--ii-primary", "#c25478");
  const muted = cssVar("--ii-outline", "#888");
  const gridCol = cssVar("--ii-outline-variant", "rgba(128,128,128,0.22)");
  const textCol = cssVar("--ii-on-surface-variant", "#666");

  const pad = { top: 18, right: 16, bottom: 26, left: 46 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const minHz = 70;
  const maxHz = 340;
  const yOf = (hz: number): number =>
    pad.top + plotH * (1 - Math.max(0, Math.min(1, (hz - minHz) / (maxHz - minHz))));

  // Highlight canonical Female F0 zone (185..255 Hz)
  const yFemTop = yOf(255);
  const yFemBot = yOf(185);
  ctx.fillStyle = "rgba(194, 84, 120, 0.14)";
  ctx.fillRect(pad.left, yFemTop, plotW, yFemBot - yFemTop);

  ctx.fillStyle = primary;
  ctx.font = "600 10px 'Geist Mono', monospace";
  ctx.fillText("Zona Femenina (185–255 Hz)", pad.left + 8, yFemTop + 12);

  // Horizontal grid lines
  ctx.strokeStyle = gridCol;
  ctx.lineWidth = 1;
  ctx.font = "10px 'Geist Mono', monospace";
  ctx.fillStyle = textCol;
  for (const hz of [100, 150, 185, 220, 255, 300]) {
    const y = yOf(hz);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.stroke();
    ctx.fillText(`${hz}Hz`, 4, y + 3);
  }

  const plotLine = (pts: number[], color: string, dashed: boolean, width: number): void => {
    if (!pts.length) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dashed) ctx.setLineDash([5, 4]);
    ctx.beginPath();
    let started = false;
    pts.forEach((hz, i) => {
      if (hz <= 1) {
        started = false;
        return;
      }
      const x = pad.left + (i / Math.max(1, pts.length - 1)) * plotW;
      const y = yOf(hz);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
    ctx.restore();
  };

  plotLine(before.pitch_contour, muted, true, 1.8);
  plotLine(after.pitch_contour, primary, false, 2.5);

  // Legend
  ctx.font = "11px 'Rubik', sans-serif";
  ctx.fillStyle = muted;
  ctx.fillText("--- Original", w - 165, 13);
  ctx.fillStyle = primary;
  ctx.fillText("━━ Modulada", w - 88, 13);
}

/** Draws Before vs After Log-Frequency Spectrum Overlay (60 Hz .. 8 kHz). */
export function drawSpectrumOverlay(
  canvas: HTMLCanvasElement,
  before: AcousticReport,
  after: AcousticReport
): void {
  const setup = setupCanvas(canvas);
  if (!setup) return;
  const { ctx, w, h } = setup;

  const primary = cssVar("--ii-primary", "#c25478");
  const muted = cssVar("--ii-outline", "#888");
  const gridCol = cssVar("--ii-outline-variant", "rgba(128,128,128,0.22)");
  const textCol = cssVar("--ii-on-surface-variant", "#666");

  const pad = { top: 18, right: 16, bottom: 26, left: 42 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const yOf = (db: number): number =>
    pad.top + plotH * (1 - Math.max(0, Math.min(1, (db + 72) / 72)));

  // Grid
  ctx.strokeStyle = gridCol;
  ctx.lineWidth = 1;
  ctx.font = "10px 'Geist Mono', monospace";
  ctx.fillStyle = textCol;
  for (const db of [0, -24, -48, -72]) {
    const y = yOf(db);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.stroke();
    ctx.fillText(`${db}dB`, 4, y + 3);
  }

  const drawCurve = (vals: number[], stroke: string, fill: string, width: number): void => {
    if (!vals.length) return;
    ctx.beginPath();
    vals.forEach((db, i) => {
      const x = pad.left + (i / Math.max(1, vals.length - 1)) * plotW;
      const y = yOf(db);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();

    ctx.lineTo(pad.left + plotW, pad.top + plotH);
    ctx.lineTo(pad.left, pad.top + plotH);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };

  drawCurve(before.spectrum_db, muted, "rgba(130,130,130,0.10)", 1.6);
  drawCurve(after.spectrum_db, primary, "rgba(194,84,120,0.16)", 2.2);

  // X-axis frequency ticks
  const freqs = after.spectrum_freqs_hz;
  if (freqs.length >= 64) {
    ctx.fillStyle = textCol;
    for (const idx of [0, 14, 28, 42, 54, 63]) {
      const f = freqs[idx];
      const x = pad.left + (idx / (freqs.length - 1)) * plotW;
      const lbl = f >= 1000 ? `${(f / 1000).toFixed(1)}k` : `${Math.round(f)}`;
      ctx.fillText(lbl, Math.min(w - 28, x - 10), h - 7);
    }
  }
}

/** Draws F1 x F2 Vocal Tract Formant Space showing the shift toward feminine resonance. */
export function drawFormantSpaceChart(
  canvas: HTMLCanvasElement,
  before: AcousticReport,
  after: AcousticReport
): void {
  const setup = setupCanvas(canvas);
  if (!setup) return;
  const { ctx, w, h } = setup;

  const primary = cssVar("--ii-primary", "#c25478");
  const muted = cssVar("--ii-outline", "#888");
  const gridCol = cssVar("--ii-outline-variant", "rgba(128,128,128,0.22)");
  const textCol = cssVar("--ii-on-surface-variant", "#666");

  const pad = { top: 20, right: 20, bottom: 28, left: 48 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const xOf = (f2: number): number =>
    pad.left + Math.max(0, Math.min(1, (f2 - 800) / 1900)) * plotW;
  const yOf = (f1: number): number =>
    pad.top + (1 - Math.max(0, Math.min(1, (f1 - 250) / 700))) * plotH;

  // Grid
  ctx.strokeStyle = gridCol;
  ctx.lineWidth = 1;
  ctx.font = "10px 'Geist Mono', monospace";
  ctx.fillStyle = textCol;

  for (const f1 of [350, 550, 750]) {
    const y = yOf(f1);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.stroke();
    ctx.fillText(`F1 ${f1}`, 2, y + 3);
  }
  for (const f2 of [1000, 1500, 2000, 2500]) {
    const x = xOf(f2);
    ctx.beginPath();
    ctx.moveTo(x, pad.top);
    ctx.lineTo(x, h - pad.bottom);
    ctx.stroke();
    ctx.fillText(`${f2}`, x - 12, h - 8);
  }

  // Reference zones (approximate male vs female centroid ellipses)
  ctx.fillStyle = "rgba(100, 130, 180, 0.14)";
  ctx.beginPath();
  ctx.ellipse(xOf(1450), yOf(500), plotW * 0.16, plotH * 0.22, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = muted;
  ctx.fillText("Tracto Masculino", xOf(1450) - 42, yOf(500) + 4);

  ctx.fillStyle = "rgba(194, 84, 120, 0.16)";
  ctx.beginPath();
  ctx.ellipse(xOf(1780), yOf(615), plotW * 0.18, plotH * 0.24, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = primary;
  ctx.fillText("Tracto Femenino", xOf(1780) - 40, yOf(615) - 6);

  // Vector arrow from Before -> After
  const bx = xOf(before.f2_hz || 1300);
  const by = yOf(before.f1_hz || 480);
  const ax = xOf(after.f2_hz || 1650);
  const ay = yOf(after.f1_hz || 580);

  ctx.strokeStyle = primary;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(ax, ay);
  ctx.stroke();

  // Points
  ctx.fillStyle = muted;
  ctx.beginPath();
  ctx.arc(bx, by, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillText("Antes", bx + 9, by + 3);

  ctx.fillStyle = primary;
  ctx.beginPath();
  ctx.arc(ax, ay, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillText("Después", ax + 10, ay + 3);
}

/** Draws a live oscilloscope waveform inside the real-time browser monitor. */
export function drawLiveOscilloscope(canvas: HTMLCanvasElement, samples: Float32Array): void {
  const setup = setupCanvas(canvas);
  if (!setup) return;
  const { ctx, w, h } = setup;

  const primary = cssVar("--ii-primary", "#c25478");
  const gridCol = cssVar("--ii-outline-variant", "rgba(128,128,128,0.22)");

  // Center line
  ctx.strokeStyle = gridCol;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  if (!samples.length) return;
  ctx.strokeStyle = primary;
  ctx.lineWidth = 2;
  ctx.beginPath();
  const step = Math.max(1, Math.floor(samples.length / w));
  let x = 0;
  for (let i = 0; i < samples.length && x < w; i += step, x += 1) {
    const y = h / 2 - samples[i] * (h * 0.44);
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}
