import assert from "node:assert/strict";
import { test } from "node:test";

import {
  clampPercent,
  formatWindowLabel,
  remainingPercent,
  withPaceMarker,
} from "../lib/quota-visuals.ts";
import { parseCodexWindow } from "../lib/codex-app-server.ts";
import { parseOpenCodeUsageWindows } from "../lib/opencode-usage.ts";
import { quotaProviderForModel } from "../lib/quota-provider.ts";

test("clamps quota percentages to the bar range", () => {
  assert.equal(clampPercent(-5), 0);
  assert.equal(clampPercent(42.5), 42.5);
  assert.equal(clampPercent(120), 100);
  assert.equal(clampPercent(Number.NaN), 0);
});

test("shows the percentage of quota remaining", () => {
  assert.equal(remainingPercent(49), 51);
  assert.equal(remainingPercent(-5), 100);
  assert.equal(remainingPercent(120), 0);
});

test("marks the expected remaining-quota pace on the bar", () => {
  assert.equal(withPaceMarker("████░░░░", 50), "████│░░░");
  assert.equal(withPaceMarker("░░░░", 100), "░░░│");
});

test("labels five-hour and seven-day quota windows", () => {
  assert.equal(formatWindowLabel(5 * 60 * 60), "5h");
  assert.equal(formatWindowLabel(7 * 24 * 60 * 60), "7d");
  assert.equal(formatWindowLabel(0), "quota");
});

test("uses quota only for OpenAI and OpenCode providers", () => {
  assert.equal(quotaProviderForModel("openai"), "openai");
  assert.equal(quotaProviderForModel("opencode"), "opencode");
  assert.equal(quotaProviderForModel("opencode-go"), "opencode");
  assert.equal(quotaProviderForModel("deepseek"), undefined);
  assert.equal(quotaProviderForModel("anthropic"), undefined);
  assert.equal(quotaProviderForModel(undefined), undefined);
});

test("maps OpenCode Go meters to sidebar quota windows", () => {
  assert.deepEqual(
    parseOpenCodeUsageWindows(
      {
        go: {
          rolling: { percent: 25, resetsAt: 4600_000 },
          weekly: { percent: 50, resetsAt: 10_000_000 },
          monthly: { percent: 75, resetsAt: 20_000_000 },
        },
      },
      1_000_000,
    ),
    [
      {
        label: "5h",
        usedPercent: 25,
        limitWindowSeconds: 18000,
        resetAfterSeconds: 3600,
      },
      {
        label: "7d",
        usedPercent: 50,
        limitWindowSeconds: 604800,
        resetAfterSeconds: 9000,
      },
      {
        label: "mo",
        usedPercent: 75,
        limitWindowSeconds: 2592000,
        resetAfterSeconds: 19000,
      },
    ],
  );
});

test("ignores invalid OpenCode meters and clamps expired resets", () => {
  assert.deepEqual(
    parseOpenCodeUsageWindows({
      go: {
        rolling: { percent: 12, resetsAt: 0 },
        weekly: { percent: "bad", resetsAt: 1000 },
        monthly: { percent: Number.NaN, resetsAt: 1000 },
      },
    }),
    [
      {
        label: "5h",
        usedPercent: 12,
        limitWindowSeconds: 18000,
        resetAfterSeconds: 0,
      },
    ],
  );
});

test("maps Codex app-server windows into sidebar quota windows", () => {
  assert.deepEqual(
    parseCodexWindow(
      { usedPercent: 25, windowDurationMins: 300, resetsAt: 4600 },
      1000,
    ),
    {
      usedPercent: 25,
      limitWindowSeconds: 18000,
      resetAfterSeconds: 3600,
    },
  );
  assert.equal(
    parseCodexWindow(
      { usedPercent: 25, windowDurationMins: 300, resetsAt: 900 },
      1000,
    )?.resetAfterSeconds,
    0,
  );
  assert.equal(
    parseCodexWindow(
      { usedPercent: null, windowDurationMins: 300, resetsAt: 4600 },
      1000,
    ),
    undefined,
  );
});
