import type { EngineInterface, Register } from 'claude-code'
import {
  type Call,
  type Check,
  type Hook,
  type Mode,
  isNeeded,
  matches,
} from './decide'
import type { Registry } from './registry'
import { commandOf } from './gate'
import { LOOK_MS, jobStatesOf, runDue } from './jobs'
import { type CheckState, keepGates } from './keep'
import { measure, pricesOf } from './price'
import { missesOf, prove, take } from './prove'
import { reportOf } from './report'
import {
  type Reached,
  count,
  countAnswer,
  flush,
  hasSpoken,
  total,
} from './tally'
import {
  addPlugin,
  hooksInForce,
  isPresent,
  placeOf,
  registryOf,
  runOf,
} from './world'

/** How often a session adds what it counted to the store. */
const FLUSH_MS = 60_000
/**
 * With the mode on, one hook that slept is asked about its call this often: a run
 * now and then, not one more for every call.
 */
const PROVE_MS = 300_000
/**
 * How long `/only-when` and the end of a session wait for what is still going on.
 */
const LIMIT_MS = 2000

/**
 * Which subagent makes a call, by the call's id: `classic.PreToolUse` does not say.
 */
const loops = new Map<string, string>()
/** What goes on beside the calls. No call waits for it. */
const pending = new Set<Promise<void>>()
let states: CheckState[] = []
/**
 * The registry and the hooks as the last look found them: a call reads neither, it
 * would pay for that each time.
 */
let known: { registry: Registry | undefined; hooks: Hook[] } | undefined
let renewal: Promise<void> = Promise.resolve()
let provedAt = 0
/**
 * Whether a person is at the prompt. A `claude -p` waits for all that was begun
 * before it ends: it takes no jobs, and gives a hook less time.
 */
let isInteractive = false
let turn = 0

type Asked = {
  event: 'PreToolUse' | 'PostToolUse'
  id: string
  tool: string
  text: string
  agentId?: string
  agentType?: string
  mode?: string
  cwd?: string
  stdin?: object
}

/** Looks after the gates, one look after the other. */
function renew($: EngineInterface): Promise<void> {
  const look = async (): Promise<void> => {
    const registry = await registryOf($)
    const hooks = await hooksInForce($)
    known = { registry, hooks }
    states = await keepGates(
      $,
      registry,
      hooks,
      await missesOf($, registry?.checks ?? []),
    )
  }
  renewal = renewal.then(look, look)
  return renewal
}

type Seen = Reached & { check: Check | undefined; canBeAsked: boolean }

/**
 * What a hook can hang on besides the words of the call. Each is looked up only if
 * one of these checks asks for it: every call pays for that.
 */
async function callOf(
  $: EngineInterface,
  asked: Asked,
  wanted: ReadonlySet<string>,
): Promise<Call> {
  const agent =
    asked.agentId === undefined
      ? undefined
      : (await $.agent.list()).find(x => x.id === asked.agentId)
  const cwd =
    asked.cwd ??
    agent?.cwd ??
    (wanted.has('cwd') || wanted.has('file') ? await $.session.cwd() : '')
  const type =
    asked.agentType ??
    agent?.type ??
    (wanted.has('agent') ? (await $.session.info()).agentType : undefined)
  const mode =
    asked.mode ??
    (wanted.has('mode')
      ? (await $.state.get({ plugin: 'engine', key: 'mode' })).value
      : undefined)
  return {
    event: asked.event,
    tool: asked.tool,
    text: asked.text,
    cwd,
    ...(mode === undefined ? {} : { mode }),
    ...(type === undefined ? {} : { agent: type }),
  }
}

/**
 * The hooks a call reaches, and which of them it needs. What sleeps is decided by
 * each hook's own gate: this is for the count and the proof.
 */
