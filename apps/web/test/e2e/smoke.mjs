// End-to-end smoke test against a running web app, env gateway and mocks.
// Usage: APP=http://127.0.0.1:3000 GATEWAY=http://127.0.0.1:8787 GATEWAY_SECRET=... MOCKS=http://127.0.0.1:4010 node test/e2e/smoke.mjs
import assert from "node:assert/strict";

const APP = process.env.APP ?? "http://127.0.0.1:3000";
const MOCKS = process.env.MOCKS ?? "http://127.0.0.1:4010"; // as seen by the web app
const MOCKS_HOST = process.env.MOCKS_HOST ?? MOCKS; // as seen by this script
let cookie = "";

async function call(method, path, body) {
  const res = await fetch(APP + path, {
    method,
    headers: { origin: APP, cookie, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const ok = async (method, path, body) => {
  const r = await call(method, path, body);
  assert.ok(r.status < 300, `${method} ${path} -> ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};
const step = (s) => console.log(`\n▶ ${s}`);

async function waitStatus(threadId, want, timeoutMs = 60_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const t = await ok("GET", `/api/threads/${threadId}`);
    if (t.thread.status === "error") throw new Error(`run error: ${t.thread.lastError}`);
    if (want.includes(t.thread.status)) return t;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timeout waiting for ${want}`);
}

/** Collect SSE events for a thread in the background. */
function listen(threadId) {
  const events = [];
  const ac = new AbortController();
  (async () => {
    const res = await fetch(`${APP}/api/threads/${threadId}/events`, { headers: { cookie }, signal: ac.signal });
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = chunk.split("\n").find((l) => l.startsWith("data: "));
        if (data) events.push(JSON.parse(data.slice(6)));
      }
    }
  })().catch(() => {});
  return { events, stop: () => ac.abort() };
}

step("auth: first-run setup, CSRF check");
const state = await ok("GET", "/api/auth/state");
if (state.needsSetup) await ok("POST", "/api/auth/setup", { email: "owner@example.com", password: "correct-horse-battery" });
else await ok("POST", "/api/auth/login", { email: "owner@example.com", password: "correct-horse-battery" });
const csrf = await fetch(`${APP}/api/providers`, { method: "POST", headers: { cookie, origin: "https://evil.example", "content-type": "application/json" }, body: "{}" });
assert.equal(csrf.status, 403);

step("gateway: register + signed test");
const gw = await ok("POST", "/api/gateways", { label: "local", url: process.env.GATEWAY ?? "http://127.0.0.1:8787", secret: process.env.GATEWAY_SECRET });
const gwTest = await ok("POST", `/api/gateways/${gw.id}/test`, {});
assert.equal(gwTest.ok, true, JSON.stringify(gwTest));

step("providers: Anthropic + OpenAI-compatible, secrets never returned");
const anth = await ok("POST", "/api/providers", { kind: "anthropic", label: "Claude (mock)", baseUrl: `${MOCKS}/anthropic`, model: "claude-opus-5-5", apiKey: "sk-ant-test-SECRET-9999", options: { effort: "high" } });
const oai = await ok("POST", "/api/providers", { kind: "openai_compatible", label: "OpenAI-compat (mock)", baseUrl: `${MOCKS}/openai/v1`, model: "mock-model", apiKey: "sk-openai-SECRET-8888" });
const plist = await ok("GET", "/api/providers");
assert.ok(!JSON.stringify(plist).includes("SECRET"), "API key leaked to client");
assert.equal(plist.providers.find((p) => p.id === anth.id).keyHint, "••••9999");
assert.equal((await ok("POST", `/api/providers/${anth.id}/test`, {})).ok, true);
assert.equal((await ok("POST", `/api/providers/${oai.id}/test`, {})).ok, true);

step("MCP connector: add + list tools");
const mcp = await ok("POST", "/api/mcp", { name: "weather", url: `${MOCKS}/mcp` });
const mcpTest = await ok("POST", `/api/mcp/${mcp.id}/test`, {});
assert.equal(mcpTest.ok, true, JSON.stringify(mcpTest));
assert.deepEqual(mcpTest.tools.map((t) => t.name).sort(), ["delete_forecast", "get_weather"]);

step("project: create with isolated environment");
const proj = await ok("POST", "/api/projects", { name: "smoke", gatewayId: gw.id, memoryMb: 512, cpus: 1 });
assert.ok(!proj.warning, proj.warning);
const pd = await ok("GET", `/api/projects/${proj.id}`);
assert.equal(pd.environment.state, "running");

for (const provider of [anth, oai]) {
  step(`chat via ${provider === anth ? "Anthropic" : "OpenAI-compatible"} provider: stream, tools, approval`);
  const th = await ok("POST", "/api/threads", { projectId: proj.id, providerConfigId: provider.id });
  const sub = listen(th.id);
  await new Promise((r) => setTimeout(r, 300));
  await ok("POST", `/api/threads/${th.id}/messages`, { text: "Create hello.txt please" });
  // 409 while running
  const busy = await call("POST", `/api/threads/${th.id}/messages`, { text: "again" });
  assert.equal(busy.status, 409);

  let t = await waitStatus(th.id, ["awaiting_approval"]);
  const tools = t.timeline.filter((i) => i.kind === "tool").map((i) => i.call);
  const ls = tools.find((c) => c.name === "run_command");
  assert.equal(ls.status, "succeeded", "read-only command should auto-run");
  assert.equal(ls.risk, "read");
  assert.match(ls.output, /total/);
  const write = tools.find((c) => c.name === "write_file");
  assert.equal(write.status, "pending_approval");
  assert.equal(write.risk, "write");

  await ok("POST", `/api/tool-calls/${write.id}/decision`, { approve: true });
  const again = await call("POST", `/api/tool-calls/${write.id}/decision`, { approve: true });
  assert.equal(again.status, 409, "double decision must be rejected");

  t = await waitStatus(th.id, ["idle"]);
  const final = t.timeline.filter((i) => i.kind === "tool").map((i) => i.call);
  assert.equal(final.find((c) => c.name === "write_file").status, "succeeded");
  const mcpCall = final.find((c) => c.name.startsWith("mcp_"));
  assert.equal(mcpCall?.status, "succeeded", "read-only MCP tool should auto-run");
  assert.match(mcpCall.result, /Sunny/);
  const last = t.timeline.at(-1);
  assert.equal(last.kind, "assistant");
  assert.match(last.text, /All done/);

  sub.stop();
  const types = new Set(sub.events.map((e) => e.type));
  for (const ty of ["text_delta", "tool_call", "command_output", "message_saved", "status"]) assert.ok(types.has(ty), `missing ${ty} event`);
  console.log(`  ✓ ${sub.events.length} live events, ${final.length} tool calls`);
}

step("deny path: denied action is reported back to the model");
{
  const th = await ok("POST", "/api/threads", { projectId: proj.id, providerConfigId: oai.id });
  await ok("POST", `/api/threads/${th.id}/messages`, { text: "go" });
  let t = await waitStatus(th.id, ["awaiting_approval"]);
  const write = t.timeline.find((i) => i.kind === "tool" && i.call.status === "pending_approval").call;
  await ok("POST", `/api/tool-calls/${write.id}/decision`, { approve: false, note: "not now" });
  t = await waitStatus(th.id, ["idle"]);
  assert.equal(t.timeline.find((i) => i.kind === "tool" && i.call.id === write.id).call.status, "denied");
}

step("console exec + file written by the agent");
let out = "";
const res = await fetch(`${APP}/api/projects/${proj.id}/exec`, { method: "POST", headers: { cookie, origin: APP, "content-type": "application/json" }, body: JSON.stringify({ command: "cat hello.txt && id -u" }) });
out = await res.text();
assert.match(out, /hello from relaydock/);
assert.match(out, /1000/);

step("request shape sent to the Anthropic API");
const reqs = await (await fetch(`${MOCKS_HOST}/_requests`)).json();
const a = reqs.find((r) => r.url === "/anthropic/v1/messages");
assert.ok([a.headers["x-api-key"], a.headers.authorization].some((v) => v?.includes("sk-ant-test-SECRET-9999")), "API key not sent");
assert.equal(a.body.model, "claude-opus-5-5");
assert.deepEqual(a.body.thinking, { type: "adaptive", display: "summarized" });
assert.equal(a.body.output_config.effort, "high");
assert.deepEqual(a.body.cache_control, { type: "ephemeral" });
assert.ok(a.body.stream);

step("APIs: connect an API with docs; key never returned");
const mockApi = await ok("POST", "/api/apis", {
  name: "mockapi", baseUrl: `${MOCKS}/api-mock/v1`, authType: "header", authName: "X-API-Key", key: "mock-key-123456",
  description: "Mock items API", docsUrl: `${MOCKS}/api-mock/openapi.json`,
});
assert.ok(mockApi.docsChars > 50);
const apiList = await ok("GET", "/api/apis");
assert.ok(!JSON.stringify(apiList).includes("mock-key-123456"), "API key leaked to client");
assert.equal((await ok("POST", `/api/apis/${mockApi.id}/test`, { path: "/items" })).status, 200);
assert.equal((await call("POST", "/api/apis", { name: "x", baseUrl: "http://169.254.169.254/latest" })).status, 400, "SSRF to metadata must be refused");

step("technician: server commands on the host, API docs + calls, approval for changes");
{
  const gws = await ok("GET", "/api/gateways");
  const thisVps = gws.gateways.find((g) => g.label === "This VPS") ?? gws.gateways[0];
  const gt = await ok("POST", `/api/gateways/${thisVps.id}/test`, {});
  assert.equal(gt.hostExec, true, `host commands should be available: ${JSON.stringify(gt)}`);
  await ok("PATCH", `/api/gateways/${thisVps.id}`, { technicianMode: "ask" });
  const th = await ok("POST", "/api/technician", { gatewayId: thisVps.id, fresh: true, message: "Check the server" });
  let t = await waitStatus(th.id, ["awaiting_approval"], 90_000);
  const calls = () => t.timeline.filter((i) => i.kind === "tool").map((i) => i.call);
  const look = calls().find((c) => c.name === "server_run_command");
  assert.equal(look.status, "succeeded", JSON.stringify(look));
  assert.match(look.result, /HOST_OK/);
  assert.match(calls().find((c) => c.name === "api_docs").result, /GET \/items — List items/);
  const req = calls().find((c) => c.name === "api_request");
  assert.equal(req.status, "succeeded", JSON.stringify(req));
  assert.match(req.result, /alpha/);
  assert.ok(!req.result.includes("mock-key-123456"), "API key echoed back to the model");
  const fix = calls().find((c) => c.name === "server_run_command" && c.status === "pending_approval");
  assert.equal(fix.risk, "write");
  await ok("POST", `/api/tool-calls/${fix.id}/decision`, { approve: true });
  t = await waitStatus(th.id, ["idle"], 90_000);
  assert.match(calls().find((c) => c.id === fix.id).result, /FIXED/);
  assert.match(t.timeline.at(-1).text, /Technician done/);

  if (process.env.TECH_TOKEN) {
    step("technician: watchdog report starts the technician (token auth)");
    const bad = await fetch(`${APP}/api/technician/report`, { method: "POST", headers: { authorization: "Bearer wrong", "content-type": "application/json" }, body: JSON.stringify({ problems: ["x"] }) });
    assert.equal(bad.status, 401);
    const r = await fetch(`${APP}/api/technician/report`, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.TECH_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ domain: "relay.test", https: "down", cert_days: null, disk_free_mb: 9000, last_backup: "", problems: ["https://relay.test does not answer"] }),
    });
    const rj = await r.json();
    assert.ok(rj.threadId, JSON.stringify(rj));
    const rt = await waitStatus(rj.threadId, ["awaiting_approval", "idle"], 90_000);
    assert.match(rt.timeline.findLast((i) => i.kind === "user").text, /does not answer/);
  }
}

step("destroy environment requires typed confirmation");
assert.equal((await call("POST", `/api/projects/${proj.id}/environment`, { action: "destroy", confirm: "nope" })).status, 400);
await ok("POST", `/api/projects/${proj.id}/environment`, { action: "destroy", confirm: "smoke" });
assert.equal((await ok("GET", `/api/projects/${proj.id}`)).environment.state, "missing");

console.log("\n✅ smoke test passed");
