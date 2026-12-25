import type { On } from 'claude-code'
import { mock } from 'claude-code/testing'

import type { Check } from '../../hooks/decide'

/**
 * The one settings hook of these tests, and its SHA-256: what `echo guard` hashes
 * to is worked out by the mod's own code.
 */
export const GUARD = '/home/me/guard.sh'
export const RUN = `bash ${GUARD}`

export type Given = {
  mode?: 'shadow' | 'on'
  checks?: Check[]
  jobs?: { name: string; every: string; run: string }[]
  /** File texts by path. A file is as old as `times` says, or 1. */
  files?: Record<string, string>
  /** The environment; a home at `/home/me` when not given. */
  variables?: Record<string, string>
  /** Command lines of the settings hooks on Bash, besides the guard. */
  others?: string[]
  /** Command lines of managed hooks on Bash. */
  managed?: string[]
  plugins?: {
    name: string
    scope: string
    state: 'enabled' | 'disabled' | 'failed'
  }[]
  agents?: { id: string; type: string; cwd?: string }[]
  areHooksOff?: boolean
  /** What a hook that is asked again does before it answers. */
  think?: () => Promise<void> | void
  /** What a job does while it runs. */
  work?: () => Promise<void> | void
  /** Called before the registry is read: throw, or never answer. */
  trouble?: () => Promise<void> | void
  /** Called before a gate is put in its place. */
  meanwhile?: () => void
}

/**
 * What the hooks beneath were asked and what they say: the settings hooks of the
 * test.
 */
export type Beneath = {
  pre: string[]
  post: string[]
  says: Record<string, unknown>
  ran: string[]
  measured: string[]
  together: string[][]
  exitCode: number
  /** What a job prints. */
  prints: string
  /** The toasts. */
  told: string[]
  /** The hooks that were asked again beside a call, with what they read. */
  again: {
    run: string
    stdin: Record<string, unknown>
    cwd: string | undefined
    timeoutMs: number | undefined
  }[]
  /** What a hook answers when it is asked again, by its command. */
  words: Record<string, string>
  /** Every path the mod asked for. */ asked: string[]
}

export const SLEEPER: Check = {
  name: 'guard',
  event: 'PreToolUse',
  run: RUN,
  when: { input: ['rm[!a-z]'] },
  files: {},
}

const row = (path: string) => ({
  name: path.slice(path.lastIndexOf('/') + 1),
  kind: 'file' as const,
  size: 1,
  mtimeMs: 1,
  isLink: false,
})

/**
 * A person's machine beneath the mod: settings, files, session and the settings
 * hooks themselves.
 */
