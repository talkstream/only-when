import type { Plugin } from 'claude-code/testing'
import { type Engine, describe, expect, test, tier } from 'claude-code/testing'

import type { Check, When } from '../hooks/decide'
import { commandOf, gateOf } from '../hooks/gate'
import { isIn, toShell } from '../hooks/glob'
import { readRegistry } from '../hooks/registry'
import { RUN, SLEEPER, machineOf } from './fixtures'

tier('user')

const REGISTRY = '/home/me/.claude/only-when.json'
const FOLDER = '/home/me/.claude/only-when.d'
const GATE = `${FOLDER}/guard`
const GATED = commandOf(SLEEPER, '~/.claude')
const INSTALLED = '/home/me/.claude/plugins/installed_plugins.json'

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

// The text is what four shells were asked about. Whoever changes it asks them again
// before writing the new one down here.
describe('edges: the whole text of a gate', () => {
  test('is this', () => {
    const check: Check = {
      name: 'guard',
      event: 'PreToolUse',
      run: 'guard.sh',
      when: { input: ['x'], mode: ['plan'], file: ['~/flag'] },
      files: { '~/guard.sh': '' },
    }
    expect(gateOf(check, '~/conf', true))
      .toBe(`# Written by the only-when mod from ~/conf/only-when.json. Change that file, not this one.
# A function is read to its end before it is begun: a half-written gate takes nothing from the input.
_ow_gate() {
  # Not newer than the descriptions, the settings and the files of the hook, a gate is not to be trusted.
  for _ow_f in "$HOME"'/conf/only-when.json' "$HOME"'/conf/settings.json' "$HOME"'/guard.sh'; do
    [ -e "$_ow_f" ] && [ "$HOME"'/conf/only-when.d/guard' -nt "$_ow_f" ] || return 0
  done
  # This shell does not say when it could not give the input back.
  [ -z "\${ZSH_VERSION-}" ] || return 0
  IFS= read -r _ow_i
  # That is all of it. If there is more after all, the hook gets that, too.
  while IFS= read -r _ow_r || [ -n "$_ow_r" ]; do _ow_i=$_ow_i'
'$_ow_r; done
  if [ \${#_ow_i} -le 20000 ]; then
    _ow_w=
    case "$_ow_i" in *'"permission_mode":"plan"'*|*'"tool_input":'*x*) _ow_w=1;; esac
    case "$_ow_i" in '{"'*'"tool_input":{'*'}') ;; *) _ow_w=1;; esac
    case "$_ow_i" in '{"'*'"permission_mode":"'*'"tool_input":{'*'}') ;; *) _ow_w=1;; esac
    for _ow_f in "$HOME"'/flag'; do [ -e "$_ow_f" ] && _ow_w=1; done
    [ -n "$_ow_w" ] || exit 0
  fi
  # The input is given back. Some shells need room on the disk for that and end without it: tried first, and if there is none the hook gets it here.
  { :; } 2>/dev/null <<_OW_END || { _ow_run; exit; }
$_ow_i
_OW_END
  exec <<_OW_END
$_ow_i
_OW_END
}
_ow_run() { printf '%s\\n' "$_ow_i" 2>/dev/null | /bin/sh -c 'guard.sh'; }
_ow_gate
`)
  })
})

describe('edges: patterns', () => {
  test('a class that stands between words is refused one character before the end, too', () => {
    expect(() => toShell('[!a-z]x')).toThrow()
  })

  test('a dash after a range is a dash; a last backslash is one', () => {
    expect(isIn(['x[0-9-a]'], 'x:')).toBe(false)
    expect(isIn(['x[0-9-a]'], 'x-')).toBe(true)
    expect(isIn(['x\\'], 'xy')).toBe(false)
  })

  test('a dash and a ! are escaped for the shell', () => {
    expect(['a-b!', 'x[!-a]'].map(toShell)).toEqual(['a\\-b\\!', 'x[!\\-a]'])
  })
})

