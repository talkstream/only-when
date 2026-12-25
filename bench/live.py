"""Does the mod do its work in real sessions, and does Claude Code still write a call the way the gates read it? Five settings folders at once, a dozen `claude`
sessions against the stand-in for the API, no tokens.

    live.py        # under a minute; exit code 1 if anything is not as it should be

The guard of the test refuses DENYME, says something of TELLME, and notes each start. The commands themselves are harmless.
"""
import hashlib
import json
import os
import pty
import re
import select
import signal
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from bench import CLAUDE, MOD, bash
from stub import serve

GUARD = """#!/bin/sh
i=$(cat)
echo x >> "$0.starts"
case "$i" in *DENYME*) echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"no"}}';; esac
case "$i" in *TELLME*) echo '{"systemMessage":"told"}';; esac
"""


class Person:
    """A settings folder of its own, with one guard and one job in it."""

    def __init__(self, tmp: str) -> None:
        self.work, self.conf = os.path.join(tmp, "work"), os.path.join(tmp, "conf")
        for folder in (self.work, self.conf):
            os.makedirs(folder)
        self.guard, self.job, self.ran = os.path.join(self.conf, "guard.sh"), os.path.join(tmp, "job.txt"), os.path.join(tmp, "ran.txt")
        with open(self.guard, "w", encoding="utf-8") as fh:
            fh.write(GUARD)
        self.run = f"sh {self.guard}"
        gate = f"'{self.conf}/only-when.d/guard'"
        self.gated = f"[ -r {gate} ] && . {gate}; {self.run}"
        self.write(".claude.json", {"hasCompletedOnboarding": True, "customApiKeyResponses": {"approved": ["stub"], "rejected": []},
                                    "projects": {os.path.realpath(self.work): {"hasTrustDialogAccepted": True}}})

    def write(self, name: str, value: dict[str, Any]) -> None:
        with open(os.path.join(self.conf, name), "w", encoding="utf-8") as fh:
            json.dump(value, fh)

    def configure(self, mode: str, words: list[str], command: str) -> None:
        self.write("settings.json", {"permissions": {"allow": ["Bash"]}, "hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": command}]}]}})
        check = {"name": "guard", "event": "PreToolUse", "run": self.run, "when": {"input": words}, "files": {self.guard: hashlib.sha256(GUARD.encode()).hexdigest()}}
        self.write("only-when.json", {"mode": mode, "checks": [check], "jobs": [{"name": "tick", "every": "30s", "run": f"echo x >> {self.job}; echo tock"}]})

    def environment(self, port: int) -> dict[str, str]:
        env = {k: x for k, x in os.environ.items() if not k.startswith(("CLAUDE", "ANTHROPIC"))}
        return {**env, "ANTHROPIC_BASE_URL": f"http://127.0.0.1:{port}", "ANTHROPIC_API_KEY": "stub", "CLAUDE_CONFIG_DIR": self.conf,
                "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1", "TERM": "xterm-256color"}

    def session(self, prompt: str, *calls: str | list[Any], sub: tuple[str, ...] = ()) -> str:
        """`claude -p`; answers what it printed. `sub`: the commands of a subagent whose prompt is SCRIPT:sub."""
        stub = serve({"main": [bash(x) if isinstance(x, str) else x for x in calls], "sub": [bash(x) for x in sub]})
        try:
            done = subprocess.run([CLAUDE, "-p", prompt, "--strict-mcp-config", "--plugin-dir", MOD], cwd=self.work, env=self.environment(stub.server_address[1]),
                                  stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120, check=False)
        finally:
            stub.shutdown()
            stub.server_close()
        return done.stdout + done.stderr

    def sit(self, seconds: float) -> str:
        """A person at the prompt who types nothing, until the job ran or the time is up; answers what the screen held."""
        stub = serve({"main": []})
        ours, theirs = pty.openpty()
        sitting = subprocess.Popen([CLAUDE, "--strict-mcp-config", "--plugin-dir", MOD], cwd=self.work, env=self.environment(stub.server_address[1]),
                                   stdin=theirs, stdout=theirs, stderr=theirs, start_new_session=True)
        os.close(theirs)
        screen, until = b"", time.time() + seconds
        while time.time() < until and not os.path.exists(self.job):
            if select.select([ours], [], [], 0.5)[0]:
                try:
                    screen += os.read(ours, 65536)
                except OSError:
                    break
        time.sleep(1.5)
        os.close(ours)  # nobody reads its screen any more: closed first, or it waits to write a goodbye
        for sign in (signal.SIGTERM, signal.SIGKILL):
            try:
                os.killpg(sitting.pid, sign)
                sitting.wait(timeout=10)
                break
            except subprocess.TimeoutExpired:
                continue
            except ProcessLookupError:
                break
        stub.shutdown()
        stub.server_close()
        return screen.decode("utf-8", "replace")

    def starts(self) -> int:
        path = self.guard + ".starts"
        if not os.path.exists(path):
            return 0
        with open(path, encoding="utf-8") as fh:
            return len(fh.readlines())


