/** Pure SVG iNiR Material (ii) visualizations for LabIA. */

export function levelColor(level: "low" | "medium" | "high" | string): string {
  if (level === "high") return "var(--sem-high)";
  if (level === "medium") return "var(--sem-med)";
  return "var(--sem-low)";
}

export function scoreToLevel(percent: number): "low" | "medium" | "high" {
  if (percent >= 65) return "high";
  if (percent >= 30) return "medium";
  return "low";
}

export function renderGaugeSvg(percent: number, label: string): string {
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

export function renderEngineTile(title: string, subtitle: string, percent: number): string {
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

export function renderFeatureBars(
  items: Array<{ feature: string; importance: number }>
): string {
  const maxVal = Math.max(...items.map((i) => i.importance), 0.001);
  return items
    .map((item) => {
      const width = (item.importance / maxVal) * 100;
      return `
        <div class="feat-row">
          <span class="feat-name">${escapeHtml(item.feature)}</span>
          <div class="feat-track">
            <div class="feat-fill" style="width:${width.toFixed(1)}%"></div>
          </div>
          <span class="feat-val">${(item.importance * 100).toFixed(1)}%</span>
        </div>
      `;
    })
    .join("");
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
