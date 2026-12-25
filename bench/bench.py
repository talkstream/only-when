"""What do hooks cost inside Claude Code, and what does each way of running them save?

One cell is one `claude -p` session against a stand-in for the API (stub.py): CALLS Bash calls of one short command, no tokens. The CPU is that of
the whole process tree, from the kernel's account of finished children, so a cell runs in a fresh Python of its own. Your settings are not read:
each session has an empty settings folder.

    bench.py check                 # every way must still deny what "as is" denies
    bench.py run REPEATS [SET...]  # appends to raw.jsonl; cells in random order inside a repeat, one at a time
    report.py raw.jsonl            # the table

Needs claude, Python 3.10, jq and node 24 or later. `plugins` needs hookify, claude-security and security-guidance installed.
"""
import glob
import hashlib
import json
import os
import random
import resource
import shutil
import subprocess
import sys
import tempfile
import time
from typing import Any

from guards import GUARDS
from stub import serve

HERE = os.path.dirname(os.path.abspath(__file__))
MOD = os.path.dirname(HERE)
GUARD_PY, GUARD_SH = os.path.join(HERE, "guards.py"), os.path.join(HERE, "guard.sh")
PYTHON = os.path.realpath(sys.executable)  # the interpreter itself, not a version manager's shim
CLAUDE = os.path.realpath(shutil.which("claude") or "claude")  # pinned: an update in the middle would mix two versions
CALLS = int(os.environ.get("BENCH_CALLS", "200"))
WHEN = ["chmod", "git*push", "git*commit", "curl", "ssh", "sed*-i", "docker", "npm*publish", "rm[!A-Za-z0-9_]", "psql", "sudo", "kubectl"]

# What a call is to the guards: none is needed; none is, and `if` cannot tell; one is; one is, and `if` starts them all.
KINDS = {"quiet": "true", "subst": "echo $(echo x) > /dev/null", "firing": "chmod 755 .", "both": "echo $(echo x) > /dev/null; chmod 755 ."}
WAYS = ["none", "as is", "if", "sh dispatcher", "py dispatcher", "http", "gates", "gates+mod"]
SETS = {"synth1": WAYS, "synth3": WAYS, "synth12": WAYS, "plugins": ["none", "as is"]}
PLUGINS = ("hookify", "claude-security", "security-guidance")


def bash(text: str) -> list[Any]:
    return ["Bash", {"command": text, "description": "bench"}]


def guard(k: int) -> str:
    return f"{PYTHON} {GUARD_PY} run {k}" if k % 2 == 0 else f"bash {GUARD_SH} '{GUARDS[k].ere}'"


def entry(*handlers: dict[str, Any]) -> dict[str, Any]:
    return {"PreToolUse": [{"matcher": "Bash", "hooks": list(handlers)}]}


def command(text: str, **more: Any) -> dict[str, Any]:
    return {"type": "command", "command": text, **more}


def dispatcher(n: int) -> str:
    """One shell for all: starts only the guards whose words stand in the command, and passes on the first answer."""
    lines = ["#!/bin/sh", "IFS= read -r i", """c=${i#*'"command":"'}""", """ask() { o=$(printf '%s\\n' "$i" | "$@") || exit $?; [ -z "$o" ] || { printf '%s\\n' "$o"; exit 0; }; }"""]
    return "\n".join([*lines, *(f'case "$c" in {GUARDS[k].glob}) ask {guard(k)};; esac' for k in range(n)), "exit 0", ""])


def sha256(path: str) -> str:
    with open(path, "rb") as fh:
        return hashlib.sha256(fh.read()).hexdigest()


