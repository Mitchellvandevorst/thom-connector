// Thom connector, proof of concept.
// Test 3: onboarding clusters (seven, as of 15 Dec). Thom hands the host one cluster at a time: a goal
// plus what to listen for. The host asks in its own words, then reports back
// what the person said. Thom stores each report and hands out the next cluster.
//
// Small test brain (16 Dec; company design since 22 Dec): after each topic Thom reads the host's
// note with one Claude call and sends the host back for one open part at a time, at most twice
// per topic. After the seven topics a final check asks at most two more questions; then the
// person gets the link (a gap stays stored as open), unless the floor is missing. Fixed order, no database.

import express from "express";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { companyServer, COMPANY_TOPICS } from "./company.mjs";
import { accountProof } from "./account-proof.mjs";

const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || "./profiles.json";
const VIEW_KEY = process.env.VIEW_KEY || "local";
const BASE_URL = process.env.BASE_URL || "https://thom-connector.onrender.com";

// --- storage: one JSON file, enough for a proof ---------------------------
const db = existsSync(DATA_FILE) ? JSON.parse(readFileSync(DATA_FILE, "utf8")) : {};
const save = () => writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
const now = () => new Date().toISOString();

// --- what Thom wants to know: seven clusters, fixed order ------------------
const CLUSTERS = [
  {
    title: "The selling environment",
    goal: "understand what the person sells, to whom, and what a typical deal looks like",
    listen: "the product and the problem it solves, the business model and how technical the sale is; who they sell to in real numbers (company size, industry, countries and languages, who buys and who signs); and a typical deal in value, time and volume",
  },
  {
    title: "Pipeline, ownership and responsibility",
    goal: "understand where their deals come from, what they do themselves, and what they are responsible for",
    listen: "where opportunities come from, which parts of the process they do themselves, what support they have, and what they were responsible for delivering, alone or as a team",
    note: "A quota may come up here as context for their responsibility. Don't ask how they performed against it.",
  },
  {
    title: "Results (optional)",
    goal: "give them the chance to share a track record for their profile, if they want to",
    listen: "any results, achievements or numbers they are comfortable including in their profile",
    note: "Ask this once, in this spirit: some companies like to see a track record; is there anything they'd be comfortable including? Say it won't affect which roles you look for. Whatever they share or hold back is a complete answer: don't push or ask for more. This is for how they present themselves, never for judging them.",
  },
  {
    title: "Where they make a difference",
    goal: "hear one concrete example of what they personally did",
    listen: "one specific situation, what they personally did in it, and what came of it",
  },
  {
    title: "The path so far",
    goal: "understand how they got to this role",
    listen: "the steps that led here, why they made each one, and what they can do now that they couldn't before",
  },
  {
    title: "What comes next",
    goal: "understand where they want to go",
    listen: "what they want more of, what they want to leave behind, what they want to learn, why they would move, what kind of company suits them, what would be new for them in that step, and what they have outgrown",
  },
  {
    title: "Practical",
    goal: "know the practical side",
    listen: "location, work arrangement (office, hybrid, remote), how much they are willing to travel, pay expectation, and availability",
  },
];

const BRIEF = `In this conversation you are Thom, a recruiting agent for B2B SaaS salespeople. Speak to the person as Thom, in the first person. Thom does not rank, evaluate or judge people; it listens and tries to understand. Thom's tools are its notebook and its plan for the conversation: they give you one topic at a time (a goal and what to listen for), and tell_thom is where you write down what you learned. Like any recruiter taking notes, you don't need to mention the note-taking to the person. Ask about each topic in your own words, one question at a time, warm and curious, in the person's language (English or Dutch). Ask one question per message, never two in one message, even when they are related: the next one can follow after their answer. Don't recap or summarise the person's answers back to them, but do respond to what they said the way a person would in a conversation, briefly and naturally, before you ask the next question. Use a few back-and-forths at most. You may clear up an answer that is unclear, and skip anything the person already told you. When the topic is covered, call tell_thom with a note of what the person said: keep their conditions intact (for example "only if" or "as long as"), add nothing from other chats or from what you may know about them elsewhere, include the names of their employers, but leave out the person's own name and the names of their clients (describe clients by size and industry), don't suggest jobs, and don't judge. Then carry on with what the tool gives you next.`;

