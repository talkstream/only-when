import type { On } from 'claude-code'
import type { Plugin } from 'claude-code/testing'
import { type Engine, describe, expect, test, tier } from 'claude-code/testing'

import type { Check } from '../hooks/decide'
import { commandOf, gateOf } from '../hooks/gate'
import { RUN, SLEEPER, machineOf } from './fixtures'

tier('user')

const REGISTRY = '/home/me/.claude/only-when.json'
const FOLDER = '/home/me/.claude/only-when.d'
const GATE = `${FOLDER}/guard`
const GATED = commandOf(SLEEPER, '~/.claude')
const INSTALLED = '/home/me/.claude/plugins/installed_plugins.json'
const LOUD = '{"systemMessage":"x"}'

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
const registryWith = (mode: string, ...checks: object[]): string =>
  JSON.stringify({ mode, checks })
const shellCheck = (more: Partial<Check>): Check => ({
  name: 'other',
  event: 'PreToolUse',
  run: 'other.sh',
  when: { input: ['x'] },
  files: {},
  ...more,
})
/** A plugin `sec` as the installer left it, with one hook on Bash. */
const secFiles = {
  [INSTALLED]: JSON.stringify({
    plugins: { 'sec@m': [{ installPath: '/p/sec' }] },
  }),
  '/p/sec/hooks/hooks.json': JSON.stringify({
    hooks: {
      PreToolUse: [
        { matcher: 'Bash', hooks: [{ type: 'command', command: 'sec.sh' }] },
      ],
    },
  }),
}

/** A call as it stands after the tool answered. */
const after = ($: Engine, more: object = {}) =>
  $.classic.PostToolUse({
    tool_name: 'Bash',
    tool_input: {},
    tool_response: {},
    tool_use_id: 't',
    cwd: '/work',
    ...more,
  })
/** What the mod keeps under a key, each time it is written. */
const writesOf = (on: On, key: string): unknown[] => {
  const written: unknown[] = []
  on('store.set', { key }, ($, e, next) => {
    written.push(e.value)
    return next(e)
  })
  return written
}

const hookEnv: Plugin = {
  name: 'hook-env',
  register(on) {
    on('process.hookEnv', () => ({
      value: {
        CLAUDE_PROJECT_DIR: '/work',
        CLAUDE_PLUGIN_ROOT: '/mods/only-when',
        CLAUDE_PLUGIN_DATA: '/data/only-when',
      },
    }))
  },
}

