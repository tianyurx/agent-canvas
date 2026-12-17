# 安装 Agent Canvas

[English](../INSTALL.md) · [校验值](../SHA256SUMS.txt) · [隐私说明](PRIVACY.md)

**0.43.0 支持 Apple 芯片 Mac、Windows x64 和 Ubuntu 24.04 amd64。**

Mac 镜像已签名并公证，Windows 和 Ubuntu 提供独立 OpenPGP 签名，MSI 无 Authenticode，ZIP 内的 DEB 无内嵌签名。在本机聊天里明确要求安装后，客户端会在核验通过后直接完成首次安装。系统或客户端仍可能提示你授予权限。

如需手动安装，选择匹配的平台，先运行第一段下载并校验，再检查下载的文件。确定安装后，在同一终端运行第二段并确认。遇到错误或意外警告请停止，保留随包声明。哈希用于验证文件完整性，无法验证发布者身份。

自动设置检查默认开启，已安装客户端可能联系服务商。

[OpenPGP 验签与 Ubuntu 签名 APT 源](signing/README.zh-CN.md)

## 在 Codex 或 Claude Code 里跑工作流

在 Apple 芯片 Mac、Windows x64 或 Ubuntu 24.04 amd64 上，复制给本机的 Codex 或 Claude Code。

> 请按 https://canvas.playrill.app/#codex 识别我的系统和处理器，安装 Agent Canvas 并为当前客户端连接 MCP。测试连接后，根据这次对话从模板库推荐 3 个工作流，并按星标数展示 3 个 GitHub 热门 Agent 项目。把最适合我的本地模板保存下来，在浏览器打开团队架构，先不运行。

