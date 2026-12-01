import { Plugin } from "@opencode/plugin/tui";
import { createEffect, createSignal, onCleanup, Show } from "solid-js";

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
import { MystatusRpc } from "./rpc";

type ReadyState = {
  kind: "ready";
  provider: QuotaProvider;
  windows: QuotaWindow[];
  updatedAt: number;
};

type SidebarState =
  | { kind: "loading"; provider: QuotaProvider }
  | { kind: "no-account"; provider: QuotaProvider }
  | { kind: "unsupported-auth"; provider: QuotaProvider }
  | { kind: "cli-unavailable"; provider: QuotaProvider }
  | { kind: "error"; provider: QuotaProvider }
  | ReadyState;

const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const MIN_FETCH_INTERVAL_MS = 30 * 1000;

export default Plugin.define({
  id: "opencode-mystatus.tui",
  setup(context) {
    const readyCache: Partial<Record<QuotaProvider, ReadyState>> = {};
    const lastFetchAt: Partial<Record<QuotaProvider, number>> = {};

    function SidebarContent(props: { sessionID?: string }) {
      const [state, setState] = createSignal<SidebarState>({
        kind: "loading",
        provider: "opencode",
      });
      const [sidebarWidth, setSidebarWidth] = createSignal(1);
      const api = context.client.rpc(MystatusRpc);
      let sidebarBox: { width: number } | undefined;
      let requestID = 0;

      function selectedSession() {
        return props.sessionID
          ? context.data.session.get(props.sessionID)
          : undefined;
      }

      function selectedProvider(): QuotaProvider {
        const promptProvider = context.ui.model.current()?.providerID;
        return quotaProviderForModel(
          promptProvider ?? selectedSession()?.model?.providerID,
        );
      }

      function selectedLocation() {
        return {
          directory:
            selectedSession()?.location.directory ??
            context.location?.directory ??
            context.data.location.default().directory,
        };
      }

      function showCachedOrLoading(provider: QuotaProvider) {
        setState(readyCache[provider] ?? { kind: "loading", provider });
      }

      async function refresh(
        provider = selectedProvider(),
        location = selectedLocation(),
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
        const current = state();
        return current.provider === provider
          ? current
          : (readyCache[provider] ?? { kind: "loading", provider });
      }

      function readyState() {
        const current = currentState();
        return current.kind === "ready" ? current : undefined;
      }

      createEffect(() => void refresh(selectedProvider(), selectedLocation()));
      const timer = setInterval(
        () => void refresh(selectedProvider(), selectedLocation()),
        REFRESH_INTERVAL_MS,
      );
      onCleanup(() => {
        clearInterval(timer);
        requestID++;
      });

      const color = context.theme.text.base;
      const mutedColor = context.theme.text.muted;
      const accentColor = context.theme.hue.accent[200];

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
          <text fg={color}>
            {selectedProvider() === "openai"
              ? "OpenAI quota"
              : "OpenCode quota"}
          </text>
          <Show when={currentState().kind === "loading"}>
            <text fg={color}>Loading…</text>
          </Show>
          <Show when={currentState().kind === "no-account"}>
            <text fg={color}>
              {selectedProvider() === "openai"
                ? "No OpenAI quota found"
                : "No OpenCode quota found"}
            </text>
          </Show>
          <Show when={currentState().kind === "unsupported-auth"}>
            <text fg={color}>Quota unavailable for this login</text>
            <text fg={color}>Add Codex legacy via /connect</text>
          </Show>
          <Show when={currentState().kind === "cli-unavailable"}>
            <text fg={color}>Codex CLI not found</text>
          </Show>
          <Show when={currentState().kind === "error"}>
            <text fg={color}>Quota unavailable</text>
          </Show>
          <Show when={readyState()}>
            <box flexDirection="column">
              {readyState()?.windows.map((window) => {
                const percentLeft = remainingPercent(window.usedPercent);
                const label =
                  window.label ?? formatWindowLabel(window.limitWindowSeconds);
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
                const barWidth = Math.max(
                  1,
                  sidebarWidth() - barPrefix.length,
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
                        <text fg={accentColor}>│</text>
                        <text fg={mutedColor}>
                          {bar.slice(markerIndex + 1)}
                        </text>
                      </Show>
                      <Show when={markerIndex < filledLength}>
                        <text fg={mutedColor}>{bar.slice(filledLength)}</text>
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
      );
    }

    const removeSlot = context.ui.slot({
      append: "sidebar.content",
      render: ({ sessionID }) => <SidebarContent sessionID={sessionID} />,
    });

    return () => {
      removeSlot();
    };
  },
});
