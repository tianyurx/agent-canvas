#!/usr/bin/env python3
"""macOS only. Exercise the Rust broker and a local Claude Code CLI with synthetic SSE."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading

QUESTION = {"questions": [{
    "header": "Format", "question": "Which layout?", "multiSelect": False,
    "options": [{"label": "Compact", "description": "Short"}, {"label": "Wide", "description": "Long"}],
}]}


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path.split("?")[0] != "/v1/messages":
            return self.send_error(404)
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if [tool.get("name") for tool in body.get("tools", [])] != ["AskUserQuestion"]:
            return self.send_error(400)
        ask = self.server.turns == 0
        if not ask:
            last = body["messages"][-1]["content"][0]
            if (last.get("tool_use_id") != "toolu_fixture" or last.get("is_error")
                    or "Compact" not in str(last.get("content"))):
                return self.send_error(400)
        self.server.turns += 1
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()

        def event(kind, **args):
            data = json.dumps(dict(type=kind, **args))
            self.wfile.write(f"event: {kind}\ndata: {data}\n\n".encode())
            self.wfile.flush()

        event("message_start", message=dict(id=f"msg_fixture{self.server.turns}", type="message",
              role="assistant", content=[], model="claude-sonnet-4-6", stop_reason=None,
              stop_sequence=None, usage=dict(input_tokens=10, output_tokens=1)))
        if ask:
            block = dict(type="tool_use", id="toolu_fixture", name="AskUserQuestion", input={})
            delta = dict(type="input_json_delta", partial_json=json.dumps(QUESTION))
        else:
            block = dict(type="text", text="")
            delta = dict(type="text_delta", text="Fixture ok")
        event("content_block_start", index=0, content_block=block)
        event("content_block_delta", index=0, delta=delta)
        event("content_block_stop", index=0)
        event("message_delta", delta=dict(stop_reason="tool_use" if ask else "end_turn",
              stop_sequence=None), usage=dict(output_tokens=12))
        event("message_stop")


def stdio():
    cli = os.environ.get("CANVAS_CLAUDE_CHECK") or shutil.which("claude")
    if not cli:
        raise SystemExit("Set CANVAS_CLAUDE_CHECK to the installed Claude Code executable.")
    with tempfile.TemporaryDirectory(prefix="canvas-claude-") as folder, \
            ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        root = str(Path(folder).resolve())
        target = root + "/claude"
        subprocess.run(["/bin/cp", "-c", str(Path(cli).resolve()), target], check=True)
        # --bare removes AskUserQuestion in 2.1.341. Use an isolated signed-out home
        # and restrict the native process to loopback, with no user home or Keychain.
        profile = f"""(version 1)(allow default)
            (deny file-read* file-write* (subpath {json.dumps(str(Path.home()))}))
            (allow file-read* file-write* (subpath {json.dumps(root)}))
            (deny network*)(allow network-outbound (remote ip "localhost:{server.server_port}"))
            (deny mach-lookup (global-name "com.apple.securityd")
                (global-name "com.apple.securityd.xpc")(global-name "com.apple.secd"))
            (deny process-exec (literal "/usr/bin/security"))"""
        server.turns = 0
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            subprocess.run(["/usr/bin/sandbox-exec", "-p", profile, target,
                "--print", "--input-format", "stream-json", "--output-format", "stream-json",
                "--verbose", "--permission-prompt-tool", "stdio", "--tools", "AskUserQuestion",
                "--no-session-persistence", "--strict-mcp-config", "--disable-slash-commands",
                "--no-chrome", "--setting-sources", "", "--model", "claude-sonnet-4-6"],
                cwd=root, check=True, timeout=20, stderr=subprocess.DEVNULL,
                env=dict(HOME=root, CFFIXED_USER_HOME=root, TMPDIR=root + "/", PATH="/usr/bin:/bin",
                    CLAUDE_CONFIG_DIR=root + "/.claude", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1",
                    DISABLE_AUTOUPDATER="1", DISABLE_ERROR_REPORTING="1", DISABLE_TELEMETRY="1",
                    ANTHROPIC_API_KEY="inert-fixture", ANTHROPIC_BASE_URL=f"http://127.0.0.1:{server.server_port}"))
        finally:
            server.shutdown()
        if server.turns != 2:
            raise SystemExit("Claude Code did not return exactly one answer.")


if __name__ == "__main__":
    if sys.platform != "darwin":
        raise SystemExit("This fixture requires macOS sandbox-exec.")
    if sys.argv[1:] == ["--stdio"]:
        stdio()
    else:
        subprocess.run(["cargo", "test", "--offline", "managed_claude::tests::loopback",
                        "--", "--ignored", "--exact"], check=True,
                       cwd=Path(__file__).resolve().parents[1] / "src-tauri")