export const machineOf = (on: On, given: Given = {}) => {
  const beneath: Beneath = {
    pre: [],
    post: [],
    says: {},
    ran: [],
    measured: [],
    together: [],
    exitCode: 0,
    prints: '',
    told: [],
    again: [],
    words: {},
    asked: [],
  }
  const files: Record<string, string> = {
    [GUARD]: 'guard',
    '/home/me/.claude/settings.json': '{}',
    '/home/me/.claude/only-when.json': JSON.stringify({
      mode: given.mode ?? 'on',
      checks: given.checks ?? [SLEEPER],
      jobs: given.jobs ?? [],
    }),
    ...given.files,
  }
  const times: Record<string, number> = {}
  let tick = 100_000
  const clock = mock.clock(on, { now: 1_000_000 })
  mock.store(on)
  mock.env(on, given.variables ?? { HOME: '/home/me' })
  const settings: {
    guard: string
    after?: string
    project?: string
    /** The `if` of the guard's entry. */
    if?: string
  } = {
    guard: RUN,
  }
  const tableOf = (commands: string[]) => ({
    PreToolUse: [
      {
        matcher: 'Bash',
        hooks: commands.map(command => ({
          type: 'command' as const,
          command,
          ...(command === settings.guard && settings.if !== undefined
            ? { if: settings.if }
            : {}),
        })),
      },
    ],
  })
  on('settings.read', ($, e) => {
    const mine = [settings.guard, ...(given.others ?? [])]
    const after =
      settings.after === undefined
        ? {}
        : {
            PostToolUse: [
              {
                matcher: 'Bash',
                hooks: [{ type: 'command' as const, command: settings.after }],
              },
            ],
          }
    if (e.source === 'policy')
      return { value: given.managed ? { hooks: tableOf(given.managed) } : {} }
    if (e.source !== undefined)
      return {
        value:
          e.source === 'user'
            ? { hooks: { ...tableOf(mine), ...after } }
            : e.source === 'project' && settings.project !== undefined
              ? { hooks: tableOf([settings.project]) }
              : {},
      }
    return {
      value: {
        ...(given.areHooksOff ? { disableAllHooks: true } : {}),
        hooks: { ...tableOf([...(given.managed ?? []), ...mine]), ...after },
      },
    }
  })
  on('fs.stat', async ($, e) => {
    beneath.asked.push(e.path)
    if (e.path.endsWith('only-when.json')) await given.trouble?.()
    const text = files[e.path]
    if (text === undefined) throw new Error('no such file')
    return {
      value: {
        kind: 'file' as const,
        size: text.length,
        mtimeMs: times[e.path] ?? 1,
        isLink: false,
      },
    }
  })
  on('fs.read', ($, e) => {
    const text = files[e.path]
    if (text === undefined) throw new Error('no such file')
    return { value: e.as === 'bytes' ? { base64: btoa(text) } : text }
  })
  on('fs.write', ($, e) => {
    files[e.path] = e.text
    times[e.path] = tick += 1000
    return { value: undefined }
  })
  on('fs.rename', ($, e) => {
    given.meanwhile?.()
    files[e.to] = files[e.from] ?? ''
    times[e.to] = times[e.from] ?? 1
    delete files[e.from]
    return { value: undefined }
  })
  on('fs.remove', ($, e) => {
    delete files[e.path]
    return { value: undefined }
  })
  on('fs.exists', ($, e) => ({ value: e.path in files }))
  on('fs.list', ($, e) => ({
    value: Object.keys(files)
      .filter(path => path.slice(0, path.lastIndexOf('/')) === e.path)
      .map(row),
  }))
  on(
    'state.get',
    { plugin: 'engine' },
    ($, e) =>
      ({
        value: {
          value: e.key === 'plugins' ? (given.plugins ?? []) : 'default',
          version: 1,
        },
      }) as never,
  )
  on('process.hookEnv', () => ({ value: {} }))
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.info', () => ({ value: { transcriptPath: '' } }))
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('agent.list', () => ({
    value: (given.agents ?? []).map(x => ({
      description: '',
      cwd: '/work',
      status: 'running' as const,
      kind: 'local_agent' as const,
      ...x,
    })) as never,
  }))
  on('process.run', async ($, e) => {
    // The meter is `sh -c <script> only-when <hook> <payload>`, all together `sh -c
    // <script> only-when <payload> <hook>...`, a job is `sh -c <job>`.
    if (e.argv[3] === 'only-when' && e.argv[4]?.startsWith('{'))
      beneath.together.push(e.argv.slice(5))
    else if (e.argv[3] === 'only-when') beneath.measured.push(e.argv[4] ?? '')
    else if (e.init?.stdin !== undefined) {
      const run = e.argv.at(-1) ?? ''
      beneath.again.push({
        run,
        stdin: JSON.parse(e.init.stdin),
        cwd: e.init.cwd,
        timeoutMs: e.init.timeoutMs,
      })
      await given.think?.()
      return {
        value: {
          exitCode: 0,
          stdout: beneath.words[run] ?? '',
          stderr: '',
          isStdoutTruncated: false,
          isStderrTruncated: false,
        },
      }
    } else {
      beneath.ran.push(e.argv.at(-1) ?? '')
      await given.work?.()
    }
    return {
      value: {
        exitCode: beneath.exitCode,
        stdout: beneath.prints,
        stderr: beneath.exitCode === 0 ? '' : 'disk full\n',
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    }
  })
  on('ui.toast', ($, e) => {
    beneath.told.push(String(e.text))
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on(
    'tool.call',
    ($, e) => ({ result: { stdout: 'done' }, ref: 'r', text: 'done' }) as never,
  )
  on('classic.PreToolUse', ($, e) => {
    beneath.pre.push('command' in e ? String(e.command) : e.tool)
    return beneath.says
  })
  on('classic.PostToolUse', ($, e) => {
    beneath.post.push(e.tool_name)
    return beneath.says
  })
  return { beneath, clock, files, times, settings }
}
