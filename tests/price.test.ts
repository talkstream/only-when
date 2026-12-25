import { describe, expect, test } from 'claude-code/testing'

import { readMeter } from '../hooks/price'

const output = (children: string, ...pids: number[]) =>
  ['0m0.004s 0m0.010s', children, ...pids.map(n => `pids ${n}`)].join('\n')

describe('price', () => {
  test("the children's time over the runs, and the least distance between process ids", () => {
    expect(readMeter(output('0m0.150s 0m0.050s', 9, 4, 57))).toEqual({
      cpuMs: 40,
      processes: 4,
    })
    expect(
      readMeter(output('1m0.000s 0m0,500s', 4)).cpuMs,
      'minutes, and a comma for the point',
    ).toBe(12_100)
  })

  test('ids that wrapped around are left out, and no output is no price', () => {
    expect(readMeter(output('0m0.005s 0m0.005s', -99_000, 6)).processes).toBe(6)
    expect(readMeter('')).toEqual({ cpuMs: 0, processes: 0 })
  })
})
