import { type Engine, describe, expect, test, tier } from 'claude-code/testing'

import { commandOf } from '../hooks/gate'
import { GUARD, type Given, RUN, SLEEPER, machineOf } from './fixtures'

tier('user')

const REGISTRY = '/home/me/.claude/only-when.json'
const SETTINGS = '/home/me/.claude/settings.json'
const FOLDER = '/home/me/.claude/only-when.d'
const GATE = `${FOLDER}/guard`
const GATED = commandOf(SLEEPER, '~/.claude')
/**
 * How the text of a gate ends that lets its hook sleep, and of one that lets every
 * call through.
 */
const CLOSED = '\n_ow_gate\n'
const OPEN = '\nreturn 0\n'
const OTHER = {
  name: 'other',
  event: 'PreToolUse',
  run: 'other.sh',
  when: { input: ['x'] },
  files: {},
}

const bash = ($: Engine, command: string, agentId?: string) =>
  $.tool.call({
    tool: 'Bash',
    command,
    ...(agentId === undefined ? {} : { agentId }),
  } as never)
const ask = async ($: Engine, args = ''): Promise<string> =>
  (
    await $.command.run({
      command: 'only-when',
      args,
      origin: { kind: 'human' },
      presentation: 'transcript',
    } as never)
  ).text ?? ''
const begin = ($: Engine) =>
  $.session.start({ cwd: '/work', surface: null, isInteractive: true })
const sha256 = async (text: string): Promise<string> =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
    ),
  ]
    .map(x => x.toString(16).padStart(2, '0'))
    .join('')
const registryWith = (mode: string, ...checks: object[]): string =>
  JSON.stringify({ mode, checks })

