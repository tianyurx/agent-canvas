# Agent Canvas Preview MCP

`server.json` lists the read-only Agent Canvas Preview in the [MCP Registry](https://registry.modelcontextprotocol.io/) as `io.github.tianyurx/agent-canvas-preview`. The name keeps it apart from the unrelated `io.github.Modellix/agent-canvas`.

The package is the `Agent-Canvas-Preview.mcpb` asset of the [mcp-preview-v0.1.1 release](https://github.com/tianyurx/agent-canvas/releases/tag/mcp-preview-v0.1.1). It runs on Node 20.19+ on macOS, Windows and Linux, offers four read-only tools and ten bilingual examples, and needs no account. It makes no model calls, dispatches no tasks and writes nothing to the desktop app. Setup: [docs/mcp-preview](../../docs/mcp-preview/README.md).

The full workflow tools come with the desktop app (`universal-agent-canvas mcp`) and the chat plugin. They need an installed Agent Canvas, so they are not a registry package.

To publish a new version, upload the new `.mcpb` to a release, then update `version`, `identifier` and `fileSha256` here. The [publish workflow](../../.github/workflows/publish-canvas-mcp.yml) runs when this file changes on `main`.
