# Thom connector (proof)

Minimal MCP server: can Thom steer a candidate conversation inside ChatGPT and Claude
and receive a usable profile? Two tools: `talk_to_thom` (opens and goes straight into the first topic) and `tell_thom` (the host reports what the person said on the current cluster; Thom stores it and hands out the next one). Test 3: seven onboarding clusters in a fixed order. Candidate link: `/join/:id` (records opens).

- MCP endpoint: `/mcp` (Streamable HTTP, no auth)
- Company connector (onboarding test, 21 Dec): `/company/mcp`, same two tools, six company topics from the first-time and subsequent-role specs (`company.mjs`). A company that names Lumora in its opening is loaded as known (test stand-in for a company account). Test ad: `/ads/sendara`.
- Account recognition proof (24 Dec): `/proof/mcp` (`account-proof.mjs`), sign-in with LinkedIn, log at `/proof/log?key=$VIEW_KEY`. Data in `/var/data/account-proof.json` when a disk is mounted there. LinkedIn return address: `/proof/linkedin/callback`. Test: `npm test`
- Runs received, per cluster: `/profiles?key=$VIEW_KEY` (lost on every redeploy or restart: no disk)
- Env: `PORT`, `VIEW_KEY`, `DATA_FILE` (default `./profiles.json`), `ANTHROPIC_API_KEY` (Thom's check after each topic), `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET` (account proof), `PROOF_DATA_FILE`

```bash
npm install && npm start
```
