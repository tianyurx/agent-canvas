[简体中文](docs/README.zh-CN.md) · [Interactive tour](https://canvas.playrill.app/#handoff) · [Discord](https://discord.gg/HWZ74q8RAe) · [Feedback](mailto:jamestianyuzhou@gmail.com)

# Universal Agent Canvas

**Switch agents. Keep your place.**

Agent Canvas is a local desktop app for developers who split work across Conductor, Claude Code, Codex and other coding tools. Follow one task through its branches, conversations and shared files, even when the next step belongs to a different agent.

- **Find where work stopped.** Trace a wait back to the original message. Open a shared site or image to see which sessions touched it and how they’re linked.
- **Catch missing tools before switching.** For a Claude Code → Codex handoff in local Conductor on macOS, check for a missing MCP server or a changed skill before sharing a brief or importing the transcript.
- **Know what happened after sending.** Follow the reply back to the source, check an uncertain delivery before retrying and review the result against the task.


![A demo release across three branches, with a wait from review to exports](docs/branch-task.png)

*Demo data in local Conductor on macOS.* Follow the wait from **Review release checklist** to **Design release exports**. [Check the tools](docs/handoff-tools.png) before copying a brief. If you import a transcript, [review the destination and next message](docs/codex-continue.png) separately.

## Early Access

[**macOS · Apple Silicon DMG**](https://github.com/tianyurx/agent-canvas/releases/download/v0.17.0-ea.2/Agent-Canvas-0.17.0-macOS-arm64.dmg) · [**Windows x64 · ZIP with MSI**](https://github.com/tianyurx/agent-canvas/releases/download/v0.17.0-ea.2/Agent-Canvas-0.17.0-Windows-x64.zip) · [**Ubuntu 24.04 amd64 · ZIP with DEB**](https://github.com/tianyurx/agent-canvas/releases/download/v0.17.0-ea.2/Agent-Canvas-0.17.0-Ubuntu-24.04-amd64.zip) · [Terminal installation](INSTALL.md) · [Checksums](SHA256SUMS.txt)

The Mac DMG is **signed and notarized**. Windows MSI and Ubuntu DEB packages are **unsigned**. Download without signing in or joining a community. Check the hashes and open the DMG to drag the app into Applications, or extract the ZIP and verify the installer inside. Keep the included notices and respect system warnings. [Release details](https://github.com/tianyurx/agent-canvas/releases/tag/v0.17.0-ea.2) · [Agent guide](llms.txt) · [JSON](downloads.json)

Windows and Ubuntu support standalone sessions and the managed agent interface. Conductor actions and scoped agent file edits require macOS.

**Before opening the desktop app**, read [how local discovery works](docs/PRIVACY.md). Automatic setup checks are on by default and installed clients may contact their providers. Canvas cloud sign-in and sync are disabled in this edition.

## Run from source

Install Node.js 24, current stable Rust, the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS and the Tauri 2 CLI. From the repository root run

```sh
npm ci
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

Run `npm run dev` for the browser demo with sample data. Run `npm run desktop` for the native app with access to local files. Use a separate test account for sensitive environments. See [building and checking packages](docs/BUILD.md).

## Built on open source

[React Flow](https://github.com/xyflow/xyflow) draws the graph. [Vercel Skills](https://github.com/vercel-labs/skills) supplies a directory map for comparing skills. [Croner](https://github.com/Hexagon/croner) and [rrule](https://github.com/jkbrzt/rrule) calculate recurring schedules. [BlockRun router-core](https://github.com/BlockRunAI/router-core) classifies tasks. [Switchboard](vendor/switchboard/README.md) contributes routing rules and [Models.dev](docs/MODELS_DEV_LICENSE.txt) supplies indicative price data.

[Armadra](https://github.com/AMA-Link/Armadra), [Synapse](https://github.com/VishiATChoudhary/synapse) and [Showagent](https://github.com/aytzey/showagent) inspired the canvas, session links and handoff design. We are still testing recovery after interruptions and behavior on independent devices.

[Apache-2.0](LICENSE) applies to original project work. Dependencies and adapted material retain their own terms. [Attribution](NOTICE) · [Contributing](CONTRIBUTING.md) · [Security reports](SECURITY.md)
