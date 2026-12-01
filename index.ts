import { Plugin } from "@opencode/plugin";
import { readFile } from "fs/promises";
import { homedir } from "os";
import { join } from "path";

import { t } from "./lib/i18n";
import { type AuthData, type QueryResult } from "./lib/types";
import {
  queryOpenAIUsage,
  queryOpenAIUsageWindows,
  type OpenAIAuthData,
  type QuotaWindow,
} from "./lib/openai";
import { queryCodexAppServerUsage } from "./lib/codex-app-server";
import { createProgressBar, formatDuration } from "./lib/utils";
import { clampPercent, formatWindowLabel } from "./lib/quota-visuals";
import { queryZaiUsage, queryZhipuUsage } from "./lib/zhipu";
import { queryGoogleUsage } from "./lib/google";
import { queryCopilotUsage } from "./lib/copilot";
import { MystatusRpc } from "./rpc";

export default Plugin.define({
  id: "opencode-mystatus",
  async setup(ctx) {
    const authPath = join(homedir(), ".local/share/opencode/auth.json");

    async function readLegacyAuthData(): Promise<AuthData> {
      try {
        const content = await readFile(authPath, "utf-8");
        return JSON.parse(content) as AuthData;
      } catch (err) {
        if (
          err instanceof Error &&
          "code" in err &&
          err.code === "ENOENT"
        ) {
          return {};
        }
        throw err;
      }
    }

    async function openAIAuth(
      legacyAuthData?: AuthData,
    ): Promise<OpenAIAuthData | undefined> {
      const active = await ctx.integration.connection.active("openai");
      const activeAuth = await resolveOpenAIConnection(active);
      if (activeAuth && isLegacyCodexMethod(activeAuth.methodID)) {
        return activeAuth;
      }

      const integration = await ctx.integration.get({
        integrationID: "openai",
      });
      for (const connection of integration.data.connections) {
        if (
          connection.type !== "credential" ||
          connection.id === (active?.type === "credential" ? active.id : undefined)
        ) {
          continue;
        }

        const auth = await resolveOpenAIConnection(connection);
        if (auth && isLegacyCodexMethod(auth.methodID)) return auth;
      }

      return (
        activeAuth ??
        (legacyAuthData ?? (await readLegacyAuthData())).openai
      );
    }

    async function resolveOpenAIConnection(
      connection:
        | Awaited<ReturnType<typeof ctx.integration.connection.active>>
        | undefined,
    ): Promise<OpenAIAuthData | undefined> {
      if (!connection || connection.type !== "credential") return undefined;
      const credential = await ctx.integration.connection.resolve(connection);
      if (credential?.type !== "oauth") return undefined;
      const accountId = credential.metadata?.chatgpt_account_id;
      return {
        type: credential.type,
        methodID: credential.methodID,
        access: credential.access,
        refresh: credential.refresh,
        expires: credential.expires,
        accountId: typeof accountId === "string" ? accountId : undefined,
      };
    }

    async function codexQuota() {
      try {
        const windows = await queryCodexAppServerUsage();
        return {
          status: windows.length ? "ready" : "no-account",
          windows,
        };
      } catch (err) {
        if (isMissingCodexCli(err)) {
          return { status: "cli-unavailable", windows: [] };
        }
        if (isAuthFailure(err)) {
          return { status: "unsupported-auth", windows: [] };
        }
        throw err;
      }
    }

    async function openAIQuota(legacyAuthData?: AuthData) {
      const auth = await openAIAuth(legacyAuthData);
      if (auth?.methodID === "chatgpt-token-sharing") {
        return codexQuota();
      }

      try {
        const windows = await queryOpenAIUsageWindows(auth);
        if (windows?.length) return { status: "ready", windows };
      } catch (err) {
        if (!isAuthFailure(err)) throw err;
      }

      return codexQuota();
    }

    await ctx.rpc.register(MystatusRpc, {
      openaiUsage: async () => openAIQuota(),
    });

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "mystatus",
        description:
          "Query account quota usage for all configured AI platforms. Returns remaining quota percentages, usage stats, and reset countdowns with visual progress bars. Currently supports OpenAI (ChatGPT/Codex), Zhipu AI, Z.ai, Google Antigravity, and GitHub Copilot.",
        input: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        async execute() {
          let authData: AuthData;

          try {
            authData = await readLegacyAuthData();
          } catch (err) {
            return {
              content: t.authError(
                authPath,
                err instanceof Error ? err.message : String(err),
              ),
            };
          }

          const openaiAuthData = await openAIAuth(authData);
          const directOpenAIResult =
            openaiAuthData?.methodID === "chatgpt-token-sharing"
              ? null
              : await queryOpenAIUsage(openaiAuthData);
          let openaiResult = directOpenAIResult;

          if (
            openaiAuthData?.methodID === "chatgpt-token-sharing" ||
            !directOpenAIResult ||
            (!directOpenAIResult.success &&
              isAuthFailure(directOpenAIResult.error))
          ) {
            try {
              const windows = await queryCodexAppServerUsage();
              if (windows.length) {
                openaiResult = {
                  success: true,
                  output: formatCodexAppServerUsage(windows),
                };
              }
            } catch (err) {
              openaiResult = {
                success: false,
                error: directOpenAIResult?.error
                  ? `${directOpenAIResult.error}\nCodex CLI fallback: ${errorMessage(err)}`
                  : `Codex CLI quota query failed: ${errorMessage(err)}`,
              };
            }
          }

          const [
            zhipuResult,
            zaiResult,
            googleResult,
            copilotResult,
          ] = await Promise.all([
            queryZhipuUsage(authData["zhipuai-coding-plan"]),
            queryZaiUsage(authData["zai-coding-plan"]),
            queryGoogleUsage(),
            queryCopilotUsage(authData["github-copilot"]),
          ]);

          const results: string[] = [];
          const errors: string[] = [];

          collectResult(openaiResult, t.openaiTitle, results, errors);
          collectResult(zhipuResult, t.zhipuTitle, results, errors);
          collectResult(zaiResult, t.zaiTitle, results, errors);
          collectResult(googleResult, t.googleTitle, results, errors);
          collectResult(copilotResult, t.copilotTitle, results, errors);

          if (results.length === 0 && errors.length === 0) {
            return { content: t.noAccounts };
          }

          let output = results.join("\n");
          if (errors.length > 0) {
            if (output) output += "\n\n";
            output += t.queryFailed + errors.join("\n");
          }

          return { content: output };
        },
      });
    });
  },
});