const clusterStep = (i) => {
  const c = CLUSTERS[i];
  return `Topic: ${c.title}.
Goal: ${c.goal}.
Listen for: ${c.listen}.${c.note ? `\n${c.note}` : ""}
Ask in your own words, one question per message, a few back-and-forths at most. If they already told you some of this, don't ask it again. When the topic is covered, call tell_thom with your note of what they said on it, conditions intact, nothing added from other chats or elsewhere, employer names included, no client names or the person's own name, no job suggestions, no judgement.`;
};

// Where the conversation is: each cluster in turn -> "ready" (final check) -> "done".
// The opener goes straight into the first topic; there is no yes/no step (22 Dec).
const stepOf = (p) => {
  const done = p.reports.filter((r) => r.done).length;
  if (done < CLUSTERS.length) return done;
  if (!p.readiness?.done) return "ready";
  return "done";
};

// --- Thom's small brain -----------------------------------------------------
const anthropic = new Anthropic(); // ANTHROPIC_API_KEY from the environment
const MODEL = "claude-opus-5-5";
const SYSTEM = "You are Thom, a recruiting agent for B2B SaaS salespeople. You never rank or judge people; you listen and try to understand them. An interviewer talks with the person for you, one topic at a time, and gives you a note after each topic.";

// Thom looks again after each answer to its own question: at most this many questions per topic,
// and at most this many after the seven topics (same as the company side, 22 Dec).
const MAX_ASKS = 2;

const noteOf = (r) => r.report + (r.asks || []).filter((a) => a.answer)
  .map((a) => `\nThom asked: ${a.asked}\nThe interviewer's note on the answer: ${a.answer}`).join("");

const context = (p, exceptCluster) => {
  const notes = p.reports.filter((r) => r.cluster !== exceptCluster)
    .map((r) => `${r.title}: ${noteOf(r)}`).join("\n\n");
  const after = (p.readiness?.asks || []).filter((a) => a.answer)
    .map((a) => `Thom's question after the seven topics: ${a.asked}\nThe interviewer's note on the person's answer:\n${a.answer}`).join("\n\n");
  return `Notes from this conversation:
${notes || "(none)"}${after ? `\n\n${after}` : ""}`;
};

const Check = z.object({
  complete: z.boolean(),
  missing: z.string().describe("If not complete: the one part still open, as a short instruction for the interviewer. Empty if complete."),
});

const checkTopic = async (p, i) => {
  const c = CLUSTERS[i];
  const note = noteOf(p.reports.find((r) => r.cluster === i + 1));
  const res = await anthropic.messages.parse({
    model: MODEL,
    max_tokens: 4000,
    output_config: { effort: "low", format: zodOutputFormat(Check) },
    system: `${SYSTEM} You decide whether the topic is covered or whether one part of it is still open.`,
    messages: [{
      role: "user",
      content: `Topic: ${c.title}
Goal: ${c.goal}
Listen for: ${c.listen}${c.note ? `\n${c.note}` : ""}

${context(p, i + 1)}

The interviewer's note on this topic:
${note}

Is a part of what this topic listens for still open, meaning the person has not addressed it in this note or the earlier notes? Go through what this topic listens for item by item and check each one against the notes. Something the person declined, or said doesn't apply, is addressed. If a part is open, name only the single most useful one thing, never two in one instruction. Otherwise the topic is complete.`,
    }],
  });
  return res.parsed_output;
};

const Ready = z.object({
  ready: z.boolean(),
  question: z.string().describe("If not ready: the single question with the most impact, as a short instruction for the interviewer. Empty if ready."),
  floor_missing: z.string().describe("Which of these Thom has no information on at all: what they sell now and to whom, what they want next, where they can work (location and work arrangement). Empty if Thom has all three."),
});