describe('edges: the registry', () => {
  const CHECK = {
    name: 'guard',
    event: 'PreToolUse',
    run: 'guard.sh',
    when: { input: ['x'] },
  }
  const SHA = '0'.repeat(64)
  test('what is wrong in one place alone is found, too', () => {
    const wrong: [object, string][] = [
      [{ checks: [null] }, 'is no object'],
      [{ checks: [[]] }, 'is no object'],
      [{ checks: [{ ...CHECK, name: '-x' }] }, 'needs a "name"'],
      [{ checks: [{ ...CHECK, name: '' }] }, 'needs a "name"'],
      [{ checks: [{ ...CHECK, name: "x'; y" }] }, 'needs a "name"'],
      [{ checks: [{ ...CHECK, when: { input: [1] } }] }, 'lists of'],
      [{ checks: [{ ...CHECK, files: { '/a*': SHA } }] }, 'whole path'],
      [
        { checks: [{ ...CHECK, files: { '/a': 'A'.repeat(64) } }] },
        'without its SHA-256',
      ],
      [{ jobs: {} }, 'are lists'],
    ]
    for (const [file, problem] of wrong)
      expect(
        readRegistry(JSON.stringify(file)).problem,
        JSON.stringify(file),
      ).toContain(problem)
  })
})

describe('edges: the gates', () => {
  test('are not confused by a name that begins like another', async ($, on) => {
    const second = { name: 'guard-2', run: 'two.sh' }
    const { files, settings } = machineOf(on, {
      checks: [SLEEPER, shellCheck(second)],
      others: [commandOf(second, '~/.claude')],
    })
    settings.guard = GATED
    await ask($)
    expect(files[GATE]).toEndWith('\n_ow_gate\n')
  })

  test('are read again when they were changed by hand, and put right', async ($, on) => {
    const { files, times } = machineOf(on)
    await ask($)
    await ask($)
    const before = files[GATE]
    files[GATE] = 'exit 0\n'
    times[GATE] = 900_000
    await ask($)
    expect(files[GATE]).toBe(before)
  })

  test('are drafted under a name of their own: two sessions write at once', async ($, on) => {
    const drafts: string[] = []
    on('fs.write', { path: /only-when\.d/ }, ($, e, next) => {
      drafts.push(e.path)
      return next(e)
    })
    const { files } = machineOf(on)
    await ask($)
    delete files[GATE]
    await ask($)
    expect(drafts).toHaveLength(2)
    expect(new Set(drafts).size).toBe(2)
  })

  test('are not called in place while one of two entries does not ask them, and that one is read by cat', async ($, on) => {
    const { settings } = machineOf(on, { others: [RUN] })
    settings.guard = GATED
    expect(await ask($)).toContain(
      'guard: runs on every call: its command does not ask the gate yet',
    )
    expect(JSON.parse(await ask($, 'gates'))).toHaveLength(1)
  })

  test('are looked after again once a look has failed', async ($, on) => {
    let isBroken = true
    const { files } = machineOf(on, {
      meanwhile: () => {
        if (isBroken) throw new Error('disk full')
      },
    })
    await begin($)
    await ask($).catch(() => '')
    isBroken = false
    await ask($)
    expect(files[GATE]).toBeDefined()
  })
})

