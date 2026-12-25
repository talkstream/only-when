# Roadmap

only-when is working towards one promise: a hook sleeps only where it has been shown to have nothing to say, and when in doubt, it runs.

Version 0.1 has been through tests, scripted sessions and [one day of daily work](https://github.com/anthropics/claude-code/issues/120417#issuecomment-8069837782) in shadow mode, where no missed call was found. Ten of my own hooks have been allowed to sleep since 25 December 2026. The steps have an order and no dates. To help, start with [AGENTS.md](AGENTS.md).

## Now: when in doubt, the hook runs

A guard that sleeps when it should not makes no sound.

- **A new Claude Code must not silence a guard.** A gate steps aside for a call written in a way it does not know. What it cannot notice has to be caught by a weekly run on the newest version.
- **No mod, no sleep.** Today the gates keep working when the mod is switched off. They should work only in sessions it has marked as its own. That leaves one gap: a mod that crashes midway.

*Ready when* the weekly run is green, and my own hooks have slept for two weeks without missing a call. To be sure, they are asked afterwards about every call they slept through.

## Next: sleep is earned

- **No proof, no sleep.** Today `"mode": "on"` trusts a condition that was never tried.
- **Past calls can be the proof**, in minutes and no longer by hand. They are shown to the hook, never run. A hook that looks at files or the clock still needs live calls.
- **A missed call is remembered:** every later condition has to wake for it.

*Ready when* nothing sleeps unproven.

## Then: it speaks up, and it lets you go

- **One line when something needs you**, such as a missed call. Today you have to ask.
- **One command puts the gates into your settings, another takes them out.**

*Ready when* someone who has not read the README can add a guard, remove only-when again, and find `settings.json` as it was.

## Later: other people's machines

Windows, other shells, and Code Mode, where mods that listen to tool calls are reported to slow down large results ([anthropics/claude-code#114955](https://github.com/anthropics/claude-code/issues/114955)).

*Ready when* the same checks pass on Windows, and the bench has numbers from a machine that is not mine.

## What would make this unnecessary

Claude Code reading such conditions itself, for the hooks of plugins too, as the [proposal](README.md) asks. Nobody has promised it. If it comes, a last release moves yours over.

Leaving is easy at any time: move `only-when.json` away, and every hook runs from the next call on.

## Not planned

- **A background process.** When it dies, every guard behind it dies with it.
- **One answer for all hooks.** The first version did that, and silenced hooks it could not see.
- **Parsing commands.** Half a parser would be trusted like a whole one.
- **Gates in front of plugins' hooks.** The next update would wipe them out.
- **Deciding for you which hooks sleep.** Only you know what a guard is for.
- **Sending anything anywhere.** What you guard against says a lot about your work.