describe('register: the hooks of a call', () => {
  test('run whatever the registry says, and what they say is passed on', async ($, on) => {
    const { beneath } = machineOf(on)
    await bash($, 'ls')
    expect(beneath.pre).toEqual(['ls'])
    beneath.says = { deny: 'no' }
    expect(await bash($, 'rm x')).toMatchObject({ isError: true, text: 'no' })
  })

  test('do not wait for this mod, even when it never comes to an end', async ($, on) => {
    const { beneath } = machineOf(on, { trouble: () => new Promise(() => {}) })
    await bash($, 'ls')
    await bash($, 'ls')
    expect(beneath.pre).toEqual(['ls', 'ls'])
  })

  test('are counted: how many calls, how often silent, how often needed, how often asleep', async ($, on) => {
    const { beneath, settings } = machineOf(on, { others: ['new.sh'] })
    settings.guard = GATED
    await begin($)
    await bash($, 'ls')
    await bash($, 'rm x')
    beneath.says = { additionalContext: ['mind the gap'] }
    await bash($, 'ls')
    const report = await ask($)
    expect(report).toContain('PreToolUse: 3 calls that had hooks')
    expect(report).toContain(
      'said nothing in 2 (66.7%); by their conditions none was needed in 0 (0.0%)',
    )
    expect(report).toContain('  guard: 3, 1, 2; 1')
    expect(report).toContain('  new.sh (PreToolUse, not described): 3, 3, 0; 0')
  })

  test('of a subagent are judged by its type and by the folder it works in, which can be a worktree', async ($, on) => {
    const agents = [
      { id: 'here', type: 'sec:a' },
      { id: 'there', type: 'plain', cwd: '/trees/$&*one' },
    ]
    const checks = [
      { ...SLEEPER, when: { agent: ['sec:*'], file: ['{cwd}/.rules/r*.md'] } },
      { ...OTHER, when: { cwd: ['/trees/'] } },
    ]
    machineOf(on, {
      agents,
      checks,
      others: ['other.sh'],
      files: { '/trees/$&*one/.rules/r1.md': '' },
    })
    await bash($, 'ls', 'here')
    await bash($, 'ls', 'there')
    await bash($, 'ls')
    const report = await ask($)
    expect(report).toContain('  guard: 3, 2, 0')
    expect(report).toContain('  other: 3, 1, 0')
    expect(report).toContain('none was needed in 1 (33.3%)')
  })

  test('after the call are judged by what the tool answered too', async ($, on) => {
    const { settings, beneath } = machineOf(on, {
      agents: [{ id: 'a1', type: 'sec:a' }],
      checks: [
        {
          name: 'scan',
          event: 'PostToolUse',
          run: 'scan.sh',
          when: { input: ['AKIA'], cwd: ['/site'], agent: ['sec:*'] },
        },
      ],
    })
    settings.after = 'scan.sh'
    const call = {
      tool_name: 'Bash',
      tool_input: { command: 'cat x' },
      tool_response: { stdout: 'fine' },
      tool_use_id: 't1',
      cwd: '/work',
    }
    for (const more of [
      {},
      { tool_response: { stdout: 'AKIA0' } },
      { tool_input: { command: 'echo AKIA0' } },
      { cwd: '/site/a' },
      { agent_id: 'a1', agent_type: 'sec:a' },
    ])
      await $.classic.PostToolUse({ ...call, ...more })
    expect(beneath.post).toHaveLength(5)
    expect(await ask($)).toContain('  scan: 5, 4, 0')
  })

  test('that are managed are not counted: they stand above every mod', async ($, on) => {
    machineOf(on, { managed: ['corp.sh'] })
    await bash($, 'ls')
    expect(await ask($)).not.toContain('corp.sh')
  })

  test('of a plugin loaded before this mod are read from its folder; those of one that is off are not counted', async ($, on) => {
    const plugin = (name: string) =>
      [
        `/p/${name}/hooks/hooks.json`,
        JSON.stringify({
          hooks: {
            PreToolUse: [
              {
                matcher: 'Bash',
                hooks: [{ type: 'command', command: `${name}.sh` }],
              },
            ],
          },
        }),
      ] as const
    const files = Object.fromEntries([
      plugin('kept'),
      plugin('off'),
      [
        '/home/me/.claude/plugins/installed_plugins.json',
        JSON.stringify({
          plugins: {
            'kept@m': [{ installPath: '/p/kept' }],
            'off@m': [{ installPath: '/p/off' }],
          },
        }),
      ],
    ])
    const plugins: Given['plugins'] = [
      { name: 'kept', scope: 'user', state: 'enabled' },
      { name: 'off', scope: 'user', state: 'disabled' },
      { name: 'ghost', scope: 'user', state: 'enabled' },
    ]
    const { beneath } = machineOf(on, { files, plugins })
    await bash($, 'ls')
    const report = await ask($)
    expect(report).toContain(
      '  kept: kept.sh (PreToolUse, not described): 1, 1, 0',
    )
    expect(report).not.toContain('off.sh')
    await ask($, 'measure')
    expect(beneath.measured, 'only what someone described').toEqual([':', RUN])
  })
})

