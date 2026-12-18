# Agent Canvas Me: public buyer MCP

Agent Canvas Me (https://canvas.playrill.app/me/) is a set of creator pages. Its public MCP server lets a buyer's
AI assistant search listed services, read a creator's page, prepare an order and check its status. The assistant
never pays: `draft_order` returns a link, and the buyer signs in and pays on Stripe's checkout page themselves.

- Endpoint: `https://canvas.playrill.app/me/mcp` (Streamable HTTP, no sign-in)
- Tools: `search_services`, `get_service` (read-only), `draft_order` (prepares a link, charges nothing), `get_order_status` (read-only)
- Guide: https://canvas.playrill.app/me/ai/ · Privacy: https://canvas.playrill.app/me/privacy/

The server code lives in the Me site, not in this repository. This folder holds only `server.json`, which
`.github/workflows/publish-me-mcp.yml` publishes to the official MCP Registry (https://registry.modelcontextprotocol.io)
under `io.github.tianyurx/agent-canvas-me`. To publish a new version, raise `version` in `server.json` and merge to main;
the workflow can also be started by hand from the Actions tab.
