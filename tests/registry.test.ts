import { describe, expect, test } from 'claude-code/testing'

import { readRegistry } from '../hooks/registry'

const CHECK = {
  name: 'guard',
  event: 'PreToolUse',
  run: 'guard.sh',
  when: { input: ['x'] },
}
const SHA = '0'.repeat(64)
const read = (file: unknown) => readRegistry(JSON.stringify(file))

describe('registry', () => {
  test('one thing that is not as it should be, and the whole file is put aside with the reason', () => {
    const wrong: [object, string][] = [
      [{ checks: {} }, 'are lists'],
      [{ checks: ['x'] }, 'check 1 is no object'],
      [
        { checks: [CHECK, { ...CHECK, name: 'My guard' }] },
        'check 2 needs a "name"',
      ],
      [{ checks: [{ ...CHECK, name: '.missed' }] }, 'needs a "name"'],
      [{ checks: [{ ...CHECK, event: 'Stop' }] }, 'needs "event"'],
      [{ checks: [{ ...CHECK, run: ' ' }] }, 'needs "run"'],
      [{ checks: [{ ...CHECK, from: 'sec' }] }, 'a key nobody reads: from'],
      [{ checks: [{ ...CHECK, when: undefined }] }, 'needs a "when"'],
      [
        { checks: [{ ...CHECK, when: { input: 'x' } }] },
        'something else than lists of',
      ],
      [
        { checks: [{ ...CHECK, when: { command: ['x'] } }] },
        'something else than lists of',
      ],
      [
        { checks: [{ ...CHECK, when: { input: ['a', '[^b]'] } }] },
        'a pattern that cannot be used: a class',
      ],
      [
        { checks: [{ ...CHECK, when: { cwd: ['a['] } }] },
        'a pattern that cannot be used',
      ],
      [{ checks: [{ ...CHECK, when: { tool: ['mcp__*__write'] } }] }, '"tool"'],
      [{ checks: [{ ...CHECK, when: { tool: ['Edit|Write'] } }] }, '"tool"'],
      [{ checks: [{ ...CHECK, when: { agent: ['*:scan'] } }] }, '"agent"'],
      [{ checks: [{ ...CHECK, when: { mode: ['accept*'] } }] }, '"mode"'],
      [
        { checks: [{ ...CHECK, when: { file: ['{cwd}/*/RULE.md'] } }] },
        '"file"',
      ],
      [{ checks: [{ ...CHECK, when: { file: ['$HOME/flag'] } }] }, '"file"'],
      [{ checks: [{ ...CHECK, when: { file: ['~/a*b*'] } }] }, '"file"'],
      [{ checks: [{ ...CHECK, files: ['a'] }] }, '"files"'],
      [
        { checks: [{ ...CHECK, files: { 'guard.sh': SHA } }] },
        'without its whole path: guard.sh',
      ],
      [
        { checks: [{ ...CHECK, files: { '/x': 'abc' } }] },
        'without its SHA-256: /x',
      ],
      [
        { checks: [CHECK, { ...CHECK, run: 'other.sh' }] },
        'two checks are named guard',
      ],
      [
        { checks: [CHECK, { ...CHECK, name: 'again' }] },
        'guard and again describe one hook',
      ],
      [{ jobs: [{ name: 'a', every: '1m' }] }, 'job 1 needs'],
      [
        {
          jobs: [
            { name: 'a', every: '1m', run: 'x' },
            { name: 'a', every: '2m', run: 'y' },
          ],
        },
        'two jobs are named a',
      ],
    ]
    for (const [file, problem] of wrong) {
      const said = read({ mode: 'on', ...file })
      expect(said.problem, JSON.stringify(file)).toContain(problem)
      expect({ ...said, problem: undefined }).toEqual({
        mode: 'shadow',
        checks: [],
        jobs: [],
        problem: undefined,
      })
    }
    expect(read([]).problem).toContain('no object')
    expect(readRegistry('{ "mode": "on", ').problem).toContain('no JSON')
  })

  test('what is as it should be is read as it is', () => {
    const file = {
      mode: 'on',
      checks: [
        {
          ...CHECK,
          when: {
            input: ['a*b'],
            cwd: ['/site'],
            tool: ['mcp__x__*'],
            agent: ['sec:scan', 'a b*'],
            mode: ['plan'],
            file: ['{cwd}/.r/x*.md', '~/f', '/f*'],
          },
          files: { '~/a b.py': SHA, '/x': SHA },
        },
        { ...CHECK, name: 'after', event: 'PostToolUse' },
        { ...CHECK, name: 'awake', run: 'other.sh', when: {}, mode: 'shadow' },
      ],
      jobs: [{ name: 'a', every: '1m', run: 'x' }],
    }
    expect(read(file)).toEqual(file)
    expect(read({})).toEqual({ mode: 'shadow', checks: [], jobs: [] })
  })

  test('a word for the mode that is none is a fault, not shadow in silence', () => {
    expect(
      ['on', 'shadow', undefined].map(mode => read({ mode }).mode),
    ).toEqual(['on', 'shadow', 'shadow'])
    for (const mode of ['On', true, ''])
      expect(read({ mode }).problem).toContain('"mode" is')
  })

  test('a key nobody reads is a slip of the pen, and is named', () => {
    const slips: [object, string][] = [
      [{ check: [CHECK] }, 'it has a key nobody reads: check'],
      [
        { checks: [{ ...CHECK, file: {} }] },
        'check 1 has a key nobody reads: file',
      ],
      [
        { checks: [{ ...CHECK, mode: 'off' }] },
        'check 1 has a "mode" that is neither',
      ],
      [
        { jobs: [{ name: 'a', every: '1m', run: 'x', when: {} }] },
        'job 1 needs "name", "every" and "run", and nothing else',
      ],
    ]
    for (const [file, problem] of slips)
      expect(read(file).problem).toBe(
        problem.endsWith('neither') ? `${problem} "shadow" nor "on"` : problem,
      )
  })
})