describe('register: the gates', () => {
  test('are closed only with the mode on, written in one step, and stay open in shadow mode', async ($, on) => {
    const { files, times } = machineOf(on, { mode: 'shadow' })
    await begin($)
    expect(await ask($)).toContain('guard: runs on every call: shadow mode')
    expect(files[GATE], 'there was none to open').toBeUndefined()
    files[REGISTRY] = registryWith('on', SLEEPER)
    times[REGISTRY] = 50_000
    await ask($)
    expect(files[GATE]).toEndWith(CLOSED)
    expect(
      Object.keys(files).filter(path => path.startsWith(FOLDER)),
      'no draft is left',
    ).toEqual([GATE])
    files[REGISTRY] = registryWith('shadow', SLEEPER)
    await ask($)
    expect(
      files[GATE],
      'opened, not removed: a shell may be about to read it',
    ).toEndWith(OPEN)
  })

  test('are asked by the command that /only-when gates prints, and only for hooks of the own settings that have a condition', async ($, on) => {
    const checks = [
      SLEEPER,
      { ...OTHER, name: 'gone', run: 'gone.sh' },
      { ...OTHER, name: 'awake', run: 'awake.sh', when: {} },
      { ...OTHER, name: 'here', run: 'here.sh' },
    ]
    const { settings } = machineOf(on, {
      others: ['new.sh', 'awake.sh'],
      checks,
    })
    settings.project = 'here.sh'
    expect(JSON.parse(await ask($, 'gates'))).toEqual([
      {
        check: 'guard',
        event: 'PreToolUse',
        matcher: 'Bash',
        command: RUN,
        gated: GATED,
      },
    ])
    const report = await ask($)
    expect(report).toContain(
      'guard: runs on every call: its command does not ask the gate yet',
    )
    expect(report).toContain('gone: is not in your settings')
    expect(report).toContain('here: is not in your settings')
    expect(report).toContain(
      'awake: runs on every call: described without a condition',
    )
    settings.guard = GATED
    expect(await ask($, 'gates')).toBe('[]')
    expect(await ask($)).toContain('guard: sleeps when it is not needed')
  })

  test('are renewed when the registry, the settings or a file of the hook is of the same second or a later one, and only then', async ($, on) => {
    const { times } = machineOf(on, {
      checks: [{ ...SLEEPER, files: { '~/guard.sh': await sha256('guard') } }],
    })
    await ask($)
    let last = times[GATE] ?? 0
    for (const path of [GUARD, REGISTRY, SETTINGS]) {
      times[path] = last - 1
      await ask($)
      expect(times[GATE], `${path} is of the second before`).toBe(last)
      times[path] = last + 1
      await ask($)
      expect(times[GATE], path).toBeGreaterThan(last)
      last = times[GATE] ?? 0
    }
  })

  test('are opened when a file of the hook is not as it was described, or is gone', async ($, on) => {
    const lib = '/home/me/lib.py'
    const { files } = machineOf(on, {
      checks: [
        {
          ...SLEEPER,
          files: { [GUARD]: await sha256('guard'), [lib]: await sha256('old') },
        },
      ],
      files: { [lib]: 'old' },
    })
    await ask($)
    expect(files[GATE]).toEndWith(CLOSED)
    files[lib] = 'newer'
    expect(await ask($)).toContain('a file of it is not as it was described')
    expect(files[GATE]).toEndWith(OPEN)
    files[lib] = 'old'
    await ask($)
    expect(files[GATE]).toEndWith(CLOSED)
    delete files[lib]
    await ask($)
    expect(files[GATE]).toEndWith(OPEN)
  })

  test('stay open for a hook described without its files: nobody would notice when it changes', async ($, on) => {
    const { files: _, ...nameless } = SLEEPER
    const { files } = machineOf(on, { checks: [nameless] })
    expect(await ask($)).toContain(
      'guard: runs on every call: it names no "files"',
    )
    expect(files[GATE]).toBeUndefined()
  })

  test('are opened when a file or the registry changes while the gate is being written', async ($, on) => {
    let meanwhile = (): void => {}
    const { files, times } = machineOf(on, {
      checks: [{ ...SLEEPER, files: { [GUARD]: await sha256('guard') } }],
      meanwhile: () => meanwhile(),
    })
    const once = (change: () => void) => () => {
      meanwhile = () => {}
      change()
    }
    meanwhile = once(() => {
      files[GUARD] = 'another'
    })
    await ask($)
    expect(files[GATE]).toEndWith(OPEN)
    files[GUARD] = 'guard'
    meanwhile = once(() => {
      times[REGISTRY] = 7
    })
    await ask($)
    expect(files[GATE]).toEndWith(OPEN)
    await ask($)
    expect(files[GATE], 'and closed at the next look').toEndWith(CLOSED)
  })

  test('are opened when the settings name one in front of another command, and when nobody describes the hook any more', async ($, on) => {
    const { files, settings } = machineOf(on)
    settings.guard = GATED
    await ask($)
    expect(files[GATE]).toEndWith(CLOSED)
    settings.guard = GATED.replace(RUN, 'other.sh')
    await ask($)
    expect(files[GATE]).toEndWith(OPEN)
    settings.guard = GATED
    await ask($)
    expect(files[GATE]).toEndWith(CLOSED)
    files[REGISTRY] = registryWith('on', { ...SLEEPER, name: 'renamed' })
    await ask($)
    expect(files[GATE]).toEndWith(OPEN)
  })

  test('are opened by a registry that is gone or cannot be used, even one older than they are', async ($, on) => {
    const { files } = machineOf(on)
    const good = files[REGISTRY] ?? ''
    for (const [bad, why] of [
      [undefined, 'only-when.json is not there yet'],
      [
        '{ "mode": "on", ',
        'cannot be used, so every hook runs on every call: it is no JSON.',
      ],
    ] as const) {
      files[REGISTRY] = good
      await ask($)
      expect(files[GATE]).toEndWith(CLOSED)
      if (bad === undefined) delete files[REGISTRY]
      else files[REGISTRY] = bad
      expect(await ask($)).toContain(why)
      expect(files[GATE]).toEndWith(OPEN)
    }
  })

  test('read a command by the shell itself, and what can be long by cat', async ($, on) => {
    const { files, settings } = machineOf(on, {
      checks: [
        SLEEPER,
        { ...OTHER, name: 'after', event: 'PostToolUse', run: 'after.sh' },
      ],
    })
    settings.after = 'after.sh'
    await ask($)
    expect(files[GATE]).toContain('\n  IFS= read -r _ow_i\n')
    expect(files[`${FOLDER}/after`]).toContain('\n  _ow_i=$(cat)\n')
  })

  test('stay open while something they have to be newer than is dated in the future', async ($, on) => {
    const { files, times } = machineOf(on)
    times[SETTINGS] = 9_999_000
    expect(await ask($)).toContain('is dated in the future')
    expect(files[GATE]).toBeUndefined()
    times[SETTINGS] = 1
    await ask($)
    expect(files[GATE]).toEndWith(CLOSED)
  })

  test('are looked after by the clock: no call pays for it', async ($, on) => {
    const { files, clock, beneath } = machineOf(on)
    await begin($)
    await ask($)
    delete files[GATE]
    beneath.asked.length = 0
    for (let i = 0; i < 3; i += 1) await bash($, 'ls')
    await clock.advance(29_000)
    expect(files[GATE]).toBeUndefined()
    expect(beneath.asked, 'not a file was looked at').toEqual([])
    await clock.advance(1000)
    expect(files[GATE]).toEndWith(CLOSED)
  })
})

