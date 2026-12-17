#!/bin/sh
# Passes one hook event to Agent Canvas. It keeps tool names, counts, tokens and model
# of a run this chat started, never commands, files or messages. Always succeeds.
sh "$(dirname "$0")/../bin/canvas.sh" hook "$1" >/dev/null 2>&1
exit 0
