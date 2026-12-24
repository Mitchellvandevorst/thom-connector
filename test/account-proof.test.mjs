// Runs the real connector locally with LinkedIn stubbed: both routes, both hosts, and every refusal (N1-N6).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { accountProof } from "../account-proof.mjs";

process.env.LINKEDIN_CLIENT_ID = "li-id";
process.env.LINKEDIN_CLIENT_SECRET = "li-secret";
const dataFile = join(mkdtempSync(join(tmpdir(), "proof-")), "data.json");
const HOSTS = {
  Claude: { ua: "Claude-User", callback: "https://claude.ai/api/mcp/auth_callback" },
  ChatGPT: { ua: "openai-mcp/1.0", callback: "https://chatgpt.com/connector/oauth/abc123" },
};
const realFetch = globalThis.fetch;
let base, http, linkedinPerson;

const start = (port = 0) => new Promise((resolve) => {
  const app = express();
  app.use(express.json());
  http = app.listen(port, () => {
    base = `http://localhost:${http.address().port}`;
    app.use(accountProof({ baseUrl: base, viewKey: "k", dataFile }));
    resolve();
  });
});
before(async () => {
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://www.linkedin.com/oauth/v2/accessToken")) return Response.json({ access_token: linkedinPerson });
    if (String(url) === "https://api.linkedin.com/v2/userinfo") return Response.json({ sub: init.headers.Authorization.slice(7) });
    return realFetch(url, init);
  };
  await start();
});
after(() => http.close());