describe('register: the proof', () => {
  test('in shadow mode, when a hook spoke, every hook the call did not need is asked again with what it read then', async ($, on) => {
    const { beneath } = machineOf(on, {
      mode: 'shadow',
      checks: [SLEEPER, OTHER],
      others: ['other.sh', 'new.sh'],
    })
    beneath.says = { additionalContext: ['mind the gap'] }
    beneath.words = { [RUN]: '{"systemMessage":"no"}' }
    await bash($, 'shred y')
    const report = await ask($)
    expect(beneath.again.map(one => one.run)).toEqual([RUN, 'other.sh'])
    expect(beneath.again[0]).toMatchObject({
      cwd: '/work',
      stdin: {
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'shred y' },
        cwd: '/work',
        permission_mode: 'default',
      },
    })
    expect(report).toContain('Missed: 1.')
    expect(report).toMatch(/\n {2}guard, \S+: \{"systemMessage":"no"\}/)
    expect(report).toContain(
      'guard: runs on every call: it would have missed a call',
    )
    expect(report).toContain('  guard: 1, 0, 0; 1')
  })

  test('a hook the call needed is not asked again, nor one nobody described', async ($, on) => {
    const { beneath } = machineOf(on, { mode: 'shadow', others: ['new.sh'] })
    beneath.says = { additionalContext: ['x'] }
    await bash($, 'rm x')
    await ask($)
    expect(beneath.again).toEqual([])
  })

  test('with the mode on, one hook is asked every few minutes, in turn', async ($, on) => {
    const { beneath, clock } = machineOf(on, {
      checks: [SLEEPER, OTHER],
      others: ['other.sh'],
    })
    await begin($)
    for (let i = 0; i < 2; i += 1) {
      await bash($, 'ls')
      await bash($, 'ls')
      await ask($)
      await clock.advance(299_999)
      await bash($, 'ls')
      await ask($)
      expect(beneath.again).toHaveLength(i + 1)
      await clock.advance(1)
    }
    expect(beneath.again.map(one => one.run).toSorted()).toEqual([
      RUN,
      'other.sh',
    ])
  })

  test('a check in shadow mode of its own is proven while the others sleep', async ($, on) => {
    const { beneath, files } = machineOf(on, {
      mode: 'on',
      checks: [SLEEPER, { ...OTHER, mode: 'shadow' }],
      others: ['other.sh'],
    })
    await begin($)
    for (let i = 0; i < 3; i += 1) {
      await bash($, 'ls')
      await ask($)
    }
    expect(beneath.again.map(one => one.run).toSorted()).toEqual([
      RUN,
      'other.sh',
      'other.sh',
      'other.sh',
    ])
    expect(files[GATE]).toEndWith(CLOSED)
    expect(files[`${FOLDER}/other`]).toBeUndefined()
    expect(await ask($)).toContain('other: runs on every call: shadow mode')
  })

  test('in shadow mode every call is asked about, whether a word was heard or not', async ($, on) => {
    const { beneath } = machineOf(on, {
      mode: 'shadow',
      checks: [SLEEPER, OTHER],
      others: ['other.sh'],
    })
    for (let i = 0; i < 2; i += 1) {
      await bash($, 'ls')
      await ask($)
    }
    expect(beneath.again.map(one => one.run)).toEqual([
      RUN,
      'other.sh',
      RUN,
      'other.sh',
    ])
  })

  test('a hook with an "if" is not asked, and has no gate: its entry says itself when it runs', async ($, on) => {
    const { beneath, settings, files } = machineOf(on, { mode: 'on' })
    settings.if = 'Bash(git *)'
    await bash($, 'ls')
    expect(await ask($)).toContain(
      'guard: runs on every call: its entry has an "if"',
    )
    expect(beneath.again).toEqual([])
    expect(files[GATE]).toBeUndefined()
  })

  test('one miss is kept for a condition, however many another hook adds, and a hook that missed is not asked again', async ($, on) => {
    const { beneath } = machineOf(on, {
      mode: 'shadow',
      checks: [SLEEPER, OTHER],
      others: ['other.sh'],
    })
    beneath.words = {
      [RUN]: '{"decision":"block"}',
      'other.sh': '{"systemMessage":"x"}',
    }
    for (let i = 0; i < 30; i += 1) await bash($, 'ls')
    const report = await ask($)
    expect(report).toContain('Missed: 2.')
    expect(beneath.again).toHaveLength(2)
    expect(report).toContain('  guard: 30, 0, 0; 1')
  })

  test('a miss the store refuses is kept and written later', async ($, on) => {
    let isRefused = true
    const written: string[][] = []
    on('store.set', { key: 'missed' }, ($, e, next) => {
      if (isRefused) return { deny: 'ELOCKED' } as never
      written.push((e.value as { check: string }[]).map(miss => miss.check))
      return next(e)
    })
    const { beneath } = machineOf(on, { mode: 'shadow' })
    beneath.words = { [RUN]: '{"decision":"block"}' }
    await bash($, 'ls')
    expect(await ask($)).toContain('Missed: 1.')
    isRefused = false
    expect(await ask($)).toContain('Missed: 1.')
    expect(written).toEqual([['guard']])
  })

  test('an answer that comes after the count was written is counted all the same', async ($, on) => {
    let answer = (): void => {}
    const { clock } = machineOf(on, {
      mode: 'shadow',
      think: () =>
        new Promise(resolve => {
          answer = resolve
        }),
    })
    await begin($)
    await bash($, 'ls')
    await clock.advance(60_000)
    answer()
    await clock.advance(0)
    expect(await ask($)).toMatch(/ {2}guard: 1, 0, 0; 1$/m)
  })

  test('a hook is given a minute to answer, and five seconds where nobody is at the prompt', async ($, on) => {
    const { beneath } = machineOf(on, { mode: 'shadow' })
    for (const isInteractive of [true, false]) {
      await $.session.start({ cwd: '/work', surface: null, isInteractive })
      await bash($, 'ls')
      await ask($)
    }
    expect(beneath.again.map(one => one.timeoutMs)).toEqual([60_000, 5000])
  })

  test('a hook that is still answering is not asked beside itself, and the report says how many answers are out', async ($, on) => {
    let answer = (): void => {}
    const { beneath, clock } = machineOf(on, {
      mode: 'shadow',
      think: () =>
        new Promise(resolve => {
          answer = resolve
        }),
    })
    await begin($)
    await bash($, 'ls')
    await clock.advance(0)
    await bash($, 'ls')
    await clock.advance(0)
    expect(beneath.again).toHaveLength(1)
    let report = ''
    void ask($).then(text => {
      report = text
    })
    await clock.advance(2000)
    expect(report).toContain('  guard: 2, 0, 0; 1 (answered 0)')
    answer()
    await clock.advance(0)
    expect(await ask($)).toContain('  guard: 2, 0, 0; 1')
  })

  test('a claude -p asks nothing with the mode on: it would ask at the start of each', async ($, on) => {
    const { beneath } = machineOf(on)
    await $.session.start({ cwd: '/work', surface: null, isInteractive: false })
    await bash($, 'ls')
    await ask($)
    expect(beneath.again).toEqual([])
  })

  test('with the mode on, a word of one hook does not start all the others', async ($, on) => {
    const { beneath } = machineOf(on, {
      checks: [SLEEPER, OTHER],
      others: ['other.sh'],
    })
    await begin($)
    beneath.says = { additionalContext: ['x'] }
    await bash($, 'ls')
    await bash($, 'ls')
    await ask($)
    expect(beneath.again).toHaveLength(1)
  })

  test('a miss opens the gate of that hook alone, until its condition is corrected', async ($, on) => {
    const { beneath, files, clock } = machineOf(on, {
      checks: [SLEEPER, OTHER],
      others: ['other.sh'],
    })
    await begin($)
    beneath.words = { [RUN]: '{"decision":"block"}' }
    for (let i = 0; i < 2; i += 1) {
      await bash($, 'ls')
      await clock.advance(300_000)
    }
    expect(await ask($)).toContain(
      'guard: runs on every call: it would have missed a call',
    )
    expect(files[GATE]).toEndWith(OPEN)
    expect(files[`${FOLDER}/other`]).toEndWith(CLOSED)
    files[REGISTRY] = registryWith(
      'on',
      { ...SLEEPER, when: { input: ['rm[!a-z]', 'ls'] } },
      OTHER,
    )
    expect(await ask($)).not.toContain('Missed')
    expect(files[GATE]).toEndWith(CLOSED)
  })

  test('after the call a hook is asked with all it read, the answer of the tool included', async ($, on) => {
    const { beneath, settings } = machineOf(on, {
      mode: 'shadow',
      checks: [
        {
          name: 'scan',
          event: 'PostToolUse',
          run: 'scan.sh',
          when: { input: ['AKIA'] },
        },
      ],
    })
    settings.after = 'scan.sh'
    await $.classic.PostToolUse({
      tool_name: 'Bash',
      tool_input: { command: 'x' },
      tool_response: { stdout: 'fine' },
      tool_use_id: 't1',
      cwd: '/there',
    })
    await ask($)
    expect(beneath.again).toMatchObject([
      {
        run: 'scan.sh',
        cwd: '/there',
        stdin: { tool_response: { stdout: 'fine' }, tool_use_id: 't1' },
      },
    ])
  })
})

