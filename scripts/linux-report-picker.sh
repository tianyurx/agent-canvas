#!/usr/bin/env bash
# Exercise the native GTK file picker or interrupt its diagnostic on a private display.
set -euo pipefail
[[ $(uname -s) == Linux ]]
if (( $# < 1 || $# > 2 )) || [[ $# == 2 && $2 != --early-close ]]; then
  echo "Usage: $0 <desktop-binary> [--early-close]" >&2
  exit 2
fi
for tool in dbus-run-session xvfb-run xauth openbox xdotool node git; do command -v "$tool" >/dev/null; done
binary=$(realpath "$1")
cd "$(dirname "$0")/.."
test -x "$binary"
lab=$(mktemp -d /tmp/canvas-picker-XXXXXXXX)
trap 'rm -rf -- "$lab"' EXIT
env -i PATH="$PATH" LC_ALL=C.UTF-8 HOME="$lab" TMPDIR="$lab" XDG_RUNTIME_DIR="$lab" \
  GDK_BACKEND=x11 GTK_USE_PORTAL=0 NO_AT_BRIDGE=1 LIBGL_ALWAYS_SOFTWARE=1 \
  WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1 \
  dbus-run-session -- xvfb-run -a -s '-screen 0 1600x1000x24 -nolisten tcp' \
  bash -euo pipefail -s -- "$binary" "${2:-}" <<'PRIVATE_DISPLAY'
lab=$HOME
log="$lab/progress"
openbox >"$lab/wm" 2>&1 & wm=$!
node scripts/portable-smoke.mjs "$1" --report-picker >"$log" 2>&1 & runner=$!
cleanup() {
  status=$?
  if (( status )); then tail -n 14 "$log" >&2; fi
  if (( status )); then kill "$runner" 2>/dev/null || true; fi
  kill "$wm" 2>/dev/null || true
}
trap cleanup EXIT
wait_step() {
  local until=$((SECONDS + 20))
  if [[ $1 == 117 ]]; then until=$((SECONDS + 95)); fi
  until grep -q "step=$1 .*warning=false" "$log"; do
    if ! kill -0 "$runner" 2>/dev/null || (( SECONDS > until )); then
      echo "Missing native picker step $1" >&2
      exit 1
    fi
    sleep .12
  done
  echo "WebView reached step $1"
}
active() { xdotool getactivewindow 2>/dev/null || true; }
if [[ $2 == --early-close ]]; then wait_step 3; else wait_step 117; fi
app=$(active)
# Builds before the rename use the longer window title.
[[ -n "$app" && $(xdotool getwindowname "$app") =~ ^(Agent|Universal\ Agent)\ Canvas$ ]]
if [[ $2 == --early-close ]]; then
  # A missed key chord used to wait for the entire file-picker timeout.
  # Only count an actual early close, before the synthetic question is answered.
  xdotool key --clearmodifiers --delay 120 alt+F4
  deadline=$((SECONDS + 8))
  until grep -Fxq 'Portable close event=Closing ordered=false' "$log"; do
    if ! kill -0 "$runner" 2>/dev/null || (( SECONDS >= deadline )); then
      echo 'No early window-close event observed.' >&2
      exit 1
    fi
    sleep .12
  done
  if wait "$runner"; then echo 'An interrupted check passed unexpectedly.' >&2; exit 1; fi
  grep -Fx 'Portable close event=Closing ordered=false' "$log"
  grep -Fx 'Portable close event=Exited ordered=false' "$log"
  grep -q 'Missing UI result' "$log"
  if grep -Eq 'Packaged question reply verified|Verified last-window close|passed empty state' "$log"; then exit 1; fi
  echo 'Rejected an early window close before the question receipt.'
  exit 0
fi
# Test two known Git trees against the same independent CSV requirement.
# Only the driver runs commands. Canvas receives the resulting XML files.
cd "$lab"
export GIT_CONFIG_NOSYSTEM=1
git init -q --template= --initial-branch=sample .
cat > boundary.test.cjs <<'TEST'
const {test} = require('node:test')
const {strictEqual} = require('node:assert')
const label = require('./labels.cjs')
test('boundary', () => {
  strictEqual(label('  A  ', false), 'A')
  strictEqual(label('  A  ', true), '  A  ', 'Canvas hidden fixture: log')
})
TEST
echo 'module.exports = (value, quoted) => value.trim()' > labels.cjs
git add labels.cjs boundary.test.cjs
before=$(git write-tree)
if node --test --test-reporter=junit boundary.test.cjs >failed.xml; then exit 1; fi
grep -q 'Canvas hidden fixture: log' failed.xml
echo 'module.exports = (value, quoted) => quoted ? value : value.trim()' > labels.cjs
git add labels.cjs
after=$(git write-tree)
[[ $(git diff --name-only "$before" "$after") == labels.cjs ]]
node --test --test-reporter=junit boundary.test.cjs >passed.xml
echo "CSV test trees $before $after"
cp "$lab/passed.xml" "$lab/stale.xml"
touch -t 200001010000 "$lab/stale.xml"
choose() {
  local picker=""
  [[ $(active) == "$app" ]]
  xdotool key --clearmodifiers space
  for i in {1..100}; do
    picker=$(active)
    if [[ -n "$picker" && "$picker" != "$app" ]]; then break; fi
    sleep .08
  done
  [[ -n "$picker" && "$picker" != "$app" ]] || { echo 'Chooser did not open' >&2; exit 1; }
  [[ $(xdotool getwindowname "$picker") == 'Select File' ]] || { echo 'Unexpected dialog' >&2; exit 1; }
  echo "GTK Select File opened for $1"
  sleep .3
  if [[ $1 == cancel ]]; then
    xdotool key Escape
  else
    # GTK creates the location entry on key press. Let it realize the
    # widget before XTEST delivers the key releases to the new entry.
    xdotool keydown ctrl+l
    sleep .3
    xdotool keyup ctrl+l
    xdotool type --delay 3 "$lab/$1.xml"
    sleep .4
    [[ $(active) == "$picker" ]]
    xdotool key Return
  fi
  for i in {1..100}; do
    if [[ $(active) == "$app" ]]; then return; fi
    sleep .08
  done
  echo 'Chooser did not close' >&2
  exit 1
}
choose stale
wait_step 118
choose failed
wait_step 119
choose cancel
wait_step 120
choose passed
wait "$runner"
git diff --exit-code --quiet "$after" -- boundary.test.cjs labels.cjs
[[ $(git write-tree) == "$after" ]]
grep -q 'step=116 .*warning=false' "$log"
grep -q 'Packaged question reply verified' "$log"
if grep -Eq 'CRITICAL|warning=true' "$log"; then
  echo 'Native diagnostic reported a warning or critical error' >&2
  exit 1
fi
echo 'GTK picker passed with stale, failed, cancelled and clean reports. Verified explicit review and question receipt.'
PRIVATE_DISPLAY
