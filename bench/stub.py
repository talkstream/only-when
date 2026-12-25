"""A stand-in for the Messages API: answers Claude Code with scripted tool calls, so a run costs no tokens.

The script is chosen by a marker in the first user message of the conversation: `SCRIPT:<name>`.
A script is a JSON file {"name": [[tool, input], ...]}. The step is the number of tool_use blocks the
conversation already holds, so the stub keeps no state and serves parallel sessions and subagents alike.
"""
import json
import re
import sys
import threading
import time
from collections.abc import Callable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

MARK = re.compile(r"SCRIPT:([\w-]+)")


def text_of(message: dict[str, Any]) -> str:
    content = message.get("content")
    if isinstance(content, str):
        return content
    return "\n".join(b.get("text", "") for b in content or [] if isinstance(b, dict) and b.get("type") == "text")


def next_step(body: dict[str, Any], scripts: dict[str, list[Any]]) -> tuple[str, Any] | None:
    """The tool call this conversation is due, or None when its script is over (or it has none)."""
    messages = body.get("messages") or []
    name = next((m.group(1) for x in messages if x.get("role") == "user" for m in [MARK.search(text_of(x))] if m), None)
    if name is None or name not in scripts or not body.get("tools"):
        return None
    done = sum(1 for x in messages if x.get("role") == "assistant" and isinstance(x.get("content"), list)
               for b in x["content"] if b.get("type") == "tool_use")
    steps = scripts[name]
    return (steps[done][0], steps[done][1]) if done < len(steps) else None


def events(body: dict[str, Any], step: tuple[str, Any] | None, serial: int) -> list[dict[str, Any]]:
    usage = {"input_tokens": 1, "output_tokens": 1, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0}
    block: dict[str, Any]
    delta: dict[str, Any]
    if step:
        block = {"type": "tool_use", "id": f"toolu_stub{serial:08d}", "name": step[0], "input": {}}
        delta = {"type": "input_json_delta", "partial_json": json.dumps(step[1])}
    else:
        block, delta = {"type": "text", "text": ""}, {"type": "text_delta", "text": "done"}
    return [
        {"type": "message_start", "message": {"id": f"msg_stub{serial:08d}", "type": "message", "role": "assistant", "model": body.get("model", "stub"),
                                              "content": [], "stop_reason": None, "stop_sequence": None, "usage": usage}},
        {"type": "content_block_start", "index": 0, "content_block": block},
        {"type": "content_block_delta", "index": 0, "delta": delta},
        {"type": "content_block_stop", "index": 0},
        {"type": "message_delta", "delta": {"stop_reason": "tool_use" if step else "end_turn", "stop_sequence": None}, "usage": usage},
        {"type": "message_stop"}]


class Stub(ThreadingHTTPServer):
    """`stamps`: when each scripted step was asked for. `on_step`, if set, is called at that moment and its answer kept in `notes`."""
    daemon_threads = True

    def __init__(self, address: tuple[str, int], handler: type[BaseHTTPRequestHandler]) -> None:
        super().__init__(address, handler)
        self.stamps: list[float] = []
        self.notes: list[Any] = []
        self.on_step: Callable[[], Any] | None = None


def serve(scripts: dict[str, list[Any]], port: int = 0) -> Stub:
    lock = threading.Lock()
    serial = [0]

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            del format, args

        def send(self, code: int, kind: str, data: bytes) -> None:
            self.send_response(code)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:
            self.send(200, "application/json", b"{}")

        def do_HEAD(self) -> None:
            self.send_response(200)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_POST(self) -> None:
            raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            if "/v1/messages" not in self.path or "count_tokens" in self.path:
                self.send(200, "application/json", b'{"input_tokens": 1}')
                return
            body = json.loads(raw)
            with lock:
                serial[0] += 1
                n = serial[0]
            step = next_step(body, scripts)
            if body.get("tools"):
                stub.stamps.append(time.perf_counter())
                if stub.on_step:
                    stub.notes.append(stub.on_step())
            out = events(body, step, n)
            if body.get("stream"):
                self.send(200, "text/event-stream", "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in out).encode())
                return
            message = dict(out[0]["message"], content=[{"type": "text", "text": "done"}], stop_reason="end_turn")
            self.send(200, "application/json", json.dumps(message).encode())

    server = stub = Stub(("127.0.0.1", port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as fh:
        srv = serve(json.load(fh), int(sys.argv[2]) if len(sys.argv) > 2 else 0)
    print(srv.server_address[1], flush=True)
    threading.Event().wait()
