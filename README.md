# only-when

One place in Claude Code for what you want to happen around its work: **checks**
that run when they matter, and **jobs** that run once for all your open sessions.
Claude writes both for you.

This is an independent proposal, not made by Anthropic and not part of Claude Code:
https://github.com/anthropics/claude-code/issues/120417

    /plugin install only-when --marketplace talkstream/only-when
    /only-when:setup

Until you say yes to a change, your settings stay as they are and every hook runs.
Checked on Claude Code 2.1.358, on macOS 26 and 27 and Ubuntu 26.04.

At the install Claude Code may warn you that the hooks of this mod could approve or
rewrite your tool calls. It says that of any mod that listens to them, for it does not
check what the code does. This one hands each call on and returns what comes back. See
`watch` and the `tool.call` hook in
[`register.ts`](hooks/register.ts).

Claude Code starts every hook that matches a tool call. A guard over deploys is
started for `ls` too: a shell, an interpreter, a read of the input, and an exit
without a word. Here you say when a check matters, and on every other call it is
not started.

```json
{
  "mode": "shadow",
  "checks": [
    {
      "name": "deploy-guard",
      "event": "PreToolUse",
      "run": "~/.claude/hooks/deploy-guard.sh",
      "when": { "input": ["wrangler", "vercel*--prod"], "file": ["{cwd}/.deploy-freeze"] },
      "files": { "~/.claude/hooks/deploy-guard.sh": "9f2c…" }
    }
  ],
  "jobs": [
    { "name": "disk", "every": "10m", "run": "~/.claude/jobs/disk-check.sh" }
  ]
}
```

This is `only-when.json` in your Claude Code settings folder. A file of that name
in a project is never read, so a repository cannot put your checks to sleep. `9f2c…`
stands for the whole SHA-256 of the script. The skill fills it in.

| Command | What it does |
| --- | --- |
| `/only-when:setup` | The [skill](skills/setup/SKILL.md): describes the hooks you have, adds a new check or job, proves the conditions |
| `/only-when` | Each check and what keeps it awake, calls it would have missed, how the jobs are doing, how many calls had hooks, how often they said nothing and how long the calls waited |
| `/only-when gates` | The command to put in your settings for each check, so that it asks its gate first |
| `/only-when measure` | What one run of each described hook costs, in CPU and processes. It runs each one 15 times |

## Checks

A check is a hook in your settings and a description of when it can speak. The mod
writes a **gate** for it: a short `sh` file, `only-when.d/<name>`. Your settings
ask the gate first:

```sh
[ -r "$HOME"'/.claude/only-when.d/deploy-guard' ] && . "$HOME"'/.claude/only-when.d/deploy-guard'; ~/.claude/hooks/deploy-guard.sh
```

Claude Code starts a shell for a command hook anyway. The gate looks at the call in
that shell. It ends the shell, or gives the input back and steps aside, and your hook
runs as written. (Only when the disk is so full that a shell cannot give input back does
the gate start the hook itself.) Where there is no gate, the line is your hook as it was.

`when` holds any of `input`, `tool`, `cwd`, `mode`, `agent` and `file`. They are
joined by "or", and so are the entries of each. `input` and `cwd` take the patterns
of the shell's `case`, found anywhere in the text; the text of `input` is the
tool's input as JSON, the way a hook reads it, and after the call what the tool
answered too.

A gate decides for its own hook and no other. It steps aside unless it is newer than
`only-when.json`, your `settings.json` and every file listed with the check, and it
does not look through an input longer than 20,000 characters. The hook also runs when
the call is laid out in a way its gate does not know, on several lines for example, or
when a field the gate looks at has another name. A check that lists no `files` gets an
open gate, for nobody would notice when its script changes.

**Shadow mode** is how it begins: every gate is open, and every hook runs on every
call. Beside the calls the mod asks the hooks that would have slept what they have to
say, with the same input. An answer is a miss. `/only-when` shows it, and the gate of
that hook stays open until its condition is corrected. This costs a second run of each
hook, so shadow mode is for a few days. With `"mode": "on"` the asking goes on, one
hook every few minutes, in sessions with you at the prompt. A check can stay in shadow
mode while the others sleep: give it a `"mode": "shadow"` of its own. Do that for each
condition you add or correct, for with the mode on it counts at once, tried or not.

