---
name: setup
description: Adds a check or a recurring job to Claude Code, or describes the hooks a person already has so that each is started only when it can have something to say. Use when the person asks for a new guard, check or hook, for something to be done every few minutes, says their hooks are slow, asks to set up only-when, changes a hook, or when /only-when shows a missed call.
---

# Checks and jobs

Both live in one file, `only-when.json`, in the Claude Code settings folder (`$CLAUDE_CONFIG_DIR`, else `~/.claude`):

```json
{
  "mode": "shadow",
  "checks": [
    {
      "name": "deploy-guard",
      "event": "PreToolUse",
      "run": "~/.claude/hooks/deploy-guard.sh",
      "when": { "input": ["wrangler", "vercel*--prod"] },
      "files": { "~/.claude/hooks/deploy-guard.sh": "<sha256>", "~/.claude/hooks/lib/deploy.py": "<sha256>" }
    }
  ],
  "jobs": [{ "name": "disk", "every": "10m", "run": "~/.claude/jobs/disk-check.sh" }]
}
```

- A **check** is a hook in the settings, and here a description of when it can speak. The mod writes a gate for it, and on every other call the hook is not started.
- A **job** is a command that one open session runs every so often, for all of them.
- `mode` at the top is `shadow` or `on`. A check can have a `"mode": "shadow"` of its own: it is being proven while the others sleep.

If the file is there, **add to it**; never write it anew. Read it first, and back it up together with `settings.json` before you change either. After each change run `/only-when`: it says so if the file cannot be used. It is a command for the person to type. You get the same report in Bash, with `claude -p "/only-when"`, and no model is asked for it.

A check put to sleep wrongly is worse than a slow one. When you are not sure of a hook, leave it out: a hook nobody described runs on every call, as always. Ask before you change `settings.json`, and before anything is set to `on`.

