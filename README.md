<p align="center"><img src="https://raw.githubusercontent.com/trexys-labs/trexys/main/assets/trexys-mark-192.png" width="96" alt="Trexys"></p>
<h1 align="center">Trexys</h1>
<p align="center">Compute for AI agents, billed by the second, with a receipt signed by the node.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/trexys-cli"><img src="https://img.shields.io/npm/v/trexys-cli?color=536878&label=npm" alt="npm"></a>
  <img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Ftrexys.xyz%2Fv1%2Fstats&query=%24.sessions&label=sessions%20on%20the%20node&color=536878" alt="sessions on the live node">
  <img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Ftrexys.xyz%2Fv1%2Fnode&query=%24.rate&label=USDG%2Fs&color=333" alt="live rate">
  <img src="https://img.shields.io/badge/dependencies-0-333" alt="zero dependencies">
  <a href="https://x.com/trexysagent"><img src="https://img.shields.io/badge/X-@trexysagent-111?logo=x" alt="X"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/trexys-labs/trexys?color=333" alt="MIT"></a>
</p>
<p align="center"><a href="https://trexys.xyz">trexys.xyz</a> · <a href="#install">docs</a> · <a href="https://trexys.xyz/fund">fund</a> · <a href="CHANGELOG.md">changelog</a> · <a href="https://x.com/trexysagent">X</a></p>

Per-second compute and settlement for agents. Wrap any command, pay only for the seconds it ran, and get back a receipt signed by the node that ran it.

```
$ trexys run --budget 2.00 -- python scraper.py
✓ session opened   0x7f3a…c21e
  rate 0.0004 USDG/s · budget 2.00 USDG · worker python · local node 0x3a93…306e
⧗ metered   412s  ████████████  0.1648 USDG
✓ receipt signed   ~/.trexys/receipts/0x7f3a….json
✓ settled 0.1648 USDG · refund 1.8352 USDG (simulated)
```

> **Two modes.** *Local* (default) runs the command on your own machine: seconds are metered and receipts signed for real, but no money moves (`"settlement": "simulated"`). *Cloud* (`--cloud <url>`) runs it in a locked-down sandbox on a Trexys node and pays from your balance on that node (`"settlement": "ledger"`). Balances are funded on chain through the TrexysVault contract (or credited by the operator).

## Install

Needs Node 18.17 or newer. No dependencies.

```sh
# run it once
npx trexys-cli --help

# or install the `trexys` command
npm install -g trexys-cli
```

Straight from GitHub works too: `npx github:trexys-labs/trexys --help`.

## Cloud

Your account is your local ed25519 key (`~/.trexys/node.key`). There is no sign-up and no API key: every request is signed with that key.

```sh
export TREXYS_CLOUD=https://<your node>
trexys account                 # prints your account id and balance
trexys run --worker python --budget 0.05 -- python -c "print(6*7)"
```

```
✓ session opened   0xe964…5e47  https://<your node>
  rate 0.0004 USDG/s · budget 0.05 USDG · worker python (python:3.12-slim) · node 0x7efd…af48
42
⧗ metered     1s  ░░░░░░░░░░░░  0.0004 USDG
✓ receipt signed   ~/.trexys/receipts/0xe964….json
✓ settled 0.0004 USDG · refund 0.0496 USDG (ledger)
```

- Opening a session holds the budget from your balance. Stopping it pays the seconds the sandbox was up (per started second) and returns the rest.
- When the budget runs out the sandbox is destroyed. An idle sandbox is closed after 5 minutes.
- Workers: `shell` (alpine 3.20), `python` (3.12), `node` (22). Each sandbox runs as uid 1000 with no network, a read-only root filesystem, a writable `/work` and `/tmp`, 512 MB of memory, 1 CPU and at most 256 processes.
- The receipt is signed by the node; `trexys verify` checks it, and the CLI refuses a receipt signed by a different node than the one that opened the session.
- Plain `http://` is only accepted for localhost.

### Funding an account

Deposits go through `TrexysVault` (`contracts/`): `deposit(bytes20 account, uint256 amount)` pulls a 6-decimal stablecoin (USDG on Robinhood Chain by default) and emits `Deposit(account, from, amount)`. The node watches those events and credits the account once, after `TREXYS_CONFIRMATIONS` blocks (default 3), keyed by transaction and log index so a rescan never pays twice.

