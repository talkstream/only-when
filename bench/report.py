"""Raw cells -> the CPU and the wait of one call over a session without hooks: medians over the repeats, and the gain on a mix of commands.

    report.py FILE...    # raw.jsonl of a run of yours, or first.csv and second.csv
"""
import csv
import json
import os
import statistics as st
import sys
from collections import defaultdict
from typing import Any

HERE = os.path.dirname(os.path.abspath(__file__))


def load(path: str) -> list[dict[str, Any]]:
    with open(path, encoding="utf-8", newline="") as fh:
        if path.endswith(".csv"):
            return [{**row, "calls": int(row["calls"]), "cpu": float(row["cpu"]), "step": float(row["step"])} for row in csv.DictReader(fh)]
        rows = [json.loads(line) for line in fh]
    return [{**row, "step": st.median(row["steps"])} for row in rows if row["ok"]]


def main() -> None:
    with open(os.path.join(HERE, "weights.json"), encoding="utf-8") as fh:
        weights = json.load(fh)
    for path in sys.argv[1:]:
        cells = {(r["set"], r["way"], r["kind"], str(r["repeat"])): r for r in load(path)}
        cpu: dict[tuple[str, str, str], list[float]] = defaultdict(list)
        wait: dict[tuple[str, str, str], list[float]] = defaultdict(list)
        for (group, way, kind, repeat), cell in cells.items():
            base = cells.get((group, "none", kind, repeat))
            if base and way != "none":
                cpu[group, way, kind].append(1000 * (cell["cpu"] - base["cpu"]) / cell["calls"])
                wait[group, way, kind].append(1000 * (cell["step"] - base["step"]))
        print(f"{path}: {len(cells)} cells\n{'':32}CPU ms   wait ms")
        for key in sorted(cpu):
            print(f"{key[0]:8} {key[1]:14} {key[2]:7} {st.median(cpu[key]):8.1f}  {st.median(wait[key]):8.1f}   n={len(cpu[key])}")
        for guards, shares in weights.items():
            group = f"synth{guards}"
            ways = sorted({w for g, w, _ in cpu if g == group and all((g, w, kind) in cpu for kind in shares)})
            mixed = {w: sum(share * st.median(cpu[group, w, kind]) for kind, share in shares.items()) for w in ways}
            if "as is" in mixed:
                print(f"{group}, a real mix of commands: " + ", ".join(f"{w} {ms:.1f} ms ({1 - ms / mixed['as is']:.1%} less)" for w, ms in sorted(mixed.items(), key=lambda x: -x[1])))


if __name__ == "__main__":
    main()
