# Preview a research team with Agent Canvas

[简体中文](README.zh-CN.md) · [Open in your browser](https://canvas.playrill.app/Agent-Canvas.html) · [Copy a prompt for Codex or Claude Code](https://canvas.playrill.app/#mcp-preview)

**Read-only MCP preview 0.1.1**. Inspect roles and dependencies, simulate the workflow and export a plan. The preview makes no model calls, dispatches no tasks and cannot save to the desktop app or schedule a run. Your chat client may charge for the conversation. Get separate approval before any live or paid action.

## Try it without installing

[Open the example](https://canvas.playrill.app/Agent-Canvas.html) and choose English at the top. In My research, enter a question, then click a role to see its dependencies. The four roles stay the same when the question changes. You can also [download the standalone HTML](https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/Agent-Canvas.html) and open it in your browser. This also works without a Mac client.

## Ask your client to set it up

On Mac, paste this into Codex or Claude Code. This preview and the [desktop app](../../INSTALL.md) are separate installations. For a download-only request, stop after verification.

```text
On my Mac, install the read-only Agent Canvas MCP preview. Set up a research team and show it to me in the browser. Verify the package first and wait for my approval before installing. Do not run models, tasks or schedules.
https://canvas.playrill.app/#mcp-preview
```

## Manual installation

### 1. Download and verify only

You need a plugin-capable Codex CLI or Claude Code CLI, plus Node.js 20.19 or later. The installer also checks for compatible bundled Node versions.

Run this in Terminal on Mac. It downloads the pinned ZIP, checks the size and SHA-256 and prints a new temporary directory on success. Stop if a check fails, the directory is missing or you see a system warning.

```sh
agent_canvas_preview_fetch() (
  set -eu
  [ "$(uname -s)" = Darwin ] || exit 1
  umask 077
  dir=$(mktemp -d "${TMPDIR:-/tmp}/agent-canvas-preview.XXXXXXXX") || exit 1
  cd "$dir" || exit 1
  curl -qfsSL --proto '=https' --proto-redir '=https' \
    -o Agent-Canvas-Preview.zip 'https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/Agent-Canvas-Preview.zip' || exit 1
  test "$(stat -f %z Agent-Canvas-Preview.zip)" = 806151 || exit 1
  printf '%s\n' '0b9ce608c6fe0831ce5542a1cec8d1f6ca9f2b460adf4a043a228c3fe5013eb8  Agent-Canvas-Preview.zip' | shasum -a 256 -c - >&2 || exit 1
  printf '%s\n' "$dir"
)
unset preview_dir
preview_dir=$(agent_canvas_preview_fetch) && printf '%s\n' "$preview_dir"
```

### 2. Confirm installation and select one client

Check the path and digest. Stop if extraction fails. Only after explicit approval, extract the ZIP in the same terminal. Review the script, then choose one of the two install commands below. Do not authorize paid calls.

```sh
cd "${preview_dir:?}" &&
  printf '%s\n' '0b9ce608c6fe0831ce5542a1cec8d1f6ca9f2b460adf4a043a228c3fe5013eb8  Agent-Canvas-Preview.zip' | shasum -a 256 -c - &&
  unzip -n Agent-Canvas-Preview.zip &&
  (cd Agent-Canvas-Preview && shasum -a 256 -c SHA256SUMS.txt)
```

**Codex**

```sh
sh Agent-Canvas-Preview/install.sh codex en
```

**Claude Code**

```sh
sh Agent-Canvas-Preview/install.sh claude en
```

The installer registers a local preview in ~/Applications/Agent-Canvas-Preview-0.1.1, connects to local MCP and opens a temporary team diagram in the browser. Delete that temporary page after use. Start a new chat to access the tools in your client. If a name conflicts, check the existing registration. Do not override it or disable security protections.

## Remove the preview

Only run the commands for your client. Remove the versioned folder once no client uses it.

**Codex**

```sh
codex plugin remove agent-canvas-preview@canvas-preview-local
codex plugin marketplace remove canvas-preview-local
```

**Claude Code**

```sh
claude mcp remove agent-canvas-preview --scope user
```

## Other options

The optional [install-preview.sh](https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/install-preview.sh) replaces the ZIP steps. Download the script, compare the result of shasum -a 256 install-preview.sh with the digest below and inspect it first. It checks the same ZIP’s size and hash. Type INSTALL only if you choose to install. Use one method. The Claude Desktop MCPB is unsigned. Only install it manually if your organization permits it.

`6d3eeff8678d0604ddd9e05d477e4973efd04a6d7430f2b3ee60b87627f47a18  install-preview.sh`

## Files and checksums

[Preview download manifest](https://canvas.playrill.app/mcp-preview.json)

[Preview release](https://github.com/tianyurx/agent-canvas/releases/tag/mcp-preview-v0.1.1) · [Agent-Canvas-Preview.zip](https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/Agent-Canvas-Preview.zip) · [Agent-Canvas-Preview.mcpb](https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/Agent-Canvas-Preview.mcpb) · [Agent-Canvas.html](https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/Agent-Canvas.html) · [agent-canvas-mcp-0.1.1-source.zip](https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/agent-canvas-mcp-0.1.1-source.zip) · [SHA256SUMS.txt](https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/SHA256SUMS.txt)

Use Agent-Canvas-Preview.zip for local MCP installation and agent-canvas-mcp-0.1.1-source.zip for the preview source. GitHub’s automatic source archives contain the full public repository. Desktop installers have their own manifest and checksums.