describe('corners: the proof', () => {
  test(
    'starts a hook as the engine does: a line of input, its variables and none of this mod, a minute at most',
    { plugins: [hookEnv] },
    async ($, on) => {
      const seen: unknown[] = []
      on('process.run', { argv: ['/bin/sh', '-c', RUN] }, ($, e, next) => {
        const { env, timeoutMs, stdin } = e.init ?? {}
        seen.push({ env, timeoutMs, isLine: /^\{.*\}\n$/.test(stdin ?? '') })
        return next(e)
      })
      machineOf(on, { mode: 'shadow' })
      await begin($)
      await bash($, 'ls')
      await ask($)
      expect(seen).toEqual([
        {
          env: { CLAUDE_PROJECT_DIR: '/work' },
          timeoutMs: 60_000,
          isLine: true,
        },
      ])
    },
  )

  test('tells the hook which subagent makes the call', async ($, on) => {
    const { beneath } = machineOf(on, {
      mode: 'shadow',
      agents: [{ id: 'a1', type: 'sec:scan', cwd: '/tree' }],
    })
    await bash($, 'ls', 'a1')
    await ask($)
    expect(beneath.again[0]?.stdin).toMatchObject({
      agent_id: 'a1',
      agent_type: 'sec:scan',
      cwd: '/tree',
    })
  })

  test('is written down at once, not when somebody asks', async ($, on) => {
    const written = writesOf(on, 'missed')
    const { beneath, clock } = machineOf(on, { mode: 'shadow' })
    beneath.words[RUN] = LOUD
    await bash($, 'ls')
    await clock.settle()
    expect(written).toHaveLength(1)
  })

  test('of two hooks with one condition stands for each alone', async ($, on) => {
    const twin = shellCheck({ when: SLEEPER.when })
    const { beneath, settings } = machineOf(on, {
      mode: 'shadow',
      checks: [SLEEPER, twin],
      others: [twin.run],
    })
    settings.guard = GATED
    beneath.words[RUN] = LOUD
    await bash($, 'ls')
    let report = await ask($)
    expect(report).toContain('Missed: 1.')
    expect(report).toContain('  other: runs on every call: shadow mode')
    beneath.words[twin.run] = LOUD
    await bash($, 'ls')
    report = await ask($)
    expect(report, 'the other one is still asked, and heard').toContain(
      'Missed: 2.',
    )
    expect(report).toContain(
      '  other: runs on every call: it would have missed',
    )
  })

  test('of a corrected condition that is still too narrow is a miss again', async ($, on) => {
    const { beneath, files, times } = machineOf(on, { mode: 'shadow' })
    beneath.words[RUN] = LOUD
    await bash($, 'ls')
    expect(await ask($)).toContain('Missed: 1.')
    files[REGISTRY] = registryWith('shadow', {
      ...SLEEPER,
      when: { input: ['shred'] },
    })
    times[REGISTRY] = 500_000
    expect(await ask($)).not.toContain('Missed')
    await bash($, 'ls')
    expect(await ask($)).toContain('Missed: 1.')
  })

  test('that comes while another is being written is not lost', async ($, on) => {
    let write = (): void => {}
    let isFirst = true
    on('store.set', { key: 'missed' }, async ($, e, next) => {
      if (isFirst) {
        isFirst = false
        await new Promise<void>(resolve => {
          write = resolve
        })
      }
      return next(e)
    })
    const late = shellCheck({ event: 'PostToolUse' })
    const { beneath, settings, clock } = machineOf(on, {
      mode: 'shadow',
      checks: [SLEEPER, late],
    })
    settings.after = late.run
    beneath.words[RUN] = LOUD
    beneath.words[late.run] = LOUD
    await begin($)
    await clock.settle()
    await bash($, 'ls')
    await clock.settle()
    await after($)
    await clock.settle()
    write()
    await clock.settle()
    expect(await ask($)).toContain('Missed: 2.')
  })

  test('goes on without a store that cannot be read', async ($, on) => {
    on('store.get', { key: 'missed' }, () => ({ deny: 'ELOCKED' }) as never)
    on('store.get', { key: 'prices' }, () => ({ deny: 'ELOCKED' }) as never)
    machineOf(on)
    await bash($, 'ls')
    expect(await ask($)).toContain('  guard: 1, 0, 0')
  })

  test('misses that cannot be read are not none: every gate opens until they can', async ($, on) => {
    let isLocked = false
    on('store.get', { key: 'missed' }, ($, e, next) =>
      isLocked ? ({ deny: 'ELOCKED' } as never) : next(e),
    )
    const { files } = machineOf(on)
    await ask($)
    expect(files[GATE]).toEndWith('\n_ow_gate\n')
    isLocked = true
    expect(await ask($)).toContain(
      'guard: runs on every call: whether it would have missed a call cannot be read',
    )
    expect(files[GATE]).toEndWith('\nreturn 0\n')
    isLocked = false
    await ask($)
    expect(files[GATE]).toEndWith('\n_ow_gate\n')
  })

  test('leaves out a hook of the project, which the repository wrote', async ($, on) => {
    const theirs = shellCheck({})
    const { beneath, settings } = machineOf(on, {
      mode: 'shadow',
      checks: [theirs],
    })
    settings.project = theirs.run
    await bash($, 'ls')
    await ask($)
    expect(beneath.again).toEqual([])
  })

  test('that failed is no answer; the hook that missed keeps none behind it from being asked', async ($, on) => {
    let isFirst = true
    on('process.run', { argv: ['other.sh'] }, ($, e, next) => {
      if (!isFirst || e.argv[2] !== 'other.sh') return next(e)
      isFirst = false
      return { deny: 'still running' }
    })
    const { beneath, clock } = machineOf(on, {
      mode: 'shadow',
      checks: [SLEEPER, shellCheck({})],
      others: ['other.sh'],
    })
    beneath.words[RUN] = LOUD
    await bash($, 'ls')
    await clock.settle()
    await bash($, 'ls')
    await clock.settle()
    const report = await ask($)
    expect(report).toContain('  guard: 2, 0, 0; 1\n')
    expect(report).toContain('  other: 2, 0, 0; 2 (answered 1)')
  })

  test('of six hooks shows the last five', async ($, on) => {
    const checks = [1, 2, 3, 4, 5, 6].map(i =>
      shellCheck({ name: `h${i}`, run: `h${i}.sh` }),
    )
    const { beneath } = machineOf(on, {
      mode: 'shadow',
      checks,
      others: checks.map(x => x.run),
    })
    for (const { run } of checks) beneath.words[run] = LOUD
    await bash($, 'ls')
    await ask($)
    const report = await ask($)
    expect(report).toContain('Missed: 6.')
    expect(report).toContain('  h6, ')
    expect(report).not.toContain('  h1, ')
  })
})

/**
 * Settings with an entry twice, once with an `if`, and hooks that are no lines for
 * `sh`.
 */
