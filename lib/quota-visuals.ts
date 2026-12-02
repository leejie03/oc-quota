export function clampPercent(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
}

export function remainingPercent(usedPercent: number): number {
  return 100 - clampPercent(usedPercent);
}

export function withPaceMarker(bar: string, pacePercent: number): string {
  if (!bar.length) return bar;
  const markerIndex = Math.round(
    (clampPercent(pacePercent) / 100) * (bar.length - 1),
  );
  // Omit the marker at the last cell: it overflows the terminal edge.
  if (markerIndex >= bar.length - 1) return bar;
  return `${bar.slice(0, markerIndex)}│${bar.slice(markerIndex + 1)}`;
}

export function formatWindowLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "quota";
  const days = Math.round(seconds / 86400);
  return days >= 1 ? `${days}d` : `${Math.round(seconds / 3600)}h`;
}
