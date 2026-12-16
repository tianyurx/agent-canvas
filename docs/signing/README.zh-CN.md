# 核验 Agent Canvas 0.42.20 EA1

[English](README.md) · [安装](../INSTALL.zh-CN.md) · [OpenPGP](agent-canvas-release.gpg) · [GitHub Releases](https://github.com/tianyurx/agent-canvas/releases/tag/v0.42.20-ea.1) · [SHA256SUMS-initial.txt.asc](https://github.com/tianyurx/agent-canvas/releases/download/v0.42.20-ea.1/SHA256SUMS-initial.txt.asc)

~~~text
05CA213F4ED04A847DB939CB4C65B801BFF9268A
SHA-256  c65fc1882d098e991adb371dc4993f790186648a8474edfd73f51a0c264ce475
~~~

先通过可信渠道核对上方项目公钥指纹。第二行是公钥文件本身的 SHA-256。签名只证明文件由对应密钥签出，首次信任仍需核对密钥。这个密钥将于 2028 年 12 月 13 日到期。

0.42.20 发布页提供两份 ZIP、解压后的 MSI 和 DEB 及 SHA256SUMS-initial.txt 的独立签名。Mac 镜像及签名仍从 [0.42.19 EA1](https://github.com/tianyurx/agent-canvas/releases/tag/v0.42.19-ea.1) 下载。请使用与下载文件同一版本的签名和校验值。Mac 仍需核对 Apple 签名和公证。Windows 没有 Authenticode 签名，系统仍可能提示发布者未知。不要关闭系统安全保护。任何一步出错或出现意外警告都请停止。

## Windows x64

需要 PowerShell 和可在终端调用的 GnuPG。以下命令使用隔离密钥环核验 ZIP 和 MSI，只下载并解压。GnuPG 可能提示该项目密钥尚未建立个人信任，请核对完整指纹。

~~~powershell
$ErrorActionPreference = 'Stop'
$base = 'https://github.com/tianyurx/agent-canvas/releases/download/v0.42.20-ea.1'
$name = 'Agent-Canvas-0.42.20-Windows-x64'
$work = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
Push-Location $work.FullName
try {
    Get-Command gpg.exe -ErrorAction Stop | Out-Null
    foreach ($file in 'agent-canvas-release.gpg', "$name.zip", "$name.zip.asc", "$name.msi.asc") {
        Invoke-WebRequest -UseBasicParsing -Uri "$base/$file" -OutFile $file
    }
    if ((Get-FileHash agent-canvas-release.gpg -Algorithm SHA256).Hash -ne 'c65fc1882d098e991adb371dc4993f790186648a8474edfd73f51a0c264ce475') { throw 'Wrong key' }
    New-Item -ItemType Directory -Path gnupg | Out-Null
    function Confirm-CanvasFile([string]$sig, [string]$file, [string]$digest) {
        if ((Get-FileHash $file -Algorithm SHA256).Hash -ne $digest) { throw 'Wrong hash' }
        gpg.exe --no-options --batch --homedir ./gnupg --no-default-keyring --keyring ./agent-canvas-release.gpg --verify $sig $file
        if ($LASTEXITCODE -ne 0) { throw 'Bad signature' }
    }
    Confirm-CanvasFile "$name.zip.asc" "$name.zip" '766c5f4102ebe85e334493d0a5cfa284c8921d490c4b010eb7d815c847d6e17c'
    Expand-Archive "$name.zip" -DestinationPath .
    Confirm-CanvasFile "$name.msi.asc" "$name/$name.msi" '0623378aefdb5fbd92532cdd556f3da5dec8b1dec4613ca84b5cab6b04a275bc'
    Write-Host "Verified files in $work\$name"
} finally {
    Pop-Location
}
~~~

## Ubuntu 24.04 amd64

### APT

项目维护的可选软件源，使用专用密钥验证签名索引。APT 依次核对索引和包的 SHA-256。0.42.20-1 是额外的软件包修订版，程序与 ZIP 相同，增加了许可文件和软件包信息。只选一种安装方式。以下命令会添加专用密钥、来源和软件包限制。

~~~bash
(
set -eu
test "$(dpkg --print-architecture)" = amd64
. /etc/os-release
test "$ID:$VERSION_ID" = ubuntu:24.04
folder=$(mktemp -d)
cd "$folder"
curl -qfsS --proto '=https' https://canvas.playrill.app/apt/agent-canvas-release.gpg -o release.gpg
echo "c65fc1882d098e991adb371dc4993f790186648a8474edfd73f51a0c264ce475  release.gpg" | sha256sum -c -
printf '%s\n' 'deb [arch=amd64 signed-by=/etc/apt/keyrings/agent-canvas-release.gpg] https://canvas.playrill.app/apt/ noble main' > agent-canvas.list
printf '%s\n' 'Package: universal-agent-canvas' 'Pin: origin "canvas.playrill.app"' 'Pin-Priority: 500' '' 'Package: *' 'Pin: origin "canvas.playrill.app"' 'Pin-Priority: -1' > agent-canvas.pref
sudo install -d -m 0755 /etc/apt/keyrings
sudo install -m 0644 release.gpg /etc/apt/keyrings/agent-canvas-release.gpg
sudo install -m 0644 agent-canvas.pref /etc/apt/preferences.d/agent-canvas.pref
sudo install -m 0644 agent-canvas.list /etc/apt/sources.list.d/agent-canvas.list
sudo apt-get update
apt-cache policy universal-agent-canvas
)
~~~

确认列表包含来自 canvas.playrill.app 的 0.42.20-1，再选择是否安装。

~~~bash
sudo apt-get install universal-agent-canvas=0.42.20-1
~~~

移除这个源并保留已安装的应用

~~~bash
sudo rm -f /etc/apt/sources.list.d/agent-canvas.list /etc/apt/preferences.d/agent-canvas.pref /etc/apt/keyrings/agent-canvas-release.gpg
sudo apt-get update
~~~

### 单次下载 ZIP

若无需添加软件源，用 curl、unzip 和 gpgv 验证原始 ZIP 及其中的 DEB。

~~~bash
(
set -eu
folder=$(mktemp -d)
cd "$folder"
base=https://github.com/tianyurx/agent-canvas/releases/download/v0.42.20-ea.1
name=Agent-Canvas-0.42.20-Ubuntu-24.04-amd64
for f in agent-canvas-release.gpg "$name.zip" "$name.zip.asc" "$name.deb.asc"; do
  curl -qfsSL --proto '=https' --proto-redir '=https' "$base/$f" -o "$f"
done
echo "c65fc1882d098e991adb371dc4993f790186648a8474edfd73f51a0c264ce475  agent-canvas-release.gpg" | sha256sum -c -
echo "e4b40594dadd1a92cb3a4571a4595fa92348a1590f7c74d48900272b22dd637d  $name.zip" | sha256sum -c -
gpgv --keyring "$PWD/agent-canvas-release.gpg" "$name.zip.asc" "$name.zip"
unzip -q "$name.zip"
echo "8ec2f966011b1bb5ecc209fe4e60e258c03641abb753060072084a1809091fa0  $name/$name.deb" | sha256sum -c -
gpgv --keyring "$PWD/agent-canvas-release.gpg" "$name.deb.asc" "$name/$name.deb"
printf 'Verified files in %s/%s\n' "$folder" "$name"
)
~~~