describe('edges: the count', () => {
  test('reaches the store by the minute and when the session ends', async ($, on) => {
    const kept: number[] = []
    on('store.set', { key: 'tally' }, ($, e, next) => {
      const { events } = e.value as {
        events: Record<string, { calls: number }>
      }
      kept.push(events.PreToolUse?.calls ?? 0)
      return next(e)
    })
    const { clock } = machineOf(on)
    on('session.end', () => ({ sessionId: 's' }) as never)
    await begin($)
    await bash($, 'ls')
    await clock.advance(60_000)
    expect(kept).toEqual([1])
    await bash($, 'ls')
    await $.session.end({ reason: 'other' } as never)
    expect(kept).toEqual([1, 2])
  })

  test('is tried again when another session wrote in between, and kept when the store refuses', async ($, on) => {
    let answers: ('missed' | 'refused')[] = ['missed']
    on('store.set', { key: 'tally' }, ($, e, next) => {
      const answer = answers.shift()
      if (answer === 'missed')
        return { value: { isSet: false, version: 9 } } as never
      if (answer === 'refused') return { deny: 'ELOCKED' } as never
      return next(e)
    })
    machineOf(on)
    await bash($, 'ls')
    expect(await ask($)).toContain('1 calls that had hooks')
    answers = ['refused']
    await bash($, 'ls')
    await ask($)
    await bash($, 'ls')
    expect(await ask($)).toContain('3 calls that had hooks')
  })

  test('leaves out calls no hook was on', async ($, on) => {
    machineOf(on)
    await $.tool.call({ tool: 'Read', file_path: '/x' } as never)
    expect(await ask($)).toContain('No tool call with hooks was seen yet')
  })

  test('says asleep only of a hook that asks its gate', async ($, on) => {
    machineOf(on)
    await begin($)
    await bash($, 'ls')
    expect(await ask($)).toContain('  guard: 1, 0, 0')
  })

  test('goes by the mode the call itself names', async ($, on) => {
    const { settings } = machineOf(on, {
      checks: [
        shellCheck({
          event: 'PostToolUse',
          when: { mode: ['plan'] } satisfies When,
        }),
      ],
    })
    settings.after = 'other.sh'
    await $.classic.PostToolUse({
      tool_name: 'Bash',
      tool_input: {},
      tool_response: {},
      tool_use_id: 't',
      cwd: '/work',
      permission_mode: 'plan',
    })
    expect(await ask($)).toContain('  other: 1, 1, 0')
  })

  test('does not take a plugin for the settings, nor a built-in mod for a plugin', async ($, on) => {
    machineOf(on, {
      checks: [shellCheck({ run: 'sec.sh' })],
      files: secFiles,
      plugins: [
        { name: 'sec', scope: 'user', state: 'enabled' },
        { name: 'diff', scope: 'builtin', state: 'enabled' },
      ],
    })
    await bash($, 'ls')
    const report = await ask($)
    expect(report).toContain('sec: sec.sh (PreToolUse, not described): 1, 1, 0')
    expect(report).toContain('other: is not in your settings')
  })

  test('a hidden file is none for a condition that ends in *', async ($, on) => {
    machineOf(on, {
      checks: [{ ...SLEEPER, when: { file: ['{cwd}/.r/*.md'] } }],
      files: { '/work/.r/.hidden.md': '' },
    })
    await bash($, 'ls')
    expect(await ask($)).toContain('  guard: 1, 0, 0')
  })

  test('kept through a refused write is added to what came meanwhile', async ($, on) => {
    let refuse = (): void => {}
    let isFirst = true
    on('store.set', { key: 'tally' }, async ($, e, next) => {
      if (!isFirst) return next(e)
      isFirst = false
      await new Promise<void>(resolve => {
        refuse = resolve
      })
      return { deny: 'ELOCKED' } as never
    })
    const { clock } = machineOf(on)
    await begin($)
    await bash($, 'ls')
    await clock.advance(60_000)
    await bash($, 'ls')
    await clock.settle()
    refuse()
    await clock.settle()
    expect(await ask($)).toContain('2 calls that had hooks')
  })
})

describe('edges: the folders', () => {
  test('a home beside another is not taken for it', async ($, on) => {
    const { files } = machineOf(on, {
      variables: { HOME: '/home/me', CLAUDE_CONFIG_DIR: '/home/me-too' },
      files: { '/home/me-too/only-when.json': registryWith('on', SLEEPER) },
    })
    await ask($)
    expect(files['/home/me-too/only-when.d/guard']).toContain(
      `'/home/me-too/only-when.json'`,
    )
  })
})

/** The shells that measure: what they print, by what they are asked to run. */
const meter: Plugin = {
  name: 'meter',
  register(on) {
    on('process.run', ($, e) => {
      const cpu =
        e.argv[4] === ':'
          ? '0.020'
          : e.argv[4]?.startsWith('{')
            ? '0.360'
            : '0.200'
      const pids = e.argv[4] === ':' ? 3 : 5
      return {
        value: {
          exitCode: 0,
          stdout: `0m0s 0m0s\n0m${cpu}s 0m0.000s\npids ${pids}\n`,
          stderr: '',
          isStdoutTruncated: false,
          isStderrTruncated: false,
        },
      }
    })
  },
}

