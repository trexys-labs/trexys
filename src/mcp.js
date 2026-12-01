// trexys mcp: a Model Context Protocol server over stdio (JSON-RPC 2.0, one message per line).
// It lets Claude, Cursor or any MCP client price, run and verify metered commands.
// No dependencies: the few methods MCP needs are implemented here.
import { createInterface } from "node:readline";
import { open, quote, receipts, verifyReceipt, whoami, DEFAULT_RATE, DEFAULT_CLOUD } from "./index.js";
import { client as cloud } from "./cloud.js";

const MAX_OUT = 20_000; // characters of stdout/stderr returned to the model per stream

const cloudUrl = (arg) => (arg === true ? process.env.TREXYS_CLOUD || DEFAULT_CLOUD : typeof arg === "string" && arg ? arg : null);
const clip = (s) => (s.length > MAX_OUT ? s.slice(0, MAX_OUT) + `\n… (${s.length - MAX_OUT} more characters)` : s);

export const TOOLS = [
  {
    name: "trexys_quote",
    description: "Price a job before running it. Trexys bills USDG per started second.",
    inputSchema: { type: "object", properties: { seconds: { type: "integer", minimum: 1, description: "How many seconds the job may run" } }, required: ["seconds"] },
    async run({ seconds }) {
      if (!Number.isInteger(seconds) || seconds < 1) throw new Error("seconds must be a whole number above 0");
      return { seconds, rate: DEFAULT_RATE + " USDG/s", cost: quote(seconds) + " USDG" };
    },
  },
  {
    name: "trexys_node",
    description: "Show a Trexys node: its id, rate, workers, limits and how to fund an account on it.",
    inputSchema: { type: "object", properties: { cloud: { type: "string", description: "Node URL. Defaults to TREXYS_CLOUD or the public Trexys node." } } },
    async run({ cloud: url }) { return cloud(url || process.env.TREXYS_CLOUD || DEFAULT_CLOUD).node(); },
  },
  {
    name: "trexys_account",
    description: "Show this machine's Trexys account id and, with cloud, its balance and recent sessions on the node.",
    inputSchema: { type: "object", properties: { cloud: { type: ["boolean", "string"], description: "true for the default node, or a node URL" } } },
    async run({ cloud: c }) {
      const url = cloudUrl(c);
      if (!url) return { account: whoami().id, note: "pass cloud: true to see the balance on the node" };
      return cloud(url).balance();
    },
  },
  {
    name: "trexys_run",
    description:
      "Run a shell command with a budget, metered per second, and return its output plus the signed receipt. " +
      "Without cloud it runs on this machine (no money moves). With cloud it runs in a sandbox on the node and is paid from the account balance.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "Shell command to run, e.g. python -c 'print(2+2)'" },
        budget: { type: "string", description: "Most USDG this run may spend, e.g. \"0.05\". Default 0.24 (600 seconds)." },
        worker: { type: "string", description: "Cloud worker: shell, python or node. Default shell." },
        cloud: { type: ["boolean", "string"], description: "true for the default node, or a node URL. Omit to run locally." },
      },
      required: ["command"],
    },
    async run({ command, budget = "0.24", worker, cloud: c }) {
      if (typeof command !== "string" || !command.trim()) throw new Error("command is empty");
      const url = cloudUrl(c);
      const s = url ? await cloud(url).open({ worker: worker || "shell", budget }) : await open({ worker: worker || "local", budget, cloud: false });
      let res;
      try { res = await s.exec(command); }
      catch (e) { res = { code: null, stdout: "", stderr: e.message }; }
      const r = await s.stop();
      const { file, ...receipt } = r;
      return {
        exitCode: r.status === "budget_exhausted" ? 124 : res.code,
        stdout: clip(res.stdout || ""), stderr: clip(res.stderr || ""),
        seconds: r.seconds, paid: r.paid, refund: r.refund, status: r.status, settlement: r.settlement,
        receiptFile: file, receipt,
      };
    },
  },
  {
    name: "trexys_receipts",
    description: "List the receipts saved on this machine, newest first.",
    inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 200, description: "Default 20" } } },
    async run({ limit = 20 }) {
      return receipts().slice(-limit).reverse().map((r) => ({ session: r.session, closed: r.closed, seconds: r.seconds, paid: r.paid, worker: r.worker, status: r.status, mode: r.mode || "cloud" }));
    },
  },
  {
    name: "trexys_verify",
    description: "Check a receipt's ed25519 signature offline. Pass the receipt JSON, or a session id saved on this machine.",
    inputSchema: { type: "object", properties: { receipt: { type: ["object", "string"], description: "Receipt object or JSON text" }, session: { type: "string", description: "Session id (or its start) of a saved receipt" } } },
    async run({ receipt, session }) {
      let r = receipt;
      if (typeof r === "string") r = JSON.parse(r);
      if (!r && session) {
        const hit = receipts().filter((x) => x.session.startsWith(session));
        if (hit.length !== 1) throw new Error(hit.length ? "more than one receipt matches that id" : "no saved receipt with that session id");
        const { file, ...saved } = hit[0];
        r = saved;
      }
      if (!r) throw new Error("give receipt or session");
      const v = verifyReceipt(r);
      return v.ok ? { valid: true, session: r.session, seconds: r.seconds, paid: r.paid, node: r.node.id } : { valid: false, reason: v.reason };
    },
  },
];

const ok = (id, result) => ({ jsonrpc: "2.0", id, result });
const fail = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

// Handles one parsed JSON-RPC message; returns the response, or null for notifications.
export async function handle(msg, { version = "0.0.0" } = {}) {
  const { id, method, params = {} } = msg || {};
  const notification = id === undefined || id === null;
  if (method === "initialize") {
    return ok(id, {
      protocolVersion: params.protocolVersion || "2025-06-18",
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "trexys", version },
      instructions: "Trexys meters commands per second and returns a signed receipt. Quote first, set a budget, and verify receipts.",
    });
  }
  if (notification) return null;
  if (method === "ping") return ok(id, {});
  if (method === "tools/list") return ok(id, { tools: TOOLS.map(({ run, ...t }) => t) });
  if (method === "tools/call") {
    const tool = TOOLS.find((t) => t.name === params.name);
    if (!tool) return fail(id, -32602, `unknown tool ${params.name}`);
    try {
      const out = await tool.run(params.arguments || {});
      return ok(id, { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: Array.isArray(out) ? { items: out } : out, isError: false });
    } catch (e) {
      return ok(id, { content: [{ type: "text", text: e.message }], isError: true });
    }
  }
  return fail(id, -32601, `method not found: ${method}`);
}

export function serve({ version, input = process.stdin, output = process.stdout } = {}) {
  const rl = createInterface({ input, crlfDelay: Infinity });
  const write = (m) => m && output.write(JSON.stringify(m) + "\n");
  const pending = new Set(); // answers still being worked on when the input closes are sent before we exit
  rl.on("line", (line) => { const p = onLine(line).finally(() => pending.delete(p)); pending.add(p); });
  async function onLine(line) {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return write(fail(null, -32700, "parse error")); }
    if (Array.isArray(msg)) { const out = (await Promise.all(msg.map((m) => handle(m, { version })))).filter(Boolean); if (out.length) write(out); return; }
    write(await handle(msg, { version }));
  }
  return new Promise((resolve) => rl.on("close", async () => { while (pending.size) await Promise.allSettled([...pending]); resolve(); }));
}
