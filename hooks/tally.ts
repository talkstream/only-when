// What was seen, kept across sessions: the calls that had hooks, how long they
// waited, and how often each hook was reached, needed and asleep.
import type { EngineInterface } from 'claude-code'
import { change } from './shared'

/**
 * Of one event. `silent`: calls whose hooks said nothing. `idle`: calls where every
 * hook is described and none was needed.
 */
export type EventCount = {
  calls: number
  silent: number
  idle: number
  waitMs: number
}
/**
 * `asked`: how often it was asked again about a call it was not needed for,
 * `answered`: how often it was heard out.
 */
export type HookCount = {
  reached: number
  needed: number
  slept: number
  asked: number
  answered: number
}
export type Tally = {
  since: number
  events: Record<string, EventCount>
  hooks: Record<string, HookCount>
}

const KEY = 'tally'
let fresh: Tally | undefined

/** The hooks answered with something the engine acts on. */
export const hasSpoken = (answer: object): boolean =>
  Object.values(answer).some(
    value =>
      value !== undefined && !(Array.isArray(value) && value.length === 0),
  )

/** A hook a call reached. */
export type Reached = {
  key: string
  isNeeded: boolean
  isAsleep: boolean
  isAsked: boolean
}

export const count = (
  now: number,
  event: string,
  reached: readonly Reached[],
  hasWord: boolean,
  waitMs: number,
): void => {
  if (reached.length === 0) return
  fresh ??= { since: now, events: {}, hooks: {} }
  const row = (fresh.events[event] ??= {
    calls: 0,
    silent: 0,
    idle: 0,
    waitMs: 0,
  })
  row.calls += 1
  row.waitMs += waitMs
  if (!hasWord) row.silent += 1
  if (reached.every(x => !x.isNeeded)) row.idle += 1
  for (const { key, isNeeded, isAsleep, isAsked } of reached) {
    const one = (fresh.hooks[key] ??= {
      reached: 0,
      needed: 0,
      slept: 0,
      asked: 0,
      answered: 0,
    })
    one.reached += 1
    if (isNeeded) one.needed += 1
    else if (isAsleep) one.slept += 1
    if (isAsked) one.asked += 1
  }
}

/**
 * A hook that was asked again has answered, perhaps after its call was written to
 * the store.
 */
export const countAnswer = (now: number, key: string): void => {
  fresh ??= { since: now, events: {}, hooks: {} }
  const one = (fresh.hooks[key] ??= {
    reached: 0,
    needed: 0,
    slept: 0,
    asked: 0,
    answered: 0,
  })
  one.answered += 1
}

const add = <T extends Record<string, number>>(
  into: Record<string, T>,
  from: Record<string, T>,
): Record<string, T> => {
  const out = { ...into }
  for (const [key, row] of Object.entries(from)) {
    const held = out[key]
    out[key] = held
      ? (Object.fromEntries(
          Object.entries(row).map(([name, n]) => [name, n + (held[name] ?? 0)]),
        ) as T)
      : row
  }
  return out
}

export const merge = (a: Tally, b: Tally): Tally => ({
  since: Math.min(a.since, b.since),
  events: add(a.events, b.events),
  hooks: add(a.hooks, b.hooks),
})

/**
 * Adds what this session counted to the store all sessions share, or keeps it for
 * the next time.
 */
export async function flush($: EngineInterface): Promise<void> {
  const mine = fresh
  if (!mine) return
  fresh = undefined
  const isKept = await change<Tally>($, KEY, held =>
    held === undefined ? mine : merge(held, mine),
  ).catch(() => false)
  if (!isKept) fresh = fresh ? merge(mine, fresh) : mine
}

export async function total($: EngineInterface): Promise<Tally | undefined> {
  await flush($)
  return (await $.store.get(KEY).catch(() => undefined)) as Tally | undefined
}
