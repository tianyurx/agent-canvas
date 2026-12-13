# 安装 Agent Canvas 0.17.0 抢先体验版

[English](../INSTALL.md) · [校验值](../SHA256SUMS.txt) · [隐私说明](PRIVACY.md)

两个安装包均**未签名**。选择匹配的平台，先运行第一段下载并校验，再检查解压后的文件。确定安装后，在同一终端运行第二段并确认。遇到错误或意外警告请停止，保留随包声明。哈希用于验证文件完整性，无法验证发布者身份。

自动设置检查默认开启，已安装客户端可能联系服务商。macOS 下载暂未开放。

## Windows x64 · PowerShell

[直接下载 ZIP](https://github.com/tianyurx/agent-canvas/releases/download/v0.17.0-ea.1/Agent-Canvas-0.17.0-Windows-x64.zip) · 未签名 MSI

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
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/tianyurx/agent-canvas/releases/download/v0.17.0-ea.1/Agent-Canvas-0.17.0-Windows-x64.zip' -OutFile $archive
if ((Get-Item -LiteralPath $archive).Length -ne 5684441 -or
    (Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash -ne '44a4574029f95e1e09b8faf0bfd81d95cf0780fd72909ca355039bff917965f7') {
    throw 'ZIP verification failed'
}
Expand-Archive -LiteralPath $archive -DestinationPath $folder
$candidate = Join-Path $folder 'Agent-Canvas-0.17.0-Windows-x64/Agent-Canvas-0.17.0-Windows-x64.msi'
if ((Get-Item -LiteralPath $candidate).Length -ne 5816320 -or
    (Get-FileHash -Algorithm SHA256 -LiteralPath $candidate).Hash -ne '7f5370578d52ae34dec7780ecb76a3ff2dfebeb60cae3ee95ff6293ab62c2936') {
    throw 'MSI verification failed'
}
Write-Host "Verified unsigned MSI at $candidate"
return $candidate
}
```

**2. 检查后安装**

```powershell
if (!$canvasMsi -or (Get-FileHash -Algorithm SHA256 -LiteralPath $canvasMsi).Hash -ne '7f5370578d52ae34dec7780ecb76a3ff2dfebeb60cae3ee95ff6293ab62c2936') {
    throw 'Stop and verify the download again'
}
if ((Read-Host 'Install unsigned Agent Canvas? Type INSTALL to continue') -ceq 'INSTALL') {
    $p = Start-Process msiexec.exe -ArgumentList ('/i "' + $canvasMsi + '"') -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "Windows Installer returned $($p.ExitCode)" }
}
```

## Ubuntu 24.04 amd64 · Bash

[直接下载 ZIP](https://github.com/tianyurx/agent-canvas/releases/download/v0.17.0-ea.1/Agent-Canvas-0.17.0-Ubuntu-24.04-amd64.zip) · 未签名 DEB

需要 curl 和 unzip。**1. 下载与校验**

```bash
unset canvas_deb
canvas_fetch_017() (
  set -eu
  . /etc/os-release || exit 1
  [ "$ID" = ubuntu ] && [ "$VERSION_ID" = 24.04 ] &&
    [ "$(uname -m)" = x86_64 ] && [ "$(dpkg --print-architecture)" = amd64 ] ||
    { echo 'Ubuntu 24.04 amd64 required' >&2; exit 1; }
  umask 077
  folder=$(mktemp -d /tmp/agent-canvas.XXXXXXXX) || exit 1
  cd "$folder" || exit 1
  curl -qfSL --proto '=https' --proto-redir '=https' -o canvas.zip 'https://github.com/tianyurx/agent-canvas/releases/download/v0.17.0-ea.1/Agent-Canvas-0.17.0-Ubuntu-24.04-amd64.zip' || exit 1
  test "$(stat -c %s canvas.zip)" = 5793772 || exit 1
  echo '11cbbb10fcf404be0be2e127b97283345b5a32952f56a49b313acf5132411443  canvas.zip' | sha256sum -c - >&2 || exit 1
  unzip -q canvas.zip || exit 1
  file='Agent-Canvas-0.17.0-Ubuntu-24.04-amd64/Agent-Canvas-0.17.0-Ubuntu-24.04-amd64.deb'
  test "$(stat -c %s "$file")" = 5703712 || exit 1
  echo "12d39302935930028cf54f4471e0e9f0390fa090b6727532d49359d8a0779418  $file" | sha256sum -c - >&2 || exit 1
  printf '%s\n' "$folder/$file"
)
canvas_deb=$(canvas_fetch_017)
[ -n "$canvas_deb" ] && printf 'Verified unsigned DEB at %s\n' "$canvas_deb"
```

**2. 检查后安装**

```bash
(
  set -eu
  test -n "${canvas_deb:-}"
  echo "12d39302935930028cf54f4471e0e9f0390fa090b6727532d49359d8a0779418  $canvas_deb" | sha256sum -c -
  read -r -p 'Install unsigned Agent Canvas? Type INSTALL to continue: ' answer
  if [ "$answer" = INSTALL ]; then sudo apt install "$canvas_deb"; fi
)
```
