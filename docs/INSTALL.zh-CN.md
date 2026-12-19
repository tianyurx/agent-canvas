# 安装 Agent Canvas

[English](../INSTALL.md) · [校验值](../SHA256SUMS.txt) · [隐私说明](PRIVACY.md)

**0.43.3 支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。**

Mac 镜像已签名并公证，Windows 和 Ubuntu 提供独立 OpenPGP 签名，MSI 无 Authenticode，ZIP 内的 DEB 无内嵌签名。在本机聊天里明确要求安装后，客户端会在核验通过后直接完成首次安装。系统或客户端仍可能提示你授予权限。

如需手动安装，选择匹配的平台，先运行第一段下载并校验，再检查下载的文件。确定安装后，在同一终端运行第二段并确认。遇到错误或意外警告请停止，保留随包声明。哈希用于验证文件完整性，无法验证发布者身份。

自动设置检查默认开启，已安装客户端可能联系服务商。

[OpenPGP 验签与 Ubuntu 签名 APT 源](signing/README.zh-CN.md)

## 在 Codex 或 Claude Code 里跑工作流

在 Apple 芯片 Mac、Windows x64 或 Ubuntu 24.04 amd64 上，先装好并连接一次，再挑团队。分成两句短指令，每一步都快，也方便确认权限。

**1. 安装并连接。** 复制给本机的 Codex 或 Claude Code。

> 按 https://canvas.playrill.app/#codex 给这台电脑安装 Agent Canvas，并连接到当前聊天。能读到模板列表就停下。

下载、核验和安装前，客户端会先征求你的同意。已经装过的话只做连接。工具没出现时请新开聊天。

**2. 挑一个团队。** 在新聊天里用一句话说明你的工作，再加上这句。

> 给我看 3 个合适的 Agent Canvas 工作流，保存最合适的一个并在浏览器打开，先不运行。

想和公开案例对比，可以加一句「再查 3 个 n8n 热门工作流」。

