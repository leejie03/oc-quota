export type QuotaProvider = "openai" | "opencode";

export function quotaProviderForModel(providerID?: string): QuotaProvider {
  return providerID === "openai" ? "openai" : "opencode";
}
