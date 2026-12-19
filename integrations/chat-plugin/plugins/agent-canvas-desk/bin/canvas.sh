#!/bin/sh
# Finds an installed Agent Canvas with the desk tools and starts it with the given arguments.
# The desk tools (mcp --desk) first ship in 0.44, and an older release only prints a usage
# line, so releases before 0.44 are never started.
# Looks in every folder before it chooses, so an old copy in one folder does not hide a newer
# one in another. A Remix build is the person's own and wins. Otherwise the newest version wins.
best= bestkey=-1 old=
for dir in "$HOME/Applications" /Applications; do
  for name in "Agent Canvas Remix" "Agent Canvas" "Universal Agent Canvas"; do
    app="$dir/$name.app/Contents"
    [ -x "$app/MacOS/universal-agent-canvas" ] || continue
    [ "$name" = "Agent Canvas Remix" ] && exec "$app/MacOS/universal-agent-canvas" "$@"
    v=$(sed -n '/<key>CFBundleShortVersionString</{n;s/.*<string>\([0-9.]*\)<.*/\1/p;}' "$app/Info.plist" 2>/dev/null)
    # A version may have fewer than three parts, and a part may start with a zero, which the
    # shell would read as an octal number.
    major=${v%%.*}; rest=${v#*.}; [ "$rest" = "$v" ] && rest=0
    minor=${rest%%.*}; patch=${rest#*.}; [ "$patch" = "$rest" ] && patch=0; patch=${patch%%.*}
    case "$major$minor$patch" in ''|*[!0-9]*) major=0 minor=0 patch=0;; esac
    major=${major#"${major%%[!0]*}"}; minor=${minor#"${minor%%[!0]*}"}; patch=${patch#"${patch%%[!0]*}"}
    key=$(( ${major:-0} * 1000000 + ${minor:-0} * 1000 + ${patch:-0} ))
    if [ "$key" -lt 44000 ]; then old="$name $v"; continue; fi
    if [ "$key" -gt "$bestkey" ]; then best="$app/MacOS/universal-agent-canvas"; bestkey=$key; fi
  done
done
[ -n "$best" ] && exec "$best" "$@"
if [ -n "$old" ]; then echo "The desk tools need Agent Canvas 0.44 or later: https://canvas.playrill.app/#downloads ($old is installed)" >&2
else echo "Install Agent Canvas first: https://canvas.playrill.app/#downloads" >&2; fi
exit 1
