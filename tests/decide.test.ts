import { describe, expect, test } from 'claude-code/testing'

import {
  type Call,
  LONGEST,
  type When,
  isNeeded,
  matches,
} from '../hooks/decide'

const CALL: Call = {
  event: 'PreToolUse',
  tool: 'Bash',
  text: '{"command":"ls -la"}',
  cwd: '/work',
  mode: 'default',
}
const needs = (call: Call, when: When, ...present: string[]) =>
  isNeeded(
    { name: 'x', event: 'PreToolUse', run: 'x', when },
    call,
    new Set(present),
  )

describe('decide', () => {
  test('a matcher reads as the documentation says', () => {
    for (const matcher of [
      undefined,
      '',
      '*',
      'Bash',
      'Edit|Bash',
      'Edit, Bash',
      '^Ba',
      '[',
    ])
      expect(matches(matcher, 'Bash'), `${matcher}`).toBe(true)
    expect(matches('as', 'Bash'), 'letters alone are a whole name').toBe(false)
    expect(matches('Edit', 'NotebookEdit')).toBe(false)
    expect(matches('Edit.*', 'NotebookEdit')).toBe(true)
  })

  test('hooks on Bash hear of Monitor commands, and hooks on Task of agents', () => {
    expect(
      ['Bash', '^Bash$', 'Edit|Bash', 'Monitor', 'Read'].map(x =>
        matches(x, 'Monitor'),
      ),
    ).toEqual([true, true, true, true, false])
    expect(['Task', 'Agent', 'Bash'].map(x => matches(x, 'Agent'))).toEqual([
      true,
      true,
      false,
    ])
    expect(matches('Monitor', 'Bash')).toBe(false)
  })

  test('a hook is needed for its words, wherever in the input they are', () => {
    expect(needs(CALL, { input: ['rm[!a-z]'] })).toBe(false)
    expect(
      needs(
        { ...CALL, text: JSON.stringify({ command: 'cd x\nrm y' }) },
        { input: ['rm[!a-z]'] },
      ),
      'at the start of a later line',
    ).toBe(true)
    expect(
      needs(
        {
          ...CALL,
          text: JSON.stringify({ edits: [{ path: '/a/b.py' }], force: true }),
        },
        { input: ['.py"}*"force":true'] },
      ),
      'and not in its texts alone',
    ).toBe(true)
  })

  test('the kinds of a condition are joined by "or"', () => {
    const when = {
      input: ['x'],
      tool: ['Workflow', 'mcp__site__*'],
      cwd: ['/site'],
      mode: ['plan'],
      agent: ['sec:*', 'one'],
      file: ['/f'],
    }
    expect(needs(CALL, when)).toBe(false)
    expect(needs({ ...CALL, agent: 'second' }, when)).toBe(false)
    expect(needs({ ...CALL, agent: 'one more' }, when)).toBe(false)
    for (const call of [
      { text: '{"command":"x"}' },
      { tool: 'Workflow' },
      { tool: 'mcp__site__save' },
      { cwd: '/my/site' },
      { mode: 'plan' },
      { agent: 'sec:scan' },
      { agent: 'one' },
    ]) {
      expect(needs({ ...CALL, ...call }, when), JSON.stringify(call)).toBe(true)
    }
    expect(needs(CALL, when, '/f')).toBe(true)
    expect(
      needs({ ...CALL, cwd: '/my/site' }, { cwd: ['/site[!a-z]'] }),
      'the end of the folder is no letter',
    ).toBe(true)
  })

  test('a tool in a condition goes by its second name, too, as in a matcher', () => {
    const holds = (tool: string, wanted: string): boolean =>
      needs({ ...CALL, tool }, { tool: [wanted] })
    expect(
      ['Bash', 'B*', 'Monitor', 'Edit'].map(x => holds('Monitor', x)),
    ).toEqual([true, true, true, false])
    expect(['Task', 'Agent', 'Bash'].map(x => holds('Agent', x))).toEqual([
      true,
      true,
      false,
    ])
    expect(holds('Bash', 'Monitor')).toBe(false)
  })

  test('what is not known, not said or too long to look through needs the hook', () => {
    const { mode: _, ...modeless } = CALL
    expect(needs(modeless, { mode: ['plan'] })).toBe(true)
    expect(needs(CALL, {})).toBe(true)
    expect(needs(CALL, { input: [] })).toBe(true)
    expect(
      needs({ ...CALL, text: 'a'.repeat(LONGEST) }, { input: ['x'] }),
    ).toBe(false)
    expect(
      needs({ ...CALL, text: 'a'.repeat(LONGEST + 1) }, { input: ['x'] }),
    ).toBe(true)
  })
})