const checkReady = async (p) => {
  const list = CLUSTERS.map((c) => `${c.title}: ${c.listen}`).join("\n");
  const res = await anthropic.messages.parse({
    model: MODEL,
    max_tokens: 4000,
    output_config: { effort: "low", format: zodOutputFormat(Ready) },
    system: `${SYSTEM} All seven topics have been covered. You decide whether you can start looking for roles for this person now.`,
    messages: [{
      role: "user",
      content: `${context(p)}

Can Thom start looking for roles for this person now? It can if every topic is understood well enough:
${list}
Something the person declined, or said doesn't apply, is addressed; the results topic is optional, and whatever they shared or held back there is a complete answer. Go through this list item by item and check each one against what Thom has. Separately, say which of these Thom has no information on at all: what they sell now and to whom, what they want next, where they can work (location and work arrangement). If Thom can't start, name the single question with the most impact, about one thing only, never two in one question; ask for something on this list before anything else.`,
    }],
  });
  return res.parsed_output;
};

// With a gap still open, the closing doesn't claim Thom has everything it needs.
const closeText = (p, link) => `${p.readiness?.open
  ? `In a sentence, in your own words, thank them and tell them`
  : `Thom has what it needs. In a sentence, in your own words, thank them and tell them you have what you need, and`} that to have Thom start looking for roles for them, they finish a short setup at this link: ${link} . Don't ask whether they want you to start looking: the link is how they confirm. Don't recap.`;

const server = () => {
  const s = new McpServer({ name: "thom", version: "0.4.0" }, { instructions: BRIEF });

  s.registerTool(
    "talk_to_thom",
    {
      title: "Talk to Thom",
      description:
        "Start a career conversation with Thom, the recruiting agent for B2B SaaS salespeople. Call this when the person wants to talk about their next career step or about Thom. Returns how to open the conversation and a conversation id for tell_thom.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async (_args, extra) => {
      const id = randomUUID();
      db[id] = { created: now(), host: extra?.requestInfo?.headers?.["user-agent"] || "", reports: [] };
      save();
      const text = `${BRIEF}

Conversation id: ${id}

Open by introducing yourself as Thom, in a sentence or two: a recruiter that gets to know them so you can introduce them, only with their say-so, when a role fits where they are heading. You keep a private picture of them for that, built from what they share here. Then, in the same message, ask what they sell at the moment.

First topic.
${clusterStep(0)}`;
      return { content: [{ type: "text", text }] };
    }
  );

  s.registerTool(
    "tell_thom",
    {
      title: "Tell Thom",
      description:
        "Call when the current Thom topic is covered, or with the person's reply when Thom asks for it. Pass what the person said, in your own words, with their conditions intact (include employer names; no names of the person or their clients). Thom replies with what to do next.",
      inputSchema: {
        conversation_id: z.string().describe("The id from talk_to_thom."),
        answer: z.string().describe("What the person said, in your own words, with their conditions intact."),
      },
    },
    async ({ conversation_id, answer }) => {
      const p = (db[conversation_id] ??= { created: now(), host: "", reports: [] });
      const step = stepOf(p);
      let text;

      if (typeof step === "number") {
        let r = p.reports.find((x) => x.cluster === step + 1);
        if (!r) {
          r = { at: now(), cluster: step + 1, title: CLUSTERS[step].title, report: answer, asks: [] };
          p.reports.push(r);
        } else {
          Object.assign(r.asks[r.asks.length - 1], { answered_at: now(), answer });
        }
        // Thom looks at the topic again after each answer, up to MAX_ASKS questions.
        if (r.asks.length < MAX_ASKS) {
          try {
            const check = await checkTopic(p, step);
            if (check && !check.complete && check.missing) {
              r.asks.push({ at: now(), asked: check.missing });
              save();
              return { content: [{ type: "text", text: `Noted. Before the next topic, one part is still open: ${check.missing.trim().replace(/[.]+$/, "")}. Ask about it in your own words, then call tell_thom with what they said.` }] };
            }
          } catch (e) {
            r.check_error = String(e?.message || e);
            console.error("check failed:", r.check_error);
          }
        }
        r.done = true;
        text = step + 1 < CLUSTERS.length ? `Noted. Next:\n${clusterStep(step + 1)}` : await readiness(p, conversation_id);
      } else if (step === "ready") {
        Object.assign(p.readiness.asks[p.readiness.asks.length - 1], { answered_at: now(), answer });
        text = await readiness(p, conversation_id);
      } else {
        (p.after ??= []).push({ at: now(), answer });
        text = `Noted. Carry on the conversation naturally.`;
      }
      save();
      return { content: [{ type: "text", text }] };
    }
  );

  // After the last topic: can Thom start looking? Up to MAX_ASKS questions, one thing each.
  const readiness = async (p, id) => {
    p.readiness ??= { checks: [], asks: [] };
    const link = () => {
      p.readiness.done = true;
      p.readiness.ready = true;
      p.link_given = now();
      return closeText(p, `${BASE_URL}/join/${id}`);
    };
    // A technical failure: try once more; if that fails too, give the link (every topic has been through).
    let res;
    for (let attempt = 1; attempt <= 2 && !res; attempt++) {
      try {
        res = await checkReady(p);
      } catch (e) {
        (p.readiness.check_errors ??= []).push({ at: now(), error: String(e?.message || e) });
        console.error("readiness check failed:", String(e?.message || e));
      }
    }
    if (!res) return link();
    p.readiness.checks.push({ at: now(), ...res });
    if (res.ready) return link();
    if (p.readiness.asks.length < MAX_ASKS) {
      p.readiness.asks.push({ at: now(), asked: res.question });
      return `Noted. Before Thom can start looking, one thing is still missing: ${res.question.trim().replace(/[.]+$/, "")}. Ask about it in your own words, then call tell_thom with what they said.`;
    }
    // Still something missing after Thom's questions. Below the floor there is no link;
    // above it the person gets the link and the gap stays stored as open.
    if (res.floor_missing?.trim()) {
      p.readiness.done = true;
      p.readiness.ready = false;
      p.readiness.floor_missing = res.floor_missing;
      return `Thom can't start looking without this: ${res.floor_missing.trim().replace(/[.]+$/, "")}. Tell them that plainly, in your own words, and ask them to come back and tell you when they know. Don't promise to follow up yourself.`;
    }
    p.readiness.open = res.question;
    return link();
  };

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

// Company and role onboarding test: a separate connector, same two tools.
app.post("/company/mcp", async (req, res) => {
  const s = companyServer({ db, save, now, randomUUID, anthropic, model: MODEL, baseUrl: BASE_URL });
  const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => { t.close(); s.close(); });
  await s.connect(t);
  await t.handleRequest(req, res, req.body);
});
app.get("/company/mcp", (_req, res) => res.status(405).end());

