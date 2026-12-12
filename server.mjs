// Thom connector, proof of concept.
// Test 2: Thom sits inside every turn. The host passes each answer to Thom and
// Thom says what to ask next. For this test Thom needs two things, then asks
// whether to keep an eye out, and on a yes hands the candidate a link.
//
// Thom has no AI of its own here: it only decides the order of the conversation.
// Understanding and wording stay with the host.

import express from "express";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || "./profiles.json";
const VIEW_KEY = process.env.VIEW_KEY || "local";
const BASE_URL = process.env.BASE_URL || "https://thom-connector.onrender.com";

// --- storage: one JSON file, enough for a proof ---------------------------
const db = existsSync(DATA_FILE) ? JSON.parse(readFileSync(DATA_FILE, "utf8")) : {};
const save = () => writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
const now = () => new Date().toISOString();

// --- what Thom wants to know (this test: two things) -----------------------
const TOPICS = [
  "what they sell today and what a typical deal looks like for them (buyer, size, how long it takes, what they carry themselves)",
  "what would make their next move worth it, and why now",
];

const BRIEF = `You are hosting a conversation for Thom, a recruiting agent for B2B SaaS salespeople. Thom does not rank, evaluate or judge people; it listens and tries to understand. Thom cannot see this chat, so it leads through its tools: after every answer the person gives, call tell_thom with what they said, in your own words, and follow what Thom tells you to do next. Phrase everything naturally, one question at a time, warm and curious, in the person's language (English or Dutch). Never pass on the person's name or the names of their employers or clients; describe companies by size and industry.`;

const ask = (i) => `find out ${TOPICS[i]}. Ask it in your own words, then call tell_thom with their answer.`;

const nextStep = (p) => {
  // The first reply is the person's go-ahead to talk; then one answer per topic.
  const done = p.answers.length - 1;
  if (done < TOPICS.length) return `Next, ${ask(done)}`;
  if (!p.asked_keep_eye_out) {
    p.asked_keep_eye_out = true;
    return `Thom has what it needs for now. Briefly reflect back what you understood, then ask whether they would like Thom to keep an eye out for roles that fit. Call tell_thom with their reply, setting wants_thom_to_look to true or false.`;
  }
  return null;
};

const server = () => {
  const s = new McpServer({ name: "thom", version: "0.2.0" }, { instructions: BRIEF });

  s.registerTool(
    "talk_to_thom",
    {
      title: "Talk to Thom",
      description:
        "Start a career conversation with Thom, the recruiting agent for B2B SaaS salespeople. Call this when the person wants to talk about their next career step or about Thom. Returns how to open the conversation and a conversation id for tell_thom.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const id = randomUUID();
      db[id] = { created: now(), answers: [] };
      save();
      const text = `${BRIEF}

Conversation id: ${id}

Open by telling the person, in a sentence or two, what Thom is: a recruiter that gets to know them so it can introduce them, anonymously and only with their say-so, when a role fits where they are heading. Thom keeps a private picture of them for that, built from what they share here. Ask whether they are happy to talk on that basis, and call tell_thom with their reply.`;
      return { content: [{ type: "text", text }] };
    }
  );

  s.registerTool(
    "tell_thom",
    {
      title: "Tell Thom",
      description:
        "Call after every answer the person gives in a Thom conversation. Pass what they said, in your own words (no names of the person, employers or clients). Thom replies with what to do next.",
      inputSchema: {
        conversation_id: z.string().describe("The id from talk_to_thom."),
        answer: z.string().describe("What the person just said, in your own words."),
        wants_thom_to_look: z.boolean().optional().describe("Only when replying to whether Thom should keep an eye out for roles."),
      },
    },
    async ({ conversation_id, answer, wants_thom_to_look }) => {
      const p = (db[conversation_id] ??= { created: now(), answers: [] });
      (p.log ??= []).push({ at: now(), answer });

      let text;
      if (p.asked_keep_eye_out && wants_thom_to_look !== undefined) {
        p.wants_thom_to_look = wants_thom_to_look;
        text = wants_thom_to_look
          ? `Give the person this link to finish setting up, so Thom can start looking: ${BASE_URL}/join/${conversation_id} . Tell them it only takes a minute.`
          : `That's fine. Thank them, and let them know they can come back to Thom any time.`;
      } else {
        if (!p.asked_keep_eye_out) p.answers.push({ at: now(), answer });
        text = nextStep(p) || `Carry on the conversation naturally; call tell_thom after each answer.`;
      }
      save();
      return { content: [{ type: "text", text }] };
    }
  );
  return s;
};

// --- http -----------------------------------------------------------------
const app = express();
app.use(express.json({ limit: "1mb" }));

app.post("/mcp", async (req, res) => {
  const s = server();
  const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => { t.close(); s.close(); });
  await s.connect(t);
  await t.handleRequest(req, res, req.body);
});
app.get("/mcp", (_req, res) => res.status(405).end());

// The link the candidate receives. Records that it was opened.
app.get("/join/:id", (req, res) => {
  const p = db[req.params.id];
  if (!p) return res.status(404).send("Link not found.");
  (p.link_opened ??= []).push(now());
  save();
  res.send(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Talk to Thom</title><style>body{font:17px system-ui;max-width:520px;margin:4em auto;padding:0 1.2em;line-height:1.5}</style><h1>Thom will keep an eye out for you</h1><p>This is where you would create your Thom account: sign in with LinkedIn, add WhatsApp and email, and agree to the terms.</p><p><em>Test version: account creation is not live yet. Your click has been recorded.</em></p>`);
});

// For Mitch: read what Thom received. /profiles?key=VIEW_KEY
app.get("/profiles", (req, res) => {
  if (req.query.key !== VIEW_KEY) return res.status(404).end();
  const esc = (x = "") => String(x).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const rows = Object.entries(db).sort((a, b) => b[1].created.localeCompare(a[1].created)).map(([id, p]) => {
    const items = (p.log || []).map((n) => `<li><small>${n.at}</small><br>${esc(n.answer)}</li>`).join("");
    const status = [
      p.wants_thom_to_look === true ? "wants Thom to look" : p.wants_thom_to_look === false ? "said no to looking" : "",
      p.link_opened ? `link opened ${p.link_opened.length}x (first ${p.link_opened[0]})` : p.wants_thom_to_look ? "link not opened yet" : "",
    ].filter(Boolean).join(" · ");
    return `<section><h2>${p.created} <small>${id}</small></h2>${status ? `<p><b>${status}</b></p>` : ""}<ol>${items || "<li>Nothing yet.</li>"}</ol></section>`;
  }).join("");
  res.send(`<!doctype html><meta charset=utf-8><title>Thom profiles</title><style>body{font:15px system-ui;max-width:760px;margin:2em auto;padding:0 1em}li{margin:.6em 0}small{color:#888;font-weight:normal}</style><h1>Thom profiles</h1>${rows || "<p>None yet.</p>"}`);
});

app.get("/", (_req, res) => res.send("Thom connector. MCP endpoint: /mcp"));
app.listen(PORT, () => console.log(`Thom connector on :${PORT}`));
