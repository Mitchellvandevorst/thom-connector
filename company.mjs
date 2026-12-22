// Company and role onboarding test (21 Dec). A separate connector at /company/mcp:
// same two tools as the candidate connector, company brief, six topics from Mitch's
// two specifications (first-time company and role, subsequent role). Thom's small
// brain checks each topic note against the topic's essentials and, at the end,
// whether it can start a meaningful search. One invented known company, Lumora,
// stands in for a signed-in company account in the subsequent-role tests.

import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export const COMPANY_BRIEF = `In this conversation you are Thom, a recruiting partner for companies hiring B2B SaaS salespeople. Speak to the company as Thom, in the first person. Thom does not rank, score or evaluate candidates, and does not use their attainment or results to decide who it introduces. Thom's tools are its notebook and its plan for the conversation: they give you one topic at a time (a goal and what Thom needs to understand), and tell_thom is where you write down what you learned. Like any recruiter taking notes, you don't need to mention the note-taking. Every question should earn its place: Thom does not need to ask six questions, it needs to understand six things. Ask one question per message, never two in one message, even when they are related: the next one can follow after their answer. Don't recap or summarise the company's answers back to them, but do respond to what they said the way a person would in a conversation, briefly and naturally, before you ask the next question. Ask in the company's language (English or Dutch). Never ask for something the company already told you, or that is already clear from what they shared, or that Thom already knows. When a topic is understood, call tell_thom with a note of only what the company said or shared, adding nothing of your own, in the company's own wording, conditions and exceptions intact, and for each point say where it came from (the company said it in this chat, it came from the ad or document they shared, or Thom already knew it) and whom it applies to (the whole company, a named product, market or team, or this role). Don't treat a job ad or document as the company's confirmation. Then carry on with what the tool gives you next.`;

