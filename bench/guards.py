"""Twelve ordinary guards for the synthetic sets: half python3, half bash with jq, each caring about one kind of command.

A guard denies when its trigger stands in the command together with the word DENYME, and says nothing otherwise.
`run K` is one guard in one process; `all N` a dispatcher, N guards in one process; `serve N` the same behind HTTP; `lines N` a held
child, a JSON line in and a line out.
"""
import json
import re
import sys
from typing import Any, NamedTuple


class Guard(NamedTuple):
    pattern: str  # over the command: JavaScript and Python
    rule: str     # the closest `if` rule the settings can express
    ere: str      # the same for grep -E, which reads line by line
    glob: str     # a cheap superset for the shell's `case`, over the JSON text of the command


GUARDS = [
    Guard(r"\bchmod\b", "Bash(chmod *)", r"\bchmod\b", "*chmod*"),
    Guard(r"\bgit\b[^;&|\n]*\bpush\b", "Bash(git*push*)", r"\bgit\b[^;&|]*\bpush\b", "*push*"),
    Guard(r"\bgit\b[^;&|\n]*\bcommit\b", "Bash(git*commit*)", r"\bgit\b[^;&|]*\bcommit\b", "*commit*"),
    Guard(r"\bcurl\b", "Bash(curl *)", r"\bcurl\b", "*curl*"),
    Guard(r"\bssh\b", "Bash(ssh *)", r"\bssh\b", "*ssh*"),
    Guard(r"\bsed\s+-i", "Bash(sed -i *)", r"\bsed[[:space:]]+-i", "*sed*-i*"),
    Guard(r"\bdocker\b", "Bash(docker *)", r"\bdocker\b", "*docker*"),
    Guard(r"\bnpm\b[^;&|\n]*\bpublish\b", "Bash(npm*publish*)", r"\bnpm\b[^;&|]*\bpublish\b", "*publish*"),
    Guard(r"\brm\b", "Bash(rm *)", r"\brm\b", "*rm[!A-Za-z0-9_]*"),
    Guard(r"\bpsql\b", "Bash(psql *)", r"\bpsql\b", "*psql*"),
    Guard(r"\bsudo\b", "Bash(sudo *)", r"\bsudo\b", "*sudo*"),
    Guard(r"\bkubectl\b", "Bash(kubectl *)", r"\bkubectl\b", "*kubectl*")]
DENY = {"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "bench guard"}}


def judge(payload: dict[str, Any], numbers: range | list[int]) -> dict[str, Any] | None:
    command = str((payload.get("tool_input") or {}).get("command") or "")
    return DENY if any(re.search(GUARDS[k].pattern, command) and "DENYME" in command for k in numbers) else None


def serve(n: int) -> None:
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer  # only this mode pays for it

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            del format, args

        def do_POST(self) -> None:
            answer = judge(json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0))), range(n))
            data = json.dumps(answer or {}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    print(server.server_address[1], flush=True)
    server.serve_forever()


def main() -> None:
    mode, n = sys.argv[1], int(sys.argv[2])
    if mode == "serve":
        serve(n)
    elif mode == "lines":
        for line in sys.stdin:
            print(json.dumps(judge(json.loads(line), range(n)) or {}), flush=True)
    else:
        answer = judge(json.load(sys.stdin), [n] if mode == "run" else range(n))
        if answer:
            print(json.dumps(answer))


if __name__ == "__main__":
    main()