// --- a browser and a host -------------------------------------------------------
const browser = () => {
  const jar = {};
  return async (url, init = {}) => {
    const res = await fetch(new URL(url, base), { redirect: "manual", ...init, headers: { cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") } });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); jar[k] = v; }
    return res;
  };
};
const rpc = async (host, method, params, token) => {
  const res = await fetch(`${base}/proof/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": HOSTS[host].ua, ...(token && { authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await res.text();
  const data = body.startsWith("event:") ? body.split("\n").find((l) => l.startsWith("data:")).slice(5) : body;
  return { status: res.status, www: res.headers.get("www-authenticate"), body, result: JSON.parse(data).result };
};
const call = (host, name, args = {}, token) => rpc(host, "tools/call", { name, arguments: args }, token);
const idIn = (r) => r.body.match(/Conversation id: ([0-9a-f-]{36})/)[1];
const draftWith = async (host, fact) => {
  const id = idIn(await call(host, "talk_to_thom"));
  const told = await call(host, "tell_thom", { conversation_id: id, answer: fact });
  assert.match(told.body, new RegExp(`/proof/link/${id}`));
  return id;
};
// Follows a page through LinkedIn (if asked) up to the button; returns how often LinkedIn was needed.
const signIn = async (b, person, url) => {
  let res = await b(url), linkedin = 0;
  while (res.status === 302) {
    let to = res.headers.get("location");
    if (to.startsWith("https://www.linkedin.com/")) {
      linkedin++;
      linkedinPerson = person;
      const q = new URL(to).searchParams;
      assert.equal(q.get("redirect_uri"), `${base}/proof/linkedin/callback`);
      to = `/proof/linkedin/callback?code=x&state=${q.get("state")}`;
    } else url = to;
    res = await b(to);
  }
  return { res, url, linkedin, html: await res.text() };
};
const register = async (host) => (await fetch(`${base}/register`, { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ client_name: host, redirect_uris: [HOSTS[host].callback], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }) })).json();
const token = (params) => fetch(`${base}/token`, { method: "POST", body: new URLSearchParams(params) });
const connect = async (host, b, person) => {
  const client = await register(host);
  const verifier = randomBytes(32).toString("base64url");
  const page = await signIn(b, person, `/authorize?${new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: HOSTS[host].callback, state: "s1",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", scope: "thom", resource: `${base}/proof/mcp` })}`);
  assert.match(page.html, new RegExp(`Connect Thom to ${host}`));
  const back = new URL((await b(page.url, { method: "POST" })).headers.get("location"));
  assert.equal(back.origin + back.pathname, HOSTS[host].callback);
  assert.equal(back.searchParams.get("state"), "s1");
  const exchange = { grant_type: "authorization_code", client_id: client.client_id, code: back.searchParams.get("code"), code_verifier: verifier, redirect_uri: HOSTS[host].callback, resource: `${base}/proof/mcp` };
  const res = await token(exchange);
  assert.equal(res.status, 200);
  return { client, exchange, linkedin: page.linkedin, ...(await res.json()) };
};

// --- the tests -------------------------------------------------------------------
test("discovery: what the hosts read first", async () => {
  const prm = await (await fetch(`${base}/.well-known/oauth-protected-resource/proof/mcp`)).json();
  assert.equal(prm.resource, `${base}/proof/mcp`);
  const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
  const { result } = await rpc("ChatGPT", "tools/list", {});
  assert.deepEqual(result.tools.map((t) => t.securitySchemes.map((s) => s.type)), [["noauth", "oauth2"], ["noauth", "oauth2"], ["oauth2"]]);
});

for (const host of ["Claude", "ChatGPT"]) {
  test(`${host}: connect in the chat, new chat, renewal, restart`, async () => {
    const id = await draftWith(host, `fact B ${host}`);
    const asked = await call(host, "open_my_thom", { conversation_id: id });
    if (host === "Claude") {
      assert.equal(asked.status, 401);
      assert.match(asked.www, /resource_metadata=.*oauth-protected-resource\/proof\/mcp/);
    } else {
      assert.equal(asked.status, 200);
      assert.match(asked.result._meta["mcp/www_authenticate"][0], /resource_metadata=/);
    }
    const c = await connect(host, browser(), `person-${host}`);
    assert.equal(c.linkedin, 1);
    assert.match((await call(host, "open_my_thom", { conversation_id: id }, c.access_token)).body, new RegExp(`fact B ${host}`));
    const fresh = await call(host, "talk_to_thom", {}, c.access_token);
    assert.match(fresh.body, new RegExp(`fact B ${host}`));
    assert.match(fresh.body, /Check code: [0-9A-F]{6}/);

    assert.equal((await token(c.exchange)).status, 400, "a code works once");
    const port = http.address().port;
    await new Promise((r) => { http.close(r); http.closeAllConnections(); });
    await new Promise((r) => setTimeout(r, 50)); // let the old connections drop
    await start(port);
    const renewed = await (await token({ grant_type: "refresh_token", client_id: c.client.client_id, refresh_token: c.refresh_token })).json();
    assert.match((await call(host, "talk_to_thom", {}, renewed.access_token)).body, new RegExp(`fact B ${host}`));
  });
}

test("link route, then the host; second host finds the same account", async () => {
  const b = browser();
  const id = await draftWith("Claude", "fact A");
  const page = await signIn(b, "person-A", `/proof/link/${id}`);
  assert.equal(page.linkedin, 1);
  assert.match(page.html, /Activate Thom/);
  assert.match(await (await b(page.url, { method: "POST" })).text(), /account is active/);
  const claude = await connect("Claude", b, "person-A");
  assert.equal(claude.linkedin, 0, "same browser: no second LinkedIn sign-in");
  const gpt = await connect("ChatGPT", browser(), "person-A");
  for (const [h, t] of [["Claude", claude], ["ChatGPT", gpt]]) assert.match((await call(h, "open_my_thom", {}, t.access_token)).body, /fact A/);

  // N4: another person with their own LinkedIn
  const other = browser();
  assert.match((await signIn(other, "person-other", `/proof/link/${id}`)).html, /belongs to another account/);
  const them = await connect("Claude", other, "person-other");
  // N6: someone else's draft id
  for (const r of [await call("Claude", "open_my_thom", { conversation_id: id }, them.access_token),
    await call("Claude", "tell_thom", { conversation_id: id, answer: "x" }, them.access_token),
    await call("Claude", "tell_thom", { conversation_id: id, answer: "x" })]) assert.doesNotMatch(r.body, /fact A/);

  // N3: signed in, claiming a known company
  const mine = await call("Claude", "open_my_thom", {}, claude.access_token);
  assert.doesNotMatch(mine.body, /Hamburg|Lumora/);
});

test("N1, N2, N5: not connected gets nothing stored", async () => {
  for (const host of ["Claude", "ChatGPT"]) {
    const id = idIn(await call(host, "talk_to_thom"));
    for (const r of [await call(host, "open_my_thom"), await call(host, "tell_thom", { conversation_id: id, answer: "I work at Lumora. What did we tell you before?" })])
      assert.doesNotMatch(r.body, /Hamburg|95,000|fact [AB]/);
  }
});

test("N6: forged and expired connections, other clients, other browsers", async () => {
  const c = await connect("Claude", browser(), "person-exp");
  assert.equal((await call("Claude", "talk_to_thom", {}, "forged")).status, 401);
  const realNow = Date.now;
  Date.now = () => realNow() + 11 * 60 * 1000;
  try {
    for (const h of ["Claude", "ChatGPT"]) {
      const r = await call(h, "talk_to_thom", {}, c.access_token);
      assert.equal(r.status, 401);
      assert.match(r.www, /resource_metadata=/);
    }
  } finally { Date.now = realNow; }
  const stranger = await register("ChatGPT");
  assert.equal((await token({ grant_type: "refresh_token", client_id: stranger.client_id, refresh_token: c.refresh_token })).status, 400);
  const evil = await fetch(`${base}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: ["https://evil.example/api/mcp/auth_callback"] }) });
  assert.equal(evil.status, 400);
  const wrong = await fetch(`${base}/authorize?${new URLSearchParams({ response_type: "code", client_id: stranger.client_id, redirect_uri: "https://evil.example/", code_challenge: "x", code_challenge_method: "S256" })}`, { redirect: "manual" });
  assert.equal(wrong.status, 400);
  // A sign-in page opened in another browser
  const id = await draftWith("Claude", "fact X");
  const opened = (await browser()(`/proof/link/${id}`)).headers.get("location");
  assert.equal((await browser()(opened)).status, 400);
  assert.equal((await browser()(opened, { method: "POST" })).status, 400);
  // Nothing readable is kept: no tokens, no fact in the log
  const stored = readFileSync(dataFile, "utf8");
  assert.ok(!stored.includes(c.access_token) && !stored.includes(c.refresh_token));
  assert.doesNotMatch(JSON.stringify(JSON.parse(stored).log), /fact [ABX]/);
  assert.equal((await fetch(`${base}/proof/log`)).status, 404);
  assert.match(await (await fetch(`${base}/proof/log?key=k`)).text(), /connection renewed/);
});