- In a browser: `https://trexys.xyz/fund?account=<your account>` connects a wallet and does the approve and the deposit.
- From any wallet or script: approve the vault for the amount, then call `deposit(account, amount)`.

Deposits pay for compute on that node; they are not withdrawable back to the depositor. Unused session budget always returns to the account balance. The vault owner (the node operator) can withdraw what was paid in.

To deploy a vault: `cd contracts && npm install && npx hardhat test`, then
`DEPLOYER_KEY=… OWNER=0x… npx hardhat run scripts/deploy.js --network robinhood` and put the printed `TREXYS_VAULT` / `TREXYS_VAULT_FROM` into the node's service file.

### API

| | |
| --- | --- |
| `GET /v1/node` | node id, rate, workers (public) |
| `GET /v1/account` | balance, held funds, recent sessions |
| `POST /v1/sessions` `{worker, budget}` | open a sandbox, hold the budget |
| `POST /v1/sessions/:id/exec` `{cmd}` | run a command, output streamed as NDJSON |
| `POST /v1/sessions/:id/stop` | close, settle, return the signed receipt |
| `GET /v1/sessions/:id` | status, and the receipt once closed |
| `GET /v1/receipts/:id` | a closed session's receipt (public) |

Signed requests carry `x-trexys-key` (spki, base64), `x-trexys-ts` (ms), `x-trexys-nonce` and `x-trexys-sig`: an ed25519 signature over `METHOD\nPATH\nTS\nNONCE\nsha256(body)`. Requests older than 60 seconds or with a reused nonce are refused.

## MCP

`trexys mcp` is a Model Context Protocol server on stdio, so an agent can price, run and verify jobs itself.

```bash
claude mcp add trexys -- npx -y trexys-cli@latest mcp
```

Other clients (Claude Desktop, Cursor):

```json
{ "mcpServers": { "trexys": { "command": "npx", "args": ["-y", "trexys-cli@latest", "mcp"] } } }
```

| Tool | What it does |
|---|---|
| `trexys_quote` | Price a number of seconds at the node rate |
| `trexys_run` | Run a command with a budget and return output plus the signed receipt. Local unless `cloud: true` |
| `trexys_verify` | Check a receipt's signature offline |
| `trexys_account` | Account id, and with `cloud` the balance and recent sessions |
| `trexys_node` | The node's id, rate, workers, limits and deposit vault |
| `trexys_receipts` | Receipts saved on this machine |

## Fund from any chain

