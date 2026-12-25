# Security

If a gate let a hook sleep although its own condition should have woken it, or if something outside your settings folder can put a hook to sleep, please report it privately: the Security tab of this repository, then *Report a vulnerability*. Until it is fixed, move `only-when.json` away, and every hook runs again from the next call on.

A condition that was too narrow is not a hole in only-when. There is an [issue form](https://github.com/talkstream/only-when/issues/new?template=slept.yml) for it.
