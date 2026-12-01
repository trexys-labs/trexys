#!/usr/bin/env node
// Trexys Cloud node.
//   node server/main.js                          serve the API
//   node server/main.js credit <account> <USDC>  add funds to an account (operator only, runs against the local ledger)
//   node server/main.js account <account>        show an account
//   node server/main.js try-account              print the public try account id (TREXYS_TRY=1 turns POST /v1/try on)
// Config (env): TREXYS_HOST 127.0.0.1, TREXYS_PORT 8787, TREXYS_DATA ./data, TREXYS_RATE 0.0004,
//   TREXYS_RUNNER docker|process, TREXYS_NETWORK none, TREXYS_MEMORY 512m, TREXYS_CPUS 1,
//   TREXYS_PIDS 256, TREXYS_DOCKER_RUNTIME (e.g. runsc for gVisor), TREXYS_MAX_SESSIONS 20, TREXYS_MAX_PER_ACCOUNT 3, TREXYS_IDLE 300, TREXYS_MAX_BUDGET 10, TREXYS_CURRENCY USDC
// On-chain deposits (all four to enable): TREXYS_CHAIN_RPC, TREXYS_CHAIN_ID, TREXYS_VAULT, TREXYS_VAULT_FROM (deploy block),
//   plus TREXYS_TOKEN (shown to depositors) and TREXYS_CONFIRMATIONS (default 3)
import { join, resolve } from "node:path";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { nodeKey } from "../src/receipt.js";
import { toMicro, fromMicro } from "../src/index.js";
import { openLedger } from "./ledger.js";
import { dockerRunner, processRunner } from "./runner.js";
import { createApp } from "./app.js";
import { watchDeposits } from "./deposits.js";

