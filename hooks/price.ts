// What one run of each hook costs, measured by running it on a call that is none of
// its business: the same thing the engine does all day.
import type { EngineInterface } from 'claude-code'
import { type Hook, matches } from './decide'
import { hooksInForce, registryOf, runOf } from './world'

/**
 * By a hook's key (`runOf`): CPU milliseconds and processes started, of one run.
 */
export type Prices = Record<string, { cpuMs: number; processes: number }>

const KEY = 'prices'
/** A slow hook takes its time, all its runs together. */
const LIMIT_MS = 300_000
const RUNS = 5
/**
 * Alone with the clock on, alone with the processes counted, and beside the others.
 */
export const RUNS_IN_ALL = 3 * RUNS
// `times` prints the CPU of the shell and then of its children. Process ids are
// handed out in order, so the distance between two is how many started in between.
const METER = `
i=0; while [ $i -lt ${RUNS} ]; do printf '%s\\n' "$2" | /bin/sh -c "$1" >/dev/null 2>&1; i=$((i+1)); done; times
i=0; while [ $i -lt ${RUNS} ]; do a=$(/bin/sh -c 'echo $$'); printf '%s\\n' "$2" | /bin/sh -c "$1" >/dev/null 2>&1; b=$(/bin/sh -c 'echo $$'); echo "pids $((b-a))"; i=$((i+1)); done`

const milliseconds = (text: string): number => {
  const found = /^(\d+)m([\d.,]+)s$/.exec(text)
  return found
    ? 60_000 * Number(found[1]) + 1000 * Number(found[2]?.replace(',', '.'))
    : 0
}

// All the hooks one call reaches at once, as the engine starts them: together they
// cost more than one by one.
const TOGETHER = `
p=$1; shift; i=0; while [ $i -lt ${RUNS} ]; do for r in "$@"; do printf '%s\\n' "$p" | /bin/sh -c "$r" >/dev/null 2>&1 & done; wait; i=$((i+1)); done; times`

/**
 * CPU and processes of one run, read off the meter's output; the least distance is
 * the one no other program disturbed.
 */
export const readMeter = (
  output: string,
): { cpuMs: number; processes: number } => {
  const lines = output.trim().split('\n')
  const children =
    lines.filter(line => /^\d+m[\d.,]+s \d+m[\d.,]+s$/.test(line))[1] ?? ''
  const distances = lines
    .filter(line => line.startsWith('pids '))
    .map(line => Number(line.slice(5)))
    .filter(n => n > 0)
  return {
    cpuMs:
      children.split(' ').reduce((sum, text) => sum + milliseconds(text), 0) /
      RUNS,
    processes: distances.length === 0 ? 0 : Math.min(...distances),
  }
}

/**
 * A tool the hook is started for: the first of the usual ones, else the first word
 * of its matcher.
 */
const toolOf = (matcher: string | undefined): string =>
  ['Bash', 'Edit', 'Write', 'Read'].find(tool => matches(matcher, tool)) ??
  /\w+/.exec(matcher ?? '')?.[0] ??
  'Bash'

const payloadOf = (
  hook: Pick<Hook, 'event' | 'matcher'>,
  cwd: string,
): string => {
  const tool_name = toolOf(hook.matcher)
  const tool_input =
    tool_name === 'Bash'
      ? { command: 'true', description: 'only-when measures its hooks' }
      : { file_path: `${cwd}/only-when-measures.txt` }
  return JSON.stringify({
    session_id: 'only-when',
    transcript_path: '',
    cwd,
    permission_mode: 'default',
    hook_event_name: hook.event,
    tool_name,
    tool_input,
    ...(hook.event === 'PostToolUse'
      ? { tool_response: { stdout: '', stderr: '' } }
      : {}),
    tool_use_id: 'toolu_only_when',
  })
}

async function meter(
  $: EngineInterface,
  run: string,
  payload: string,
): Promise<{ cpuMs: number; processes: number }> {
  const { stdout } = await $.process.run(
    ['/bin/sh', '-c', METER, 'only-when', run, payload],
    { env: await $.process.hookEnv(), timeoutMs: LIMIT_MS },
  )
  return readMeter(stdout)
}

/**
 * Measures the command hooks on tool calls, each alone for its share and all that
 * one call starts together for the whole, and keeps the answer. Only described
 * ones, which someone has read: a run is a real run, with all that the hook does
 * besides answering.
 */
export async function measure($: EngineInterface): Promise<Prices> {
  const cwd = await $.session.cwd()
  const checks = (await registryOf($))?.checks ?? []
  const hooks: { hook: Hook; key: string; start: string }[] = []
  for (const hook of await hooksInForce($)) {
    const { key, run, check } = await runOf($, hook, checks)
    if (hook.isShell && check && !hooks.some(x => x.key === key))
      hooks.push({ hook, key, start: run })
  }
  const nothing = await meter($, ':', '{}')
  const prices: Prices = {}
  for (const { hook, key, start } of hooks) {
    const { cpuMs, processes } = await meter($, start, payloadOf(hook, cwd))
    // The shell itself is part of the price: the engine starts one for each command
    // hook.
    prices[key] = {
      cpuMs: Math.max(0, cpuMs - nothing.cpuMs / 2),
      processes: Math.max(1, processes - nothing.processes + 1),
    }
  }
  const groupOf = ({ event, matcher }: Hook): string =>
    `${event} ${toolOf(matcher)}`
  for (const group of new Set(hooks.map(x => groupOf(x.hook)))) {
    const mine = hooks.filter(x => groupOf(x.hook) === group)
    const [first] = mine
    if (!first) continue
    const alone = mine.reduce(
      (sum, { key }) => sum + (prices[key]?.cpuMs ?? 0),
      0,
    )
    const { stdout } = await $.process.run(
      [
        '/bin/sh',
        '-c',
        TOGETHER,
        'only-when',
        payloadOf(first.hook, cwd),
        ...mine.map(x => x.start),
      ],
      { env: await $.process.hookEnv(), timeoutMs: LIMIT_MS },
    )
    const factor = alone > 0 ? Math.max(1, readMeter(stdout).cpuMs / alone) : 1
    for (const { key } of mine) {
      const price = prices[key]
      if (price) prices[key] = { ...price, cpuMs: price.cpuMs * factor }
    }
  }
  await $.store.set(KEY, prices)
  return prices
}

export async function pricesOf(
  $: EngineInterface,
): Promise<Prices | undefined> {
  return (await $.store.get(KEY).catch(() => undefined)) as Prices | undefined
}