def expect(label: str, is_right: bool, seen: str = "") -> bool:
    print("ok  " if is_right else "FAIL", label, "" if is_right else seen[-1200:], flush=True)
    return is_right


def form(me: Person) -> bool:
    """The text of a call as a hook reads it: what the gates take for granted, and what no gate could notice if it changed."""
    letters, good, events = "é <b> a/b", True, ("PreToolUse", "PostToolUse")
    held = {event: os.path.join(me.conf, f"{event}.txt") for event in events}
    hooks = {event: [{"matcher": "Bash", "hooks": [{"type": "command", "command": f"cat >> '{held[event]}'"}]}] for event in events}
    me.write("settings.json", {"permissions": {"allow": ["Bash", "Agent"]}, "hooks": hooks})
    agent = ["Agent", {"description": "bench", "prompt": "SCRIPT:sub", "subagent_type": "general-purpose"}]
    said = me.session("SCRIPT:main", f"echo '{letters}'", agent, sub=("echo from a subagent",))
    for event in events:
        calls: list[str] = []
        if os.path.exists(held[event]):
            with open(held[event], encoding="utf-8") as fh:
                calls = fh.read().splitlines()
        seen, answer = "\n".join(calls) or said, '"tool_response":.*' if event == "PostToolUse" else ""
        known = re.compile(r'\{"(?=.*"cwd":")(?=.*"permission_mode":").*"tool_name":"Bash".*"tool_input":.*' + answer + r"\}")
        good &= expect(f"{event}: a call is one object on one line, its fields named, the answer behind the input", len(calls) == 2 and all(known.fullmatch(x) for x in calls), seen)
        good &= expect(f"{event}: letters are not written as codes", any(letters in x for x in calls), seen)
        good &= expect(f"{event}: a subagent's call says that it is one",
                       any("from a subagent" in x and '"agent_id":"' in x and '"agent_type":"general-purpose"' in x for x in calls), seen)
    return good


def proof(me: Person) -> bool:
    """Two conditions that are too narrow: one misses a word to the person, the other a refusal. Each is corrected after its miss."""
    good = True
    for words, said, answer in (["nothing-like-it"], "TELLME", "systemMessage"), (["TELLME"], "DENYME", "permissionDecision"):
        me.configure("shadow", words, me.run)
        me.session("SCRIPT:main", "echo a", "echo b", f"echo {said} >> {me.ran}{said}", "echo c")
        good &= expect(f"shadow: the guard does what it does alone ({said})", os.path.exists(me.ran + said) == (said == "TELLME"))
        report = me.session("/only-when")
        good &= expect(f"shadow: its {answer} is a miss, and the only one", "Missed: 1." in report and answer in report, report)
    me.configure("shadow", ["DENYME", "TELLME"], me.run)
    report = me.session("/only-when")
    return expect("a corrected condition is a new start", "Missed" not in report and "shadow mode" in report, report) and good


def gates(me: Person) -> bool:
    me.configure("shadow", ["DENYME", "TELLME"], me.run)
    printed = me.session("/only-when gates")
    found = re.search(r"\[.*\]", printed, re.DOTALL)
    good = expect("/only-when gates prints the command", found is not None and json.loads(found[0])[0]["gated"] == me.gated, printed)
    me.configure("on", ["DENYME", "TELLME"], me.gated)
    time.sleep(1.1)  # some shells compare whole seconds
    me.session("/only-when")
    before = me.starts()
    me.session("SCRIPT:main", "echo a", "echo b", f"echo DENYME >> {me.ran}", "echo c")
    report, started = me.session("/only-when"), me.starts() - before
    good &= expect("on: what the guard refuses is refused", not os.path.exists(me.ran), report)
    return expect("on: the guard was started for that call and for no other", started == 1 and "sleeps when it is not needed" in report, f"{started} starts\n{report}") and good


def no_jobs(me: Person) -> bool:
    me.configure("shadow", ["DENYME"], me.run)
    me.session("SCRIPT:main", "sleep 32")
    return expect("a claude -p takes no jobs", not os.path.exists(me.job))


def jobs(me: Person) -> bool:
    me.configure("shadow", ["DENYME"], me.run)
    screen = me.sit(60)
    report = me.session("/only-when")
    return expect("with a person at the prompt the job ran, and its word is kept", os.path.exists(me.job) and re.search(r"tick, every 30s: \d+ min ago: tock", report) is not None, report + screen[-600:])


def main() -> int:
    # The parts share nothing, and most of the time they wait: all at once.
    parts = (form, proof, gates, no_jobs, jobs)
    with tempfile.TemporaryDirectory(prefix="only-when-live-", ignore_cleanup_errors=True) as tmp, ThreadPoolExecutor(len(parts)) as pool:
        going = [pool.submit(part, Person(os.path.join(tmp, part.__name__))) for part in parts]
        results = [one.result() for one in going]
    return int(not all(results))


if __name__ == "__main__":
    sys.exit(main())
