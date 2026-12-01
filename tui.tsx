import { Plugin } from "@opencode/plugin/tui";
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";

import type { QuotaWindow } from "./lib/openai";
import { parseOpenCodeUsageWindows } from "./lib/opencode-usage";
import {
  quotaProviderForModel,
  type QuotaProvider,
} from "./lib/quota-provider";
import { createProgressBar, formatDuration } from "./lib/utils";
import {
  formatWindowLabel,
  remainingPercent,
} from "./lib/quota-visuals";
import { OcQuotaRpc } from "./rpc";

type ReadyState = {
  kind: "ready";
  provider: QuotaProvider;
  windows: QuotaWindow[];
  updatedAt: number;
};

type SidebarState =
  | { kind: "none" }
  | { kind: "loading"; provider: QuotaProvider }
  | { kind: "no-account"; provider: QuotaProvider }
  | { kind: "unsupported-auth"; provider: QuotaProvider }
  | { kind: "cli-unavailable"; provider: QuotaProvider }
  | { kind: "error"; provider: QuotaProvider }
  | ReadyState;

const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const MIN_FETCH_INTERVAL_MS = 30 * 1000;

export default Plugin.define({
  id: "oc-quota.tui",
  setup(context) {
    const api = context.client.rpc(OcQuotaRpc);
    const readyCache: Partial<Record<QuotaProvider, ReadyState>> = {};
    const lastFetchAt: Partial<Record<QuotaProvider, number>> = {};
    const [state, setState] = createSignal<SidebarState>({ kind: "none" });
    const [sidebarOpen, setSidebarOpen] = createSignal(false);
    let requestID = 0;

    function selectedProvider(): QuotaProvider | undefined {
      return quotaProviderForModel(context.ui.model.current()?.providerID);
    }

    function selectedLocation(sessionID?: string) {
      return {
        directory:
          (sessionID
            ? context.data.session.get(sessionID)?.location.directory
            : undefined) ??
          context.location?.directory ??
          context.data.location.default().directory,
      };
    }

    function showCachedOrLoading(provider: QuotaProvider) {
      setState(readyCache[provider] ?? { kind: "loading", provider });
    }

    async function refresh(
      provider: QuotaProvider,
      location: ReturnType<typeof selectedLocation>,
    ) {
      const now = Date.now();
      if (
        lastFetchAt[provider] !== undefined &&
        now - lastFetchAt[provider]! < MIN_FETCH_INTERVAL_MS
      ) {
        showCachedOrLoading(provider);
        return;
      }
      const currentRequest = ++requestID;
      lastFetchAt[provider] = now;
      showCachedOrLoading(provider);

      try {
        let windows: QuotaWindow[];

        if (provider === "openai") {
          const result = (await api.openaiUsage({})) as {
            status:
              | "ready"
              | "no-account"
              | "unsupported-auth"
              | "cli-unavailable";
            windows: QuotaWindow[];
          };

          if (
            currentRequest !== requestID ||
            provider !== selectedProvider()
          ) {
            return;
          }
          if (result.status === "unsupported-auth") {
            setState({ kind: "unsupported-auth", provider });
            return;
          }
          if (result.status === "cli-unavailable") {
            setState({ kind: "cli-unavailable", provider });
            return;
          }
          windows = result.windows;
        } else {
          const result = await context.client.experimental.usage.limits({
            location,
          });
          windows = parseOpenCodeUsageWindows(result.data);
        }

        if (
          currentRequest !== requestID ||
          provider !== selectedProvider()
        ) {
          return;
        }
        if (!windows.length) {
          setState({ kind: "no-account", provider });
          return;
        }

        const ready: ReadyState = {
          kind: "ready",
          provider,
          windows,
          updatedAt: Date.now(),
        };
        readyCache[provider] = ready;
        setState(ready);
      } catch {
        if (
          currentRequest === requestID &&
          provider === selectedProvider()
        ) {
          setState(readyCache[provider] ?? { kind: "error", provider });
        }
      }
    }

    function currentState(): SidebarState {
      const provider = selectedProvider();
      if (!provider) return { kind: "none" };
      const current = state();
      if (current.kind === "none" || current.provider !== provider) {
        return readyCache[provider] ?? { kind: "loading", provider };
      }
      return current;
    }

    function readyState() {
      const current = currentState();
      return current.kind === "ready" ? current : undefined;
    }

    function useQuota(sessionID?: string) {
      createEffect(() => {
        const provider = selectedProvider();
        if (!provider) {
          setState({ kind: "none" });
          return;
        }
        void refresh(provider, selectedLocation(sessionID));
      });
      const timer = setInterval(() => {
        const provider = selectedProvider();
        if (provider) void refresh(provider, selectedLocation(sessionID));
      }, REFRESH_INTERVAL_MS);
      onCleanup(() => clearInterval(timer));
    }

    function SidebarContent(props: { sessionID?: string }) {
      const [sidebarWidth, setSidebarWidth] = createSignal(1);
      let sidebarBox: { width: number } | undefined;

      useQuota(props.sessionID);
      onMount(() => setSidebarOpen(true));
      onCleanup(() => setSidebarOpen(false));

      function visible() {
        const kind = currentState().kind;
        return kind === "loading" || kind === "ready";
      }

      const color = context.theme.text.base;
      const mutedColor = context.theme.text.muted;

      return (
        <box
          flexDirection="column"
          width="100%"
          ref={(element) => {
            sidebarBox = element;
          }}
          onSizeChange={() => {
            if (sidebarBox) setSidebarWidth(sidebarBox.width);
          }}
        >
          <Show when={visible()}>
            <box flexDirection="column">
              <text fg={color}>
                {selectedProvider() === "openai"
                  ? "OpenAI quota"
                  : "OpenCode quota"}
              </text>
              <Show when={currentState().kind === "loading"}>
                <text fg={color}>Loading…</text>
              </Show>
              <Show when={readyState()}>
                <box flexDirection="column">
                  {readyState()?.windows.map((window) => {
                    const percentLeft = remainingPercent(window.usedPercent);
                    const label =
                      window.label ??
                      formatWindowLabel(window.limitWindowSeconds);
                    const labelColumn = label.padEnd(2);
                    const barPrefix = `${labelColumn} `;
                    const resetSeconds = Number.isFinite(
                      window.resetAfterSeconds,
                    )
                      ? Math.max(0, window.resetAfterSeconds)
                      : 0;
                    const pacePercent =
                      Number.isFinite(window.limitWindowSeconds) &&
                      window.limitWindowSeconds > 0
                        ? (resetSeconds / window.limitWindowSeconds) * 100
                        : 0;
                    // One spare column: the pace marker is ambiguous-width and
                    // overflows the terminal's last cell at 100%.
                    const barWidth = Math.max(
                      1,
                      sidebarWidth() - barPrefix.length - 1,
                    );
                    const bar = createProgressBar(
                      percentLeft,
                      barWidth,
                      pacePercent,
                    );
                    const filledLength = Math.round(
                      (Math.max(0, Math.min(100, percentLeft)) / 100) * barWidth,
                    );
                    const markerIndex = bar.indexOf("│");

                    return (
                      <box flexDirection="column">
                        <box flexDirection="row">
                          <text fg={color}>
                            {barPrefix}
                            {bar.slice(0, filledLength)}
                          </text>
                          <Show when={markerIndex >= filledLength}>
                            <text fg={mutedColor}>
                              {bar.slice(filledLength, markerIndex)}
                            </text>
                            <text fg={color}>│</text>
                            <text fg={mutedColor}>
                              {bar.slice(markerIndex + 1)}
                            </text>
                          </Show>
                          <Show when={markerIndex < filledLength}>
                            <text fg={mutedColor}>
                              {bar.slice(filledLength)}
                            </text>
                          </Show>
                        </box>
                        <text fg={mutedColor}>
                          {`${" ".repeat(barPrefix.length)}${Math.round(percentLeft)}% (${formatDuration(
                            resetSeconds,
                          )})`}
                        </text>
                      </box>
                    );
                  })}
                  <text fg={color}>
                    {readyState()
                      ? `Updated ${new Date(readyState()!.updatedAt).toLocaleTimeString(
                          [],
                          {
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                            hour12: false,
                          },
                        )}`
                      : ""}
                  </text>
                </box>
              </Show>
            </box>
          </Show>
        </box>
      );
    }

    function PromptQuota(props: { sessionID?: string }) {
      useQuota(props.sessionID);

      const mutedColor = context.theme.text.muted;

      function summary() {
        const ready = readyState();
        if (!ready) return "";
        const windows = ready.windows.map((window) => {
          const label =
            window.label ?? formatWindowLabel(window.limitWindowSeconds);
          const resetSeconds = Number.isFinite(window.resetAfterSeconds)
            ? Math.max(0, window.resetAfterSeconds)
            : 0;
          return `${label} ${Math.round(remainingPercent(window.usedPercent))}% (${formatDuration(
            resetSeconds,
          )})`;
        });
        const name = ready.provider === "openai" ? "OpenAI" : "OpenCode";
        return `${name} · ${windows.join("  ")}`;
      }

      return (
        <Show when={!sidebarOpen() && summary()}>
          <text fg={mutedColor}>{summary()}</text>
        </Show>
      );
    }

    const removeSidebar = context.ui.slot({
      append: "sidebar.content",
      render: ({ sessionID }) => <SidebarContent sessionID={sessionID} />,
    });
    const removeFooter = context.ui.slot({
      prepend: "prompt.footer",
      render: ({ sessionID }) => <PromptQuota sessionID={sessionID} />,
    });

    return () => {
      removeSidebar();
      removeFooter();
    };
  },
});