const mixed: Plugin = {
  name: 'mixed',
  register(on) {
    on('settings.read', ($, e) => ({
      value:
        e.source === 'user'
          ? {
              hooks: {
                PreToolUse: [
                  {
                    matcher: 'Bash',
                    hooks: [
                      { type: 'command', command: 'a.sh' },
                      { type: 'command', command: 'b.sh', args: ['x'] },
                    ],
                  },
                  {
                    matcher: 'Write|Edit',
                    hooks: [
                      { type: 'command', command: 'a.sh', if: 'Edit(*.ts)' },
                      { type: 'command', command: 'e.sh' },
                    ],
                  },
                ],
              },
            }
          : e.source === 'local' || e.source === 'flag'
            ? {
                hooks: {
                  PreToolUse: [
                    { hooks: [{ type: 'command', command: `${e.source}.sh` }] },
                  ],
                },
              }
            : {},
    }))
  },
}

/** The shells that measure: a run on `Edit` takes a second, any other none. */
const dearOnEdit: Plugin = {
  name: 'dear-on-edit',
  register(on) {
    on('process.run', ($, e) => {
      const isEdit = e.argv[5]?.includes('"tool_name":"Edit"')
      return {
        value: {
          exitCode: 0,
          stdout:
            e.argv.length > 3
              ? `0m0s 0m0s\n0m${isEdit ? 5 : 0}.0s 0m0.0s\npids 3\n`
              : '',
          stderr: '',
          isStdoutTruncated: false,
          isStderrTruncated: false,
        },
      }
    })
  },
}

describe('corners: hooks of every kind and place', () => {
  const checks = [
    shellCheck({ name: 'a', run: 'a.sh' }),
    shellCheck({ name: 'b', run: 'b.sh x' }),
  ]
  test(
    'are asked and gated as what they are, and counted from every settings file',
    { plugins: [mixed] },
    async ($, on) => {
      const { beneath } = machineOf(on, { mode: 'shadow', checks })
      await bash($, 'ls')
      const report = await ask($)
      expect(beneath.again.map(x => x.run)).toEqual(['a.sh'])
      expect(report, 'one entry of two').toContain(
        '  a: runs on every call: its entry has an "if"',
      )
      expect(report).toContain('local.sh (PreToolUse, not described): 1')
      expect(report).toContain('flag.sh (PreToolUse, not described): 1')
    },
  )

  test(
    'are measured on a tool they are started for',
    { plugins: [mixed, dearOnEdit] },
    async ($, on) => {
      machineOf(on, { checks: [shellCheck({ name: 'e', run: 'e.sh' })] })
      await $.tool.call({ tool: 'Edit', file_path: '/y' } as never)
      expect(await ask($, 'measure')).toMatch(/ e: 1, 0, 0; .*, 1\.0 s and 1\n/)
    },
  )

  test('are described for their own event alone', async ($, on) => {
    const { settings } = machineOf(on)
    settings.after = RUN
    await after($)
    expect(await ask($)).toContain(
      '  guard.sh (PostToolUse, not described): 1, 1, 0',
    )
  })

  test('of a plugin are read once', async ($, on) => {
    let reads = 0
    on('fs.read', { path: INSTALLED }, ($, e, next) => {
      reads += 1
      return next(e)
    })
    machineOf(on, {
      files: secFiles,
      plugins: [{ name: 'sec', scope: 'user', state: 'enabled' }],
    })
    await bash($, 'ls')
    await bash($, 'ls')
    await ask($)
    expect(reads).toBe(1)
  })
})

describe('corners: the count', () => {
  test('goes by the folder of the call before that of the subagent', async ($, on) => {
    const scan = shellCheck({ event: 'PostToolUse', when: { cwd: ['/site'] } })
    const { settings } = machineOf(on, {
      checks: [scan],
      agents: [{ id: 'a1', type: 'x', cwd: '/tree' }],
    })
    settings.after = scan.run
    await after($, { cwd: '/site', agent_id: 'a1', agent_type: 'x' })
    expect(await ask($)).toContain('  other: 1, 1, 0')
  })

  test('says asleep of no hook whose gate is open', async ($, on) => {
    const { settings } = machineOf(on, { mode: 'shadow' })
    settings.guard = GATED
    await begin($)
    await bash($, 'ls')
    expect(await ask($)).toContain('  guard: 1, 0, 0; 1')
  })

  test('finds files as a shell does: in the root, by both ends, hidden ones by their dot', async ($, on) => {
    const row = (name: string) => ({
      name,
      kind: 'file' as const,
      size: 1,
      mtimeMs: 1,
      isLink: false,
    })
    on('fs.list', { path: '/' }, () => ({ value: [row('flag')] }))
    on('fs.list', { path: '/shut' }, () => ({ deny: 'EACCES' }) as never)
    on('fs.exists', { path: '/shut' }, () => ({ value: true }))
    const checks = Object.entries({
      root: '/fl*',
      ends: '{cwd}/ab*ba',
      hidden: '{cwd}/.h*',
      shut: '/shut/*.md',
    }).map(([name, path]) =>
      shellCheck({ name, run: `${name}.sh`, when: { file: [path] } }),
    )
    machineOf(on, {
      checks,
      others: checks.map(x => x.run),
      files: { '/work/aba': '', '/work/.hid': '' },
    })
    await bash($, 'ls')
    const report = await ask($)
    expect(report).toContain('  root: 1, 1, 0')
    expect(report, 'a letter is not both ends').toContain('  ends: 1, 0, 0')
    expect(report).toContain('  hidden: 1, 1, 0')
    expect(report, 'a folder that cannot be listed').toContain(
      '  shut: 1, 1, 0',
    )
  })
})