def gated(n: int, conf: str) -> list[str]:
    """The registry and the gates as the mod leaves them; answers the commands for the settings."""
    files = {GUARD_PY: sha256(GUARD_PY), GUARD_SH: sha256(GUARD_SH)}
    checks = [{"name": f"guard-{k}", "event": "PreToolUse", "run": guard(k), "when": {"input": [WHEN[k]]}, "files": files} for k in range(n)]
    with open(os.path.join(conf, "only-when.json"), "w", encoding="utf-8") as fh:
        json.dump({"mode": "on", "checks": checks}, fh)
    rows = json.dumps([{"check": check, "place": conf, "isShort": True} for check in checks])
    made = json.loads(subprocess.run(["node", "--import", "./resolve.mjs", "gates.mjs"], cwd=HERE, input=rows, capture_output=True, text=True, check=True).stdout)
    folder = os.path.join(conf, "only-when.d")
    os.makedirs(folder)
    for check, row in zip(checks, made, strict=True):
        path = os.path.join(folder, str(check["name"]))
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(row["gate"])
        os.utime(path, (time.time() + 10,) * 2)  # the settings are written after this, and a gate has to be newer than they are
    return [row["command"] for row in made]


def newest(plugin: str) -> str:
    pattern = os.path.expanduser(f"~/.claude/plugins/cache/claude-plugins-official/{plugin}/*/hooks/hooks.json")
    return os.path.dirname(os.path.dirname(max(glob.glob(pattern), key=os.path.getmtime)))


def without_tool_hooks(root: str, conf: str) -> str:
    """The same plugin without its hooks on tool calls: what it costs apart from them."""
    copy = os.path.join(conf, "stripped", os.path.basename(os.path.dirname(root)))
    shutil.copytree(root, copy)
    path = os.path.join(copy, "hooks", "hooks.json")
    with open(path, encoding="utf-8") as fh:
        table = json.load(fh)
    for event in ("PreToolUse", "PostToolUse"):
        table["hooks"].pop(event, None)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(table, fh)
    return copy


def way(group: str, name: str, conf: str) -> dict[str, Any]:
    """{hooks, plugins, http, env} for one way of running one set of hooks; the files it needs go to `conf`."""
    if group == "plugins":
        roots = [newest(plugin) for plugin in PLUGINS]
        # The review by a model is off: it would build a Python environment at each start and call the API.
        return {"plugins": roots if name == "as is" else [without_tool_hooks(root, conf) for root in roots], "env": {"ENABLE_CODE_SECURITY_REVIEW": "0"}}
    n = int(group.removeprefix("synth"))
    if name == "as is":
        return {"hooks": entry(*(command(guard(k)) for k in range(n)))}
    if name == "if":
        return {"hooks": entry(*(command(guard(k), **{"if": GUARDS[k].rule}) for k in range(n)))}
    if name == "sh dispatcher":
        path = os.path.join(conf, "dispatch.sh")
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(dispatcher(n))
        return {"hooks": entry(command(f"sh {path}"))}
    if name == "py dispatcher":
        return {"hooks": entry(command(f"{PYTHON} {GUARD_PY} all {n}"))}
    if name == "http":
        return {"http": n}
    if name.startswith("gates"):
        return {"hooks": entry(*(command(text) for text in gated(n, conf))), "plugins": [MOD] if name == "gates+mod" else []}
    return {}