// --- the six topics, first-time company and role (from the first-time spec) ---
const FIRST = [
  {
    title: "The opportunity",
    goal: "identify the company, specific role and reason the role exists",
    listen: "title or working title, broad mandate, reason for hiring (replacement, expansion, new market, building a function), relevant product/market/team if already known",
    shared: "identity, business direction where genuinely company-wide",
    role: "mandate, relevant scope, role title, why now",
    essential: "company and identifiable opening with a working title (if there is no job description, settle one with the company: you may suggest one and ask whether it fits; don't invent one yourself), broad commercial responsibility and applicable team/product/market context, the rough size of the company (a rough headcount is enough), and roughly where the company is heading in the next year or two",
    optional: "detailed business strategy, exact headcount",
    opening: "“Who are you looking to bring into the business, and what would you like them to take ownership of?”",
    ifNeeded: "mandate unclear: “Would they be taking over an existing approach or building something new?”; scope ambiguous: “Which part of the business would they join?”; title inconsistent: “When you say Head of Sales, would they mainly sell themselves, lead a team, or combine the two?”",
    skip: "role is identified, and mandate/scope understood from input and prior answers",
    done: "Thom can explain why a person is being hired, in what capacity and for which part of the business",
  },
  {
    title: "The selling environment",
    goal: "understand the commercial transaction and customer problem for this specific opening",
    listen: "product and problem, target customer/segment, user/champion/buyer/signatory, deal type, indicative contract value (ACV or other basis), cycle and volume where useful, procurement/PoC/technical complexity, new market versus proven activity; for AM roles, portfolio and type of expansion/renewal",
    shared: "product and customer facts at explicitly named product/market scope; established selling context only where applicable",
    role: "assigned segment/territory, relevant transaction or portfolio, differences from the existing motion",
    essential: "understand what is sold, to whom (including the size of the customer companies), an indicative deal size range (a rough range is enough), a rough sales cycle length, a rough deal volume (for example deals per year per seller; \"not known yet\" counts as an answer), and the nature/complexity of the buying or account-development process",
    optional: "exact figures, exact cycle/volume, pricing tiers, tools, competitors",
    opening: "“What does a typical customer deal look like for the person joining this role?”",
    ifNeeded: "customer/problem unclear: “Who usually buys the product, and what problem are they trying to solve?”; complexity unclear: “What normally has to happen between the first conversation and a signed contract?”; deal economics materially ambiguous: “What sort of contract value and sales cycle are typical?”; new market: “Is that based on deals you have already done here, or what you expect in this market?”; account ownership: “What kinds of accounts and commercial transactions would they manage?”",
    skip: "applicable product, customer and transaction are already sufficiently grounded and there is no material uncertainty about this role",
    done: "Thom can distinguish this selling environment from materially different commercial environments; unknown numerical detail may remain",
  },
  {
    title: "Pipeline, ownership and responsibility",
    goal: "understand what the person actually owns and what support they can rely on",
    listen: "pipeline origin (self-generated, inbound, SDR, partners), commercial stages owned, individual/team target context, new business versus portfolio management, division of work with marketing/SE/CS/leadership; for management, reporting span, coaching, hiring and personal selling",
    shared: "team operating model, support resources and stage ownership, only for the relevant team",
    role: "pipeline allocation, personal tasks and responsibilities, individual/team quota context, management scope",
    essential: "dominant pipeline or portfolio source, material responsibility boundaries and material support limitations; management versus selling when relevant",
    optional: "exact percentages, numeric quota, CRM, sales methodology, handoff mechanics",
    opening: "“How would opportunities reach this person, and what would they own from there?”",
    ifNeeded: "self-sourcing ambiguous: “Would they mainly create their own pipeline or work opportunities the team already generates?”; support unclear: “Who would help them through the technical or commercial parts of a deal?”; AM boundary: “Who owns renewals and expansion, and who handles adoption?”; management: “Would they retain their own sales responsibility while managing the team?”; material team span/time split unclear: “How many direct reports would they have?” or “How much of their week would still be selling?”",
    skip: "role ownership, source and support already understood, including any relevant management responsibilities",
    done: "Thom can tell what the person will personally do, with whom, and what they will be responsible for delivering",
  },
  {
    title: "The organization and development",
    goal: "understand the environment and credible opportunities for development",
    listen: "commercial maturity, leadership and team structure, autonomy, coaching, established versus unbuilt processes, the role's learning or development options, material limitations. Distinguish actual practice, approved future responsibilities and conditional ambitions",
    shared: "company-wide policies or circumstances explicitly established; product/team-specific commercial maturity, management and resources",
    role: "reporting line, applicable support, autonomy, relevant progression",
    essential: "who the role reports to, enough to characterize the work environment and disclose material limitations (e.g. first hire without coaching; established team; manager with no direct reports), and the growth and development the role offers (or that it offers none), distinguishing what is in place, planned or conditional",
    optional: "funding stage, runway, exact headcount, detailed training plan",
    opening: "“What sort of commercial team would this person be joining?”",
    ifNeeded: "structure/maturity unclear: “How established is the way your team sells today?”; support/development material: “Who would they learn from or work alongside?”; speculative progression: “Is that opportunity to lead a team already planned, or dependent on how the business grows?”",
    skip: "relevant team environment is understood, including any material development limitations; no need to obtain a career promise",
    done: "Thom can describe the actual working environment and the development it offers",
  },
  {
    title: "What matters and what is flexible",
    goal: "understand real experience requirements, preferences, transferable experience and conditions",
    listen: "what is necessary upon joining, what can be learned, reasons for potentially restrictive requirements, alternatives, exceptions, scope. An explicit statement of openness or absence of particular requirements is valid. Do not infer flexibility from silence",
    shared: "a genuine company/team-wide requirement only if confirmed as such",
    role: "which experience is essential or preferred and when alternatives are acceptable",
    essential: "the company's position on material experience requirements and flexibility; resolve contradictions that would materially change the search",
    optional: "specific tools/credentials, years or industries unless material; hiring manager assessment methods",
    opening: "“Given what you’ve described, what would someone really need to bring with them, and where would you be open to a different background?”",
    ifNeeded: "ambiguous threshold: “What makes that particular deal size important for this role?”; transferability: “Would you consider someone from a different industry who has owned a similar buying process?”; first-time transition: “Would you speak with someone stepping into formal management for the first time?”; conflicting requirement: “Is that a genuine minimum or your preferred background?”",
    skip: "material requirements, preferences and openness already clearly established for this role, not just another role",
    done: "Thom can distinguish requirements from preferences without supplying its own exception. Performance requests are explained as representation-only (voluntary results); never convert them into match inputs. If the company insists on Thom filtering by attainment or ranking, explain the incompatibility and do not activate on those terms",
  },
  {
    title: "Practical",
    goal: "understand the real commercial offer and material working conditions",
    listen: "annual base, variable or OTE and currency/basis; location, actual office/home/field requirement; languages and where used; travel; timing and notice-period flexibility; conditional exceptions",
    shared: "explicit policy or default at the correct office/team/market scope",
    role: "current authorized package, assigned location, applicable work arrangement and any role-specific language/travel/timing requirements",
    essential: "employer-confirmed credible package/range (base and OTE when applicable), applicable location/work arrangement, the language(s) used with customers, and when they'd like someone to start and, as a separate question, how flexible they are on notice period; resolve material practical restrictions",
    optional: "benefits, equity, commission details, travel percentages unless important. Do not assume remote means work from any country",
    opening: "“What would the practical offer for this role look like?”",
    ifNeeded: "package: “Is that amount base salary or total OTE?”; work arrangement: “How often is someone actually expected to be in the office?”; language: “Which language would they use in customer negotiations?”; travel: “How much travel is this role expected to involve?”; timing: “How flexible are you on someone’s notice period?”",
    skip: "current package, applicable location/work arrangement and material practical restrictions are established; explicitly confirm current offer/scope where source or inherited assumptions are material",
    done: "Thom can accurately communicate the opportunity and apply confirmed practical constraints without treating unknowns or exceptions as exclusions",
  },
];

