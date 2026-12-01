import type { QuotaWindow } from "./openai";

const WINDOWS = [
  ["rolling", "5h", 5 * 60 * 60],
  ["weekly", "7d", 7 * 24 * 60 * 60],
  // shortcut: monthly pace assumes 30 days; use the exact cycle length if the API exposes it.
  ["monthly", "mo", 30 * 24 * 60 * 60],
] as const;

export function parseOpenCodeUsageWindows(
  data: unknown,
  now = Date.now(),
): QuotaWindow[] {
  if (!data || typeof data !== "object") return [];
  const go = (data as { go?: unknown }).go;
  if (!go || typeof go !== "object") return [];

  return WINDOWS.flatMap(([key, label, limitWindowSeconds]) => {
    const meter = (go as Record<string, unknown>)[key];
    if (!meter || typeof meter !== "object") return [];

    const { percent, resetsAt } = meter as {
      percent?: unknown;
      resetsAt?: unknown;
    };
    if (typeof percent !== "number" || !Number.isFinite(percent)) return [];

    return [
      {
        label,
        usedPercent: percent,
        limitWindowSeconds,
        resetAfterSeconds:
          typeof resetsAt === "number" && Number.isFinite(resetsAt)
            ? Math.max(0, (resetsAt - now) / 1000)
            : 0,
      },
    ];
  });
}
