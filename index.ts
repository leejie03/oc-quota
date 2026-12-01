import { Plugin } from "@opencode/plugin";
import { readFile } from "fs/promises";
import { homedir } from "os";
import { join } from "path";

import { type AuthData } from "./lib/types";
import {
  queryOpenAIUsageWindows,
  type OpenAIAuthData,
} from "./lib/openai";
import { queryCodexAppServerUsage } from "./lib/codex-app-server";
import { OcQuotaRpc } from "./rpc";

export default Plugin.define({
  id: "oc-quota",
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

    await ctx.rpc.register(OcQuotaRpc, {
      openaiUsage: async () => openAIQuota(),
    });

  },
});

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