describe('register: the registry', () => {
  test('of a project is not read: a repository cannot put your hooks to sleep', async ($, on) => {
    const { files } = machineOf(on, {
      files: { '/work/.claude/only-when.json': registryWith('on', SLEEPER) },
    })
    delete files[REGISTRY]
    expect(await ask($)).toContain('only-when.json is not there yet')
    expect(
      Object.keys(files).filter(path => path.includes('only-when.d')),
    ).toEqual([])
  })

  test('is not looked for from a home that has no whole path: the project could stand in for it', async ($, on) => {
    const { beneath } = machineOf(on, { variables: {} })
    expect(await ask($)).toContain('is not there yet')
    expect(beneath.asked).toEqual([])
  })

  test('is not looked for from a relative settings folder either', async ($, on) => {
    const { beneath } = machineOf(on, {
      variables: { HOME: '/home/me', CLAUDE_CONFIG_DIR: 'conf' },
    })
    expect(await ask($)).toContain('is not there yet')
    expect(beneath.asked).toEqual([])
  })

  test('is not needed to see what the hooks cost', async ($, on) => {
    const { files, beneath } = machineOf(on)
    delete files[REGISTRY]
    await bash($, 'ls')
    const report = await ask($)
    expect(report).toContain('PreToolUse: 1 calls that had hooks')
    expect(report).not.toContain('/only-when measure')
    await ask($, 'measure')
    expect(
      beneath.measured,
      'nobody read these hooks: they are not run',
    ).toEqual([':'])
  })
})

