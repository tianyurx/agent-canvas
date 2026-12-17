#!/usr/bin/env bash
# Destructive package operations are restricted to a disposable hosted VM with no prior installation.
set -euo pipefail
[[ "$GITHUB_ACTIONS" == true && "$RUNNER_ENVIRONMENT" == github-hosted && "$RUNNER_OS" == Linux ]]
out="$PWD/package-output"
pkg="$(dpkg-deb -f "$out/candidate.deb" Package)"
[[ "$pkg" == universal-agent-canvas && "$pkg" == "$(dpkg-deb -f "$out/baseline.deb" Package)" ]]
[[ "$(dpkg-deb -f "$out/candidate.deb" Architecture)" == amd64 ]]
[[ "$(dpkg-deb -f "$out/candidate.deb" Version)" == "$(node -p 'require("./package.json").version')" ]]
[[ "$(dpkg-deb -f "$out/baseline.deb" Version)" == 0.42.20 ]]
if dpkg-query -W "$pkg" >/dev/null 2>&1 || command -v universal-agent-canvas >/dev/null 2>&1; then exit 2; fi
fixture="$RUNNER_TEMP/Canvas 测试"
node scripts/package-fixture.mjs seed "$fixture"
canary="$HOME/.local/share/dev.tianyurx.agentcanvas/package-canary"
mkdir -p "$(dirname "$canary")"
(set -C; printf '%s' 'synthetic user data' >"$canary")

check_user() {
  node scripts/package-fixture.mjs verify "$fixture"
  [[ "$(cat "$canary")" == 'synthetic user data' ]]
}

check_install() {
  local tag="$1" resource actual prefix=""
  if [[ "$tag" == baseline ]]; then prefix="baseline-"; fi
  [[ "$(dpkg-query -W -f='${Version}' "$pkg")" == "$(dpkg-deb -f "$out/$tag.deb" Version)" ]]
  exe="$(command -v universal-agent-canvas)"
  dpkg-query -L "$pkg" | grep -Fx "$exe"
  node scripts/packaging/payload.mjs "$tag" "$exe"
  cmp "$exe" <(dpkg-deb --fsys-tarfile "$out/$tag.deb" | tar -xOf - usr/bin/universal-agent-canvas)
  for resource in THIRD_PARTY_NOTICES.txt RUST_STANDARD_LIBRARY_NOTICES.html; do
    actual="$(dpkg-query -L "$pkg" | grep -F "/$resource")"
    cmp "$out/$prefix$resource" "$actual"
  done
  desktop="$(dpkg-query -L "$pkg" | grep -E '/applications/[^/]+\.desktop$')"
  grep -E '^Exec=.*universal-agent-canvas' "$desktop"
  node scripts/package-fixture.mjs check "$fixture" "$exe"
  # Both 0.42.20 and the candidate expect a shared Claude/Codex fixture ID.
  node scripts/portable-smoke.mjs "$exe"
  if [[ "$tag" == candidate ]]; then
    cmp "$(dpkg-query -L "$pkg" | grep -F '/WORKFLOW-LICENSES.txt')" docs/WORKFLOW-LICENSES.txt
    node scripts/workflow-mcp-check.mjs "$exe"
  fi
  check_user
  echo "Installed $tag verified"
}

install_build() {
  sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "$out/$1.deb"
  check_install "$1"
}

remove_build() {
  sudo dpkg --purge "$pkg"
  [[ ! -e "$exe" && ! -e "$desktop" ]]
  if dpkg-query -W "$pkg" >/dev/null 2>&1; then exit 3; fi
  check_user
}

install_build baseline
head -c 64 "$out/candidate.deb" >"$RUNNER_TEMP/truncated.deb"
if sudo dpkg --install "$RUNNER_TEMP/truncated.deb"; then exit 4; fi
check_install baseline
install_build candidate
check_install candidate
remove_build
install_build candidate
remove_build
install_build baseline
remove_build
echo 'Debian baseline, invalid update rejection, upgrade, relaunch, purge, clean install, manual rollback and purge passed.'
