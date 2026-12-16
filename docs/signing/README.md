# Verify Agent Canvas 0.42.19 EA1

[简体中文](README.zh-CN.md) · [Install](../../INSTALL.md) · [OpenPGP](agent-canvas-release.gpg) · [GitHub Releases](https://github.com/tianyurx/agent-canvas/releases/tag/v0.42.19-ea.1) · [SHA256SUMS.txt.asc](https://github.com/tianyurx/agent-canvas/releases/download/v0.42.19-ea.1/SHA256SUMS.txt.asc)

~~~text
05CA213F4ED04A847DB939CB4C65B801BFF9268A
SHA-256  c65fc1882d098e991adb371dc4993f790186648a8474edfd73f51a0c264ce475
~~~

First compare the project key fingerprint above through a trusted channel. The second line is the SHA-256 digest of the public key file. A signature proves control of that key. Its identity depends on how you obtained the fingerprint. This key expires on December 13, 2028.

The release includes separate .asc files for both ZIPs, the extracted MSI and DEB, the Mac DMG and the checksum list. Use signatures and hashes from the same release as the file you downloaded. Keep checking Apple's signature and notarization on macOS. The Windows installer lacks Authenticode and may show an unknown publisher. Keep operating system protections enabled. Stop on any error or unexpected warning.

## Windows x64

Use PowerShell with GnuPG on PATH. This checks both ZIP and MSI in a temporary keyring and leaves the installer unopened. GnuPG can report unknown personal trust for the project key. Check the full fingerprint.

~~~powershell
$ErrorActionPreference = 'Stop'
$base = 'https://github.com/tianyurx/agent-canvas/releases/download/v0.42.19-ea.1'
$name = 'Agent-Canvas-0.42.19-Windows-x64'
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
    Confirm-CanvasFile "$name.zip.asc" "$name.zip" '050dd9742906c67e3746dffe2c1da7a8ffdeb77a12b742fe22d1a8fe4c908327'
    Expand-Archive "$name.zip" -DestinationPath .
    Confirm-CanvasFile "$name.msi.asc" "$name/$name.msi" 'c49e1efcb17a3572b010e968c24fdab8f7e8f6d4bbb3cb44ea138b1b940263a5'
    Write-Host "Verified files in $work\$name"
} finally {
    Pop-Location
}
~~~

## Ubuntu 24.04 amd64

### APT

This optional project repository signs its metadata with a dedicated key. APT verifies the index and package hashes. Revision 0.42.19-1 adds notices and packaging metadata with the same application as the ZIP. Pick one installation method. This setup adds a scoped key, a package preference and a repository entry.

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

Check that 0.42.19-1 comes from canvas.playrill.app before choosing to install.

~~~bash
sudo apt-get install universal-agent-canvas=0.42.19-1
~~~

To remove this source while keeping the installed app

~~~bash
sudo rm -f /etc/apt/sources.list.d/agent-canvas.list /etc/apt/preferences.d/agent-canvas.pref /etc/apt/keyrings/agent-canvas-release.gpg
sudo apt-get update
~~~

### One-time ZIP download

To skip repository setup, use curl, unzip and gpgv to verify the original ZIP and its DEB.

~~~bash
(
set -eu
folder=$(mktemp -d)
cd "$folder"
base=https://github.com/tianyurx/agent-canvas/releases/download/v0.42.19-ea.1
name=Agent-Canvas-0.42.19-Ubuntu-24.04-amd64
for f in agent-canvas-release.gpg "$name.zip" "$name.zip.asc" "$name.deb.asc"; do
  curl -qfsSL --proto '=https' --proto-redir '=https' "$base/$f" -o "$f"
done
echo "c65fc1882d098e991adb371dc4993f790186648a8474edfd73f51a0c264ce475  agent-canvas-release.gpg" | sha256sum -c -
echo "cd12e3e945fa6ac554ed84cd9cef25483e7ea77560faf90ca15c277b5ff897f2  $name.zip" | sha256sum -c -
gpgv --keyring "$PWD/agent-canvas-release.gpg" "$name.zip.asc" "$name.zip"
unzip -q "$name.zip"
echo "9847c8df281e6060788cf6520ffdce8f7e637a123cb3ff2bc62aa2ae03046d25  $name/$name.deb" | sha256sum -c -
gpgv --keyring "$PWD/agent-canvas-release.gpg" "$name.deb.asc" "$name/$name.deb"
printf 'Verified files in %s/%s\n' "$folder" "$name"
)
~~~