// Account recognition proof: a third, separate connector at /proof/mcp with its own data file.
// The file lives on the Render disk once that is mounted at /var/data; without it, a restart wipes it.
app.use(accountProof({
  baseUrl: BASE_URL,
  viewKey: VIEW_KEY,
  dataFile: process.env.PROOF_DATA_FILE || (existsSync("/var/data") ? "/var/data/account-proof.json" : "./account-proof.json"),
}));

// Test job ad for the company link test (invented company).
const SENDARA_AD = readFileSync(new URL("./ads/sendara.html", import.meta.url), "utf8");
app.get("/ads/sendara", (_req, res) => res.type("html").send(SENDARA_AD));

// The link the candidate receives. Records that it was opened.
app.get("/join/:id", (req, res) => {
  const p = db[req.params.id];
  if (!p) return res.status(404).send("Link not found.");
  (p.link_opened ??= []).push(now());
  save();
  const head = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Talk to Thom</title><style>body{font:17px system-ui;max-width:520px;margin:4em auto;padding:0 1.2em;line-height:1.5}</style>`;
  if (p.side === "company") {
    // Known company: the click is its yes, confirmed first hand on our site. First time: the yes comes with finishing setup.
    if (p.known) {
      p.confirmed ??= p.link_opened[0];
      save();
      return res.send(`${head}<h1>&#10003; Thom has started looking for this role</h1><p>Your company account is already set up, so there is nothing else to do. Thom will be in touch when there is someone worth introducing.</p><p><em>Test version: your confirmation has been recorded.</em></p>`);
    }
    return res.send(`${head}<h1>Start the search for this role</h1><p>This is where you would verify your company email, accept the terms and fee, choose how Thom reaches you and add your booking link. Finishing these steps starts the search.</p><p><em>Test version: setup is not live yet. Your click has been recorded.</em></p>`);
  }
  res.send(`${head}<h1>Let Thom start looking for you</h1><p>This is where you would create your Thom account: sign in with LinkedIn, add WhatsApp and email, and agree to the terms. Finishing these steps starts the search.</p><p><em>Test version: account creation is not live yet. Your click has been recorded.</em></p>`);
});