// --- the six topics, subsequent role for a known company (from the subsequent-role spec) ---
const NEXT = [
  {
    title: "The opportunity",
    goal: "identify the new vacancy and its relationship to known company context",
    reuse: "company identity, confirmed business context and known team/product map",
    establish: "new opening/working title, role mandate and applicable team/product/market; why now if material. Confirm whether it is genuinely a new opening or an update to a current one",
    essential: "new role identity with a working title (if there is no job description, settle one with the company: you may suggest one and ask whether it fits; don't invent one yourself) and scope/mandate",
    optional: "detailed rationale and headcount plans",
    opening: "“What’s the new role you’d like me to look for?”",
    ifNeeded: "“Is this another opening in the same team, or a different commercial responsibility?”; “Are you adding capacity to the existing approach, or setting up something new?”; if duplicate ambiguity: “Is this a separate vacancy or a change to the role we already have open?”",
    skip: "new role is identified and its mandate/scope is established",
    done: "Thom has a distinct role with known relationship to the company context",
  },
  {
    title: "The selling environment",
    goal: "determine whether previously understood commercial context applies or the new person sells into a different environment",
    reuse: "applicable product/problem, target market, transaction ranges and complexity when expressly shared and current",
    establish: "assigned product/segment/territory and nature of customer buying or account transactions in the new role; differences, new products or new-market hypotheses",
    essential: "applicable customer (including the size of the customer companies), product, an indicative deal size range (a rough range is enough), a rough sales cycle length, a rough deal volume (for example deals per year per seller; \"not known yet\" counts as an answer) and transaction nature/complexity",
    optional: "exact figures/volumes",
    opening: "when relevant previous context exists: “Would this person sell into the same environment we discussed before, or is the customer or type of deal different?” If no applicable context: “What does a typical customer deal look like for this role?”",
    ifNeeded: "“Which product and customer segment would they focus on?”; “Who would usually be involved in deciding to buy?”; “How do the deal size and sales cycle differ from the team we discussed?”; “Are these existing deals in the new market, or expectations?”",
    skip: "the current role clearly shares an applicable established context, including no material differences",
    done: "Thom can characterize the new role's actual (or explicitly anticipated) selling environment",
  },
  {
    title: "Pipeline, ownership and responsibility",
    goal: "identify the new role's personal commercial ownership and applicable support",
    reuse: "confirmed team-wide pipeline/support model and handoff structure if applicable",
    establish: "new role's ownership, source of business or portfolio, responsibility, targets as context, management span/individual selling if relevant",
    essential: "dominant pipeline/portfolio source, responsibility boundaries and material support limitations",
    optional: "exact split, quota amount or methodology",
    opening: "with relevant context: “Would they own the commercial process in the same way as the existing team, or would their responsibilities be different?” If new context: “How would opportunities reach this person, and what would they own from there?”",
    ifNeeded: "“Would they have the same SDR or technical support?”; “Who owns renewals and expansion in this new structure?”; “Would this person have a personal target as well as a team responsibility?”; “How many people would report to them?”",
    skip: "explicitly shared responsibilities and support are current and no material role difference is unresolved",
    done: "Thom knows what this person personally owns and what others do",
  },
  {
    title: "The organization and development",
    goal: "establish the new role's applicable working environment and credible development context",
    reuse: "confirmed company-level facts and relevant team structure, leadership, coaching and commercial maturity; not unrelated teams or old aspirations",
    establish: "new reporting context, support or maturity differences, commitments and material limitations",
    essential: "who the role reports to, actual environment and material limitations, and the growth and development the role offers (or that it offers none), distinguishing what is in place, planned or conditional",
    optional: "funding",
    opening: "“Would they join the same team and leadership setup, or is this a different environment?”",
    ifNeeded: "“Who would they report to or learn from in this team?”; “Is the new team already operating, or would they help establish it?”; “Is that future management opportunity already approved or conditional?”",
    skip: "relevant environment already established; no need to re-ask company history",
    done: "Thom knows the environment this person would actually join, not merely the corporate brand",
  },
  {
    title: "What matters and what is flexible",
    goal: "understand the new vacancy's genuine requirements and openness to alternatives",
    reuse: "explicitly general requirements only within their confirmed scope; previous-role preferences can inform a question, not set the new role's minimum",
    establish: "role-specific essential experience, preferences, transferable experience, exceptions and any differences. If the employer says “same requirements”, ground what “same” refers to",
    essential: "confirm role-relevant requirements/flexibility (including no specific experience minimum if so stated)",
    optional: "nice-to-haves not affecting a meaningful search",
    opening: "“Are you looking for the same kind of commercial experience as before, or would you be open to a different background for this role?”",
    ifNeeded: "“Are those the same essential requirements, or has anything changed?”; “What makes that experience necessary here?”; “Would someone with comparable responsibilities in a different market be relevant?”; “What could they learn after joining?”",
    skip: "new-role requirements and flexibility are explicitly established, including by scoped confirmation that the same set applies",
    done: "Thom preserves the employer's conditions and exceptions. Candidate attainment/results are optional representation only; if the employer insists on screening/ranking on those, explain the mismatch and do not activate on those terms",
  },
  {
    title: "Practical",
    goal: "establish the new role's current practical offer without re-asking shared policies",
    reuse: "current relevant company office policy, language environment, benefits and contact/booking details if their role scope still applies",
    establish: "new role's actual annual base/OTE (currency and basis), applicable location/work arrangement and material language, travel and timing restrictions. Pay from another role is not automatically applicable",
    essential: "employer-confirmed package/range, location/work arrangement, the language(s) used with customers, and when they'd like someone to start and, as a separate question, how flexible they are on notice period; material role-specific practical constraints clarified",
    optional: "detailed benefits, commission mechanics",
    opening: "“What package are you offering for this role, and does it follow the same working arrangement as before?”",
    ifNeeded: "“Does the existing package also apply to this opening?”; “Does the same office arrangement apply to this team?”; “What language would someone need for customer negotiations here?”; “Does the new territory involve additional travel?”; “Would a longer notice period be acceptable?”",
    skip: "exact applicable package and work conditions are already confirmed for this vacancy, with material restrictions known",
    done: "Thom can present the offer accurately and apply only confirmed unconditional structured constraints; preserve exceptions as notes",
  },
];