describe('edges: the price', () => {
  test(
    'takes the bare shell off and the crowd in, and is kept',
    { plugins: [meter] },
    async ($, on) => {
      const { settings } = machineOf(on)
      settings.guard = GATED
      await begin($)
      for (let i = 0; i < 10; i += 1) await bash($, 'ls')
      // 40 - 4 / 2 = 38 ms alone, 72 with the others; 5 - 3 + 1 = 3 processes.
      expect(await ask($, 'measure')).toContain(
        'guard: 10, 0, 10; 1; 0.7 s and 30, 0.0 s and 0',
      )
      expect(await ask($)).toContain('1; 0.7 s and 30')
    },
  )
})

/** Settings with every kind of hook that is no command line for `sh`. */
const variety: Plugin = {
  name: 'variety',
  register(on) {
    on('settings.read', ($, e) => ({
      value:
        e.source === 'policy'
          ? {}
          : {
              hooks:
                e.source !== 'user'
                  ? {}
                  : {
                      PreToolUse: [
                        {
                          matcher: 'Bash',
                          hooks: [
                            { type: 'command', command: 'a.sh' },
                            { type: 'command', command: 'b.sh', args: ['x'] },
                            {
                              type: 'command',
                              command: 'c.sh',
                              shell: 'powershell',
                            },
                            { type: 'http', url: 'http://d' },
                          ],
                        },
                        {
                          matcher: 'Edit|Bash',
                          hooks: [{ type: 'command', command: 'a.sh' }],
                        },
                        {
                          matcher: 'Edit',
                          hooks: [{ type: 'command', command: 'e.sh' }],
                        },
                      ],
                    },
            },
    }))
  },
}

describe('edges: hooks of every kind', () => {
  test(
    'are measured, gated and read as what they are',
    { plugins: [variety] },
    async ($, on) => {
      const { beneath, files } = machineOf(on, {
        checks: [
          shellCheck({ name: 'a', run: 'a.sh' }),
          shellCheck({ name: 'b', run: 'b.sh x' }),
          shellCheck({ name: 'c', run: 'c.sh' }),
          shellCheck({ name: 'e', run: 'e.sh' }),
        ],
      })
      const report = await ask($)
      expect(report).toContain('  b: is not in your settings')
      expect(report).toContain('  c: is not in your settings')
      expect(
        files[`${FOLDER}/a`],
        'one of its entries is not on Bash alone',
      ).toContain('_ow_i=$(cat)')
      await ask($, 'measure')
      expect(
        beneath.measured,
        'a.sh stands there twice and is one hook',
      ).toEqual([':', 'a.sh', 'e.sh'])
      expect(beneath.together, 'as one call starts them').toEqual([
        ['a.sh'],
        ['e.sh'],
      ])
    },
  )
})

const asAgent: Plugin = {
  name: 'as-agent',
  register(on) {
    on('session.info', () => ({
      value: { transcriptPath: '', agentType: 'sec:lead' } as never,
    }))
  },
}

describe('edges: a session that runs as an agent', () => {
  test('is judged by its type', { plugins: [asAgent] }, async ($, on) => {
    machineOf(on, { checks: [{ ...SLEEPER, when: { agent: ['sec:*'] } }] })
    await bash($, 'ls')
    expect(await ask($)).toContain('  guard: 1, 1, 0')
  })
})

