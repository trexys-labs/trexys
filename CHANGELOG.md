# Changelog

## 0.5.1 · 2026-12-01

- First public release as **Trexys** (`trexys-cli` on npm).
- `trexys run` meters any command by the second and writes an ed25519 receipt signed by the node; `trexys verify` checks it offline.
- `--cloud <url>` runs the command in a locked-down sandbox on a Trexys node (no network, capped CPU, memory and pids) and pays from your balance there. A bare `--cloud` uses the public node at trexys.xyz.
- `trexys mcp`: MCP server over stdio so an agent can open sessions, run commands and fetch receipts.
- The node (`server/`): HTTP API, SQLite ledger, Docker runner (optionally gVisor via `TREXYS_DOCKER_RUNTIME=runsc`), public try account, on-chain deposits through the TrexysVault contract on Robinhood Chain.
- SDK exports for Node. Zero dependencies.