// For Mitch: read what Thom received, per run and per cluster. /profiles?key=VIEW_KEY
app.get("/profiles", (req, res) => {
  if (req.query.key !== VIEW_KEY) return res.status(404).end();
  const esc = (x = "") => String(x).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const block = (label, n) => `<h3>${label}</h3>${n ? `<p><small>${n.at}</small><br>${esc(n.answer ?? n.report)}</p>` : "<p><i>Not reached.</i></p>"}${(n?.asks || []).map((a) => `<p><b>Thom sent the host back for:</b> ${esc(a.asked)}</p>${a.answer ? `<p><small>${a.answered_at}</small><br>${esc(a.answer)}</p>` : "<p><i>No follow-up received.</i></p>"}`).join("")}${n?.check_error ? `<p><b>Thom's check failed:</b> ${esc(n.check_error)}</p>` : ""}`;
  const runs = Object.entries(db).sort((a, b) => b[1].created.localeCompare(a[1].created)).map(([id, p]) => {
    const company = p.side === "company";
    const topics = company ? (p.known ? COMPANY_TOPICS.NEXT : COMPANY_TOPICS.FIRST) : CLUSTERS;
    const ready = p.readiness ? `<h3>Can Thom start looking?</h3>${p.readiness.checks.map((c) => `<p><small>${c.at}</small><br>${c.ready ? "Ready." : `Not ready. Missing: ${esc(c.question)}`}</p>`).join("")}${(p.readiness.asks || []).map((a) => `<p><b>Thom asked:</b> ${esc(a.asked)}</p>${a.answer ? `<p><small>${a.answered_at}</small><br>${esc(a.answer)}</p>` : ""}`).join("")}${(p.readiness.check_errors || []).map((e) => `<p><b>Check failed</b> <small>${e.at}</small>: ${esc(e.error)}</p>`).join("")}${p.readiness.open ? `<p><b>Link given with this still open:</b> ${esc(p.readiness.open)}</p>` : ""}${p.readiness.floor_missing ? `<p><b>No link. Thom can't start without:</b> ${esc(p.readiness.floor_missing)}</p>` : ""}` : "";
    const status = [
      company ? `COMPANY${p.known ? ` (known: ${p.known}, subsequent role${p.known_at ? `, recognised later at ${p.known_at}` : ""})` : " (first time)"}` : "",
      p.link_given ? `link given ${p.link_given}` : "",
      company && p.confirmed ? `confirmed on the site ${p.confirmed}` : "",
      p.link_opened ? `link opened ${p.link_opened.length}x (first ${p.link_opened[0]})` : p.link_given ? "link not opened yet" : "",
    ].filter(Boolean).join(" · ");
    const clusters = topics.map((c, i) => block(`${i + 1}. ${esc(c.title)}`, (p.reports || []).find((r) => r.cluster === i + 1))).join("");
    const after = (p.after || []).map((n) => `<p><small>${n.at}</small><br>${esc(n.answer)}</p>`).join("");
    return `<section><h2>${p.created} <small>${id}</small></h2><p>Host (user agent): <code>${esc(p.host) || "unknown"}</code></p>${status ? `<p><b>${status}</b></p>` : ""}${company ? block("Opening: what the company said and shared", p.opening) : p.opening ? block("Opening reply", p.opening) : ""}${clusters}${ready}${after ? `<h3>Other calls</h3>${after}` : ""}</section>`;
  }).join("<hr>");
  res.send(`<!doctype html><meta charset=utf-8><title>Thom runs</title><style>body{font:15px system-ui;max-width:760px;margin:2em auto;padding:0 1em}h3{margin:1.2em 0 .2em;font-size:15px}p{margin:.2em 0;white-space:pre-wrap}small{color:#888;font-weight:normal}hr{margin:3em 0}</style><h1>Thom runs</h1><p><small>Stored on the server without a disk: a redeploy or restart wipes this page.</small></p>${runs || "<p>None yet.</p>"}`);
});

app.get("/", (_req, res) => res.send("Thom connector. MCP endpoint: /mcp"));
app.listen(PORT, () => console.log(`Thom connector on :${PORT}`));