Go to the part that fits: [a new check](#a-new-check), [a new job](#a-new-job), [the hooks they already have](#the-hooks-they-already-have), [a missed call or a changed hook](#a-missed-call-or-a-changed-hook).

## A new check

1. Repeat back what it should stop or add, and on which calls. Ask if that is not clear.
2. Write the script into the person's hooks folder and make it executable. It reads JSON on stdin (`tool_name`, `tool_input`, `cwd`) and must judge the call **by itself**: the gate only spares it the calls that are none of its business, and an open gate lets every call through.
   - To refuse: print the reason to stderr and `exit 2`. `exit 1` refuses nothing.
   - To say something: print the JSON of the [hooks reference](https://code.claude.com/docs/en/hooks.md).
   - To stay silent: print nothing and `exit 0`.
3. Try it by feeding it input: one call it must answer, one it must not, and a harmless command that looks similar to the first. **Never run the command it guards against.**
4. Describe it ([how](#describe-a-hook)) with `"mode": "shadow"`, and add the hook to `settings.json`.
5. [Prove it, then let it sleep](#prove-it-then-let-it-sleep).

A guard with a time in it, "no deploys on Friday", is about the call first: the words of a deploy go into `input`, and the script looks at the day.

## A new job

1. Write the script, make it executable and run it once by hand.
2. It runs in the settings folder, whichever project the session is in: name every path in full.
3. Let it print one line when the person should know something, and nothing when all is well. The line is shown to them in the session that ran the job, once, and again when it says something else. A failure (any exit code but 0) is shown with what it wrote to stderr.
4. Add it under `jobs`. `every` is `30s` or more, in `s`, `m` or `h`. A run may take up to ten minutes and is never begun beside itself. It goes on when the session is closed, so give a script that can hang a limit of its own.
5. A new job is run within half a minute. `/only-when` shows when, and what it said.

It runs only while a session with a person at the prompt is open. If it must run without one, use the system's scheduler and say so.

A job can feed a check: it leaves a file, and the check has that file under `file`. The file is as old as the last run, so this is for what changes slowly, such as free space.

## The hooks they already have

1. Read `hooks` in the person's own `settings.json`: `PreToolUse` and `PostToolUse` only. A project's hooks get no gate.
2. Take each `command` hook without `args` and without `"shell": "powershell"`. Read its script and every file it calls, and [describe it](#describe-a-hook).
3. A hook whose entry has an `if` gets no gate. Leave it as it is, unless the script itself checks what the `if` checks. Then the words can go into `when` and the `if` can go, after the person's yes. Do that before the proof.
4. Leave alone what the person's organization manages.
5. Plugins' hooks stand in the plugins' own files and cannot have a gate. Do not describe them; `/only-when` counts them.

## Describe a hook

Find the first test that ends the script silently. Write a condition that holds **whenever the script could answer, and maybe more often**. Wider is safe. Narrower is a hole.

- `run` is the command exactly as the settings had it before any gate. One hook has one check: if it stands under two matchers, put both conditions into one.
- `files` holds the script **and every file it calls**, each with its SHA-256 (`shasum -a 256`). A file you leave out can change unnoticed. Without `files` the gate stays open; for a command that is no script at all, write `"files": {}`.

| kind | matches | use it for |
| --- | --- | --- |
| `input` | shell patterns, anywhere in the tool's input as JSON; after the call, in its answer too | words the script reacts to: `"wrangler"`, `"sed*-i"` |
| `tool` | tool names, `*` at the end for a prefix | a matcher that takes in several tools |
| `cwd` | shell patterns, anywhere in the folder's path | hooks for one project |
| `mode` | permission modes | `"plan"` |
| `agent` | agent types, `*` at the end for a prefix | guards over certain agents |
| `file` | a path that exists: `{cwd}/`, `~/` or `/` first, one `*` in the last part | rule files, a flag a job leaves |

All kinds, and all entries of a kind, are joined by "or".

Leave a hook out if it:
- does something besides answering: writes a log, sends a notice, formats a file. The proof runs a hook a second time, and it would do that twice;
- runs with `"async": true`;
- answers by the state of the machine alone, whatever the call: memory, a running server. Move that part into a job that leaves a file, or leave the hook out;
- decides with a model, or by code you did not read to the end.

Patterns that mislead:
- The text is JSON. A newline is `\n`, so a word at the start of a line has the letter `n` before it. Test what comes **after** a word (`rm[!a-z]`), never what stands before it. A quote is `\"` there, so in this file it is written `\\\"`.
- `rm` alone is also found in `permission`. `rm[!a-z]` is not.
- Upper and lower case differ: `[Dd]ocker`.
- One `*` inside a pattern at most, and no `?`. What cannot be used is refused, and `/only-when` says why.
- A script that joins words, decodes base64 or reads a file named in the command can react to words that are not there. If that file has a fixed name, use the name as the condition. Otherwise leave the hook out.

## Prove it, then let it sleep

1. In shadow mode (`"mode": "shadow"` at the top, or in the check alone if others are already `on`) every hook still runs on every call, and the mod asks those that would have slept. This is twice the work for each hook: tell the person it is for a few days.
2. Take commands from the person's own transcripts (`projects/**/*.jsonl` in the settings folder). For those the condition would let sleep, ask the script: `printf '%s\n' "$json" | sh -c "$run"`. **Feed it the input, never run the command itself.** `{}` or nothing is silence. Anything else means the condition is too narrow.
3. Let the person work for a few days. A few thousand calls say something, a few dozen do not. `/only-when` must show no missed call, and for each hook how often it was "asked again": with none, nothing was proven.
4. Run `/only-when gates`: it prints, for each check, the `command` in the settings and the `gated` one to put in its place. After the person's yes, put them in and turn the mode to `on`.
5. Wait until `/only-when` says "sleeps when it is not needed". Feed each gated command what its hook must answer, with the script's own test cases if it has any: `printf '%s\n' "$json" | sh -c "$gated"`. The answer must be the same as without the gate.

To stop at once, move `only-when.json` away: every hook runs from the next call on, and the jobs stop. `"mode": "shadow"` at the top wakes every hook too, but the jobs and the asking go on. Deleting `only-when.d` does not stop it, the mod writes the folder again; switching the mod off wakes nothing.

## A missed call or a changed hook

- **Missed**: `/only-when` shows the check, the id of the call and what the hook said. Find the id in the transcripts, see what the hook reacted to, and widen `when`. Give the check `"mode": "shadow"` in the same edit: a corrected condition is a new one, and has to be proven again.
- **Changed**: its gate is open and the hook runs on every call. Read the script again, correct `when`, renew the hashes, and give the check `"mode": "shadow"` for a while. The command in the settings stays the same unless `run` or `name` changed.