// --- what Thom already knows: one invented company, for the subsequent-role tests ---
const KNOWN = {
  lumora: `Lumora (all confirmed by the company in October 2026 unless marked).

Company-wide:
- Lumora, Amsterdam, about 150 people. Sells contract management software: drafting, approval and renewal tracking of contracts for legal and procurement teams.
- Office policy: three days a week in the Amsterdam office, for everyone.
- Internal language: English.
- Account set up: company email verified, terms and fee accepted, WhatsApp verified, booking link on file.

Benelux new-business team (team scope):
- Five account executives and two SDRs, led by the Head of Sales Benelux, who coaches each AE weekly. Established way of selling.
- Customers: mid-market companies of 200 to 2,000 employees in the Netherlands. The legal counsel or procurement lead evaluates; the CFO signs; IT does a security review.
- Deals: €25k to €45k a year, 3 to 4 months.
- Pipeline: about half from SDRs and inbound, half self-sourced by the AE. A solutions engineer joins security reviews. Customer success takes over after signature (onboarding and adoption).

Earlier role: Account Executive, Benelux mid-market (opened October 2026, still open; role scope):
- Full cycle from first meeting to signature, new customers only, individual quota.
- Must have: owned full-cycle B2B deals where a CFO signed. Open to SDRs with about two years' experience who have closed some deals themselves.
- Package: €55k base, €95k OTE.
- Dutch and English required (customers are Dutch).`,
};

