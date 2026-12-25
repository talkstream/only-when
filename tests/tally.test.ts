import { describe, expect, test } from 'claude-code/testing'

import { dueOf, periodOf } from '../hooks/jobs'
import { type Tally, hasSpoken, merge } from '../hooks/tally'

const some = (since: number, calls: number): Tally => ({
  since,
  events: { PreToolUse: { calls, silent: 1, idle: 1, waitMs: 5 } },
  hooks: { a: { reached: calls, needed: 1, slept: 1, asked: 1, answered: 1 } },
})

describe('tally and jobs', () => {
  test('two sessions add up, and neither loses what only it saw', () => {
    expect(
      merge(some(5, 2), {
        ...some(3, 4),
        hooks: {
          a: { reached: 1, needed: 0, slept: 1, asked: 0, answered: 0 },
          b: { reached: 4, needed: 0, slept: 0, asked: 2, answered: 2 },
        },
      }),
    ).toEqual({
      since: 3,
      events: { PreToolUse: { calls: 6, silent: 2, idle: 2, waitMs: 10 } },
      hooks: {
        a: { reached: 3, needed: 1, slept: 2, asked: 1, answered: 1 },
        b: { reached: 4, needed: 0, slept: 0, asked: 2, answered: 2 },
      },
    })
  })

  test('an answer without a word in it is silence', () => {
    for (const quiet of [{}, { deny: undefined }, { additionalContext: [] }])
      expect(hasSpoken(quiet)).toBe(false)
    for (const loud of [
      { deny: 'x' },
      { allow: true },
      { additionalContext: ['x'] },
      { updatedInput: {} },
    ])
      expect(hasSpoken(loud)).toBe(true)
  })

  test('periods are read strictly, and never shorter than a look', () => {
    expect(
      ['30s', '10m', '2h', '10', '5s', 'daily', '1d', '-1m'].map(periodOf),
    ).toEqual([
      30_000,
      600_000,
      7_200_000,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })

  test('a job is due when its period is over, unless it still runs', () => {
    const jobs = [
      { name: 'a', every: '1m', run: 'a' },
      { name: 'b', every: '1m', run: 'b' },
    ]
    const due = (states: Parameters<typeof dueOf>[1], now: number) =>
      dueOf(jobs, states, now).map(x => x.name)
    const ended = (startedAt: number) => ({ startedAt, endedAt: startedAt + 1 })
    expect(due({ a: ended(0), b: ended(1) }, 60_000)).toEqual(['a'])
    expect(
      due({ a: ended(70_000), b: ended(1) }, 60_000),
      'the clock was set back',
    ).toEqual(['a'])
    expect(due({}, 0), 'never run').toEqual(['a', 'b'])
    expect(
      due({ a: { startedAt: 0 }, b: ended(0) }, 599_999),
      'a still runs',
    ).toEqual(['b'])
    expect(
      due({ a: { startedAt: 0 }, b: ended(0) }, 600_000),
      'or its session closed',
    ).toEqual(['a', 'b'])
  })
})
