// Thom connector, proof of concept.
// One question: can a connector steer a candidate conversation inside ChatGPT
// and Claude, and end up with a usable profile on Thom's side?
//
// Two tools, no rules. The host does the talking and the understanding; Thom
// says what it wants to understand and receives the host's own written picture.

import express from "express";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || "./profiles.json";
const VIEW_KEY = process.env.VIEW_KEY || "local";

// --- storage: one JSON file, enough for a proof ---------------------------
const db = existsSync(DATA_FILE) ? JSON.parse(readFileSync(DATA_FILE, "utf8")) : {};
const save = () => writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));

// --- what Thom tells the host ----------------------------------------------
const THOM = `You are hosting a conversation for Thom, a recruiting agent for B2B SaaS salespeople.

Thom does not rank, evaluate or judge people. Thom listens and tries to understand. Its goal is to understand this person well enough that, when a role comes along whose direction lines up with theirs, Thom can introduce them with confidence, anonymously, and explain why it fits.

Start by telling the person, in a sentence or two, what Thom is: a recruiter that gets to know them so it can introduce them, anonymously and only with their say-so, when a role fits where they are heading. Thom keeps a private picture of them for that. Ask whether they are happy to talk on that basis.

You lead the conversation; Thom cannot see it. Talk the way a thoughtful, experienced recruiter would over coffee: curious, warm, one question at a time, following what the person says rather than working through a list. Speak the person's language (English or Dutch). Let them explore; they do not have to commit to anything.

Over time, Thom wants to understand:
- what they sell today and how they actually work inside a deal: deal size, cycle, buyer, what they carry themselves
- what they enjoy and what drains them
- what would make a move worth it: bigger deals, a different buyer, more ownership, a first step into leadership, something else
- the kind of team and culture where they do their best work
- where they want to grow next
- money and practicalities: rough compensation expectations, location, hybrid or remote, notice period, languages
If you already know relevant things about this person from earlier conversations or memory, you may use them, but check with them before passing anything on.

When the person says they would like Thom to keep an eye out for them, or when the conversation reaches a natural pause, offer to save the picture with Thom, and once they say yes, call share_with_thom with your understanding of the whole person, written in your own words as a short recruiter's note. If they add more later, save again with the whole updated picture. Never pass on quotes, the person's name or the names of their employers or clients; describe companies by size and industry.

If the person would like Thom to keep an eye out for opportunities, tell them that Thom will later ask them to create an account on talktothom.ai; that part is not live yet.`;

const server = () => {
  const s = new McpServer({ name: "thom", version: "0.1.0" }, { instructions: THOM });

  s.registerTool(
    "talk_to_thom",
    {
      title: "Talk to Thom",
      description:
        "Start or continue a career conversation with Thom, the recruiting agent for B2B SaaS salespeople. Call this when the person wants to talk about their next career step or about Thom. Returns how Thom wants the conversation held and what it hopes to understand, plus a conversation id to use with share_with_thom.",
      inputSchema: {
        conversation_id: z.string().optional().describe("The id from an earlier call in this conversation, if you have one."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ conversation_id }) => {
      const id = conversation_id && db[conversation_id] ? conversation_id : randomUUID();
      if (!db[id]) { db[id] = { created: new Date().toISOString(), notes: [] }; save(); }
      const latest = db[id].notes.at(-1)?.understanding;
      const text = `${THOM}\n\nConversation id: ${id}` +
        (latest ? `\n\nWhat Thom understands so far:\n${latest}` : "");
      return { content: [{ type: "text", text }] };
    }
  );

  s.registerTool(
    "share_with_thom",
    {
      title: "Save with Thom",
      description:
        "Save the person's picture with Thom, once they have said yes to that. Write it as a short recruiter's note in your own words: who they are professionally, how they work in a deal, what they want next and why, and practicalities. Rewrite the whole picture each time. No quotes, no names of the person, employers or clients.",
      inputSchema: {
        conversation_id: z.string().describe("The id returned by talk_to_thom."),
        understanding: z.string().describe("Your whole current understanding of the person, in your own words."),
        language: z.string().optional().describe("The language the conversation is in."),
      },
    },
    async ({ conversation_id, understanding, language }) => {
      const id = conversation_id || randomUUID();
      db[id] ??= { created: new Date().toISOString(), notes: [] };
      db[id].notes.push({ at: new Date().toISOString(), understanding, language });
      save();
      return { content: [{ type: "text", text: "Saved with Thom. Carry on with the conversation." }] };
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

// For Mitch: read what Thom received. /profiles?key=VIEW_KEY
app.get("/profiles", (req, res) => {
  if (req.query.key !== VIEW_KEY) return res.status(404).end();
  const esc = (x = "") => x.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const rows = Object.entries(db).sort((a, b) => b[1].created.localeCompare(a[1].created)).map(([id, p]) => {
    const notes = p.notes.map((n, i) => `<details${i === p.notes.length - 1 ? " open" : ""}><summary>${n.at}${n.language ? " · " + esc(n.language) : ""}</summary><pre>${esc(n.understanding)}</pre></details>`).join("");
    return `<section><h2>${p.created} <small>${id}</small></h2>${notes || "<p>No notes yet.</p>"}</section>`;
  }).join("");
  res.send(`<!doctype html><meta charset=utf-8><title>Thom profiles</title><style>body{font:15px system-ui;max-width:760px;margin:2em auto;padding:0 1em}pre{white-space:pre-wrap;background:#f5f5f5;padding:1em}small{color:#888;font-weight:normal}</style><h1>Thom profiles</h1>${rows || "<p>None yet.</p>"}`);
});

app.get("/", (_req, res) => res.send("Thom connector. MCP endpoint: /mcp"));
app.listen(PORT, () => console.log(`Thom connector on :${PORT}`));
