# oc-quota

OpenCode plugin with a quota sidebar for the active conversation's provider:
OpenAI when its model uses OpenAI, and OpenCode Go otherwise. It shows
remaining-quota bars, an even-pace marker, and 24-hour update timestamps. The
sidebar refreshes every five minutes and caches recent results. It stays hidden
when the provider has no quota.

Install this repository as an OpenCode plugin. It does not add a slash tool.

OpenAI credentials stay in OpenCode; only quota data is sent to the TUI through
plugin RPC. OpenCode Go usage comes from the V2 usage-limits API. OpenAI quota
checks saved legacy Codex OAuth connections first. Add one with `/connect` →
OpenAI → **Codex device code (legacy)**; the plugin can use it without changing
the active model account. It then falls back to the Codex CLI's read-only
app-server rate-limit method.
