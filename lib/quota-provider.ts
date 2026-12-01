export type QuotaProvider = "openai" | "opencode";

export function quotaProviderForModel(
  providerID?: string,
): QuotaProvider | undefined {
  if (providerID === "openai") return "openai";
  if (providerID === "opencode" || providerID === "opencode-go") {
    return "opencode";
  }
  return undefined;
}