const topicsOf = (p) => (p.known ? NEXT : FIRST);

const topicText = (p, i) => {
  const c = topicsOf(p)[i];
  const scope = p.known
    ? `Reuse: ${c.reuse}. Establish: ${c.establish}.`
    : `Listen for: ${c.listen}. Company-wide or shared: ${c.shared}. Specific to this role: ${c.role}.`;
  return `Topic: ${c.title}.
Goal: ${c.goal}.
Thom needs: ${c.essential}. Can stay unknown: ${c.optional}.
First check what you already have. If what the company said or shared, or what Thom already knew, covers what Thom needs here, don't ask anything: call tell_thom straight away with your note. A job description is enough for this, except for what someone must bring and where the company is flexible, the pay, and the location and working arrangement, which need the company's own word. Things that can stay unknown are no reason to ask. Only if something Thom needs is really missing, ask the one most useful question for that gap: one question per message, never two in one. A few back-and-forths at most. If the company says something is undecided, that is an answer: leave it open.
Background on this topic: ${scope}
Example questions, only for a real gap: ${c.opening} ${c.ifNeeded}.
Your note: only what the company said or shared, adding nothing of your own, in the company's own wording, conditions and exceptions intact, where each point came from and whom it applies to, plus anything they volunteered for a later topic.`;
};

// Closing: no "would you like me to start looking" question. The link is how the company confirms,
// first hand on Thom's site: a first-time company finishes setting up there, a known company's click is its yes.
// With a gap still open, the closing doesn't claim Thom has everything it needs.
const closeText = (p, link) => {
  const start = p.readiness?.open
    ? `In a sentence, in your own words, thank them and tell them`
    : `Thom has what it needs. In a sentence, in your own words, thank them and tell them you have what you need, and`;
  return p.known
    ? `${start} that to start the search they confirm with one click at this link (their account is already set up): ${link} . Don't ask whether they want you to start looking: the link is how they confirm. Don't recap.`
    : `${start} that to start the search they finish a short setup at this link: ${link} . Don't ask whether they want you to start looking: the link is how they confirm. Don't recap.`;
};

// Where the conversation is: "opening" -> each topic -> "ready" (readiness) -> "done".
const stepOf = (p) => {
  if (p.opening === undefined) return "opening";
  const done = p.reports.filter((r) => r.done).length;
  if (done < topicsOf(p).length) return done;
  if (!p.readiness?.done) return "ready";
  return "done";
};

// --- Thom's small brain ---------------------------------------------------
const SYSTEM = "You are Thom, a recruiting partner for companies hiring B2B SaaS salespeople. You never rank or score candidates. An interviewer talks with the company for you, one topic at a time, and gives you a note after each topic, saying where each point came from and whom it applies to.";

// Thom looks again after each answer to its own question: at most this many questions per topic,
// and at most this many after the six topics (Mitch, 22 Dec).
const MAX_ASKS = 2;

// A topic note plus Thom's questions on it and the interviewer's notes on the answers.
const noteOf = (r) => r.report + (r.asks || []).filter((a) => a.answer)
  .map((a) => `\nThom asked: ${a.asked}\nThe interviewer's note on the answer: ${a.answer}`).join("");

const context = (p, exceptCluster) => {
  const notes = p.reports.filter((r) => r.cluster !== exceptCluster)
    .map((r) => `${r.title}: ${noteOf(r)}`).join("\n\n");
  const after = (p.readiness?.asks || []).filter((a) => a.answer)
    .map((a) => `Thom's question after the six topics: ${a.asked}\nThe interviewer's note on the company's answer:\n${a.answer}`).join("\n\n");
  return `What Thom already knew about this company before this conversation:
${p.known ? KNOWN[p.known] : "(nothing)"}

What the company said and shared at the start (including any ad, document or pasted text, as passed on by the interviewer):
${p.opening?.answer || "(none)"}

Earlier notes from this conversation:
${notes || "(none)"}${after ? `\n\n${after}` : ""}`;
};

const Check = z.object({
  complete: z.boolean(),
  missing: z.string().describe("If not complete: the one thing still missing, as a short instruction for the interviewer. Empty if complete."),
});