describe('register: the price', () => {
  test('is that of the hook alone, without its gate, and none is asked when hooks are switched off', async ($, on) => {
    const given: Given = {}
    const { beneath, settings } = machineOf(on, given)
    settings.guard = GATED
    await ask($, 'measure')
    expect(beneath.measured).toEqual([':', RUN])
    given.areHooksOff = true
    await ask($, 'measure')
    expect(beneath.measured).toEqual([':', RUN, ':'])
  })
})

describe('register: the jobs', () => {
  test('run once a period, whatever the number of looks', async ($, on) => {
    const { beneath, clock } = machineOf(on, {
      jobs: [
        { name: 'sweep', every: '2m', run: 'sweep.sh' },
        { name: 'typo', every: 'daily', run: 'never.sh' },
      ],
    })
    await begin($)
    await clock.advance(30_000)
    expect(beneath.ran).toEqual(['sweep.sh'])
    await clock.advance(60_000)
    expect(beneath.ran).toHaveLength(1)
    await clock.advance(60_000)
    expect(beneath.ran).toEqual(['sweep.sh', 'sweep.sh'])
    const report = await ask($)
    expect(report).toContain('sweep, every 2m: 0 min ago, nothing to say')
    expect(report).toContain('typo, every daily: never: "daily" is no period')
  })

  test('that fail say so, and are tried again in their turn', async ($, on) => {
    const { beneath, clock } = machineOf(on, {
      jobs: [{ name: 'sweep', every: '1m', run: 'sweep.sh' }],
    })
    beneath.exitCode = 3
    await begin($)
    expect(await ask($)).toContain('sweep, every 1m: not run yet')
    await clock.advance(30_000)
    expect(await ask($)).toContain(
      'sweep, every 1m: 0 min ago: failed (3) disk full',
    )
    beneath.exitCode = 0
    await clock.advance(60_000)
    expect(await ask($)).toContain('sweep, every 1m: 0 min ago, nothing to say')
  })

  test('are left to a session with a person at the prompt: a claude -p would wait for them before it ends', async ($, on) => {
    const { beneath, clock } = machineOf(on, {
      jobs: [{ name: 'sweep', every: '1m', run: 'sweep.sh' }],
    })
    await $.session.start({ cwd: '/work', surface: null, isInteractive: false })
    await clock.advance(120_000)
    expect(beneath.ran).toEqual([])
  })

  test('run in the settings folder, whichever project the session is in', async ($, on) => {
    const folders: unknown[] = []
    on('process.run', { argv: ['sweep.sh'] }, ($, e, next) => {
      folders.push(e.init?.cwd)
      return next(e)
    })
    const { clock } = machineOf(on, {
      jobs: [{ name: 'sweep', every: '1m', run: 'sweep.sh' }],
    })
    await begin($)
    await clock.advance(30_000)
    expect(folders).toEqual(['/home/me/.claude'])
  })

  test('tell the person what they print, and again only when it is something else', async ($, on) => {
    const { beneath, clock } = machineOf(on, {
      jobs: [{ name: 'disk', every: '1m', run: 'disk.sh' }],
    })
    await begin($)
    for (const words of [
      '',
      '9 GB left\n',
      '9 GB left\n',
      '8 GB left\n',
      '',
      '8 GB left\n',
    ]) {
      beneath.prints = words
      await clock.advance(60_000)
    }
    expect(beneath.told).toEqual([
      'disk: 9 GB left',
      'disk: 8 GB left',
      'disk: 8 GB left',
    ])
    expect(await ask($)).toContain('disk, every 1m: 1 min ago: 8 GB left')
  })

  test('that take longer than their period are not begun beside themselves', async ($, on) => {
    let end = (): void => {}
    const { beneath, clock } = machineOf(on, {
      jobs: [{ name: 'slow', every: '30s', run: 'slow.sh' }],
      work: () =>
        new Promise(resolve => {
          end = resolve
        }),
    })
    await begin($)
    await clock.advance(120_000)
    expect(beneath.ran).toEqual(['slow.sh'])
    end()
    await clock.advance(30_000)
    expect(beneath.ran).toEqual(['slow.sh', 'slow.sh'])
    end()
  })
})
