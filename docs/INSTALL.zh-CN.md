# 安装 Agent Canvas 抢先体验版

[English](../INSTALL.md) · [校验值](../SHA256SUMS.txt) · [隐私说明](PRIVACY.md)

**Windows x64 和 Ubuntu 24.04 amd64 为 0.40.0 EA1，Apple 芯片 Mac 为 0.17.0 EA2。**

Mac 镜像已签名并公证，Windows 和 Ubuntu 安装包**未签名**。选择匹配的平台，先运行第一段下载并校验，再检查下载的文件。确定安装后，在同一终端运行第二段并确认。遇到错误或意外警告请停止，保留随包声明。哈希用于验证文件完整性，无法验证发布者身份。

自动设置检查默认开启，已安装客户端可能联系服务商。

## Windows x64 · PowerShell

[直接下载 ZIP](https://github.com/tianyurx/agent-canvas/releases/download/v0.40.0-ea.1/Agent-Canvas-0.40.0-Windows-x64.zip) · 未签名 MSI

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
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/tianyurx/agent-canvas/releases/download/v0.40.0-ea.1/Agent-Canvas-0.40.0-Windows-x64.zip' -OutFile $archive
if ((Get-Item -LiteralPath $archive).Length -ne 5048127 -or
    (Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash -ne '2aa22dee446d4d05da9404ce573e4289b80894d22979ac569e718f87ab1f3356') {
    throw 'ZIP verification failed'
}
Expand-Archive -LiteralPath $archive -DestinationPath $folder
$candidate = Join-Path $folder 'Agent-Canvas-0.40.0-Windows-x64/Agent-Canvas-0.40.0-Windows-x64.msi'
if ((Get-Item -LiteralPath $candidate).Length -ne 5189632 -or
    (Get-FileHash -Algorithm SHA256 -LiteralPath $candidate).Hash -ne 'd7fe8d83757bdb241877485b95c41de51ddaded1c8d251b08edc761932a3dd1f') {
    throw 'MSI verification failed'
}
Write-Host "Verified unsigned MSI at $candidate"
return $candidate
}
```

**2. 检查后安装**

```powershell
if (!$canvasMsi -or (Get-FileHash -Algorithm SHA256 -LiteralPath $canvasMsi).Hash -ne 'd7fe8d83757bdb241877485b95c41de51ddaded1c8d251b08edc761932a3dd1f') {
    throw 'Stop and verify the download again'
}
if ((Read-Host 'Install unsigned Agent Canvas? Type INSTALL to continue') -ceq 'INSTALL') {
    $p = Start-Process msiexec.exe -ArgumentList ('/i "' + $canvasMsi + '"') -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "Windows Installer returned $($p.ExitCode)" }
}
```

## Ubuntu 24.04 amd64 · Bash

[直接下载 ZIP](https://github.com/tianyurx/agent-canvas/releases/download/v0.40.0-ea.1/Agent-Canvas-0.40.0-Ubuntu-24.04-amd64.zip) · 未签名 DEB

需要 curl 和 unzip。**1. 下载与校验**

```bash
unset canvas_deb
canvas_fetch_040() (
  set -eu
  . /etc/os-release || exit 1
  [ "$ID" = ubuntu ] && [ "$VERSION_ID" = 24.04 ] &&
    [ "$(uname -m)" = x86_64 ] && [ "$(dpkg --print-architecture)" = amd64 ] ||
    { echo 'Ubuntu 24.04 amd64 required' >&2; exit 1; }
  umask 077
  folder=$(mktemp -d /tmp/agent-canvas.XXXXXXXX) || exit 1
  cd "$folder" || exit 1
  curl -qfSL --proto '=https' --proto-redir '=https' -o canvas.zip 'https://github.com/tianyurx/agent-canvas/releases/download/v0.40.0-ea.1/Agent-Canvas-0.40.0-Ubuntu-24.04-amd64.zip' || exit 1
  test "$(stat -c %s canvas.zip)" = 5954446 || exit 1
  echo '9d017ef71a5d8b4447a7b4ac0b786fa183e5d360f518aee3bf218b62c341a608  canvas.zip' | sha256sum -c - >&2 || exit 1
  unzip -q canvas.zip || exit 1
  file='Agent-Canvas-0.40.0-Ubuntu-24.04-amd64/Agent-Canvas-0.40.0-Ubuntu-24.04-amd64.deb'
  test "$(stat -c %s "$file")" = 5869412 || exit 1
  echo "ec384270abbb60dda2060c9b28776529c0ffd8135dd7ba9750a95dc66d879ac6  $file" | sha256sum -c - >&2 || exit 1
  printf '%s\n' "$folder/$file"
)
canvas_deb=$(canvas_fetch_040)
[ -n "$canvas_deb" ] && printf 'Verified unsigned DEB at %s\n' "$canvas_deb"
```

**2. 检查后安装**

```bash
(
  set -eu
  test -n "${canvas_deb:-}"
  echo "ec384270abbb60dda2060c9b28776529c0ffd8135dd7ba9750a95dc66d879ac6  $canvas_deb" | sha256sum -c -
  read -r -p 'Install unsigned Agent Canvas? Type INSTALL to continue: ' answer
  if [ "$answer" = INSTALL ]; then sudo apt install "$canvas_deb"; fi
)
```

## macOS · Apple Silicon · zsh / Bash

[直接下载 DMG](https://github.com/tianyurx/agent-canvas/releases/download/v0.17.0-ea.2/Agent-Canvas-0.17.0-macOS-arm64.dmg) · Developer ID 签名并通过 Apple 公证

请使用 Apple 芯片的原生终端。第一段验证镜像和应用，完成后推出镜像。第二段安装到 ~/Applications，如该目录或 /Applications 已有同名应用则停止。也可手动打开已校验的 DMG，将应用拖入“应用程序”后推出镜像。

**1. 下载与校验**

```bash
unset canvas_dmg
canvas_fetch_mac_017() (
  set -eu
  [ "$(uname -s)" = Darwin ] && [ "$(uname -m)" = arm64 ] ||
    { echo 'Apple Silicon and a native terminal required' >&2; exit 1; }
  umask 077
  dir=$(mktemp -d "${TMPDIR:-/tmp}/agent-canvas.XXXXXXXX") || exit 1
  cd "$dir" || exit 1
  curl -qfSL --proto '=https' --proto-redir '=https' -o canvas.dmg 'https://github.com/tianyurx/agent-canvas/releases/download/v0.17.0-ea.2/Agent-Canvas-0.17.0-macOS-arm64.dmg' || exit 1
  test "$(stat -f %z canvas.dmg)" = 5718875 || exit 1
  echo '19583591cbf780218a5e5d75d89b4e28c8256339fbca4a020044eaeaea584ad7  canvas.dmg' | shasum -a 256 -c - >&2 || exit 1
  spctl --assess --type open --context context:primary-signature -vv canvas.dmg >&2 || exit 1
  mkdir volume || exit 1
  hdiutil attach -readonly -quiet -nobrowse -noautoopen -mountpoint "$dir/volume" canvas.dmg || exit 1
  trap 'hdiutil detach -quiet "$dir/volume"' EXIT
  app='volume/Universal Agent Canvas.app'
  test "$(stat -f %z 'volume/Universal Agent Canvas.app/Contents/MacOS/universal-agent-canvas')" = 12388352 || exit 1
  echo '7732e88c33d81794949059a086145318d868fa99c704d0d9fb0de185f1e60c8f  volume/Universal Agent Canvas.app/Contents/MacOS/universal-agent-canvas' | shasum -a 256 -c - >&2 || exit 1
  codesign --verify --deep --strict "$app" || exit 1
  spctl --assess --type execute -vv "$app" >&2 || exit 1
  hdiutil detach -quiet "$dir/volume" || exit 1
  trap - EXIT
  printf '%s\n' "$dir/canvas.dmg"
)
canvas_dmg=$(canvas_fetch_mac_017)
[ -n "$canvas_dmg" ] && printf 'Verified DMG at %s\n' "$canvas_dmg"
```

**2. 检查后安装**

```bash
(
  set -eu
  test -n "${canvas_dmg:-}" || exit 1
  dir=$(dirname "$canvas_dmg")
  cd "$dir" || exit 1
  echo '19583591cbf780218a5e5d75d89b4e28c8256339fbca4a020044eaeaea584ad7  canvas.dmg' | shasum -a 256 -c - || exit 1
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
  echo '7732e88c33d81794949059a086145318d868fa99c704d0d9fb0de185f1e60c8f  volume/Universal Agent Canvas.app/Contents/MacOS/universal-agent-canvas' | shasum -a 256 -c - || exit 1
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
