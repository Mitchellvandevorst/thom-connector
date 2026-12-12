# Thom connector (proof)

Minimal MCP server: can Thom steer a candidate conversation inside ChatGPT and Claude
and receive a usable profile? Two tools: `talk_to_thom` (opens) and `tell_thom` (called after every answer; Thom says what to do next). Candidate link: `/join/:id` (records opens).

- MCP endpoint: `/mcp` (Streamable HTTP, no auth)
- Profiles received: `/profiles?key=$VIEW_KEY`
- Env: `PORT`, `VIEW_KEY`, `DATA_FILE` (default `./profiles.json`)

```bash
npm install && npm start
```
