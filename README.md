# Thom connector (proof)

Minimal MCP server: can Thom steer a candidate conversation inside ChatGPT and Claude
and receive a usable profile? Two tools: `talk_to_thom` (opens, asks consent) and `tell_thom` (the host reports what the person said on the current cluster; Thom stores it and hands out the next one). Test 3: seven onboarding clusters in a fixed order. Candidate link: `/join/:id` (records opens).

- MCP endpoint: `/mcp` (Streamable HTTP, no auth)
- Runs received, per cluster: `/profiles?key=$VIEW_KEY` (lost on every redeploy or restart: no disk)
- Env: `PORT`, `VIEW_KEY`, `DATA_FILE` (default `./profiles.json`), `ANTHROPIC_API_KEY` (Thom's check after each topic)

```bash
npm install && npm start
```
