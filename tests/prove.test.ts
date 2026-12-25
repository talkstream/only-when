import { describe, expect, test } from 'claude-code/testing'

import { wordOf } from '../hooks/prove'

const said = (stdout: string, exitCode = 0, stderr = '') =>
  wordOf({ exitCode, stdout, stderr })

describe('prove', () => {
  test('silence is no output, an answer that changes nothing, and plain words, which reach nobody', () => {
    for (const quiet of [
      '',
      '\n',
      '{}',
      '{ }\n',
      '{"continue":true}',
      '{"suppressOutput":true}',
      'done',
      '[]',
      'null',
      '1',
    ])
      expect(said(quiet), quiet).toBeUndefined()
    expect(said('', 0, 'a note for the log')).toBeUndefined()
  })

  test('everything else is a word', () => {
    for (const loud of [
      '{"systemMessage":"x"}',
      '{"continue":false}',
      '{"decision":"block"}',
      '{"hookSpecificOutput":{}}',
      '{"async":true}',
      '{"async":true}\n{"systemMessage":"x"}',
      '{ broken',
    ])
      expect(said(loud), loud).toBe(loud)
    expect(said('', 2, 'no\n')).toBe('exit code 2: no')
    expect(said('', 1)).toBe('exit code 1: ')
    expect(said(`{"a":"${'x'.repeat(200)}"}`)).toHaveLength(120)
  })
})