[连接并验证 MCP](https://github.com/tianyurx/agent-canvas/blob/main/docs/START-HERE.md)。Mac 上默认用插件（Claude Code 和 Codex 都支持）；手动添加 MCP 条目是备用方式，Windows 和 Ubuntu 没有插件，只能用它。两种方式只用一种。工具未加载时请新开聊天。

聊天会分别画出三个推荐团队的[架构图](https://github.com/tianyurx/agent-canvas/blob/main/integrations/chat-plugin/plugins/agent-canvas/skills/agent-canvas-workflows/references/diagrams.md)，无法渲染时用文字箭头，再从 n8n 实时查询热门工作流，另画三张图并提供原文链接。浏览器打开完整工作流编辑器。点「流程」改角色和依赖，点「运行与结果」看进度和产出，点「版本」查看历史修改。桌面版 0.43.3 支持实时查询工作流。缺少工作流查询能力时保留本地推荐，并说明原因。

试试说「交付前加一个复核员」或「按我的想法搭一个周报团队」。可以请聊天把工作流保存在本机，以后在「工作流」里复用，或点「导出文件」备份。无需登录 Agent Canvas。

准备好后，输入「用 Agent Canvas 跑 **research-brief**」并附上问题和材料。运行使用当前客户端的额度，保持聊天连接可看实时进度。

**下方插件仅供 Mac，是默认的连接方式。** 核验并安装后按客户端选一组命令（Codex 或 Claude Code）。已装好插件可跳过。手动添加 MCP 条目只作备用，见连接指南。

**Codex**

```sh
codex plugin marketplace add tianyurx/agent-canvas
codex plugin add agent-canvas@agent-canvas
```

**Claude Code · 终端**

```sh
claude plugin marketplace add tianyurx/agent-canvas
claude plugin install agent-canvas@agent-canvas
```

在 Claude Code 聊天里手动安装可改用下列指令，无需重复执行。

```text
/plugin marketplace add tianyurx/agent-canvas
/plugin install agent-canvas@agent-canvas
```

[双客户端工作流指南](WORKFLOWS.md)

## Agent Canvas Me · 从 Codex 开始，不用装桌面版

免费做一个带服务和报价的个人主页。访客不用注册就能留言，你在网页工作台回复。只需要 Node 18 以上。把这句话贴进 Codex：

> 运行 `codex plugin marketplace add tianyurx/agent-canvas-me` 和 `codex plugin add agent-canvas-me@agent-canvas-me` 装好 Agent Canvas Me，然后帮我做个人主页。装不上就直接按 github.com/tianyurx/agent-canvas-me 里 agent-canvas-me 的 SKILL.md 步骤做。

Claude Code：`claude plugin marketplace add tianyurx/agent-canvas-me`，再 `claude plugin install agent-canvas-me@agent-canvas-me`。Me 现在有自己的仓库 [tianyurx/agent-canvas-me](https://github.com/tianyurx/agent-canvas-me)；以前从 `agent-canvas` marketplace 装过的，从新的再装一次才能继续收到更新。

对话里起草主页和两幅插画。到 [canvas.playrill.app/me](https://canvas.playrill.app/me/signup/) 注册，点「从 Codex / Claude 同步主页与插画」，把带一次性配对码的指令贴回对话，再由你本人采用并发布。[技能说明](https://github.com/tianyurx/agent-canvas-me/blob/main/plugins/agent-canvas-me/skills/agent-canvas-me/SKILL.md)

## Windows x64 · PowerShell

[直接下载 ZIP](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.3/Agent-Canvas-0.43.3-Windows-x64.zip) · 未签名 MSI

**1. 下载与校验**

```powershell
$canvasMsi = $null
$canvasMsi = & {
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT' -or -not [Environment]::Is64BitOperatingSystem -or
    (Get-CimInstance Win32_Processor | Select-Object -First 1).Architecture -ne 9) {
    throw 'Windows x64 required'
}
$folder = Join-Path ([IO.Path]::GetTempPath()) ('canvas-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $folder | Out-Null
$archive = Join-Path $folder 'canvas.zip'
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/tianyurx/agent-canvas/releases/download/v0.43.3/Agent-Canvas-0.43.3-Windows-x64.zip' -OutFile $archive
if ((Get-Item -LiteralPath $archive).Length -ne 8359920 -or
    (Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash -ne 'affb265443ddf9a30e7864571f01f634e2d86f6141d5aa96a0c5a3931a1fc538') {
    throw 'ZIP verification failed'
}
Expand-Archive -LiteralPath $archive -DestinationPath $folder
$candidate = Join-Path $folder 'Agent-Canvas-0.43.3-Windows-x64/Agent-Canvas-0.43.3-Windows-x64.msi'
if ((Get-Item -LiteralPath $candidate).Length -ne 8491008 -or
    (Get-FileHash -Algorithm SHA256 -LiteralPath $candidate).Hash -ne '10a2874bcac9beb91dd2529631668a62d16a0f7958957ce1eab7bac8c5764888') {
    throw 'MSI verification failed'
}
Write-Host "Verified unsigned MSI at $candidate"
return $candidate
}
```

**2. 检查后安装**

```powershell
if (!$canvasMsi -or (Get-FileHash -Algorithm SHA256 -LiteralPath $canvasMsi).Hash -ne '10a2874bcac9beb91dd2529631668a62d16a0f7958957ce1eab7bac8c5764888') {
    throw 'Stop and verify the download again'
}
if ((Read-Host 'Install unsigned Agent Canvas? Type INSTALL to continue') -ceq 'INSTALL') {
    $p = Start-Process msiexec.exe -ArgumentList ('/i "' + $canvasMsi + '"') -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "Windows Installer returned $($p.ExitCode)" }
}
```

## Ubuntu 24.04 amd64 · Bash

[直接下载 ZIP](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.3/Agent-Canvas-0.43.3-Ubuntu-24.04-amd64.zip) · 未签名 DEB

需要 curl 和 unzip。**1. 下载与校验**

```bash
unset canvas_deb
canvas_fetch_042() (
  set -eu
  . /etc/os-release || exit 1
  [ "$ID" = ubuntu ] && [ "$VERSION_ID" = 24.04 ] &&
    [ "$(uname -m)" = x86_64 ] && [ "$(dpkg --print-architecture)" = amd64 ] ||
    { echo 'Ubuntu 24.04 amd64 required' >&2; exit 1; }
  umask 077
  folder=$(mktemp -d /tmp/agent-canvas.XXXXXXXX) || exit 1
  cd "$folder" || exit 1
  curl -qfSL --proto '=https' --proto-redir '=https' -o canvas.zip 'https://github.com/tianyurx/agent-canvas/releases/download/v0.43.3/Agent-Canvas-0.43.3-Ubuntu-24.04-amd64.zip' || exit 1
  test "$(stat -c %s canvas.zip)" = 8289851 || exit 1
  echo '2a75c0930498a6059b0a522cb2432b51029d93640d05546026170d4b384fb148  canvas.zip' | sha256sum -c - >&2 || exit 1
  unzip -q canvas.zip || exit 1
  file='Agent-Canvas-0.43.3-Ubuntu-24.04-amd64/Agent-Canvas-0.43.3-Ubuntu-24.04-amd64.deb'
  test "$(stat -c %s "$file")" = 8187288 || exit 1
  echo "7c86a272461790a4ed31ed22a92bf55934309e0de158ea71aa703ad34fcdd892  $file" | sha256sum -c - >&2 || exit 1
  printf '%s\n' "$folder/$file"
)
canvas_deb=$(canvas_fetch_042)
[ -n "$canvas_deb" ] && printf 'Verified unsigned DEB at %s\n' "$canvas_deb"
```

**2. 检查后安装**

```bash
(
  set -eu
  test -n "${canvas_deb:-}"
  echo "7c86a272461790a4ed31ed22a92bf55934309e0de158ea71aa703ad34fcdd892  $canvas_deb" | sha256sum -c -
  read -r -p 'Install unsigned Agent Canvas? Type INSTALL to continue: ' answer
  if [ "$answer" = INSTALL ]; then sudo apt install "$canvas_deb"; fi
)
```

## macOS · Apple Silicon · zsh / Bash

[直接下载 DMG](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.3/Agent-Canvas-0.43.3-macOS-arm64.dmg) · Developer ID 签名并通过 Apple 公证

请使用 Apple 芯片的原生终端。第一段验证镜像和应用，完成后推出镜像。第二段安装到 ~/Applications，如该目录或 /Applications 已有同名应用则停止。也可手动打开已校验的 DMG，将应用拖入“应用程序”后推出镜像。

**1. 下载与校验**

```bash
unset canvas_dmg
canvas_fetch_mac_043() (
  set -eu
  [ "$(uname -s)" = Darwin ] && [ "$(uname -m)" = arm64 ] ||
    { echo 'Apple Silicon and a native terminal required' >&2; exit 1; }
  umask 077
  dir=$(mktemp -d "${TMPDIR:-/tmp}/agent-canvas.XXXXXXXX") || exit 1
  cd "$dir" || exit 1
  curl -qfSL --proto '=https' --proto-redir '=https' -o canvas.dmg 'https://github.com/tianyurx/agent-canvas/releases/download/v0.43.3/Agent-Canvas-0.43.3-macOS-arm64.dmg' || exit 1
  test "$(stat -f %z canvas.dmg)" = 9908325 || exit 1
  echo 'c1acadf40f62fe9837633d32bb53443f3a19a77a67bc6c9f4e451b10800a4e8b  canvas.dmg' | shasum -a 256 -c - >&2 || exit 1
  spctl --assess --type open --context context:primary-signature -vv canvas.dmg >&2 || exit 1
  mkdir volume || exit 1
  hdiutil attach -readonly -quiet -nobrowse -noautoopen -mountpoint "$dir/volume" canvas.dmg || exit 1
  trap 'hdiutil detach -quiet "$dir/volume"' EXIT
  app='volume/Universal Agent Canvas.app'
  test "$(stat -f %z 'volume/Universal Agent Canvas.app/Contents/MacOS/universal-agent-canvas')" = 19505392 || exit 1
  echo '027fcf653ef68d7bd98f0b39fde9f0e717add8fe36a0ee4876f6532f49497374  volume/Universal Agent Canvas.app/Contents/MacOS/universal-agent-canvas' | shasum -a 256 -c - >&2 || exit 1
  codesign --verify --deep --strict "$app" || exit 1
  spctl --assess --type execute -vv "$app" >&2 || exit 1
  hdiutil detach -quiet "$dir/volume" || exit 1
  trap - EXIT
  printf '%s\n' "$dir/canvas.dmg"
)
canvas_dmg=$(canvas_fetch_mac_043)
[ -n "$canvas_dmg" ] && printf 'Verified DMG at %s\n' "$canvas_dmg"
```

**2. 检查后安装**

```bash
(
  set -eu
  test -n "${canvas_dmg:-}" || exit 1
  dir=$(dirname "$canvas_dmg")
  cd "$dir" || exit 1
  echo 'c1acadf40f62fe9837633d32bb53443f3a19a77a67bc6c9f4e451b10800a4e8b  canvas.dmg' | shasum -a 256 -c - || exit 1
  name='Universal Agent Canvas.app'
  dst="$HOME/Applications/$name"
  for existing in "$dst" "/Applications/$name"; do
    [ ! -e "$existing" ] && [ ! -L "$existing" ] ||
      { echo 'Existing installation found. Stop and review it first.' >&2; exit 1; }
  done
  printf 'Install in ~/Applications? Type INSTALL to continue: '
  read -r answer || exit 1
  [ "$answer" = INSTALL ] || exit 0
  hdiutil attach -readonly -quiet -nobrowse -noautoopen -mountpoint "$dir/volume" canvas.dmg || exit 1
  trap 'hdiutil detach -quiet "$dir/volume"' EXIT
  echo '027fcf653ef68d7bd98f0b39fde9f0e717add8fe36a0ee4876f6532f49497374  volume/Universal Agent Canvas.app/Contents/MacOS/universal-agent-canvas' | shasum -a 256 -c - || exit 1
  codesign --verify --deep --strict "volume/$name" || exit 1
  spctl --assess --type execute -vv "volume/$name" || exit 1
  mkdir -p "$HOME/Applications" || exit 1
  mkdir "$dst" || exit 1
  ditto "volume/$name" "$dst" || exit 1
  codesign --verify --deep --strict "$dst" || exit 1
  spctl --assess --type execute -vv "$dst" || exit 1
  printf 'Installed at %s\n' "$dst"
)
```
