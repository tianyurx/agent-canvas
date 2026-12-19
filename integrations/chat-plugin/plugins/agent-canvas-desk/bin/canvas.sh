#!/bin/sh
# Finds an installed Agent Canvas with the workflow tools and starts it with the given arguments.
# Releases before 0.43 would open a window instead, so they are never started.
old=
for dir in "$HOME/Applications" /Applications; do
  for name in "Agent Canvas Remix" "Agent Canvas" "Universal Agent Canvas"; do
    app="$dir/$name.app/Contents"
    [ -x "$app/MacOS/universal-agent-canvas" ] || continue
    v=$(sed -n '/<key>CFBundleShortVersionString</{n;s/.*<string>\([0-9.]*\)<.*/\1/p;}' "$app/Info.plist" 2>/dev/null)
    major=${v%%.*}; rest=${v#*.}; minor=${rest%%.*}
    if [ "$name" = "Agent Canvas Remix" ] || [ "${major:-0}" -gt 0 ] || [ "${minor:-0}" -ge 43 ]; then
      exec "$app/MacOS/universal-agent-canvas" "$@"
    fi
    old="$name $v"
  done
done
if [ -n "$old" ]; then echo "Update Agent Canvas to 0.43 or later: https://canvas.playrill.app/#downloads ($old is installed)" >&2
else echo "Install Agent Canvas first: https://canvas.playrill.app/#downloads" >&2; fi
exit 1