function collectResult(
  result: QueryResult | null,
  title: string,
  results: string[],
  errors: string[],
): void {
  if (!result) return;

  if (result.success && result.output) {
    if (results.length > 0) results.push("");
    results.push(title, "", result.output);
  } else if (result.error) {
    errors.push(result.error);
  }
}

function formatCodexAppServerUsage(windows: QuotaWindow[]): string {
  const details = windows.map((window) => {
    const used = clampPercent(window.usedPercent);
    const remaining = Math.round(100 - used);
    const resetSeconds = Number.isFinite(window.resetAfterSeconds)
      ? Math.max(0, window.resetAfterSeconds)
      : 0;

    return [
      formatWindowLabel(window.limitWindowSeconds),
      `${createProgressBar(remaining)} ${t.remaining(remaining)}`,
      t.resetIn(formatDuration(resetSeconds)),
    ].join("\n");
  });

  return `Account:        OpenAI (Codex CLI)\n\n${details.join("\n\n")}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isLegacyCodexMethod(methodID?: string): boolean {
  return methodID === "chatgpt-browser" || methodID === "chatgpt-headless";
}

function isAuthFailure(error: unknown): boolean {
  const message = errorMessage(error).toLowerCase();
  return [
    "401",
    "unauthorized",
    "invalid_jwt",
    "no_matching_rule",
    "token expired",
    "authentication required",
  ].some((part) => message.includes(part));
}

function isMissingCodexCli(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