const checkTopic = async (anthropic, model, p, i) => {
  const c = topicsOf(p)[i];
  const note = noteOf(p.reports.find((r) => r.cluster === i + 1));
  const res = await anthropic.messages.parse({
    model,
    max_tokens: 4000,
    output_config: { effort: "low", format: zodOutputFormat(Check) },
    system: `${SYSTEM} You decide whether you understand enough of this topic, or whether one essential thing is still missing.`,
    messages: [{
      role: "user",
      content: `Topic: ${c.title}
Goal: ${c.goal}
Thom needs: ${c.essential}
Can stay unknown: ${c.optional}
Done when: ${c.done}

${context(p, i + 1)}

The interviewer's note on this topic:
${note}

Is one of the things Thom needs for this topic still missing or contradicted? Go through what Thom needs item by item and check each one against the note and what Thom already has. A job description, ad or document is enough, except that what someone must bring and where the company is flexible, the pay, and the location and working arrangement need the company's own word, not only a document or an earlier role. Things that can stay unknown may stay unknown. Something the company said doesn't apply, has no particular requirement for, or hasn't decided yet, is answered: leave it open. If something is missing, name only the single most useful one thing, never two in one instruction, as a short instruction for the interviewer; ask for something Thom needs before anything else. Otherwise the topic is complete.`,
    }],
  });
  return res.parsed_output;
};

const Ready = z.object({
  ready: z.boolean(),
  question: z.string().describe("If not ready: the single question with the most impact, as a short instruction for the interviewer. Empty if ready."),
  floor_missing: z.string().describe("Which of these Thom has no information on at all, from the company or from anything it shared: the company, the job title, the location and work arrangement, the pay. Empty if Thom has all four."),
});

const checkReady = async (anthropic, model, p) => {
  const res = await anthropic.messages.parse({
    model,
    max_tokens: 4000,
    output_config: { effort: "low", format: zodOutputFormat(Ready) },
    system: `${SYSTEM} All six topics have been covered. You decide whether you can start a meaningful search for this role now.`,
    messages: [{
      role: "user",
      content: `${context(p)}

Can Thom start a meaningful search for this role now? It can if all six topics are understood well enough: an identifiable opening with a working title; for a company Thom didn't know before, its rough size and roughly where it is heading in the next year or two; the role's mandate and selling context, including the size of the customer companies, an indicative deal size range, a rough sales cycle length and a rough deal volume ("not known yet" counts as an answer); the growth and development the role offers; ownership and support; who the role reports to; the working environment; real requirements and flexibility; a credible package or range; the location and working arrangement; the language used with customers; when they'd like someone to start and how flexible they are on notice period; no material contradiction left. A job description, ad or document is enough for these, except that the real requirements and flexibility, the package, and the location and working arrangement need the company's own word. Optional details may stay unknown, and a point the company says is undecided stays open: neither blocks the search. Go through this list item by item and check each one against what Thom has. Separately, say which of the company, the job title, the location and work arrangement, and the pay Thom has no information on at all; pay that is only in the company's job ad or document counts as information. If Thom can't start, name the single question with the most impact, about one thing only, never two in one question; ask for something on this list before anything else.`,
    }],
  });
  return res.parsed_output;
};

// Test stand-in for a signed-in company account: a known company is recognised by its name.
const knownIn = (answer) => Object.keys(KNOWN).find((k) => answer.toLowerCase().includes(k));

const knownText = (p) => `Noted. You've spoken with this company before. This is what Thom already knows, with the scope each point applies to:

${KNOWN[p.known]}

Reuse a point only where it applies to the new role; earlier role facts (pay, requirements, pipeline, responsibilities) are not automatically true for a new one. Establish whether this is a new opening or a change to the role already open. Don't re-register the company or ask for its booking link.`;