describe('edges: the jobs', () => {
  const jobs = [{ name: 'sweep', every: '1m', run: 'sweep.sh' }]
  test('of another session are left to it, with all it wrote down', async ($, on) => {
    let isFirst = true
    const written: Record<string, unknown>[] = []
    on('store.get', { key: 'jobs' }, () => ({
      value: { theirs: { startedAt: 5, endedAt: 6, exitCode: 0 } },
      version: 1,
    }))
    on('store.set', { key: 'jobs' }, ($, e) => {
      written.push(e.value as Record<string, unknown>)
      const isSet = !isFirst
      isFirst = false
      return { value: { isSet, version: 2 } }
    })
    const { beneath, clock } = machineOf(on, { jobs })
    await begin($)
    await clock.advance(30_000)
    expect(beneath.ran, 'the second try').toEqual(['sweep.sh'])
    expect(written.length).toBeGreaterThan(2)
    for (const one of written) expect(one).toHaveProperty('theirs')
  })

  test('that another session keeps taking are not run here', async ($, on) => {
    let tries = 0
    on('store.set', { key: 'jobs' }, () => {
      tries += 1
      return { value: { isSet: false, version: 2 } }
    })
    const { beneath, clock } = machineOf(on, { jobs })
    await begin($)
    await clock.advance(30_000)
    expect(beneath.ran).toEqual([])
    expect(tries).toBe(5)
  })

  test('that are not due write nothing', async ($, on) => {
    let writes = 0
    on('store.set', { key: 'jobs' }, ($, e, next) => {
      writes += 1
      return next(e)
    })
    const { clock } = machineOf(on, {
      jobs: [{ name: 'sweep', every: '1h', run: 'sweep.sh' }],
    })
    await begin($)
    await clock.advance(90_000)
    expect(writes, 'its start and its end').toBe(2)
  })

  test('have ten minutes, and one that could not be run says so', async ($, on) => {
    const limits: unknown[] = []
    on('process.run', { argv: ['/bin/sh', '-c', 'sweep.sh'] }, ($, e) => {
      limits.push(e.init?.timeoutMs)
      return { deny: 'no such shell' }
    })
    const { clock } = machineOf(on, { jobs })
    await begin($)
    await clock.advance(30_000)
    expect(limits).toEqual([600_000])
    expect(await ask($)).toContain('0 min ago: failed: ')
  })
})

