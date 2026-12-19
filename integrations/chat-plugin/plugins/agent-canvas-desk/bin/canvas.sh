#!/bin/sh
# Finds an installed Agent Canvas with the desk tools and starts it with the given arguments.
# An app before the minimum is never started: it either has no desk tools and exits with a
# usage error, which a chat would only see as a failed connection, or has the first form of
# them, without the limits on which chats a chat may read. The message names the installed
# version and where to get a newer one.
# Looks in every folder before it chooses, so an old copy in one folder does not hide a newer
# one in another. A Remix build is the person's own and wins. Otherwise the newest version wins.
MIN=0.44.1

# Prints a comparable number for a version such as 1.2, 1.2.3 or 1. A missing part counts
# as 0, and leading zeros are dropped so that `$(( ))` does not read 08 as octal.
key() {
  v=$1
  major=${v%%.*}; rest=${v#*.}; [ "$rest" = "$v" ] && rest=0
  minor=${rest%%.*}; patch=${rest#*.}; [ "$patch" = "$rest" ] && patch=0; patch=${patch%%.*}
  case "$major$minor$patch" in ''|*[!0-9]*) major=0 minor=0 patch=0;; esac
  major=${major#"${major%%[!0]*}"}; minor=${minor#"${minor%%[!0]*}"}; patch=${patch#"${patch%%[!0]*}"}
  echo $(( ${major:-0} * 1000000 + ${minor:-0} * 1000 + ${patch:-0} ))
}

min=$(key "$MIN")
best= bestkey=-1 old=
for dir in "$HOME/Applications" /Applications; do
  for name in "Agent Canvas Remix" "Agent Canvas" "Universal Agent Canvas"; do
    app="$dir/$name.app/Contents"
    [ -x "$app/MacOS/universal-agent-canvas" ] || continue
    [ "$name" = "Agent Canvas Remix" ] && exec "$app/MacOS/universal-agent-canvas" "$@"
    version=$(sed -n '/<key>CFBundleShortVersionString</{n;s/.*<string>\([0-9.]*\)<.*/\1/p;}' "$app/Info.plist" 2>/dev/null)
    k=$(key "$version")
    if [ "$k" -lt "$min" ]; then old="$name ${version:-of unknown version}"; continue; fi
    if [ "$k" -gt "$bestkey" ]; then best="$app/MacOS/universal-agent-canvas"; bestkey=$k; fi
  done
done
[ -n "$best" ] && exec "$best" "$@"
if [ -n "$old" ]; then echo "The desk tools need Agent Canvas $MIN or later, and $old is installed. Update it: https://canvas.playrill.app/#downloads" >&2
else echo "Install Agent Canvas $MIN or later first: https://canvas.playrill.app/#downloads" >&2; fi
exit 1
