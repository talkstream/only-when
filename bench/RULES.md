# The rules, written before the runs

They were written in Russian on 25 December 2026 and are translated here. None was
changed after its run had begun.

## The first run

**What is measured.** C(way, kind) is the CPU of the whole process tree for one Bash
call: the cell minus the cell without hooks of the same kind and repeat, over 200.
The median of ten repeats is taken. The kinds are weighted by their share among 2,000
random commands of a real history, for 1, 3 and 12 guards. "Composite" is a command
on which the `if` field woke every guard. The gain of a way is G = 1 − C(way) / C(as is).

1. **The contribution makes sense** if on three plugins of other people (hookify,
   claude-security, security-guidance), on calls none of them needs, the mod gains at
   least 80%, and the check finds no guard that was lost.
2. **What wakes one's own hooks.** The simple settings are `if`, a filter (a line of
   `sh` inside each hook) and a dispatcher (one `sh` for all). If the best of them
   gains at least 0.9 of what the mod gains, with 12 guards and with 3, it is used.
   If not, the mod, provided an empty mod costs up to 5 ms; else the filter. A
   dispatcher merges the answers of several guards itself and a filter leaves that to
   the engine: within 5 percentage points, the filter.
3. **An empty mod up to 5 ms**: the 95th percentile of a step, minus that without hooks.
4. **Plugins of other people** are out of reach of a simple setting, since their
   `hooks.json` is not ours. Only "as is" and the mod are compared there.

*What was known before.* Short trial cells: `if` gave about 78% of the mod's gain, a
cheap filter 80 to 89%, a dispatcher 86 to 93%. The 0.9 of rule 2 came from an earlier
plan.

*What came of it.* Rule 1: 93.1%. Rule 2: the dispatcher, with 107% and 97% of the
mod's gain. Rule 3: 1.0, 0.3 and 1.3 ms. A review then found that the mod, answering
for all hooks at once, also silenced hooks it did not know of. It was thrown away.

## The second run

**Why.** The way that ships was not in the first run: a gate, a file of `sh` in front
of each hook. It was chosen after the first numbers were seen, and is to be called
that. The reason to prefer it to the dispatcher, although that is cheaper: Claude Code
merges the answers of several hooks, not a script of ours, and without its gate the
command in the settings is the hook as it was.

The cells, kinds, weights and formulas are those of the first run.

1. **The gates will do** if with the mod beside them they gain at least 80%, with 12
   guards and with 3, and the check finds no guard that was lost.
2. **Is the mod needed beside them?** It lets nothing sleep, so what it costs is
   spent: C(gates with the mod) − C(gates). If that is more than 10 ms for a call no
   guard needs, with 12 guards, the counting is switched off by default.
3. **What is published**: the gain of the gates with the mod, and beside it those of
   the dispatcher, of `if` and of the mod of the first run, with the note that this
   mod was rejected and why.

*What was known before.* Seven of the ten passes of the first run; of the gates, only
that the check passed.

*What came of it.* Rule 1 was met with 12 guards, 81.7%, and missed with 3, 78.1%.
Rule 2: 5 ms. The mod had read the settings and the registry again on every call, for
the sake of its count.

## The third run

**Why.** After the second run the mod was changed: a call reads nothing any more, and
the gates are looked after by the clock. The gates changed too: they now make sure that
the disk has room before they give a hook its input back. This is the code that is
published.

The cells, kinds, weights and formulas are the same, with 3 and 12 guards.

1. **The gates will do** if with the mod beside them they gain at least 80%, with 12
   guards and with 3, and the check finds no guard that was lost. If not, the number is
   published as it is.
2. **This run is what is published.** The second is mentioned in a line: the mark was
   missed with 3 guards, and what was changed.
3. The bench flatters the mod: a look every half minute hardly shows in 200 calls that
   take seconds. What a look costs is measured by itself.

*What was known before.* Most of the second run. No other work was to run beside this
one; the load average still reached 26 in one pass.

*What came of it.* Rule 1: 82.5% and 80.1%, the latter at the very mark. Rule 3: a session that waits for two
minutes takes about 0.2% of one core more with the mod than without.

*Afterwards.* The gates got lines that wake a hook when a call comes in a form they do not
know. With a short command, as in these runs, they add less than 0.1 ms to a call; with
one of 18,000 characters, about 1 ms.