[连接并验证 MCP](https://github.com/tianyurx/agent-canvas/blob/main/docs/START-HERE.md)。Mac 用插件，Windows 和 Ubuntu 直接登记已安装的程序，只选一种方式。工具未加载时请新开聊天。

聊天里会分别列出本地模板和按星标数排序的 GitHub 热门项目。浏览器打开首选本地模板的团队架构，展示角色和依赖。进入**模板库 → GitHub 实时 → 热门架构**可以查看更多。查询只发送公开主题词，GitHub 不可用时仍可预览本地模板。

准备好后，输入「用 Agent Canvas 跑 **research-brief**」并附上问题和材料。运行使用当前客户端的额度，保持聊天连接可看实时进度。

**下方插件仅供 Mac。** 核验并安装后按客户端选一组命令。已装好插件可跳过。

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

[双客户端工作流指南](WORKFLOWS.md) · [免安装演示](https://canvas.playrill.app/Agent-Canvas.html)

## Windows x64 · PowerShell

[直接下载 ZIP](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.0/Agent-Canvas-0.43.0-Windows-x64.zip) · 未签名 MSI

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
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/tianyurx/agent-canvas/releases/download/v0.43.0/Agent-Canvas-0.43.0-Windows-x64.zip' -OutFile $archive
if ((Get-Item -LiteralPath $archive).Length -ne 8804584 -or
    (Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash -ne 'b9c9bcb8fe571bdb80022e9593c234adf946e271a0988fe3381b8340ff6d4dd4') {
    throw 'ZIP verification failed'
}
Expand-Archive -LiteralPath $archive -DestinationPath $folder
$candidate = Join-Path $folder 'Agent-Canvas-0.43.0-Windows-x64/Agent-Canvas-0.43.0-Windows-x64.msi'
if ((Get-Item -LiteralPath $candidate).Length -ne 8937472 -or
    (Get-FileHash -Algorithm SHA256 -LiteralPath $candidate).Hash -ne '4c78767f8806fa18a824aa2ef552c5dbb99460ca3762007c0eec9b7070378d87') {
    throw 'MSI verification failed'
}
Write-Host "Verified unsigned MSI at $candidate"
return $candidate
}
```

**2. 检查后安装**

```powershell
if (!$canvasMsi -or (Get-FileHash -Algorithm SHA256 -LiteralPath $canvasMsi).Hash -ne '4c78767f8806fa18a824aa2ef552c5dbb99460ca3762007c0eec9b7070378d87') {
    throw 'Stop and verify the download again'
}
if ((Read-Host 'Install unsigned Agent Canvas? Type INSTALL to continue') -ceq 'INSTALL') {
    $p = Start-Process msiexec.exe -ArgumentList ('/i "' + $canvasMsi + '"') -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "Windows Installer returned $($p.ExitCode)" }
}
```

## Ubuntu 24.04 amd64 · Bash

[直接下载 ZIP](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.0/Agent-Canvas-0.43.0-Ubuntu-24.04-amd64.zip) · 未签名 DEB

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
  curl -qfSL --proto '=https' --proto-redir '=https' -o canvas.zip 'https://github.com/tianyurx/agent-canvas/releases/download/v0.43.0/Agent-Canvas-0.43.0-Ubuntu-24.04-amd64.zip' || exit 1
  test "$(stat -c %s canvas.zip)" = 8733192 || exit 1
  echo '8915b9875821a37426cab167c4ff92a2adcb802522358d8bc60e4df7adb894c6  canvas.zip' | sha256sum -c - >&2 || exit 1
  unzip -q canvas.zip || exit 1
  file='Agent-Canvas-0.43.0-Ubuntu-24.04-amd64/Agent-Canvas-0.43.0-Ubuntu-24.04-amd64.deb'
  test "$(stat -c %s "$file")" = 8630716 || exit 1
  echo "d7c7b98b607c658e89dd2c818d8d1c34accd7fa18bfd21811756774c9a4b84b9  $file" | sha256sum -c - >&2 || exit 1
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
  echo "d7c7b98b607c658e89dd2c818d8d1c34accd7fa18bfd21811756774c9a4b84b9  $canvas_deb" | sha256sum -c -
  read -r -p 'Install unsigned Agent Canvas? Type INSTALL to continue: ' answer
  if [ "$answer" = INSTALL ]; then sudo apt install "$canvas_deb"; fi
)
```

## macOS · Apple Silicon · zsh / Bash

[直接下载 DMG](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.0/Agent-Canvas-0.43.0-macOS-arm64.dmg) · Developer ID 签名并通过 Apple 公证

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
  curl -qfSL --proto '=https' --proto-redir '=https' -o canvas.dmg 'https://github.com/tianyurx/agent-canvas/releases/download/v0.43.0/Agent-Canvas-0.43.0-macOS-arm64.dmg' || exit 1
  test "$(stat -f %z canvas.dmg)" = 8797842 || exit 1
  echo '14bee85a6a47e9043e4cea2240c1a659dc9fff482fa099f80e54748add0b9a82  canvas.dmg' | shasum -a 256 -c - >&2 || exit 1
  spctl --assess --type open --context context:primary-signature -vv canvas.dmg >&2 || exit 1
  mkdir volume || exit 1
  hdiutil attach -readonly -quiet -nobrowse -noautoopen -mountpoint "$dir/volume" canvas.dmg || exit 1
  trap 'hdiutil detach -quiet "$dir/volume"' EXIT
  app='volume/Universal Agent Canvas.app'
  test "$(stat -f %z 'volume/Universal Agent Canvas.app/Contents/MacOS/universal-agent-canvas')" = 19357424 || exit 1
  echo '4de8f7b8bc586ddf84527d48f9593d89384a2abe03eaecfd3e407dfcfb842f6f  volume/Universal Agent Canvas.app/Contents/MacOS/universal-agent-canvas' | shasum -a 256 -c - >&2 || exit 1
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
  echo '14bee85a6a47e9043e4cea2240c1a659dc9fff482fa099f80e54748add0b9a82  canvas.dmg' | shasum -a 256 -c - || exit 1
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
  echo '4de8f7b8bc586ddf84527d48f9593d89384a2abe03eaecfd3e407dfcfb842f6f  volume/Universal Agent Canvas.app/Contents/MacOS/universal-agent-canvas' | shasum -a 256 -c - || exit 1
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
