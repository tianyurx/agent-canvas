# Install Agent Canvas

[简体中文](docs/INSTALL.zh-CN.md) · [Checksums](SHA256SUMS.txt) · [Privacy](docs/PRIVACY.md)

**0.43.2 · Apple silicon Mac, Windows x64 and Ubuntu 24.04 amd64**

The Mac DMG is **signed and notarized**. Windows and Ubuntu downloads have detached OpenPGP signatures. The MSI lacks Authenticode and the DEB in the ZIP has no embedded signature. When you ask a local chat to install, it verifies the package and proceeds with a fresh installation. System or client permission prompts may still appear.

For manual installation, choose the matching platform. Run the first block to download and verify, then inspect the download. To install, run the second block in the same terminal and confirm. Stop on any error or unexpected warning. Keep the notices with the package. Hashes verify file integrity. They do not establish publisher identity.

Automatic setup checks start enabled. Installed clients may contact their providers.

[Verify signatures or use the signed Ubuntu APT repository](docs/signing/README.md)

## Run a workflow in Codex or Claude Code

On an Apple silicon Mac, Windows x64 or Ubuntu 24.04 amd64, set up once, then pick a team. Two short prompts keep each step quick and easy to approve.

**1. Install and connect.** Paste this into your local Codex or Claude Code chat.

> Install Agent Canvas for this computer from https://canvas.playrill.app/#codex and connect it to this chat. Stop when the template list loads.

Your client asks before it downloads, verifies and installs. If Agent Canvas is already installed, it only connects. Open a new chat if the tools don't appear.

**2. Pick a team.** In the new chat, describe your work in one line and add this.

> Show me three Agent Canvas workflows that fit, save the best one and open it in my browser. Don't run it.

Add “and three popular workflows from n8n” to compare with public examples.