**To stop at once**, move `only-when.json` away:

    mv ~/.claude/only-when.json ~/.claude/only-when.json.off

Every hook runs from the next call on, with or without the mod, and the jobs stop. Moved
back, it all goes on. `"mode": "shadow"` at the top wakes every hook too, but the jobs and
the asking go on. Switching the mod off or uninstalling it wakes nothing.

To remove it all, put the old commands back into your settings, switch the mod off, and
delete `only-when.json` and `only-when.d`. The folder alone would be written again.

The mod renews the gates, and opens those whose hook changed. It never answers a tool
call itself, and a call waits about a millisecond for it. If it is switched off, the gates that are there
go on, and still step aside for a newer file.

## Jobs

A job is a command and how often it is enough to run it (`30s` and up, in `s`, `m`
or `h`). Whichever open session looks first runs it, for all of them; it may take ten
minutes. What it prints is shown to you once, in that session, and again when it says
something else. It runs in your settings folder, not in the project. With no session open nothing runs, and a `claude -p` takes no jobs: for
that your system has a scheduler. A job that was begun goes on when the session is closed: give a script that
can hang a limit of its own.

A job and a check work well together. What does not depend on the call, such as
free memory or a server's health, is looked at by a job every few minutes. The job
leaves a file, and the check wakes on that `file`.

## What to know before you trust it

- A condition is your promise about a script. The gate only looks for words: a
  script that decodes its input, or acts on what is not there in plain words, needs
  a wider condition or none. Prove it in `shadow` mode first.
- A gate reads a call the way Claude Code writes it today, and nobody promised that this
  will stay. It would not notice letters written as codes, such as `\u00e9` for `é`, nor a
  subagent's call that no longer says it is one. A [weekly run](bench/live.py) on the
  newest version looks for both.
- A hook that does something besides answering, such as writing a log or sending a
  notice, looks silent, and would do it again when it is asked. Leave it out.
- A plugin's hooks stand in the plugin's own files, where no gate can be put. They
  are counted, not put to sleep.
- If you restore an older copy of a script, the mod notices, not the gate: it looks
  every half minute.
- Only hooks of your own `settings.json` get a gate. Those of a project are counted.
- A hook with an `if` gets no gate and is not asked. Its words can go into `when`
  instead, but only if the script itself checks what the `if` checked: an open gate
  lets every call through. In the count it stands for every call its matcher takes in.
- When a hook is asked after a call, files may have changed since, and the input lacks
  a few fields a mod is not told, such as `model`.
- Hooks of agents and skills, and those of a program that runs Claude Code, cannot be
  listed by a mod. Neither they nor managed hooks are counted, and all run as ever.
- Written for `sh` on macOS and Linux. On Windows, where Claude Code runs hooks in
  Git Bash, it has not been tried.

## Layout

| File | What is in it |
| --- | --- |
| [`gate.ts`](hooks/gate.ts), [`glob.ts`](hooks/glob.ts) | The text of a gate, and the patterns in it: only what every shell reads alike |
| [`keep.ts`](hooks/keep.ts) | Writes, renews and opens the gates |
| [`prove.ts`](hooks/prove.ts) | Asks a hook about a call it would have slept through |
| [`registry.ts`](hooks/registry.ts) | `only-when.json`, read strictly |
| [`jobs.ts`](hooks/jobs.ts) | The jobs |
| [`decide.ts`](hooks/decide.ts), [`tally.ts`](hooks/tally.ts), [`price.ts`](hooks/price.ts), [`report.ts`](hooks/report.ts) | What `/only-when` counts, measures and prints |
| [`world.ts`](hooks/world.ts), [`shared.ts`](hooks/shared.ts) | The settings, the hooks and the files; what the sessions share |
| [`register.ts`](hooks/register.ts) | The hooks of the mod itself |

    claude --plugin-dir .
    claude plugin test .

What hooks cost, and how that was measured, is in [`bench/`](bench/README.md); where this is
going, in the [roadmap](ROADMAP.md). If you want to change something here, start with
[AGENTS.md](AGENTS.md). [MIT](LICENSE).