describe('edges: what goes on at once', () => {
  const slow = {
    jobs: [{ name: 'slow', every: '1m', run: 'slow.sh' }],
    work: () => new Promise<void>(() => {}),
  }

  test('/only-when answers while a job runs', async ($, on) => {
    const { clock } = machineOf(on, slow)
    await begin($)
    await clock.advance(30_000)
    expect(await ask($)).toContain('slow, every 1m: begun 0 min ago')
  })

  test('a session that ends while a job runs keeps its counts', async ($, on) => {
    const kept: string[] = []
    on('store.set', { key: 'tally' }, ($, e, next) => {
      kept.push(e.key)
      return next(e)
    })
    const { clock } = machineOf(on, slow)
    on('session.end', () => ({ sessionId: 's' }) as never)
    await begin($)
    await clock.advance(30_000)
    await bash($, 'ls')
    await clock.advance(0)
    await $.session.end({ reason: 'other' } as never)
    expect(kept).toHaveLength(1)
  })

  test('/only-when does not wait for ever for a look that hangs', async ($, on) => {
    let isStuck = false
    const { clock } = machineOf(on, {
      trouble: () => (isStuck ? new Promise(() => {}) : undefined),
    })
    await bash($, 'ls')
    await ask($)
    isStuck = true
    await bash($, 'ls')
    let said = ''
    void ask($, 'gates').then(text => {
      said = text
    })
    isStuck = false
    await clock.advance(5000)
    expect(said).toContain('gated')
  })

  test('one file that cannot be read keeps its own hook awake and nothing else', async ($, on) => {
    on('fs.read', { path: '/big' }, () => ({ deny: 'EACCES' }) as never)
    const { files } = machineOf(on, {
      others: ['big.sh'],
      checks: [
        shellCheck({
          name: 'big',
          run: 'big.sh',
          files: { '/big': '0'.repeat(64) },
        }),
        SLEEPER,
      ],
      files: { '/big': 'x' },
    })
    await bash($, 'ls')
    const report = await ask($)
    expect(report).toContain(
      'big: runs on every call: a file of it is not as it was described, or cannot be read',
    )
    expect(report).toContain('1 calls that had hooks')
    expect(files[GATE]).toEndWith('\n_ow_gate\n')
  })

  test('a gate that cannot be written says so, and the others are kept', async ($, on) => {
    on('fs.rename', { to: GATE }, () => ({ deny: 'EPERM' }) as never)
    const { files } = machineOf(on, {
      others: ['other.sh'],
      checks: [SLEEPER, shellCheck({})],
    })
    expect(await ask($)).toContain(
      'guard: runs on every call: its gate cannot be kept',
    )
    expect(
      Object.keys(files).filter(path => path.startsWith(FOLDER)),
      'and no draft is left',
    ).toEqual([`${FOLDER}/other`])
  })

  test('a gate that cannot be opened is taken away, and one that cannot be taken away is named', async ($, on) => {
    let isFull = false
    let isHeld = false
    on('fs.rename', { to: GATE }, ($, e, next) =>
      isFull ? ({ deny: 'ENOSPC' } as never) : next(e),
    )
    on('fs.remove', { path: GATE }, ($, e, next) =>
      isHeld ? ({ deny: 'EPERM' } as never) : next(e),
    )
    const { files, times } = machineOf(on, { others: ['other.sh'] })
    const shadow = JSON.stringify({ mode: 'shadow', checks: [SLEEPER] })
    const on_ = files[REGISTRY] ?? ''
    await ask($)
    isFull = true
    isHeld = true
    files[REGISTRY] = shadow
    expect(await ask($)).toContain(
      'guard: MAY SLEEP WHEN IT SHOULD NOT: its gate cannot be kept',
    )
    expect(files[GATE]).toEndWith('\n_ow_gate\n')
    isHeld = false
    expect(await ask($)).toContain(
      'guard: runs on every call: its gate cannot be kept',
    )
    expect(files[GATE]).toBeUndefined()
    // One nobody describes any more goes the same way, and holds up none of the
    // others.
    isFull = false
    files[REGISTRY] = on_
    times[REGISTRY] = 500_000
    await ask($)
    expect(files[GATE]).toEndWith('\n_ow_gate\n')
    isFull = true
    files[REGISTRY] = JSON.stringify({ mode: 'on', checks: [shellCheck({})] })
    times[REGISTRY] = 600_000
    await ask($)
    expect(files[`${FOLDER}/other`]).toEndWith('\n_ow_gate\n')
    expect(files[GATE]).toBeUndefined()
  })

  test('what else is in the command of a hook nobody described is neither kept nor shown', async ($, on) => {
    const kept: unknown[] = []
    on('store.set', { key: 'tally' }, ($, e, next) => {
      kept.push(e)
      return next(e)
    })
    machineOf(on, {
      others: [
        'curl -s -H "Authorization: Bearer sekret" https://sekret.example/x',
        'TOKEN=sekret node /home/me/hooks/tell.mjs --key sekret',
        'TOKEN="sekret two" tell',
        'curl https://sekret.example/y',
      ],
    })
    await bash($, 'ls')
    const report = await ask($)
    expect(report).not.toContain('sekret')
    expect(JSON.stringify(kept)).not.toContain('sekret')
    expect(kept).not.toEqual([])
    for (const name of ['curl', 'tell.mjs', 'a command'])
      expect(report).toContain(`  ${name} (PreToolUse, not described): 1, 1, 0`)
    expect(report.split('  curl (PreToolUse')).toHaveLength(3)
  })

  test('a session that does not have the hook leaves its gate to one that does', async ($, on) => {
    const { files, times, settings } = machineOf(on)
    await ask($)
    const [text, at] = [files[GATE], times[GATE]]
    settings.guard = 'another.sh'
    times[REGISTRY] = 900_000
    await ask($)
    expect([files[GATE], times[GATE]]).toEqual([text, at])
  })

  test('one command under two matchers is one hook, started once', async ($, on) => {
    const { settings } = machineOf(on, { others: [GATED] })
    settings.guard = GATED
    await begin($)
    await bash($, 'ls')
    expect(await ask($)).toContain('  guard: 1, 0, 1')
  })

  test('a subagent the engine has dropped is still known by what the call says', async ($, on) => {
    const { settings } = machineOf(on, {
      checks: [
        shellCheck({
          name: 'scan',
          event: 'PostToolUse',
          run: 'scan.sh',
          when: { agent: ['sec:*'] },
        }),
      ],
    })
    settings.after = 'scan.sh'
    await $.classic.PostToolUse({
      tool_name: 'Bash',
      tool_input: {},
      tool_response: {},
      tool_use_id: 't',
      cwd: '/work',
      agent_id: 'gone',
      agent_type: 'sec:a',
    })
    expect(await ask($)).toContain('  scan: 1, 1, 0')
  })
})
