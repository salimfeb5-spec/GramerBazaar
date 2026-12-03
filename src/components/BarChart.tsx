import { getT } from "@/lib/i18n/server";
/**
 * Small server-rendered single-series bar chart (one measure per chart, one hue, no dual axis).
 * Hover: native SVG <title> tooltip per bar. The same numbers are listed in a table beside it.
 */
type Point = { label: string; value: number };

export async function BarChart({ title, points, format = (value: number) => String(value), color = "#2a78d6" }: { title: string; points: Point[]; format?: (value: number) => string; color?: string }) {
  const t = await getT();
  const width = 640;
  const height = 180;
  const padding = { top: 12, right: 8, bottom: 26, left: 40 };
  const max = Math.max(1, ...points.map((point) => point.value));
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const slot = plotWidth / Math.max(points.length, 1);
  const barWidth = Math.max(2, Math.min(28, slot - 2));
  const labelEvery = Math.ceil(points.length / 10);
  const ticks = [0, max / 2, max];
  const total = points.reduce((sum, point) => sum + point.value, 0);
  return <figure className="portal-card" style={{ margin: 0 }}>
    <figcaption style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><strong>{t(title)}</strong><span style={{ color: "#5d6a62" }}>{t("Total")}{" "}{format(total)}</span></figcaption>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${title}: ${points.map((point) => `${point.label} ${format(point.value)}`).join(", ")}`} style={{ width: "100%", height: "auto", display: "block" }}>
      {ticks.map((tick) => {
        const y = padding.top + plotHeight - (tick / max) * plotHeight;
        return <g key={tick}>
          <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="currentColor" strokeOpacity={0.12} strokeWidth={1} />
          <text x={padding.left - 6} y={y + 4} textAnchor="end" fontSize={10} fill="currentColor" fillOpacity={0.6}>{format(Math.round(tick))}</text>
        </g>;
      })}
      {points.map((point, index) => {
        const barHeight = (point.value / max) * plotHeight;
        const x = padding.left + index * slot + (slot - barWidth) / 2;
        const y = padding.top + plotHeight - barHeight;
        return <g key={`${point.label}-${index}`}>
          <rect x={padding.left + index * slot} y={padding.top} width={slot} height={plotHeight} fill="transparent"><title>{`${point.label}: ${format(point.value)}`}</title></rect>
          {point.value > 0 && <g pointerEvents="none" fill={color}>
            <rect x={x} y={y} width={barWidth} height={barHeight} rx={Math.min(4, barWidth / 2, barHeight)} />
            {barHeight > 4 && <rect x={x} y={y + barHeight / 2} width={barWidth} height={barHeight / 2} />}
          </g>}
          {index % labelEvery === 0 && <text x={padding.left + index * slot + slot / 2} y={height - 8} textAnchor="middle" fontSize={10} fill="currentColor" fillOpacity={0.6}>{point.label}</text>}
        </g>;
      })}
    </svg>
  </figure>;
}
