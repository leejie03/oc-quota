import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { createInterface } from "node:readline";

import type { QuotaWindow } from "./openai";

const REQUEST_TIMEOUT_MS = 20_000;

interface RateLimitWindow {
  usedPercent?: unknown;
  windowDurationMins?: unknown;
  resetsAt?: unknown;
}

interface AppServerMessage {
  id?: number;
  method?: string;
  result?: {
    rateLimits?: {
      primary?: RateLimitWindow | null;
      secondary?: RateLimitWindow | null;
    } | null;
  };
  error?: { message?: string };
}

export function parseCodexWindow(
  value: RateLimitWindow | null | undefined,
  nowSeconds = Date.now() / 1000,
): QuotaWindow | undefined {
  if (
    typeof value?.usedPercent !== "number" ||
    !Number.isFinite(value.usedPercent) ||
    typeof value.windowDurationMins !== "number" ||
    !Number.isFinite(value.windowDurationMins) ||
    value.windowDurationMins <= 0
  ) {
    return undefined;
  }

  return {
    usedPercent: value.usedPercent,
    limitWindowSeconds: value.windowDurationMins * 60,
    resetAfterSeconds:
      typeof value.resetsAt === "number" && Number.isFinite(value.resetsAt)
        ? Math.max(0, value.resetsAt - nowSeconds)
        : 0,
  };
}

export function queryCodexAppServerUsage(): Promise<QuotaWindow[]> {
  const child = spawn(
    process.env.CODEX_CLI_PATH ?? "codex",
    ["-s", "read-only", "-a", "never", "app-server"],
    {
      cwd: homedir(),
      stdio: ["pipe", "pipe", "ignore"],
    },
  );

  return new Promise((resolve, reject) => {
    const reader = createInterface({ input: child.stdout });
    let settled = false;
    let rateLimitsRequested = false;
    const timeout = setTimeout(
      () => finish(new Error("Codex app-server timed out")),
      REQUEST_TIMEOUT_MS,
    );

    function finish(
      error?: Error,
      windows: QuotaWindow[] = [],
    ): void {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reader.close();
      child.stdin.end();
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
      }
      if (error) reject(error);
      else resolve(windows);
    }

    function send(message: unknown): void {
      if (settled) return;
      try {
        child.stdin.write(`${JSON.stringify(message)}\n`);
      } catch (err) {
        finish(err instanceof Error ? err : new Error(String(err)));
      }
    }

    child.once("error", (err) => finish(err));
    child.once("exit", (code, signal) => {
      if (!settled) {
        finish(
          new Error(
            `Codex app-server exited (${code ?? signal ?? "unknown"})`,
          ),
        );
      }
    });
    child.stdin.on("error", (err) => {
      if (!settled) finish(err);
    });

    reader.on("line", (line) => {
      let message: AppServerMessage;
      try {
        message = JSON.parse(line) as AppServerMessage;
      } catch {
        finish(new Error("Codex app-server returned invalid JSON"));
        return;
      }

      if (message.id === 0) {
        if (message.error) {
          finish(
            new Error(
              message.error.message ?? "Codex app-server initialization failed",
            ),
          );
          return;
        }
        if (!rateLimitsRequested) {
          rateLimitsRequested = true;
          send({ method: "initialized", params: {} });
          send({ method: "account/rateLimits/read", id: 1, params: {} });
        }
        return;
      }

      if (message.id === 1) {
        if (message.error) {
          finish(
            new Error(
              message.error.message ?? "Codex rate-limit query failed",
            ),
          );
          return;
        }

        const limits = message.result?.rateLimits;
        const windows = [
          parseCodexWindow(limits?.primary),
          parseCodexWindow(limits?.secondary),
        ].filter((window): window is QuotaWindow => window !== undefined);
        finish(undefined, windows);
        return;
      }

      if (message.method && message.id !== undefined) {
        send({
          id: message.id,
          error: { code: -32601, message: "Unsupported app-server request" },
        });
      }
    });

    send({
      method: "initialize",
      id: 0,
      params: {
        clientInfo: {
          name: "opencode_mystatus",
          title: "OpenCode Mystatus",
          version: "1.2.4",
        },
      },
    });
  });
}
