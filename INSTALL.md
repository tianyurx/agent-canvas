# Install Agent Canvas

[简体中文](docs/INSTALL.zh-CN.md) · [Checksums](SHA256SUMS.txt) · [Privacy](docs/PRIVACY.md)

**Apple Silicon Mac 0.43.0 · Windows x64 and Ubuntu 24.04 amd64 0.42.20 EA1.**

The Mac DMG is **signed and notarized**. Windows and Ubuntu downloads have detached OpenPGP signatures. The MSI lacks Authenticode and the DEB in the ZIP has no embedded signature. Choose the matching platform. Run the first block to download and verify, then inspect the download. To install, run the second block in the same terminal and confirm. Stop on any error or unexpected warning. Keep the notices with the package. Hashes verify file integrity. They do not establish publisher identity.

Automatic setup checks start enabled. Installed clients may contact their providers.

[Verify signatures or use the signed Ubuntu APT repository](docs/signing/README.md)

## Run a workflow in Codex or Claude Code

On an Apple Silicon Mac, paste this one prompt into either Codex or Claude Code. Only that client needs its plugin. After installation, open a new chat and ask “Run **research-brief** with Agent Canvas.” Add your question and material. Watch the local page for each role’s progress and results.

> Follow https://canvas.playrill.app/#codex on this Mac, verify the Agent Canvas download checksum and signature, report the results, wait for my approval to install the app and the plugin for this client only, then remind me to open a new chat without running a workflow.

Your chat uses its own quota. Keep it open for live updates. Activity summaries are shown. Optional Codex Settings → Hooks enables measured tool counts and available usage. Template results have not all been tested.

After you verify and install the DMG below, choose one client. If the plugin is already installed, skip these commands.

**Codex**

```sh
codex plugin marketplace add tianyurx/agent-canvas
codex plugin add agent-canvas@agent-canvas
```

**Claude Code · Terminal**

```sh
claude plugin marketplace add tianyurx/agent-canvas
claude plugin install agent-canvas@agent-canvas
```

For manual setup inside Claude Code, use these commands instead.

```text
/plugin marketplace add tianyurx/agent-canvas
/plugin install agent-canvas@agent-canvas
```

[Workflow guide for both clients](docs/WORKFLOWS.md) · [Try the demo without installing](https://canvas.playrill.app/Agent-Canvas.html)

## Windows x64 · PowerShell

[Download ZIP](https://github.com/tianyurx/agent-canvas/releases/download/v0.42.20-ea.1/Agent-Canvas-0.42.20-Windows-x64.zip) · Unsigned MSI

**1. Download and verify**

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
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/tianyurx/agent-canvas/releases/download/v0.42.20-ea.1/Agent-Canvas-0.42.20-Windows-x64.zip' -OutFile $archive
if ((Get-Item -LiteralPath $archive).Length -ne 7031411 -or
    (Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash -ne '766c5f4102ebe85e334493d0a5cfa284c8921d490c4b010eb7d815c847d6e17c') {
    throw 'ZIP verification failed'
}
Expand-Archive -LiteralPath $archive -DestinationPath $folder
$candidate = Join-Path $folder 'Agent-Canvas-0.42.20-Windows-x64/Agent-Canvas-0.42.20-Windows-x64.msi'
if ((Get-Item -LiteralPath $candidate).Length -ne 7168000 -or
    (Get-FileHash -Algorithm SHA256 -LiteralPath $candidate).Hash -ne '0623378aefdb5fbd92532cdd556f3da5dec8b1dec4613ca84b5cab6b04a275bc') {
    throw 'MSI verification failed'
}
Write-Host "Verified unsigned MSI at $candidate"
return $candidate
}
```

**2. Install after review**

```powershell
if (!$canvasMsi -or (Get-FileHash -Algorithm SHA256 -LiteralPath $canvasMsi).Hash -ne '0623378aefdb5fbd92532cdd556f3da5dec8b1dec4613ca84b5cab6b04a275bc') {
    throw 'Stop and verify the download again'
}
if ((Read-Host 'Install unsigned Agent Canvas? Type INSTALL to continue') -ceq 'INSTALL') {
    $p = Start-Process msiexec.exe -ArgumentList ('/i "' + $canvasMsi + '"') -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "Windows Installer returned $($p.ExitCode)" }
}
```

## Ubuntu 24.04 amd64 · Bash

[Download ZIP](https://github.com/tianyurx/agent-canvas/releases/download/v0.42.20-ea.1/Agent-Canvas-0.42.20-Ubuntu-24.04-amd64.zip) · Unsigned DEB

Requires curl and unzip. **1. Download and verify**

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
  curl -qfSL --proto '=https' --proto-redir '=https' -o canvas.zip 'https://github.com/tianyurx/agent-canvas/releases/download/v0.42.20-ea.1/Agent-Canvas-0.42.20-Ubuntu-24.04-amd64.zip' || exit 1
  test "$(stat -c %s canvas.zip)" = 7021992 || exit 1
  echo 'e4b40594dadd1a92cb3a4571a4595fa92348a1590f7c74d48900272b22dd637d  canvas.zip' | sha256sum -c - >&2 || exit 1
  unzip -q canvas.zip || exit 1
  file='Agent-Canvas-0.42.20-Ubuntu-24.04-amd64/Agent-Canvas-0.42.20-Ubuntu-24.04-amd64.deb'
  test "$(stat -c %s "$file")" = 6932634 || exit 1
  echo "8ec2f966011b1bb5ecc209fe4e60e258c03641abb753060072084a1809091fa0  $file" | sha256sum -c - >&2 || exit 1
  printf '%s\n' "$folder/$file"
)
canvas_deb=$(canvas_fetch_042)
[ -n "$canvas_deb" ] && printf 'Verified unsigned DEB at %s\n' "$canvas_deb"
```

**2. Install after review**

```bash
(
  set -eu
  test -n "${canvas_deb:-}"
  echo "8ec2f966011b1bb5ecc209fe4e60e258c03641abb753060072084a1809091fa0  $canvas_deb" | sha256sum -c -
  read -r -p 'Install unsigned Agent Canvas? Type INSTALL to continue: ' answer
  if [ "$answer" = INSTALL ]; then sudo apt install "$canvas_deb"; fi
)
```

## macOS · Apple Silicon · zsh / Bash

[Download DMG](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.0/Agent-Canvas-0.43.0-macOS-arm64.dmg) · Developer ID signed and notarized

Use a native Apple Silicon terminal. The first block verifies the DMG and the app, then ejects the image. The second installs in ~/Applications and stops if a copy already exists there or in /Applications. To install manually, open the verified DMG, drag the app to Applications and eject the volume.

**1. Download and verify**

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

**2. Install after review**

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