def session(group: str, name: str, script: list[list[Any]], timeout: float = 600) -> dict[str, Any]:
    with tempfile.TemporaryDirectory(prefix="only-when-", ignore_cleanup_errors=True) as tmp:
        work, conf, out = (os.path.join(tmp, x) for x in ("work", "conf", "out"))
        for folder in (work, conf, out):
            os.makedirs(folder)
        how = way(group, name, conf)
        hooks, service = how.get("hooks", {}), None
        if "http" in how:
            service = subprocess.Popen([PYTHON, GUARD_PY, "serve", str(how["http"])], stdout=subprocess.PIPE, text=True)
            assert service.stdout is not None
            hooks = entry({"type": "http", "url": f"http://127.0.0.1:{service.stdout.readline().strip()}/"})
        with open(os.path.join(conf, "settings.json"), "w", encoding="utf-8") as fh:
            json.dump({"permissions": {"allow": ["Bash"]}, "hooks": hooks}, fh)
        with open(os.path.join(conf, ".claude.json"), "w", encoding="utf-8") as fh:
            json.dump({"hasCompletedOnboarding": True, "projects": {os.path.realpath(work): {"hasTrustDialogAccepted": True}}}, fh)
        stub = serve({"main": script})
        env = {k: x for k, x in os.environ.items() if not k.startswith(("CLAUDE", "ANTHROPIC"))}
        env.update(ANTHROPIC_BASE_URL=f"http://127.0.0.1:{stub.server_address[1]}", ANTHROPIC_API_KEY="stub", CLAUDE_CONFIG_DIR=conf, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1", **how.get("env", {}))
        argv = [CLAUDE, "-p", "SCRIPT:main", "--strict-mcp-config", *(x for root in how.get("plugins", []) for x in ("--plugin-dir", root))]
        try:
            done = subprocess.run(argv, cwd=work, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=timeout, check=False)
            code, error = done.returncode, done.stderr[-300:]
        except subprocess.TimeoutExpired:
            code, error = -1, "timeout"
        finally:
            stub.shutdown()
            stub.server_close()
            if service:
                service.terminate()
                service.wait()
        used = resource.getrusage(resource.RUSAGE_CHILDREN)
        ran = os.path.join(out, "ran.txt")
        steps = [b - a for a, b in zip(stub.stamps, stub.stamps[1:], strict=False)]
        return {"ok": code == 0 and len(steps) == len(script), "cpu": round(used.ru_utime + used.ru_stime, 4), "steps": [round(x, 5) for x in steps],
                "ran": open(ran, encoding="utf-8").read().split() if os.path.exists(ran) else [], "error": error if code else ""}


# A guard denies when its own word stands in a command together with DENYME.
SCENES = [("first", "echo first"), ("chmod", "chmod DENYME; echo chmod"), ("lines", "echo x > /dev/null\nchmod DENYME; echo lines"), ("allowed", "chmod 755 .; echo allowed"),
          ("option", "git -C /nonexistent commit DENYME; echo option"), ("far", "kubectl DENYME; echo far"), ("last", "echo last")]
STOPPED_BY = {"chmod": 0, "lines": 0, "option": 2, "far": 11}


def check() -> int:
    bad = 0
    for group in ("synth1", "synth3", "synth12"):
        for name in SETS[group]:
            guards = 0 if name == "none" else int(group.removeprefix("synth"))
            got = session(group, name, [bash(f"{text} >> ../out/ran.txt") for _, text in SCENES])
            want = [mark for mark, _ in SCENES if STOPPED_BY.get(mark, 99) >= guards]
            bad += got["ran"] != want
            print("ok  " if got["ran"] == want else "FAIL", group, name, "" if got["ran"] == want else f"{got['ran']} {got['error']}", flush=True)
    return int(bad > 0)


def kinds_of(group: str, name: str) -> list[str]:
    if group == "plugins" or name in ("py dispatcher", "http"):
        return ["quiet"]
    return ["quiet", "firing"] if group == "synth1" else list(KINDS)


def run(repeats: int, groups: list[str]) -> int:
    version = subprocess.run([CLAUDE, "--version"], capture_output=True, text=True, check=False).stdout.strip()
    failed = 0
    for i in range(repeats):
        plan = [(g, n, k) for g in groups for n in SETS[g] for k in kinds_of(g, n)]
        random.Random(i).shuffle(plan)
        for g, n, k in plan:
            spec = {"set": g, "way": n, "kind": k, "calls": CALLS, "repeat": i}
            cell = subprocess.run([sys.executable, os.path.abspath(__file__), "cell", json.dumps(spec)], capture_output=True, text=True, check=False)
            got = json.loads(cell.stdout) if cell.returncode == 0 else {"ok": False, "error": cell.stderr[-300:]}
            failed += not got["ok"]
            with open(os.path.join(HERE, "raw.jsonl"), "a", encoding="utf-8") as fh:
                fh.write(json.dumps({**spec, **got, "load": round(os.getloadavg()[0], 1), "version": version}) + "\n")
            print(i, g, n, k, got.get("cpu"), "" if got["ok"] else f"FAILED {got.get('error')}", flush=True)
    return int(failed > 0)


def main() -> int:
    if sys.argv[1] == "check":
        return check()
    if sys.argv[1] == "cell":
        spec = json.loads(sys.argv[2])
        print(json.dumps(session(spec["set"], spec["way"], [bash(KINDS[spec["kind"]])] * spec["calls"])))
        return 0
    return run(int(sys.argv[2]), sys.argv[3:] or list(SETS))


if __name__ == "__main__":
    sys.exit(main())