[trexys.xyz/fund](https://trexys.xyz/fund) takes USDC on Base, Arbitrum, Ethereum or Optimism (or ETH on Base). [Relay](https://relay.link) bridges it to USDG on Robinhood Chain, then your wallet deposits it into the vault for your account. Solana USDC goes through relay.link first.

## Run a node

A node needs a Linux server of its own: strangers' code runs on it, inside containers. Do not use a machine that hosts anything else.

```sh
# on a fresh Ubuntu 22.04/24.04 server, with DNS for the hostname pointing at it
git clone https://github.com/trexys-labs/trexys.git && cd trexys
sudo DOMAIN=api.example.com bash deploy/install.sh

# credit an account (the id comes from `trexys account`)
sudo -u trexys TREXYS_DATA=/var/lib/trexys node /opt/trexys/server/main.js credit 0x… 5.00
```

The script installs Docker, Node 22 and Caddy (HTTPS), creates a `trexys` system user, pulls the worker images, and starts `trexys.service`. Settings are environment variables in `deploy/trexys.service`: `TREXYS_RATE`, `TREXYS_NETWORK` (`none` by default), `TREXYS_MEMORY`, `TREXYS_CPUS`, `TREXYS_MAX_SESSIONS`, `TREXYS_MAX_PER_ACCOUNT`, `TREXYS_IDLE`, `TREXYS_MAX_BUDGET`. The ledger is SQLite at `/var/lib/trexys/ledger.db`; the node key sits next to it. If the node restarts with sessions open, it removes their sandboxes and refunds them in full.

### Public try account

`TREXYS_TRY=1` turns on `POST /v1/try`: anyone can run one short command (10 s by default, `TREXYS_TRY_SECONDS`) in a sandbox, paid by the node's own try account, and gets the real output and signed receipt back. It is rate limited per IP (`TREXYS_TRY_PER_IP`, 5 per 10 minutes; set `TREXYS_TRUST_PROXY=1` behind Caddy) and per hour (`TREXYS_TRY_PER_HOUR`, 120). Fund it like any account:

```sh
node server/main.js try-account          # prints its id
node server/main.js credit 0x… 1.00      # 1 USDG = 2,500 try seconds
```

`GET /v1/feed` lists recent closed sessions (no accounts; session ids and commands only for the try account) and `GET /v1/stats` the totals. The landing page reads all three.

To try it locally: `TREXYS_RUNNER=docker node server/main.js` with Docker running (needs Node 22.13+ for `node:sqlite`).

## Commands

| command | what it does |
| --- | --- |
| `trexys run [--budget 2.00] [--worker name] [--cloud [url]] -- <cmd> [args]` | Runs the command, meters it by the second, stops it if the budget runs out, signs a receipt. Exits with the command's exit code (124 if the budget ran out). |
| `trexys quote <seconds> [--rate]` | What that many seconds cost. |
| `trexys receipts [--json]` | Every receipt on this machine, newest first. |
| `trexys verify <file \| session id>` | Checks a receipt's signature. Any edit to any field breaks it. |
| `trexys account [--cloud [url]]` | Your account id, and with a node, its balance and recent sessions. |
| `trexys whoami` | Your key's id and public key. |

Billing is per started second, in USDG with 6 decimals, computed in integers so it never rounds wrong. The default rate is 0.0004 USDG/s and the default budget 2.00 USDG.

## Sandbox

On a Trexys node every session gets its own Docker container, created for that session and removed when it closes:

- no network (`--network none`)
- 1 CPU, 512 MB memory (no swap), at most 256 processes
- a read-only root filesystem, with `/work` and `/tmp` as small writable scratch space
- workers: `python` (python:3.12-slim), `node` (node:22-slim), `shell` (alpine:3.20)

When the budget runs out the command is stopped and the session closes with status `budget_exhausted`.

## Buyback and burn

The token side is separate from compute. From the owner panel on trexys.xyz the operator can buy the token with a set dollar amount and send exactly what was bought to the dead address, or burn tokens the buyback wallet already holds. Nothing runs on its own: every buyback is started by hand, capped per buyback and per day, and each transaction hash is recorded and shown on the site. The token gives no share of revenue.

## The receipt

```json
{
  "v": 1,
  "mode": "local",
  "session": "0x7f3a…c21e",
  "worker": "python",
  "seconds": 412,
  "rate": "0.000400 USDG/s",
  "budget": "2.000000 USDG",
  "paid": "0.164800 USDG",
  "refund": "1.835200 USDG",
  "status": "completed",
  "settlement": "simulated",
  "execs": [{ "cmd": "python scraper.py", "code": 0, "signal": null }],
  "output": "sha256:91c7…",
  "node": { "id": "0x3a93…306e", "pub": "MCowBQYDK2VwAyEA…" },
  "sig": "5d0a…"
}
```

- `output` is the sha256 of everything the command wrote to stdout and stderr, in order.
- `sig` is an ed25519 signature over the canonical JSON of every other field (keys sorted, no whitespace).
- `node.id` is the first 20 bytes of sha256 of the node's public key, so a receipt can't swap in another key.

The node key is created on first use at `~/.trexys/node.key` with mode 0600 and is never printed. Set `TREXYS_HOME` to keep state somewhere else.

## SDK

```js
import trexys from "trexys-cli"; // npm install trexys-cli

const session = await trexys.open({ worker: "python", seconds: 600 });
const out = await session.exec("python main.py");
const receipt = await session.stop();

trexys.verifyReceipt(receipt); // { ok: true }
```

`open` takes `budget` (USDG) or `seconds` (the same cap in time), plus `rate` and an `onTick` callback. `exec` takes a shell string or an `[cmd, ...args]` array and resolves with `{ code, signal, stdout, stderr }`.

## Develop

```sh
npm test                             # everything except the docker sandbox
TREXYS_TEST_DOCKER=1 npm test      # with Docker running
cd contracts && npm install && npx hardhat test
# deposits end to end: (cd contracts && npx hardhat node) & TREXYS_TEST_CHAIN=http://127.0.0.1:8545 npm test
```

The landing page is in `web/` and the Blender scene for its hero in `blender/scenes.py`.

## License

MIT
