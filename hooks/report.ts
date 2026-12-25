// The text of `/only-when`: how the checks stand, what the hooks cost and how often
// they had nothing to say, and how the jobs fare.
import { type JobStates, periodOf } from './jobs'
import type { CheckState } from './keep'
import { type Prices, RUNS_IN_ALL } from './price'
import type { Miss } from './prove'
import type { Registry } from './registry'
import type { Tally } from './tally'

const percent = (part: number, whole: number): string =>
  `${((100 * part) / whole).toFixed(1)}%`
const seconds = (ms: number): string =>
  ms < 60_000
    ? `${(ms / 1000).toFixed(1)} s`
    : `${(ms / 60_000).toFixed(1)} min`
const ago = (ms: number): string =>
  ms < 3_600_000
    ? `${Math.max(0, Math.round(ms / 60_000))} min`
    : `${(ms / 3_600_000).toFixed(1)} h`

/**
 * A described hook goes by its name; another by its plugin and its script.
 */
const nameOf = (key: string): string => {
  const [from = '', event = '', script = ''] = key.split('\n')
  if (event === '') return key
  return `${from === '' ? '' : `${from}: `}${script} (${event}, not described)`
}

export type Shown = {
  tally: Tally | undefined
  registry: Registry | undefined
  prices: Prices | undefined
  states: JobStates
  checks: readonly CheckState[]
  misses: readonly Miss[]
  now: number
}

const checkLines = ({ registry, checks, misses }: Shown): string[] => {
  if (registry === undefined)
    return [
      'only-when.json is not there yet: every hook runs on every call. /only-when:setup writes it.',
    ]
  if (registry.problem !== undefined)
    return [
      `only-when.json cannot be used, so every hook runs on every call: ${registry.problem}.`,
    ]
  return [
    `Checks: ${registry.checks.length}, mode: ${registry.mode}`,
    ...checks.map(({ check, hooks, isInPlace, isStuck, why }) => {
      const how =
        hooks.length === 0
          ? 'is not in your settings'
          : isStuck
            ? `MAY SLEEP WHEN IT SHOULD NOT: ${why}. Move only-when.json away, and every hook runs`
            : why !== undefined
              ? `runs on every call: ${why}`
              : isInPlace
                ? 'sleeps when it is not needed'
                : 'runs on every call: its command does not ask the gate yet, /only-when gates prints the one that does'
      return `  ${check.name}: ${how}`
    }),
    ...(misses.length === 0
      ? []
      : [
          '',
          `Missed: ${misses.length}. By its condition the hook would have slept through the call, and it had something to say. Its gate stays open until "when" is corrected.`,
          ...misses
            .slice(-5)
            .map(miss => `  ${miss.check}, ${miss.call}: ${miss.said}`),
        ]),
  ]
}

const countLines = ({ tally, registry, prices, now }: Shown): string[] => {
  if (!tally)
    return [
      'No tool call with hooks was seen yet. Run a few commands, then ask again.',
    ]
  const lines = [
    `Since ${new Date(tally.since).toISOString().slice(0, 16).replace('T', ' ')} UTC (${((now - tally.since) / 86_400_000).toFixed(1)} days)`,
  ]
  for (const [event, row] of Object.entries(tally.events)) {
    lines.push(
      `${event}: ${row.calls} calls that had hooks, ${seconds(row.waitMs)} of waiting`,
      `  the hooks said nothing in ${row.silent} (${percent(row.silent, row.calls)}); by their conditions none was needed in ${row.idle} (${percent(row.idle, row.calls)})`,
    )
  }
  lines.push(
    '',
    `Hook: calls that reached it, that needed it, that it slept through; how often it was asked again about one it was not needed for${prices ? '; CPU and processes saved, and still spent for nothing' : ''}`,
  )
  for (const [
    key,
    { reached, needed, slept, asked, answered },
  ] of Object.entries(tally.hooks).sort(
    ([, a], [, b]) => b.reached - a.reached,
  )) {
    const price = prices?.[key]
    const idle = reached - needed - slept
    const cost = (calls: number): string =>
      price
        ? `${seconds(calls * price.cpuMs)} and ${calls * price.processes}`
        : ''
    lines.push(
      `  ${nameOf(key)}: ${reached}, ${needed}, ${slept}; ${asked}${answered === asked ? '' : ` (answered ${answered})`}${price ? `; ${cost(slept)}, ${cost(idle)}` : ''}`,
    )
  }
  if (!prices && registry && registry.checks.length > 0)
    lines.push(
      '',
      `What a run costs is not known yet: /only-when measure runs each described hook ${RUNS_IN_ALL} times on a call that is none of its business.`,
    )
  return lines
}

const jobLines = ({ registry, states, now }: Shown): string[] =>
  (registry?.jobs ?? []).map(job => {
    const state = states[job.name]
    const how =
      periodOf(job.every) === undefined
        ? `never: "${job.every}" is no period (30s and up, in s, m or h)`
        : !state
          ? 'not run yet'
          : state.endedAt === undefined
            ? `begun ${ago(now - state.startedAt)} ago`
            : `${ago(now - state.startedAt)} ago${state.words === undefined ? ', nothing to say' : `: ${state.words}`}`
    return `  ${job.name}, every ${job.every}: ${how}`
  })

export const reportOf = (shown: Shown): string => {
  const jobs = jobLines(shown)
  return [
    ...checkLines(shown),
    ...(jobs.length === 0 ? [] : ['', `Jobs: ${jobs.length}`, ...jobs]),
    '',
    ...countLines(shown),
  ].join('\n')
}