[Connect and test MCP](https://github.com/tianyurx/agent-canvas/blob/main/docs/START-HERE.md). Use the plugin on Mac or register the installed MCP executable directly on Windows or Ubuntu. Use just one connection. A new chat may be needed before tools appear.

Compare [three team diagrams](https://github.com/tianyurx/agent-canvas/blob/main/integrations/chat-plugin/plugins/agent-canvas/skills/agent-canvas-workflows/references/diagrams.md) in chat, with text arrows where needed. With a workflow-aware MCP, your chat draws three more charts from a fresh n8n workflow search and links to the originals. The full workflow editor opens in your browser. In **Roles**, change the team or its dependencies. **Run and results** shows progress and outputs. **Versions** keeps previous edits. Desktop 0.43.2 includes live workflow search. Keep the local diagrams if workflow search is unavailable.

Try “Add a reviewer before delivery” or “Build my own team for a weekly report.” Ask to save the workflow on this device. Reopen it in **Workflows**, or use **Export file** for a backup. No Agent Canvas sign-in required.

To start a run, say “Run **research-brief** with Agent Canvas” and add a question and materials. Running uses your chat quota. Keep the chat open for live progress.

**Mac only.** After verifying and installing the DMG below, choose one client. If the plugin is already installed, skip these commands.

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

[Workflow guide for both clients](docs/WORKFLOWS.md)

## Agent Canvas Me · start from Codex, no desktop app

Make a free creator page with services and prices. Visitors leave inquiries without an account; you reply from the web studio. Needs Node 18 or later, nothing else. Paste this into Codex:

> Run `codex plugin marketplace add tianyurx/agent-canvas` and `codex plugin add agent-canvas-me@agent-canvas` to install Agent Canvas Me, then help me make my creator page. If the plugin can't be installed, follow the steps in agent-canvas-me's SKILL.md at github.com/tianyurx/agent-canvas directly.

Claude Code: `claude plugin marketplace add tianyurx/agent-canvas` and `claude plugin install agent-canvas-me@agent-canvas`. If you added this marketplace before, refresh it first (in Claude Code: `/plugin marketplace update agent-canvas`).

Your chat drafts the page and two illustrations. Register at [canvas.playrill.app/me](https://canvas.playrill.app/me/signup/), choose **从 Codex / Claude 同步主页与插画**, paste the instruction with its one-time code back into the chat, then adopt and publish it yourself. [Skill](integrations/chat-plugin/plugins/agent-canvas-me/skills/agent-canvas-me/SKILL.md)

## Windows x64 · PowerShell

[Download ZIP](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.2/Agent-Canvas-0.43.2-Windows-x64.zip) · Unsigned MSI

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
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/tianyurx/agent-canvas/releases/download/v0.43.2/Agent-Canvas-0.43.2-Windows-x64.zip' -OutFile $archive
if ((Get-Item -LiteralPath $archive).Length -ne 8878115 -or
    (Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash -ne '5440b17caeafaf944490ea1b01a4299d76355607918a9588c60280d5621048fc') {
    throw 'ZIP verification failed'
}
Expand-Archive -LiteralPath $archive -DestinationPath $folder
$candidate = Join-Path $folder 'Agent-Canvas-0.43.2-Windows-x64/Agent-Canvas-0.43.2-Windows-x64.msi'
if ((Get-Item -LiteralPath $candidate).Length -ne 9011200 -or
    (Get-FileHash -Algorithm SHA256 -LiteralPath $candidate).Hash -ne 'e758ed89d657a438d05e96e12e57c2d3f869506dbfed5c46f73df466d111674c') {
    throw 'MSI verification failed'
}
Write-Host "Verified unsigned MSI at $candidate"
return $candidate
}
```

**2. Install after review**

```powershell
if (!$canvasMsi -or (Get-FileHash -Algorithm SHA256 -LiteralPath $canvasMsi).Hash -ne 'e758ed89d657a438d05e96e12e57c2d3f869506dbfed5c46f73df466d111674c') {
    throw 'Stop and verify the download again'
}
if ((Read-Host 'Install unsigned Agent Canvas? Type INSTALL to continue') -ceq 'INSTALL') {
    $p = Start-Process msiexec.exe -ArgumentList ('/i "' + $canvasMsi + '"') -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "Windows Installer returned $($p.ExitCode)" }
}
```

## Ubuntu 24.04 amd64 · Bash

[Download ZIP](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.2/Agent-Canvas-0.43.2-Ubuntu-24.04-amd64.zip) · Unsigned DEB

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
  curl -qfSL --proto '=https' --proto-redir '=https' -o canvas.zip 'https://github.com/tianyurx/agent-canvas/releases/download/v0.43.2/Agent-Canvas-0.43.2-Ubuntu-24.04-amd64.zip' || exit 1
  test "$(stat -c %s canvas.zip)" = 8791913 || exit 1
  echo '12cbb752b60aea31890881fe7551c888cb5a51b8149dad01eba85520ab3a0bab  canvas.zip' | sha256sum -c - >&2 || exit 1
  unzip -q canvas.zip || exit 1
  file='Agent-Canvas-0.43.2-Ubuntu-24.04-amd64/Agent-Canvas-0.43.2-Ubuntu-24.04-amd64.deb'
  test "$(stat -c %s "$file")" = 8690326 || exit 1
  echo "a4b851258f91f36e8a3b6ba914add5b357bdf2c25cefa58c888d0e63d83da28d  $file" | sha256sum -c - >&2 || exit 1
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
  echo "a4b851258f91f36e8a3b6ba914add5b357bdf2c25cefa58c888d0e63d83da28d  $canvas_deb" | sha256sum -c -
  read -r -p 'Install unsigned Agent Canvas? Type INSTALL to continue: ' answer
  if [ "$answer" = INSTALL ]; then sudo apt install "$canvas_deb"; fi
)
```

## macOS · Apple Silicon · zsh / Bash

[Download DMG](https://github.com/tianyurx/agent-canvas/releases/download/v0.43.2/Agent-Canvas-0.43.2-macOS-arm64.dmg) · Developer ID signed and notarized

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
  curl -qfSL --proto '=https' --proto-redir '=https' -o canvas.dmg 'https://github.com/tianyurx/agent-canvas/releases/download/v0.43.2/Agent-Canvas-0.43.2-macOS-arm64.dmg' || exit 1
  test "$(stat -f %z canvas.dmg)" = 9899460 || exit 1
  echo 'f1dfed1c597cb5e33d234571f00c04833fbb5e6144ca654b36f06ec5e6b8daa2  canvas.dmg' | shasum -a 256 -c - >&2 || exit 1
  spctl --assess --type open --context context:primary-signature -vv canvas.dmg >&2 || exit 1
  mkdir volume || exit 1
  hdiutil attach -readonly -quiet -nobrowse -noautoopen -mountpoint "$dir/volume" canvas.dmg || exit 1
  trap 'hdiutil detach -quiet "$dir/volume"' EXIT
  app='volume/Universal Agent Canvas.app'
  test "$(stat -f %z 'volume/Universal Agent Canvas.app/Contents/MacOS/universal-agent-canvas')" = 19472720 || exit 1
  echo '578397f56a795600ecf77fc67fe44abf93d308f4b83d57e81e75f13118d8cdf5  volume/Universal Agent Canvas.app/Contents/MacOS/universal-agent-canvas' | shasum -a 256 -c - >&2 || exit 1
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
  echo 'f1dfed1c597cb5e33d234571f00c04833fbb5e6144ca654b36f06ec5e6b8daa2  canvas.dmg' | shasum -a 256 -c - || exit 1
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
  echo '578397f56a795600ecf77fc67fe44abf93d308f4b83d57e81e75f13118d8cdf5  volume/Universal Agent Canvas.app/Contents/MacOS/universal-agent-canvas' | shasum -a 256 -c - || exit 1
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
