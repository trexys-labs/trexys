import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const bin = new URL("../bin/trexys.js", import.meta.url).pathname;

// Starts `trexys mcp`, sends the messages and collects one response per request id.
function session(messages) {
  const home = mkdtempSync(join(tmpdir(), "trexys-mcp-"));
  const p = spawn(process.execPath, [bin, "mcp"], { env: { ...process.env, TREXYS_HOME: home, TREXYS_CLOUD: "" } });
  const want = messages.filter((m) => m.id != null).length;
  const got = new Map();
  let buf = "";
  return new Promise((resolve, reject) => {
    p.stdout.on("data", (b) => {
      buf += b;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
        got.set(m.id, m);
        if (got.size === want) { p.stdin.end(); resolve(got); }
      }
    });
    p.on("error", reject);
    for (const m of messages) p.stdin.write(JSON.stringify(m) + "\n");
  });
}

test("mcp: initialize, list tools, quote, run locally and verify the receipt", async () => {
  const r = await session([
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "trexys_quote", arguments: { seconds: 40 } } },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "trexys_run", arguments: { command: "echo hello-mcp", budget: "0.01" } } },
  ]);
  assert.equal(r.get(1).result.serverInfo.name, "trexys");
  const names = r.get(2).result.tools.map((t) => t.name);
  for (const n of ["trexys_quote", "trexys_run", "trexys_verify", "trexys_account", "trexys_node", "trexys_receipts"]) assert.ok(names.includes(n), n);
  assert.equal(r.get(3).result.structuredContent.cost, "0.016000 USDG");
  const run = r.get(4).result.structuredContent;
  assert.equal(run.exitCode, 0);
  assert.match(run.stdout, /hello-mcp/);
  assert.equal(run.status, "completed");
  assert.equal(run.settlement, "simulated");

  const v = await session([{ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "trexys_verify", arguments: { receipt: run.receipt } } }]);
  assert.equal(v.get(1).result.structuredContent.valid, true);
  const tampered = { ...run.receipt, paid: "0.000000 USDG" };
  const t = await session([{ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "trexys_verify", arguments: { receipt: tampered } } }]);
  assert.equal(t.get(1).result.structuredContent.valid, false);
});

test("mcp: bad input comes back as a tool error, unknown methods as JSON-RPC errors", async () => {
  const r = await session([
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "trexys_quote", arguments: { seconds: 0 } } },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "nope", arguments: {} } },
    { jsonrpc: "2.0", id: 3, method: "resources/list" },
  ]);
  assert.equal(r.get(1).result.isError, true);
  assert.equal(r.get(2).error.code, -32602);
  assert.equal(r.get(3).error.code, -32601);
});