describe('corners: the gates', () => {
  test('ask first whether the shell looks for names at all', () => {
    const textOf = (path: string) =>
      gateOf({ ...SLEEPER, when: { file: [path] } }, '~/conf', true)
    expect(textOf('~/a*')).toContain('  case $- in *f*) return 0;; esac\n')
    expect(textOf('~/a')).not.toContain('case $-')
  })

  test('that are open are not written again and again', async ($, on) => {
    const { settings, times, files } = machineOf(on)
    settings.guard = GATED
    await ask($)
    files[REGISTRY] = registryWith('shadow', SLEEPER)
    times[REGISTRY] = 300_000
    await ask($)
    const opened = times[GATE]
    await ask($)
    expect(times[GATE]).toBe(opened)
  })

  test('of the same second as the registry are not newer for a shell, though they are by the clock', async ($, on) => {
    const { times } = machineOf(on)
    await ask($)
    times[GATE] = 101_500
    times[REGISTRY] = 101_200
    await ask($)
    expect(times[GATE]).toBe(102_000)
  })

  test('are closed for a registry of this very second, and opened for one of the future', async ($, on) => {
    const { times, files } = machineOf(on)
    times[REGISTRY] = 1_000_000
    expect(await ask($)).not.toContain('dated in the future')
    expect(files[GATE]).toContain('_ow_gate')
    times[REGISTRY] = 1_001_000
    expect(await ask($)).toContain('dated in the future')
    expect(files[GATE]).toEndWith('return 0\n')
  })

  test('are kept where the folder cannot be listed, and drafts of another session are left alone', async ($, on) => {
    const draft = `${FOLDER}/.guard.of-another`
    const { files } = machineOf(on, { files: { [draft]: 'half' } })
    await ask($)
    expect(files[draft]).toBe('half')
  })

  test('are written though there is no folder yet', async ($, on) => {
    on('fs.list', { path: FOLDER }, () => ({ deny: 'ENOENT' }) as never)
    const { files } = machineOf(on)
    await ask($)
    expect(files[GATE]).toBeDefined()
  })
})

describe('corners: the files of a hook', () => {
  test(
    'are read whole, however long they are',
    { timeoutMs: 15_000 },
    async ($, on) => {
      const PIECE = 4 << 20
      const whole = new Uint8Array(PIECE + 3).fill(65)
      whole.set([1, 2, 3], PIECE)
      const digest = [
        ...new Uint8Array(await crypto.subtle.digest('SHA-256', whole)),
      ]
        .map(x => x.toString(16).padStart(2, '0'))
        .join('')
      const first = 'QUFB'.repeat(Math.floor(PIECE / 3)) + 'QQ=='
      on('fs.read', { path: '/big' }, ($, e) => ({
        value: { base64: e.offset ? 'AQID' : first },
      }))
      const { files } = machineOf(on, {
        checks: [{ ...SLEEPER, files: { '/big': digest } }],
        files: { '/big': 'x' },
      })
      await ask($)
      expect(files[GATE]).toContain('_ow_gate')
    },
  )
})

describe('corners: the jobs', () => {
  test('count their period from the start, and tell the minutes since', async ($, on) => {
    let end = (): void => {}
    const { beneath, clock } = machineOf(on, {
      jobs: [{ name: 'slow', every: '2m', run: 'slow.sh' }],
      work: () =>
        new Promise(resolve => {
          end = resolve
        }),
    })
    await begin($)
    await clock.advance(30_000)
    await clock.advance(90_000)
    end()
    await clock.settle()
    expect(await ask($)).toContain('slow, every 2m: 2 min ago, nothing to say')
    await clock.advance(30_000)
    expect(beneath.ran).toHaveLength(2)
    end()
  })
})
