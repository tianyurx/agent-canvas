# 用 Agent Canvas 预览科研团队

[English](README.md) · [直接在浏览器打开](https://canvas.playrill.app/Agent-Canvas.html) · [复制给 Codex 或 Claude Code](https://canvas.playrill.app/zh.html#mcp-preview)

**只读 MCP 预览 0.1.1** 可以查看分工和依赖、模拟流程、导出结果。预览工具本身不运行模型、不发送任务、不保存到桌面版，也不设置定时。聊天客户端本身可能计费。任何真实执行或付费操作都需要另外确认。

## 不安装也能试

[打开示例](https://canvas.playrill.app/Agent-Canvas.html)，选择「我的课题」填入问题，再点角色查看依赖。问题只改变目标，四个角色保持不变。也可以[下载独立 HTML](https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/Agent-Canvas.html) 后在浏览器打开。没有安装 Mac 客户端时，也可以使用此入口。

## 让客户端帮你安装

在 Mac 上把下面的指令粘贴给 Codex 或 Claude Code。预览和[桌面应用](../INSTALL.zh-CN.md)分别安装。只想下载时，核验后就停下。

```text
帮我在 Mac 上安装 Agent Canvas 的只读 MCP 预览版，搭一个科研团队并在浏览器打开给我看。请先检查安装包，等我确认后再安装。不要调用模型、执行任务或设置定时。
https://canvas.playrill.app/zh.html#mcp-preview
```

## 自己安装

### 1. 只下载和校验

需要支持插件的 Codex 或 Claude Code 命令行，以及 Node.js 20.19 或以上版本。安装器也会检查兼容的内置 Node。

在 Mac 终端运行以下命令。只下载固定版本的 ZIP，核对大小及 SHA-256，成功后显示临时目录。核验失败、出现系统警告或没有显示目录时停止。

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

### 2. 确认后只选一个客户端

核对临时目录和摘要，解压失败时停止。用户明确同意安装后，才在同一个终端解压。检查脚本，再选下方一条安装指令。不要授权付费调用。

```sh
cd "${preview_dir:?}" &&
  printf '%s\n' '0b9ce608c6fe0831ce5542a1cec8d1f6ca9f2b460adf4a043a228c3fe5013eb8  Agent-Canvas-Preview.zip' | shasum -a 256 -c - &&
  unzip -n Agent-Canvas-Preview.zip &&
  (cd Agent-Canvas-Preview && shasum -a 256 -c SHA256SUMS.txt)
```

**Codex**

```sh
sh Agent-Canvas-Preview/install.sh codex zh-CN
```

**Claude Code**

```sh
sh Agent-Canvas-Preview/install.sh claude zh-CN
```

安装器会在 ~/Applications/Agent-Canvas-Preview-0.1.1 注册本地预览工具，连接本机 MCP 并用浏览器打开一张临时团队图。预览文件可在用完后删除。要在客户端调用工具，请新开对话。若同名注册冲突，请先检查现有配置。不要覆盖或关闭系统保护。

## 移除

只运行对应客户端的命令。确认没有客户端再使用该目录后，才移除上述版本目录。

**Codex**

```sh
codex plugin remove agent-canvas-preview@canvas-preview-local
codex plugin marketplace remove canvas-preview-local
```

**Claude Code**

```sh
claude mcp remove agent-canvas-preview --scope user
```

## 可选方式

可选的 [install-preview.sh](https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/install-preview.sh) 可以代替 ZIP 步骤。先下载脚本，用 shasum -a 256 install-preview.sh 核对下方摘要并审阅内容。脚本会下载同一份 ZIP 并校验大小和摘要。只有本人决定安装时才输入 INSTALL。无需重复运行两套流程。MCPB 为未签名的 Claude Desktop 扩展，仅在组织允许时手动使用。

`6d3eeff8678d0604ddd9e05d477e4973efd04a6d7430f2b3ee60b87627f47a18  install-preview.sh`

## 文件和校验

[只读预览下载清单](https://canvas.playrill.app/mcp-preview.json)

[独立预发布](https://github.com/tianyurx/agent-canvas/releases/tag/mcp-preview-v0.1.1) · [Agent-Canvas-Preview.zip](https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/Agent-Canvas-Preview.zip) · [Agent-Canvas-Preview.mcpb](https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/Agent-Canvas-Preview.mcpb) · [Agent-Canvas.html](https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/Agent-Canvas.html) · [agent-canvas-mcp-0.1.1-source.zip](https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/agent-canvas-mcp-0.1.1-source.zip) · [SHA256SUMS.txt](https://github.com/tianyurx/agent-canvas/releases/download/mcp-preview-v0.1.1/SHA256SUMS.txt)

用于本地 MCP 的安装包是 Agent-Canvas-Preview.zip。预览源码请选 agent-canvas-mcp-0.1.1-source.zip，GitHub 自动生成的仓库压缩包是整个公开项目的快照。正式桌面版的下载清单和校验值独立维护。