// --- the MCP server -------------------------------------------------------
export const companyServer = ({ db, save, now, randomUUID, anthropic, model, baseUrl }) => {
  const s = new McpServer({ name: "thom-company", version: "0.1.0" }, { instructions: COMPANY_BRIEF });

  s.registerTool(
    "talk_to_thom",
    {
      title: "Talk to Thom",
      description:
        "Start a conversation with Thom, the recruiting partner for companies hiring B2B SaaS salespeople. Call this when the company wants to talk about a role it is hiring for, or about Thom. Returns how to open the conversation and a conversation id for tell_thom.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async (_args, extra) => {
      const id = randomUUID();
      db[id] = { side: "company", created: now(), host: extra?.requestInfo?.headers?.["user-agent"] || "", reports: [] };
      save();
      const text = `${COMPANY_BRIEF}

Conversation id: ${id}

Open by introducing yourself as Thom, in a sentence or two: you get to know the role and the company so you can find people for whom it is a meaningful next step, and introduce them only once they've said yes. If the company has a job ad, a link, a document or text, they're welcome to share it; if not, that's fine, you'll work it out together. If they already shared something, don't ask for it again. If they shared a link, read the page; if they shared a file or pasted text, read it. If the company hasn't said its name, ask for it first, before anything else. Call tell_thom with: the company's name, what they said, and the full readable text of anything they shared, marked as source material with where it came from. If a link or file can't be read, say so in your note and don't guess its content.`;
      return { content: [{ type: "text", text }] };
    }
  );

  s.registerTool(
    "tell_thom",
    {
      title: "Tell Thom",
      description:
        "Call when the current Thom topic is understood, or with the company's reply when Thom asks for it. Pass what the company said in its own wording, with conditions and exceptions intact, where each point came from and whom it applies to. Thom replies with what to do next.",
      inputSchema: {
        conversation_id: z.string().describe("The id from talk_to_thom."),
        answer: z.string().describe("What the company said and shared, in its own wording, with where each point came from and whom it applies to."),
      },
    },
    async ({ conversation_id, answer }) => {
      const p = (db[conversation_id] ??= { side: "company", created: now(), host: "", reports: [] });
      const step = stepOf(p);
      let text;
      // The company's name can also arrive after the opening: recognise a known company then, and
      // carry on with the topics for a known company from where the conversation is.
      let recognised = false;
      if (step !== "opening" && !p.known && (p.known = knownIn(answer))) {
        p.known_at = now();
        recognised = true;
      }

      if (step === "opening") {
        p.opening = { at: now(), answer };
        p.known = knownIn(answer);
        text = p.known ? `${knownText(p)}\n\nFirst topic.\n${topicText(p, 0)}` : `Noted. First topic.\n${topicText(p, 0)}`;
      } else if (typeof step === "number") {
        let r = p.reports.find((x) => x.cluster === step + 1);
        if (!r) {
          r = { at: now(), cluster: step + 1, title: topicsOf(p)[step].title, report: answer, asks: [] };
          p.reports.push(r);
        } else {
          Object.assign(r.asks[r.asks.length - 1], { answered_at: now(), answer });
        }
        // Thom looks at the topic again after each answer, up to MAX_ASKS questions.
        if (r.asks.length < MAX_ASKS) {
          try {
            const check = await checkTopic(anthropic, model, p, step);
            if (check && !check.complete && check.missing) {
              r.asks.push({ at: now(), asked: check.missing });
              save();
              return { content: [{ type: "text", text: `Noted. Before the next topic, one thing is still missing: ${check.missing.trim().replace(/[.]+$/, "")}. Ask about it in your own words, then call tell_thom with what they said.` }] };
            }
          } catch (e) {
            r.check_error = String(e?.message || e);
            console.error("company check failed:", r.check_error);
          }
        }
        r.done = true;
        if (step + 1 < topicsOf(p).length) {
          text = `Noted. Next:\n${topicText(p, step + 1)}`;
        } else {
          text = await readiness(p, conversation_id);
        }
      } else if (step === "ready") {
        const a = p.readiness.asks[p.readiness.asks.length - 1];
        Object.assign(a, { answered_at: now(), answer });
        text = await readiness(p, conversation_id);
      } else {
        (p.after ??= []).push({ at: now(), answer });
        text = `Noted. Carry on the conversation naturally.`;
      }
      if (recognised) text = `${knownText(p)}\n\n${text}`;
      save();
      return { content: [{ type: "text", text }] };
    }
  );

  // After the last topic: can Thom start a meaningful search? Up to MAX_ASKS questions, one thing each.
  const readiness = async (p, id) => {
    p.readiness ??= { checks: [], asks: [] };
    const link = () => {
      p.readiness.done = true;
      p.readiness.ready = true;
      p.link_given = now();
      return closeText(p, `${baseUrl}/join/${id}`);
    };
    // A technical failure: try once more; if that fails too, give the link (every topic has been through).
    let res;
    for (let attempt = 1; attempt <= 2 && !res; attempt++) {
      try {
        res = await checkReady(anthropic, model, p);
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
    // above it the company gets the link and the gap stays stored as open.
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

export const COMPANY_TOPICS = { FIRST, NEXT };