const env = process.env;
const data = resolve(env.TREXYS_DATA || "data");
const ledger = openLedger(join(data, "ledger.db"));
const [cmd, ...args] = process.argv.slice(2);
// Private mode (TREXYS_PRIVATE=1): only accounts listed in data/allow.txt may open sessions; edit it with allow/deny.
const ALLOW = join(data, "allow.txt");
const readAllow = () => new Set((existsSync(ALLOW) ? readFileSync(ALLOW, "utf8") : "").split(/\s+/).filter((x) => /^0x[0-9a-f]{40}$/.test(x)));
if (cmd === "allow" || cmd === "deny") {
  const acct = (args[0] ?? "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(acct)) { console.error(`usage: ${cmd} <account 0x…40 hex>`); process.exit(2); }
  const set = readAllow(); cmd === "allow" ? set.add(acct) : set.delete(acct);
  writeFileSync(ALLOW, [...set].join("\n") + "\n", { mode: 0o600 });
  console.log(`${cmd === "allow" ? "allowed" : "removed"} ${acct} · ${set.size} account(s) on the list`);
  process.exit(0);
}

if (cmd === "credit") {
  const [account, amount, ...note] = args;
  if (!/^0x[0-9a-f]{40}$/.test(account ?? "") || !amount) { console.error("usage: credit <account 0x…40 hex> <USDC> [note]"); process.exit(2); }
  const a = ledger.credit(account, toMicro(amount), note.join(" "));
  const cur = env.TREXYS_CURRENCY || "USDC";
  console.log(`credited ${amount} ${cur} · ${a.id} balance ${fromMicro(a.balance, 6)} ${cur}`);
  process.exit(0);
}
if (cmd === "try-account") { const k = nodeKey(join(data, "try")); ledger.ensure(k.id, k.pub); console.log(k.id); process.exit(0); }
if (cmd === "account") {
  const a = ledger.account(args[0] ?? "");
  if (!a) { console.error("no such account"); process.exit(1); }
  const cur = env.TREXYS_CURRENCY || "USDC";
  console.log(`${a.id}\nbalance ${fromMicro(a.balance, 6)} ${cur}\nheld    ${fromMicro(a.held, 6)} ${cur}`);
  process.exit(0);
}
if (cmd) { console.error(`unknown command "${cmd}"`); process.exit(2); }

const host = env.TREXYS_HOST || "127.0.0.1", port = Number(env.TREXYS_PORT || 8787);
const kind = env.TREXYS_RUNNER || "docker";
if (kind === "process" && !["127.0.0.1", "::1", "localhost"].includes(host)) {
  console.error("refusing to start: the process runner has no isolation and may only listen on localhost");
  process.exit(1);
}
const runner = kind === "process" ? processRunner()
  : dockerRunner({ network: env.TREXYS_NETWORK || "none", memory: env.TREXYS_MEMORY || "512m", cpus: env.TREXYS_CPUS || "1",
    pids: Number(env.TREXYS_PIDS || 256), runtime: env.TREXYS_DOCKER_RUNTIME || "" });
const key = nodeKey(data);
// Public try account (TREXYS_TRY=1): its own key in data/try/, funded by the operator with `credit`, pays for POST /v1/try.
const tryKey = env.TREXYS_TRY === "1" ? nodeKey(join(data, "try")) : null;
if (tryKey) ledger.ensure(tryKey.id, tryKey.pub);
const currency = env.TREXYS_CURRENCY || "USDC";
const deposit = env.TREXYS_VAULT && env.TREXYS_CHAIN_RPC ? {
  chainId: Number(env.TREXYS_CHAIN_ID || 4663), vault: env.TREXYS_VAULT, token: env.TREXYS_TOKEN || null, currency,
  decimals: 6, confirmations: Number(env.TREXYS_CONFIRMATIONS || 3), method: "deposit(bytes20 account, uint256 amount)",
  fundUrl: env.TREXYS_FUND_URL || null } : null;
const app = createApp({
  ledger, runner, key, rate: env.TREXYS_RATE || "0.0004",
  maxSessions: Number(env.TREXYS_MAX_SESSIONS || 20), maxPerAccount: Number(env.TREXYS_MAX_PER_ACCOUNT || 3),
  idleSeconds: Number(env.TREXYS_IDLE || 300), maxBudget: env.TREXYS_MAX_BUDGET || "10", currency, deposit,
  allowed: env.TREXYS_PRIVATE === "1" ? (a) => readAllow().has(a) : null,
  log: (s) => console.log(new Date().toISOString(), s),
  tryAccount: tryKey ? { account: tryKey.id, pub: tryKey.pub, seconds: Number(env.TREXYS_TRY_SECONDS || 10),
    perHour: Number(env.TREXYS_TRY_PER_HOUR || 120), perIp: Number(env.TREXYS_TRY_PER_IP || 5) } : null,
  trustProxy: env.TREXYS_TRUST_PROXY === "1",
});
if (tryKey) console.log(`try account ${tryKey.id} · fund it with: node server/main.js credit ${tryKey.id} 1`);
const rec = await app.recover();
if (rec.swept || rec.refunded) console.log(`recovered: removed ${rec.swept} stray sandboxes, refunded ${rec.refunded} interrupted sessions`);
let watcher = null;
if (deposit) {
  watcher = watchDeposits({ ledger, rpc: env.TREXYS_CHAIN_RPC, vault: deposit.vault, from: Number(env.TREXYS_VAULT_FROM || 0),
    confirmations: deposit.confirmations, log: (s) => console.log(new Date().toISOString(), s) }).start();
  console.log(`watching deposits on chain ${deposit.chainId} vault ${deposit.vault}`);
}
app.server.listen(port, host, () => console.log(`trexys node ${key.id} · ${kind} runner · ${env.TREXYS_PRIVATE === "1" ? "private" : "public"} · http://${host}:${port}`));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, async () => {
  console.log("shutting down, closing open sessions");
  app.server.close();
  watcher?.stop();
  await app.shutdown();
  ledger.close();
  process.exit(0);
});
