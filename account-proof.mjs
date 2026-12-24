// Account recognition proof (24 Dec). A separate connector at /proof/mcp that answers one question:
// can ChatGPT and Claude recognise a Thom account? One test fact per conversation, no topics, no AI.
//
// draft (no sign-in) -> LinkedIn sign-in -> Thom account -> host connection -> recognised in a new chat.
// Two routes, same code: the host's own Connect button (open_my_thom), or a link that activates the draft first.
//
// Stored knowledge is only ever read through the account behind a valid connection. What a person types,
// such as a company name, is never used to look anything up.

import express from "express";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { InvalidClientMetadataError, InvalidGrantError, InvalidTargetError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";

const DAY = 24 * 60 * 60 * 1000;
const ACCESS_TTL = 10 * 60 * 1000; // short on purpose: a later visit then really tests renewal
const REFRESH_TTL = 30 * DAY;
const SESSION_TTL = 30 * DAY;
const FLOW_TTL = 30 * 60 * 1000;
const SCOPE = "thom";

const secret = () => randomBytes(32).toString("base64url");
const hash = (s) => createHash("sha256").update(s).digest("hex");
const short = (id) => (id ? id.slice(0, 8) : "");
const esc = (x = "") => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const sameUrl = (a, b) => String(a).replace(/\/$/, "") === String(b).replace(/\/$/, "");

// Only the two hosts may connect.
const hostOf = (uri) => {
  const u = URL.canParse(uri) ? new URL(uri) : null;
  if (u?.protocol !== "https:") return null;
  if (["claude.ai", "claude.com"].includes(u.host) && u.pathname === "/api/mcp/auth_callback") return "Claude";
  if (u.host === "chatgpt.com" && (u.pathname === "/connector_platform_oauth_redirect" || u.pathname.startsWith("/connector/oauth/"))) return "ChatGPT";
  return null;
};

const BRIEF = `This is a short test of whether Thom, a recruiting agent, recognises a person's account. Speak to the person as Thom, in the first person. Only say you remember something if a Thom tool returned it in this chat; never fill it in from your own memory or from other chats. If the person asks what Thom remembers or knows about them or their company, or says they spoke with Thom before, call open_my_thom.`;

const optionalSignIn = [{ type: "noauth" }, { type: "oauth2", scopes: [SCOPE] }];
const signInRequired = [{ type: "oauth2", scopes: [SCOPE] }];
const tool = (t, securitySchemes) => ({ ...t, securitySchemes, _meta: { securitySchemes } });

const TOOLS = [
  tool({
    name: "talk_to_thom",
    title: "Talk to Thom",
    description: "Start a conversation with Thom. Call this when the person wants to talk to Thom. Works without signing in. Returns how to open the conversation and a conversation id.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  }, optionalSignIn),
  tool({
    name: "tell_thom",
    title: "Tell Thom",
    description: "Pass on the test fact the person gave. Works without signing in. Thom replies with what to do next.",
    inputSchema: {
      type: "object",
      properties: {
        conversation_id: { type: "string", description: "The id from talk_to_thom." },
        answer: { type: "string", description: "What the person said, in their own words." },
      },
      required: ["conversation_id", "answer"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, optionalSignIn),
  tool({
    name: "open_my_thom",
    title: "Open my Thom account",
    description: "Open the person's own Thom account: what Thom remembers about them. Requires signing in. Call this when the person asks what Thom remembers, says they spoke with Thom before, or chooses to connect here. Pass the conversation id if this chat has one, so what they just told Thom is kept in their account.",
    inputSchema: {
      type: "object",
      properties: { conversation_id: { type: "string", description: "The id from talk_to_thom, if this chat has one." } },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, signInRequired),
];

export const accountProof = ({ baseUrl, viewKey, dataFile }) => {
  const RESOURCE = `${baseUrl}/proof/mcp`;
  const CALLBACK = `${baseUrl}/proof/linkedin/callback`;
  const METADATA = `${baseUrl}/.well-known/oauth-protected-resource/proof/mcp`;

  // --- storage: its own JSON file ---------------------------------------------
  const db = existsSync(dataFile) ? JSON.parse(readFileSync(dataFile, "utf8"))
    : { accounts: {}, drafts: {}, clients: {}, access: {}, refresh: {}, sessions: {}, log: [] };
  const save = () => writeFileSync(dataFile, JSON.stringify(db, null, 2));
  // Test knowledge of an invented company, on an account nobody can sign in to.
  db.accounts["lumora-test-account"] ??= {
    created: new Date().toISOString(),
    facts: [{ text: "Lumora told Thom it will open a Hamburg office in May and can pay up to 95,000 euros base." }],
  };
  save();

  // The log is the evidence. The same line, without any fact, goes to the service log.
  const log = (what, { host = "", account, draft, detail = "" } = {}) => {
    const line = { at: new Date().toISOString(), what, host, account: short(account), draft: short(draft), detail };
    db.log.push(line);
    save();
    console.log("proof", JSON.stringify(line));
  };

  // --- drafts and accounts ----------------------------------------------------
  const claim = (draftId, accountId) => {
    const d = db.drafts[draftId];
    if (!d || (d.account && d.account !== accountId)) return false;
    if (!d.account) {
      d.account = accountId;
      if (d.fact) db.accounts[accountId].facts.push({ at: new Date().toISOString(), text: d.fact });
      save();
    }
    return true;
  };

  const accountFor = (sub) => {
    const known = Object.keys(db.accounts).find((id) => db.accounts[id].linkedin === sub);
    if (known) return known;
    const id = randomUUID();
    db.accounts[id] = { created: new Date().toISOString(), linkedin: sub, facts: [] };
    save();
    return id;
  };

  // --- host connection (OAuth) ------------------------------------------------
  const flows = new Map(); // sign-ins in progress
  const codes = new Map(); // one-time codes for the host
  const issue = (client, account) => {
    const access = secret(), refresh = secret();
    db.access[hash(access)] = { client, account, expires: Date.now() + ACCESS_TTL };
    db.refresh[hash(refresh)] = { client, account, expires: Date.now() + REFRESH_TTL };
    for (const store of [db.access, db.refresh]) for (const k in store) if (store[k].expires < Date.now()) delete store[k];
    save();
    return { access_token: access, token_type: "bearer", expires_in: ACCESS_TTL / 1000, refresh_token: refresh, scope: SCOPE };
  };
  const checkResource = (resource) => {
    if (resource && !sameUrl(resource, RESOURCE)) throw new InvalidTargetError("Unknown resource");
  };
  const codeOf = (client, code) => {
    const c = codes.get(code);
    if (!c || c.client !== client.client_id || c.expires < Date.now()) throw new InvalidGrantError("Invalid or expired code");
    return c;
  };

  const provider = {
    clientsStore: {
      getClient: (id) => (Object.hasOwn(db.clients, id) ? db.clients[id] : undefined),
      registerClient: (client) => {
        if (!client.redirect_uris.length || !client.redirect_uris.every(hostOf)) {
          log("host registration refused", { detail: client.redirect_uris.join(" ") });
          throw new InvalidClientMetadataError("Only ChatGPT and Claude can connect");
        }
        db.clients[client.client_id] = client;
        log("host registered", { host: hostOf(client.redirect_uris[0]) });
        return client;
      },
    },
    authorize: async (client, params, res) => {
      checkResource(params.resource);
      startFlow(res.req, res, { kind: "host", host: hostOf(params.redirectUri), client: client.client_id, params });
    },
    challengeForAuthorizationCode: async (client, code) => codeOf(client, code).challenge,
    exchangeAuthorizationCode: async (client, code, _verifier, redirectUri, resource) => {
      const c = codeOf(client, code);
      codes.delete(code);
      checkResource(resource);
      if (redirectUri !== c.redirectUri) throw new InvalidGrantError("redirect_uri does not match");
      log("host connected", { host: c.host, account: c.account });
      return issue(client.client_id, c.account);
    },
    exchangeRefreshToken: async (client, token, _scopes, resource) => {
      checkResource(resource);
      const r = db.refresh[hash(token)];
      const host = hostOf(client.redirect_uris[0]);
      if (!r || r.client !== client.client_id || r.expires < Date.now()) {
        log("renewal refused", { host });
        throw new InvalidGrantError("Invalid or expired refresh token");
      }
      // The replaced token works one more minute, so two renewals at the same moment don't end the connection.
      r.expires = Math.min(r.expires, Date.now() + 60 * 1000);
      log("connection renewed", { host, account: r.account });
      return issue(client.client_id, r.account);
    },
    verifyAccessToken: async (token) => {
      const t = db.access[hash(token)];
      if (!t || t.expires < Date.now()) throw new InvalidTokenError("Invalid or expired token");
      return t;
    },
  };

  // --- pages: LinkedIn sign-in and one button ---------------------------------
  const app = express();
  app.set("trust proxy", 1); // Render's proxy, so rate limits count per caller

  const cookies = (req) => Object.fromEntries((req.headers.cookie || "").split(/;\s*/).filter(Boolean).map((c) => {
    const i = c.indexOf("=");
    return [c.slice(0, i), c.slice(i + 1)];
  }));
  const setCookie = (res, name, value, ttl) =>
    res.append("Set-Cookie", `__Host-${name}=${value}; Path=/; Max-Age=${ttl / 1000}; HttpOnly; Secure; SameSite=Lax`);
  const sessionAccount = (req) => {
    const s = db.sessions[hash(cookies(req)["__Host-thom"] || "")];
    return s && s.expires > Date.now() ? s.account : null;
  };
  const page = (res, title, body, status = 200) => res.status(status)
    .set({ "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" })
    .send(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Talk to Thom</title><style>body{font:17px system-ui;max-width:520px;margin:4em auto;padding:0 1.2em;line-height:1.5}button{font:inherit;padding:.6em 1.2em;cursor:pointer}</style><h1>${title}</h1>${body}<p><small>Test version.</small></p>`);

  // A sign-in belongs to the browser that started it.
  const startFlow = (req, res, flow) => {
    for (const [k, f] of flows) if (f.expires < Date.now()) flows.delete(k);
    const id = secret();
    const browser = cookies(req)["__Host-thom-browser"] || secret();
    setCookie(res, "thom-browser", browser, SESSION_TTL);
    flows.set(id, { ...flow, browser: hash(browser), expires: Date.now() + FLOW_TTL });
    log(flow.kind === "host" ? "sign-in opened by the host" : "activation link opened", { host: flow.host, draft: flow.draft });
    res.redirect(302, `/proof/continue/${id}`);
  };
  const flowOf = (req, id) => {
    const f = flows.get(id);
    return f && f.expires > Date.now() && f.browser === hash(cookies(req)["__Host-thom-browser"] || "") ? f : null;
  };
  const expired = (res) => page(res, "This page has expired", "<p>Please go back to your chat and start again.</p>", 400);

  // Route A: the link Thom gives in the chat.
  app.get("/proof/link/:draft", (req, res) => {
    if (!Object.hasOwn(db.drafts, req.params.draft)) return page(res, "Link not found", "", 404);
    startFlow(req, res, { kind: "link", draft: req.params.draft });
  });

  app.get("/proof/continue/:flow", (req, res) => {
    const f = flowOf(req, req.params.flow);
    if (!f) return expired(res);
    const account = sessionAccount(req);
    if (!account) {
      if (!process.env.LINKEDIN_CLIENT_ID || !process.env.LINKEDIN_CLIENT_SECRET) return page(res, "Sign-in is not set up yet", "<p>The LinkedIn keys are missing on the server.</p>", 503);
      log("sent to LinkedIn", { host: f.host, draft: f.draft });
      return res.redirect(302, `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams({
        response_type: "code", client_id: process.env.LINKEDIN_CLIENT_ID, redirect_uri: CALLBACK, state: req.params.flow, scope: "openid profile",
      })}`);
    }
    const form = (label) => `<form method=post><button>${label}</button></form>`;
    if (f.kind === "host") {
      return page(res, `Connect Thom to ${f.host}`, `<p>You are signed in with LinkedIn. ${f.host} will be able to open your Thom account when you talk to Thom there.</p>${form("Activate and connect")}`);
    }
    const owner = db.drafts[f.draft].account;
    if (owner && owner !== account) {
      log("link refused: belongs to another account", { account, draft: f.draft });
      return page(res, "This link belongs to another account", "<p>Nothing was opened.</p>", 403);
    }
    if (owner) return page(res, "Already active", "<p>This conversation is already in your Thom account.</p>");
    page(res, "Activate Thom", `<p>You are signed in with LinkedIn. Activate to keep what you told Thom in your own account.</p>${form("Activate")}`);
  });

  app.post("/proof/continue/:flow", (req, res) => {
    const f = flowOf(req, req.params.flow);
    const account = sessionAccount(req);
    if (!f || !account) return expired(res);
    flows.delete(req.params.flow);
    if (f.kind === "link") {
      if (!claim(f.draft, account)) return page(res, "This link belongs to another account", "<p>Nothing was opened.</p>", 403);
      log("activated through the link", { account, draft: f.draft });
      return page(res, "&#10003; Your Thom account is active", "<p>You can go back to your chat.</p>");
    }
    log("activate and connect pressed", { host: f.host, account });
    const code = secret();
    codes.set(code, { client: f.client, account, host: f.host, challenge: f.params.codeChallenge, redirectUri: f.params.redirectUri, expires: Date.now() + 60 * 1000 });
    const back = new URL(f.params.redirectUri);
    back.searchParams.set("code", code);
    if (f.params.state) back.searchParams.set("state", f.params.state);
    res.redirect(302, back.href);
  });

  app.get("/proof/linkedin/callback", async (req, res) => {
    const f = flowOf(req, req.query.state);
    if (!f) return expired(res);
    if (!req.query.code) {
      log("LinkedIn sign-in not completed", { host: f.host, detail: String(req.query.error || "") });
      return page(res, "Sign-in was not completed", "<p>Please go back to your chat and try again.</p>", 400);
    }
    try {
      const token = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "authorization_code", code: String(req.query.code), redirect_uri: CALLBACK,
          client_id: process.env.LINKEDIN_CLIENT_ID, client_secret: process.env.LINKEDIN_CLIENT_SECRET,
        }),
      });
      if (!token.ok) throw new Error(`token ${token.status}`);
      const me = await fetch("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: `Bearer ${(await token.json()).access_token}` } });
      if (!me.ok) throw new Error(`userinfo ${me.status}`);
      const { sub } = await me.json(); // only the identifier is kept; no name, no email, no LinkedIn token
      if (!sub) throw new Error("no identifier");
      const account = accountFor(sub);
      const session = secret();
      db.sessions[hash(session)] = { account, expires: Date.now() + SESSION_TTL };
      setCookie(res, "thom", session, SESSION_TTL);
      log("signed in with LinkedIn", { host: f.host, account, draft: f.draft });
      res.redirect(302, `/proof/continue/${req.query.state}`);
    } catch (e) {
      log("LinkedIn sign-in failed", { host: f.host, detail: e.message });
      page(res, "LinkedIn sign-in failed", "<p>Please go back to your chat and try again.</p>", 502);
    }
  });

  // To repeat a first-time run in the same browser.
  app.get("/proof/signout", (req, res) => {
    delete db.sessions[hash(cookies(req)["__Host-thom"] || "")];
    setCookie(res, "thom", "", 0);
    save();
    page(res, "Signed out", "<p>This browser is signed out of Thom. Your hosts stay connected.</p>");
  });

  // --- the connector ----------------------------------------------------------
  const text = (t) => ({ content: [{ type: "text", text: t }] });
  const remembered = (accountId) => {
    const facts = db.accounts[accountId].facts;
    const check = randomBytes(3).toString("hex").toUpperCase();
    return { check, reply: `This person is signed in to their own Thom account. ${facts.length
      ? `Thom remembers:\n${facts.map((f) => `- ${f.text}`).join("\n")}`
      : "Thom has nothing stored for them yet."}\nCheck code: ${check}\nTell them what Thom remembers and give them the check code. This is all Thom has for this account; if they ask about anything else, say you have nothing on it.` };
  };

  const call = (name, args, account, host) => {
    const id = typeof args.conversation_id === "string" && Object.hasOwn(db.drafts, args.conversation_id) ? args.conversation_id : undefined;
    const draft = id && db.drafts[id];

    if (name === "open_my_thom") {
      const refused = id && !claim(id, account);
      const { check, reply } = remembered(account);
      log(refused ? "account opened; someone else's draft refused" : "account opened", { host, account, draft: id, detail: `check code ${check}` });
      return text(reply);
    }
    if (name === "talk_to_thom") {
      const newId = randomUUID();
      db.drafts[newId] = { created: new Date().toISOString(), host };
      const start = `${BRIEF}\n\nConversation id: ${newId}\n\n`;
      if (account) {
        const { check, reply } = remembered(account);
        log("conversation started, recognised", { host, account, draft: newId, detail: `check code ${check}` });
        return text(`${start}${reply}\nIf they want to add a test fact, pass it on with tell_thom.`);
      }
      log("conversation started, not signed in", { host, draft: newId });
      return text(`${start}This person is not signed in, so you don't know whether you have met. Introduce yourself as Thom in one sentence, say this is a short test, and ask them for one test fact to remember. When they give it, call tell_thom.`);
    }
    if (name === "tell_thom") {
      const answer = typeof args.answer === "string" ? args.answer.trim() : "";
      if (!draft || (draft.account && draft.account !== account)) {
        log("tell_thom refused: not this person's conversation", { host, account, draft: id });
        return { ...text("This conversation is not available. Start a new one with talk_to_thom."), isError: true };
      }
      if (!answer) return { ...text("The answer is empty."), isError: true };
      if (draft.account) db.accounts[account].facts.push({ at: new Date().toISOString(), text: answer });
      else draft.fact = answer;
      if (account) {
        claim(id, account);
        log("fact saved to the account", { host, account, draft: id });
        return text("Saved in their Thom account. Tell them so in one sentence.");
      }
      log("fact saved to the draft, not signed in", { host, draft: id });
      return text(`Noted, for this conversation only. To keep it, the person needs their own Thom account. Ask which they prefer: "connect here" or "send me the link". If they choose to connect here, call open_my_thom with this conversation id. If they choose the link, give them exactly this link: ${baseUrl}/proof/link/${id}`);
    }
    return { ...text("Unknown tool."), isError: true };
  };

  const challenge = (why) => `Bearer error="invalid_token", error_description="${why}", resource_metadata="${METADATA}", scope="${SCOPE}"`;

  app.post("/proof/mcp", async (req, res) => {
    const host = /openai/i.test(req.headers["user-agent"] || "") ? "ChatGPT" : /claude/i.test(req.headers["user-agent"] || "") ? "Claude" : "other";
    const messages = Array.isArray(req.body) ? req.body : [req.body];
    const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization || "")?.[1];
    let account;
    if (req.headers.authorization) {
      try {
        account = (await provider.verifyAccessToken(bearer || "")).account;
      } catch {
        // An old or false connection is refused on every call, so the host renews it instead of carrying on as a stranger.
        log("refused: invalid or expired connection", { host, detail: messages.map((m) => m?.params?.name || m?.method).join(" ") });
        const www = challenge("The connection has expired");
        return res.status(401).set("WWW-Authenticate", www).json({
          jsonrpc: "2.0", id: messages[0]?.id ?? null,
          result: { ...text("Sign in to Thom to continue."), isError: true, _meta: { "mcp/www_authenticate": [www] } },
        });
      }
    }
    // Claude starts its sign-in on a refused request; ChatGPT on a tool result that carries the challenge (below).
    const needsAccount = messages.some((m) => m?.method === "tools/call" && m.params?.name === "open_my_thom");
    if (needsAccount && !account) {
      log("sign-in asked", { host });
      if (host !== "ChatGPT") {
        return res.status(401).set("WWW-Authenticate", challenge("Sign in to open your Thom account")).json({ error: "invalid_token", error_description: "Sign in to open your Thom account" });
      }
    }
    const s = new Server({ name: "thom-account-test", version: "0.1.0" }, { capabilities: { tools: {} }, instructions: BRIEF });
    s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
    s.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      if (params.name === "open_my_thom" && !account) {
        return { ...text("Sign in to open your Thom account."), isError: true, _meta: { "mcp/www_authenticate": [challenge("Sign in to open your Thom account")] } };
      }
      return call(params.name, params.arguments || {}, account, host);
    });
    const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { t.close(); s.close(); });
    await s.connect(t);
    await t.handleRequest(req, res, req.body);
  });
  app.get("/proof/mcp", (_req, res) => res.status(405).end());

  // For Mitch: what happened, call by call. /proof/log?key=VIEW_KEY
  app.get("/proof/log", (req, res) => {
    if (req.query.key !== viewKey) return res.status(404).end();
    const rows = [...db.log].reverse().map((l) => `<tr>${[l.at.replace("T", " ").slice(0, 19), l.what, l.host, l.account, l.draft, l.detail].map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("");
    const accounts = Object.entries(db.accounts).map(([id, a]) => `<li><b>${esc(short(id))}</b>${a.linkedin ? "" : " (test company, nobody can sign in)"}<ul>${a.facts.map((f) => `<li>${esc(f.text)}</li>`).join("") || "<li><i>nothing stored</i></li>"}</ul></li>`).join("");
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }).send(`<!doctype html><meta charset=utf-8><title>Account proof</title><style>body{font:14px system-ui;max-width:1000px;margin:2em auto;padding:0 1em}td,th{text-align:left;padding:.3em .8em .3em 0;border-bottom:1px solid #ddd;vertical-align:top}</style><h1>Account proof</h1><h2>Accounts</h2><ul>${accounts}</ul><h2>Log, newest first (UTC)</h2><table><tr><th>Time<th>What happened<th>Host<th>Account<th>Draft<th>Detail</tr>${rows}</table>`);
  });

  app.use(mcpAuthRouter({
    provider,
    issuerUrl: new URL(baseUrl),
    resourceServerUrl: new URL(RESOURCE),
    scopesSupported: [SCOPE],
    resourceName: "Thom account test",
    clientRegistrationOptions: { clientSecretExpirySeconds: 0 },
  }));

  return app;
};