async function seenBy($: EngineInterface, asked: Asked): Promise<Seen[]> {
  const hooks = (known?.hooks ?? []).filter(
    hook => hook.event === asked.event && matches(hook.matcher, asked.tool),
  )
  if (hooks.length === 0) return []
  const checks = known?.registry?.checks ?? []
  const wanted = new Set(
    checks
      .filter(check => check.event === asked.event)
      .flatMap(check => Object.keys(check.when)),
  )
  const call = await callOf($, asked, wanted)
  const reached: Seen[] = []
  for (const hook of hooks) {
    const { key, check } = await runOf($, hook, checks)
    // The same command under two matchers is started once.
    if (reached.some(x => x.key === key)) continue
    const present = new Set<string>()
    for (const path of check?.when.file ?? [])
      if (await isPresent($, path, call.cwd)) present.add(path)
    const state = hook.isOwn
      ? states.find(x => x.check.name === check?.name)
      : undefined
    reached.push({
      key,
      check,
      canBeAsked: hook.isOwn && hook.isShell && !hook.hasIf,
      isAsked: false,
      isNeeded: check === undefined || isNeeded(check, call, present),
      isAsleep: state?.isInPlace === true && state.why === undefined,
    })
  }
  return reached
}

/** Says in the debug log when something that goes on beside the calls fails. */
function logged($: EngineInterface, work: Promise<void>): Promise<void> {
  return work.catch((error: unknown) =>
    $.ui.log(
      `only-when: ${error instanceof Error ? error.message : 'failed'}`,
      { to: 'debug' },
    ),
  )
}

/** Keeps something short going beside the calls; `/only-when` waits for it. */
function beside($: EngineInterface, work: Promise<void>): void {
  const kept = logged($, work).finally(() => pending.delete(kept))
  pending.add(kept)
}

/**
 * The hooks to be asked whether this call really does not need them: those in
 * shadow mode every time, and one of the others every few minutes, where a person
 * is at the prompt. One with an `if` is left alone: Claude Code may not have
 * started it.
 */
function chosenFrom(
  reached: readonly Seen[],
  mode: Mode | undefined,
  now: number,
): Seen[] {
  const idle = reached.filter(
    x => x.check !== undefined && x.canBeAsked && !x.isNeeded,
  )
  const isShadow = (x: Seen): boolean =>
    mode !== 'on' || x.check?.mode === 'shadow'
  const asleep = idle.filter(x => !isShadow(x))
  if (!isInteractive || asleep.length === 0 || now - provedAt < PROVE_MS)
    return idle.filter(isShadow)
  provedAt = now
  return [
    ...idle.filter(isShadow),
    ...asleep.slice((turn += 1) % asleep.length).slice(0, 1),
  ]
}

/**
 * What the hook read on its stdin, as near as a mod can tell, and the folder it ran
 * in.
 */
async function givenTo(
  $: EngineInterface,
  asked: Asked,
): Promise<{ stdin: string; cwd: string }> {
  const { cwd, mode, agent } = await callOf(
    $,
    asked,
    new Set(['cwd', 'mode', 'agent']),
  )
  const input = asked.stdin ?? {
    session_id: await $.session.id(),
    transcript_path: (await $.session.info()).transcriptPath,
    cwd,
    hook_event_name: asked.event,
    tool_name: asked.tool,
    tool_input: JSON.parse(asked.text),
    tool_use_id: asked.id,
    ...(mode === undefined ? {} : { permission_mode: mode }),
    ...(asked.agentId === undefined ? {} : { agent_id: asked.agentId }),
    ...(agent === undefined ? {} : { agent_type: agent }),
  }
  return { stdin: `${JSON.stringify(input)}\n`, cwd }
}

async function note(
  $: EngineInterface,
  asked: Asked,
  hasWord: boolean,
  startedAt: number,
  endedAt: number,
): Promise<void> {
  await (known ? renewal : renew($))
  const reached = await seenBy($, asked)
  const taken: { key: string; check: Check }[] = []
  for (const one of chosenFrom(reached, known?.registry?.mode, endedAt)) {
    if (!one.check || !(await take($, one.check))) continue
    one.isAsked = true
    taken.push({ key: one.key, check: one.check })
  }
  count(endedAt, asked.event, reached, hasWord, endedAt - startedAt)
  if (taken.length === 0) return
  const given = await givenTo($, asked)
  for (const { key, check } of taken) {
    // One that gives no answer keeps no other from being asked.
    await logged(
      $,
      prove($, check, { id: asked.id, ...given }, !isInteractive).then(() =>
        countAnswer(endedAt, key),
      ),
    )
  }
}

