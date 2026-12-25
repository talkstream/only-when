# The bench

What hooks on Bash cost inside Claude Code, and what each way of running them saves.
Each cell is one real `claude -p` session of 200 Bash calls against a stand-in for the
API, so a run costs no tokens and reads none of your settings.

    node --import ./resolve.mjs shells.mjs    # do the gates do in real shells what the mod says?
    python3 live.py              # and the mod in real sessions?
    python3 bench.py check       # does every way still deny what it must?
    python3 bench.py run 10      # some hours; appends to raw.jsonl
    python3 report.py raw.jsonl

| File | What is in it |
| --- | --- |
| [`RULES.md`](RULES.md) | The rules of each decision, written before its run, and what came of it |
| `first.csv`, `second.csv`, `third.csv` | The cells of the three runs. The proposal quotes the third |
| `linux.csv` | A run on Ubuntu 24.04, arm64, in a virtual machine on the same Mac |
| `plugins.csv` | Plugins of other people, with `python3` as the interpreter itself and not a version manager's shim, which had made them dearer in the first run |
| [`report.py`](report.py) | The cells turned into numbers: `python3 report.py third.csv` |
| [`bench.py`](bench.py), [`stub.py`](stub.py) | A cell, and the stand-in for the API |
| [`shells.mjs`](shells.mjs), [`live.py`](live.py) | No measurements but checks, run on every change and each week: random gates in three shells beside the same hooks without a gate; a session where a hook has to sleep, wake, and be caught missing a call |
| [`guards.py`](guards.py), [`guard.sh`](guard.sh) | Twelve ordinary guards, half Python, half bash with jq |
| `weights.json` | How often each kind of command came in 2,000 commands of a real history |

The cells of my own hooks are left out, so what the proposal says of them cannot be
checked here. Among the ways, `held` is a mod that keeps one Python for all guards and
`empty mod` one that does nothing; among the kinds, `agent` is a quiet call inside a
subagent. `bench.py` as it is here runs none of
these, nor `mod` and `filter`.

## How to read the numbers

- In `linux.csv` only the CPU is of use, and only its large differences: without hooks
  it moved between 8 and 23 ms a call from one session to the next. The waits there are
  not to be trusted: a call without hooks took longer than one with them, and I did not
  find out why.
- They are the costs of hooks, over a session without any. They are not shares of a
  session: the model is a stub and answers at once.
- Every call is one short command. Longer ones cost a gate and a dispatcher more,
  since the shell reads them a byte at a time.
- What it costs to load the mod is spread over 200 calls. In a short session a call
  bears more of it.
- `quiet`: no guard is needed. `subst`: none is, and the command is one that `if`
  cannot split. `firing`: one guard is needed. `both`: one is, in such a command.
- In `first.csv`, `mod` is a version that was thrown away. It answered for all hooks
  at once, and so silenced some it could not see. `filter` is a condition written
  into each hook's command, without what a gate checks.
