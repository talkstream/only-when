# Working on only-when

For whoever comes to change this repository, person or agent. [README.md](README.md) says what the mod does, [ROADMAP.md](ROADMAP.md) where it is going.

## What must stay true

1. **When in doubt, the hook runs.** Whatever a gate or the mod does not know, cannot read or cannot do ends with the hook started and its whole input in its hands. What a gate has no way to notice is named in the README, and `bench/live.py` looks for it. A change that lets a hook sleep in a new case says so in the first line of its description.
2. **Behind its gate a hook does to the byte what it does alone:** the same input, output and exit code.
3. **The mod answers for nobody.** It hands each tool call on and returns what comes back. It never allows, refuses or rewrites one.
4. **Only the person's own settings folder counts.** An `only-when.json` in a project is never read.
5. **A command a guard is there to stop is never run,** not in a test, a proof or an example. Give it to the guard as input, or use a harmless stand-in such as `chmod DENYME`.
6. **The person decides what sleeps.** Nobody sets `"mode": "on"`, narrows a `when` or touches `settings.json` without their yes.
7. **An older copy of the mod may be open in another window, and it writes gates, too.** So whatever decides that a hook must stay awake belongs in `only-when.json`: at a key it does not know, an old copy opens every gate. In the store it would not look, and would close a gate that the new copy keeps open.

## Before you hand in a change

It needs Claude Code, Node 24, Python 3.10 or later and jq, and costs no tokens.

| You changed | Run |
| --- | --- |
| anything | `claude plugin validate --strict . && claude plugin test .` |
| what a gate looks for: `gate.ts`, `glob.ts`, `decide.ts` | `cd bench && node --import ./resolve.mjs shells.mjs 11 300` |
| what the mod does in a session | `cd bench && python3 live.py` |
| the bench | `cd bench && python3 bench.py check` |

A new rule comes with a check that fails without it. See it fail first. If a gate got longer, say in `bench/RULES.md` what that costs a call.

GitHub stops the weekly run of a repository that had no commit for 60 days. Then start it by hand, under Actions.

## How it is written

- Plain words. A comment says why, not what. No claim goes further than the numbers behind it.
- The `.csv` files of the bench are records: a new run is a new file.
- Nothing of your own machine goes in: no paths, no commands from your history, no transcripts.
- This repository is the source. The branch that goes with the proposal is a copy of it.
