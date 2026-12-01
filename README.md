# opencode-mystatus V2 local port

Local OpenCode V2 port of upstream `vbgate/opencode-mystatus` v1.2.4.
It keeps the `/mystatus` tool and adds a TUI sidebar with remaining-quota bars
and an even-pace marker for the active conversation's provider: OpenAI when its
model uses OpenAI, and OpenCode Go otherwise. The sidebar refreshes every five
minutes.

Upstream revision: `196eed3834802a3d9cb0cea74aed8cbc743bcff4`.
OpenAI credentials stay in OpenCode; only quota data is sent to the TUI through
plugin RPC. OpenCode Go usage comes from the V2 usage-limits API. Other provider
modules are copied from upstream. Mystatus checks saved legacy Codex OAuth
connections first. Add one with `/connect` → OpenAI → **Codex device code
(legacy)**; Mystatus can use it without changing the active model account. It
then falls back to the local Codex CLI's read-only app-server rate-limit method.
This local copy does not update automatically.

Google Antigravity quota refresh requires `OPENCODE_GOOGLE_CLIENT_ID` and
`OPENCODE_GOOGLE_CLIENT_SECRET` environment variables.
