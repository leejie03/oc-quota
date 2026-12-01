# oc-quota

OpenCode plugin with a quota sidebar for the active conversation's provider:
OpenAI when its model uses OpenAI, and OpenCode Go otherwise. It shows
remaining-quota bars, an even-pace marker, and 24-hour update timestamps. The
sidebar refreshes every five minutes and caches recent results. It stays hidden
when the provider has no quota.

## Install

```sh
opencode plugin add github:leejie03/oc-quota#main
```

The `#main` branch spec makes OpenCode check for updates on startup and every
24 hours. A bare `github:leejie03/oc-quota` stays on the installed commit.

Or clone the repo and add its directory to `plugins` in `opencode.json(c)`.

The plugin does not add a slash tool.

## Features

- Picks the provider from the active conversation's model: OpenAI or OpenCode Go.
- Bars show quota remaining and mark the even-spending pace with a `│` marker.
- Caches the last result per provider, so pane changes do not flash a loader.
- Shows a one-line summary under the prompt while the sidebar is closed.
- Hides itself when the provider has no quota.

OpenAI credentials stay in OpenCode; only quota data is sent to the TUI through
plugin RPC. OpenCode Go usage comes from the V2 usage-limits API. OpenAI quota
checks saved legacy Codex OAuth connections first. Add one with `/connect` →
OpenAI → **Codex device code (legacy)**; the plugin can use it without changing
the active model account. It then falls back to the Codex CLI's read-only
app-server rate-limit method.