/**
 * Lets the hooks run as they would, and looks at how long they took and whether one
 * of them spoke.
 */
async function watch<R extends object>(
  $: EngineInterface,
  asked: Asked,
  run: () => Promise<R>,
): Promise<R> {
  const startedAt = await $.clock.now()
  const said = await run()
  beside($, note($, asked, hasSpoken(said), startedAt, await $.clock.now()))
  return said
}

/**
 * Each described hook of the person's own settings that does not ask its gate yet,
 * and the command that does, as JSON.
 */
async function commandsOf($: EngineInterface): Promise<string> {
  await renew($)
  const place = (await placeOf($)) ?? ''
  const rows = states
    .filter(({ check }) =>
      Object.values(check.when).some(kind => kind.length > 0),
    )
    .flatMap(({ check, hooks }) =>
      hooks
        .filter(hook => hook.command !== commandOf(check, place))
        .map(hook => ({
          check: check.name,
          event: hook.event,
          matcher: hook.matcher ?? '',
          command: hook.command,
          gated: commandOf(check, place),
        })),
    )
  return JSON.stringify(rows, null, 2)
}

/** What goes on beside the calls is waited for, but not for ever. */
async function settled($: EngineInterface): Promise<void> {
  await Promise.race([Promise.all(pending), $.clock.sleep(LIMIT_MS)])
}

async function textOf($: EngineInterface, args: string): Promise<string> {
  await settled($)
  if (args === 'gates') return commandsOf($)
  await renew($)
  const prices = args === 'measure' ? await measure($) : await pricesOf($)
  const registry = await registryOf($)
  return reportOf({
    tally: await total($),
    registry,
    prices,
    states: await jobStatesOf($),
    checks: states,
    misses: (await missesOf($, registry?.checks ?? [])) ?? [],
    now: await $.clock.now(),
  })
}

/**
 * What a hook reads as `tool_input`: the call without the engine's own two keys.
 */
const inputOf = ({
  tool: _,
  tool_use_id: __,
  ...input
}: {
  tool: string
  tool_use_id?: string
}): string => JSON.stringify(input)

export const register: Register = on => {
  on('plugin.register', async ($, e, next) => {
    const verdict = await next(e)
    if (verdict.refuse === undefined) addPlugin(e)
    return verdict
  })
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    isInteractive = e.isInteractive
    await $.command.register({
      name: 'only-when',
      description:
        'Your checks and jobs: what they cost, when they sleep, how they fare',
      argumentHint: '[measure | gates]',
    })
    beside($, renew($))
    $.clock.every(FLUSH_MS, () => beside($, flush($)))
    $.clock.every(LOOK_MS, () => {
      beside($, renew($))
      if (isInteractive) void logged($, runDue($))
    })
    return started
  })
  on('session.end', async ($, e, next) => {
    await settled($)
    await flush($)
    return next(e)
  })
  on('command.run', { command: 'only-when' }, async ($, e) => ({
    text: await textOf($, e.args.trim()),
  }))
  on('tool.call', async ($, e, next) => {
    if (!e.agentId) return next(e)
    loops.set(e.tool_use_id, e.agentId)
    try {
      return await next(e)
    } finally {
      loops.delete(e.tool_use_id)
    }
  })
  on('classic.PreToolUse', async ($, e, next) => {
    const agentId = loops.get(e.tool_use_id)
    return watch(
      $,
      {
        event: 'PreToolUse',
        id: e.tool_use_id,
        tool: e.tool,
        text: inputOf(e),
        ...(agentId === undefined ? {} : { agentId }),
      },
      () => next(e),
    )
  })
  on('classic.PostToolUse', async ($, e, next) => {
    const asked: Asked = {
      event: 'PostToolUse',
      id: e.tool_use_id,
      tool: e.tool_name,
      text: `${JSON.stringify(e.tool_input)}\n${JSON.stringify(e.tool_response)}`,
      cwd: e.cwd,
      stdin: e,
      ...(e.agent_id === undefined ? {} : { agentId: e.agent_id }),
      ...(e.agent_type === undefined ? {} : { agentType: e.agent_type }),
      ...(e.permission_mode === undefined ? {} : { mode: e.permission_mode }),
    }
    return watch($, asked, () => next(e))
  })
}
